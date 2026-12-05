"""托管 Mac 系统进程记录（M6-P2 S11，需求方 2026-12-05）的单测：只记可执行文件名（内核记的，进程自己改不了）与个数、内存，按间隔记、
收到停止或到时限记下最后一条，stop 先核对是同一个记录进程才发信号、核对记录完整并给出摘要，等待的时限盖得住最慢的一次记录，
工作流调用的子命令、目录与失败语义和这里一致。"""
import hashlib
import json
import os
from pathlib import Path
import re
import signal
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

import ci_mac_probe as probe
import ci_mac_processes as sampler

# GitHub 托管的 Mac 上这三个变量的取值（同 test_ci_mac_probe.py）
HOSTED_ENV = {"GITHUB_ACTIONS": "true", "RUNNER_ENVIRONMENT": "github-hosted", "RUNNER_OS": "macOS"}
WORKFLOW = Path(__file__).resolve().parents[2] / ".github" / "workflows" / "mac.yml"
# ps 的 pid、常驻内存与 ucomm（内核记的名字，至多 16 个字符；在最后一列时右边补空格）
PS_TEXT = "\n".join([
    "  101  1024 logd            ",
    "  202  2048 com.apple.WebKit",
    "  203  4096 com.apple.WebKit",
    "  304   512 Google Chrome He",
    "  405    64 launchd         ",
    "  506   256 postgres        ",
    "  607   128 node            ",
    "  708    32 ",
    "not-a-number 1 odd",
    "  809 x odd",
    "",
])
# 各进程的可执行文件（proc_pidpath）；607、708 读不到（进程已经结束、可执行文件已被删除）
PATHS = {
    101: "/usr/libexec/logd",
    202: "/System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.WebContent.xpc/Contents/MacOS/com.apple.WebKit.WebContent",
    203: "/System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.Networking.xpc/Contents/MacOS/com.apple.WebKit.Networking",
    304: "/Applications/Google Chrome.app/Contents/Frameworks/Google Chrome Framework.framework/Helpers/Google Chrome Helper (Renderer).app/Contents/MacOS/Google Chrome Helper (Renderer)",
    405: "/sbin/launchd",
    506: "/opt/homebrew/Cellar/postgresql@18/18.7/bin/postgres",
}
# PostgreSQL 在 macOS 上改写 argv（ps 的 comm）显示的进程标题：带角色、库名、客户端端口与状态，不能进记录（独立审查 B 的 I-1）
TITLE = "postgres: nerve nerve_e2e_title 127.0.0.1(54321) idle"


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


def sampler_steps():
    """mac.yml 里调用 ci_mac_processes.py 的各步：(子命令, 目录, 步骤的文字)。"""
    workflow = WORKFLOW.read_text(encoding="utf-8")
    steps = re.split(r"\n(?=      - )", workflow)
    found = []
    for step in steps:
        match = re.search(r"ci_mac_processes\.py (\w+) (\S+)", step)
        if match:
            found.append((match.group(1), match.group(2), step))
    return found


def spawn_in_new_session(*argv):
    """在新会话里起一个真实进程（同记录进程的起法），用例结束时一定结束并回收它。"""
    child = subprocess.Popen(list(argv), start_new_session=True, stdin=subprocess.DEVNULL)

    def cleanup():
        if child.poll() is None:
            child.kill()
        child.wait(10)
    return child, cleanup


