"""托管 Mac 先把 Safari 启动一次（M6-P6 S7）的单测：时钟、睡眠、open 与 ps 都换成假的，不启动 Safari。"""
import json
import os
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import urlopen

import ci_mac_safari as safari
import desktop_session

HOSTED_ENV = {"GITHUB_ACTIONS": "true", "RUNNER_ENVIRONMENT": "github-hosted", "RUNNER_OS": "macOS"}


class Machine:
    """假的机器：ps 的每次耗时按给定的顺序走，用完之后都是最后一个；钟只随读 ps、睡眠与 open 前进"""

    def __init__(self, reads, *, page_at=1.0, opened=0, open_seconds=0.5):
        self.now = 100.0
        self.reads = list(reads)
        self.page_at = page_at
        self.opened = opened
        self.open_seconds = open_seconds
        self.opens = 0
        self.launched = None

    def clock(self):
        return self.now

    def sleep(self, seconds):
        self.now += seconds

    def open(self):
        self.opens += 1
        self.launched = self.now
        self.now += self.open_seconds
        return {"returncode": self.opened, "durationMs": round(self.open_seconds * 1000)}

    def page_loaded(self):
        return self.page_at is not None and self.launched is not None and self.now >= self.launched + self.page_at

    def read(self):
        value = self.reads.pop(0) if len(self.reads) > 1 else self.reads[0]
        seconds, returncode = value if isinstance(value, tuple) else (value, 0)
        self.now += seconds
        return {"returncode": returncode, "durationMs": round(seconds * 1000)}

    def warm(self):
        return safari.warm(open_page=self.open, page_loaded=self.page_loaded, read=self.read, clock=self.clock, sleep=self.sleep)


class WarmTests(unittest.TestCase):
    def test_waits_until_ps_has_been_quick_for_the_whole_quiet_window(self):
        machine = Machine([0.1])
        value = machine.warm()
        self.assertTrue(value["quiet"])
        self.assertEqual(machine.opens, 1)
        self.assertGreaterEqual(value["waitedSeconds"], safari.QUIET_SECONDS)
        self.assertLess(value["waitedSeconds"], safari.QUIET_SECONDS + 10)
        self.assertEqual(value["slow"], [])

    def test_a_slow_read_starts_the_quiet_window_again(self):
        # 第 29 轮的样子：启动之后几秒，一次 ps 读了 15.9 秒
        machine = Machine([0.2, 0.2, 15.9, 0.2])
        value = machine.warm()
        self.assertTrue(value["quiet"])
        self.assertEqual(value["slowestSeconds"], 15.9)
        self.assertEqual([entry["seconds"] for entry in value["slow"]], [15.9])
        # 慢的那一次读完之后，重新数满整段
        self.assertGreaterEqual(value["waitedSeconds"], value["slow"][0]["finishedAt"] + safari.QUIET_SECONDS)

    def test_a_failed_read_counts_as_slow(self):
        machine = Machine([(0.1, 1), 0.1])
        value = machine.warm()
        self.assertTrue(value["quiet"])
        self.assertEqual(len(value["slow"]), 1)

    def test_never_quiet_gives_up_at_the_limit(self):
        machine = Machine([safari.QUICK_SECONDS + 1])
        value = machine.warm()
        self.assertFalse(value["quiet"])
        self.assertGreaterEqual(value["waitedSeconds"], safari.LIMIT_SECONDS)
        self.assertLessEqual(len(value["slow"]), safari.SLOW_KEPT)
        self.assertGreater(value["slowReads"], safari.SLOW_KEPT)

    def test_the_quiet_window_starts_only_after_safari_has_asked_for_the_page(self):
        machine = Machine([0.1], page_at=40.0)
        value = machine.warm()
        self.assertTrue(value["quiet"])
        self.assertGreaterEqual(value["pageAfterSeconds"], 40.0)
        self.assertGreaterEqual(value["waitedSeconds"], 40.0 + safari.QUIET_SECONDS)

    def test_a_page_never_asked_for_is_not_warm(self):
        value = Machine([0.1], page_at=None).warm()
        self.assertFalse(value["quiet"])
        self.assertIsNone(value["pageAfterSeconds"])

    def test_safari_that_does_not_open_stops_at_once(self):
        machine = Machine([0.1], opened=1)
        value = machine.warm()
        self.assertFalse(value["quiet"])
        self.assertEqual(value["reads"], 0)
        self.assertEqual(value["open"]["returncode"], 1)

    def test_reads_at_the_pace_of_the_session_guard_and_is_stricter_than_its_limit(self):
        self.assertEqual(safari.READ_INTERVAL, desktop_session.CHECK_INTERVAL)
        self.assertLess(safari.QUICK_SECONDS, desktop_session.PS_TIMEOUT)


class PageTests(unittest.TestCase):
    def test_serves_one_static_page_on_loopback_and_notes_that_it_was_asked_for(self):
        with safari.page_server() as page:
            self.assertRegex(page.url, r"^http://127\.0\.0\.1:\d+/$")
            self.assertFalse(page.loaded())
            # 别的地址（浏览器自己要的图标等）不算这张页被要过
            with self.assertRaises(HTTPError) as missing:
                urlopen(page.url + "favicon.ico", timeout=5)
            missing.exception.close()
            self.assertEqual(missing.exception.code, 404)
            self.assertFalse(page.loaded())
            with urlopen(page.url, timeout=5) as response:
                body = response.read().decode("utf-8")
            self.assertIn("NerveOffice", body)
            self.assertTrue(page.loaded())


class MainTests(unittest.TestCase):
    def run_main(self, value):
        with patch.dict(os.environ, HOSTED_ENV), patch.object(safari, "warm_up", return_value=value), patch("builtins.print") as printed:
            code = safari.main(["ci_mac_safari.py", "warm"])
        return code, [call.args[0] for call in printed.call_args_list]

    def test_quiet_exits_zero_with_the_facts_in_one_notice(self):
        code, lines = self.run_main({"quiet": True, "slowestSeconds": 3.2})
        self.assertEqual(code, 0)
        self.assertEqual(json.loads(lines[0]), {"quiet": True, "slowestSeconds": 3.2})
        self.assertEqual([line.split(" ", 1)[0] for line in lines[1:]], ["::notice"])

    def test_not_quiet_exits_one_with_an_error(self):
        code, lines = self.run_main({"quiet": False, "slowestSeconds": 30.0})
        self.assertEqual(code, 1)
        self.assertEqual([line.split(" ", 1)[0] for line in lines[1:]], ["::error"])

    def test_rejects_other_arguments_and_never_opens_safari_outside_a_github_hosted_mac(self):
        with patch.object(safari, "warm_up", side_effect=AssertionError("不应执行")), patch("builtins.print"):
            self.assertEqual(safari.main(["ci_mac_safari.py"]), 2)
            self.assertEqual(safari.main(["ci_mac_safari.py", "other"]), 2)
            for missing in HOSTED_ENV:
                environment = {name: value for name, value in HOSTED_ENV.items() if name != missing}
                with self.subTest(missing=missing), patch.dict(os.environ, environment, clear=True):
                    self.assertEqual(safari.main(["ci_mac_safari.py", "warm"]), 3)


if __name__ == "__main__":
    unittest.main()
