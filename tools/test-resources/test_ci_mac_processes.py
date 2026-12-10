"""托管 Mac 系统进程记录（M6-P2 S11，需求方 2026-12-05）的单测：只记可执行文件名（内核记的，不受进程改写 argv 的影响）与个数、内存，
按间隔记、收到停止或到时限记下最后一条，stop 先核对是同一个记录进程才发信号（读不出身份时照样等到时限，报出实际等了多久）、核对记录完整并给出摘要，
没能开始（含目录里已有记录、起不了进程、意外的异常、结束之后不退出）与没在记录时经 warning 报出，等待的时限盖得住最慢的一次记录，
工作流调用的子命令、目录与失败语义和这里一致。"""
import contextlib
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

import ci_mac_probe as probe
import ci_mac_processes as sampler
from child_group import signal_child_group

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


def reaped_pid():
    """一个已经结束并回收的进程号：不写死（写死的号可能正好是别的进程）"""
    ended = subprocess.Popen(["/usr/bin/true"])
    ended.wait(10)
    return ended.pid


# ps 的 lstart 的写法
STARTED = "Thu Dec  5 20:00:00 2026"


class ScriptedIdentity:
    """替换读身份的 ps（subprocess.run，不起真实进程）：按 state(此刻) 交回读不出（超时，时钟随之拨过 PS_TIMEOUT）、还在（进程组与启动时间）、
    不在（ps 什么也不输出、退出码 1，同 macOS 的 ps -p 查不到时）"""

    def __init__(self, clock, pgid, state):
        self.clock = clock
        self.pgid = pgid
        self.state = state

    def __call__(self, argv, **kwargs):
        assert tuple(argv[:len(sampler.IDENTITY)]) == sampler.IDENTITY, argv
        state = self.state(self.clock())
        if state == "unreadable":
            self.clock.now += sampler.PS_TIMEOUT
            raise subprocess.TimeoutExpired(argv, sampler.PS_TIMEOUT)
        if state == "gone":
            return subprocess.CompletedProcess(argv, 1, stdout=b"", stderr=b"")
        return subprocess.CompletedProcess(argv, 0, stdout=(str(self.pgid) + " " + STARTED + "\n").encode(), stderr=b"")


class FakeChild:
    """替换 start 起的记录进程（不起真实进程）：kill 之后算结束"""

    def __init__(self, pid):
        self.pid = pid
        self.returncode = None
        self.killed = False

    def poll(self):
        return self.returncode

    def kill(self):
        self.killed = True
        self.returncode = -signal.SIGKILL

    def wait(self, timeout=None):
        return self.returncode


class StuckChild(FakeChild):
    """kill 之后也不退出（托管 Mac 上一次停十几秒的时候）：wait 到时限"""

    def kill(self):
        self.killed = True

    def wait(self, timeout=None):
        raise subprocess.TimeoutExpired("sampler", timeout)


def spawn_in_new_session(*argv):
    """在新会话里起一个真实进程（同记录进程的起法）。只在 StartStopTests 里用：它的收尾结束、回收用例在新会话里起的进程（SessionProcesses）"""
    return subprocess.Popen(list(argv), start_new_session=True, stdin=subprocess.DEVNULL)


class Interrupted(BaseException):
    """StartStopTests 收到 SIGINT、SIGTERM：抛出它结束用例本身（见 SessionProcesses）。不是 Exception：起记录进程的 start 里接住意外异常的
    那一层不接它"""


def resume(signum, previous):
    """收尾之后照原来的处理继续：默认处理是结束本进程（SIGINT、SIGTERM 都是），Python 装的处理照常调用（unittest 下 SIGINT 是
    default_int_handler：抛 KeyboardInterrupt）；原来忽略的就不再做什么"""
    if previous in (signal.SIG_DFL, None):
        signal.signal(signum, signal.SIG_DFL)
        os.kill(os.getpid(), signum)
    elif callable(previous):
        previous(signum, None)


