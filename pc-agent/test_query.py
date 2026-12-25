"""python -m unittest discover pc-agent  — questions about the PC (contract v23): checks, answers, and the limits of every string."""

import json
import ntpath
import os
import sys
import threading
import time
import unittest
from datetime import datetime, timedelta, timezone
from unittest import mock

import pointer
import query
from query import Denied, clean, disk_health, handle, request_of

NOW = datetime(2026, 12, 23, 9, 30, tzinfo=timezone.utc)


def req(age_s=0, **over):
    ts = (datetime.now(timezone.utc) - timedelta(seconds=age_s)).isoformat().replace("+00:00", "Z")
    return json.dumps({"v": 1, "ts": ts, "id": "PCQ-1.1", "what": "system", **over})


def units(s):
    return len(s.encode("utf-16-le")) // 2


def check_shape(t, what, data):
    """The v23 limits, as zod on the Pi checks them."""
    def text(s, n):
        t.assertIsInstance(s, str)
        t.assertLessEqual(units(s), n)
        t.assertFalse(any(ord(c) < 32 or ord(c) == 127 for c in s), repr(s))

    if what == "disks":
        t.assertLessEqual(len(data), 26)
        for d in data:
            t.assertRegex(d["drive"], r"^[A-Z]:$")
            text(d["label"], 40)
            t.assertIn(d["kind"], ("fixed", "removable", "network"))
            t.assertGreaterEqual(d["total_gb"], d["free_gb"])
            t.assertIn(d.get("health", "unknown"), ("ok", "warning", "bad", "unknown"))
    elif what == "apps":
        t.assertLessEqual(len(data), 30)
        for a in data:
            text(a["name"], 60)
            t.assertGreater(len(a["name"]), 0)
            t.assertIsInstance(a["mem_mb"], int)
        t.assertEqual([a["mem_mb"] for a in data], sorted((a["mem_mb"] for a in data), reverse=True))
    elif what == "space":
        t.assertEqual(set(data), {"drive", "items", "partial"})
        t.assertRegex(data["drive"], r"^[A-Z]:$")
        t.assertIsInstance(data["partial"], bool)
        t.assertLessEqual(len(data["items"]), 15)
        for i in data["items"]:
            t.assertEqual(set(i), {"path", "gb"})
            text(i["path"], 120)
            t.assertTrue(isinstance(i["gb"], (int, float)) and i["gb"] >= 0)
        t.assertEqual([i["gb"] for i in data["items"]], sorted((i["gb"] for i in data["items"]), reverse=True))
    elif what == "system":
        t.assertTrue(0 <= data["cpu_pct"] <= 100 and 0 <= data["mem_pct"] <= 100 and data["uptime_h"] >= 0)
        t.assertEqual("battery_pct" in data, "plugged" in data)
    else:
        text(data["app"], 60)
        text(data["title"], 200)
        if what == "screen":
            text(data["text"], 3000)


