"""托管 Mac 的网络地址（M6-P3 S9，需求方 2026-12-25 决定）：mac.yml 的每个 job 开头把虚拟机从 DHCP 取得的地址原样改成固定的，收尾时
核对这期间网络断过没有。

为什么要固定：托管 Mac 的地址租约只有 3600 秒，从开机算起，续租一直没有回应；到期时系统收回地址、从头申请，网络真的断开两三秒
（诊断 run 51734153589：原样的一台在 59 分 25 秒断开 2.7 秒，固定地址的一台 72 分钟里没有断）。那一刻浏览器报离线，页面按设计停下需要
联网的操作，正好在做这种操作的用例就失败（M5-P8 第 5 轮、#11、#13、#22 各一条，都在作业开始之后 57～59 分钟）。地址固定之后没有租约，
也就没有这一刻。地址、掩码、路由器与域名服务器都照 DHCP 给的，只改这台用完即弃的虚拟机。

用法：ci_mac_network.py <pin|check> <状态文件>
  pin：读出现在的设置，用 networksetup 改成固定的，等到地址回来、按名字连得上外面才算好（改的那一下网络断开约两秒，所以排在测试之前）；
       把网卡、地址与时刻记进状态文件（只留在这台机器上）。读不全就什么也不改；改不成、等不到就改回 DHCP（否则这台机器与 GitHub 失联，
       什么也带不回来）。两种都写一条 error 注解、退出码 1：环境与核实过的不同，停在开头，不带着它跑完两个多小时；
  check：核对地址还是固定的那一个，从系统日志里读出固定之后每次断网的时刻与时长，写一条 notice 注解；断过、不再是固定的、读不出来时另写
       一条 warning 注解、退出码 1。固定那一下自己的断开必然在日志里，拿它作对照：连它都读不到时说读得不全，看得见的断网照样写出来，
       一次也没看见时不说没有断过。只作观测：工作流里这一步出错不挡检查（continue-on-error）。
日志与注解是公开的，不写任何地址，也不抄命令的报错。只在 GitHub 托管的 Mac 上运行（同 ci_mac_probe.py）。
"""
import ipaddress
import json
from pathlib import Path
import re
import socket
import sys
import time

import ci_mac_probe as probe

COMMANDS = ("pin", "check")
TITLE = "托管 Mac 的网络"
ROUTE = "/sbin/route"
NETWORKSETUP = "/usr/sbin/networksetup"
IPCONFIG = "/usr/sbin/ipconfig"
LOG = "/usr/bin/log"
COMMAND_TIMEOUT = 10
# 固定之后等网络恢复：实测约两秒；对外的一次连接最多等 CONNECT_TIMEOUT 秒
SETTLE_SECONDS = 60
CONNECT_TIMEOUT = 5
# 从系统日志里读两个多小时的网络变化
LOG_TIMEOUT = 200
OUTSIDE = ("github.com", 443)
INCOMPLETE_LOG = "系统日志读得不全（连固定那一下自己的断开也没有），可能漏了断网"


class NetworkError(Exception):
    """说明里只写缺哪一项、哪条命令没有成功，不带地址。"""


def read(*argv):
    """一条只读命令的输出；失败、超时或没有输出时为 None。"""
    return probe.stdout_of(list(argv), timeout=COMMAND_TIMEOUT, limit=probe.TEXT_BYTES) or None


def ipv4(text, what):
    try:
        return str(ipaddress.IPv4Address((text or "").strip()))
    except ValueError:
        raise NetworkError("读不出" + what) from None


def now_of(device):
    """网卡现在的（配置方式, 地址）；读不出的一项为 None。"""
    method = re.search(r"\bConfigMethod : (\w+)", read(IPCONFIG, "getsummary", device) or "")
    return method.group(1) if method else None, read(IPCONFIG, "getifaddr", device)


