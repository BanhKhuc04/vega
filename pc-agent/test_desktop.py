import json
import re
import sys
import threading
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

import appwindow
import desktop
from desktop import dashboard_url, icon_file, light_theme, parse_hotkey
from main import mic_loop, talk


class DashboardUrl(unittest.TestCase):
    def test_the_pages_beside_the_broker(self):
        self.assertEqual(dashboard_url("wss://vega.example.ts.net/mqtt", "index.html"), "https://vega.example.ts.net/index.html")
        self.assertEqual(dashboard_url("ws://192.168.1.5:8080/mqtt", "admin.html"), "http://192.168.1.5:8080/admin.html")

    def test_never_the_mqtt_password(self):
        self.assertEqual(dashboard_url("wss://agent:secret@vega.example.ts.net/mqtt", "admin.html"), "https://vega.example.ts.net/admin.html")

    def test_no_page_without_a_web_broker(self):
        for url in ("mqtt://127.0.0.1:1883", "mqtts://vega:8883", "", "wss:///mqtt"):
            self.assertIsNone(dashboard_url(url, "index.html"), url)


class Icon(unittest.TestCase):
    def test_the_logo_for_the_taskbars_theme_from_16_to_256_px(self):
        from PIL import Image

        dark, light = icon_file(light=False), icon_file(light=True)
        self.assertNotEqual(dark, light)
        for path in (dark, light):
            sizes = Image.open(path).info["sizes"]
            for s in (16, 20, 24, 32, 48, 256):  # tray at 100..200 % scaling, title bar, taskbar, Alt+Tab
                self.assertIn((s, s), sizes, path)

    def test_a_dark_taskbar_when_the_theme_cannot_be_read(self):
        self.assertIsInstance(light_theme(), bool)


DESK = "https://vega.example.ts.net/desk.html"


