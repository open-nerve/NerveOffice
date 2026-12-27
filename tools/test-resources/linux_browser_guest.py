"""Linux 隔离环境里的执行入口：固定的小清单，或者一个浏览器的全套。"""
import os
from pathlib import Path
import platform
import resource
import signal
import subprocess
import sys
import time

from lifecycle import Store, group_alive, open_paths
from linux_browser_evidence import SUITES, group_command, installed_patches, linux_profile, pinned_playwright, pinned_pnpm, read_json, validate_group, verify_source, write_json
from report_safety import MAX_JSON_BYTES


def signal_group(pgid, signum):
    try:
        os.killpg(pgid, signum)
    except ProcessLookupError:
        pass  # 整组都已退出


def run_step(args, cwd, grace=90):
    """跑一步，返回它的退出码。中途收到停止信号（超时、资源超限、人按了 Ctrl+C）时转给这一步的整组，
    等它们自己收尾：内层运行器要关掉浏览器、发布报告、登记清理，之后外层才导得出证据、关得成环境。
    组长（pnpm）往往先退出，所以等的是整组；超过 grace 秒仍不退出才强制结束。"""
    stopped = []
    child = None
    def stop(signum, unused):
        stopped.append(signum)
        if child is not None and len(stopped) == 1:
            signal_group(child.pid, signum)
    original = {signum: signal.signal(signum, stop) for signum in (signal.SIGINT, signal.SIGTERM)}
    try:
        child = subprocess.Popen(args, cwd=cwd, start_new_session=True)
        if stopped:  # 起这一步的当口就收到了
            signal_group(child.pid, stopped[0])
        while child.poll() is None and not stopped:
            time.sleep(.1)
        if not stopped:
            return child.returncode
        deadline = time.monotonic() + grace
        while (child.poll() is None or group_alive(child.pid)) and time.monotonic() < deadline:
            time.sleep(.1)
        if child.poll() is None or group_alive(child.pid):
            signal_group(child.pid, signal.SIGKILL)
            child.wait()
        return 128 + int(stopped[0])
    finally:
        for signum, handler in original.items():
            signal.signal(signum, handler)


def inner_cleanup_complete(destination):
    """内层的 run.py 收完了尾：报告里有它的清理回执，写明清理完成"""
    receipt = destination / 'test-results/cleanup-receipt.json'
    return receipt.is_file() and read_json(receipt).get('cleanupStage') == 'complete'


def run_groups(repo, root, execute, suite='calibration'):
    failed = 0
    for group in linux_profile(suite):
        part = group.get('part')
        if failed and part == 'after-browsers':
            break  # 同一次运行里浏览器项目有失败时，崩溃与重启项目也不跑（playwright.config.ts 的 dependencies）
        name = group['name']
        args = group_command(group)
        destination = root / 'evidence/groups' / name / 'tests/e2e'
        destination.mkdir(parents=True)
        status = execute(args)
        # The inner runner has returned. Move only its published evidence, never
        # its source/scratch/DB/profile archive. Parent checks bytes after Docker closes.
        for leaf in ('test-results', 'playwright-report'):
            source = repo / 'tests/e2e' / leaf
            if source.exists():
                if source.is_symlink():
                    raise ValueError('guest-report-link')
                source.rename(destination / leaf)
        if status != 0:
            # 浏览器项目的一片没通过，另外几片照跑，一次把失败看全；被停下的（128 + 信号）、内层没有收尾的到此为止
            if part is None or status >= 128 or not inner_cleanup_complete(destination):
                return status
            failed = failed or status
            continue
        receipt = read_json(destination / 'test-results/cleanup-receipt.json')
        if receipt.get('status') != 'passed' or receipt.get('cleanupStage') != 'complete':
            raise ValueError('guest-inner-cleanup-incomplete')
        validate_group(read_json(destination / 'test-results/results.json', limit=MAX_JSON_BYTES), group)
    return failed


def handle_preflight(root, phase, check=open_paths):
    if phase not in ('before-install', 'after-pnpm'):
        raise ValueError('preflight-phase')
    # A non-existent target still validates the complete p/f/n/t stream before
    # filtering. The pnpm invocation keeps its real executable mapped as well.
    target = root / 'preflight-must-not-exist'
    if target.exists() or target.is_symlink() or check(target):
        raise ValueError('preflight-open-path')
    write_json(root / 'evidence' / ('preflight-' + phase + '.json'),
               {'version': 1, 'phase': phase, 'completeQueryPassed': True})