class CleanTest(unittest.TestCase):
    def test_control_characters_out_and_cut_in_utf16_units(self):
        self.assertEqual(clean("a\x00b\nc\td\u202ee\x1b[31m", 50), "a b c de [31m")  # \u202e: a right-to-left override
        self.assertEqual(clean("  Tiếng   Việt  ", 50), "Tiếng Việt")
        self.assertEqual(clean("ab😀cd", 3), "ab")  # the emoji is 2 units: it would make 4
        self.assertEqual(clean("ab😀cd", 4), "ab😀")
        self.assertEqual(clean("x" * 5000, 3000), "x" * 3000)

    def test_emoji_rtl_and_broken_surrogates(self):
        self.assertEqual(clean("\u202eexe.txt\u202c \u200fשלום\u200e", 50), "exe.txt שלום")  # bidi overrides and marks out
        self.assertEqual(clean("a\ud800b\udfffc", 50), "abc")  # lone surrogates (a broken title) go
        self.assertEqual(clean("bad\ud83d", 50), "bad")  # half an emoji (a lone surrogate) never reaches JSON
        for n in range(1, 12):  # a pair is never split, whatever the limit
            out = clean("😀" * 10, n)
            self.assertEqual(units(out), n - n % 2)
            out.encode("utf-8")  # strict: raises on a lone surrogate
        self.assertEqual(clean("👨‍👩‍👧 family", 60), "👨👩👧 family")  # the joiners (format characters) go, the faces stay

    def test_the_json_is_always_valid_and_within_limits(self):
        import main

        out = []
        bus = main.Bus.__new__(main.Bus)
        bus.c = mock.Mock(publish=lambda topic, body, **k: out.append(body))
        nasty = "\x00\x1b[2J\u202e😀\ud800\"'\\<script>\n" * 40
        data = {"window": {"app": clean(nasty, 60), "title": clean(nasty, 200)}}
        bus.query_result("Q-1", None, data)
        body = out[0]
        self.assertTrue(body.isascii())  # escaped: no raw control or invalid byte on the wire
        r = json.loads(body)
        self.assertEqual(r["window"], data["window"])
        check_shape(self, "window", r["window"])


class RequestTest(unittest.TestCase):
    def test_a_fresh_request_of_each_kind(self):
        for what in query.WHATS:
            self.assertEqual(request_of(req(what=what), False), (what, ""))
        self.assertEqual(request_of(json.dumps({"v": 1, "ts": (NOW - timedelta(seconds=29)).isoformat(), "id": "a", "what": "apps"}), False, NOW), ("apps", ""))

    def test_replays_junk_and_extra_keys_are_dropped(self):
        cases = {
            "retained": [(req(), True)],
            "stale": [(req(age_s=31), False), (json.dumps({"v": 1, "ts": "2026-12-23T09:30:00", "id": "a", "what": "apps"}), False)],
            "invalid": [
                (req(what="files"), False),
                (req(what=["apps"]), False),
                (req(what={"x": 1}), False),
                (req(id="a b"), False),
                (req(id="x" * 65), False),
                (req(id=7), False),
                (req(v=2), False),
                (req(v=True), False),
                (req(extra=1), False),
                (json.dumps({"v": 1, "ts": NOW.isoformat(), "what": "apps"}), False),
                (req(ts="yesterday"), False),
                (req(ts=None), False),
                (req(ts=1e300), False),
                (req(ts=int(datetime.now(timezone.utc).timestamp() * 1000)), False),  # epoch ms: not the contract's ts
                ("[1]", False),
                ("not json", False),
                (b"\xff", False),
            ],
        }
        for why, payloads in cases.items():
            for payload, retained in payloads:
                self.assertEqual(request_of(payload, retained), (None, why), payload)


