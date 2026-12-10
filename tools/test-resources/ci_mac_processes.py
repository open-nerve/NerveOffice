"""托管 Mac 的系统进程记录（M6-P2 S11，需求方 2026-12-05 决定）：mac.yml 里跑 WebKit 的 job 在检查期间每 5 分钟按进程名记一次系统进程的
个数与常驻内存，查清托管 Mac 上连续起约一千个 WebKit 浏览器之后（#13～#15，各种操作一次停 10～16 秒）累积的是什么。

只记可执行文件名，不记路径、参数与命令行：名字取内核记的可执行文件（libproc 的 proc_pidpath）的文件名，读不到时（进程刚结束、
可执行文件已被删除）退回内核记的 p_comm（ps 的 ucomm，至多 16 个字符）。两者都不受进程改写 argv 的影响；ps 的 comm 是 argv[0]，
进程可以改写（PostgreSQL 在 macOS 上把它换成带角色、库名、客户端端口与状态的进程标题），不用它（独立审查 B 的 I-1）。名字一律换成合法的
UTF-8（内核按字节截断的名字可能截在字符中间）。读进程表出错时只记错误的类型。
只作观测：不经测试资源运行器、不读写台账，结果不作任何验收证据；工作流里开始、停止这两步出错不挡检查，也不改变这一片的结论
（continue-on-error），问题经 ::warning 注解报出：没能开始时由 start 报（目录里已有上一次的记录、起不了进程、意外的异常与结束之后不退出
也算，意外的异常只报类型），其余由 stop 报（独立审查 B 的 M-3 与复核的 N-2、第二次复核的次要 2）。
记录写在 <目录>/samples.jsonl，一次一行：时刻、
距开始的秒数、进程总数与常驻内存合计（KiB）、各进程名的个数与常驻内存、退回 p_comm 的进程数、系统的空闲内存（ci_mac_probe.memory）、
读进程表的耗时。

用法：ci_mac_processes.py <start|stop|loop> <目录>
  start：在后台起记录进程（新会话，标准输入接空、输出写 <目录>/sampler.log，工作目录 /），记下它的身份（进程号、进程组与启动时间，
         <目录>/sampler.pid；进程组须是它自己），等它写下第一条才返回；没能开始时结束它，原因经 warning 注解报出；
  stop：请它记下最后一条之后退出，等它退出；读不出它的身份不算已经退出（独立审查 B 复核的 N-1）。到了时限，发信号之前当场再核对一次，
        确实是记下的那一个进程（身份相同）才结束它的进程组。核对记录完整（有记录、每行都是完整的 JSON、最后一条是收尾的），在日志里
        打印摘要、写一条 notice 注解，有问题时另写一条 warning 注解（日志只给字节数与摘要，完整的日志随产物上传）；找不到 sampler.pid
        （没在记录）时同样写 warning；
  loop：记录进程本身（start 起它）：每 INTERVAL_SECONDS 记一次，看到停止的请求或到了 MAX_SECONDS 就记下最后一条退出。
只在 GitHub 托管的 Mac 上运行（同 ci_mac_probe.py）。
"""
import ctypes
import functools
import hashlib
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
# 托管 Mac 的 job 时限 330 分钟；停止的一步没能执行时（例如 runner 失联），记录进程最晚在这之后自己结束
MAX_SECONDS = 6 * 3600
# 等停止的请求时多久看一次
POLL_SECONDS = 1.0
# 一次记录最慢约 PS_TIMEOUT 加上两条读内存的命令（probe.MEMORY_COMMAND_TIMEOUT 各一次），即 70 秒（独立审查 B 的 M-2）。开始时等第一条
# 要盖住一次，停止时要盖住进行中的那一次再加收尾的一条；两者连同读身份都在工作流这两步的 5 分钟之内（单测按 mac.yml 核对）
START_WAIT_SECONDS = 120
STOP_WAIT_SECONDS = 180
# 停止时多久核对一次记录进程还在不在
STOP_POLL_SECONDS = 0.5
# 没能开始时结束记录进程之后，等它退出的时限
KILL_WAIT_SECONDS = 10
# 全部进程的进程号、常驻内存（KiB）与内核记的名字（ucomm 在最后一列，名字里可以有空格，右边补空格）。macOS 上不用 root 也读得到
# 别的用户的进程的常驻内存与可执行文件
PS = ("/bin/ps", "-ww", "-axo", "pid=,rss=,ucomm=")
PS_TIMEOUT = 30
# 记录进程的身份：进程组与启动时间（与进程号一起判定是不是同一个进程，进程号会被复用）
IDENTITY = ("/bin/ps", "-o", "pgid=,lstart=", "-p")
# 核对记录进程的结果：还在（身份相同）；不在了（已经回收、ps 查不到，或者进程号上已是别的进程）；读不出（超时、出错、输出认不出）
SAME = "same"
GONE = "gone"
UNREADABLE = "unreadable"
LIBPROC = "/usr/lib/libproc.dylib"
# libproc.h 的 PROC_PIDPATHINFO_MAXSIZE（4 * MAXPATHLEN）
PATH_BYTES = 4096
NAME_CHARS = 128
TOP = 10
SAMPLES = "samples.jsonl"
PID = "sampler.pid"
STOP = "stop"
LOG = "sampler.log"
KIB_PER_MIB = 1024
WARNING_TITLE = "系统进程记录"