def current_settings():
    """默认路由的网卡、它的网络服务，与 DHCP 给的地址、掩码、路由器、域名服务器、租约秒数。"""
    route = re.search(r"^\s*interface: (\w+)$", read(ROUTE, "-n", "get", "default") or "", re.M)
    if not route:
        raise NetworkError("读不出默认路由的网卡")
    device = route.group(1)
    order = read(NETWORKSETUP, "-listnetworkserviceorder") or ""
    service = re.search(r"^\(\d+\) (.+)\n\(Hardware Port: [^\n]*, Device: " + device + r"\)$", order, re.M)
    if not service:
        raise NetworkError("读不出 " + device + " 的网络服务")
    method, address = now_of(device)
    if method is None:
        raise NetworkError("读不出配置方式")
    if method != "DHCP":
        raise NetworkError(device + " 的地址不是由 DHCP 取得的，与核实过的托管 Mac 不同")
    names = re.search(r"^domain_name_server \(ip_mult\): \{([^}]+)\}$", read(IPCONFIG, "getpacket", device) or "", re.M)
    lease = read(IPCONFIG, "getoption", device, "lease_time") or ""
    return {
        "device": device,
        "service": service.group(1),
        "address": ipv4(address, "地址"),
        "mask": ipv4(read(IPCONFIG, "getoption", device, "subnet_mask"), "子网掩码"),
        "router": ipv4(read(IPCONFIG, "getoption", device, "router"), "路由器"),
        "names": [ipv4(name, "域名服务器") for name in (names.group(1) if names else "").split(",")],
        "leaseSeconds": int(lease) if lease.isdigit() else None,
    }


def configure(*argv):
    """改一项设置。sudo 起的进程是 root，到了时限也结束不了它，真卡住时由工作流这一步的时限兜底；实测两条合计约 0.15 秒。"""
    done = probe.run(["/usr/bin/sudo", "-n", NETWORKSETUP, *argv], COMMAND_TIMEOUT)
    if done.get("returncode") != 0:
        raise NetworkError("networksetup " + argv[0] + " 没有成功（" + str(done.get("returncode", done.get("error", "超时"))) + "）")


def outside_reachable():
    try:
        with socket.create_connection(OUTSIDE, timeout=CONNECT_TIMEOUT):
            return True
    except OSError:
        return False


def settle(device, address):
    """改设置的命令返回时旧状态可能还在：配置方式已是固定的、地址是原来那个、按名字连得上外面，三样都在时限之内成立才算好。"""
    deadline = time.monotonic() + SETTLE_SECONDS
    while time.monotonic() < deadline:
        if now_of(device) == ("Manual", address) and outside_reachable() and time.monotonic() < deadline:
            return
        time.sleep(0.5)
    raise NetworkError("固定之后 " + str(SETTLE_SECONDS) + " 秒里网络没有恢复")


def back_to_dhcp(service):
    """改回 DHCP，交回说明。域名服务器是 networksetup 另外设的，要单独清掉。"""
    try:
        configure("-setdhcp", service)
    except NetworkError as error:
        return "改回 DHCP 也没有成功（" + str(error) + "）"
    try:
        configure("-setdnsservers", service, "empty")
    except NetworkError as error:
        return "已改回 DHCP，域名服务器没有清掉（" + str(error) + "）"
    return "已改回 DHCP"


def pin(state):
    try:
        settings = current_settings()
    except NetworkError as error:
        print(probe.annotation("error", TITLE, "没有固定地址：" + str(error)))
        return 1
    device, service, address = settings["device"], settings["service"], settings["address"]
    began = time.time()
    try:
        configure("-setmanual", service, address, settings["mask"], settings["router"])
        configure("-setdnsservers", service, *settings["names"])
        settle(device, address)
    except NetworkError as error:
        print(probe.annotation("error", TITLE, "没有固定地址：" + str(error) + "；" + back_to_dhcp(service)))
        return 1
    settled = time.time()
    state.write_text(json.dumps({"device": device, "address": address, "beganAt": began, "settledAt": settled}), encoding="utf-8")
    print(probe.notice("固定网络地址", {"device": device, "service": service, "leaseSeconds": settings["leaseSeconds"],
                                  "settledMs": round((settled - began) * 1000)}))
    return 0


