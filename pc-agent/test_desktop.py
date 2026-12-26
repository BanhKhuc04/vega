import json
import re
import sys
import threading
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

import appwindow
import cards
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
        app.cards = mock.Mock()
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
        # shortcut: `panel` is only checked once the page has it (design-lead's half of brief 0053)
        self.assertEqual(set(re.findall(r"^  (\w+)\??\(", body[:body.index("\n}")], re.M)), {*appwindow.CALLS, *cards.Cards.CALLS, "solid"} - {"panel"} | set(re.findall(r"^  (panel)\??\(", body, re.M)))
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

    def test_its_loudness_is_sent_while_a_hidden_app_shows_cards(self):
        del self.w.changed  # the real one
        self.w.live = mock.Mock()
        self.w.orb.shown = lambda: "speaking"
        self.w.changed()
        self.w.live.set.assert_not_called()
        self.w.show("Q1", self.CARDS)
        self.w.live.set.assert_called()

    def test_a_game_that_starts_meanwhile_sends_the_cards_away(self):
        self.w.show("Q1", self.CARDS)
        self.w.orb.unseen = lambda cur: True
        for _ in range(200):
            if self.w.showing is None:
                break
            desktop.time.sleep(0.01)
        self.assertEqual((self.told(), self.keys), ([("Q1", 0), ("Q1", None)], ["taken", "free"]))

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

    def test_the_window_is_started_as_the_owner_begins_to_speak(self):
        del self.w.changed
        self.w.proc = None
        with mock.patch.object(self.w, "warm") as warm:
            for state in ("idle", "listening"):
                self.w.orb.shown = lambda state=state: state
                self.w.changed()
            for _ in range(100):
                if warm.called:
                    break
                desktop.time.sleep(0.01)
            self.w.started = desktop.time.monotonic()  # it is coming, or has just died
            self.w.changed()
            desktop.time.sleep(0.05)
            warm.assert_called_once()

    def test_the_orb_hears_what_leaves_it_and_comes_home(self):
        moves = []
        self.w.orb.leaves, self.w.orb.home = (lambda s: moves.append(("leave", s))), (lambda s: moves.append(("home", s)))
        self.w.hear(SimpleNamespace(stdout=['{"orb": "leave", "s": 0.12}\n', '{"orb": "home", "s": 0.28}\n']))
        self.assertEqual(moves, [("leave", 0.12), ("home", 0.28)])

    def test_esc_is_not_kept_when_the_window_dies(self):
        self.w.show("Q1", self.CARDS)
        self.w.hear(self.w.proc)
        self.assertEqual((self.keys, self.w.showing), (["taken", "free"], None))

    def test_no_window_no_harm(self):
        with mock.patch.object(self.w, "run", side_effect=OSError("no disk")):
            self.assertIsNone(self.w.show("Q1", self.CARDS))
        self.assertEqual(self.keys, [])


VOICE = {"state": "off", "until": None, "problem": ""}  # what the page hears first