# start 起的记录进程：留着引用，免得 Popen 在它还在运行时被回收（会报 ResourceWarning）；进程本身在新会话里独立运行
_started = []


@functools.lru_cache(maxsize=None)
def _proc_pidpath():
    function = ctypes.CDLL(LIBPROC, use_errno=True).proc_pidpath
    function.argtypes = [ctypes.c_int, ctypes.c_void_p, ctypes.c_uint32]
    function.restype = ctypes.c_int
    return function


def executable_path(pid):
    """内核记的可执行文件路径（libproc 的 proc_pidpath，不受进程改写 argv 的影响）；读不到（进程已经结束、可执行文件已被删除、不是 macOS）
    时为 None。"""
    try:
        function = _proc_pidpath()
    except (OSError, AttributeError):
        return None
    buffer = ctypes.create_string_buffer(PATH_BYTES)
    length = function(pid, buffer, PATH_BYTES)
    if length <= 0:
        return None
    return os.fsdecode(buffer.raw[:length])


def readable(name):
    """换成合法的 UTF-8：fsdecode 把不成字符的字节换成孤立的代理字符（内核按字节截到 16 个的 p_comm 可能截在一个字符中间），原样写进记录
    会出错，换成 U+FFFD（独立审查 B 复核的 N-3）。"""
    try:
        data = name.encode("utf-8", "surrogateescape")
    except UnicodeEncodeError:
        data = name.encode("utf-8", "replace")
    return data.decode("utf-8", "replace")


def name_of(pid, kernel_name, path_of):
    """进程名：可执行文件的文件名；读不到时退回内核记的名字（ucomm），也没有时为 ?。换成合法的 UTF-8，至多 NAME_CHARS 个字符。
    交回 (名字, 是否退回了)。"""
    path = path_of(pid)
    name = path.rstrip("/").rsplit("/", 1)[-1] if path else ""
    if name:
        return readable(name)[:NAME_CHARS], False
    return readable(kernel_name or "?")[:NAME_CHARS], True


def aggregate(text, path_of=executable_path):
    """ps 的输出按进程名（name_of）汇总个数与常驻内存；交回 (各名字, 认不出的行数, 退回内核记的名字的进程数)。"""
    names = {}
    unparsed = 0
    fallbacks = 0
    for line in text.splitlines():
        fields = line.split(None, 2)
        if not fields:
            continue
        if len(fields) < 2 or not fields[0].isdigit() or not fields[1].isdigit():
            unparsed += 1
            continue
        name, fallback = name_of(int(fields[0]), fields[2].strip() if len(fields) == 3 else "", path_of)
        fallbacks += fallback
        entry = names.setdefault(name, {"count": 0, "rssKiB": 0})
        entry["count"] += 1
        entry["rssKiB"] += int(fields[1])
    return names, unparsed, fallbacks


def read_ps():
    return subprocess.run(PS, capture_output=True, timeout=PS_TIMEOUT, env=dict(os.environ, **probe.PS_ENV))


def snapshot(started, final, reason=None, *, clock=time.monotonic, wall=time.time, ps_runner=read_ps, memory_reader=probe.memory,
             path_of=executable_path):
    """记一次：时刻、距开始的秒数、是不是收尾的一条（与原因）、各进程名的个数与常驻内存、退回内核记的名字的进程数、系统的空闲内存、
    读进程表的耗时。"""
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
            names, unparsed, fallbacks = aggregate(os.fsdecode(done.stdout), path_of)
            record.update(processes=sum(entry["count"] for entry in names.values()),
                          rssKiB=sum(entry["rssKiB"] for entry in names.values()),
                          unparsed=unparsed, nameFallbacks=fallbacks, byName=dict(sorted(names.items())))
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
    """交回 (能解析的记录, 不能解析的行)。记录进程正在写、或被结束在一行中间时，最后一行可能截在多字节字符中间：不成字符的字节换成
    U+FFFD，这一行照样只算不能解析（B 第三次复核的推测；原来按严格的 UTF-8 读会抛错，start 因此结束正常的记录进程，stop 没有摘要）。"""
    entries, broken = [], []
    path = directory / SAMPLES
    if not path.exists():
        return entries, broken
    for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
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