class HandleTest(unittest.TestCase):
    def setUp(self):
        self.logs, self.replies, self.ran = [], [], []

    def probe(self, what, result=None, error=None):
        def run(env):
            self.ran.append(what)
            if error:
                raise error
            return result
        return run

    def go(self, payload, retained=False, platform="win32", limits=None, **probes):
        return handle(payload, retained, self.logs.append, lambda *r: self.replies.append(r), platform=platform, env={}, probes=probes, limits=limits)

    def test_an_answer_carries_one_field_named_as_what(self):
        self.assertEqual(self.go(req(what="window"), window=self.probe("window", {"app": "Zalo", "title": "Chat"})), "window")
        self.assertEqual(self.replies, [("PCQ-1.1", None, {"window": {"app": "Zalo", "title": "Chat"}})])

    def test_denied_failed_stale_and_invalid_are_answered(self):
        self.go(req(what="screen"), screen=self.probe("screen", error=Denied("locked")))
        self.go(req(what="disks"), disks=self.probe("disks", error=OSError("boom")))
        self.go(req(age_s=31))
        self.go(req(what="files"))
        self.assertEqual([r[1] for r in self.replies], ["denied", "failed", "stale", "invalid"])
        self.assertEqual(self.ran, ["screen", "disks"])

    def test_no_answer_and_no_work_for_a_replay_a_bad_id_or_off_windows(self):
        screen = self.probe("screen", {"app": "", "title": "", "text": ""})
        self.assertIsNone(self.go(req(what="screen"), retained=True, screen=screen))
        self.assertIsNone(self.go(req(what="screen", id="a b"), screen=screen))  # nobody waits: the screen is not read
        self.assertIsNone(self.go(req(what="screen"), platform="linux", screen=screen))  # the Pi 3's agent
        self.assertEqual((self.replies, self.ran), ([], []))

    def test_a_slow_probe_is_failed_in_time_and_its_late_answer_dropped(self):
        gate = threading.Event()

        def stuck(env):
            gate.wait(5)
            return [{"drive": "Z:"}]

        start = time.monotonic()
        self.go(req(what="disks"), disks=stuck, limits={"disks": 0.2})
        self.assertLess(time.monotonic() - start, 1)
        gate.set()
        time.sleep(0.05)
        self.assertEqual(self.replies, [("PCQ-1.1", "failed", None)])  # once, and never the late data

    def test_stuck_probes_do_not_pile_up(self):
        gate = threading.Event()
        self.addCleanup(gate.set)
        stuck = lambda env: gate.wait(5)  # noqa: E731
        for i in range(6):
            self.go(req(what="disks", id=f"Q{i}"), disks=stuck, limits={"disks": 0.05})
        self.assertEqual([r[1] for r in self.replies], ["failed"] * 6)
        self.assertIn("too many", self.logs[-1])  # the 5th and 6th never started a thread
        gate.set()
        time.sleep(0.1)
        self.go(req(what="window"), window=lambda env: {"app": "", "title": ""})  # places are free again
        self.assertIsNone(self.replies[-1][1])

    def test_the_log_never_holds_what_the_screen_said(self):
        self.go(req(what="screen"), screen=self.probe("screen", {"app": "Mail", "title": "Lương tháng 12", "text": "mật khẩu ngân hàng"}))
        self.assertFalse(any("Lương" in m or "mật khẩu" in m for m in self.logs), self.logs)


