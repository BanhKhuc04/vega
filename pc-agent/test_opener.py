"""python -m unittest discover pc-agent  — open and play orders (brief 0031): nothing is really opened or pressed here."""

import json
import os
import re
import struct
import sys
import tempfile
import unicodedata
import unittest
import unittest.mock
from datetime import datetime, timedelta, timezone

import opener
from opener import APPS, KEYS, handle, installed, lnk_target, order_of, pick, shortcut, start_menus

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


def reset_store(**kw):
    """An empty Store list, once any Get-StartApps running in the background is over."""
    with opener.STORE_FETCH:
        opener.STORE_CACHE.update({"at": None, "apps": [], "tried": None, **kw})


class AfterTest(unittest.TestCase):
    """v33 `after` (brief 0050): a page that waits for VEGAS to finish reading."""

    def test_a_page_waits_for_the_answer_and_is_not_opened_when_the_owner_stops(self):
        url = "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
        for stops, opened, said in ((False, [url], None), (True, [], "stopped")):
            did, replies = [], []
            wait = lambda cid: (did.append(cid), stops)[1]  # noqa: E731, B023
            handle(order(id="o.1", url=url, after="VOICE-1"), False, lambda _: None, start=did.append, platform="win32", reply=lambda *a: replies.append(a), stopped=wait)  # noqa: B023
            self.assertEqual((did, replies), (["VOICE-1", *opened], [("o.1", said)]))

    def test_only_a_page_waits_and_a_strange_after_is_no_reason_to(self):
        for what in ({"app": "calculator", "after": "VOICE-1"}, {"url": "https://example.com/", "after": ["x"]}, {"url": "https://example.com/"}):
            did = []
            handle(order(**what), False, lambda _: None, start=did.append, platform="win32", found=lambda _: True, stopped=lambda _: self.fail("waited"))
            self.assertEqual(len(did), 1, what)


