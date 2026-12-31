import hashlib
import json
from pathlib import Path
import tempfile
import unittest

import linux_browser_evidence as subject
from git_repository import git as command


def report(count=1):
    return {'config': {}, 'errors': [], 'stats': {'expected': count, 'unexpected': 0, 'flaky': 0, 'skipped': 0},
            'suites': [{'specs': [{'ok': True, 'tests': [{'projectName': 'chromium', 'expectedStatus': 'passed',
                                                       'status': 'expected', 'results': [{'status': 'passed', 'retry': 0}]}]}
                                  for unused in range(count)]}]}


def full_report(browser='webkit', passed=2, skipped=1, projects=None, part=None):
    """part 是 E2E_PART：Playwright 把第几片写在报告的 config.shard 里，没有分片时是 null"""
    projects = list(projects or [browser, 'crash-' + browser] + (['restart'] if browser == 'chromium' else []))
    shard = part.split(':')[1].split('/') if part is not None and part.startswith('browsers:') else None
    def case(project, index, outcome):
        status = 'expected' if outcome == 'passed' else 'skipped'
        return {'title': '%s %d' % (outcome, index), 'file': 'editor/sample.spec.ts', 'ok': True,
                'tests': [{'projectName': project, 'expectedStatus': outcome, 'status': status,
                           'results': [{'status': outcome, 'retry': 0}]}]}
    return {'config': {'shard': None if shard is None else {'total': int(shard[1]), 'current': int(shard[0])}}, 'errors': [],
            'stats': {'expected': passed * len(projects), 'unexpected': 0, 'flaky': 0, 'skipped': skipped},
            'suites': [{'specs': [], 'suites': [{'specs': [case(project, index, 'passed') for project in projects for index in range(passed)]
                                                         + [case(projects[0], index, 'skipped') for index in range(skipped)]}]}]}


# 全套各跑哪几段、每段有哪些项目：chromium 一段跑完；webkit 的浏览器项目分三片，崩溃项目排在最后（E2E_PART）
PARTS = {
    'chromium': [('chromium', None, ('chromium', 'crash-chromium', 'restart'))],
    'webkit': [('webkit-1', 'browsers:1/3', ('webkit',)), ('webkit-2', 'browsers:2/3', ('webkit',)), ('webkit-3', 'browsers:3/3', ('webkit',)),
               ('webkit-after', 'after-browsers', ('crash-webkit',))],
}


def part_command(browser, part):
    return ['env', 'E2E_BROWSERS=' + browser, *([] if part is None else ['E2E_PART=' + part]),
            'pnpm', '--filter', '@nerve-office/e2e', 'run', 'test', '--workers=3']


def execution_fixture(suite='calibration'):
    commands = [
        ['pnpm', 'install', '--frozen-lockfile', '--ignore-scripts', '--store-dir', '/owned/pnpm-store'],
        ['pnpm', '--filter', '@nerve-office/api...', 'run', 'build'],
        ['pnpm', '--filter', '@nerve-office/web', 'run', 'build:e2e'],
    ]
    base = ['pnpm', '--filter', '@nerve-office/e2e', 'run', 'test']
    if suite in ('chromium', 'webkit'):
        commands.extend(part_command(suite, part) for unused, part, unused_projects in PARTS[suite])
    elif suite == 'calibration':
        commands.extend([base + files + ['--project=chromium', '--workers=1', '--grep=US-M5-14'] for files in (
            ['security/csp.spec.ts'], ['editor/image-input.spec.ts', 'editor/image-policy.spec.ts',
                                     'editor/links.spec.ts', 'editor/paste-images.spec.ts'])])
    else:
        commands.append(base + ['editor/selftest.spec.ts', 'editor/selftest-next.spec.ts',
                                '--project=chromium', '--workers=1', '--max-failures=1'])
    return {'version': 1, 'suite': suite, 'status': 0, 'steps': [{'status': 0, 'command': args} for args in commands]}