def identity(pid):
    """进程的身份：(进程组, 启动时间)。进程不在时为 GONE：ps 正常结束、什么也不输出（macOS 的 ps -p 查不到时退出码 1）；读不出（超时、出错、
    输出认不出）时为 UNREADABLE。读不出不等于不在（独立审查 B 复核的 N-1）。"""
    try:
        done = subprocess.run([*IDENTITY, str(pid)], capture_output=True, timeout=PS_TIMEOUT, env=dict(os.environ, **probe.PS_ENV))
    except (OSError, subprocess.SubprocessError):
        return UNREADABLE
    text = os.fsdecode(done.stdout).strip()
    if done.returncode == 1 and not text and not done.stderr.strip():
        return GONE
    fields = text.split(None, 1)
    if done.returncode != 0 or len(fields) != 2 or not fields[0].isdigit():
        return UNREADABLE
    return int(fields[0]), fields[1].strip()


def state_of(recorded):
    """记下的那一个记录进程现在是 SAME、GONE 还是 UNREADABLE：先回收本进程已经结束的子进程（stop 与它不是父子时是 ECHILD），再核对进程号上的
    身份（进程组与启动时间）与记下的相同；进程号上已是别的进程时为 GONE。"""
    pid = recorded["pid"]
    try:
        reaped, _ = os.waitpid(pid, os.WNOHANG)
        if reaped == pid:
            return GONE
    except ChildProcessError:
        pass
    found = identity(pid)
    if found in (GONE, UNREADABLE):
        return found
    return SAME if found == (recorded["pgid"], recorded["started"]) else GONE


