import json
import re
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
        for ok in (DESK, "https://vega.example.ts.net/desk.html?x#y", "https://vega.example.ts.net/admin.html#settings", "data:text/html;charset=utf-8;base64,xx", "about:blank"):
            self.assertTrue(appwindow.allowed(ok, DESK), ok)
        for bad in ("https://example.com/", "http://vega.example.ts.net/desk.html", "https://vega.example.ts.net:8443/", "https://vega.example.ts.net.evil.com/",
                    "https://vega.example.ts.net@evil.com/", "https://evil.com/admin.html", "https://vega.example.ts.net/", "https://vega.example.ts.net/index.html", "file:///C:/x.html", "data:image/svg+xml,x", "javascript:1", ""):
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
        self.assertEqual(appwindow.after_hotkey("full", visible=False, front=False, settings=True), "full")  # the settings have no small size

    def window(self, loaded=True):
        with mock.patch.object(appwindow.ctypes, "WinDLL", mock.MagicMock(), create=True):  # so it runs on Linux too
            app = appwindow.App(DESK)
        app.did, app.loaded_at = [], 1 if loaded else None
        app.to = lambda mode, quiet=False: app.did.append(mode)
        app.win = SimpleNamespace(load_url=app.did.append)
        return app

    def test_the_settings_open_in_this_window_and_the_x_leaves_them(self):
        app, admin = self.window(), "https://vega.example.ts.net/admin.html"
        app.settings()
        self.assertEqual(app.did, ["full", admin + "#settings"])
        app.page = admin + "#config"  # the owner went on to another part of it
        app.settings()
        self.assertEqual(app.did[2:], ["full"])  # brought forward as it was
        self.assertEqual(app.first(), "full")  # hidden with the hotkey: comes back as it was
        app.close()
        self.assertEqual(app.did[3:], [None, DESK])
        self.assertEqual(app.first(), "compact")
        app.close()
        self.assertEqual(app.did[5:], [None])  # the app itself stays loaded

    def test_the_settings_asked_for_before_the_pi_answers(self):
        app = self.window(loaded=False)
        app.settings()
        self.assertEqual(app.did, ["full"])
        with mock.patch.object(appwindow, "probe", return_value=None):
            app.connect()
        self.assertEqual(app.did[1:], ["https://vega.example.ts.net/admin.html#settings"])

    def test_the_old_dashboard_opens_nowhere(self):
        app = self.window()
        with mock.patch.object(appwindow.webbrowser, "open") as browser:
            for uri, stopped in (("https://vega.example.ts.net/", True), ("https://vega.example.ts.net/admin.html", False), ("https://example.com/x", True)):
                args = SimpleNamespace(Uri=uri, Cancel=False)
                app.starting(None, args)
                self.assertEqual(args.Cancel, stopped, uri)
        browser.assert_called_once_with("https://example.com/x")
        self.assertTrue(app.at_settings())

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
        self.assertEqual(set(re.findall(r"^  (\w+)\(", body[:body.index("\n}")], re.M)), set(appwindow.CALLS))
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


if __name__ == "__main__":
    unittest.main()