class SessionProcesses:
    """StartStopTests 在新会话里起的真实进程（记录进程与模拟它的 sleep；Codex 合并前评审 CX1）。它们另起会话：run.py 取消时只向测试命令的
    进程组转发 SIGINT、SIGTERM，它们收不到；用例没收好时也不随测试进程结束（记录进程会一直记到 6 小时的上限）。
    - 登记（popen）：用例期间 subprocess.Popen 换成它，带 start_new_session 的记下 Popen 对象——按起它的对象认，不按进程号与读身份的 ps
      认（ps 超时就认不出）。从起到记下的这一段收到的信号推迟到记下之后：中途抛出会丢掉刚起的进程；
    - 收尾（end）：还在运行的，向它的进程组发 SIGKILL（child_group.signal_child_group：已回收的不再按组号发），等它退出；交回没能确认退出的
      进程号。用例的记录在这之后才删，没能确认时保留并报错（AGENTS.md：仍有写入者的资源保留并报告）；
    - 中断（guard）：整个用例（setUp、用例本身与 cleanup）在它里面跑。收到 SIGINT、SIGTERM 时抛出 Interrupted（unittest 记作出错，照常执行
      cleanup），离开时再收尾一次，然后照原来的处理继续（resume）；装处理的中途收到的，装完再抛。不能只靠 cleanup：unittest（Python 3.9）在 KeyboardInterrupt 时不执行
      addCleanup，SIGTERM 的默认处理不给 Python 收尾的机会。"""

    SIGNALS = (signal.SIGINT, signal.SIGTERM)

    def __init__(self):
        self.popen_class = subprocess.Popen
        self.started = []
        self.pending = []
        self.previous = {}
        self.deferring = False

    def handle(self, signum, frame):
        self.pending.append(signum)
        if not self.deferring:
            raise Interrupted(signum)

    def popen(self, *args, **kwargs):
        if not kwargs.get("start_new_session"):
            return self.popen_class(*args, **kwargs)
        self.deferring = True
        try:
            child = self.popen_class(*args, **kwargs)
            self.started.append(child)
        finally:
            self.deferring = False
        if self.pending:
            raise Interrupted(self.pending[0])
        return child

    def end(self):
        left = []
        for child in self.started:
            try:
                signal_child_group(child, signal.SIGKILL)
                child.wait(sampler.KILL_WAIT_SECONDS)
            except (OSError, subprocess.TimeoutExpired):
                left.append(child.pid)
        return left

    @contextlib.contextmanager
    def guard(self):
        # 装处理的中途收到的信号只记下，装完再处理：在 try 之外抛出，就不恢复原来的处理、也不照原处理继续
        self.deferring = True
        try:
            for signum in self.SIGNALS:
                self.previous[signum] = signal.signal(signum, self.handle)
            self.deferring = False
            if self.pending:
                raise Interrupted(self.pending[0])
            with patch.object(subprocess, "Popen", self.popen):
                yield
        finally:
            # 收尾期间再来的信号只记下；收尾之后恢复原来的处理
            self.deferring = True
            try:
                left = self.end() if self.pending else []
            finally:
                for signum, handler in self.previous.items():
                    signal.signal(signum, signal.SIG_DFL if handler is None else handler)
            if left:
                print("收到信号之后，新会话里起的进程 " + "、".join(map(str, left)) + " 没有退出", file=sys.stderr)
            if self.pending:
                resume(self.pending[0], self.previous[self.pending[0]])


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
    """起真实进程的用例：在新会话里起的进程都经 SessionProcesses 记下，收尾时结束、确认退出之后才删记录，中途收到 SIGINT、SIGTERM 时
    同样先结束它们（Codex 合并前评审 CX1）"""

    def run(self, result=None):
        self.sessions = SessionProcesses()
        with self.sessions.guard():
            return super().run(result)

    def setUp(self):
        self.directory = Path(tempfile.mkdtemp()) / "process-samples"
        self.addCleanup(self.cleanup)

    def cleanup(self):
        # 用例在新会话里起的进程都确认退出了才删它的记录；没能确认（结束之后仍在）时保留目录并报错
        left = self.sessions.end()
        if left:
            raise RuntimeError("新会话里起的进程 " + "、".join(map(str, left)) + " 结束之后没有退出，保留 " + str(self.directory.parent))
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
        self.assertEqual(sampler.state_of(recorded), sampler.GONE)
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
        child = spawn_in_new_session("/bin/sleep", "60")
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
        child = spawn_in_new_session("/bin/sleep", "60")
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