class NameTests(unittest.TestCase):
    def test_name_is_the_executable_file_name_else_the_kernel_name(self):
        self.assertEqual(sampler.name_of(506, "postgres", PATHS.get), ("postgres", False))
        self.assertEqual(sampler.name_of(202, "com.apple.WebKit", PATHS.get), ("com.apple.WebKit.WebContent", False))
        # 读不到可执行文件：退回内核记的名字（同样不是进程自己能改的）；两者都没有时记 ?
        self.assertEqual(sampler.name_of(607, "node", PATHS.get), ("node", True))
        self.assertEqual(sampler.name_of(708, "", PATHS.get), ("?", True))
        self.assertEqual(sampler.name_of(1, "x", lambda pid: "/x/" + "n" * 500), ("n" * sampler.NAME_CHARS, False))

    def test_aggregate_counts_and_memory_by_executable_name_only(self):
        names, unparsed, fallbacks = sampler.aggregate(PS_TEXT, PATHS.get)
        self.assertEqual(names, {
            "logd": {"count": 1, "rssKiB": 1024},
            "com.apple.WebKit.WebContent": {"count": 1, "rssKiB": 2048},
            "com.apple.WebKit.Networking": {"count": 1, "rssKiB": 4096},
            "Google Chrome Helper (Renderer)": {"count": 1, "rssKiB": 512},
            "launchd": {"count": 1, "rssKiB": 64},
            "postgres": {"count": 1, "rssKiB": 256},
            "node": {"count": 1, "rssKiB": 128},
            "?": {"count": 1, "rssKiB": 32},
        })
        self.assertEqual((unparsed, fallbacks), (2, 2))
        for name in names:
            self.assertNotIn("/", name)

    def test_ps_lists_pid_rss_and_the_kernel_name_but_not_argv(self):
        # comm 是 argv[0]，进程自己可以改写成进程标题；ucomm 是内核记的 p_comm
        self.assertEqual(sampler.PS, ("/bin/ps", "-ww", "-axo", "pid=,rss=,ucomm="))

    @unittest.skipUnless(sys.platform == "darwin", "libproc 只在 macOS 上有")
    def test_a_process_that_rewrote_its_argv_is_recorded_by_its_executable(self):
        child = subprocess.Popen([TITLE, "30"], executable="/bin/sleep", stdin=subprocess.DEVNULL)
        self.addCleanup(lambda: (child.kill(), child.wait(10)))
        # Popen 交回时已经 exec 完成
        self.assertEqual(sampler.executable_path(child.pid), "/bin/sleep")
        record = sampler.snapshot(time.monotonic(), final=False, memory_reader=lambda: {})
        self.assertNotIn("psError", record)
        self.assertGreaterEqual(record["byName"]["sleep"]["count"], 1)
        text = json.dumps(record, ensure_ascii=False)
        for fragment in ("postgres: ", "nerve_e2e_title", "127.0.0.1"):
            self.assertNotIn(fragment, text)

    @unittest.skipUnless(sys.platform == "darwin", "libproc 只在 macOS 上有")
    def test_an_ended_process_has_no_executable_path(self):
        child = subprocess.Popen(["/usr/bin/true"])
        child.wait(10)
        self.assertIsNone(sampler.executable_path(child.pid))


