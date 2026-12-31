import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

import linux_browser_guest as subject
from linux_browser_evidence import REPO, pinned_pnpm
from test_linux_browser_evidence import PARTS, full_report, part_command, report


class GuestTests(unittest.TestCase):
    def test_selftest_runs_only_approved_arguments_and_requires_29_first_passes(self):
        for count in (29, 28):
            with self.subTest(count=count), tempfile.TemporaryDirectory() as directory:
                root = Path(directory).resolve(); repo = root / 'source'; repo.mkdir()
                calls = []
                def execute(args):
                    calls.append(args)
                    results = repo / 'tests/e2e/test-results'; results.mkdir(parents=True)
                    (results / 'results.json').write_text(json.dumps(report(count)))
                    (results / 'cleanup-receipt.json').write_text(json.dumps({'status': 'passed', 'cleanupStage': 'complete'}))
                    return 0
                if count == 29:
                    self.assertEqual(subject.run_groups(repo, root, execute, 'selftest'), 0)
                else:
                    with self.assertRaisesRegex(ValueError, 'test-results-count'):
                        subject.run_groups(repo, root, execute, 'selftest')
                self.assertEqual(calls, [['pnpm', '--filter', '@nerve-office/e2e', 'run', 'test',
                    'editor/selftest.spec.ts', 'editor/selftest-next.spec.ts', '--project=chromium',
                    '--workers=1', '--max-failures=1']])
                self.assertTrue((root / 'evidence/groups/selftest/tests/e2e/test-results/results.json').is_file())

    def full_run(self, browser, outcomes=()):
        """假的执行：按段写出报告与清理回执；outcomes 是各段的（退出码、清理进度、报告里有几条不稳定），不给时照通过写"""
        directory = tempfile.TemporaryDirectory(); self.addCleanup(directory.cleanup)
        root = Path(directory.name).resolve(); repo = root / 'source'; repo.mkdir()
        calls = []; parts = PARTS[browser]
        def execute(args):
            status, cleanup, flaky = outcomes[len(calls)] if len(calls) < len(outcomes) else (0, 'complete', 0)
            unused, part, projects = parts[len(calls)]
            value = full_report(browser, projects=projects, part=part); value['stats']['flaky'] = flaky
            calls.append(args)
            results = repo / 'tests/e2e/test-results'; results.mkdir(parents=True)
            (results / 'results.json').write_text(json.dumps(value))
            if cleanup is not None:
                (results / 'cleanup-receipt.json').write_text(json.dumps({'status': 'failed' if status else 'passed', 'cleanupStage': cleanup}))
            return status
        published = lambda: sorted(path.name for path in (root / 'evidence/groups').iterdir() if (path / 'tests/e2e/test-results/results.json').is_file())
        return lambda: subject.run_groups(repo, root, execute, browser), calls, published

    def test_full_suite_runs_every_part_once_and_accepts_only_a_complete_first_pass(self):
        for browser, parts in PARTS.items():
            commands = [part_command(browser, part) for unused, part, unused_projects in parts]
            with self.subTest(browser=browser):
                run, calls, published = self.full_run(browser)
                self.assertEqual(run(), 0)
                self.assertEqual(calls, commands)
                self.assertEqual(published(), sorted(name for name, unused, unused_projects in parts))
            with self.subTest(browser=browser, flaky=True):
                run, calls, published = self.full_run(browser, [(0, 'complete', 1)])
                with self.assertRaisesRegex(ValueError, 'test-results-failed'):
                    run()
                self.assertEqual(calls, commands[:1])

    def test_failed_browser_part_lets_the_other_parts_run_but_not_the_crash_project(self):
        # 同一次运行里浏览器项目有失败时，崩溃与重启项目不跑（playwright.config.ts 的 dependencies）；另外两片照跑，一次把失败看全
        first, second, third, after = [part_command('webkit', part) for unused, part, unused_projects in PARTS['webkit']]
        for outcomes, expected, ran in (
            ([(1, 'complete', 0)], 1, [first, second, third]),
            ([(0, 'complete', 0), (1, 'complete', 0)], 1, [first, second, third]),
            ([(3, 'complete', 0), (0, 'complete', 0), (1, 'complete', 0)], 3, [first, second, third]),
            ([(0, 'complete', 0), (0, 'complete', 0), (0, 'complete', 0), (1, 'complete', 0)], 1, [first, second, third, after]),
        ):
            with self.subTest(outcomes=outcomes):
                run, calls, published = self.full_run('webkit', outcomes)
                self.assertEqual(run(), expected)
                self.assertEqual(calls, ran)
                self.assertEqual(len(published()), len(ran))

    def test_stopped_or_unfinished_part_ends_the_whole_run(self):
        # 被停下的（128 + 信号）、内层没有收尾的，后面的都不再跑
        first = part_command('webkit', 'browsers:1/3')
        for outcome in ((143, 'complete', 0), (130, 'complete', 0), (1, 'cleanup-pending', 0), (1, None, 0)):
            with self.subTest(outcome=outcome):
                run, calls, unused_published = self.full_run('webkit', [outcome])
                self.assertEqual(run(), outcome[0])
                self.assertEqual(calls, [first])

    def test_selftest_failure_preserves_published_diagnostics_without_rerun(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve(); repo = root / 'source'; repo.mkdir()
            calls = []
            def execute(args):
                calls.append(args)
                results = repo / 'tests/e2e/test-results'; results.mkdir(parents=True)
                (results / 'failure.txt').write_text('original failure')
                return 1
            self.assertEqual(subject.run_groups(repo, root, execute, 'selftest'), 1)
            self.assertEqual(len(calls), 1)
            self.assertEqual((root / 'evidence/groups/selftest/tests/e2e/test-results/failure.txt').read_text(), 'original failure')

    def test_fresh_gitless_install_does_not_run_prepare_before_pnpm_preflight(self):
        # Regression: pnpm 12 exec installs missing dependencies and runs prepare.
        # Exercise the real pinned pnpm with no external packages or browser.
        pinned = pinned_pnpm(REPO)
        with tempfile.TemporaryDirectory(prefix='nerve-linux-install-') as directory:
            root = Path(directory).resolve(); repo = root / 'source'; repo.mkdir()
            (repo / 'pnpm-workspace.yaml').write_text('packages: []\n')
            (repo / 'prepare.cjs').write_text("require('node:fs').writeFileSync('prepare-ran', 'unexpected'); process.exit(42);\n")
            (repo / 'package.json').write_text(json.dumps({
                'name': 'nerve-guest-install-regression', 'version': '1.0.0', 'private': True,
                'packageManager': 'pnpm@' + pinned, 'scripts': {'prepare': 'node prepare.cjs'},
            }))
            (root / 'empty.npmrc').write_text('')
            environment = {'XDG_STATE_HOME': str(root / 'state'), 'XDG_CACHE_HOME': str(root / 'cache'),
                           'XDG_DATA_HOME': str(root / 'data'), 'XDG_CONFIG_HOME': str(root / 'config'),
                           'npm_config_userconfig': str(root / 'empty.npmrc'),
                           'npm_config_cache': str(root / 'npm-cache'), 'CI': '1'}
            probe = root / 'probe.py'
            probe.write_text("from pathlib import Path\nPath('probe-ran').write_text('complete')\n")
            with patch.dict(os.environ, environment), patch.object(subject, '__file__', str(probe)):
                self.assertEqual(subprocess.check_output(['pnpm', '--version'], cwd=repo, text=True).strip(), pinned)
                subprocess.check_call(['pnpm', 'install', '--lockfile-only', '--ignore-scripts',
                                       '--store-dir', str(root / 'pnpm-store')], cwd=repo)
                lock = (repo / 'pnpm-lock.yaml').read_bytes()
                execute = lambda args: subprocess.call(args, cwd=repo)
                try:
                    status = subject.install_dependencies(repo, root, execute)
                except subprocess.CalledProcessError as error:
                    self.fail('preflight invoked implicit install/prepare before explicit install: '
                              + str((repo / 'prepare-ran').exists()) + '; exit=' + str(error.returncode))
            self.assertEqual(status, 0)
            self.assertEqual((repo / 'probe-ran').read_text(), 'complete')
            self.assertFalse((repo / 'prepare-ran').exists())
            self.assertEqual((repo / 'pnpm-lock.yaml').read_bytes(), lock)

    def test_failed_install_stops_before_pnpm_preflight(self):
        with patch.object(subject.subprocess, 'check_call',
                          side_effect=AssertionError('preflight started after failed install')):
            self.assertEqual(subject.install_dependencies(Path('/unused/source'), Path('/unused'),
                                                          lambda args: 23), 23)

    def test_failed_calibration_does_not_start_stories_and_keeps_small_evidence(self):
        with tempfile.TemporaryDirectory(prefix='nerve-linux-guest-') as directory:
            root = Path(directory).resolve(); repo = root / 'source'; repo.mkdir()
            called = []
            def execute(args):
                called.append(args)
                results = repo / 'tests/e2e/test-results'; results.mkdir(parents=True)
                (results / 'failure.txt').write_text('fixture failure')
                return 1
            self.assertEqual(subject.run_groups(repo, root, execute), 1)
            self.assertEqual(len(called), 1)
            self.assertIn('security/csp.spec.ts', called[0])
            self.assertTrue((root / 'evidence/groups/calibration/tests/e2e/test-results/failure.txt').is_file())

    def test_success_requires_inner_cleanup_and_runs_exact_groups_in_order(self):
        with tempfile.TemporaryDirectory(prefix='nerve-linux-guest-') as directory:
            root = Path(directory).resolve(); repo = root / 'source'; repo.mkdir()
            calls = []
            def execute(args):
                calls.append(args)
                results = repo / 'tests/e2e/test-results'; results.mkdir(parents=True)
                (results / 'results.json').write_text(json.dumps(report(1 if len(calls) == 1 else 13)))
                (results / 'cleanup-receipt.json').write_text(json.dumps({'status': 'passed', 'cleanupStage': 'complete'}))
                return 0
            self.assertEqual(subject.run_groups(repo, root, execute), 0)
            self.assertEqual(len(calls), 2)
            self.assertIn('editor/paste-images.spec.ts', calls[1])
            self.assertTrue(all('--workers=1' in args for args in calls))

    def interrupt_when_ready(self, root, signum):
        # 等这一步真的跑起来再发信号；一直没跑起来就不发，免得信号落到测试进程自己头上
        def interrupt():
            deadline = time.monotonic() + 10
            while not (root / 'ready').exists():
                if time.monotonic() > deadline:
                    return
                time.sleep(.02)
            os.kill(os.getpid(), signum)
        thread = threading.Thread(target=interrupt, daemon=True); thread.start()
        return thread

    def test_stop_signal_waits_for_the_step_to_finish_its_own_cleanup(self):
        # 这一步的组长（像 pnpm）收到信号立刻退出，组里真正干活的（像 run.py）要一会儿才收尾完
        worker = ("import pathlib, signal, sys, time\n"
                  "root = pathlib.Path(sys.argv[1])\n"
                  "def stop(*unused):\n"
                  "    time.sleep(.6); (root / 'cleaned').write_text('yes'); sys.exit(0)\n"
                  "signal.signal(signal.SIGINT, stop)\n"
                  "(root / 'ready').write_text('yes')\n"
                  "time.sleep(30)\n")
        leader = ("import subprocess, sys, time\n"
                  "subprocess.Popen([sys.executable, '-c', sys.argv[2], sys.argv[1]])\n"
                  "time.sleep(30)\n")
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            before = signal.getsignal(signal.SIGINT)
            thread = self.interrupt_when_ready(root, signal.SIGINT)
            status = subject.run_step([sys.executable, '-c', leader, str(root), worker], root)
            thread.join()
            self.assertEqual(status, 130)
            self.assertTrue((root / 'cleaned').exists())
            self.assertIs(signal.getsignal(signal.SIGINT), before)

    def test_step_that_ignores_the_stop_is_killed_after_the_grace_period(self):
        stubborn = ("import pathlib, signal, sys, time\n"
                    "signal.signal(signal.SIGTERM, signal.SIG_IGN)\n"
                    "(pathlib.Path(sys.argv[1]) / 'ready').write_text('yes')\n"
                    "time.sleep(30)\n")
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            thread = self.interrupt_when_ready(root, signal.SIGTERM)
            started = time.monotonic()
            self.assertEqual(subject.run_step([sys.executable, '-c', stubborn, str(root)], root, grace=.5), 143)
            thread.join()
            self.assertLess(time.monotonic() - started, 10)

    def test_step_without_a_signal_returns_its_own_exit_code(self):
        self.assertEqual(subject.run_step([sys.executable, '-c', 'raise SystemExit(7)'], Path('/')), 7)

    def test_zero_exit_without_inner_cleanup_is_not_success(self):
        with tempfile.TemporaryDirectory(prefix='nerve-linux-guest-') as directory:
            root = Path(directory).resolve(); repo = root / 'source'; repo.mkdir()
            calls = []
            def execute(args):
                calls.append(args)
                return 0
            with self.assertRaises((OSError, ValueError)):
                subject.run_groups(repo, root, execute)
            self.assertEqual(len(calls), 1)

    def test_preflight_does_not_write_pass_when_complete_handle_query_fails(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory).resolve(); (root/'evidence').mkdir()
            def failed(path): raise RuntimeError('mapping-identity-mismatch')
            with self.assertRaises(RuntimeError):subject.handle_preflight(root,'before-install',failed)
            self.assertFalse((root/'evidence/preflight-before-install.json').exists())
            subject.handle_preflight(root,'before-install',lambda path: [])
            self.assertEqual(json.loads((root/'evidence/preflight-before-install.json').read_text()),
                             {'version':1,'phase':'before-install','completeQueryPassed':True})


if __name__ == '__main__':
    unittest.main()