class SessionChild(FakeChild):
    """替换在新会话里起的进程（不起真实进程）：向它的进程组发信号（换掉的 os.killpg）之后算结束；ends 为假时发了也不结束（wait 到时限）"""

    def __init__(self, pid, ends=True):
        super().__init__(pid)
        self.ends = ends

    def signaled(self, signum):
        if self.ends:
            self.returncode = -signum

    def wait(self, timeout=None):
        if self.returncode is None:
            raise subprocess.TimeoutExpired("sampler", timeout)
        return self.returncode


class StartStopFixtureTests(unittest.TestCase):
    """StartStopTests 的收尾（Codex 合并前评审 CX1）：用例在新会话里起的进程，确认退出了才删它的记录，没能确认时保留并报错；用例中途收到
    SIGINT、SIGTERM 时先结束这些进程、等它们退出，再照原来的处理继续。不起真实进程：新会话里起的换成假进程，读身份、发信号与结束本进程
    （os.kill）都换掉；信号多半直接调处理函数——只有一条真的发 SIGTERM，只在处理已经装上时才安全（没接住就会结束整个测试进程）。"""

    def setUp(self):
        self.events = []

    def probe(self, child, body, popen=None):
        """跑一个 StartStopTests 的用例：在新会话里起 child（换掉的 Popen 交回它）、写下记录（同真实起停：sampler.pid 记它的身份），再执行
        body(用例)。读身份一律读不出（托管 Mac 上 ps 超时的时候）。交回 (用例, 结果)；用例的目录留着时由这里删"""
        def killpg(pgid, signum):
            self.events.append(("killpg", pgid, signum))
            if pgid == child.pid:
                child.signaled(signum)

        def kill(pid, signum):
            self.events.append(("kill", pid, signum))

        class Probe(StartStopTests):
            def test_probe(inner):
                subprocess.Popen(["sampler"], start_new_session=True, stdin=subprocess.DEVNULL)
                inner.directory.mkdir()
                (inner.directory / sampler.PID).write_text(json.dumps({"pid": child.pid, "pgid": child.pid, "started": STARTED}))
                (inner.directory / sampler.SAMPLES).write_text(json.dumps({"elapsedS": 0, "final": False}) + "\n")
                (inner.directory / sampler.LOG).write_text("")
                body(inner)

        test = Probe("test_probe")
        result = unittest.TestResult()
        started = patch.object(subprocess, "Popen", side_effect=popen) if popen else patch.object(subprocess, "Popen", return_value=child)
        try:
            with started, patch.object(sampler, "state_of", return_value=sampler.UNREADABLE), \
                    patch.object(os, "killpg", side_effect=killpg), patch.object(os, "kill", side_effect=kill):
                test.run(result)
        finally:
            if hasattr(test, "directory"):
                self.addCleanup(shutil.rmtree, test.directory.parent, True)
        return test, result

    def test_a_process_that_does_not_end_keeps_its_records_and_fails_the_test(self):
        # 读不出身份时原来照样删（Codex 的实测）：现在按起它的 Popen 认，结束它的进程组，等不到它退出就保留记录、报出保留在哪里
        child = SessionChild(reaped_pid(), ends=False)
        test, result = self.probe(child, lambda inner: None)
        self.assertEqual(self.events, [("killpg", child.pid, signal.SIGKILL)])
        for name in (sampler.PID, sampler.SAMPLES, sampler.LOG):
            self.assertTrue((test.directory / name).exists(), name + "：没能确认退出，记录要留着")
        self.assertEqual(len(result.errors), 1, result.errors)
        self.assertIn("保留 " + str(test.directory.parent), result.errors[0][1])

    def test_records_are_removed_once_the_started_process_has_ended(self):
        child = SessionChild(reaped_pid())
        test, result = self.probe(child, lambda inner: None)
        self.assertEqual(self.events, [("killpg", child.pid, signal.SIGKILL)])
        self.assertEqual((result.errors, result.failures), ([], []))
        self.assertFalse(test.directory.parent.exists())

    def test_a_sigterm_during_the_test_ends_the_started_process_first_then_this_process(self):
        # run.py 取消时把 SIGTERM 转给测试命令的进程组：新会话里的进程收不到，默认处理也不给 Python 收尾的机会
        child = SessionChild(reaped_pid())
        before = signal.getsignal(signal.SIGTERM)

        def body(inner):
            signal.getsignal(signal.SIGTERM)(signal.SIGTERM, None)
            raise AssertionError("收到信号之后不该再往下执行")
        test, result = self.probe(child, body)
        self.assertEqual(self.events, [("killpg", child.pid, signal.SIGKILL), ("kill", os.getpid(), signal.SIGTERM)])
        self.assertIs(signal.getsignal(signal.SIGTERM), before)
        self.assertEqual(len(result.errors), 1, result.errors)
        self.assertIn("Interrupted", result.errors[0][1])
        self.assertFalse(test.directory.parent.exists())

    def test_a_sigint_ends_the_started_process_first_then_raises_keyboard_interrupt(self):
        child = SessionChild(reaped_pid())
        previous = signal.signal(signal.SIGINT, signal.default_int_handler)
        self.addCleanup(signal.signal, signal.SIGINT, previous)
        with self.assertRaises(KeyboardInterrupt):
            self.probe(child, lambda inner: signal.getsignal(signal.SIGINT)(signal.SIGINT, None))
        self.assertEqual(self.events, [("killpg", child.pid, signal.SIGKILL)])
        self.assertIs(signal.getsignal(signal.SIGINT), signal.default_int_handler)

    def test_a_signal_while_starting_a_process_waits_until_the_process_is_recorded(self):
        # 起进程的中途（Popen 返回、记下之前）收到信号：推迟到记下之后，不丢掉刚起的进程
        child = SessionChild(reaped_pid())

        def popen(*args, **kwargs):
            signal.getsignal(signal.SIGTERM)(signal.SIGTERM, None)
            return child
        test, result = self.probe(child, lambda inner: None, popen=popen)
        self.assertEqual(self.events, [("killpg", child.pid, signal.SIGKILL), ("kill", os.getpid(), signal.SIGTERM)])
        self.assertEqual(len(result.errors), 1, result.errors)
        self.assertIn("Interrupted", result.errors[0][1])
        self.assertFalse(test.directory.parent.exists())

    def test_a_signal_while_the_handlers_are_being_installed_is_handled_once_they_are(self):
        # 装处理的中途（SIGINT 的刚装上、SIGTERM 的还没装）收到 SIGINT：记下，装完再处理——恢复原来的处理、照原处理继续，用例不开始。
        # 原来在 try 之外抛出：处理不恢复，也不照原处理继续（528e7a8d 复验的推测 S1）
        child = SessionChild(reaped_pid())
        for signum in SessionProcesses.SIGNALS:
            self.addCleanup(signal.signal, signum, signal.getsignal(signum))
        signal.signal(signal.SIGINT, signal.default_int_handler)
        before = signal.getsignal(signal.SIGTERM)
        install = signal.signal

        def installing(signum, handler):
            previous = install(signum, handler)
            if signum == signal.SIGINT and isinstance(getattr(handler, "__self__", None), SessionProcesses):
                handler(signal.SIGINT, None)
            return previous
        with patch.object(signal, "signal", side_effect=installing), self.assertRaises(KeyboardInterrupt):
            self.probe(child, lambda inner: None)
        self.assertEqual(self.events, [], "用例不该开始，也就没有要结束的进程")
        self.assertIs(signal.getsignal(signal.SIGINT), signal.default_int_handler)
        self.assertIs(signal.getsignal(signal.SIGTERM), before)

    def test_a_real_sigterm_is_handled_the_same_way(self):
        # 真的发一次（处理已经装上时才安全）：核对装上的就是这里的处理，而不只是直接调用它
        child = SessionChild(reaped_pid())
        test, result = self.probe(child, lambda inner: signal.raise_signal(signal.SIGTERM))
        self.assertEqual(self.events, [("killpg", child.pid, signal.SIGKILL), ("kill", os.getpid(), signal.SIGTERM)])
        self.assertIn("Interrupted", result.errors[0][1])
        self.assertFalse(test.directory.parent.exists())