class CardsWindow(unittest.TestCase):
    """The window's side of it, with Windows played by a stand-in: 7 is the cards' window, 5 the app's, 9 the program in front."""

    ORB = [1660, 772, 240]  # its middle at (1780, 892)
    RUNG_S = cards.RUNG_S

    def setUp(self):
        with mock.patch.object(appwindow.ctypes, "WinDLL", mock.MagicMock(), create=True):
            self.app = app = appwindow.App(DESK, orb=self.ORB)
        self.c, u = app.cards, app.u
        app.hwnd, self.c.hwnd, self.c.ready, self.c.loaded_at = 5, 7, True, appwindow.time.time()
        self.front, self.mouse, self.styles, self.placed, self.events, self.told, self.hid = 9, [0, 0], [], [], [], [], []
        self.where = (0, 0, 800, 600)  # the program in front
        u.GetForegroundWindow = lambda: self.front
        u.SetForegroundWindow = lambda h: setattr(self, "front", h.value)
        u.GetDpiForSystem = lambda: 96
        u.FindWindowW = lambda name, title: {"vega-orb": 11}[name]
        u.GetSystemMetrics = lambda n: {76: -1280}[n]  # another screen on the left
        u.ShowWindow = lambda h, how: self.hid.append((h, how))

        def cursor(p):
            p._obj.x, p._obj.y = self.mouse
            return 1

        def rect(h, r):
            r._obj.left, r._obj.top, r._obj.right, r._obj.bottom = self.where
            return 1

        u.GetCursorPos, u.GetWindowRect = cursor, rect
        app.work = lambda r=None: (1920, 0, 3200, 984) if r and r[0] >= 1920 else (0, 0, 1920, 1032)
        app.place = lambda h, r, show=4: self.placed.append((h, r))
        self.c.style = lambda on, off=0: self.styles.append("app" if on else "cards")  # who gets the mouse
        self.c.win = "cards"
        self.goes, self.lit = [], []
        app.event = lambda name, d, win: self.goes.append(d) if name == "vega:leaving" else self.lit.append(d) if name == "vega:panel-lit" else self.events.append((d["id"], d["at"], d.get("orb")) if name == "vega:show" else d if name in ("vega:voice", "vega:level") else name)
        self.moves, self.later = [], []  # what the orb is told; what waits
        self.c.tell = lambda **m: self.moves.append((m["orb"], m["s"])) if "orb" in m else self.told.append(m)
        self.c.soon = lambda s, action: action() if s == cards.GATHER_S else self.later.append((s, action))
        self.c.busy = lambda: False
        self.sent = []
        self.c.send, send = lambda name, d: (self.sent.append((name, d)), send(name, d)) if name != "vega:show" else send(name, d), self.c.send
        self.c.away_s = lambda: self.away
        self.away = 0
        u.SetWindowDisplayAffinity = lambda h, how: self.affinity.append((h, how)) or 1
        self.affinity = []
        for k, v in dict(STAY_S=0.15, GONE_S=0.05, RUNG_S=0.2, TICK_S=0.005, SLOW_S=0.005).items():
            p = mock.patch.object(cards, k, v)
            p.start()
            self.addCleanup(p.stop)
        self.addCleanup(self.c.close)

    def show(self, at, id="Q1"):
        self.c.shows({"id": id, "cards": [1, 2], "at": at})

    def until(self, f):
        for _ in range(300):
            if f():
                return
            appwindow.time.sleep(0.005)
        self.fail("never")

    def test_round_the_orb_without_the_keyboard_then_gone_after_the_way_back(self):
        self.show(0)
        self.assertEqual(self.placed, [(7, (904, 356, 1904, 1016))])
        self.assertEqual(self.app.u.SetWindowPos.call_args[0][-1] & 0x10, 0x10)  # not activated
        self.assertEqual(self.app.u.SetWindowPos.call_args[0][1].value, 11)  # right behind the orb
        self.show(1)
        self.show(None)
        orb = {"x": 876, "y": 536, "r": 72}
        self.assertEqual(self.events, [VOICE, ("Q1", 0, orb), ("Q1", 1, orb), ("Q1", None, orb)])
        self.assertEqual((self.told, len(self.placed), self.hid), ([{"shown": "Q1"}], 1, []))
        self.until(lambda: self.hid == [(7, 0)])
        self.assertEqual(self.front, 9)

    def test_the_page_hears_the_voice_only_while_it_shows(self):
        self.c.hear("vega:level", 0.1)
        self.app.voice = {"state": "speaking"}
        self.show(0)
        self.c.hear("vega:level", 0.5)
        self.show(None)
        self.c.hear("vega:level", 0.9)
        self.assertEqual([e for e in self.events if not isinstance(e, tuple)], [{"state": "speaking"}, 0.5])

    def test_they_go_back_into_the_orb_where_it_was_dragged_to(self):
        self.show(0)
        self.app.orb = [1360, 772, 240]
        self.show(None)
        self.assertEqual(self.events[-1], ("Q1", None, {"x": 576, "y": 536, "r": 72}))

    def test_on_the_monitor_of_the_program_in_front(self):
        self.where = (2000, 50, 3000, 900)
        self.show(0)
        self.assertEqual(self.placed, [(7, (2200, 324, 3200, 984))])
        self.assertEqual(self.events, [VOICE, ("Q1", 0, None)])  # the orb is on the other one

    def test_the_mouse_is_the_pages_only_on_the_cards(self):
        self.show(0)
        self.c.solid([[208, 0, 560, 400]], 2)
        self.c.solid([[0, 0, 1000, 660]], 1)  # an older call that comes late
        self.mouse[:] = 904 + 300, 356 + 100
        self.until(lambda: self.styles == ["cards"])
        self.mouse[:] = 904 + 100, 356 + 100
        self.until(lambda: self.styles == ["cards", "app"])
        self.mouse[:] = 904 + 300, 356 + 100
        self.until(lambda: len(self.styles) == 3)
        self.show(None)
        self.assertEqual(self.styles[-1], "app")  # nothing stays in the way

    def test_a_click_that_takes_the_keyboard_gives_it_back(self):
        self.show(0)
        appwindow.time.sleep(0.05)
        self.front = 7
        self.until(lambda: self.front == 9)

    def test_all_read_it_stays_a_while_and_as_long_as_the_mouse_is_on_it(self):
        self.show(0)
        self.c.solid([[0, 0, 1000, 660]], 1)
        self.mouse[:] = 1000, 500
        self.show(2)
        appwindow.time.sleep(0.4)
        self.assertIsNotNone(self.c.show)
        self.mouse[:] = 0, 0
        self.until(lambda: self.told == [{"shown": "Q1"}] and self.hid)

    def test_the_next_answer_is_not_closed_by_the_clock_of_the_last(self):
        self.show(2)
        self.show(0, "Q2")
        appwindow.time.sleep(0.4)
        self.assertEqual((self.c.show["id"], self.told, self.hid), ("Q2", [], []))

    def test_a_page_that_comes_late_gets_the_card_being_read_and_one_that_cannot_float_nothing(self):
        self.c.ready = False
        self.c.win = mock.Mock()
        self.show(0)
        self.show(1)
        self.assertEqual((self.placed, self.events), ([], []))
        self.c.win.evaluate_js.return_value = False
        self.c.loaded()
        self.assertEqual(self.placed, [])
        self.c.win.evaluate_js.return_value = True
        self.c.loaded()
        self.assertEqual([e[:2] for e in self.events[1:]], [("Q1", 1)])

    DAY, REMIND = {"kind": "day", "title": "Hôm nay", "items": []}, {"kind": "remind", "id": 3, "text": "x", "at": "09:00"}

    def panel(self, what, id="P1", stay=0.15):
        self.c.panels({"id": id, "panel": what, **({"stay": stay} if stay else {})})

    def names(self):
        return [(n, d["items"] if n == "vega:timers" else d["panel"] and d["panel"]["kind"]) for n, d in self.sent]

    def test_a_panel_by_the_orb_kept_out_of_shared_screens_then_gone(self):
        self.where = (2000, 50, 3000, 900)  # the program in front is on the other screen
        self.panel(self.DAY)
        self.assertEqual((self.placed, self.affinity), ([(7, (904, 356, 1904, 1016))], [(7, 0x11)]))
        self.assertEqual(self.sent, [("vega:panel", {"id": "P1", "panel": self.DAY})])
        self.until(lambda: self.hid == [(7, 0)])
        self.assertEqual((self.names()[-1], self.told, self.affinity[-1]), (("vega:panel", None), [{"up": "P1"}, {"shown": "P1"}], (7, 0)))

    def test_it_tells_when_it_goes_and_the_mouse_holds_it(self):
        self.panel(self.DAY, stay=0.3)
        self.until(lambda: self.goes)
        self.assertEqual(self.goes[0]["kept"], False)
        self.assertTrue(200 < self.goes[0]["ms"] <= 300)
        self.c.solid([[0, 0, 1000, 660]], 1)
        self.mouse[:] = [1000, 500]
        self.until(lambda: len(self.goes) == 2)
        appwindow.time.sleep(0.4)
        self.assertTrue(self.c.panel)
        self.mouse[:] = [0, 0]
        self.until(lambda: not self.c.panel)
        self.assertEqual([d["ms"] and d["ms"] > 200 for d in self.goes], [True, None, True])  # its whole time again

    def test_a_click_keeps_it_and_another_lets_it_go(self):
        self.panel({"kind": "music", "title": "a"})
        self.c.act("keep")
        appwindow.time.sleep(0.3)
        self.assertEqual(self.goes[-1], {"ms": None, "kept": True})
        self.panel({"kind": "music", "title": "b"}, "P2")  # the next song on the same card
        appwindow.time.sleep(0.3)
        self.assertEqual((self.c.panel["id"], self.goes[-1]), ("P2", {"ms": None, "kept": True}))
        self.panel(self.DAY, "P3", 0.2)  # another panel is not kept
        self.until(lambda: not self.c.panel)
        self.assertEqual(self.goes[-1]["kept"], False)
        self.panel(self.DAY, "P4")
        self.c.act("keep")
        self.c.act("keep")
        self.until(lambda: not self.c.panel)
        self.assertNotIn({"act": "keep", "id": "P4"}, self.told)

    def test_it_leaves_the_place_of_the_mouse_or_the_text_cursor_free(self):
        self.mouse[:] = [1000, 500]
        self.panel(self.DAY, stay=60)
        self.assertEqual([r for _, r in self.placed], [(904, 36, 1904, 1016)])  # taller: there is room over the mouse
        self.assertEqual(self.sent[-1][1]["avoid"], [96 - 24, 464 - 24, 48, 48])
        self.panel({"kind": "day", "title": "x"}, stay=None)  # it stays where it stands
        self.assertNotIn("avoid", self.sent[-1][1])

        def typing(thread, info):
            info._obj.typing, info._obj.caret.left, info._obj.caret.top, info._obj.caret.bottom = 9, 10, 20, 36
            return 1

        def screen(h, p):
            p._obj.x, p._obj.y = p._obj.x + 1200, p._obj.y + 600
            return 1

        self.app.u.GetGUIThreadInfo, self.app.u.ClientToScreen = typing, screen
        self.panel(self.DAY, "P2", 60)
        self.assertEqual(self.sent[-1][1]["avoid"], [1210 - 904 - 120, 620 - 36 - 28, 240, 72])
        self.assertEqual(len(self.placed), 1)  # in the place of the other: the window stays as it is
        self.c.close()
        self.c.counts([1])
        self.until(lambda: self.placed[-1][1] == (904, 356, 1904, 1016))

    def test_what_vegas_speaks_about_lights_up_once_it_is_there(self):
        self.c.soon = lambda s, action: self.later.append((s, action))
        self.panel(self.DAY, stay=60)
        self.c.light({"id": "P1", "lit": [0]})
        self.assertEqual(self.lit, [])
        self.later.pop()[1]()
        self.c.light({"id": "P0", "lit": [1]})
        self.c.light({"id": "P1", "lit": None})
        self.assertEqual(self.lit, [{"id": "P1", "lit": [0]}, {"id": "P1", "lit": None}])

    def test_a_public_panel_may_be_shared(self):
        self.panel({"kind": "weather"})
        self.assertEqual(self.affinity, [])

    def test_it_waits_for_the_last_word_and_a_reminder_for_the_owner(self):
        self.app.voice = {"state": "speaking"}
        self.panel(self.DAY)
        appwindow.time.sleep(0.4)
        self.assertTrue(self.c.panel)
        self.app.voice, self.away = VOICE, 600
        self.until(lambda: not self.c.panel)
        self.panel(self.REMIND, "P2")
        appwindow.time.sleep(0.4)
        self.assertTrue(self.c.panel)
        self.away = 0
        self.until(lambda: not self.c.panel)

    def test_its_words_change_without_more_time_and_only_while_it_stands(self):
        self.panel({"kind": "music", "pos_s": 1})
        self.panel({"kind": "music", "pos_s": 2}, stay=None)
        self.panel({"kind": "music"}, "P0", None)
        self.assertEqual((len(self.sent), self.c.panel["stay"], self.told), (2, 0.15, [{"up": "P1"}]))

    def test_an_answers_cards_take_its_place_and_the_ring_stays(self):
        self.c.counts([1])
        self.panel(self.DAY)
        self.where = (2000, 50, 3000, 900)
        self.show(0)
        self.assertEqual((self.c.panel, self.placed[-1][1]), (None, (2200, 324, 3200, 984)))
        self.panel(self.DAY, "P2")  # sent before the agent knew
        self.assertIsNone(self.c.panel)
        self.show(None)
        self.until(lambda: self.placed[-1][1] == (904, 356, 1904, 1016))  # back to the orb with the ring
        self.assertEqual((self.names()[-1], self.hid), (("vega:timers", [1]), []))

    def test_the_ring_follows_the_orb_and_has_a_moment_at_the_end(self):
        self.c.counts([1])
        self.app.orb = [1360, 772, 240]
        self.c.counts([1])
        self.assertEqual([r for _, r in self.placed], [(904, 356, 1904, 1016), (604, 356, 1604, 1016)])
        self.c.counts([])
        self.assertEqual(self.names()[-1], ("vega:timers", []))
        appwindow.time.sleep(0.1)
        self.assertEqual(self.hid, [])
        self.until(lambda: self.hid)
        self.assertFalse(self.c.following)

    def test_a_page_that_is_loaded_again_gets_the_panel_and_the_ring(self):
        self.c.counts([1])
        self.panel(self.DAY, stay=60)
        self.c.win = mock.Mock()
        self.sent.clear()
        self.c.loaded()
        self.assertEqual(self.names(), [("vega:panel", "day"), ("vega:timers", [1])])
        self.assertEqual(self.told, [{"up": "P1"}])

    def test_the_buttons(self):
        self.panel(self.REMIND, stay=60)
        self.c.act("format_c")
        self.c.act("timer_stop", 9)
        self.assertTrue(self.c.panel)
        self.c.act("snooze")
        self.assertEqual(self.told, [{"up": "P1"}, {"act": "timer_stop", "id": 9}, {"act": "snooze", "id": "P1"}, {"shown": "P1"}])

    def test_the_orb_gathers_before_a_panel_and_swells_when_it_is_back(self):
        self.c.soon = lambda s, action: self.later.append((s, action))
        self.panel(self.DAY, stay=60)
        self.assertEqual((self.moves, self.sent), ([("leave", 0.12)], []))
        self.panel({"kind": "day", "title": "x"}, stay=None)  # its words change while it waits
        self.assertEqual(self.sent, [])
        self.later.pop()[1]()
        self.assertEqual([d["panel"]["title"] for _, d in self.sent], ["x"])
        self.panel({"kind": "weather"}, "P2", 60)  # in its place: nothing leaves, nothing comes home
        self.assertEqual((self.names()[1:], self.told), ([("vega:panel", "weather")], [{"up": "P1"}, {"up": "P2"}]))
        self.assertEqual(len(self.moves), 1)
        self.c.close()
        self.assertEqual((self.names()[-1], self.moves[1:]), (("vega:panel", None), [("home", 0.28)]))
        self.show(0)
        self.show(0, "Q2")
        self.show(None, "Q2")
        self.assertEqual(self.moves[2:], [("leave", 0), ("home", 0.28)])

    def test_closed_before_it_has_left_nothing_comes(self):
        self.c.soon = lambda s, action: self.later.append((s, action))
        self.panel(self.DAY)
        self.c.close()
        self.later.pop()[1]()
        self.assertEqual((self.sent, self.told, self.moves), ([], [{"shown": "P1"}], [("leave", 0.12)]))

    def test_after_done_and_snooze_the_page_answers_on_the_panel_and_has_the_time(self):
        with mock.patch.dict(cards.ANSWERED_S, done=0.4):
            self.panel(self.REMIND, stay=60)
            at = appwindow.time.monotonic()
            self.c.act("done")
            self.assertEqual((len(self.sent), self.moves[1:]), (1, [("home", 0.4)]))  # no word to close: the page does it
            self.until(lambda: self.hid)
            self.assertGreater(appwindow.time.monotonic() - at, 0.4 - cards.HOME_S + cards.GONE_S)

    def test_a_timer_that_has_run_out_shines_its_six_seconds(self):
        self.assertGreaterEqual(self.RUNG_S, 6.5)
        self.c.counts([1])
        at = appwindow.time.monotonic()
        self.c.counts([])
        self.until(lambda: self.hid)
        self.assertGreaterEqual(appwindow.time.monotonic() - at, cards.RUNG_S)
        self.hid.clear()
        self.c.counts([1])
        self.c.counts([], rung=False)  # a game: at once
        self.assertLess(self.c.leave - appwindow.time.monotonic(), cards.RUNG_S / 2)

    def test_the_first_panel_is_rehearsed_where_nobody_sees_it(self):
        self.c.win, self.c.ready, self.c.loaded_at = mock.Mock(), False, appwindow.time.time()
        glass = self.app.u.SetLayeredWindowAttributes
        self.c.loaded()
        glass.assert_called_once_with(7, 0, 0, 2)  # wholly transparent, before it is placed
        self.assertEqual(self.names(), [("vega:panel", "weather")])
        self.assertEqual(self.placed, [(7, (-2380, 356, -1380, 1016))])  # and off every screen
        self.panel(self.DAY)  # wanted meanwhile: it waits
        self.assertEqual((len(self.sent), self.told, self.moves), (1, [], []))
        while self.later:
            self.later.pop()[1]()
        self.assertEqual((self.names()[1:], self.hid), ([("vega:panel", None), ("vega:panel", "day")], [(7, 0)]))
        self.assertEqual((glass.call_args[0][2], self.told), (255, [{"up": "P1"}]))
        self.c.close()
        self.c.busy, self.c.ready = lambda: True, False  # over a full-screen program: not even that
        self.sent.clear()
        self.c.loaded()
        self.assertEqual((self.sent, self.c.ready), ([], True))

    def test_opening_the_app_sends_them_away_and_a_question_does_not(self):
        self.app.keep = lambda: None
        self.app.u.IsWindowVisible = lambda h: False
        with mock.patch.object(appwindow, "tell"), mock.patch.object(desktop, "frame"), mock.patch.object(desktop, "light_theme", return_value=True):
            self.show(0)
            self.app.to("compact", quiet=True)
            self.assertEqual(self.told, [])
            self.app.u.SetForegroundWindow = mock.Mock()
            self.app.to("compact")
        self.assertEqual(self.told, [{"shown": "Q1"}])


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