class SnapshotTests(unittest.TestCase):
    def test_snapshot_records_totals_names_and_memory_without_paths_or_arguments(self):
        clock = FakeClock()
        record = sampler.snapshot(clock.now - 300, final=False, clock=clock, wall=lambda: 0.0, ps_runner=ps_ok(),
                                  memory_reader=lambda: {"freeGiB": 1.5, "freePercent": 40}, path_of=PATHS.get)
        self.assertEqual(record["at"], "1970-01-01T00:00:00Z")
        self.assertEqual(record["elapsedS"], 300)
        self.assertFalse(record["final"])
        self.assertEqual((record["processes"], record["rssKiB"]), (8, 1024 + 2048 + 4096 + 512 + 64 + 256 + 128 + 32))
        self.assertEqual((record["unparsed"], record["nameFallbacks"]), (2, 2))
        self.assertEqual(record["byName"]["com.apple.WebKit.WebContent"], {"count": 1, "rssKiB": 2048})
        self.assertEqual(record["memory"], {"freeGiB": 1.5, "freePercent": 40})
        text = json.dumps(record, ensure_ascii=False)
        for fragment in ("/Applications", "/System", "/usr/", "/opt/", "Users"):
            self.assertNotIn(fragment, text)

    def test_snapshot_records_only_the_type_of_a_ps_failure(self):
        clock = FakeClock()
        def timeout():
            raise subprocess.TimeoutExpired(sampler.PS, sampler.PS_TIMEOUT, output=b"/private/x", stderr=b"/private/y")
        record = sampler.snapshot(clock.now, final=True, reason="stop", clock=clock, wall=lambda: 0.0, ps_runner=timeout,
                                  memory_reader=lambda: {}, path_of=PATHS.get)
        self.assertEqual(record["psError"], "TimeoutExpired")
        self.assertEqual(record["reason"], "stop")
        self.assertTrue(record["final"])
        self.assertNotIn("byName", record)
        self.assertNotIn("/private", json.dumps(record))
        failed = lambda: subprocess.CompletedProcess(sampler.PS, 1, stdout=b"", stderr=b"/private/z")
        record = sampler.snapshot(clock.now, final=False, clock=clock, wall=lambda: 0.0, ps_runner=failed, memory_reader=lambda: {},
                                  path_of=PATHS.get)
        self.assertEqual(record["psError"], "returncode=1")
        self.assertNotIn("/private", json.dumps(record))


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
        # 真实起停的用例万一没收好：只结束确实是这次起的记录进程（同一个进程号、进程组与启动时间）
        pid_file = self.directory / sampler.PID
        if pid_file.exists():
            try:
                recorded = json.loads(pid_file.read_text())
            except ValueError:
                recorded = None
            if isinstance(recorded, dict) and sampler.running(recorded):
                os.killpg(recorded["pgid"], signal.SIGKILL)
        if self.directory.exists():
            for path in self.directory.iterdir():
                path.unlink()
            self.directory.rmdir()
        self.directory.parent.rmdir()

    def printed(self, mock):
        return [str(call.args[0]) for call in mock.call_args_list if call.args]

    def write_unfinished(self, recorded):
        self.directory.mkdir()
        (self.directory / sampler.SAMPLES).write_text(json.dumps({"elapsedS": 0, "final": False}) + "\n")
        (self.directory / sampler.PID).write_text(json.dumps(recorded))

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
            recorded = json.loads((self.directory / sampler.PID).read_text())
            pid = recorded["pid"]
            # 新会话：进程组就是它自己，启动时间记下来作身份
            self.assertEqual((os.getsid(pid), recorded["pgid"]), (pid, pid))
            self.assertEqual(sampler.identity(pid), (recorded["pgid"], recorded["started"]))
            self.assertEqual(sampler.main(["ci_mac_processes.py", "stop", str(self.directory)]), 0)
        self.assertFalse(sampler.running(recorded))
        entries = [json.loads(line) for line in (self.directory / sampler.SAMPLES).read_text().splitlines()]
        self.assertEqual([entry["final"] for entry in entries], [False, True])
        self.assertEqual(entries[-1]["reason"], "stop")
        self.assertGreater(entries[0]["processes"], 0)
        for name in entries[0]["byName"]:
            self.assertNotIn("/", name)
        lines = self.printed(printed)
        self.assertEqual(sum(line.startswith("::notice") for line in lines), 1)
        self.assertFalse(any(line.startswith("::warning") for line in lines))

    def test_start_failure_reports_only_the_size_and_hash_of_the_log(self):
        # 记录进程起来就退出（不是托管 Mac：main 交回 3，原因写进 sampler.log）
        with patch.dict(os.environ, {key: "" for key in HOSTED_ENV}), patch("builtins.print") as printed:
            self.assertEqual(sampler.start(self.directory, wait=20), 1)
        log = (self.directory / sampler.LOG).read_bytes()
        self.assertIn("只在 GitHub 托管的 Mac 上运行".encode(), log)
        message = "\n".join(self.printed(printed))
        self.assertIn(str(len(log)), message)
        self.assertIn(hashlib.sha256(log).hexdigest(), message)
        self.assertNotIn("只在 GitHub 托管的 Mac 上运行", message)

    def test_stop_ends_a_stuck_sampler_by_its_process_group_and_reports_it(self):
        child, cleanup = spawn_in_new_session("/bin/sleep", "60")
        self.addCleanup(cleanup)
        pgid, started = sampler.identity(child.pid)
        self.write_unfinished({"pid": child.pid, "pgid": pgid, "started": started})
        with patch("builtins.print") as printed:
            self.assertEqual(sampler.stop(self.directory, wait=0.5), 1)
        self.assertEqual(child.wait(10), -signal.SIGKILL)
        lines = self.printed(printed)
        summary = json.loads(lines[0])
        self.assertIn("没有退出，已结束它", "\n".join(summary["problems"]))
        # 日志只给字节数与摘要，完整的日志随产物上传
        self.assertEqual(set(summary["log"]), {"bytes", "sha256"})
        self.assertNotIn("logTail", summary)
        warnings = [line for line in lines if line.startswith("::warning title=")]
        self.assertEqual(len(warnings), 1)
        self.assertIn("没有退出，已结束它", warnings[0])

    def test_stop_does_not_signal_a_process_that_is_not_the_recorded_sampler(self):
        # 记录进程早已结束、进程号被别的进程用了：启动时间对不上，不发信号
        child, cleanup = spawn_in_new_session("/bin/sleep", "60")
        self.addCleanup(cleanup)
        pgid, _ = sampler.identity(child.pid)
        self.write_unfinished({"pid": child.pid, "pgid": pgid, "started": "Thu Jan  1 00:00:00 1970"})
        with patch("builtins.print"), patch.object(sampler.os, "killpg", side_effect=AssertionError("不该发信号")), \
                patch.object(sampler.os, "kill", side_effect=AssertionError("不该发信号")):
            self.assertEqual(sampler.stop(self.directory, wait=0.5), 1)
        self.assertIsNone(child.poll())

    def test_stop_fails_when_the_sampler_ended_without_a_final_sample(self):
        ended = subprocess.Popen(["/usr/bin/true"])
        ended.wait(10)
        self.write_unfinished({"pid": ended.pid, "pgid": ended.pid, "started": "Thu Jan  1 00:00:00 1970"})
        with patch("builtins.print") as printed, patch.object(sampler.os, "killpg", side_effect=AssertionError("不该发信号")):
            self.assertEqual(sampler.stop(self.directory, wait=0.5), 1)
        self.assertIn("最后一条不是收尾的记录", "\n".join(self.printed(printed)))

    def test_stop_rejects_a_pid_file_that_is_not_a_recorded_identity(self):
        # 只有进程号（旧的写法）：认不出是哪一个进程，不等、不发信号。用已经回收的进程号，不写死（写死的号可能正好是别的进程）
        ended = subprocess.Popen(["/usr/bin/true"])
        ended.wait(10)
        self.directory.mkdir()
        (self.directory / sampler.PID).write_text(str(ended.pid))
        with patch("builtins.print"), patch.object(sampler.os, "killpg", side_effect=AssertionError("不该发信号")):
            self.assertEqual(sampler.stop(self.directory, wait=0.5), 1)