class AppWindow(unittest.TestCase):
    """appwindow.py: the app's window (brief 0048). The real window is looked at by hand: docs/acceptance.md, "PC app"."""

    def test_no_other_site_gets_the_bridge(self):
        for ok in (DESK, "https://vega.example.ts.net/desk.html?x#y", "data:text/html;charset=utf-8;base64,xx", "about:blank"):
            self.assertTrue(appwindow.allowed(ok, DESK), ok)
        for bad in ("https://example.com/", "http://vega.example.ts.net/desk.html", "https://vega.example.ts.net:8443/", "https://vega.example.ts.net.evil.com/",
                    "https://vega.example.ts.net@evil.com/", "https://evil.com/desk.html", "https://vega.example.ts.net/admin.html", "https://vega.example.ts.net/", "https://vega.example.ts.net/index.html", "file:///C:/x.html", "data:image/svg+xml,x", "javascript:1", ""):
            self.assertFalse(appwindow.allowed(bad, DESK), bad)

    def test_the_hotkey_and_esc_walk_small_full_hidden(self):
        mode = appwindow.after_hotkey("full", visible=False, front=False)
        self.assertEqual(mode, "compact")  # always small first
        self.assertEqual(appwindow.after_hotkey("full", visible=True, front=False), "full")  # behind others: comes forward as it is
        mode = appwindow.after_hotkey(mode, visible=True, front=True)
        self.assertEqual(mode, "full")
        self.assertIsNone(appwindow.after_hotkey(mode, visible=True, front=True))
        self.assertEqual(appwindow.after_esc("full"), "compact")
        self.assertIsNone(appwindow.after_esc("compact"))

    def window(self, loaded=True):
        with mock.patch.object(appwindow.ctypes, "WinDLL", mock.MagicMock(), create=True):  # so it runs on Linux too
            app = appwindow.App(DESK)
        app.did, app.loaded_at = [], 1 if loaded else None
        app.to = lambda mode, quiet=False: app.did.append(mode)
        app.win = SimpleNamespace(load_url=app.did.append)
        app.script = app.did.append
        return app

    def test_a_screen_opens_in_the_page_that_is_there(self):
        app = self.window()
        app.open("cai-dat")
        self.assertEqual(app.did, ["full", "if (!location.hash.startsWith('#cai-dat')) location.hash = 'cai-dat'"])  # nothing half typed is lost
        self.assertEqual(app.page, DESK)  # the next load is the app, not the settings again

    def test_a_screen_asked_for_before_the_pi_answers(self):
        app = self.window(loaded=False)
        app.open("cai-dat")
        self.assertEqual(app.did, ["full"])
        with mock.patch.object(appwindow, "probe", return_value=None):
            app.connect()
        self.assertEqual(app.did[1:], [DESK + "#cai-dat"])
        self.assertEqual(app.page, DESK)

    def test_only_the_app_opens_here(self):
        app = self.window()
        with mock.patch.object(appwindow.webbrowser, "open") as browser:
            for uri, stopped in (("https://vega.example.ts.net/", True), (DESK + "#cai-dat", False), ("https://example.com/x", True)):
                args = SimpleNamespace(Uri=uri, Cancel=False)
                app.starting(None, args)
                self.assertEqual(args.Cancel, stopped, uri)
        browser.assert_called_once_with("https://example.com/x")

    def test_a_remembered_place_stays_on_the_screen(self):
        work = (0, 0, 1920, 1032)
        self.assertEqual(appwindow.fit((100, 100, 500, 740), work), (100, 100, 500, 740))
        self.assertEqual(appwindow.fit((2600, 900, 3000, 1540), work), (1520, 392, 1920, 1032))  # its second screen is gone
        self.assertEqual(appwindow.fit((-50, -50, 3000, 2000), work), work)

    def test_the_first_place_is_beside_the_orb(self):
        work = (0, 0, 2560, 1392)
        self.assertEqual(appwindow.first_spot("compact", work, 1), (2148, 740, 2548, 1380))
        x, _, right, _ = appwindow.first_spot("compact", work, 1, orb=(2360, 1190, 190, 190))
        self.assertLess(right, 2360 + 95 - 60)  # the ring, 60 px round the orb's middle, stays free
        self.assertEqual(right - x, 400)
        self.assertEqual(appwindow.first_spot("compact", work, 1, orb=(20, 20, 190, 190)), (2148, 740, 2548, 1380))
        self.assertEqual(appwindow.first_spot("full", work, 1), (640, 296, 1920, 1096))
        self.assertEqual(appwindow.first_spot("full", (0, 0, 1366, 728), 1.25), (0, 0, 1366, 728))

    def test_the_page_and_the_window_agree(self):
        src = Path(desktop.HERE).parent / "dashboard"
        self.assertIn(appwindow.MARK, (src / "desk.html").read_bytes()[:4096])  # else the window never leaves offline.html
        bridge = (src / "src" / "desk" / "bridge.ts").read_text(encoding="utf-8")
        body = bridge[bridge.index("interface Desk "):]
        self.assertEqual(set(re.findall(r"^  (\w+)\??\(", body[:body.index("\n}")], re.M)), set(appwindow.CALLS))
        for name in appwindow.CALLS:
            self.assertTrue(callable(getattr(appwindow.Bridge, name)), name)

    def test_an_unreachable_pi_is_said_in_vegass_words(self):
        self.assertEqual(appwindow.probe("http://127.0.0.1:1/desk.html"), appwindow.LOST)

    def test_the_offline_page_has_its_colours_and_loads_nothing(self):
        page = appwindow.App.offline(None)
        self.assertIn("--bg:", page)
        self.assertNotRegex(page, r"https?://|src=|url\(")


