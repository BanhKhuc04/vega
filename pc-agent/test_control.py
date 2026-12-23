"""python -m unittest discover pc-agent  — pc_close and pc_volume (contract v24): nothing is really closed here, and the
volume is only read, or set and put back at once, on Windows."""

import json
import sys
import time
import unittest
from datetime import datetime, timedelta, timezone
from unittest import mock

import control


def order(age_s=0, **fields):
    return json.dumps({"v": 1, "ts": (datetime.now(timezone.utc) - timedelta(seconds=age_s)).isoformat(), **fields}).encode()


class OrderTest(unittest.TestCase):
    def test_strict_orders(self):
        c, v = control.CLOSE_FIELDS, control.VOLUME_FIELDS
        self.assertEqual(control.order_of(order(id="C-1", app="Notepad"), False, c), ("app", "Notepad"))
        self.assertEqual(control.order_of(order(id="V-1", level=0), False, v), ("level", 0))
        self.assertEqual(control.order_of(order(id="V-1", level=100.0), False, v), ("level", 100.0))
        self.assertEqual(control.order_of(order(id="V-1", mute=True), False, v), ("mute", True))
        bad = [order(app="Notepad"), order(id="C 1", app="Notepad"), order(id="C-1", app="N"), order(id="C-1", app="x" * 61),
               order(id="C-1", app="C:\\Windows\\notepad.exe"), order(id="C-1", app="Notepad", extra=1), order(id="C-1", app=["Notepad"]),
               order(id="C-1"), json.dumps({"v": 2, "ts": datetime.now(timezone.utc).isoformat(), "id": "C-1", "app": "Notepad"}).encode(),
               json.dumps({"v": True, "ts": datetime.now(timezone.utc).isoformat(), "id": "C-1", "app": "Notepad"}).encode(),
               json.dumps({"v": 1, "ts": 1766000000000, "id": "C-1", "app": "Notepad"}).encode(), b"[" * 100000, b"\xff", b"[]"]
        for p in bad:
            self.assertEqual(control.order_of(p, False, c), (None, "invalid"), p[:80])
        for p in [order(id="V-1", level=101), order(id="V-1", level=-1), order(id="V-1", level=50.5), order(id="V-1", level=True),
                  order(id="V-1", level="50"), order(id="V-1", mute=1), order(id="V-1", mute="true"), order(id="V-1", level=5, mute=False),
                  order(id="V-1", level=float("nan"))]:
            self.assertEqual(control.order_of(p, False, v), (None, "invalid"), p)
        self.assertEqual(control.order_of(order(id="C-1", app="Notepad", age_s=31), False, c), (None, "stale"))
        self.assertEqual(control.order_of(order(id="C-1", app="Notepad", age_s=-31), False, c), (None, "stale"))
        self.assertEqual(control.order_of(order(id="C-1", app="Notepad"), True, c), (None, "retained"))