def read_recorded(pid_file):
    """start 记下的身份 {pid, pgid, started}。不是这个格式、进程号不大于 1、进程组不是它自己（start 在新会话里起它）时为 None：认不出就
    不等、不发信号，sampler.pid 写坏了也打不到别的进程组。"""
    try:
        recorded = json.loads(pid_file.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if not isinstance(recorded, dict):
        return None
    pid, pgid, started = recorded.get("pid"), recorded.get("pgid"), recorded.get("started")
    if type(pid) is not int or type(pgid) is not int or not isinstance(started, str) or pid <= 1 or pgid != pid:
        return None
    return recorded


def log_digest(directory):
    """记录进程的日志只给字节数与摘要（日志里可能有异常的正文与路径；完整的日志随产物上传，独立审查 B 的 M-4）。"""
    path = directory / LOG
    data = path.read_bytes() if path.exists() else b""
    return {"bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}


def warning(problems):
    """一行 warning 注解：记录器的问题（工作流里这两步出错不挡检查，靠它报出）。按工作流命令的规则转义 %、CR、LF。"""
    text = "；".join(problems)
    return "::warning title=" + WARNING_TITLE + "::" + text.replace("%", "%25").replace("\r", "%0D").replace("\n", "%0A")


def launch(directory, launched, *, wait, clock, sleep):
    """起记录进程并等它写下第一条：开始了交回 None，没能开始时交回原因。起了的进程放进 launched（没能开始时由 start 结束它）。"""
    directory.mkdir(parents=True, exist_ok=True)
    leftovers = [name for name in (SAMPLES, PID, STOP) if (directory / name).exists()]
    if leftovers:
        return "目录里已有上一次的记录（" + "、".join(leftovers) + "），不覆盖"
    with open(directory / LOG, "ab") as log:
        child = subprocess.Popen([sys.executable, "-B", str(Path(__file__).resolve()), "loop", str(directory.resolve())],
                                 stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT, cwd="/",
                                 start_new_session=True, close_fds=True)
    launched.append(child)
    _started.append(child)
    found = identity(child.pid)
    if found == UNREADABLE:
        return "记录进程读不到它的身份"
    if found == GONE:
        return "记录进程刚起就退出了"
    if found[0] != child.pid:
        # 新会话里它就是进程组的组长：不是的话 stop 不能按进程组结束它，不开始（加固）
        return "记录进程的进程组不是它自己"
    (directory / PID).write_text(json.dumps({"pid": child.pid, "pgid": found[0], "started": found[1]}), encoding="utf-8")
    deadline = clock() + wait
    while clock() < deadline:
        entries, _ = read_samples(directory)
        if entries:
            print("开始记录系统进程：每 " + str(INTERVAL_SECONDS) + " 秒一次，记录在 " + str(directory / SAMPLES) + "（进程 " + str(child.pid) + "）")
            return None
        if child.poll() is not None:
            break
        sleep(0.2)
    return "记录进程没有按时写下第一条"


def end_launched(child):
    """没能开始：结束、回收 start 起的记录进程（本进程的子进程，经 Popen，不会误伤别的进程）；交回它怎样结束的。"""
    if child.poll() is None:
        child.kill()
    try:
        child.wait(KILL_WAIT_SECONDS)
    except subprocess.TimeoutExpired:
        return "结束它之后 " + str(KILL_WAIT_SECONDS) + " 秒里没有退出"
    return "退出码 " + str(child.returncode)


def start(directory, *, wait=START_WAIT_SECONDS, clock=time.monotonic, sleep=time.sleep):
    launched = []
    try:
        reason = launch(directory, launched, wait=wait, clock=clock, sleep=sleep)
    except Exception as error:  # 意外的异常（建不了目录、起不了进程、写不了文件等）：只报类型，信息里可能带路径（同 loop）
        reason = "出错（" + type(error).__name__ + "）"
    if reason is None:
        return 0
    details = [end_launched(child) for child in launched]
    if launched:
        log = log_digest(directory)
        details.append("日志 " + str(log["bytes"]) + " 字节，sha256 " + log["sha256"] + "，随产物上传")
    # 原因经 warning 注解报出（这一步出错不挡检查，只有注解看得到，独立审查 B 复核的 N-2；目录里已有记录、起不了进程、意外的异常、
    # 结束之后不退出同样报出，B 第二次复核的次要 2）；日志只给字节数与摘要
    print(warning(["没能开始记录：" + reason + ("（" + "；".join(details) + "）" if details else "")]))
    return 1


def stop(directory, *, wait=STOP_WAIT_SECONDS, clock=time.monotonic, sleep=time.sleep):
    pid_file = directory / PID
    if not pid_file.exists():
        print("没有在记录：找不到 " + str(pid_file), file=sys.stderr)
        print(warning(["没有在记录：找不到 " + PID + "（开始那一步没能起记录进程，原因见它的 warning）"]))
        return 1
    # 先请它记下最后一条之后退出：身份认不出时它也照样会自己结束
    (directory / STOP).touch()
    recorded = read_recorded(pid_file)
    problems = []
    if recorded is None:
        problems.append("认不出记录进程（" + PID + " 不是开始时写下的身份），没有等它，也没有发信号")
    else:
        began = clock()
        deadline = began + wait
        # 只有确实不在了才提前结束等待：读不出身份（托管 Mac 上一次停十几秒时 ps 会超时）照样等到时限（独立审查 B 复核的 N-1）
        state = state_of(recorded)
        while state != GONE and clock() < deadline:
            sleep(STOP_POLL_SECONDS)
            state = state_of(recorded)
        if state != GONE:
            waited = str(round(clock() - began))
            # 到了时限：发信号之前当场再核对一次，确实是记下的那一个进程才结束它的进程组（新会话，进程组就是它自己与它起的 ps）
            state = state_of(recorded)
            if state == SAME:
                try:
                    os.killpg(recorded["pgid"], signal.SIGKILL)
                except ProcessLookupError:
                    # 当场核对之后、发信号之前它自己退出了：进程组里已经没有进程（B 第二次复核附带的一处）
                    problems.append("记录进程在 " + waited + " 秒里没有退出，发信号之前它刚好自己退出了")
                except PermissionError as error:
                    problems.append("记录进程在 " + waited + " 秒里没有退出，结束它时出错（" + type(error).__name__ + "）")
                else:
                    problems.append("记录进程在 " + waited + " 秒里没有退出，已结束它")
            elif state == UNREADABLE:
                problems.append("等了 " + waited + " 秒，读不出记录进程的身份，没有发信号")
    entries, broken = read_samples(directory)
    problems.extend(problems_of(entries, broken))
    summary = summarize(entries)
    if problems:
        summary["problems"] = problems
        summary["log"] = log_digest(directory)
    print(json.dumps(summary, ensure_ascii=False, indent=1))
    print(probe.notice(WARNING_TITLE, summary))
    if problems:
        print(warning(problems))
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