class ScreenTest(unittest.TestCase):
    """The screen probe's gates, with Windows faked: nothing is captured here."""

    def run_screen(self, env=None, is_locked=False, app="Notepad", title="note.txt", text="hello", is_hung=False, minimized=False):
        grabbed = []
        with mock.patch.object(query, "locked", lambda: is_locked), mock.patch.object(query, "front", lambda: (1, app, rf"C:\Apps\{app}.exe", title)), \
                mock.patch.object(query, "hung", lambda h: is_hung), mock.patch.object(query, "ocr", lambda w, h, p: text), \
                mock.patch.object(query, "grab", lambda h: grabbed.append(h) or (None if minimized else (32, 32, b"\0" * 4096))):
            try:
                return query.screen(env or {}), grabbed
            except Denied as e:
                return f"denied: {e}", grabbed

    def test_off_locked_and_password_managers_are_never_read(self):
        for kw in [dict(env={"PC_SCREEN": "off"}), dict(env={"PC_SCREEN": " OFF "}), dict(is_locked=True), dict(app="Bitwarden"), dict(app="KeePassXC"),
                   dict(app="Chrome", title="1Password – Vault"), dict(app="Notepad", env={"PC_SCREEN_DENY": "notepad"})]:
            out, grabbed = self.run_screen(**kw)
            self.assertTrue(str(out).startswith("denied"), kw)
            self.assertEqual(grabbed, [], kw)  # denied before any picture is taken

    def test_the_text_is_cleaned_and_cut(self):
        out, grabbed = self.run_screen(title="t\x07" * 300, text="dòng 1\ndòng 2\x00" + "x" * 5000)
        self.assertEqual(grabbed, [1])
        check_shape(self, "screen", out)
        self.assertTrue(out["text"].startswith("dòng 1 dòng 2 xxx"))
        self.assertEqual(units(out["text"]), 3000)

    def test_a_hung_window_fails_and_a_minimized_one_has_no_text(self):
        with self.assertRaises(OSError):
            self.run_screen(is_hung=True)
        out, grabbed = self.run_screen(minimized=True, text="never read")
        self.assertEqual((out["text"], grabbed), ("", [1]))

    def test_a_huge_window_is_scaled_down_for_the_ocr(self):
        self.assertEqual(query.fit(1920, 1080), (1920, 1080))  # never up
        self.assertEqual(query.fit(11520, 2160), (4096, 768))  # three 4K monitors
        self.assertEqual(query.fit(16384, 16384), (4096, 4096))
        self.assertEqual(query.fit(20000, 16), (4096, 3))

    def test_window_is_private_in_the_same_cases_and_both_are_empty_with_nothing_in_front(self):
        def window(env=None, is_locked=False, app="Bitwarden", title="Vault"):
            with mock.patch.object(query, "locked", lambda: is_locked), mock.patch.object(query, "front", lambda: (1, app, rf"C:\Apps\{app}.exe", title)):
                try:
                    return query.window(env or {})
                except Denied as e:
                    return f"denied: {e}"

        self.assertEqual(window(app="Notepad", title="a.txt"), {"app": "Notepad", "title": "a.txt"})
        for kw in [dict(), dict(app="Chrome", title="1Password – Vault"), dict(app="Notepad", env={"PC_SCREEN": "off"}), dict(app="Notepad", is_locked=True)]:
            self.assertTrue(str(window(**kw)).startswith("denied"), kw)
        with mock.patch.object(query, "locked", lambda: False), mock.patch.object(query, "front", lambda: (0, "", "", "")):
            self.assertEqual(query.window({}), {"app": "", "title": ""})
            self.assertEqual(query.screen({}), {"app": "", "title": "", "text": ""})  # not denied: there is just nothing

    def test_a_private_window_of_a_browser_gives_no_title_either(self):
        for exe, mode, denied in (("chrome.exe", pointer.Private, True), ("chrome.exe", None, False), ("notepad.exe", pointer.Private, False)):
            with mock.patch.object(query, "locked", lambda: False), mock.patch.object(query, "front", lambda: (1, "App", rf"C:\Apps\{exe}", "Bài học")), \
                    mock.patch.object(pointer, "ordinary", mock.Mock(side_effect=mode)):  # noqa: B023
                if denied:
                    self.assertRaises(Denied, query.window, {})
                else:
                    self.assertEqual(query.window({})["title"], "Bài học")

    def test_an_empty_deny_list_reads_every_app(self):
        out, _ = self.run_screen(env={"PC_SCREEN_DENY": "", "PC_SCREEN": "on"}, app="Bitwarden")
        self.assertIsInstance(out, dict)


class AppsTest(unittest.TestCase):
    def test_a_process_windows_refuses_never_spoils_the_list(self):
        exes = {10: r"C:\Apps\chrome.exe", 11: r"C:\Apps\chrome.exe", 12: "", 13: r"C:\Admin\regedit.exe", 14: r"C:\Apps\code.exe", 15: r"C:\Apps\boom.exe"}

        def exe_of(pid):
            if pid == 15:
                raise PermissionError("access denied")
            return exes.get(pid, "")

        mem = {10: 300 * 2**20, 11: 200 * 2**20, 13: None, 14: 100 * 2**20}  # 13: elevated, its memory refused
        with mock.patch.object(query, "windows", lambda: [1, 2, 3, 4, 5]), mock.patch.object(query, "app_pid", lambda h: {1: 10, 2: 12, 3: 13, 4: 14, 5: 15}[h]), \
                mock.patch.object(query, "exe_of", exe_of), mock.patch.object(query, "all_pids", lambda: [10, 11, 12, 13, 14, 15, 99]), \
                mock.patch.object(query, "private_bytes", mem.get), mock.patch.object(query, "app_name", lambda p: {"chrome.exe": "Google Chrome", "code.exe": "Visual Studio Code\n"}.get(ntpath.basename(p), "")):
            out = query.apps({})
        self.assertEqual(out, [{"name": "Google Chrome", "mem_mb": 500}, {"name": "Visual Studio Code", "mem_mb": 100}, {"name": "regedit.exe", "mem_mb": 0}])
        check_shape(self, "apps", out)


