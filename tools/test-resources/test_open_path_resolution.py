"""打开文件核对里的路径解析：一次列举里同一个目录只解析一次，结果与逐个 Path.resolve 相同（含链接、不存在、读不了与循环），
记下的目录不带到下一次列举。lsof 的输出是假的，目录与链接是真的。"""
import errno
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

import lifecycle
from lifecycle import open_paths


class OpenPathResolutionTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="nerve-open-paths-")
        self.addCleanup(self.temp.cleanup)
        self.base = Path(self.temp.name).resolve()
        self.owned = self.base / "owned"
        self.outside = self.base / "outside"
        self.owned.mkdir()
        self.outside.mkdir()

    def listed(self, names):
        output = "p123\n" + "".join(f"f{index + 3}\ntREG\nn{name}\n" for index, name in enumerate(names))
        answer = subprocess.CompletedProcess(["lsof"], 0, os.fsencode(output), b"")
        with patch.dict(os.environ, {}, clear=True), patch("lifecycle.subprocess.run", return_value=answer):
            return open_paths(self.owned)

    def test_each_directory_is_resolved_once_however_many_files_are_open(self):
        (self.outside / "present").mkdir()
        for index in range(200):
            (self.outside / "present" / str(index)).write_bytes(b"")
        real_resolve = Path.resolve

        def resolutions(count):
            seen = []

            def counted(path, *args, **kwargs):
                seen.append(path)
                return real_resolve(path, *args, **kwargs)
            names = [str(self.outside / directory / str(index)) for directory in ("present", "deleted/deeper") for index in range(count)]
            with patch.object(Path, "resolve", counted):
                self.assertEqual(self.listed(names), [])
            return len(seen)
        self.assertEqual(resolutions(200), resolutions(1))

    def test_answers_equal_resolving_every_name_on_its_own(self):
        tree = self.outside
        (tree / "dir" / "nested").mkdir(parents=True)
        (tree / "dir" / "file").write_bytes(b"")
        (tree / "dir" / "with space (deleted)").write_bytes(b"")
        (tree / "dir" / "中文").write_bytes(b"")
        (tree / "to-dir").symlink_to(tree / "dir", target_is_directory=True)
        (tree / "chain").symlink_to("to-dir", target_is_directory=True)
        (tree / "to-root").symlink_to("/", target_is_directory=True)
        (tree / "dangling").symlink_to(tree / "never" / "there")
        (tree / "loop").symlink_to("loop")
        (tree / "dir" / "up").symlink_to("../../owned", target_is_directory=True)
        (tree / "dir" / "to-file").symlink_to("file")
        closed = tree / "closed"
        closed.mkdir()
        (closed / "inner").symlink_to(tree / "dir")
        closed.chmod(0)
        self.addCleanup(closed.chmod, 0o700)
        # 当前目录里有个同名的 tmp：根目录下的名字不能按当前目录去找
        (tree / "tmp").write_bytes(b"")
        self.addCleanup(os.chdir, os.getcwd())
        os.chdir(tree)
        leaves = ("file", "nested", "nested/deep", "missing", "missing/deeper/leaf", "to-file", "to-file/below", "file/below", "up", "up/leaf",
                  "with space (deleted)", "中文", ".", "..", "../loop", "../loop/leaf", "../dir/file", "nested/../to-file", "nested//file", "nested/")
        names = [f"{tree}/{directory}/{leaf}" for directory in ("dir", "to-dir", "chain", "dangling", "loop", "closed", "closed/inner", "gone")
                 for leaf in leaves]
        names += [f"{tree}/to-root/tmp", f"{tree}/to-root/", "/", "//", "/tmp", "/tmp/", "/nerve-no-such-entry", "/nerve-no-such-entry/leaf",
                  f"/{tree}/dir/file", f"{self.temp.name}/outside/dir/file", f"{tree}/{'n' * 300}", f"{tree}/{'n' * 300}/leaf",
                  f"{tree}/dir/" + os.fsdecode(b"\xff\xfe")]
        if sys.platform == "darwin":
            # /.vol/<设备号> 自己查不到，下面按 inode 写的名字却能读：不能因为目录查不到就当作下面什么都没有
            for entry in (tree / "dir" / "file", tree / "dir" / "to-file", tree / "to-dir"):
                status = entry.lstat()
                names.append(f"/.vol/{status.st_dev}/{status.st_ino}")

        def outcome(resolve, name):
            try:
                return resolve(name)
            except (OSError, RuntimeError) as error:
                return type(error).__name__, getattr(error, "errno", None)
        alone = {name: outcome(lambda value: str(Path(value).resolve()), name) for name in names}
        for order in (names, names[::-1]):
            remembered = lifecycle.PathResolver().resolve
            for name in order * 2:
                self.assertEqual(outcome(remembered, name), alone[name], ascii(name))

    def test_links_into_the_owned_root_count_after_their_directory_is_known(self):
        (self.owned / "file").write_bytes(b"")
        (self.outside / "plain").write_bytes(b"")
        (self.outside / "to-file").symlink_to(self.owned / "file")
        (self.outside / "alias").symlink_to(self.owned, target_is_directory=True)
        (self.outside / "deleted-target").symlink_to(self.owned / "deleted" / "file")
        inside = [str(self.outside / name) for name in ("to-file", "alias", "alias/file", "alias/gone", "alias/gone/deeper", "deleted-target")]
        self.assertEqual(self.listed([str(self.outside / "plain"), *inside, str(self.outside / "missing")]), sorted(inside))

    def test_unresolvable_name_in_a_known_directory_still_fails_the_check(self):
        (self.outside / "plain").write_bytes(b"")
        (self.outside / "loop").symlink_to("loop")
        with self.assertRaisesRegex(RuntimeError, "alias-resolution-error"):
            self.listed([str(self.outside / "plain"), str(self.outside / "loop")])

    def test_entries_that_cannot_be_examined_are_resolved_in_full(self):
        # Path.resolve 自己报错的情形（如 Linux 的 /proc/<pid>/cwd：看得到、读不了）不能当成“不是链接”放过去
        closed = self.outside / "closed"
        (closed / "present").mkdir(parents=True)
        closed.chmod(0)
        self.addCleanup(closed.chmod, 0o700)
        real_resolve = Path.resolve
        for name in (self.outside / "missing", closed / "entry", closed / "present" / "entry"):
            def denied(path, *args, **kwargs):
                if path == name:
                    raise PermissionError(errno.EACCES, "denied", str(path))
                return real_resolve(path, *args, **kwargs)
            with self.subTest(name=name.relative_to(self.base)), patch.object(Path, "resolve", denied):
                with self.assertRaisesRegex(RuntimeError, "alias-resolution-error"):
                    self.listed([str(name)])

    def test_directories_are_not_remembered_across_listings(self):
        elsewhere = self.base / "elsewhere"
        elsewhere.mkdir()
        (elsewhere / "file").write_bytes(b"")
        alias = self.outside / "alias"
        alias.symlink_to(elsewhere, target_is_directory=True)
        name = str(alias / "file")
        self.assertEqual(self.listed([name]), [])
        alias.unlink()
        alias.symlink_to(self.owned, target_is_directory=True)
        self.assertEqual(self.listed([name]), [name])

    def listed_while(self, names, trigger, change):
        """列举 names；看过 trigger 这一条之后、看下一条之前执行 change。"""
        real_readlink = os.readlink
        pending = [change]

        def readlink(path, *args, **kwargs):
            try:
                return real_readlink(path, *args, **kwargs)
            finally:
                if os.fspath(path) == str(trigger) and pending:
                    pending.pop()()
        with patch("os.readlink", readlink):
            found = self.listed([str(name) for name in names])
        self.assertEqual(pending, [], "没有走到要改指的那一刻")
        return found

    def replace_with_link(self, path, target):
        replacement = self.outside / "replacement"
        replacement.symlink_to(target, target_is_directory=True)
        replacement.replace(path)

    def test_alias_pointed_at_the_owned_root_during_one_listing_counts(self):
        # 目录只解析一次：中途改指的，后面的名字不能还按旧的指向算（M6-P6，Codex 评审）。旧目录还在、已经删掉的都一样
        for kept in (True, False):
            with self.subTest(kept=kept):
                old, alias = self.outside / f"old-{kept}", self.outside / f"alias-{kept}"
                if kept:
                    old.mkdir()
                    for name in ("first", "second"):
                        (old / name).write_bytes(b"")
                alias.symlink_to(old, target_is_directory=True)
                names = [alias / "first", alias / "second"]
                found = self.listed_while(names, old / "first", lambda alias=alias: self.replace_with_link(alias, self.owned))
                self.assertEqual(found, [str(name) for name in names])

    def test_directory_replaced_by_a_link_into_the_owned_root_during_one_listing_counts(self):
        for missing in (True, False):
            with self.subTest(missing=missing):
                plain = self.outside / f"plain-{missing}"
                if not missing:
                    plain.mkdir()

                def replace(plain=plain, missing=missing):
                    if not missing:
                        plain.rename(self.outside / "moved-away")
                    self.replace_with_link(plain, self.owned)
                names = [plain / "deeper" / "first", plain / "first", plain / "second"]
                self.assertEqual(self.listed_while(names, plain / "first", replace), sorted(str(name) for name in names))

    def test_directory_that_became_unresolvable_during_one_listing_fails_the_check(self):
        alias, old = self.outside / "alias", self.outside / "old"
        old.mkdir()
        for name in ("first", "second"):
            (old / name).write_bytes(b"")
        alias.symlink_to(old, target_is_directory=True)
        with self.assertRaisesRegex(RuntimeError, "alias-resolution-error"):
            self.listed_while([alias / "first", alias / "second"], old / "first", lambda: self.replace_with_link(alias, "alias"))

    def test_directories_that_only_came_or_went_during_one_listing_change_nothing(self):
        # 别的程序随时在建目录、删目录、把自己的链接换到别处：不指向本轮目录就不影响，也不能让核对失败
        (self.outside / "plain").mkdir()
        (self.outside / "current").symlink_to(self.outside / "plain", target_is_directory=True)

        def bustle():
            (self.outside / "created").mkdir()
            (self.outside / "plain").rename(self.outside / "renamed")
            self.replace_with_link(self.outside / "current", self.outside / "created")
        names = [self.outside / directory / leaf for directory in ("plain", "current", "created") for leaf in ("first", "second")]
        self.assertEqual(self.listed_while(names, self.outside / "plain" / "first", bustle), [])


if __name__ == "__main__":
    unittest.main()
