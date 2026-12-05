"""托管 Mac 的系统进程记录（M6-P2 S11，需求方 2026-12-05 决定）：mac.yml 里跑 WebKit 的 job 在检查期间每 5 分钟按进程名记一次系统进程的
个数与常驻内存，查清托管 Mac 上连续起约一千个 WebKit 浏览器之后（#13～#15，各种操作一次停 10～16 秒）累积的是什么。

只记可执行文件名（ps 的 comm 只取最后一段），不记路径、参数与命令行；读进程表出错时只记错误的类型。只作观测：不经测试资源运行器、
不读写台账，结果不作任何验收证据。记录写在 <目录>/samples.jsonl，一次一行：时刻、距开始的秒数、进程总数与常驻内存合计（KiB）、
各进程名的个数与常驻内存、系统的空闲内存（ci_mac_probe.memory）、读进程表的耗时。

用法：ci_mac_processes.py <start|stop|loop> <目录>
  start：在后台起记录进程（新会话，标准输入接空、输出写 <目录>/sampler.log，工作目录 /），等它写下第一条才返回；
  stop：请它记下最后一条之后退出，核对记录完整（有记录、每行都是完整的 JSON、最后一条是收尾的），在日志里打印摘要、写一条 notice 注解；
  loop：记录进程本身（start 起它）：每 INTERVAL_SECONDS 记一次，看到停止的请求或到了 MAX_SECONDS 就记下最后一条退出。
只在 GitHub 托管的 Mac 上运行（同 ci_mac_probe.py）。
"""
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import time

import ci_mac_probe as probe

COMMANDS = ("start", "stop", "loop")
# 需求方 2026-12-05：每 5 分钟记一次
INTERVAL_SECONDS = 300
# 托管 Mac 的 job 时限 330 分钟；停止的一步没能执行时（例如 job 被取消），记录进程最晚在这之后自己结束
MAX_SECONDS = 6 * 3600
# 等停止的请求时多久看一次
POLL_SECONDS = 1.0
START_WAIT_SECONDS = 60
STOP_WAIT_SECONDS = 60
# 全部进程的常驻内存（KiB）与可执行文件；comm 在最后一列，名字里可以有空格。macOS 上不用 root 也读得到别的用户的进程的常驻内存
PS = ("/bin/ps", "-ww", "-axo", "rss=,comm=")
PS_TIMEOUT = 30
NAME_CHARS = 128
TOP = 10
SAMPLES = "samples.jsonl"
PID = "sampler.pid"
STOP = "stop"
LOG = "sampler.log"
LOG_TAIL_BYTES = 2000
KIB_PER_MIB = 1024

# start 起的记录进程：留着引用，免得 Popen 在它还在运行时被回收（会报 ResourceWarning）；进程本身在新会话里独立运行
_started = []


def aggregate(text):
    """ps 的输出按可执行文件名（comm 的最后一段，至多 NAME_CHARS 个字符）汇总个数与常驻内存；交回 (各名字, 认不出的行数)。"""
    names = {}
    unparsed = 0
    for line in text.splitlines():
        if not line.strip():
            continue
        fields = line.strip().split(None, 1)
        if len(fields) != 2 or not fields[0].isdigit():
            unparsed += 1
            continue
        name = fields[1].rstrip("/").rsplit("/", 1)[-1][:NAME_CHARS]
        entry = names.setdefault(name, {"count": 0, "rssKiB": 0})
        entry["count"] += 1
        entry["rssKiB"] += int(fields[0])
    return names, unparsed


def read_ps():
    return subprocess.run(PS, capture_output=True, timeout=PS_TIMEOUT, env=dict(os.environ, **probe.PS_ENV))