class Hotkey(unittest.TestCase):
    def test_parse(self):
        self.assertEqual(parse_hotkey("ctrl+alt+v"), (3, 0x56))
        self.assertEqual(parse_hotkey("Ctrl + Alt + Space"), (3, 0x20))
        self.assertEqual(parse_hotkey("ctrl+shift+1"), (6, 0x31))
        for bad in ("v", "", "ctrl+", "ctrl+f1x", "hyper+v", "ctrl+ô"):
            self.assertIsNone(parse_hotkey(bad), bad)


class Talk(unittest.TestCase):
    def test_only_when_vegas_can_listen(self):
        for mode, mic, heard in (("idle", "on", 1), ("follow", "on", 1), ("busy", "on", 0), ("listening", "on", 0), ("idle", "off", 0), ("idle", "missing", 0)):
            did = []
            agent = SimpleNamespace(mode=mode, wake_reset=lambda: did.append("reset"), start=lambda heard: did.append("start"), beep=did.append)
            talk(agent, SimpleNamespace(mic_state=mic))
            self.assertEqual(did, ["reset", "start", "wake"] if heard else [], (mode, mic))

    def test_closing_the_microphone_ends_the_listening(self):
        class Enough(Exception):
            pass

        for mode, stops in (("listening", 1), ("follow", 1), ("idle", 0), ("busy", 0)):  # busy: the answer is still read
            did, muted = [], threading.Event()
            muted.set()
            agent = SimpleNamespace(mode=mode, stop=lambda: did.append("stop"))
            bus = SimpleNamespace(publish_core=mock.Mock(side_effect=Enough))
            with mock.patch.dict("sys.modules", sounddevice=SimpleNamespace()), self.assertRaises(Enough):
                mic_loop(agent, bus, SimpleNamespace(hotkey=""), muted=muted)
            self.assertEqual(len(did), stops, mode)
            bus.publish_core.assert_called_with("idle", "off")


class Pipe(unittest.TestCase):
    """The agent's side of the window's pipe, with a stand-in process."""

    def make(self, state, lines=()):
        did = []
        acts = {k: (lambda *a, k=k: did.append((k, *a))) for k in ("stop", "talk", "mic")}
        w = desktop.AppWindow(DESK, acts, print)
        w.orb = SimpleNamespace(shown=lambda: state, follow_s=6, since=desktop.time.monotonic(), problem="")
        w.proc = SimpleNamespace(stdout=[json.dumps(m) + "\n" for m in lines], poll=lambda: None)
        return w, did

    def test_only_the_calls_the_page_has(self):
        w, did = self.make("idle", [{"do": "stop"}, {"do": "quit"}, {"mic": False}, {"do": "talk"}])
        w.proc.stdout.insert(1, "a library's print\n")
        w.hear(w.proc)
        self.assertEqual(did, [("stop",), ("mic", False), ("talk",)])

    def test_the_follow_up_time_left_is_sent_as_a_clock_time(self):
        w, _ = self.make("ready")
        w.changed()
        voice = w.out.get_nowait()["voice"]
        self.assertAlmostEqual(voice["until"] / 1000, desktop.time.time() + 6, delta=1)
        w.orb.shown = lambda: "idle"
        w.changed()
        self.assertEqual(w.out.get_nowait()["voice"], {"state": "idle", "until": None, "problem": ""})

    def test_a_window_that_hangs_never_blocks_the_agent(self):
        w, _ = self.make("idle")
        w.out = desktop.queue.Queue(maxsize=2)
        t = threading.Thread(target=lambda: [w.changed() for _ in range(5)], daemon=True)
        t.start()
        t.join(2)
        self.assertFalse(t.is_alive())


