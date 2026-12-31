"""托管 Mac 的网络地址（M6-P3 S9）的单测：命令由一台假的 Mac 应答，不碰本机的网络设置；地址用文档专用的 192.0.2.0/24。"""
import contextlib
import io
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import time
import unittest
from unittest.mock import patch

import ci_mac_network as network

HOSTED_ENV = {"GITHUB_ACTIONS": "true", "RUNNER_ENVIRONMENT": "github-hosted", "RUNNER_OS": "macOS"}
ADDRESS, MASK, ROUTER, NAMES = "192.0.2.10", "255.255.255.0", "192.0.2.1", ("192.0.2.1", "192.0.2.53")
SERVICE = "Ethernet Adaptor (en0)"
WORKFLOW = Path(__file__).resolve().parents[2] / ".github" / "workflows" / "mac.yml"
LOG_HEADER = "Timestamp               Ty Process[PID:TID]\n"


class FakeMac:
    """一台假的 Mac：按现在的配置方式应答只读的命令，改设置的命令改它的状态。时钟由 sleep 推进。
    改设置之后 settles 秒地址才回来，照托管 Mac 上的实测（诊断 run 51734153589）。改设置的命令返回之后过一会儿（takes_effect）旧状态才没有，
    是按最坏的情形模拟：实测命令返回之前就已经生效。命令出错时标准错误里带着地址：脚本把它写出来，“不写地址”的核对就会失败。"""

    takes_effect, settles = 0.3, 1.5

    def __init__(self):
        self.now = 1_798_000_000.0
        self.method, self.address = "DHCP", ADDRESS
        self.pending, self.changed_at = None, None
        self.names = None
        self.returns, self.missing, self.hanging = {}, set(), set()
        self.reachable = lambda: True
        self.executed, self.privileged = [], []
        self.log_lines = LOG_HEADER

    def sleep(self, seconds):
        self.now += seconds

    def advance(self):
        if self.pending is not None and self.now >= self.pending[0]:
            self.changed_at, self.method, self.address = self.pending
            self.pending = None

    def current_address(self):
        self.advance()
        return None if self.changed_at is not None and self.now < self.changed_at + self.settles else self.address

    def run(self, argv, **options):
        argv = list(argv)
        self.executed.append(argv)
        self.advance()
        if any(word in self.hanging for word in argv):
            raise subprocess.TimeoutExpired(argv, options["timeout"], output=b"", stderr=("busy " + ADDRESS).encode())
        code, text = self.change(argv[2:]) if argv[:2] == ["/usr/bin/sudo", "-n"] else self.answer(argv)
        return subprocess.CompletedProcess(argv, code, text.encode(), b"" if code == 0 else ("failed for " + ADDRESS + "\n").encode())

    def answer(self, argv):
        if argv == ["/sbin/route", "-n", "get", "default"]:
            return 0, "   route to: default\ndestination: default\n    gateway: " + ROUTER + "\n  interface: en0\n"
        if argv == ["/usr/sbin/networksetup", "-listnetworkserviceorder"]:
            return 0, ("An asterisk (*) denotes that a network service is disabled.\n(1) Thunderbolt Bridge\n"
                       "(Hardware Port: Thunderbolt Bridge, Device: bridge0)\n\n(2) " + SERVICE + "\n(Hardware Port: Ethernet, Device: en0)\n")
        if argv[0] == "/usr/bin/log":
            return self.returns.get("log", 0), self.log_lines
        if argv[0] == "/usr/sbin/ipconfig":
            return self.ipconfig(argv[1:])
        raise AssertionError("没有预料到的命令：" + " ".join(argv))

    def ipconfig(self, args):
        if args == ["getifaddr", "en0"]:
            address = self.current_address()
            return (0, address + "\n") if address else (1, "")
        if args == ["getsummary", "en0"]:
            return 0, "<dictionary> {\n  IPv4 : <array> {\n    0 : <dictionary> {\n      ConfigMethod : " + self.method + "\n"
        if self.method != "DHCP":
            return 1, ""
        if args[:2] == ["getoption", "en0"]:
            value = {"subnet_mask": MASK, "router": ROUTER, "lease_time": "3600"}[args[2]]
            return (1, "") if args[2] in self.missing else (0, value + "\n")
        if args == ["getpacket", "en0"]:
            names = "" if "names" in self.missing else "domain_name_server (ip_mult): {" + ", ".join(NAMES) + "}\n"
            return 0, "op = BOOTREPLY\nyiaddr = " + ADDRESS + "\noptions:\nlease_time (uint32): 0xe10\n" + names + "end (none): \n"
        raise AssertionError("没有预料到的 ipconfig：" + " ".join(args))

    def change(self, argv):
        self.privileged.append(argv)
        action = argv[1]
        code = self.returns.get(action, 0)
        if code == 0 and action == "-setmanual":
            self.pending = (self.now + self.takes_effect, "Manual", argv[3])
        if code == 0 and action == "-setdhcp":
            self.pending = (self.now + self.takes_effect, "DHCP", ADDRESS)
        if code == 0 and action == "-setdnsservers":
            self.names = argv[3:]
        return code, "" if code == 0 else "** Error: The parameters were not valid. " + ADDRESS + "\n"

    def connect(self, target, timeout):
        self.connected = (target, timeout)
        if self.current_address() is None or not self.reachable():
            raise OSError("unreachable " + ADDRESS)
        return contextlib.nullcontext()

    def log_line(self, at, change):
        """系统日志里网络变化的一行（compact 格式，时刻是当地时间，精确到毫秒）。"""
        stamp = time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(int(at))) + ".%03d" % int((at - int(at)) * 1000)
        return stamp + " Df configd[97:1a2b] [com.apple.SystemConfiguration:IPMonitor] network changed: " + change + "\n"

    def drop(self, at, seconds=None):
        """网卡失去地址，seconds 秒之后回来（None：没有回来）。"""
        lost = self.log_line(at, "v4(en0-:" + ADDRESS + ") DNS- Proxy-")
        return lost if seconds is None else lost + self.log_line(at + seconds, "v4(en0+:" + ADDRESS + ") DNS+ Proxy+ SMB")


class MacNetworkTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.state = Path(folder.name) / "network.json"
        self.mac = FakeMac()
        clock = lambda: self.mac.now
        for target, value in (("ci_mac_probe.subprocess.run", self.mac.run), ("ci_mac_network.socket.create_connection", self.mac.connect),
                              ("ci_mac_network.time.sleep", self.mac.sleep), ("ci_mac_network.time.time", clock), ("ci_mac_network.time.monotonic", clock)):
            patcher = patch(target, side_effect=value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def execute(self, command, environment=None):
        output, errors = io.StringIO(), io.StringIO()
        # 时区留着：脚本与这里的换算要用同一个
        zone = {name: value for name, value in os.environ.items() if name == "TZ"}
        with patch.dict(os.environ, {**(HOSTED_ENV if environment is None else environment), **zone}, clear=True), \
                contextlib.redirect_stdout(output), contextlib.redirect_stderr(errors):
            code = network.main(["ci_mac_network.py", command, str(self.state)])
        text = output.getvalue() + errors.getvalue()
        # 日志与注解都是公开的：不写任何地址，命令的报错也不抄出来
        self.assertIsNone(re.search(r"\d+\.\d+\.\d+\.\d+", text), text)
        self.assertNotRegex(text, "failed for|not valid|busy|unreachable")
        return code, text

    def pinned(self):
        """固定好一台，系统日志里有固定那一下自己的断开与恢复；交回状态文件里记下的。"""
        self.assertEqual(self.execute("pin")[0], 0)
        saved = json.loads(self.state.read_text(encoding="utf-8"))
        self.mac.log_lines = LOG_HEADER + self.mac.drop(self.mac.changed_at, self.mac.settles)
        self.mac.executed, self.mac.privileged = [], []
        return saved

    def annotations(self, text, level):
        return [line.split("::", 2)[2] for line in text.splitlines() if line.startswith("::" + level + " ")]

    def test_pin_keeps_the_same_address_mask_router_and_name_servers_and_waits_until_the_network_is_back(self):
        code, text = self.execute("pin")
        self.assertEqual(code, 0)
        self.assertEqual(self.mac.privileged, [
            ["/usr/sbin/networksetup", "-setmanual", SERVICE, ADDRESS, MASK, ROUTER],
            ["/usr/sbin/networksetup", "-setdnsservers", SERVICE, *NAMES]])
        self.assertEqual((self.mac.method, self.mac.address, tuple(self.mac.names)), ("Manual", ADDRESS, NAMES))
        # 对外能连上才算恢复：按名字连，域名解析也在里面；连接自己有时限
        self.assertEqual(self.mac.connected, (network.OUTSIDE, network.CONNECT_TIMEOUT))
        self.assertRegex(self.mac.connected[0][0], r"^[a-z.]+$")
        saved = json.loads(self.state.read_text(encoding="utf-8"))
        self.assertEqual((saved["device"], saved["address"]), ("en0", ADDRESS))
        # 改设置的命令返回时旧状态还在（地址在、连得上）：不能把它当成已经固定好
        self.assertLess(saved["beganAt"], self.mac.changed_at)
        self.assertGreaterEqual(saved["settledAt"], self.mac.changed_at + self.mac.settles)
        (notice,) = self.annotations(text, "notice")
        self.assertEqual(json.loads(notice), {"device": "en0", "service": SERVICE, "leaseSeconds": 3600,
                                              "settledMs": round((saved["settledAt"] - saved["beganAt"]) * 1000)})

    def test_pin_changes_nothing_when_a_setting_cannot_be_read_and_names_the_missing_one(self):
        for missing, word in (("subnet_mask", "子网掩码"), ("router", "路由器"), ("names", "域名服务器")):
            with self.subTest(missing=missing):
                self.mac.missing = {missing}
                code, text = self.execute("pin")
                self.assertEqual((code, self.mac.privileged), (1, []))
                self.assertIn("读不出" + word, self.annotations(text, "error")[0])
                self.assertFalse(self.state.exists())

    def test_pin_changes_nothing_when_the_address_does_not_come_from_dhcp_or_that_cannot_be_read(self):
        self.mac.method = "Manual"
        code, text = self.execute("pin")
        self.assertEqual((code, self.mac.privileged), (1, []))
        self.assertIn("不是由 DHCP 取得的", text)
        # 读不出不等于变了：一条命令卡住时照实说
        self.mac.hanging = {"getsummary"}
        code, text = self.execute("pin")
        self.assertEqual((code, self.mac.privileged), (1, []))
        self.assertIn("读不出配置方式", text)
        self.assertNotIn("不是由 DHCP", text)

    def test_pin_goes_back_to_dhcp_when_a_setting_cannot_be_changed_and_says_how_that_went(self):
        for failing, expected in (
                ({"-setmanual": 4}, "networksetup -setmanual 没有成功（4）；已改回 DHCP"),
                ({"-setdnsservers": 4}, "networksetup -setdnsservers 没有成功（4）；已改回 DHCP，域名服务器没有清掉"),
                ({"-setmanual": 4, "-setdhcp": 5}, "networksetup -setmanual 没有成功（4）；改回 DHCP 也没有成功（networksetup -setdhcp 没有成功（5））")):
            with self.subTest(failing=failing):
                self.mac.privileged, self.mac.returns = [], failing
                self.mac.sleep(10)  # 上一次改回之后，地址要过一会儿才回来
                code, text = self.execute("pin")
                self.assertEqual(code, 1)
                self.assertIn(["/usr/sbin/networksetup", "-setdhcp", SERVICE], self.mac.privileged)
                self.assertIn(expected, self.annotations(text, "error")[0])
                self.assertFalse(self.state.exists())

    def test_pin_goes_back_to_dhcp_when_the_outside_stays_unreachable(self):
        # 不改回的话这台机器与 GitHub 失联，什么也带不回来
        self.mac.reachable = lambda: self.mac.method == "DHCP"
        started = self.mac.now
        code, text = self.execute("pin")
        self.assertEqual(code, 1)
        self.assertEqual(self.mac.privileged[-2:], [["/usr/sbin/networksetup", "-setdhcp", SERVICE],
                                                    ["/usr/sbin/networksetup", "-setdnsservers", SERVICE, "empty"]])
        self.assertIn(str(network.SETTLE_SECONDS) + " 秒里网络没有恢复；已改回 DHCP", text)
        self.assertLess(self.mac.now - started, network.SETTLE_SECONDS + 5)
        self.assertFalse(self.state.exists())

    def test_pin_does_not_accept_a_network_that_comes_back_after_the_deadline(self):
        # 最后一次尝试在时限之内开始、连接到时限之后才成：照样算没有恢复
        started = self.mac.now

        def late():
            if self.mac.now - started < network.SETTLE_SECONDS - 0.5:
                return False
            self.mac.sleep(1)
            return True
        self.mac.reachable = late
        code, text = self.execute("pin")
        self.assertEqual(code, 1, text)
        self.assertIn(str(network.SETTLE_SECONDS) + " 秒里网络没有恢复；已改回 DHCP", text)
        self.assertFalse(self.state.exists())

    def test_check_reports_a_quiet_job_with_one_notice_and_no_warning(self):
        self.pinned()
        self.mac.sleep(7200)
        code, text = self.execute("check")
        self.assertEqual(code, 0, text)
        # 固定那一下自己的断开不算
        self.assertEqual([json.loads(notice) for notice in self.annotations(text, "notice")], [{"minutes": 120, "fixed": True, "drops": []}])
        self.assertEqual(self.annotations(text, "warning"), [])

    def test_check_does_not_say_there_was_no_drop_when_even_its_own_one_is_not_in_the_log(self):
        # 查询的写法对不上、日志被轮替掉时，log show 照样正常结束、只有表头：不能当成没有断过
        for text_of_log in (LOG_HEADER, ""):
            with self.subTest(lines=len(text_of_log.splitlines())):
                self.pinned()
                self.mac.log_lines = text_of_log
                self.mac.sleep(7200)
                code, text = self.execute("check")
                self.assertEqual(code, 1)
                self.assertEqual(self.annotations(text, "warning"), [network.INCOMPLETE_LOG])
                self.assertNotIn("drops", json.loads(self.annotations(text, "notice")[0]))
                self.mac = self.fresh_mac()

    def test_check_does_not_take_an_earlier_drop_in_the_same_second_for_its_own_one(self):
        # 查询的起点只精确到秒，动手之前那一秒里的断开也会带回来：不能拿它当“日志读得全”的对照
        self.mac.sleep(0.75)
        saved = self.pinned()
        self.mac.log_lines = LOG_HEADER + self.mac.drop(saved["beganAt"] - 0.5, 0.1)
        self.mac.sleep(7200)
        code, text = self.execute("check")
        self.assertEqual(code, 1, text)
        self.assertEqual(self.annotations(text, "warning"), [network.INCOMPLETE_LOG])
        self.assertNotIn("drops", json.loads(self.annotations(text, "notice")[0]))

    def test_check_still_recognises_its_own_drop_within_the_first_millisecond(self):
        # 日志的时刻舍到毫秒，会比记下的动手时刻早不到一毫秒
        self.mac.sleep(0.7506)
        saved = self.pinned()
        self.mac.log_lines = LOG_HEADER + self.mac.drop(saved["beganAt"], self.mac.settles)
        self.mac.sleep(7200)
        code, text = self.execute("check")
        self.assertEqual(code, 0, text)
        self.assertEqual(json.loads(self.annotations(text, "notice")[0])["drops"], [])

    def test_check_still_reports_the_drops_it_can_see_when_the_log_is_incomplete(self):
        # 开头那一段已被轮替掉、后来那次断网还在：分析失败时最需要的就是它的时刻
        self.pinned()
        at = self.mac.now + 3600
        self.mac.log_lines = LOG_HEADER + self.mac.drop(at, 2.8)
        self.mac.sleep(7200)
        code, text = self.execute("check")
        self.assertEqual(code, 1)
        clock = time.strftime("%H:%M:%SZ", time.gmtime(at))
        self.assertEqual(json.loads(self.annotations(text, "notice")[0])["drops"], [{"at": clock, "seconds": 2.8}])
        self.assertEqual(self.annotations(text, "warning"), [network.INCOMPLETE_LOG + "；固定之后网络断过 1 次：" + clock + " 断开 2.8 秒"])

    def fresh_mac(self):
        self.mac.__init__()
        return self.mac

    def test_check_reads_the_network_changes_from_the_moment_of_pinning_without_sudo(self):
        saved = self.pinned()
        self.assertEqual(self.execute("check")[0], 0)
        self.assertEqual(self.mac.privileged, [])
        (argv,) = [argv for argv in self.mac.executed if argv[0] == "/usr/bin/log"]
        self.assertEqual(argv[:4], ["/usr/bin/log", "show", "--start", time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(saved["beganAt"]))])
        self.assertIn('eventMessage BEGINSWITH "network changed"', argv[-1])

    def test_check_warns_with_the_time_and_length_of_every_drop(self):
        self.pinned()
        first, last = self.mac.now + 300, self.mac.now + 540
        self.mac.log_lines += self.mac.drop(first, 2.8) + self.mac.log_line(first + 100, "DNS* Proxy") + self.mac.drop(last)
        self.mac.sleep(600)
        code, text = self.execute("check")
        self.assertEqual(code, 1)
        clock = lambda at: time.strftime("%H:%M:%SZ", time.gmtime(at))
        self.assertEqual(json.loads(self.annotations(text, "notice")[0])["drops"], [{"at": clock(first), "seconds": 2.8}, {"at": clock(last), "seconds": None}])
        self.assertEqual(self.annotations(text, "warning"),
                         ["固定之后网络断过 2 次：" + clock(first) + " 断开 2.8 秒、" + clock(last) + " 断开之后没有恢复"])

    def test_check_warns_when_the_address_is_no_longer_the_pinned_one(self):
        for method, address in (("DHCP", ADDRESS), ("Manual", "192.0.2.99")):
            with self.subTest(method=method):
                self.pinned()
                self.mac.method, self.mac.address = method, address
                code, text = self.execute("check")
                self.assertEqual(code, 1)
                self.assertEqual(self.annotations(text, "warning"), ["地址不再是固定的那一个"])
                self.assertIs(json.loads(self.annotations(text, "notice")[0])["fixed"], False)
                self.mac = self.fresh_mac()

    def test_check_says_unreadable_instead_of_changed_when_a_command_hangs(self):
        for command in ("getsummary", "getifaddr"):
            with self.subTest(command=command):
                self.pinned()
                self.mac.hanging = {command}
                code, text = self.execute("check")
                self.assertEqual(code, 1)
                self.assertEqual(self.annotations(text, "warning"), ["读不出现在的配置方式或地址"])
                self.assertIsNone(json.loads(self.annotations(text, "notice")[0])["fixed"])
                self.mac = self.fresh_mac()

    def test_check_warns_when_nothing_was_pinned_or_the_log_cannot_be_read(self):
        code, text = self.execute("check")
        self.assertEqual(code, 1)
        self.assertIn("没有固定过", self.annotations(text, "warning")[0])
        self.pinned()
        self.mac.returns = {"log": 64}
        code, text = self.execute("check")
        self.assertEqual((code, self.annotations(text, "warning")), (1, ["读不出系统日志"]))

    def test_nothing_runs_outside_a_github_hosted_mac(self):
        refused = [{}, *({name: value for name, value in HOSTED_ENV.items() if name != missing} for missing in HOSTED_ENV)]
        for environment in refused:
            for command in ("pin", "check"):
                with self.subTest(environment=environment, command=command):
                    self.assertEqual(self.execute(command, environment)[0], 3)
        self.assertEqual(self.mac.executed, [])

    def test_unknown_commands_are_refused(self):
        self.assertEqual(self.execute("unpin")[0], 2)
        with contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(network.main(["ci_mac_network.py", "pin"]), 2)

    def test_both_commands_fit_into_the_time_limits_of_their_workflow_steps(self):
        workflow = WORKFLOW.read_text(encoding="utf-8")
        limits = {name: {int(minutes) * 60 for minutes in re.findall(
            r"timeout-minutes: (\d+)\n(?:        [^\n-][^\n]*\n)*?        run: python3 -B tools/test-resources/ci_mac_network\.py " + name + r"\b", workflow)}
            for name in ("pin", "check")}
        self.assertEqual({name: len(values) for name, values in limits.items()}, {"pin": 1, "check": 1}, limits)
        spare, resolving = 30, 30  # 余量；连接的时限不管域名解析，解析卡住时系统自己放弃，约 30 秒是估计（没有实测）
        self.assertEqual(self.execute("pin")[0], 0)
        until_settling = next(index for index, argv in enumerate(self.mac.executed) if "-setdnsservers" in argv) + 1
        # 最慢的一次固定：到改完为止的每条命令都用满时限，时限将到时又开始一轮（两条命令、一次连接），之后再用两条命令改回
        slowest_pin = (until_settling + 2 + 2) * network.COMMAND_TIMEOUT + network.SETTLE_SECONDS + network.CONNECT_TIMEOUT + resolving
        self.assertLessEqual(slowest_pin + spare, min(limits["pin"]))
        self.mac.executed = []
        self.execute("check")
        slowest_check = (len(self.mac.executed) - 1) * network.COMMAND_TIMEOUT + network.LOG_TIMEOUT
        self.assertLessEqual(slowest_check + spare, min(limits["check"]))


if __name__ == "__main__":
    unittest.main()