class BrokenNameTests(unittest.TestCase):
    """退回内核记的名字时，p_comm 按字节截到 16 个，可能截在一个多字节字符中间：记下之前换成合法的 UTF-8，不让记录进程写文件时出错
    （独立审查 B 复核的 N-3）"""

    def test_a_kernel_name_cut_inside_a_multibyte_character_is_replaced(self):
        cut = "ab中".encode("utf-8")[:-1]
        name, fallback = sampler.name_of(1, os.fsdecode(cut), lambda pid: None)
        self.assertTrue(fallback)
        self.assertTrue(name.startswith("ab"))
        self.assertIn("\ufffd", name)
        name.encode("utf-8")

    def test_a_sample_with_such_a_name_is_written_as_valid_json_lines(self):
        clock = FakeClock()
        done = subprocess.CompletedProcess(sampler.PS, 0, stdout=b"  101  1024 " + "ab中".encode("utf-8")[:-1] + b"\n", stderr=b"")
        record = sampler.snapshot(clock.now, final=False, clock=clock, wall=lambda: 0.0, ps_runner=lambda: done, memory_reader=lambda: {},
                                  path_of=lambda pid: None)
        with tempfile.TemporaryDirectory() as temporary:
            sampler.append(Path(temporary), record)
            entry = json.loads((Path(temporary) / sampler.SAMPLES).read_text(encoding="utf-8"))
        (name,) = entry["byName"]
        self.assertTrue(name.startswith("ab"))
        self.assertEqual(entry["nameFallbacks"], 1)