class OpenerTest(unittest.TestCase):
    def setUp(self):
        self.started, self.pressed, self.logs, self.replies, self.launched = [], [], [], [], []

    def go(self, payload, retained=False, platform="win32", env=None, found=lambda _: True, start=None, menus=(), store=(), where=lambda n: "C:\\Apps\\" + n, folders=()):
        return handle(payload, retained, self.logs.append, start=start or self.started.append, key=self.pressed.append, platform=platform, env=env or {}, reply=lambda *r: self.replies.append(r), found=found, menus=menus,
                      store=lambda: list(store), launch=self.launched.append, where=where, folders=folders)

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
        self.assertTrue(installed(APPS["notepad"]))
        self.assertFalse(installed("notepad.exe"))  # a bare name is never opened as it is
        self.assertTrue(installed("ms-settings:"))
        self.assertFalse(installed("vega-no-such-scheme:"))
        self.assertFalse(installed("vega-no-such-program.exe"))
        self.assertFalse(installed("C:/vega/no/such.exe"))

    def test_a_program_named_alone_is_opened_by_its_full_path(self):
        self.go(order(id="P-1", app="chrome"))
        self.go(order(id="P-2", app="chrome"), where=lambda n: None)  # in no App Paths entry and no full-path folder of PATH
        self.go(order(id="P-3", app="chrome"), where=lambda n: n)  # never handed back bare
        self.go(order(id="P-4", app="zalo"), env={"PC_APP_ZALO": "zalo.exe"})  # .env may name one alone too
        self.assertEqual(self.started, ["C:\\Apps\\chrome.exe", "C:\\Apps\\zalo.exe"])
        self.assertEqual([r[1] for r in self.replies], [None, "not_installed", "not_installed", None])

    def test_program_never_looks_in_the_current_folder(self):
        if sys.platform != "win32":
            self.skipTest("Windows only (App Paths)")
        from opener import program
        tmp = tempfile.mkdtemp()
        self.addCleanup(__import__("shutil").rmtree, tmp)
        for d in ("here", "bin", "tools"):
            os.makedirs(os.path.join(tmp, d))
            open(os.path.join(tmp, d, "vega-tool.exe"), "wb").close()
        old = os.getcwd()
        os.chdir(os.path.join(tmp, "here"))
        self.addCleanup(os.chdir, old)
        self.assertIsNone(program("vega-tool.exe", env={"PATH": ".;bin;;" + os.path.join("here")}))  # only folders given relative
        tools = os.path.join(tmp, "tools")
        self.assertEqual(program("vega-tool.exe", env={"PATH": '.;"' + tools + '"'}), os.path.join(tools, "vega-tool.exe"))
        found = [program(n) for n in ("chrome.exe", "msedge.exe", "wt.exe", "winword.exe", "excel.exe", "firefox.exe")]
        self.assertTrue(any(found), found)  # this PC has Edge at least, through App Paths
        self.assertTrue(all(os.path.isabs(p) and os.path.isfile(p) for p in found if p), found)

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

    def test_ollama_is_not_started_while_it_updates_itself(self):
        got = []
        order = json.dumps({"v": 1, "ts": datetime.now(timezone.utc).isoformat(), "id": "a", "start": "Ollama"})
        with unittest.mock.patch.object(opener, "shortcuts", lambda _: [("Ollama", "Ollama.lnk")]):
            opener.handle(order, False, lambda _: None, start=self.fail, platform="win32", reply=lambda *a: got.append(a), updating=lambda: True)
        self.assertEqual(got, [("a", "updating")])

    def test_ollama_listens_on_this_pc_only(self):
        with unittest.mock.patch.dict(os.environ, {"OLLAMA_HOST": "0.0.0.0"}), unittest.mock.patch.object(opener.game, "ollama_updating", lambda: False), unittest.mock.patch.object(opener, "shortcuts", lambda _: [("Ollama", "Ollama.lnk")]):
            self.go(order(id="S-0", start="Ollama"), start=lambda t: self.started.append((t, os.environ["OLLAMA_HOST"])))
        self.assertEqual(self.started, [("Ollama.lnk", "127.0.0.1:11434")])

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
        self.go(order(id="S-11", start="Z"), menus=m)  # the contract's {2,60}: one letter is not a name
        self.go(order(id="S-12", start="Zé"), menus=m)
        self.go(order(id="S-13", start="x" * 60), menus=m)
        self.assertEqual(self.started, [os.path.join(m[0], "Zalo.lnk")])
        self.assertEqual([r[1] for r in self.replies], [None, "not_installed", "not_installed", "invalid", "invalid", "invalid", "invalid", "invalid", "invalid", "stale",
                                                       "invalid", "not_installed", "not_installed"])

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

    def test_a_store_app_with_no_shortcut_opens_by_its_app_id(self):
        store = [("Notepad", "Microsoft.WindowsNotepad_8wekyb3d8bbwe!App"), ("Calculator", "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App"),
                 ("Paint", "Microsoft.Paint_8wekyb3d8bbwe!App"), ("Paint 3D", "Microsoft.MSPaint_8wekyb3d8bbwe!Microsoft.MSPaint"),
                 ("Zalo", "Zalo.Store_1234567890abc!App"), ("Uninstall Foo", "Foo.App_1234567890abc!App"),
                 ("Evil", "C:\\Windows\\System32\\cmd.exe"), ("Evil2", "x_1234567890abc!App & calc"), ("Office", "Microsoft.Office.WINWORD.EXE.15")]
        m = self.menus()
        self.go(order(id="T-1", start="Zalo"), menus=m, store=store)  # a shortcut wins over a Store app
        self.go(order(id="T-2", start="notepad"), menus=m, store=store)
        self.go(order(id="T-3", start="calc"), menus=m, store=store)  # a prefix only one name has
        self.go(order(id="T-4", start="pai"), menus=m, store=store)  # Paint and Paint 3D: an exact name, else none
        self.go(order(id="T-5", start="paint"), menus=m, store=store)
        self.go(order(id="U-1", start="powerp"), menus=m, store=store + [("PowerPoint Viewer", "Ms.Ppv_1234567890abc!App")])  # one prefix, two sources: no guess
        self.go(order(id="U-2", start="wordpad"), menus=m, store=store + [("WordPad", "Ms.WordPad_1234567890abc!App")])  # a whole Store name beats a .lnk prefix
        for i, none in enumerate(("uninstall foo", "evil", "evil2", "office", "no")):  # never an uninstaller or a path or a command
            self.go(order(id=f"T-{6 + i}", start=none), menus=m, store=store)
        self.assertEqual(self.started, [os.path.join(m[0], "Zalo.lnk")])
        self.assertEqual(self.launched, ["Microsoft.WindowsNotepad_8wekyb3d8bbwe!App", "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App", "Microsoft.Paint_8wekyb3d8bbwe!App", "Ms.WordPad_1234567890abc!App"])
        self.assertEqual([r[1] for r in self.replies], [None, None, None, "not_installed", None, "not_installed", None] + ["not_installed"] * 5)

    def test_store_apps_reads_get_startapps_without_a_window_and_keeps_only_app_ids(self):
        import subprocess
        from opener import STORE_CACHE, open_store, store_apps
        self.addCleanup(reset_store)
        calls = []
        out = "Notepad\tMicrosoft.WindowsNotepad_8wekyb3d8bbwe!App\r\n7-Zip\t{6D809377-6AF0-444B-8957-A3773F02200E}\\7-Zip\\7zFM.exe\r\nbroken line\r\nTừ điển\tVi.Dict_abcdefghijklm!App\r\n\tA.B_abcdefghijklm!App & calc\r\n"

        def run(cmd, **k):
            calls.append((cmd, k))
            return subprocess.CompletedProcess(cmd, 0, out.encode("utf-8"), b"")

        reset_store()
        self.assertEqual(store_apps(run), [("Notepad", "Microsoft.WindowsNotepad_8wekyb3d8bbwe!App"), ("Từ điển", "Vi.Dict_abcdefghijklm!App")])
        self.assertEqual(store_apps(run), store_apps(run))
        self.assertEqual(len(calls), 1)  # kept, not asked again
        cmd, k = calls[0]
        self.assertTrue(cmd[0].lower().endswith("\\powershell.exe"), cmd[0])
        self.assertNotIn("shell", k)
        self.assertEqual((k["timeout"], k["creationflags"]), (4, getattr(subprocess, "CREATE_NO_WINDOW", 0)))

        def slow(cmd, **k):
            raise subprocess.TimeoutExpired(cmd, 4)

        reset_store()
        self.assertEqual(store_apps(slow), [])
        self.assertEqual(store_apps(lambda *a, **k: (_ for _ in ()).throw(FileNotFoundError())), [])
        reset_store()
        self.assertEqual(store_apps(lambda *a, **k: (_ for _ in ()).throw(FileNotFoundError())), [])
        self.assertIsNone(STORE_CACHE["at"])  # a failure is not kept
        notepad = [("Notepad", "Microsoft.WindowsNotepad_8wekyb3d8bbwe!App")]
        reset_store(at=-1e9, apps=notepad, tried=-1e9)  # long expired
        self.assertEqual(store_apps(slow), notepad)  # the last list that worked
        reset_store(at=-1e9, apps=notepad, tried=-1e9)
        self.assertEqual(store_apps(lambda cmd, **k: subprocess.CompletedProcess(cmd, 0, b"", b"")), notepad)
        with opener.STORE_FETCH:  # the renewal in the background is over
            self.assertEqual(STORE_CACHE["apps"], notepad)

        spawned = []
        open_store("Microsoft.WindowsNotepad_8wekyb3d8bbwe!App", spawn=lambda a, **k: spawned.append((a, k)), env={"SystemRoot": "C:\\Windows"})
        self.assertEqual(spawned, [(["C:\\Windows\\explorer.exe", "shell:AppsFolder\\Microsoft.WindowsNotepad_8wekyb3d8bbwe!App"],
                                    {"creationflags": getattr(subprocess, "CREATE_NO_WINDOW", 0)})])
        for bad in ("C:\\x.exe", "a_1234567890abc!App & calc", "a_1234567890abc!App\n", ""):
            self.assertRaises(ValueError, open_store, bad, spawn=spawned.append)
        self.assertEqual(len(spawned), 1)

    def test_a_slow_or_failing_powershell_never_holds_a_start_order(self):
        import subprocess
        import threading
        import time
        from opener import STORE_CACHE, store_apps
        self.addCleanup(reset_store)
        notepad, paint = [("Notepad", "Microsoft.WindowsNotepad_8wekyb3d8bbwe!App")], [("Paint", "Microsoft.Paint_8wekyb3d8bbwe!App")]
        gate, calls = threading.Event(), []

        def slow(cmd, **k):  # a PowerShell that takes its time
            calls.append(cmd)
            gate.wait(5)
            return subprocess.CompletedProcess(cmd, 0, b"Paint\tMicrosoft.Paint_8wekyb3d8bbwe!App\r\n", b"")

        def fast(run=slow):
            t = time.monotonic()
            apps = store_apps(run)
            self.assertLess(time.monotonic() - t, 0.5)
            return apps

        reset_store(at=time.monotonic() - 100, apps=notepad, tried=time.monotonic() - 100)
        self.assertEqual((fast(), calls), (notepad, []))  # fresh: only read
        reset_store(at=time.monotonic() - 500, apps=notepad, tried=time.monotonic() - 500)  # 2 minutes from 10: renewed early
        self.assertEqual(fast(), notepad)
        self.assertEqual(fast(), notepad)  # while PowerShell runs: the old list, and no second PowerShell
        gate.set()
        with opener.STORE_FETCH:
            pass
        self.assertEqual((fast(), len(calls)), (paint, 1))

        def broken(cmd, **k):
            calls.append(cmd)
            raise subprocess.TimeoutExpired(cmd, 4)

        calls.clear()
        reset_store(at=time.monotonic() - 900, apps=notepad, tried=time.monotonic() - 900)
        self.assertEqual(fast(broken), notepad)
        with opener.STORE_FETCH:
            pass
        self.assertEqual([fast(broken) for _ in range(5)], [notepad] * 5)  # PowerShell keeps failing: tried once a minute, never waited for
        self.assertEqual(len(calls), 1)
        reset_store(tried=time.monotonic())  # no list yet and it just failed: not waited for again within the minute
        self.assertEqual((store_apps(broken), len(calls)), ([], 1))
        self.assertIsNone(STORE_CACHE["at"])

        gate.clear()
        calls.clear()
        reset_store()
        warm = threading.Thread(target=opener.warm_store, args=(slow,))  # the fetch at connect, slow (30 s allowed)
        warm.start()
        while not calls:
            time.sleep(0.01)
        t = time.monotonic()
        self.assertEqual(store_apps(broken, wait=0.2), [])  # an order waits for it a little, never runs a second one
        self.assertLess(time.monotonic() - t, 1)
        self.assertEqual(len(calls), 1)
        gate.set()
        warm.join(5)
        self.assertEqual((store_apps(broken), len(calls)), (paint, 1))

    def test_windows_programs_are_run_by_their_full_path(self):
        import ntpath
        import subprocess

        import power
        import query
        from opener import store_apps
        self.addCleanup(reset_store)
        ran = []
        run = lambda cmd, **k: ran.append(cmd[0]) or subprocess.CompletedProcess(cmd, 0, b"", b"")  # noqa: E731
        reset_store()
        store_apps(run)
        query.disk_health(lambda cmd, **k: ran.append(cmd[0]) or subprocess.CompletedProcess(cmd, 0, "", ""))
        ran += [c[0] for c in power.COMMANDS.values()] + [APPS["notepad"], APPS["explorer"]]
        root = os.environ.get("SystemRoot") or "C:\\Windows"
        self.assertEqual(len(ran), 7)
        for exe in ran:  # never a bare name that CreateProcess would look for next to python.exe or in the current folder
            self.assertTrue(ntpath.isabs(exe) and exe.lower().startswith(root.lower() + "\\") and exe.lower().endswith(".exe"), exe)
            if sys.platform == "win32":
                self.assertTrue(os.path.isfile(exe), exe)
        self.assertEqual(ran[0].lower(), ntpath.join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe").lower())

    def test_store_apps_of_this_machine(self):
        if sys.platform != "win32":
            self.skipTest("Windows only")
        from opener import APP_ID, store_apps
        self.addCleanup(reset_store)
        reset_store()
        apps = store_apps(lambda cmd, **k: __import__("subprocess").run(cmd, **{**k, "timeout": 60}))  # a cold PowerShell took 8-15 s here
        self.assertTrue(apps and all(APP_ID.fullmatch(a) for _, a in apps), apps)
        self.assertTrue(pick("notepad", apps) or pick("calculator", apps), apps)  # nothing is opened

    def test_start_menus_of_this_machine(self):
        if sys.platform != "win32":
            self.skipTest("Windows only")
        menus = start_menus()
        self.assertEqual(len(menus), 2)
        self.assertTrue(all(os.path.isdir(d) for d in menus), menus)
        self.assertIsNone(shortcut("vega no such program", menus))
        targets = [lnk_target(os.path.join(r, f)) for d in menus for r, _, fs in os.walk(d) for f in fs if f.lower().endswith(".lnk")]
        self.assertTrue(any(t and os.path.isabs(t) and os.path.exists(t) for t in targets))  # the parser reads real shortcuts

    def folder(self, **files):
        """A temporary folder with these files ("a/b.pdf" -> minutes ago), under a folder of its own."""
        tmp = os.path.realpath(tempfile.mkdtemp())
        self.addCleanup(__import__("shutil").rmtree, tmp, ignore_errors=True)
        self.put(tmp, files)
        return tmp

    def put(self, root, files):
        for name, ago in files.items():
            path = os.path.join(root, *name.split("/"))
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "wb") as f:
                f.write(b"x")
            os.utime(path, (1_800_000_000 - ago * 60,) * 2)

    def test_file_opens_the_newest_document_of_that_name(self):
        tmp = self.folder(**{"docs/Báo cáo lab 1.docx": 50, "docs/hk1/BaoCaoLab2_NguyenVanA.pdf": 5, "docs/bao_cao_lab_cu.docx": 90, "docs/Báo cáo.pdf": 1,
                             "docs/Collaboration.pdf": 1, "docs/~$Báo cáo lab 1.docx": 0, "docs/.git/bao cao lab.txt": 0, "docs/node_modules/bao cao lab.md": 0,
                             "desk/Đồ án.xlsx": 3, "docs/" + unicodedata.normalize("NFD", "Tiểu luận Triết.docx"): 7, "docs/Lab 30.pdf": 1, "docs/hoá đơn shopee.com.vn.pdf": 4})
        roots = [os.path.join(tmp, "desk"), os.path.join(tmp, "docs"), os.path.join(tmp, "gone")]
        for said, want in {
            "báo cáo lab": "BaoCaoLab2_NguyenVanA.pdf", "BÁO CÁO LAB": "BaoCaoLab2_NguyenVanA.pdf", "bao cao lab 1": "Báo cáo lab 1.docx", "báo cáo lab 1.docx": "Báo cáo lab 1.docx",
            "báo cáo": "Báo cáo.pdf", "đồ án": "Đồ án.xlsx", "tieu luan": unicodedata.normalize("NFD", "Tiểu luận Triết.docx"), "hoá đơn shopee": "hoá đơn shopee.com.vn.pdf",
            "lab 3": None, "colla": None, "báo cáo lab 9": None, "pdf": None, "..": None, "a.": None,
        }.items():
            self.assertEqual(os.path.basename(opener.find_file(said, roots) or "") or None, want, said)
        self.assertEqual(self.go(order(id="F-1", file="Báo cáo lab"), folders=roots), ("file", "Báo cáo lab"))
        self.assertEqual(self.go(order(id="F-2", file="luận văn"), folders=roots), None)
        self.assertEqual(self.started, [os.path.join(tmp, "docs", "hk1", "BaoCaoLab2_NguyenVanA.pdf")])
        self.assertEqual(self.replies, [("F-1", None), ("F-2", "not_found")])

    def test_file_never_opens_a_program_a_shortcut_a_page_or_a_macro_file(self):
        endings = ("exe", "bat", "cmd", "ps1", "vbs", "js", "lnk", "url", "html", "htm", "svg", "docm", "xlsm", "pptm", "doc", "xls", "rtf", "zip", "hta", "scr", "",
                   "pdf.exe", "docx.lnk", "exe.pdf", "EXE.PDF", "bat.txt", "docm.docx", "xlsm.csv", "html.md", "ps1.txt", "exe .pdf")
        tmp = self.folder(**{f"de thi.{e}".rstrip("."): 1 for e in endings}, **{"de thi\u202efdp.exe": 1})
        os.makedirs(os.path.join(tmp, "de thi.pdf"))  # a folder is no document
        for said in ("đề thi", "de thi.exe", "de thi pdf", "de thi.lnk"):
            self.assertIsNone(opener.find_file(said, [tmp]), said)
        for ext in sorted(opener.FILE_TYPES):
            self.put(tmp, {f"mon {ext}/toan.{ext.upper()}": 1})
            self.assertTrue(opener.find_file(f"toan {ext}", [tmp]), ext)

    def test_file_never_leaves_its_folders(self):
        tmp = self.folder(**{"docs/a.pdf": 1, "docs2/mat khau.txt": 1, "secret/mat khau.txt": 1, "docs/evil.exe": 1})
        docs = os.path.join(tmp, "docs")
        links = 0
        for make in (lambda: os.symlink(os.path.join(tmp, "secret"), os.path.join(docs, "link"), target_is_directory=True),
                     lambda: os.symlink(os.path.join(tmp, "secret", "mat khau.txt"), os.path.join(docs, "mat khau.txt")),
                     lambda: __import__("_winapi").CreateJunction(os.path.join(tmp, "secret"), os.path.join(docs, "junction"))):
            try:
                make()
                links += 1
            except (OSError, ImportError):  # Windows without the right to make symlinks; Linux has no junction
                pass
        self.assertGreater(links, 0)
        self.assertIsNone(opener.find_file("mật khẩu", [docs]))  # nor in docs2, whose name only starts the same
        with unittest.mock.patch.object(opener, "LINKS", ()):
            self.assertIsNone(opener.find_file("mật khẩu", [docs]))  # the real path is checked on its own too
        self.assertFalse(opener.inside(os.path.join(tmp, "docs2", "x"), docs))
        for bad in ("../secret/mat khau", "..\\secret\\mat khau.txt", os.path.join(tmp, "secret", "mat khau.txt"), "mat khau\n", "x" * 61, "a", ["mat khau"]):
            self.assertIsNone(self.go(order(id="F-1", file=bad), folders=[docs]), bad)
        self.assertEqual((self.started, {r[1] for r in self.replies}), ([], {"invalid"}))

    def test_file_search_is_bounded(self):
        tmp = self.folder(**{f"d{i}/mon {i}.txt": 1 for i in range(30)})
        logs = []
        with unittest.mock.patch.object(opener, "FILES_MAX", 10):
            self.assertIsNone(opener.find_file("môn 29", [tmp], logs.append))
        ticks = iter(range(0, 1000, 2))  # two seconds pass between any two looks
        self.assertIsNone(opener.find_file("môn 29", [tmp], logs.append, clock=lambda: next(ticks)))
        self.assertEqual(len(logs), 2)
        self.assertIsNotNone(opener.find_file("môn 29", [tmp], logs.append))
        self.assertEqual(len(logs), 2)

    def test_file_names_and_paths_never_reach_the_log_or_the_brain(self):
        tmp = self.folder(**{"Benh an.pdf": 1})

        def broken(path):
            raise OSError(1155, "No application is associated", path)

        def gone(path):
            raise FileNotFoundError(2, "gone", path)

        self.go(order(id="F-1", file="bệnh án"), folders=[tmp])
        self.go(order(id="F-2", file="bệnh án"), folders=[tmp], start=broken)
        self.go(order(id="F-3", file="bệnh án"), folders=[tmp], start=gone)
        self.go(order(id="F-4", file="bệnh án cũ"), folders=[tmp])
        self.go(order(id="F-5", file="bệnh án", age_s=31), folders=[tmp])
        self.go(order(id="F-6", file="bệnh án"), folders=[tmp], retained=True)
        self.go(order(id="F-7", file="bệnh án"), folders=[tmp], platform="linux")  # the Pi 3's agent
        self.assertEqual(self.replies, [("F-1", None), ("F-2", "failed"), ("F-3", "not_found"), ("F-4", "not_found"), ("F-5", "stale")])
        self.assertEqual(len(self.started), 1)
        for line in self.logs:
            self.assertNotRegex(line.lower(), "b[eệ]nh|" + re.escape(os.path.basename(tmp).lower()))

    def test_file_starts_no_process(self):
        tmp = self.folder(**{"a & calc.pdf": 1})

        def no_shell(*a, **k):
            raise AssertionError("a process was started for a file order")

        with unittest.mock.patch.object(__import__("subprocess"), "Popen", no_shell), unittest.mock.patch.object(os, "system", no_shell):
            self.go(order(file="a & calc"), folders=[tmp])
        self.assertEqual(self.started, [os.path.join(tmp, "a & calc.pdf")])

    def test_the_folders_of_this_machine(self):
        if sys.platform != "win32":
            self.skipTest("Windows only")
        dirs = opener.file_dirs({"USERPROFILE": r"C:\Users\x", "PC_FILE_DIRS": r'E:\Truong ; "D:\Lop hoc";;relative;..\up;\\nas\share;C:'})
        self.assertEqual(dirs[3:], [r"E:\Truong", r"D:\Lop hoc"])
        self.assertTrue(all(os.path.isabs(d) for d in dirs) and len(dirs) == 5, dirs)  # only named, never listed here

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
