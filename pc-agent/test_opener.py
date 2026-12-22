"""python -m unittest discover pc-agent  — open and play orders (brief 0031): nothing is really opened or pressed here."""

import json
import os
import re
import struct
import sys
import tempfile
import unicodedata
import unittest
from datetime import datetime, timedelta, timezone

from opener import APPS, KEYS, handle, installed, lnk_target, order_of, shortcut, start_menus

HERE = os.path.dirname(os.path.abspath(__file__))
NOW = datetime(2026, 12, 7, 9, 30, tzinfo=timezone.utc)


def lnk(target, unicode=True, idlist=True):
    """A minimal .lnk (MS-SHLLINK) whose LinkInfo points to `target`: what the parser reads, nothing more."""
    flags = 0x2 | (0x1 if idlist else 0) | 0x80  # HasLinkInfo, HasLinkTargetIDList, IsUnicode
    out = struct.pack("<I", 0x4C) + b"\0" * 16 + struct.pack("<I", flags) + b"\0" * (0x4C - 24)
    if idlist:
        out += struct.pack("<H", 4) + b"\xAB\xCD\0\0"
    vol = struct.pack("<IIII", 0x11, 3, 1234, 0x10) + b"\0"
    hsize = 0x24 if unicode else 0x1C
    ansi = (b"" if unicode else target.encode("ascii")) + b"\0"
    base = hsize + len(vol)
    tail = ansi + b"\0" + ((target.encode("utf-16-le") + b"\0\0" + b"\0\0") if unicode else b"")
    offsets = [hsize, base, 0, base + len(ansi)] + ([base + len(ansi) + 1, base + len(ansi) + 1 + len(target) * 2 + 2] if unicode else [])
    head = struct.pack("<" + "I" * (3 + len(offsets)), 0, hsize, 0x1, *offsets)
    info = head + vol + tail
    return out + struct.pack("<I", len(info)) + info[4:]


def order(age_s=0, **what):
    ts = (datetime.now(timezone.utc) - timedelta(seconds=age_s)).isoformat().replace("+00:00", "Z")
    return json.dumps({"v": 1, "ts": ts, **what})