def snapshot(started, final, reason=None, *, clock=time.monotonic, wall=time.time, ps_runner=read_ps, memory_reader=probe.memory):
    """记一次：时刻、距开始的秒数、是不是收尾的一条（与原因）、各进程名的个数与常驻内存、系统的空闲内存、读进程表的耗时。"""
    record = {"at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(wall())), "elapsedS": round(clock() - started), "final": final}
    if reason is not None:
        record["reason"] = reason
    began = clock()
    try:
        done = ps_runner()
    except (OSError, subprocess.SubprocessError) as error:
        record["psError"] = type(error).__name__
    else:
        if done.returncode != 0:
            record["psError"] = "returncode=" + str(done.returncode)
        else:
            names, unparsed = aggregate(os.fsdecode(done.stdout))
            record.update(processes=sum(entry["count"] for entry in names.values()),
                          rssKiB=sum(entry["rssKiB"] for entry in names.values()),
                          unparsed=unparsed, byName=dict(sorted(names.items())))
    record["psDurationMs"] = round((clock() - began) * 1000)
    record["memory"] = memory_reader()
    return record


def append(directory, record):
    with open(directory / SAMPLES, "a", encoding="utf-8") as file:
        file.write(json.dumps(record, ensure_ascii=False, separators=(",", ":")) + "\n")


def loop(directory, interval=INTERVAL_SECONDS, max_seconds=MAX_SECONDS, *, clock=time.monotonic, sleep=time.sleep, take=None):
    """每 interval 秒记一次；看到 <目录>/stop 或到了 max_seconds 就记下收尾的一条（final、reason）退出。某一次记录意外出错时
    只记错误的类型，接着记下一次。"""
    if take is None:
        take = lambda started, final, reason=None: snapshot(started, final, reason, clock=clock)

    def record(started, final, reason=None):
        try:
            entry = take(started, final, reason)
        except Exception as error:  # 观测不打断：只记类型，不记信息（可能带路径）
            entry = {"elapsedS": round(clock() - started), "final": final, "sampleError": type(error).__name__}
            if reason is not None:
                entry["reason"] = reason
        append(directory, entry)

    started = clock()
    record(started, False)
    next_at = clock() + interval
    while True:
        reason = "stop" if (directory / STOP).exists() else "max-duration" if clock() - started >= max_seconds else None
        if reason is not None:
            record(started, True, reason)
            return 0
        if clock() >= next_at:
            record(started, False)
            next_at = clock() + interval
            continue
        sleep(min(POLL_SECONDS, max(next_at - clock(), 0)))


def read_samples(directory):
    """交回 (能解析的记录, 不能解析的行)。"""
    entries, broken = [], []
    path = directory / SAMPLES
    if not path.exists():
        return entries, broken
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        try:
            entries.append(json.loads(line))
        except ValueError:
            broken.append(line)
    return entries, broken


def problems_of(entries, broken):
    if not entries and not broken:
        return ["没有记录"]
    problems = []
    if broken:
        problems.append("有 " + str(len(broken)) + " 行不是完整的 JSON")
    if not entries or not entries[-1].get("final"):
        problems.append("最后一条不是收尾的记录（记录进程没有按请求结束）")
    return problems


def summarize(entries):
    """摘要：条数、时长、进程总数与常驻内存（第一条、最大、最后一条），按个数与内存比第一条增长最多的进程名（各 TOP 个：名字、第一条、最大、最后一条），
    空闲内存（第一条、最后一条），读进程表出错的次数。"""
    sampled = [entry for entry in entries if "byName" in entry]
    first = sampled[0] if sampled else {}
    last = sampled[-1] if sampled else {}

    def series(key, scale=1):
        values = [entry[key] for entry in sampled]
        return {"first": round(values[0] / scale, 1) if scale != 1 else values[0],
                "max": round(max(values) / scale, 1) if scale != 1 else max(values),
                "last": round(values[-1] / scale, 1) if scale != 1 else values[-1]} if values else None

    names = sorted({name for entry in sampled for name in entry["byName"]})

    def growth(key, scale):
        rows = []
        for name in names:
            values = [entry["byName"].get(name, {}).get(key, 0) for entry in sampled]
            start, peak, end = values[0], max(values), values[-1]
            if peak > start:
                convert = (lambda value: round(value / scale, 1)) if scale != 1 else (lambda value: value)
                rows.append((peak - start, name, [name, convert(start), convert(peak), convert(end)]))
        rows.sort(key=lambda row: (-row[0], row[1]))
        return [row[2] for row in rows[:TOP]]

    tail = entries[-1] if entries else {}
    return {
        "samples": len(entries),
        "durationS": tail.get("elapsedS"),
        "final": bool(tail.get("final")),
        "reason": tail.get("reason"),
        "processes": series("processes"),
        "rssMiB": series("rssKiB", KIB_PER_MIB),
        "countGrowth": growth("count", 1),
        "rssGrowthMiB": growth("rssKiB", KIB_PER_MIB),
        "memory": {"first": first.get("memory"), "last": last.get("memory")},
        "errors": sum(1 for entry in entries if "psError" in entry or "sampleError" in entry),
    }


def alive(pid):
    """进程还在（是本进程的子进程时先回收已经结束的）。"""
    try:
        reaped, _ = os.waitpid(pid, os.WNOHANG)
        if reaped == pid:
            return False
    except ChildProcessError:
        pass
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


def log_tail(directory):
    path = directory / LOG
    return probe.tail(path.read_bytes(), LOG_TAIL_BYTES) if path.exists() else ""


def start(directory, *, wait=START_WAIT_SECONDS, clock=time.monotonic, sleep=time.sleep):
    directory.mkdir(parents=True, exist_ok=True)
    leftovers = [name for name in (SAMPLES, PID, STOP) if (directory / name).exists()]
    if leftovers:
        print("目录里已有上一次的记录（" + "、".join(leftovers) + "），不覆盖：" + str(directory), file=sys.stderr)
        return 1
    with open(directory / LOG, "ab") as log:
        child = subprocess.Popen([sys.executable, "-B", str(Path(__file__).resolve()), "loop", str(directory.resolve())],
                                 stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT, cwd="/",
                                 start_new_session=True, close_fds=True)
    _started.append(child)
    (directory / PID).write_text(str(child.pid), encoding="utf-8")
    deadline = clock() + wait
    while clock() < deadline:
        entries, _ = read_samples(directory)
        if entries:
            print("开始记录系统进程：每 " + str(INTERVAL_SECONDS) + " 秒一次，记录在 " + str(directory / SAMPLES) + "（进程 " + str(child.pid) + "）")
            return 0
        if child.poll() is not None:
            break
        sleep(0.2)
    if child.poll() is None:
        child.kill()
        child.wait(10)
    print("记录进程没有按时写下第一条（退出码 " + str(child.returncode) + "）：" + log_tail(directory), file=sys.stderr)
    return 1


def stop(directory, *, wait=STOP_WAIT_SECONDS, clock=time.monotonic, sleep=time.sleep):
    pid_file = directory / PID
    if not pid_file.exists():
        print("没有在记录：找不到 " + str(pid_file), file=sys.stderr)
        return 1
    pid = int(pid_file.read_text(encoding="utf-8").strip())
    (directory / STOP).touch()
    deadline = clock() + wait
    while alive(pid) and clock() < deadline:
        sleep(0.2)
    problems = []
    if alive(pid):
        os.kill(pid, signal.SIGKILL)
        problems.append("记录进程在 " + str(wait) + " 秒里没有退出，已结束它")
    entries, broken = read_samples(directory)
    problems.extend(problems_of(entries, broken))
    summary = summarize(entries)
    if problems:
        summary["problems"] = problems
        summary["logTail"] = log_tail(directory)
    print(json.dumps(summary, ensure_ascii=False, indent=1))
    print(probe.notice("系统进程记录", summary))
    return 1 if problems else 0


def main(argv):
    if len(argv) != 3 or argv[1] not in COMMANDS:
        print("用法：ci_mac_processes.py <" + "|".join(COMMANDS) + "> <目录>", file=sys.stderr)
        return 2
    if not probe.hosted_mac():
        print("只在 GitHub 托管的 Mac 上运行（要求 " + "、".join(key + "=" + value for key, value in probe.HOSTED.items()) + "），本次不执行",
              file=sys.stderr)
        return 3
    directory = Path(argv[2])
    if argv[1] == "start":
        return start(directory)
    if argv[1] == "stop":
        return stop(directory)
    return loop(directory)


if __name__ == "__main__":
    sys.exit(main(sys.argv))
