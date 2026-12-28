"""托管 Mac：真实 Safari 的探测开始之前，先把 Safari 启动一次，等这台机器缓过来（M6-P6 S7）。

刚开的虚拟机第一次启动 Safari 时，整台机器会停几秒。会话保护每 2 秒读一次进程表：历次探测里最慢的一次 0.5～5.5 秒，第 29 轮到了 15.9 秒，
超过它的 10 秒时限（desktop_session.PS_TIMEOUT），照规则停下了那一轮。之后的自检里最慢只有 1.2 秒，启动过一次之后没有再见过这样的停。
会话保护的时限与规则都不变，只是把第一次启动挪到受保护的运行之前。

做法：起一个只给一张静态页的本机小服务，用 open -a Safari 打开它（网页、网络、图形几个进程都要起来，只起 Safari 不够），再照会话保护的命令
与间隔读进程表。Safari 要过这张页之后，连续 QUIET_SECONDS 秒每次都在 QUICK_SECONDS 秒之内读完，才算缓过来；最多等 LIMIT_SECONDS 秒，
等不到就失败，不往下跑。不改 Safari 的设置，不关它（探测与自检接着用）。只在 GitHub 托管的 Mac 上运行，本机不会打开 Safari。

用法：ci_mac_safari.py warm
"""
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import sys
import threading
import time

import ci_mac_probe as probe
from desktop_session import CHECK_INTERVAL

OPEN = ("/usr/bin/open", "-a", "Safari")
# open 自己也可能赶上那一停
OPEN_TIMEOUT = 120
READ_INTERVAL = CHECK_INTERVAL
READ_TIMEOUT = 60
# 自检里最慢 1.2 秒；会话保护的时限是 10 秒
QUICK_SECONDS = 2.0
QUIET_SECONDS = 20.0
LIMIT_SECONDS = 300.0
# 慢的几次各记一条，太多只留开头
SLOW_KEPT = 20
PAGE = ("<!doctype html><meta charset=\"utf-8\"><title>真实 Safari 先启动一次</title>"
        "<p>NerveOffice 的托管 Mac 先把 Safari 启动一次。可以关掉这个标签页。</p>").encode("utf-8")


class Page:
    def __init__(self, url, asked):
        self.url = url
        self._asked = asked

    def loaded(self):
        return self._asked.is_set()


@contextmanager
def page_server():
    """只给一张静态页的本机小服务；loaded 是这张页被要过没有"""
    asked = threading.Event()

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            found = self.path == "/"
            body = PAGE if found else b""
            self.send_response(200 if found else 404)
            self.send_header("content-type", "text/html; charset=utf-8")
            self.send_header("content-length", str(len(body)))
            self.send_header("cache-control", "no-store")
            self.end_headers()
            self.wfile.write(body)
            if found:
                asked.set()

        def log_message(self, *_arguments):
            """不写访问日志"""

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    server.daemon_threads = True
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield Page(f"http://127.0.0.1:{server.server_address[1]}/", asked)
    finally:
        server.shutdown()
        server.server_close()
        thread.join(5)


def open_in_safari(url):
    return probe.run([*OPEN, url], OPEN_TIMEOUT)


def read_ps():
    return probe.run(probe.PS, READ_TIMEOUT, env=probe.PS_ENV)


def warm(*, open_page, page_loaded, read, clock=time.monotonic, sleep=time.sleep):
    """打开那张页，读进程表读到缓过来为止；时刻都从打开之前数起（秒）"""
    began = clock()
    since = lambda: round(clock() - began, 3)
    opened = open_page()
    value = {"quiet": False, "open": opened, "pageAfterSeconds": None, "reads": 0, "slowReads": 0, "slowestSeconds": 0.0, "slow": []}
    if opened.get("returncode") != 0:
        return dict(value, waitedSeconds=since())
    quiet_from = None
    while since() < LIMIT_SECONDS:
        started = since()
        sample = read()
        finished = since()
        seconds = round(finished - started, 3)
        value["reads"] += 1
        value["slowestSeconds"] = max(value["slowestSeconds"], seconds)
        if value["pageAfterSeconds"] is None and page_loaded():
            value["pageAfterSeconds"] = finished
            quiet_from = finished
        if sample.get("returncode") != 0 or seconds > QUICK_SECONDS:
            value["slowReads"] += 1
            if len(value["slow"]) < SLOW_KEPT:
                value["slow"].append({"startedAt": started, "finishedAt": finished, "seconds": seconds, "returncode": sample.get("returncode")})
            quiet_from = None if value["pageAfterSeconds"] is None else finished
        elif quiet_from is not None and finished - quiet_from >= QUIET_SECONDS:
            value["quiet"] = True
            break
        sleep(READ_INTERVAL)
    return dict(value, waitedSeconds=since())


def warm_up():
    with page_server() as page:
        return warm(open_page=lambda: open_in_safari(page.url), page_loaded=page.loaded, read=read_ps)


def main(argv):
    if argv[1:] != ["warm"]:
        print("用法：ci_mac_safari.py warm", file=sys.stderr)
        return 2
    if not probe.hosted_mac():
        print("只在 GitHub 托管的 Mac 上运行，本次不打开 Safari", file=sys.stderr)
        return 3
    value = warm_up()
    print(json.dumps(value, ensure_ascii=False, indent=1))
    if value["quiet"]:
        print(probe.notice("先启动一次 Safari", value))
        return 0
    print(probe.annotation("error", "托管 Mac 先启动一次 Safari", "这台机器没有缓过来，探测不往下跑：" + json.dumps(value, ensure_ascii=False)))
    return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