class DiskHealthTest(unittest.TestCase):
    def test_powershell_lines_to_health(self):
        out = "C=Healthy\r\nD=Warning\nE=Unhealthy\nF=\nG=Unknown\nnoise\n"
        run = lambda *a, **k: mock.Mock(stdout=out)  # noqa: E731
        self.assertEqual(disk_health(run), {"C": "ok", "D": "warning", "E": "bad", "G": "unknown"})

    def test_no_powershell_means_unknown(self):
        def gone(*a, **k):
            raise FileNotFoundError("powershell")
        self.assertEqual(disk_health(gone), {})

    def test_the_powershell_has_a_deadline_and_no_console_window(self):
        seen = {}
        disk_health(lambda cmd, **kw: seen.update(cmd=cmd, **kw) or mock.Mock(stdout=""))
        self.assertLessEqual(seen["timeout"], 15)
        self.assertEqual(seen["creationflags"], getattr(__import__("subprocess"), "CREATE_NO_WINDOW", 0))
        self.assertIn("-NonInteractive", seen["cmd"])
        if sys.platform == "win32":
            self.assertTrue(seen["creationflags"] & 0x08000000)

    def test_a_drive_that_hangs_is_left_out_then_skipped_for_a_while(self):
        gate = threading.Event()
        self.addCleanup(gate.set)
        asked = []

        def drive(root):
            asked.append(root)
            if root == "Z:\\":
                gate.wait(5)  # a network drive whose server is gone
            return {"C:\\": ("fixed", "Win\x00dows", 2**31, 2**30), "E:\\": None}.get(root, ("network", "NAS", 2**40, 2**39))

        with mock.patch.object(query, "roots", lambda: ["C:\\", "E:\\", "Z:\\"]), mock.patch.object(query, "drive", drive), \
                mock.patch.object(query, "health_now", lambda: {"C": "ok"}), mock.patch.object(query, "DRIVE_S", 0.2), mock.patch.dict(query.SLOW, {}, clear=True):
            start = time.monotonic()
            out = query.disks({})
            self.assertLess(time.monotonic() - start, 1)
            self.assertEqual(out, [{"drive": "C:", "label": "Win dows", "kind": "fixed", "total_gb": 2.0, "free_gb": 1.0, "health": "ok"}])  # E: not ready
            check_shape(self, "disks", out)
            query.disks({})
            self.assertEqual(asked.count("Z:\\"), 1)  # not asked again while it is slow
            self.assertEqual(asked.count("C:\\"), 2)

    def test_health_is_refreshed_in_the_background_and_a_failure_is_not_kept(self):
        calls, gate = [], __import__("threading").Event()

        def slow():
            calls.append(1)
            gate.wait(5)
            return {"C": "ok"} if len(calls) > 1 else {}

        with mock.patch.dict(query.HEALTH_CACHE, {"at": None, "data": {}, "job": None}):
            self.assertEqual(query.health_now(wait=0.05, probe=slow), {})  # the first answer does not wait for PowerShell
            gate.set()
            query.HEALTH_CACHE["job"].join(5)
            self.assertEqual(query.health_now(wait=5, probe=slow), {"C": "ok"})  # the failure was not kept: tried again
            self.assertEqual(query.health_now(wait=5, probe=slow), {"C": "ok"})  # then kept for the hour
            self.assertEqual(len(calls), 2)