def install_dependencies(repo, root, execute):
    # Source copy deliberately has no .git. This follows the existing image
    # install policy; the real host commit hooks are unaffected. pnpm 12 exec
    # can auto-install, so run it only after this explicit installation succeeds.
    status = execute(['pnpm', 'install', '--frozen-lockfile', '--ignore-scripts', '--store-dir', str(root / 'pnpm-store')])
    if status != 0:
        return status
    subprocess.check_call(['pnpm', 'exec', 'python3', '-B', str(Path(__file__)), '--handle-preflight'], cwd=repo)
    return 0


def main(suite='calibration'):
    linux_profile(suite)  # Reject unknown selections before creating resources.
    root = Path('/owned'); repo = root / 'source'; evidence = root / 'evidence'
    evidence.mkdir(exist_ok=True)
    # Register the root before any run directories exist, using the same strict
    # constructor as run.py. Also leaves an owned empty runs directory for export.
    Store(repo)
    proof = read_json(root / 'source.json')
    versions = {'platform': platform.system(), 'machine': platform.machine(),
                'node': subprocess.check_output(['node', '--version'], text=True).strip(),
                'osRelease': Path('/etc/os-release').read_text()}
    if (versions['platform'] != 'Linux' or versions['machine'] != 'aarch64'
            or versions['node'] != 'v24.21.0' or 'VERSION_ID="24.04"' not in versions['osRelease']):
        raise ValueError('guest-platform-mismatch')
    verify_source(repo, proof)
    steps = []
    def execute(args):
        started = time.time()
        print('Linux ' + suite + ' 步骤：' + ' '.join(args), flush=True)
        status = run_step(args, repo)
        steps.append({'command': args, 'status': status, 'seconds': time.time() - started,
                      'maxChildRssKiB': resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss})
        return status
    status = 1
    try:
        handle_preflight(root, 'before-install')
        pnpm = pinned_pnpm(repo)
        subprocess.check_call(['npm', 'install', '--global', '--prefix', '/owned/pnpm', 'pnpm@' + pnpm], cwd=repo)
        versions['pnpm'] = subprocess.check_output(['pnpm', '--version'], text=True).strip()
        if versions['pnpm'] != pnpm:
            raise ValueError('guest-pnpm-mismatch')
        if install_dependencies(repo, root, execute) != 0:
            return 1
        versions['playwright'] = read_json(repo / 'tests/e2e/node_modules/@playwright/test/package.json')['version']
        if versions['playwright'] != pinned_playwright(repo):
            raise ValueError('guest-playwright-mismatch')
        write_json(evidence / 'versions.json', versions)
        patches = installed_patches(repo)
        if not patches or patches != read_json(root / 'host-patches.json'):
            raise ValueError('guest-sdk-mismatch')
        write_json(evidence / 'patches-before.json', patches)
        for args in (['pnpm', '--filter', '@nerve-office/api...', 'run', 'build'],
                     ['pnpm', '--filter', '@nerve-office/web', 'run', 'build:e2e']):
            if execute(args) != 0:
                return 1
        write_json(evidence / 'source-before.json', verify_source(repo, proof))
        group_status = run_groups(repo, root, execute, suite)
        write_json(evidence / 'source-after.json', verify_source(repo, proof))
        after = installed_patches(repo)
        write_json(evidence / 'patches-after.json', after)
        if after != patches:
            raise ValueError('guest-sdk-changed')
        status = group_status
        return status
    finally:
        write_json(evidence / 'execution.json', {'version': 1, 'suite': suite, 'steps': steps, 'status': status})


if __name__ == '__main__':
    if sys.argv[1:] == ['--handle-preflight']:
        handle_preflight(Path('/owned'), 'after-pnpm')
    elif len(sys.argv) == 1:
        sys.exit(main())
    elif len(sys.argv) == 2 and sys.argv[1] in SUITES:
        sys.exit(main(sys.argv[1]))
    else:
        raise ValueError('guest-arguments')