class RecordedIdentityTests(unittest.TestCase):
    def test_only_a_sampler_that_leads_its_own_process_group_is_recognized(self):
        # start 在新会话里起记录进程，进程组就是它自己；进程号大于 1。别的写法一律认不出（不等、不发信号），sampler.pid 写坏了也打不到别的进程组
        with tempfile.TemporaryDirectory() as temporary:
            pid_file = Path(temporary) / sampler.PID
            for content, recognized in [
                ({"pid": 4321, "pgid": 4321, "started": STARTED}, True),
                ({"pid": 4321, "pgid": 4320, "started": STARTED}, False),
                ({"pid": 1, "pgid": 1, "started": STARTED}, False),
                ({"pid": 0, "pgid": 0, "started": STARTED}, False),
                ({"pid": -5, "pgid": -5, "started": STARTED}, False),
                ({"pid": True, "pgid": True, "started": STARTED}, False),
                ({"pid": 4321, "pgid": 4321}, False),
                (4321, False),
            ]:
                with self.subTest(content=content):
                    pid_file.write_text(json.dumps(content))
                    self.assertEqual(sampler.read_recorded(pid_file) is not None, recognized)


class StopWaitTests(unittest.TestCase):
    """stop 的等待（独立审查 B 复核的 N-1）：读不出身份不算已经退出，照样等到时限；到了时限只在确认是同一个进程时才结束它的进程组。
    不起后台进程：读身份的 ps、waitpid、killpg 都换掉（stop 与记录进程不是父子时 waitpid 是 ECHILD，同 CI 上）。"""

    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.directory = Path(temporary.name)
        self.pid = reaped_pid()
        (self.directory / sampler.SAMPLES).write_text(json.dumps({"elapsedS": 0, "final": False}) + "\n")
        (self.directory / sampler.PID).write_text(json.dumps({"pid": self.pid, "pgid": self.pid, "started": STARTED}))
        self.signals = []

    def stop(self, clock, state, wait=sampler.STOP_WAIT_SECONDS, killpg_error=None):
        def killpg(pgid, signum):
            self.signals.append((pgid, signum))
            if killpg_error is not None:
                raise killpg_error

        with patch.object(sampler.subprocess, "run", ScriptedIdentity(clock, self.pid, state)), \
                patch.object(sampler.os, "waitpid", side_effect=ChildProcessError()), \
                patch.object(sampler.os, "killpg", side_effect=killpg), \
                patch.object(sampler.os, "kill", side_effect=AssertionError("不该按进程号发信号")), \
                patch("builtins.print") as printed:
            code = sampler.stop(self.directory, wait=wait, clock=clock, sleep=clock.sleep)
        return code, [str(call.args[0]) for call in printed.call_args_list if call.args]

    def problems(self, lines):
        return "\n".join(json.loads(lines[0])["problems"])

    def test_an_unreadable_identity_does_not_end_the_wait_early(self):
        # 第一次读身份超时（托管 Mac 上一次停十几秒的时候）；记录进程其实还在记收尾的一条，60 秒后写下、退出
        clock = FakeClock()
        began = clock.now
        exited = []

        def finish():
            with open(self.directory / sampler.SAMPLES, "a", encoding="utf-8") as file:
                file.write(json.dumps({"elapsedS": 60, "final": True, "reason": "stop"}) + "\n")
            exited.append(True)
        clock.after.append((began + 60, finish))
        code, lines = self.stop(clock, lambda now: "gone" if exited else "unreadable" if now < began + 1 else "same")
        self.assertEqual(self.signals, [])
        self.assertEqual(code, 0)
        self.assertFalse(any(line.startswith("::warning") for line in lines))

    def test_still_unreadable_at_the_deadline_sends_no_signal_and_says_so(self):
        clock = FakeClock()
        began = clock.now
        code, lines = self.stop(clock, lambda now: "unreadable")
        self.assertEqual(self.signals, [])
        self.assertEqual(code, 1)
        self.assertGreaterEqual(clock.now - began, sampler.STOP_WAIT_SECONDS)
        warnings = [line for line in lines if line.startswith("::warning title=" + sampler.WARNING_TITLE + "::")]
        self.assertEqual(len(warnings), 1)
        self.assertIn("读不出记录进程的身份", warnings[0])
        self.assertIn("没有发信号", warnings[0])

    def test_still_the_same_process_at_the_deadline_is_ended_by_its_group(self):
        clock = FakeClock()
        code, lines = self.stop(clock, lambda now: "same", wait=30)
        self.assertEqual(self.signals, [(self.pid, signal.SIGKILL)])
        self.assertEqual(code, 1)
        self.assertIn("记录进程在 30 秒里没有退出，已结束它", self.problems(lines))

    # 报出的是实际等了多久，不是时限（B 第二次复核的次要 1）：时限 45 秒；第 1 次读身份很快，第 2、3 次各超时 30 秒（两次之间隔 0.5 秒），
    # 第 3 次读完已是 61 秒，过了时限
    def test_the_reported_wait_is_the_actual_wait_when_the_process_is_ended(self):
        clock = FakeClock()
        began = clock.now
        code, lines = self.stop(clock, lambda now: "unreadable" if began < now < began + 60 else "same", wait=45)
        self.assertEqual(self.signals, [(self.pid, signal.SIGKILL)])
        self.assertEqual(code, 1)
        self.assertIn("记录进程在 61 秒里没有退出，已结束它", self.problems(lines))

    def test_the_reported_wait_is_the_actual_wait_when_the_identity_stays_unreadable(self):
        clock = FakeClock()
        began = clock.now
        code, lines = self.stop(clock, lambda now: "same" if now == began else "unreadable", wait=45)
        self.assertEqual(self.signals, [])
        self.assertEqual(code, 1)
        self.assertIn("等了 61 秒，读不出记录进程的身份，没有发信号", self.problems(lines))

    def test_a_sampler_that_exits_between_the_last_check_and_the_signal_is_reported_as_such(self):
        # 到了时限当场核对还在，发信号时进程组里已经没有进程（ESRCH）：它刚好自己退出了，不说成“结束它时出错”（B 第二次复核附带的一处）
        clock = FakeClock()
        code, lines = self.stop(clock, lambda now: "same", wait=30, killpg_error=ProcessLookupError())
        self.assertEqual(code, 1)
        self.assertIn("记录进程在 30 秒里没有退出，发信号之前它刚好自己退出了", self.problems(lines))
        self.assertNotIn("出错", self.problems(lines))

    def test_stop_without_a_pid_file_reports_a_warning(self):
        # 开始那一步没能起记录进程（没有写下 sampler.pid）：停止那一步同样经 warning 报出，不只写在 job 日志里（独立审查 B 复核的 N-2）
        (self.directory / sampler.PID).unlink()
        clock = FakeClock()
        code, lines = self.stop(clock, lambda now: "gone")
        self.assertEqual(code, 1)
        warnings = [line for line in lines if line.startswith("::warning title=" + sampler.WARNING_TITLE + "::")]
        self.assertEqual(len(warnings), 1)
        self.assertIn("找不到 " + sampler.PID, warnings[0])
        self.assertNotIn(str(self.directory), warnings[0])