class HandleTest(unittest.TestCase):
    def setUp(self):
        self.replies, self.logs, self.closed, self.set = [], [], [], []

    def close(self, payload, retained=False, platform="win32", outcome=None):
        def act(name):
            self.closed.append(name)
            if outcome:
                raise outcome

        return control.handle_close(payload, retained, self.logs.append, lambda *r: self.replies.append(r), platform=platform, close=act)

    def test_answers(self):
        self.assertEqual(self.close(order(id="C-1", app="Notepad")), "Notepad")
        self.close(order(id="C-2", app="Notepad"), outcome=control.Answer("not_running"))
        self.close(order(id="C-3", app="Notepad"), outcome=control.Answer("denied"))
        self.close(order(id="C-4", app="Notepad"), outcome=OSError("no window took the message"))
        self.close(order(id="C-5", app="Notepad", age_s=40))
        self.close(order(id="C-6", app="../cmd"))
        self.close(order(id="C-7", app="Notepad"), retained=True)  # a replay: never run, never answered
        self.close(order(app="Notepad"))  # nobody waits without an id
        self.close(order(id="C-8", app="Notepad"), platform="linux")  # the Pi 3's agent: the PC answers, not it
        self.assertEqual(self.replies, [("C-1", None), ("C-2", "not_running"), ("C-3", "denied"), ("C-4", "failed"), ("C-5", "stale"), ("C-6", "invalid")])
        self.assertEqual(self.closed, ["Notepad"] * 4)

    def test_a_hung_close_is_failed_in_time(self):
        t = time.monotonic()
        control.run(order(id="C-1", app="Notepad"), False, self.logs.append, lambda *r: self.replies.append(r), control.CLOSE_FIELDS,
                    lambda f, v: time.sleep(2), "close", platform="win32", limit=0.2)
        self.assertLess(control.LIMIT_S, 5)  # answered before the brain stops waiting (5 s close, 3 s volume)
        self.assertLess(control.VOLUME_LIMIT_S, 3)
        self.assertLess(time.monotonic() - t, 1)
        self.assertEqual(self.replies, [("C-1", "failed")])

    def test_running_questions_never_refuse_an_order(self):
        held = [query_pool.acquire(blocking=False) for query_pool in [control.query.RUNNING] * 4]
        try:
            self.assertTrue(all(held))
            self.close(order(id="C-1", app="Notepad"))
        finally:
            for _ in held:
                control.query.RUNNING.release()
        self.assertEqual(self.replies, [("C-1", None)])

    def test_volume(self):
        def go(payload):
            return control.handle_volume(payload, False, self.logs.append, lambda *r: self.replies.append(r), platform="win32",
                                         set_volume=lambda **k: self.set.append(k))

        go(order(id="V-1", level=35.0))
        go(order(id="V-2", mute=True))
        go(order(id="V-3", level=101))
        self.assertEqual(self.set, [{"level": 35}, {"mute": True}])
        self.assertIs(type(self.set[0]["level"]), int)
        self.assertEqual(self.replies, [("V-1", None), ("V-2", None), ("V-3", "invalid")])


