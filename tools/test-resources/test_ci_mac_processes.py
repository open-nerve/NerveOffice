"""托管 Mac 系统进程记录（M6-P2 S11，需求方 2026-12-05）的单测：只记可执行文件名与个数、内存，按间隔记、收到停止或到时限记下最后一条，
stop 核对记录完整并给出摘要，工作流调用的子命令与目录和这里一致。"""
import json
import os
from pathlib import Path
import re
import signal
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import ci_mac_processes as sampler

# GitHub 托管的 Mac 上这三个变量的取值（同 test_ci_mac_probe.py）
HOSTED_ENV = {"GITHUB_ACTIONS": "true", "RUNNER_ENVIRONMENT": "github-hosted", "RUNNER_OS": "macOS"}
PS_TEXT = "\n".join([
    "  1024 /usr/libexec/logd",
    "  2048 /System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.WebContent.xpc/Contents/MacOS/com.apple.WebKit.WebContent",
    "  4096 /System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.WebContent.xpc/Contents/MacOS/com.apple.WebKit.WebContent",
    "   512 /Applications/Google Chrome.app/Contents/Frameworks/Google Chrome Framework.framework/Helpers/Google Chrome Helper (Renderer).app/Contents/MacOS/Google Chrome Helper (Renderer)",
    "    64 launchd",
    "not-a-number /usr/bin/odd",
    "",
])


class FakeClock:
    """单调时钟与等待：sleep 只把时钟往前拨；after 里登记的回调在时钟走到时执行一次（例如写下停止的请求）。"""

    def __init__(self):
        self.now = 1000.0
        self.after = []

    def __call__(self):
        return self.now

    def sleep(self, seconds):
        self.now += max(seconds, 0.001)
        for entry in list(self.after):
            at, action = entry
            if self.now >= at:
                self.after.remove(entry)
                action()


def ps_ok(text=PS_TEXT):
    return lambda: subprocess.CompletedProcess(sampler.PS, 0, stdout=text.encode(), stderr=b"")


class AggregateTests(unittest.TestCase):
    def test_aggregate_counts_and_memory_by_executable_name_only(self):
        names, unparsed = sampler.aggregate(PS_TEXT)
        self.assertEqual(names, {
            "logd": {"count": 1, "rssKiB": 1024},
            "com.apple.WebKit.WebContent": {"count": 2, "rssKiB": 6144},
            "Google Chrome Helper (Renderer)": {"count": 1, "rssKiB": 512},
            "launchd": {"count": 1, "rssKiB": 64},
        })
        self.assertEqual(unparsed, 1)
        for name in names:
            self.assertNotIn("/", name)

    def test_long_names_are_bounded(self):
        names, _ = sampler.aggregate("  10 /x/" + "n" * 500)
        self.assertEqual([len(name) for name in names], [sampler.NAME_CHARS])


class SnapshotTests(unittest.TestCase):
    def test_snapshot_records_totals_names_and_memory_without_paths_or_arguments(self):
        clock = FakeClock()
        record = sampler.snapshot(clock.now - 300, final=False, clock=clock, wall=lambda: 0.0, ps_runner=ps_ok(),
                                  memory_reader=lambda: {"freeGiB": 1.5, "freePercent": 40})
        self.assertEqual(record["at"], "1970-01-01T00:00:00Z")
        self.assertEqual(record["elapsedS"], 300)
        self.assertFalse(record["final"])
        self.assertEqual((record["processes"], record["rssKiB"]), (5, 1024 + 6144 + 512 + 64))
        self.assertEqual(record["unparsed"], 1)
        self.assertEqual(record["byName"]["com.apple.WebKit.WebContent"], {"count": 2, "rssKiB": 6144})
        self.assertEqual(record["memory"], {"freeGiB": 1.5, "freePercent": 40})
        text = json.dumps(record, ensure_ascii=False)
        for fragment in ("/Applications", "/System", "/usr/", "Users"):
            self.assertNotIn(fragment, text)

    def test_snapshot_records_only_the_type_of_a_ps_failure(self):
        clock = FakeClock()
        def timeout():
            raise subprocess.TimeoutExpired(sampler.PS, sampler.PS_TIMEOUT, output=b"/private/x", stderr=b"/private/y")
        record = sampler.snapshot(clock.now, final=True, reason="stop", clock=clock, wall=lambda: 0.0, ps_runner=timeout,
                                  memory_reader=lambda: {})
        self.assertEqual(record["psError"], "TimeoutExpired")
        self.assertEqual(record["reason"], "stop")
        self.assertTrue(record["final"])
        self.assertNotIn("byName", record)
        self.assertNotIn("/private", json.dumps(record))
        failed = lambda: subprocess.CompletedProcess(sampler.PS, 1, stdout=b"", stderr=b"/private/z")
        record = sampler.snapshot(clock.now, final=False, clock=clock, wall=lambda: 0.0, ps_runner=failed, memory_reader=lambda: {})
        self.assertEqual(record["psError"], "returncode=1")
        self.assertNotIn("/private", json.dumps(record))

    def test_ps_lists_every_process_with_rss_and_executable_name_only(self):
        self.assertEqual(sampler.PS, ("/bin/ps", "-ww", "-axo", "rss=,comm="))


class LoopTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.directory = Path(temporary.name)

    def entries(self):
        return [json.loads(line) for line in (self.directory / sampler.SAMPLES).read_text().splitlines()]

    def take(self, clock):
        return lambda started, final, reason=None: {"elapsedS": round(clock() - started), "final": final, **({"reason": reason} if reason else {})}

    def test_loop_samples_on_the_interval_until_asked_to_stop_then_records_a_final_sample(self):
        clock = FakeClock()
        clock.after.append((clock.now + 650, lambda: (self.directory / sampler.STOP).touch()))
        self.assertEqual(sampler.loop(self.directory, interval=300, max_seconds=3600, clock=clock, sleep=clock.sleep, take=self.take(clock)), 0)
        entries = self.entries()
        self.assertEqual([entry["elapsedS"] for entry in entries[:-1]], [0, 300, 600])
        self.assertEqual(entries[-1]["reason"], "stop")
        self.assertTrue(entries[-1]["final"])
        self.assertLessEqual(entries[-1]["elapsedS"] - 650, sampler.POLL_SECONDS)
        self.assertEqual(sum(entry["final"] for entry in entries), 1)

    def test_loop_ends_by_itself_after_max_seconds(self):
        clock = FakeClock()
        self.assertEqual(sampler.loop(self.directory, interval=300, max_seconds=1000, clock=clock, sleep=clock.sleep, take=self.take(clock)), 0)
        entries = self.entries()
        self.assertEqual([entry["elapsedS"] for entry in entries[:-1]], [0, 300, 600, 900])
        self.assertEqual((entries[-1]["reason"], entries[-1]["final"]), ("max-duration", True))

    def test_loop_records_an_unexpected_sampling_error_and_keeps_going(self):
        clock = FakeClock()
        clock.after.append((clock.now + 350, lambda: (self.directory / sampler.STOP).touch()))
        calls = []
        def take(started, final, reason=None):
            calls.append(final)
            if len(calls) == 1:
                raise ValueError("/private/should-not-appear")
            return {"elapsedS": round(clock() - started), "final": final}
        sampler.loop(self.directory, interval=300, max_seconds=3600, clock=clock, sleep=clock.sleep, take=take)
        entries = self.entries()
        self.assertEqual(entries[0]["sampleError"], "ValueError")
        self.assertNotIn("/private", (self.directory / sampler.SAMPLES).read_text())
        self.assertEqual(len(entries), 3)
        self.assertTrue(entries[-1]["final"])

    def test_interval_is_five_minutes(self):
        # 需求方 2026-12-05：每 5 分钟记一次；托管 Mac 的 job 时限是 330 分钟，记录进程自己最晚在 6 小时后结束
        self.assertEqual(sampler.INTERVAL_SECONDS, 300)
        self.assertGreater(sampler.MAX_SECONDS, 330 * 60)


class SummaryTests(unittest.TestCase):
    def test_summary_ranks_names_by_growth_of_count_and_memory_against_the_first_sample(self):
        entries = [
            {"elapsedS": 0, "final": False, "processes": 3, "rssKiB": 3072, "byName": {"a": {"count": 1, "rssKiB": 1024}, "b": {"count": 2, "rssKiB": 2048}}, "memory": {"freeGiB": 3.0}},
            {"elapsedS": 300, "final": False, "processes": 9, "rssKiB": 9216, "byName": {"a": {"count": 6, "rssKiB": 6144}, "b": {"count": 2, "rssKiB": 2048}, "c": {"count": 1, "rssKiB": 1024}}},
            {"elapsedS": 600, "final": True, "reason": "stop", "processes": 4, "rssKiB": 5120, "byName": {"a": {"count": 1, "rssKiB": 1024}, "b": {"count": 3, "rssKiB": 4096}}, "memory": {"freeGiB": 2.0}},
            {"elapsedS": 900, "final": False, "psError": "TimeoutExpired"},
        ]
        summary = sampler.summarize(entries[:3])
        self.assertEqual(summary["samples"], 3)
        self.assertEqual((summary["durationS"], summary["final"], summary["reason"]), (600, True, "stop"))
        self.assertEqual(summary["processes"], {"first": 3, "max": 9, "last": 4})
        # 按“最大比第一条多出多少”排，一样多时按名字：b 到最后一条才多出 1 个，c 中途多出 1 个、最后没了
        self.assertEqual(summary["countGrowth"], [["a", 1, 6, 1], ["b", 2, 3, 3], ["c", 0, 1, 0]])
        self.assertEqual(summary["rssGrowthMiB"], [["a", 1.0, 6.0, 1.0], ["b", 2.0, 4.0, 4.0], ["c", 0.0, 1.0, 0.0]])
        self.assertEqual(summary["rssMiB"], {"first": 3.0, "max": 9.0, "last": 5.0})
        self.assertEqual(summary["memory"], {"first": {"freeGiB": 3.0}, "last": {"freeGiB": 2.0}})
        self.assertEqual(summary["errors"], 0)
        self.assertEqual(sampler.summarize(entries)["errors"], 1)
        self.assertLessEqual(len(summary["countGrowth"]), sampler.TOP)

    def test_problems_name_missing_or_broken_records(self):
        self.assertEqual(sampler.problems_of([], []), ["没有记录"])
        final = {"elapsedS": 0, "final": True}
        self.assertEqual(sampler.problems_of([final], []), [])
        self.assertIn("最后一条不是收尾的记录", "\n".join(sampler.problems_of([{"elapsedS": 0, "final": False}], [])))
        self.assertIn("有 1 行不是完整的 JSON", "\n".join(sampler.problems_of([final], ["{broken"])))