class Show(unittest.TestCase):
    """The agent's side of an answer shown while it is read (brief 0050)."""

    CARDS = [{"n": 1, "title": "A", "url": "https://a.example/", "say": "A."}, {"n": 2, "title": "B", "url": "https://b.example/", "say": "B."}]

    def setUp(self):
        self.did, self.keys = [], []
        self.w = desktop.AppWindow(DESK, {"stop": lambda: self.did.append("stop")}, self.did.append)
        self.w.orb = SimpleNamespace(shown=lambda: "speaking", follow_s=6, since=0, problem="", rect=(1, 2, 3), unseen=lambda cur: False)
        self.w.proc = SimpleNamespace(stdout=[], poll=lambda: None)
        self.w.changed = lambda: None

        def esc(action, log):
            self.keys.append("taken")
            return lambda: self.keys.append("free")

        for p in (mock.patch.object(desktop, "esc_once", esc), mock.patch.dict(desktop.os.environ, SHOW="1")):
            p.start()
            self.addCleanup(p.stop)

    def told(self):
        out = []
        while not self.w.out.empty():
            out.append(self.w.out.get_nowait())
        return [(m["show"]["id"], m["show"]["at"]) for m in out if "show" in m]

    def test_the_window_hears_which_card_is_read_and_esc_is_given_back(self):
        at = self.w.show("Q1", self.CARDS)
        at(0)  # said already
        at(1)
        at(0)  # late: never back
        at(2)
        self.assertEqual(self.told(), [("Q1", 0), ("Q1", 1), ("Q1", 2)])
        self.assertEqual(self.keys, ["taken"])
        self.w.hear(SimpleNamespace(stdout=['{"shown": "Q0"}\n']))  # an older answer
        self.assertEqual(self.keys, ["taken"])
        self.w.hear(SimpleNamespace(stdout=['{"shown": "Q1"}\n']))
        self.assertEqual((self.keys, self.w.showing), (["taken", "free"], None))
        at(1)
        self.assertEqual(self.told(), [])

    def test_a_stop_closes_it_once(self):
        at = self.w.show("Q1", self.CARDS)
        self.w.end_show()
        self.w.end_show()
        at(None)
        self.assertEqual(self.told(), [("Q1", 0), ("Q1", None)])
        self.assertEqual(self.keys, ["taken", "free"])

    def test_the_next_answer_takes_its_place(self):
        old, new = self.w.show("Q1", self.CARDS), self.w.show("Q2", self.CARDS)
        old(1)
        old(None)
        new(1)
        self.assertEqual(self.told(), [("Q1", 0), ("Q2", 0), ("Q2", 1)])
        self.assertEqual(self.keys, ["taken", "free", "taken"])

    def test_only_read_over_a_game_a_full_screen_program_or_a_locked_screen_and_with_show_0(self):
        self.w.orb.unseen = lambda cur: cur == "idle"  # orb.py: true for each of those
        self.assertIsNone(self.w.show("Q1", self.CARDS))
        self.w.orb.unseen = lambda cur: False
        with mock.patch.dict(desktop.os.environ, SHOW="0"):
            self.assertIsNone(self.w.show("Q1", self.CARDS))
        self.assertEqual((self.told(), self.keys), ([], []))

    def test_the_window_is_started_before_a_slow_answer_only_where_it_may_show(self):
        with mock.patch.object(self.w, "run", return_value=False) as run:
            self.w.orb.unseen = lambda cur: True
            self.w.warm()
            run.assert_not_called()
            self.w.orb.unseen = lambda cur: False
            self.w.warm()
            run.assert_called_once()
        self.assertEqual((self.told(), self.keys), ([], []))  # hidden: nothing to show, and no key taken

    def test_the_hotkey_opens_a_window_that_was_started_for_an_answer(self):
        with mock.patch.object(self.w, "run", return_value=False), mock.patch.object(desktop.ctypes, "windll", mock.MagicMock(), create=True):
            self.w.warm()
            for _ in range(3):  # impatient: it comes once
                self.w.open("cycle")
            self.assertEqual(self.did_ask(), ["cycle"])
            self.w.hear(SimpleNamespace(stdout=['{"visible": true}\n']))
            self.w.open("cycle")
            self.assertEqual(self.did_ask(), ["cycle"])

    def did_ask(self):
        return [m["do"] for m in iter(lambda: self.w.out.get_nowait() if not self.w.out.empty() else None, None) if "do" in m]

    def test_esc_is_not_kept_when_the_window_dies(self):
        self.w.show("Q1", self.CARDS)
        self.w.hear(self.w.proc)
        self.assertEqual((self.keys, self.w.showing), (["taken", "free"], None))

    def test_no_window_no_harm(self):
        with mock.patch.object(self.w, "run", side_effect=OSError("no disk")):
            self.assertIsNone(self.w.show("Q1", self.CARDS))
        self.assertEqual(self.keys, [])