def changes_since(device, began):
    """系统日志里 began 之后网卡失去地址（-）与重新有了地址（+）的时刻。runner 是管理员账户，读日志不用 sudo。
    查询的起点只能写到秒，同一秒里 began 之前的也会带回来，这里再滤一次；日志的时刻舍到毫秒，按毫秒比。"""
    done = probe.run([LOG, "show", "--start", time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(began)), "--style", "compact", "--predicate",
                      'subsystem == "com.apple.SystemConfiguration" AND category == "IPMonitor" AND eventMessage BEGINSWITH "network changed"'],
                     LOG_TIMEOUT, keep_stdout=True, stdout_limit=probe.TEXT_BYTES)
    if done.get("returncode") != 0:
        raise NetworkError("读不出系统日志")
    changes = []
    for line in done["stdout"].splitlines():
        match = re.match(r"(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)(\.\d+) .*\bnetwork changed: .*\bv4\(" + re.escape(device) + r"([-+])", line)
        if match:
            changes.append((time.mktime(time.strptime(match.group(1), "%Y-%m-%d %H:%M:%S")) + float(match.group(2)), match.group(3)))
    return [(at, sign) for at, sign in changes if round(at * 1000) >= int(began * 1000)]


def drops_after(changes, settled):
    """固定好之后的每次断网：断开的时刻（UTC）与时长（秒，没有恢复时为 None）。"""
    drops = []
    for at, sign in changes:
        if at <= settled:
            continue
        if sign == "-":
            drops.append([at, None])
        elif drops and drops[-1][1] is None:
            drops[-1][1] = round(at - drops[-1][0], 1)
    return [{"at": time.strftime("%H:%M:%SZ", time.gmtime(at)), "seconds": seconds} for at, seconds in drops]


def check(state):
    try:
        saved = json.loads(state.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        print(probe.annotation("warning", TITLE, "没有固定过地址（开头那一步没有成功，原因见它的 error 注解）"))
        return 1
    problems = []
    now = now_of(saved["device"])
    fixed = None if None in now else now == ("Manual", saved["address"])
    if not fixed:
        problems.append("读不出现在的配置方式或地址" if fixed is None else "地址不再是固定的那一个")
    summary = {"minutes": round((time.time() - saved["settledAt"]) / 60), "fixed": fixed}
    try:
        changes = changes_since(saved["device"], saved["beganAt"])
    except NetworkError as error:
        problems.append(str(error))
    else:
        complete = any(sign == "-" and at <= saved["settledAt"] for at, sign in changes)
        drops = drops_after(changes, saved["settledAt"])
        if not complete:
            problems.append(INCOMPLETE_LOG)
        if complete or drops:
            summary["drops"] = drops
        if drops:
            problems.append("固定之后网络断过 " + str(len(drops)) + " 次：" + "、".join(
                item["at"] + (" 断开之后没有恢复" if item["seconds"] is None else " 断开 " + str(item["seconds"]) + " 秒") for item in drops))
    print(probe.notice("核对网络", summary))
    if problems:
        print(probe.annotation("warning", TITLE, "；".join(problems)))
    return 1 if problems else 0


def main(argv):
    if len(argv) != 3 or argv[1] not in COMMANDS:
        print("用法：ci_mac_network.py <" + "|".join(COMMANDS) + "> <状态文件>", file=sys.stderr)
        return 2
    if not probe.hosted_mac():
        print("只在 GitHub 托管的 Mac 上运行（要求 " + "、".join(key + "=" + value for key, value in probe.HOSTED.items()) + "），本次不执行",
              file=sys.stderr)
        return 3
    return {"pin": pin, "check": check}[argv[1]](Path(argv[2]))


if __name__ == "__main__":
    sys.exit(main(sys.argv))