class BudgetTests(unittest.TestCase):
    def test_waits_cover_the_slowest_sample_and_fit_in_the_workflow_steps(self):
        # 一次记录最慢：读进程表的时限加上两条读内存的命令的时限（独立审查 B 的 M-2）
        slowest = sampler.PS_TIMEOUT + 2 * probe.MEMORY_COMMAND_TIMEOUT
        self.assertGreaterEqual(sampler.START_WAIT_SECONDS, slowest + 30)
        # 停止时：进行中的那一次记完，再记收尾的一条
        self.assertGreaterEqual(sampler.STOP_WAIT_SECONDS, 2 * slowest + 30)
        steps = sampler_steps()
        self.assertEqual({command for command, _, _ in steps}, {"start", "stop"})
        for command, _, step in steps:
            minutes = int(re.search(r"\n\s+timeout-minutes: (\d+)\n", step).group(1))
            # 开始：起进程、读一次身份，再等第一条；停止：等完之后最后读一次身份才发信号，每次读身份至多 PS_TIMEOUT
            used = sampler.START_WAIT_SECONDS + sampler.PS_TIMEOUT if command == "start" else sampler.STOP_WAIT_SECONDS + 2 * sampler.PS_TIMEOUT
            self.assertLessEqual(used + 30, minutes * 60, command)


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
        workflow = WORKFLOW.read_text(encoding="utf-8")
        calls = [(command, directory) for command, directory, _ in sampler_steps()]
        self.assertEqual({command for command, _ in calls}, {"start", "stop"})
        directories = {directory for _, directory in calls}
        self.assertEqual(directories, {"tests/e2e/process-samples"})
        self.assertEqual(sum(command == "start" for command, _ in calls), sum(command == "stop" for command, _ in calls))
        self.assertGreaterEqual(workflow.count("            tests/e2e/process-samples/\n"), sum(command == "start" for command, _ in calls))

    def test_sampler_failures_do_not_gate_the_checks(self):
        # 只作观测（独立审查 B 的 M-3）：记录器出了问题，检查照常执行、这一片的结论不受影响，问题经 ::warning 注解报出
        for command, _, step in sampler_steps():
            self.assertRegex(step, r"\n\s+continue-on-error: true\n", command)


if __name__ == "__main__":
    unittest.main()