class CloseTest(unittest.TestCase):
    """close_app with Windows faked: windows 1-2 Notepad (pid 10), 3 Chrome (pid 20), 4 File Explorer, 5 the agent itself."""

    APPS = {1: (10, r"C:\Apps\Notepad.exe", "Notepad"), 2: (10, r"C:\Apps\Notepad.exe", "Notepad"), 3: (20, r"C:\Apps\chrome.exe", "Google Chrome"),
            4: (30, r"C:\Windows\explorer.exe", "Windows Explorer"), 5: (40, r"C:\Python\pythonw.exe", "Python"), 6: (50, r"C:\Apps\Từ Điển.exe", "Từ Điển"),
            7: (60, r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe", "Microsoft Edge"),
            8: (70, r"C:\Program Files\Microsoft Office\root\Office16\WINWORD.EXE", "Microsoft Word"),
            9: (80, r"C:\Users\u\AppData\Local\Programs\Microsoft VS Code\Code.exe", "Visual Studio Code"),
            10: (90, r"C:\Program Files\WindowsApps\Microsoft.WindowsTerminal_1.21_x64__8wekyb3d8bbwe\WindowsTerminal.exe", "Windows Terminal"),
            11: (100, r"C:\Windows\ImmersiveControlPanel\SystemSettings.exe", "Cài đặt"),
            12: (110, r"C:\Program Files\WindowsApps\Microsoft.WindowsCalculator_11.2_x64__8wekyb3d8bbwe\CalculatorApp.exe", "Máy tính bỏ túi"),
            13: (120, r"C:\Tools\mytool.exe", "My Tool")}  # a console program: its window is a console's

    CLASSES = {10: "CASCADIA_HOSTING_WINDOW_CLASS", 13: "ConsoleWindowClass"}

    def setUp(self):
        self.posted = []
        apps = self.APPS
        patch = mock.patch.object(control, "class_of", lambda h: self.CLASSES.get(h, "Notepad"))
        patch.start()
        self.addCleanup(patch.stop)
        for name, fake in (("app_pid", lambda h: apps[h][0]), ("exe_of", lambda pid: next(p for q, p, _ in apps.values() if q == pid)),
                           ("app_name", lambda path: next(n for _, p, n in apps.values() if p == path))):
            patch = mock.patch.object(control.query, name, fake)
            patch.start()
            self.addCleanup(patch.stop)

    def close(self, name, send=None):
        return control.close_app(name, found=lambda: list(self.APPS), send=send or (lambda h, m, w, l: self.posted.append((h, m)) or 1), me=40)

    def outcome(self, name, send=None):
        try:
            return self.close(name, send)
        except control.Answer as e:
            return str(e)

    def test_closes_every_window_of_the_app_named_whole(self):
        self.assertEqual(self.close("notepad"), 2)
        self.assertEqual(self.posted, [(1, 0x10), (2, 0x10)])  # WM_CLOSE, as the X button
        self.assertEqual(self.close("Google Chrome"), 1)
        self.assertEqual(self.close("CHROME"), 1)  # its exe, whole
        self.assertEqual(self.close("tu dien"), 1)
        for none in ("note", "google", "chrome.exe", "Notepad++", "Spotify"):
            self.assertEqual(self.outcome(none), "not_running", none)

    def test_a_pc_apps_key_closes_its_app_as_its_friendly_name_does(self):
        cases = {"edge": "Microsoft Edge", "word": "Microsoft Word", "vscode": "Visual Studio Code", "settings": "Cài đặt", "calculator": "Máy tính bỏ túi"}
        handle = {"edge": 7, "word": 8, "vscode": 9, "settings": 11, "calculator": 12}
        with mock.patch.object(control, "class_of", lambda h: "Notepad"), mock.patch.object(control, "CONSOLE_EXES", set()):
            self.assertEqual(self.close("terminal"), 1)  # the key finds Windows Terminal (A1 then denies it)
            self.assertEqual(self.close("Windows Terminal"), 1)
        for key, name in cases.items():
            for said in (key, name, name.upper()):
                self.posted.clear()
                self.assertEqual(self.close(said), 1, said)
                self.assertEqual(self.posted, [(handle[key], 0x10)], said)
        with mock.patch.dict(control.os.environ, {"PC_APP_WORD": r"D:\Office\winword.exe"}):
            self.assertEqual(self.close("word"), 1)  # the .env path names the same exe
        self.assertEqual(self.outcome("explorer"), "denied")  # a key of Windows' own program stays denied
        self.assertEqual(self.outcome("spotify"), "not_running")

    def test_never_a_console_nor_a_terminal_which_would_stop_at_once(self):
        for name in ("terminal", "Windows Terminal", "WindowsTerminal", "mytool", "My Tool"):
            self.assertEqual(self.outcome(name), "denied", name)
        self.assertEqual(self.posted, [])
        self.assertEqual(self.close("notepad"), 2)  # other apps still close

    def test_never_windows_own_programs_nor_the_agent(self):
        for name in ("Windows Explorer", "explorer", "File Explorer", "svchost", "lsass", "dwm", "csrss", "Python", "pythonw"):
            self.assertEqual(self.outcome(name), "denied", name)
        self.assertEqual(self.posted, [])

    def test_a_window_that_takes_no_message_is_failed(self):
        self.assertRaises(OSError, self.close, "notepad", send=lambda *a: 0)
        self.assertEqual(self.close("notepad", send=lambda h, *a: h == 2), 2)  # one of two took it: closing


class OnThisMachineTest(unittest.TestCase):
    def setUp(self):
        if sys.platform != "win32":
            self.skipTest("Windows only")

    def test_volume_is_set_and_put_back_at_once(self):
        old, muted = control.volume()
        self.assertTrue(0 <= old <= 100)
        try:
            self.assertEqual(control.volume(level=old - 1 if old else 1)[0], old - 1 if old else 1)
        finally:
            self.assertEqual(control.volume(level=old, mute=muted), (old, muted))

    def test_the_agent_and_explorer_are_never_closed(self):
        for name in ("File Explorer", "Windows Explorer", "explorer"):
            self.assertRaises(control.Answer, control.close_app, name, send=lambda *a: self.fail("a message was posted"))
        self.assertRaises(control.Answer, control.close_app, "vega no such app 42", send=lambda *a: self.fail("a message was posted"))
