"""收到停止信号之后给命令多久自己收尾（run.py 的 --stop-grace）。用极小的 Python 子进程与假的会话观察，不起浏览器、不碰 Docker。"""
import contextlib
import io
import json
import signal
import sys
import time
import unittest
from unittest.mock import patch

import run as runner
from fixture_retention import ManagedFixture


class StoppingSession:
    """命令写下 ready 之后就要求停下：不必真的给测试进程发信号"""
    def __init__(self, ready):
        self.ready = ready
        self.failed = False

    def check(self, force=False):
        self.failed = self.failed or self.ready.exists()
        return not self.failed

    def record(self):
        return {"version": 1, "status": "stopped" if self.failed else "monitoring", "reason": "session-changed" if self.failed else None}


class StopGraceTests(unittest.TestCase):
    def refused(self, *args):
        with patch.object(sys, "argv", ["run.py", *args, "--", "true"]), contextlib.redirect_stderr(io.StringIO()) as errors:
            with self.assertRaises(SystemExit) as raised:
                runner.main()
        self.assertEqual(raised.exception.code, 2)
        return errors.getvalue()

    def test_only_container_runs_may_ask_for_longer(self):
        # 本机的浏览器、自检与测量照旧 10 秒：桌面会话出事时要尽快停下
        for kind in ("unit", "integration", "e2e", "measure", "native"):
            self.assertIn("--stop-grace", self.refused("--stop-grace", "60", kind))

    def test_grace_is_bounded(self):
        for seconds in ("0", "-1", "601"):
            self.assertIn("--stop-grace", self.refused("--stop-grace", seconds, "container"))

    def stop(self, *options, cleanup_seconds):
        """命令收到 SIGTERM 之后要 cleanup_seconds 秒才收得完；交回它的退出码与从停下到结束的秒数"""
        fixture = ManagedFixture()
        self.addCleanup(fixture.close)
        ready = fixture.path / "sample-ready"
        code = ("import pathlib,signal,sys,time; "
                f"signal.signal(signal.SIGTERM,lambda *_:(time.sleep({cleanup_seconds}),sys.exit(7))); "
                "pathlib.Path(sys.argv[1]).write_text('ready'); time.sleep(30)")
        args = ["run.py", "--repo", str(fixture.path), *options, "container", "--", sys.executable, "-c", code, str(ready)]
        started = time.monotonic()
        # 默认值改成 1 秒，免得真等 10 秒
        with patch.object(sys, "argv", args), patch.object(runner, "SessionGuard", return_value=StoppingSession(ready)), patch.object(runner, "STOP_GRACE", 1):
            self.assertEqual(runner.main(), 143)
        took = time.monotonic() - started
        fixture.capture()
        records = list((fixture.path / ".test-resources/runs").glob("*/run.json"))
        self.assertEqual(len(records), 1)
        data = json.loads(records[0].read_text())
        self.assertEqual(data["cleanupStage"], "complete", data.get("cleanupError"))
        return data["commandExitCode"], took

    def test_command_that_needs_longer_is_killed_after_the_default_grace(self):
        code, _ = self.stop(cleanup_seconds=20)
        self.assertEqual(code, -signal.SIGKILL)

    def test_longer_grace_lets_the_command_finish_its_own_cleanup(self):
        code, _ = self.stop("--stop-grace", "15", cleanup_seconds=3)
        self.assertEqual(code, 7)

    def test_longer_grace_still_ends_with_a_kill(self):
        code, took = self.stop("--stop-grace", "2", cleanup_seconds=20)
        self.assertEqual(code, -signal.SIGKILL)
        self.assertLess(took, 15)


if __name__ == "__main__":
    unittest.main()