class ShowWindow(unittest.TestCase):
    """The window's side of it, with Windows played by a stand-in: hwnd 7 is ours, 9 is the program in front."""

    def setUp(self):
        with mock.patch.object(appwindow.ctypes, "WinDLL", mock.MagicMock(), create=True):
            self.app = app = appwindow.App(DESK, orb=(1700, 800, 190))
        self.seen, self.front, self.big = False, 9, False
        app.hwnd, app.loaded_at, app.ready, app.mode = 7, appwindow.time.time(), True, "compact"
        app.spots = {"compact": [10, 20, 410, 660, 0], "full": [0, 0, 1280, 800, 1]}
        app.u.GetForegroundWindow = lambda: self.front
        app.u.IsWindowVisible = lambda h: self.seen
        app.u.IsIconic = lambda h: False
        app.u.GetDpiForSystem = lambda: 96
        app.work = lambda rect=None: (0, 0, 1920, 1032)
        app.keep = lambda: self.did.append("keep")
        self.did, self.told, self.events = [], [], []

        def put(rect, show=4, flags=0):
            self.seen = True
            self.did.append((tuple(rect), show))

        def hide(h, how):
            self.seen = False
            self.did.append(("hide", how))

        app.put, app.over, app.u.ShowWindow = put, lambda: self.did.append("over"), hide
        app.event = lambda name, d: self.events.append((d["id"], d["at"]))
        for p in (mock.patch.object(appwindow, "tell", lambda **m: self.told.append(m)), mock.patch.object(desktop, "frame", lambda *a: None), mock.patch.object(desktop, "light_theme", lambda *a: False)):
            p.start()
            self.addCleanup(p.stop)

    def show(self, at, id="Q1"):
        self.app.shows({"id": id, "cards": [1, 2], "at": at}, [1700, 800, 190])

    def test_beside_the_orb_without_the_keyboard_then_hidden_again(self):
        self.show(0)
        rect, how = self.did[1]
        self.assertEqual((self.did[0], how, self.did[2]), ("keep", 4, "over"))  # 4: shown, not activated
        self.assertEqual((rect[2] - rect[0], rect[3] - rect[1], rect[3]), (1000, 660, 1020))  # at the bottom
        self.assertLess(rect[2], 1700 + 95)  # the orb stays free
        self.show(1)
        self.assertEqual(len(self.did), 3)  # stays where it is
        self.show(None)
        self.assertEqual(self.did[3:], [("hide", 0)])
        self.assertEqual(self.events, [("Q1", 0), ("Q1", 1), ("Q1", None)])
        self.assertEqual(self.told, [{"visible": True}, {"shown": "Q1"}, {"visible": False}])
        self.app.u.SetForegroundWindow.assert_not_called()

    def test_an_app_that_was_open_goes_back_to_its_place_behind_the_other(self):
        self.seen = True
        self.show(0)
        self.show(None)
        self.assertEqual(self.did[-1], ((10, 20, 410, 660), 4))
        after = self.app.u.SetWindowPos.call_args[0]
        self.assertEqual((after[0], after[1].value), (7, 9))
        self.app.mode = "full"  # maximized
        self.show(0)
        self.show(None)
        self.assertEqual(self.did[-1], ((0, 0, 1280, 800), 7))  # 7: on the taskbar

    def test_the_full_app_in_front_stays_as_it_is(self):
        self.seen, self.front, self.app.mode = True, 7, "full"
        self.show(0)
        self.show(None)
        self.assertEqual((self.did, self.events), ([], [("Q1", 0), ("Q1", None)]))

    def test_a_page_that_comes_late_gets_the_card_being_read(self):
        self.app.ready = False
        self.show(0)
        self.show(1)
        self.assertEqual((self.did, self.events), ([], []))
        self.app.win = SimpleNamespace(get_current_url=lambda: DESK, run_js=lambda js: None)
        self.app.loaded()
        self.assertEqual(self.events, [("Q1", 1)])
        self.assertEqual(self.did[-1], "over")

    def test_all_read_it_stays_a_while_and_as_long_as_the_mouse_is_on_it(self):
        mouse = [True]
        self.app.pointed = lambda: mouse[0]
        with mock.patch.object(appwindow, "SHOW_S", 0.1):
            self.show(2)
            appwindow.time.sleep(0.5)
            self.assertEqual(self.events, [("Q1", 2)])
            mouse[0] = False
            appwindow.time.sleep(0.5)
        self.assertEqual(self.events, [("Q1", 2), ("Q1", None)])
        self.assertFalse(self.seen)

    def test_the_next_answer_is_not_closed_by_the_clock_of_the_last(self):
        self.app.pointed = lambda: False
        with mock.patch.object(appwindow, "SHOW_S", 0.1):
            self.show(2)
            self.show(0, "Q2")
            appwindow.time.sleep(0.5)
        self.assertEqual(self.events, [("Q1", 2), ("Q2", 0)])
        self.assertTrue(self.seen)

    def test_the_hotkey_during_it_brings_the_app_and_a_question_stays_open_after_it(self):
        self.show(0)
        self.assertEqual(appwindow.after_hotkey(self.app.mode, self.app.visible(), False), "compact")  # it was hidden
        self.app.to("compact")
        self.assertEqual(self.did.count("keep"), 1)  # the show's place is never the app's own
        self.assertEqual(self.did[-1], ((10, 20, 410, 660), 1))
        self.assertIn({"shown": "Q1"}, self.told)
        self.seen = False
        self.show(0, "Q2")
        self.app.notify()
        self.show(None, "Q2")
        self.assertTrue(self.seen)