class EvidenceTests(unittest.TestCase):
    def test_profile_rejects_unknown_selection(self):
        for selection in ('full', '', ['selftest'], 'selftest --grep=one', 'chrome', 'msedge', 'chromium,webkit'):
            with self.subTest(selection=selection), self.assertRaisesRegex(ValueError, 'linux-browser-fixed-suite-only'):
                subject.linux_profile(selection)

    def test_full_suite_selects_one_browser_and_leaves_the_rest_to_the_playwright_config(self):
        # 不写文件、不写 --project、不写重试与时限：跑哪些项目由 playwright.config.ts 按 E2E_BROWSERS 与 E2E_PART 定
        for browser, parts in PARTS.items():
            groups = subject.linux_profile(browser)
            self.assertEqual(groups, [{'name': name, 'browser': browser, 'workers': 3, **({} if part is None else {'part': part})}
                                      for name, part, unused in parts])
            self.assertEqual([subject.group_command(group) for group in groups], [part_command(browser, part) for unused, part, unused_projects in parts])

    def test_full_parts_must_add_up_to_the_whole(self):
        def groups(*parts):
            return [{'name': name, 'browser': 'webkit', 'workers': 3, **({} if part is None else {'part': part})} for name, part in parts]
        whole = groups(('webkit', None))
        halves = groups(('webkit-1', 'browsers:1/2'), ('webkit-2', 'browsers:2/2'), ('webkit-after', 'after-browsers'))
        thirds = groups(('webkit-1', 'browsers:1/3'), ('webkit-2', 'browsers:2/3'), ('webkit-3', 'browsers:3/3'), ('webkit-after', 'after-browsers'))
        for valid in (whole, halves, thirds):
            self.assertTrue(subject.full_profile('webkit', valid))
        first, second, after = halves
        for name, invalid in {
            'empty': [], 'not-a-list': {}, 'missing-shard': [first, after], 'missing-after': [first, second],
            'after-first': [after, first, second], 'swapped': [second, first, after], 'repeated': [first, first, after],
            'wrong-total': [first, thirds[1], after], 'whole-and-parts': [*whole, *halves],
            'single-shard': groups(('webkit-1', 'browsers:1/1'), ('webkit-after', 'after-browsers')),
            'other-name': [{**first, 'name': 'webkit'}, second, after], 'other-browser': [{**first, 'browser': 'chromium'}, second, after],
            'extra-key': [{**first, 'args': []}, second, after], 'workers': [{**first, 'workers': 7}, second, after],
            'no-workers': [{key: value for key, value in first.items() if key != 'workers'}, second, after],
        }.items():
            with self.subTest(name=name):
                self.assertFalse(subject.full_profile('webkit', invalid))

    def test_full_result_lists_platform_skips_and_requires_every_project_of_that_part(self):
        for browser, parts in PARTS.items():
            for group, (unused, part, projects) in zip(subject.linux_profile(browser), parts):
                with self.subTest(group=group['name']):
                    outcome = subject.validate_group(full_report(browser, projects=projects, part=part), group)
                    self.assertEqual(outcome['projects'], {name: {'passed': 2, 'skipped': 1 if name == projects[0] else 0} for name in projects})
                    self.assertEqual(outcome['skipped'], [{'project': projects[0], 'file': 'editor/sample.spec.ts', 'title': 'skipped 0'}])
        # 一段里跑到了别的段的项目、或者少跑了自己的，都不算
        first, *unused_shards, after = subject.linux_profile('webkit')
        for group, projects in ((first, ('webkit', 'crash-webkit')), (first, ('crash-webkit',)), (after, ('webkit',)), (after, ('crash-webkit', 'webkit'))):
            with self.subTest(group=group['name'], projects=projects), self.assertRaisesRegex(ValueError, 'test-results-project'):
                subject.validate_group(full_report('webkit', projects=projects, part=group['part']), group)
        # 三片的项目都叫 webkit，条数只能与自己那份比：放错了片的报告按报告里写的第几片认出来（P4 收官前评审 CX10）
        second = unused_shards[0]
        for group, part, projects in ((second, 'browsers:1/3', ('webkit',)), (first, 'browsers:1/2', ('webkit',)), (first, None, ('webkit',)),
                                      (after, 'browsers:1/3', ('crash-webkit',)), (subject.linux_profile('chromium')[0], 'browsers:1/3', None)):
            with self.subTest(group=group['name'], part=part), self.assertRaisesRegex(ValueError, 'test-results-shard'):
                subject.validate_group(full_report(group['browser'], projects=projects, part=part), group)
        group = subject.linux_profile('chromium')[0]
        def broken(change):
            value = full_report('chromium'); change(value); return value
        specs = lambda value: value['suites'][0]['suites'][0]['specs']
        def only(value, project):
            specs(value)[:] = [spec for spec in specs(value) if spec['tests'][0]['projectName'] != project]
            value['stats']['expected'] -= 2
        cases = {
            'failed': lambda value: value['stats'].update(unexpected=1),
            'flaky': lambda value: value['stats'].update(flaky=1),
            'error': lambda value: value['errors'].append({'message': 'fixture'}),
            'missing-case': lambda value: specs(value).pop(0),
            'unlisted-skip': lambda value: value['stats'].update(skipped=0),
            # 没有跑到的，Playwright 给的状态也是 skipped：预期是通过，没有结果，或者只有一次中断时补上的 skipped
            'did-not-run': lambda value: specs(value)[-1]['tests'][0].update(expectedStatus='passed', results=[]),
            'did-not-run-with-result': lambda value: specs(value)[-1]['tests'][0].update(expectedStatus='passed'),
            'skip-without-result': lambda value: specs(value)[-1]['tests'][0].update(results=[]),
            'no-crash-project': lambda value: only(value, 'crash-chromium'),
            'no-restart-project': lambda value: only(value, 'restart'),
            'other-project': lambda value: specs(value)[0]['tests'][0].update(projectName='webkit'),
            'retried': lambda value: specs(value)[0]['tests'][0]['results'][0].update(retry=1),
            'interrupted': lambda value: specs(value)[0]['tests'][0]['results'][0].update(status='interrupted'),
            'unexpected-status': lambda value: specs(value)[0]['tests'][0].update(status='unexpected'),
            'environment': lambda value: value.update(config={'webServer': {'env': {'PRIVATE': 'fixture-only'}}}),
        }
        for name, change in cases.items():
            with self.subTest(name=name), self.assertRaises(ValueError):
                subject.validate_group(broken(change), group)

    def test_fixed_group_keeps_the_exact_count_rule(self):
        group = subject.linux_profile('selftest')[0]
        self.assertEqual(subject.validate_group(report(29), group), {'projects': {'chromium': {'passed': 29, 'skipped': 0}}, 'skipped': []})
        for value in (report(28), report(30), full_report('chromium')):
            with self.assertRaises(ValueError):
                subject.validate_group(value, group)

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='nerve-linux-evidence-')
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve()
        self.repo = self.root / 'repo'; self.repo.mkdir()
        command(self.repo, 'init', '-q', '--template=')
        command(self.repo, 'config', 'user.email', 'fixture@example.invalid')
        command(self.repo, 'config', 'user.name', 'Fixture')
        command(self.repo, 'config', 'commit.gpgsign', 'false')
        (self.repo / 'input.txt').write_text('source\n')
        command(self.repo, 'add', '.')
        command(self.repo, 'commit', '-qm', 'fixture')

    def snapshot(self):
        return subject.snapshot_source(self.repo, self.root / 'copy', self.root / 'source.json')

    def test_copy_has_committed_bytes_and_no_git_or_ignored_data(self):
        (self.repo / '.git' / 'private-data').write_text('keep')
        proof = self.snapshot()
        self.assertEqual((self.root / 'copy/input.txt').read_bytes(), b'source\n')
        self.assertFalse((self.root / 'copy/.git').exists())
        self.assertEqual(proof['head'], command(self.repo, 'rev-parse', 'HEAD').decode().strip())
        subject.verify_source(self.root / 'copy', proof)

    def test_dirty_or_untracked_source_is_refused_before_copy(self):
        (self.repo / 'input.txt').write_text('unfinished')
        with self.assertRaisesRegex(ValueError, 'source-dirty'):
            self.snapshot()
        self.assertFalse((self.root / 'copy').exists())

    def test_source_symlink_is_refused_even_when_committed(self):
        (self.repo / 'escape').symlink_to(self.root / 'other')
        command(self.repo, 'add', '.'); command(self.repo, 'commit', '-qm', 'link')
        with self.assertRaisesRegex(ValueError, 'source-mode'):
            self.snapshot()

    def test_relative_license_link_with_tracked_regular_target_is_preserved(self):
        licenses = self.repo / 'licenses/platform'; licenses.mkdir(parents=True)
        (self.repo / 'licenses/LICENSE').write_text('license fixture')
        (licenses / 'LICENSE').symlink_to('../LICENSE')
        command(self.repo, 'add', '.'); command(self.repo, 'commit', '-qm', 'license')
        proof = self.snapshot()
        self.assertTrue((self.root / 'copy/licenses/platform/LICENSE').is_symlink())
        self.assertEqual((self.root / 'copy/licenses/platform/LICENSE').read_text(), 'license fixture')
        subject.verify_source(self.root / 'copy', proof)
        (self.root / 'copy/licenses/platform/LICENSE').unlink()
        (self.root / 'copy/licenses/platform/LICENSE').symlink_to('../../input.txt')
        with self.assertRaises(ValueError):
            subject.verify_source(self.root / 'copy', proof)

    def test_wrong_permissions_name_the_file_before_copy(self):
        # `pnpm patch-commit` 写出来的补丁是 600，git 只记可执行位、看不出差别（M6-P4 S7 遇到过，当时报的是字节对不上）
        (self.repo / 'input.txt').chmod(0o600)
        with self.assertRaisesRegex(ValueError, 'source-mode: input.txt'):
            self.snapshot()
        self.assertFalse((self.root / 'copy').exists())
        (self.repo / 'input.txt').chmod(0o644)
        proof = self.snapshot()
        (self.root / 'copy/input.txt').chmod(0o600)
        with self.assertRaisesRegex(ValueError, 'source-mode: input.txt'):
            subject.verify_source(self.root / 'copy', proof)

    def test_drift_and_parent_symlink_fail_verification(self):
        proof = self.snapshot()
        (self.root / 'copy/input.txt').write_text('drift')
        with self.assertRaisesRegex(ValueError, 'source-bytes'):
            subject.verify_source(self.root / 'copy', proof)
        (self.root / 'copy/input.txt').unlink()
        (self.root / 'copy/input.txt').symlink_to(self.repo / 'input.txt')
        with self.assertRaisesRegex(ValueError, 'source-mode'):
            subject.verify_source(self.root / 'copy', proof)

    def test_sdk_proof_checks_actual_bytes_and_patch_set(self):
        patches = self.repo / 'patches'; patches.mkdir()
        package = self.repo / 'apps/web/node_modules/@example/sdk'; package.mkdir(parents=True)
        (package / 'package.json').write_text('{"version":"1.0.1"}')
        (package / 'entry.js').write_bytes(b'fixed')
        patch = b'+++ b/entry.js\n'
        (patches / 'sdk.patch').write_bytes(patch)
        manifest = {'package': '@example/sdk', 'version': '1.0.1', 'patch': 'patches/sdk.patch',
                    'patchSha256': hashlib.sha256(patch).hexdigest(), 'entry': 'entry.js',
                    'patchedEsSha256': hashlib.sha256(b'fixed').hexdigest()}
        (patches / 'sdk.json').write_text(json.dumps(manifest))
        proof = subject.installed_patches(self.repo)
        self.assertEqual(proof['@example/sdk']['version'], '1.0.1')
        (package / 'entry.js').write_bytes(b'wrong')
        with self.assertRaisesRegex(ValueError, 'patch-installed-bytes'):
            subject.installed_patches(self.repo)

    def test_result_requires_every_original_case_without_skips_retries_or_errors(self):
        self.assertEqual(subject.validate_results(report(13), 13), 13)
        for field in ('skipped', 'unexpected', 'flaky'):
            value = report(); value['stats'][field] = 1
            with self.assertRaises(ValueError):
                subject.validate_results(value, 1)
        value = report(); value['suites'][0]['specs'][0]['tests'][0]['results'][0]['retry'] = 1
        with self.assertRaises(ValueError):
            subject.validate_results(value, 1)
        with self.assertRaises(ValueError):
            subject.validate_results(report(), 13)

    def test_result_refuses_serialized_server_environment(self):
        value = report(); value['config'] = {'webServer': {'env': {'PRIVATE': 'fixture-only'}}}
        with self.assertRaisesRegex(ValueError, 'serialized-webserver-environment'):
            subject.validate_results(value, 1)

    def test_group_collection_omits_profile_and_is_repeatable(self):
        group = self.root / 'group'; results = group / 'tests/e2e/test-results'
        results.mkdir(parents=True)
        (results / 'results.json').write_text(json.dumps(report()))
        (results / 'persistent-profiles/example').mkdir(parents=True)
        (results / 'persistent-profiles/example/cache').write_bytes(b'not a report')
        html = group / 'tests/e2e/playwright-report'; html.mkdir()
        (html / 'index.html').write_text('<html>fixture</html>')
        target = self.root / 'export'
        run = '0199a2c4-1111-7000-8000-111111111111'
        subject.collect_group(group, target, run, 1)
        subject.collect_group(group, target, run, 1)
        self.assertTrue((target / 'test-results/results.json').is_file())
        self.assertFalse((target / 'test-results/persistent-profiles/example/cache').exists())
        self.assertTrue((results / 'persistent-profiles/example/cache').exists())

    def test_unsafe_report_is_refused_before_export(self):
        group = self.root / 'group'; results = group / 'tests/e2e/test-results'; results.mkdir(parents=True)
        value = report(); value['config'] = {'webServer': {'env': {'PRIVATE': 'fixture-only'}}}
        (results / 'results.json').write_text(json.dumps(value))
        target = self.root / 'export'
        with self.assertRaisesRegex(ValueError, 'serialized-webserver-environment'):
            subject.collect_group(group, target, 'fixture', 1)
        self.assertFalse(target.exists())

    def test_json_input_is_bounded_and_refuses_symlink_or_duplicate_keys(self):
        path = self.root / 'bounded.json'; path.write_text('{"fixture":"too long"}')
        with self.assertRaisesRegex(ValueError, 'evidence-json-budget'):
            subject.read_json(path, limit=8)
        alias = self.root / 'alias.json'; alias.symlink_to(path)
        with self.assertRaises(OSError):
            subject.read_json(alias)
        path.write_text('{"version":1,"version":2}')
        with self.assertRaises(ValueError):
            subject.read_json(path)

    def test_missing_or_mismatched_guest_proofs_cannot_pass(self):
        root = self.root / 'owned'; root.mkdir(); evidence = root / 'evidence'; evidence.mkdir()
        with self.assertRaises((OSError, ValueError)):
            subject.validate_guest_evidence(root)
        (root / 'source.json').write_text(json.dumps({'head': 'fixture-head', 'files': [{'path': 'input'}]}))
        patches = {str(index): {'fixture': index} for index in range(3)}
        (root / 'host-patches.json').write_text(json.dumps(patches))
        fixtures = {
            'source-before.json': {'head': 'fixture-head', 'files': 1, 'verified': True},
            'source-after.json': {'head': 'fixture-head', 'files': 1, 'verified': True},
            'patches-before.json': patches, 'patches-after.json': patches,
            'versions.json': {'platform': 'Linux', 'machine': 'aarch64', 'node': 'v24.21.0', 'pnpm': subject.pinned_pnpm(subject.REPO),
                              'playwright': subject.pinned_playwright(subject.REPO), 'osRelease': 'VERSION_ID="24.04"'},
            'execution.json': execution_fixture(),
            'preflight-before-install.json': {'version': 1, 'phase': 'before-install', 'completeQueryPassed': True},
            'preflight-after-pnpm.json': {'version': 1, 'phase': 'after-pnpm', 'completeQueryPassed': True},
        }
        for name, value in fixtures.items():
            (evidence / name).write_text(json.dumps(value))
        self.assertTrue(subject.validate_guest_evidence(root)['verified'])
        for name, original in fixtures.items():
            (evidence / name).write_text('{}')
            with self.subTest(name=name), self.assertRaises(ValueError):
                subject.validate_guest_evidence(root)
            (evidence / name).write_text(json.dumps(original))
        (evidence / 'versions.json').write_text(json.dumps({**fixtures['versions.json'], 'pnpm': '0.0.1'}))
        with self.assertRaisesRegex(ValueError, 'guest-version-proof'):
            subject.validate_guest_evidence(root)
        (evidence / 'versions.json').write_text(json.dumps(fixtures['versions.json']))
        for path in (root / 'host-patches.json', evidence / 'patches-before.json', evidence / 'patches-after.json'):
            path.write_text('{}')
        with self.assertRaisesRegex(ValueError, 'guest-sdk-proof'):
            subject.validate_guest_evidence(root)
        for path in (root / 'host-patches.json', evidence / 'patches-before.json', evidence / 'patches-after.json'):
            path.write_text(json.dumps(patches))
        for mutation in ('suite', 'command'):
            value = execution_fixture()
            if mutation == 'suite':
                value['suite'] = 'selftest'
            else:
                value['steps'][-1]['command'].append('--grep=one-case')
            (evidence / 'execution.json').write_text(json.dumps(value))
            with self.subTest(mutation=mutation), self.assertRaisesRegex(ValueError, 'guest-execution-proof'):
                subject.validate_guest_evidence(root)
        for suite in ('selftest', 'chromium', 'webkit'):
            (evidence / 'execution.json').write_text(json.dumps(execution_fixture(suite)))
            self.assertTrue(subject.validate_guest_evidence(root, suite)['verified'])
        with self.assertRaisesRegex(ValueError, 'guest-execution-proof'):
            subject.validate_guest_evidence(root)

    def test_pnpm_version_is_the_exact_pin_of_the_root_manifest(self):
        manifest = self.root / 'package.json'
        manifest.write_text('{"packageManager":"pnpm@1.23.4"}')
        self.assertEqual(subject.pinned_pnpm(self.root), '1.23.4')
        for value in ('{}', '{"packageManager":"pnpm@^1.23.4"}', '{"packageManager":"npm@1.23.4"}'):
            manifest.write_text(value)
            with self.subTest(value=value), self.assertRaisesRegex(ValueError, 'pnpm-pin'):
                subject.pinned_pnpm(self.root)

    def test_playwright_version_is_the_exact_pin_of_the_workspace_catalog(self):
        workspace = self.root / 'pnpm-workspace.yaml'
        workspace.write_text("catalog:\n  '@playwright/test': 1.23.4\n  eslint-plugin-playwright: 2.0.0\n")
        self.assertEqual(subject.pinned_playwright(self.root), '1.23.4')
        for value in ('catalog: {}\n', "catalog:\n  '@playwright/test': ^1.23.4\n",
                      "catalog:\n  '@playwright/test': 1.23.4\ncatalogs:\n  '@playwright/test': 1.23.5\n"):
            workspace.write_text(value)
            with self.subTest(value=value), self.assertRaisesRegex(ValueError, 'playwright-pin'):
                subject.pinned_playwright(self.root)

    def test_unexpected_group_is_retained_instead_of_ignored(self):
        root = self.root / 'owned'; group = root / 'evidence/groups/unapproved'
        group.mkdir(parents=True)
        (group / 'diagnostic.txt').write_text('unique original')
        output = self.root / 'output'; output.mkdir()
        result = subject.collect_all(root, output)
        self.assertFalse(result['safeToRelease'])
        self.assertIn('unexpected-group', result['errors'])
        self.assertEqual((group / 'diagnostic.txt').read_text(), 'unique original')

    def test_selftest_collection_uses_29_and_exports_failed_evidence_for_cleanup(self):
        for count in (29, 28):
            root = self.root / ('owned' + str(count)); output = self.root / ('out' + str(count)); output.mkdir()
            group = root / 'evidence/groups/selftest/tests/e2e'; results = group / 'test-results'; results.mkdir(parents=True)
            (results / 'results.json').write_text(json.dumps(report(count)))
            (results / 'cleanup-receipt.json').write_text(json.dumps({'runId': 'inner', 'status': 'passed', 'cleanupStage': 'complete'}))
            html = group / 'playwright-report'; html.mkdir(); (html / 'index.html').write_text('<html>fixture</html>')
            inner = root / 'source/.test-resources/runs/inner'; inner.mkdir(parents=True)
            (inner / 'run.json').write_text(json.dumps({'runId': 'inner', 'status': 'passed', 'cleanupStage': 'complete', 'publicationComplete': True}))
            result = subject.collect_all(root, output, 'selftest')
            self.assertTrue(result['safeToRelease'])
            self.assertFalse(result['passed'])  # Complete source/SDK proofs intentionally absent.
            self.assertEqual([g['group'] for g in result['groups']], ['selftest'])
            self.assertEqual(result['errors'], ['guest-proof-incomplete'] if count == 29 else ['selftest-product-failed'])
            self.assertEqual(json.loads((output / 'selftest/test-results/results.json').read_text())['stats']['expected'], count)

    def published_group(self, root, name, run_id, value, status):
        """容器里跑完、已经发布报告的一段：报告、清理回执与内层台账"""
        group = root / 'evidence/groups' / name / 'tests/e2e'; results = group / 'test-results'; results.mkdir(parents=True)
        (results / 'results.json').write_text(json.dumps(value))
        (results / 'cleanup-receipt.json').write_text(json.dumps({'runId': run_id, 'status': status, 'cleanupStage': 'complete'}))
        html = group / 'playwright-report'; html.mkdir(); (html / 'index.html').write_text('<html>fixture</html>')
        inner = root / 'source/.test-resources/runs' / run_id; inner.mkdir(parents=True)
        (inner / 'run.json').write_text(json.dumps({'runId': run_id, 'status': status, 'cleanupStage': 'complete', 'publicationComplete': True}))

    def test_full_collection_records_what_ran_and_keeps_failed_evidence(self):
        for name in ('passed', 'failed'):
            root = self.root / ('owned-' + name); output = self.root / ('out-' + name); output.mkdir()
            for index, (part, shard, projects) in enumerate(PARTS['webkit']):
                value = full_report('webkit', projects=projects, part=shard); failed = name == 'failed' and index == 0
                if name == 'failed' and part == 'webkit-after':
                    break  # 浏览器项目有一片没通过，崩溃项目没跑
                if failed:
                    value['stats'].update(unexpected=1, expected=value['stats']['expected'] - 1)
                self.published_group(root, part, 'inner-%d' % index, value, 'failed' if failed else 'passed')
            summary = subject.collect_all(root, output, 'webkit')
            self.assertTrue(summary['safeToRelease'])
            for part in ('webkit-1', 'webkit-2', 'webkit-3'):
                self.assertTrue((output / part / 'test-results/results.json').is_file())
            if name == 'passed':
                self.assertEqual(summary['errors'], ['guest-proof-incomplete'])  # 源码与 SDK 的证明不在这份小样例里
                self.assertEqual([group['outcome']['projects'] for group in summary['groups']],
                                 [*[{'webkit': {'passed': 2, 'skipped': 1}}] * 3, {'crash-webkit': {'passed': 2, 'skipped': 1}}])
            else:
                self.assertEqual(summary['errors'], ['webkit-1-product-failed', 'webkit-after-missing'])
                self.assertEqual([('outcome' in group) for group in summary['groups']], [False, True, True])

    def test_unpublished_inner_report_requests_retention_without_exporting_it(self):
        root = self.root / 'owned'; run = root / 'source/.test-resources/runs/inner'; run.mkdir(parents=True)
        (run / 'run.json').write_text(json.dumps({'runId': 'inner', 'status': 'passed', 'cleanupStage': 'complete',
                                                'publicationComplete': False, 'reportSafety': {'status': 'rejected'}}))
        original = run / 'reports/test-results/results.json'; original.parent.mkdir(parents=True)
        original.write_text('{"fixture":"rejected-original"}')
        output = self.root / 'output'; output.mkdir()
        summary = subject.collect_all(root, output)
        self.assertFalse(summary['safeToRelease'])
        self.assertTrue(original.exists())
        self.assertFalse((output / 'calibration').exists())

    def test_safe_failed_group_is_exported_and_allows_temporary_environment_release(self):
        root = self.root / 'owned'
        inner = root / 'source/.test-resources/runs/inner'; inner.mkdir(parents=True)
        (inner / 'run.json').write_text(json.dumps({'runId': 'inner', 'status': 'failed', 'cleanupStage': 'complete', 'publicationComplete': True}))
        (inner / 'reports').mkdir()
        (inner / 'reports/command.log').write_bytes(b'original inner log')
        group = root / 'evidence/groups/calibration/tests/e2e'
        results = group / 'test-results'; results.mkdir(parents=True)
        value = report(); value['stats']['unexpected'] = 1; value['stats']['expected'] = 0
        (results / 'results.json').write_text(json.dumps(value))
        (results / 'cleanup-receipt.json').write_text(json.dumps({'runId': 'inner', 'status': 'failed', 'cleanupStage': 'complete'}))
        html = group / 'playwright-report'; html.mkdir(); (html / 'index.html').write_text('<html>failure</html>')
        output = self.root / 'output'; output.mkdir()
        summary = subject.collect_all(root, output)
        self.assertTrue(summary['safeToRelease'])
        self.assertFalse(summary['passed'])
        self.assertTrue((output / 'calibration/test-results/results.json').is_file())
        self.assertEqual((output / 'inner-runs/inner/run.json').read_bytes(), (inner / 'run.json').read_bytes())
        self.assertEqual((output / 'inner-runs/inner/reports/command.log').read_bytes(), b'original inner log')

    def test_filtered_run_residue_still_prevents_volume_release(self):
        root=self.root/'exported';root.mkdir();output=self.root/'output';output.mkdir()
        (root/'transport.json').write_text(json.dumps({'version':1,'sections':[
            {'section':'runs','unknownRunResidue':True}]}))
        self.assertFalse(subject.collect_all(root,output)['safeToRelease'])

    def test_transport_receipt_must_match_the_selected_suite(self):
        for recorded in ('selftest', 'calibration', None):
            with self.subTest(recorded=recorded):
                root=self.root/('transport-'+str(recorded));root.mkdir()
                output=self.root/('output-'+str(recorded));output.mkdir()
                (root/'transport.json').write_text(json.dumps({'version':1,'suite':recorded,'sections':[
                    {'section':'evidence'}, {'section':'runs','unknownRunResidue':False}]}))
                result=subject.collect_all(root,output,'selftest')
                self.assertEqual(result['safeToRelease'],recorded=='selftest')
                self.assertFalse(result['passed'])  # No product report in this small fixture.

    def test_published_budget_counts_metadata_and_inner_logs_not_only_group_payload(self):
        output=self.root/'output';output.mkdir()
        (output/'transport.json').write_bytes(b'x'*700)
        (output/'inner-runs').mkdir();(output/'inner-runs/log.txt').write_bytes(b'x'*400)
        with self.assertRaises(ValueError):subject.report_bytes(output,limit=1024)
        self.assertEqual(subject.report_bytes(output,limit=2048),1100)


if __name__ == '__main__':
    unittest.main()