class StartFailureTests(unittest.TestCase):
    """start 没能开始：结束起的那个进程，原因与日志的字节数、摘要经 warning 报出，不带日志的正文（独立审查 B 复核的 N-2）；读不到身份、
    刚起就退出、进程组不是它自己时不写 sampler.pid（加固）。目录里已有上一次的记录、起不了进程、起了之后意外出错、结束之后不退出，
    同样经 warning 报出（B 第二次复核的次要 2）。不起真实进程：Popen 与读身份的 ps 都换掉。"""

    LOG = b"Traceback: /private/should-not-appear\n"

    def make_directory(self):
        directory = Path(tempfile.mkdtemp()) / "process-samples"
        self.addCleanup(shutil.rmtree, directory.parent)
        directory.mkdir()
        (directory / sampler.LOG).write_bytes(self.LOG)
        return directory

    def run_start(self, directory, child, state, pgid_offset=0, patches=()):
        """交回 (退出码, 唯一的一条 warning)；warning 不带日志的正文与目录。"""
        clock = FakeClock()
        with contextlib.ExitStack() as stack:
            stack.enter_context(patch.object(sampler.subprocess, "Popen", return_value=child))
            stack.enter_context(patch.object(sampler.subprocess, "run", ScriptedIdentity(clock, child.pid + pgid_offset, state)))
            for patcher in patches:
                stack.enter_context(patcher)
            printed = stack.enter_context(patch("builtins.print"))
            code = sampler.start(directory, wait=5, clock=clock, sleep=clock.sleep)
        lines = [str(call.args[0]) for call in printed.call_args_list if call.args and call.kwargs.get("file") is None]
        warnings = [line for line in lines if line.startswith("::warning title=" + sampler.WARNING_TITLE + "::")]
        self.assertEqual(len(warnings), 1, lines)
        self.assertNotIn("should-not-appear", warnings[0])
        self.assertNotIn(str(directory), warnings[0])
        return code, warnings[0]

    def start(self, state, pgid_offset=0, child=None, patches=()):
        """起了记录进程之后没能开始：结束它，warning 带日志的字节数与摘要。"""
        directory = self.make_directory()
        child = child or FakeChild(reaped_pid())
        code, warning = self.run_start(directory, child, state, pgid_offset, patches)
        self.assertEqual(code, 1)
        self.assertTrue(child.killed, "没能开始时要结束它")
        self.assertIn(str(len(self.LOG)), warning)
        self.assertIn(hashlib.sha256(self.LOG).hexdigest(), warning)
        return directory, warning

    def test_an_unreadable_identity(self):
        directory, warning = self.start(lambda now: "unreadable")
        self.assertIn("读不到它的身份", warning)
        self.assertFalse((directory / sampler.PID).exists())

    def test_a_child_that_ended_at_once(self):
        directory, warning = self.start(lambda now: "gone")
        self.assertIn("刚起就退出了", warning)
        self.assertFalse((directory / sampler.PID).exists())

    def test_a_child_that_does_not_lead_its_own_process_group(self):
        directory, warning = self.start(lambda now: "same", pgid_offset=1)
        self.assertIn("进程组不是它自己", warning)
        self.assertFalse((directory / sampler.PID).exists())

    def test_no_first_sample_in_time(self):
        _, warning = self.start(lambda now: "same")
        self.assertIn("没有按时写下第一条", warning)

    def test_a_process_that_does_not_exit_after_being_ended(self):
        child = StuckChild(reaped_pid())
        _, warning = self.start(lambda now: "same", child=child)
        self.assertIn("没有按时写下第一条", warning)
        self.assertIn("结束它之后 " + str(sampler.KILL_WAIT_SECONDS) + " 秒里没有退出", warning)

    def test_an_unexpected_error_after_starting_still_ends_the_process(self):
        error = OSError(28, "No space left on device", "/private/should-not-appear")
        _, warning = self.start(lambda now: "same", patches=[patch.object(sampler, "read_samples", side_effect=error)])
        # 只报类型：信息里可能带路径（同 loop）
        self.assertIn("出错（OSError）", warning)

    def test_a_directory_with_a_previous_record(self):
        directory = self.make_directory()
        (directory / sampler.SAMPLES).write_text("{}\n")
        not_started = patch.object(sampler.subprocess, "Popen", side_effect=AssertionError("不该起记录进程"))
        code, warning = self.run_start(directory, FakeChild(reaped_pid()), lambda now: "same", patches=[not_started])
        self.assertEqual(code, 1)
        self.assertIn("目录里已有上一次的记录（" + sampler.SAMPLES + "）", warning)
        self.assertFalse((directory / sampler.PID).exists())

    def test_a_process_that_could_not_be_started(self):
        directory = self.make_directory()
        error = FileNotFoundError(2, "No such file or directory", "/private/should-not-appear")
        code, warning = self.run_start(directory, FakeChild(reaped_pid()), lambda now: "same",
                                       patches=[patch.object(sampler.subprocess, "Popen", side_effect=error)])
        self.assertEqual(code, 1)
        self.assertIn("出错（FileNotFoundError）", warning)
        self.assertFalse((directory / sampler.PID).exists())