@unittest.skipUnless(sys.platform == "win32", "Windows only")
class SpaceTest(unittest.TestCase):
    def tree(self):
        """root/ with big (3 MiB), user/ (AppData/Local/Temp 1 MiB, Downloads 2 MiB), a file at the root, and links."""
        import shutil
        import tempfile
        root = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, root, True)

        def put(rel, mib):
            path = os.path.join(root, rel)
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "wb") as f:
                f.truncate(mib * 2**20)

        put("big/a/b/c.bin", 3)
        put("user/AppData/Local/Temp/t.bin", 1)
        put("user/Downloads/d.bin", 2)
        put("user/note.txt", 0)
        put("pagefile.sys", 1)
        os.makedirs(os.path.join(root, "empty"))
        try:  # a link back into big: never walked, or big would count twice
            os.symlink(os.path.join(root, "big"), os.path.join(root, "user", "link"), target_is_directory=True)
        except OSError:
            pass
        env = {"USERPROFILE": os.path.join(root, "user"), "LOCALAPPDATA": os.path.join(root, "user", "AppData", "Local"),
               "TEMP": os.path.join(root, "user", "AppData", "Local", "Temp"), "SystemRoot": os.path.join(os.sep, "nowhere")}
        return root, env

    def test_each_folder_once_with_its_nested_ones_and_never_through_a_link(self):
        root, env = self.tree()
        dirs, files = query.space_targets(root, env, file_min=2**20)
        w = query.Walk("C:", dirs, files)
        w.run(10)
        out = w.snapshot()
        check_shape(self, "space", out)
        self.assertFalse(out["partial"])
        self.assertEqual([i["path"] for i in out["items"]][:2], [os.path.join(root, "big"), os.path.join(root, "user")])
        mib = {os.path.relpath(p, root): b // 2**20 for p, b in w.sizes().items()}
        self.assertEqual(mib, {"big": 3, "user": 3, os.path.join("user", "Downloads"): 2, os.path.join("user", "AppData"): 1,
                               os.path.join("user", "AppData", "Local"): 1, os.path.join("user", "AppData", "Local", "Temp"): 1, "pagefile.sys": 1, "empty": 0})
        self.assertNotIn(os.path.join("user", "link"), [os.path.relpath(d, root) for d in dirs])

    def test_the_fullest_drive_is_never_a_subst_letter(self):
        a = {"GetDriveTypeW": lambda r: 3}
        sizes = {"C:\\": ("fixed", "", 100, 10), "X:\\": ("fixed", "", 100, 10), "D:\\": ("fixed", "", 100, 50)}
        real = {"C:\\": "C:\\", "D:\\": "D:\\", "X:\\": "C:\\Projects"}  # subst X: C:\Projects: same usage as C:, a later letter
        with mock.patch.object(query, "api", lambda: a), mock.patch.object(query, "roots", lambda: list(sizes)), \
                mock.patch.object(query, "drive", sizes.get), mock.patch.object(query.os.path, "realpath", real.get):
            self.assertEqual(query.fullest(), "C:\\")

    def test_a_folder_named_twice_is_walked_once(self):
        root, env = self.tree()
        big = os.path.join(root, "big")
        w = query.Walk("C:", [big, big.upper() if sys.platform == "win32" else big, big + os.sep])
        self.assertEqual(w.dirs, [big])
        if sys.platform != "win32":
            return
        import ctypes
        long_dir = os.path.join(root, "a long folder name")
        os.makedirs(os.path.join(long_dir, "Temp"))
        with open(os.path.join(long_dir, "Temp", "t.bin"), "wb") as f:
            f.truncate(2**20)
        buf = ctypes.create_unicode_buffer(1024)
        ctypes.windll.kernel32.GetShortPathNameW(long_dir, buf, 1024)
        if buf.value.casefold() == long_dir.casefold():
            self.skipTest("no 8.3 names on this volume")
        dirs, _ = query.space_targets(root, {"TEMP": os.path.join(buf.value, "Temp")})  # TEMP as Windows sometimes writes it
        self.assertIn(os.path.join(long_dir, "Temp"), dirs)
        walk = query.Walk("C:", dirs)
        walk.run(10)
        sizes = walk.sizes()
        self.assertEqual((sizes[long_dir], sizes[os.path.join(long_dir, "Temp")]), (2**20, 2**20))  # once, not twice

    def test_out_of_time_it_says_partial_and_keeps_what_it_has(self):
        root, env = self.tree()
        w = query.Walk("C:", *query.space_targets(root, env, file_min=2**20))
        w.run(0)
        out = w.snapshot()
        self.assertTrue(out["partial"])
        check_shape(self, "space", out)
        w.todo = {d: [os.path.join(root, "gone")] for d in w.dirs}  # a folder deleted meanwhile, or not ours to read
        w.run(1)
        self.assertFalse(w.snapshot()["partial"])

    def test_one_walk_serves_several_questions_and_a_fresh_one_comes_later(self):
        root, env = self.tree()
        self.addCleanup(query.SPACE.update, walk=None)
        query.SPACE["walk"] = None
        first = query.space(env, wait=5, keep=300, pick=lambda: root)
        self.assertFalse(first["partial"])
        walk = query.SPACE["walk"]
        query.space(env, pick=lambda: root)
        self.assertIs(query.SPACE["walk"], walk)  # kept a while
        walk.ended -= 301
        query.space(env, pick=lambda: root)
        self.assertIsNot(query.SPACE["walk"], walk)

        query.SPACE["walk"] = None
        gate = threading.Event()
        slow = query.Walk("C:", [root])
        slow.step = lambda d: gate.wait(5) and slow.todo[d].clear()
        with mock.patch.object(query, "Walk", lambda *a: slow):
            t = time.monotonic()
            out = query.space(env, wait=0.2, pick=lambda: root)
            self.assertLess(time.monotonic() - t, 1)  # the answer does not wait for the walk past its time
            self.assertTrue(out["partial"])
        gate.set()
        slow.done.wait(5)


class OnThisMachineTest(unittest.TestCase):
    """The real probes, read-only: the shapes the Pi's schema expects."""

    def setUp(self):
        if sys.platform != "win32":
            self.skipTest("Windows only")

    def test_space(self):
        t = time.monotonic()
        data = query.space(dict(os.environ))
        self.assertLess(time.monotonic() - t, query.LIMIT_S["space"])
        check_shape(self, "space", data)
        self.assertTrue(data["items"])

    def test_disks_apps_window_system(self):
        for what in ("disks", "apps", "window", "system"):
            try:
                check_shape(self, what, query.PROBES[what]({}))
            except Denied:
                self.assertEqual(what, "window")  # the PC is locked: only window and screen may say so
        self.assertTrue(any(d["drive"] == "C:" for d in query.disks({})))

    def test_screen(self):
        try:
            import winrt.windows.media.ocr  # noqa: F401
        except ImportError:
            self.skipTest("winrt not installed (pip install -r pc-agent/requirements.txt)")
        import builtins
        import io

        def no_disk(*a, **k):
            raise AssertionError("the screen probe touched a file")

        try:  # the picture stays in memory: no file is opened while reading the screen
            with mock.patch.object(builtins, "open", no_disk), mock.patch.object(io, "open", no_disk), mock.patch.object(os, "open", no_disk):
                check_shape(self, "screen", query.screen({}))
        except Denied:
            pass  # locked, or a password manager in front: also right


if __name__ == "__main__":
    unittest.main()