class OpenerTest(unittest.TestCase):
    def setUp(self):
        self.started, self.pressed, self.logs, self.replies = [], [], [], []

    def go(self, payload, retained=False, platform="win32", env=None, found=lambda _: True, start=None, menus=()):
        return handle(payload, retained, self.logs.append, start=start or self.started.append, key=self.pressed.append, platform=platform, env=env or {}, reply=lambda *r: self.replies.append(r), found=found, menus=menus)

    def test_an_app_a_page_and_a_key_run(self):
        self.assertEqual(self.go(order(app="spotify")), ("app", "spotify"))
        self.assertEqual(self.go(order(url="https://www.youtube.com/")), ("url", "https://www.youtube.com/"))
        self.assertEqual(self.go(order(key="next")), ("key", "next"))
        self.assertEqual(self.started, ["spotify:", "https://www.youtube.com/"])
        self.assertEqual(self.pressed, ["next"])

    def test_the_env_may_point_an_app_of_the_list_elsewhere(self):
        self.go(order(app="zalo"), env={"PC_APP_ZALO": r"C:\Apps\Zalo.exe"})
        self.assertEqual(self.started, [r"C:\Apps\Zalo.exe"])

    def test_replays_paths_and_bad_pages_never_run(self):
        bad = [
            (order(app="spotify"), True),
            (order(app="spotify", age_s=31), False),
            (order(app=r"C:\Windows\System32\cmd.exe"), False),
            (order(app="cmd"), False),
            (order(url="http://example.org/"), False),
            (order(url="file:///C:/x.bat"), False),
            (order(url="https://youtube.com@evil.example/"), False),
            (order(url="https://example.org/ & calc"), False),
            (order(url="https://localhost/"), False),
            (order(key="format"), False),
            (order(app="chrome", url="https://a.example/"), False),
            (json.dumps({"v": 2, "ts": NOW.isoformat(), "app": "chrome"}), False),
            ("not json", False),
            (order(app=["chrome"]), False),  # unhashable: must be "invalid", not a TypeError
            (order(key={}), False),
            (order(url=["https://a.example/"]), False),
        ]
        for payload, retained in bad:
            self.assertIsNone(self.go(payload, retained), payload)
        self.assertEqual((self.started, self.pressed), ([], []))
        self.assertEqual(len(self.logs), len(bad))

    def test_off_windows_nothing_runs(self):
        self.assertIsNone(self.go(order(app="chrome"), platform="linux"))
        self.assertEqual(self.started, [])

    def test_an_app_not_installed_is_logged(self):
        def missing(_):
            raise FileNotFoundError("not found")

        self.assertIsNone(self.go(order(app="steam"), start=missing))
        self.assertIn("could not open", self.logs[-1])

    def test_an_order_with_an_id_is_answered(self):
        def broken(_):
            raise OSError("access denied")

        self.go(order(id="UI-1.1", app="spotify"))
        self.go(order(id="UI-2.1", app="zalo"), found=lambda target: target != "zalo:")
        self.go(order(id="UI-3.1", app="steam"), start=broken)
        self.go(order(id="UI-4.1", key="next"))
        self.go(order(id="UI-5.1", app="spotify", age_s=31))
        self.go(order(id="UI-6.1", app="cmd"))
        self.assertEqual(self.replies, [("UI-1.1", None), ("UI-2.1", "not_installed"), ("UI-3.1", "failed"), ("UI-4.1", None), ("UI-5.1", "stale"), ("UI-6.1", "invalid")])
        self.assertEqual(self.started, ["spotify:"])  # a missing app is never handed to Windows

    def test_no_answer_without_an_id_for_a_replay_or_off_windows(self):
        self.go(order(app="spotify"))
        self.go(order(id="a b", app="spotify"))
        self.go(order(id="UI-1.1", app="spotify"), retained=True)
        self.go(order(id="UI-1.1", app="spotify"), platform="linux")  # the Pi 3's agent: the PC answers, not it
        self.assertEqual(self.replies, [])

    def test_the_install_check_on_this_machine(self):
        if sys.platform != "win32":
            self.skipTest("Windows only")
        self.assertTrue(installed("notepad.exe"))
        self.assertTrue(installed("ms-settings:"))
        self.assertFalse(installed("vega-no-such-scheme:"))
        self.assertFalse(installed("vega-no-such-program.exe"))
        self.assertFalse(installed("C:/vega/no/such.exe"))

    def menus(self):
        """Two fake Start Menu folders (user, ProgramData) with empty .lnk files: nothing is ever started from them."""
        tmp = tempfile.mkdtemp()
        self.addCleanup(__import__("shutil").rmtree, tmp)
        files = ["user/Zalo.lnk", "user/Visual Studio Code/Visual Studio Code.lnk", "common/Visual Studio 2022.lnk", "common/Word.lnk",
                 "common/Wordpad Classic.lnk", "common/Tiếng Việt Đẹp.lnk", "common/Uninstall Steam.lnk", "common/Gỡ bỏ Zalo.lnk", "common/Steam Remove Tool.lnk", "common/Steam/Steam.url", "common/cmd.exe",
                 "common/Administrative Tools/services.lnk", "common/Windows Tools/Disk Cleanup.lnk", "user/System Tools/Registry.lnk", "common/Windows Tools.lnk",
                 "common/PowerPoint.lnk", "common/PowerShell.lnk", "common/Spotify/Spotify.lnk"]
        for f in files:
            os.makedirs(os.path.dirname(os.path.join(tmp, f)), exist_ok=True)
            open(os.path.join(tmp, f), "w").close()
        return [os.path.join(tmp, "user"), os.path.join(tmp, "common")]

    def test_start_finds_a_shortcut_by_its_whole_name_or_one_sure_prefix(self):
        m = self.menus()
        name = lambda n: os.path.basename(shortcut(n, m) or "")  # noqa: E731
        self.assertEqual(name("zalo"), "Zalo.lnk")
        self.assertEqual(name("ZALÔ"), "Zalo.lnk")  # case and accents
        self.assertEqual(name("word"), "Word.lnk")  # the whole name beats the prefix of "Wordpad Classic"
        self.assertEqual(name("wordp"), "Wordpad Classic.lnk")  # 3+ letters and only one name starts so
        self.assertEqual(name("spot"), "Spotify.lnk")
        self.assertEqual(name("tieng viet dep"), "Tiếng Việt Đẹp.lnk")
        self.assertEqual(name("powerpoint"), "PowerPoint.lnk")
        for none in ("visual studio", "power", "vi"):  # two names start so, or too short to be sure: never a guess
            self.assertEqual(name(none), "", none)
        for none in ("z", "s", "d", "p", "wo", "zal"[:2]):  # 1-2 letters open nothing but a whole name
            self.assertEqual(name(none), "", none)
        for none in ("services", "serv", "disk cleanup", "registry", "windows tools"):  # system-tool folders are never searched
            self.assertEqual(name(none), "", none)
        for none in ("steam", "uninstall", "go bo", "gỡ bỏ zalo", "cmd", "cmd.exe", "chrome", " ", "."):  # only .lnk, never an uninstaller
            self.assertEqual(name(none), "", none)

    def test_start_opens_only_a_found_shortcut(self):
        m = self.menus()
        self.assertEqual(self.go(order(id="S-1", start="Zalo"), menus=m), ("start", "Zalo"))
        self.go(order(id="S-2", start="calc & whoami"), menus=m)  # passes the name check, matches nothing
        self.go(order(id="S-3", start="Steam"), menus=m)
        self.go(order(id="S-4", start=r"C:\Windows\System32\cmd.exe"), menus=m)  # ':' and '\\' are not in a name
        self.go(order(id="S-5", start="../../cmd"), menus=m)
        self.go(order(id="S-6", start="x" * 61), menus=m)
        self.go(order(id="S-7", start=["Zalo"]), menus=m)
        self.go(order(id="S-8", start="Zalo", app="zalo"), menus=m)
        self.go(order(id="S-9", start="Zalo\n"), menus=m)
        self.go(order(id="S-10", start="Zalo", age_s=31), menus=m)
        self.assertEqual(self.started, [os.path.join(m[0], "Zalo.lnk")])
        self.assertEqual([r[1] for r in self.replies], [None, "not_installed", "not_installed", "invalid", "invalid", "invalid", "invalid", "invalid", "invalid", "stale"])

    def test_a_shortcut_to_a_program_that_is_gone_is_never_opened(self):
        tmp = tempfile.mkdtemp()
        self.addCleanup(__import__("shutil").rmtree, tmp)
        alive = os.path.join(tmp, "app.exe")
        open(alive, "wb").close()
        menus = [os.path.join(tmp, "user"), os.path.join(tmp, "common")]
        for d in menus:
            os.makedirs(os.path.join(d, "Old"))
        def put(rel, data):
            with open(os.path.join(tmp, rel), "wb") as f:
                f.write(data)

        put("user/Old/Zalo.lnk", lnk(os.path.join(tmp, "gone", "Zalo.exe")))  # the user's copy points nowhere
        put("common/Zalo.lnk", lnk(alive, unicode=False, idlist=False))
        put("common/Anki.lnk", lnk(os.path.join(tmp, "gone.exe")))
        nfd = unicodedata.normalize("NFD", "Từ Điển Việt.lnk")  # a name as some installers write it, accents apart
        put(os.path.join("common", nfd), lnk(alive))
        put("common/Store App.lnk", struct.pack("<I", 0x4C) + b"\0" * 72)  # no LinkInfo: cannot tell, kept

        self.assertEqual(lnk_target(os.path.join(tmp, "common", "Zalo.lnk")), alive)
        self.assertEqual(lnk_target(os.path.join(tmp, "user", "Old", "Zalo.lnk")), os.path.join(tmp, "gone", "Zalo.exe"))
        self.assertIsNone(lnk_target(os.path.join(tmp, "common", "Store App.lnk")))
        self.assertIsNone(lnk_target(os.path.join(tmp, "nothing.lnk")))
        whole = lnk(alive, unicode=False, idlist=False)
        for cut in range(0, len(whole), 3):  # a half-written shortcut never raises: it is just "cannot tell"
            put("common/Broken.lnk", whole[:cut])
            self.assertIn(lnk_target(os.path.join(tmp, "common", "Broken.lnk")), (None, alive))
        put("common/Broken.lnk", whole.rstrip(b"\0"))  # the ANSI path without its NUL
        self.assertIsNone(lnk_target(os.path.join(tmp, "common", "Broken.lnk")))
        os.remove(os.path.join(tmp, "common", "Broken.lnk"))
        self.assertEqual(shortcut("zalo", menus), os.path.join(tmp, "common", "Zalo.lnk"))  # two of one name: the one that works
        self.assertIsNone(shortcut("anki", menus))
        self.assertEqual(shortcut("tu dien viet", menus), os.path.join(tmp, "common", nfd))
        self.assertEqual(shortcut("TỪ ĐIỂN", menus), os.path.join(tmp, "common", nfd))
        self.assertEqual(shortcut("store app", menus), os.path.join(tmp, "common", "Store App.lnk"))
        self.go(order(id="S-1", start="Anki"), menus=menus)
        self.assertEqual((self.started, self.replies), ([], [("S-1", "not_installed")]))

    def test_start_never_goes_through_a_command_shell(self):
        import subprocess
        from unittest import mock

        def no_shell(*a, **k):
            raise AssertionError("a process was started for a start order")

        m = self.menus()
        with mock.patch.object(subprocess, "Popen", no_shell), mock.patch.object(subprocess, "run", no_shell), mock.patch.object(os, "system", no_shell):
            self.assertEqual(self.go(order(start="Zalo & calc"), menus=m), None)
            self.assertEqual(self.go(order(start="Zalo"), menus=m), ("start", "Zalo"))
        self.assertEqual(self.started, [os.path.join(m[0], "Zalo.lnk")])  # the shortcut file itself, handed to Windows as a double-click would

    def test_start_menus_of_this_machine(self):
        if sys.platform != "win32":
            self.skipTest("Windows only")
        menus = start_menus()
        self.assertEqual(len(menus), 2)
        self.assertTrue(all(os.path.isdir(d) for d in menus), menus)
        self.assertIsNone(shortcut("vega no such program", menus))
        targets = [lnk_target(os.path.join(r, f)) for d in menus for r, _, fs in os.walk(d) for f in fs if f.lower().endswith(".lnk")]
        self.assertTrue(any(t and os.path.isabs(t) and os.path.exists(t) for t in targets))  # the parser reads real shortcuts

    def test_the_clock_both_ways(self):
        ts = lambda s: (NOW + timedelta(seconds=s)).isoformat()  # noqa: E731
        self.assertEqual(order_of(json.dumps({"v": 1, "ts": ts(-29), "key": "mute"}), False, NOW), ("key", "mute"))
        self.assertEqual(order_of(json.dumps({"v": 1, "ts": ts(31), "key": "mute"}), False, NOW), (None, "stale"))

    def test_same_lists_as_the_contract(self):
        with open(os.path.join(HERE, "..", "packages", "contract", "src", "system.ts"), encoding="utf-8") as f:
            src = f.read()
        names = lambda const: re.findall(r"'([a-z_]+)'", re.search(const + r" = \[([^\]]*)\]", src).group(1))  # noqa: E731
        self.assertEqual(list(APPS), names("PC_APPS"))
        self.assertEqual(list(KEYS), names("MEDIA_KEYS"))


if __name__ == "__main__":
    unittest.main()