class StartStopTests(unittest.TestCase):
    def setUp(self):
        self.directory = Path(tempfile.mkdtemp()) / "process-samples"
        self.addCleanup(self.cleanup)

    def cleanup(self):
        pid_file = self.directory / sampler.PID
        if pid_file.exists():
            pid = int(pid_file.read_text())
            try:
                os.kill(pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
        if self.directory.exists():
            for path in self.directory.iterdir():
                path.unlink()
            self.directory.rmdir()
        self.directory.parent.rmdir()

    def test_stop_without_a_running_sampler_fails(self):
        self.directory.mkdir()
        with patch.dict(os.environ, HOSTED_ENV), patch("builtins.print"):
            self.assertEqual(sampler.main(["ci_mac_processes.py", "stop", str(self.directory)]), 1)

    def test_start_refuses_a_directory_with_a_previous_record(self):
        self.directory.mkdir()
        (self.directory / sampler.SAMPLES).write_text("{}\n")
        with patch.dict(os.environ, HOSTED_ENV), patch("builtins.print"):
            self.assertEqual(sampler.main(["ci_mac_processes.py", "start", str(self.directory)]), 1)
        self.assertFalse((self.directory / sampler.PID).exists())

    def test_start_then_stop_records_a_first_and_a_final_sample_from_a_real_background_process(self):
        with patch.dict(os.environ, HOSTED_ENV), patch("builtins.print") as printed:
            self.assertEqual(sampler.main(["ci_mac_processes.py", "start", str(self.directory)]), 0)
            pid = int((self.directory / sampler.PID).read_text())
            self.assertEqual(os.getsid(pid), pid)
            self.assertEqual(sampler.main(["ci_mac_processes.py", "stop", str(self.directory)]), 0)
        self.assertFalse(sampler.alive(pid))
        entries = [json.loads(line) for line in (self.directory / sampler.SAMPLES).read_text().splitlines()]
        self.assertEqual([entry["final"] for entry in entries], [False, True])
        self.assertEqual(entries[-1]["reason"], "stop")
        self.assertGreater(entries[0]["processes"], 0)
        for name in entries[0]["byName"]:
            self.assertNotIn("/", name)
        lines = [call.args[0] for call in printed.call_args_list if call.args]
        self.assertEqual(sum(str(line).startswith("::notice") for line in lines), 1)

    def test_stop_fails_when_the_sampler_ended_without_a_final_sample(self):
        self.directory.mkdir()
        (self.directory / sampler.SAMPLES).write_text(json.dumps({"elapsedS": 0, "final": False}) + "\n")
        # 已经不在的进程（macOS 的进程号小于 100000）
        (self.directory / sampler.PID).write_text(str(999_999))
        with patch.dict(os.environ, HOSTED_ENV), patch("builtins.print"):
            self.assertEqual(sampler.main(["ci_mac_processes.py", "stop", str(self.directory)]), 1)


class MainTests(unittest.TestCase):
    def test_main_rejects_usage_errors_and_runs_nothing_outside_a_github_hosted_mac(self):
        with patch("builtins.print"):
            self.assertEqual(sampler.main(["ci_mac_processes.py"]), 2)
            self.assertEqual(sampler.main(["ci_mac_processes.py", "start"]), 2)
            self.assertEqual(sampler.main(["ci_mac_processes.py", "unknown", "x"]), 2)
        with patch.dict(os.environ, {key: "" for key in HOSTED_ENV}), patch("builtins.print"), \
                patch.object(sampler, "start", side_effect=AssertionError("不该执行")):
            self.assertEqual(sampler.main(["ci_mac_processes.py", "start", "x"]), 3)

    def test_the_mac_workflow_starts_and_stops_the_same_uploaded_directory_in_the_same_jobs(self):
        workflow = (Path(__file__).resolve().parents[2] / ".github" / "workflows" / "mac.yml").read_text(encoding="utf-8")
        calls = re.findall(r"ci_mac_processes\.py (\w+) (\S+)", workflow)
        self.assertEqual({command for command, _ in calls}, {"start", "stop"})
        directories = {directory for _, directory in calls}
        self.assertEqual(directories, {"tests/e2e/process-samples"})
        self.assertEqual(sum(command == "start" for command, _ in calls), sum(command == "stop" for command, _ in calls))
        self.assertGreaterEqual(workflow.count("            tests/e2e/process-samples/\n"), sum(command == "start" for command, _ in calls))


if __name__ == "__main__":
    unittest.main()