class PartialLineTests(unittest.TestCase):
    """记录进程写一行时被读到一半（start 等第一条时），或被结束在一行中间（stop 结束它之后）：截在多字节字符中间的半行同样只算不完整的
    一行，不当成出错（B 第三次复核的推测：原来按严格的 UTF-8 读整个文件，会抛 UnicodeDecodeError，start 因此结束一个正常的记录进程，
    stop 因此没有摘要）。不起真实进程。"""

    # 与 snapshot 写下的同形：进程总数、内存合计与各名字一起记
    LINE = (json.dumps({"elapsedS": 0, "final": False, "processes": 1, "rssKiB": 1, "byName": {"中文": {"count": 1, "rssKiB": 1}}},
                       ensure_ascii=False) + "\n").encode("utf-8")
    # 截在“中”的第一个字节之后
    CUT = LINE.index("中".encode("utf-8")) + 1

    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.directory = Path(temporary.name)

    def test_read_samples_counts_a_line_cut_inside_a_character_as_broken(self):
        (self.directory / sampler.SAMPLES).write_bytes(self.LINE + self.LINE[:self.CUT])
        entries, broken = sampler.read_samples(self.directory)
        self.assertEqual(len(entries), 1)
        self.assertEqual(len(broken), 1)

    def test_start_keeps_waiting_while_the_first_line_is_being_written(self):
        samples = self.directory / sampler.SAMPLES
        child = FakeChild(reaped_pid())
        clock = FakeClock()
        clock.after.append((clock.now + 0.5, lambda: samples.write_bytes(self.LINE[:self.CUT])))
        clock.after.append((clock.now + 1.5, lambda: samples.write_bytes(self.LINE)))
        with patch.object(sampler.subprocess, "Popen", return_value=child), \
                patch.object(sampler.subprocess, "run", ScriptedIdentity(clock, child.pid, lambda now: "same")), \
                patch("builtins.print") as printed:
            code = sampler.start(self.directory, wait=5, clock=clock, sleep=clock.sleep)
        lines = [str(call.args[0]) for call in printed.call_args_list if call.args]
        self.assertEqual(code, 0, lines)
        self.assertFalse(child.killed)
        self.assertFalse(any(line.startswith("::warning") for line in lines))

    def test_stop_reports_a_last_line_cut_inside_a_character(self):
        pid = reaped_pid()
        (self.directory / sampler.SAMPLES).write_bytes(self.LINE + self.LINE[:self.CUT])
        (self.directory / sampler.PID).write_text(json.dumps({"pid": pid, "pgid": pid, "started": STARTED}))
        clock = FakeClock()
        with patch.object(sampler.subprocess, "run", ScriptedIdentity(clock, pid, lambda now: "gone")), \
                patch.object(sampler.os, "waitpid", side_effect=ChildProcessError()), \
                patch.object(sampler.os, "killpg", side_effect=AssertionError("不该发信号")), \
                patch("builtins.print") as printed:
            code = sampler.stop(self.directory, clock=clock, sleep=clock.sleep)
        lines = [str(call.args[0]) for call in printed.call_args_list if call.args]
        self.assertEqual(code, 1)
        summary = json.loads(lines[0])
        self.assertEqual(summary["samples"], 1)
        self.assertIn("有 1 行不是完整的 JSON", summary["problems"])
        warnings = [line for line in lines if line.startswith("::warning title=" + sampler.WARNING_TITLE + "::")]
        self.assertEqual(len(warnings), 1)
        self.assertIn("有 1 行不是完整的 JSON", warnings[0])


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
            # 开始：起进程、读一次身份，再等第一条，没能开始时结束它再等它退出；停止：时限之前开始的最后一轮（隔一次再读身份），
            # 到了时限当场再读一次身份才发信号。每次读身份至多 PS_TIMEOUT（B 第二次复核：原式少了隔的那一次与结束之后的等待）
            if command == "start":
                used = sampler.START_WAIT_SECONDS + sampler.PS_TIMEOUT + sampler.KILL_WAIT_SECONDS
            else:
                used = sampler.STOP_WAIT_SECONDS + sampler.STOP_POLL_SECONDS + 2 * sampler.PS_TIMEOUT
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