@unittest.skipUnless(sys.platform == "win32", "Windows only")
class Esc(unittest.TestCase):
    def test_taken_only_until_it_is_given_back(self):
        """RegisterHotKey itself says who holds the key; nothing is pressed."""
        u = desktop.ctypes.WinDLL("user32")
        said = []
        for _ in range(3):
            release = desktop.esc_once(lambda: said.append("esc"), said.append)
            for _ in range(100):  # until its thread has it: asked only now and then, as asking holds the key too
                desktop.time.sleep(0.02)
                if not u.RegisterHotKey(None, 9, 0x4000, 0x1B):
                    break
                u.UnregisterHotKey(None, 9)
            else:
                self.fail("Esc was not taken")
            release()
            self.assertTrue(u.RegisterHotKey(None, 9, 0x4000, 0x1B))
            u.UnregisterHotKey(None, 9)
        self.assertEqual(said, [])

    def test_nothing_is_told_to_quit_when_another_program_holds_it(self):
        u, said = desktop.ctypes.WinDLL("user32"), []
        self.assertTrue(u.RegisterHotKey(None, 9, 0x4000, 0x1B))
        try:
            with mock.patch.object(desktop.ctypes.windll.user32, "PostThreadMessageW") as post:
                desktop.esc_once(lambda: said.append("esc"), lambda m: None)()
            post.assert_not_called()
        finally:
            u.UnregisterHotKey(None, 9)
        self.assertEqual(said, [])


if __name__ == "__main__":
    unittest.main()
