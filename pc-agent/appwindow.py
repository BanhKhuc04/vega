"""The VEGAS app's window (brief 0048): /desk.html from the Pi in WebView2, small by the tray or full, in its own process.
Cài đặt is one of its screens: VEGAS has only one window.

desktop.py starts it on the first Ctrl+Alt+V and keeps it, hidden, so the next one is instant. The two talk in JSON lines
over this process's stdin and stdout:

    agent -> window   {"do": "cycle" | "show" | "today" | "settings" | "quit"}   {"voice": {"state", "until", "problem"}}   {"level": 0..1}   {"enrol": a step (enrol.py)}
                      {"show": {"id", "cards", "at"}, "orb"}: an answer shown while it is read (brief 0050); "at": the card being read, their number when all are, null to close
    window -> agent   {"do": "stop" | "talk" | "enrol" | "forget"}   {"mic": true | false}   {"visible": true | false}   {"shown": id}: closed here

The page gets `window.vegaDesk` (dashboard/src/desk/bridge.ts), so nothing but that page may ever load here: a link
that leaves the Pi's address opens in the normal browser instead, and one to the old dashboard does nothing. While the Pi does not answer, offline.html is shown.
"""

import ctypes
import json
import os
import sys
import threading
import time
import urllib.request
import webbrowser
from ctypes import wintypes
from urllib.parse import urljoin, urlsplit

import desktop
from tokens import DARK, LIGHT

SIZES = {"compact": (400, 640), "full": (1280, 800), "show": (1000, 660)}  # logical px, until the owner makes them another size
SPOTS = os.path.join(desktop.STORE, "desk.json")
SHOW_S = 8  # an answer's cards stay this long after the last word, longer while the mouse is on them
RETRY = 10  # seconds between two tries to reach the Pi
STALE = 6 * 3600  # a page loaded this long ago is loaded again when the window opens: the Pi may have a newer one
MARK = b'name="vega-page" content="desk"'  # in desk.html: a Pi without it answers with the dashboard instead
LOST = f"Pi 4 mất liên lạc. Em thử lại mỗi {RETRY} giây."
OLD = "Pi 4 chưa có màn này. Sếp cập nhật Pi rồi em tự mở."
CALLS = ("voice", "stop", "talk", "mic", "back", "full", "notify", "enrolled", "enrol", "forget")
BRIDGE = """(() => {
  const api = window.pywebview.api;
  window.vegaDesk = Object.freeze({ version: 1, talkKey: %s, ...Object.fromEntries(%s.map((n) => [n, (...a) => api[n](...a)])) });
  window.dispatchEvent(new Event('vega:desk'));
})()"""


def origin(url):
    u = urlsplit(url)
    return u.scheme, u.hostname, u.port


def allowed(uri, home):
    """May the window go to `uri`? Only the Pi's app, and offline.html (set as a string: data: or about:blank)."""
    return origin(uri) == origin(home) and urlsplit(uri).path == urlsplit(home).path or uri.startswith("data:text/html") or uri == "about:blank"


def probe(url, timeout=5):
    """None when the Pi serves the app's page, else what to tell the owner."""
    try:
        with urllib.request.urlopen(url, timeout=timeout) as r:  # noqa: S310 (the address comes from MQTT_URL)
            return None if MARK in r.read(4096) else OLD
    except (OSError, ValueError):
        return LOST


def after_hotkey(mode, visible, front):
    """Ctrl+Alt+V: small, then full, then hidden (None); a window behind others comes forward first."""
    if not visible:
        return "compact"
    if not front:
        return mode
    return "full" if mode == "compact" else None


def after_esc(mode):
    return "compact" if mode == "full" else None


def fit(rect, work):
    """`rect` (left, top, right, bottom) moved, and if needed shrunk, into the work area."""
    w, h = min(rect[2] - rect[0], work[2] - work[0]), min(rect[3] - rect[1], work[3] - work[1])
    x, y = min(max(rect[0], work[0]), work[2] - w), min(max(rect[1], work[1]), work[3] - h)
    return x, y, x + w, y + h


def first_spot(mode, work, scale, orb=None):
    """Where a size opens the first time: small above the tray, beside the orb (left, top, side) when that sits there; full
    in the middle."""
    w, h = (round(v * scale) for v in SIZES[mode])
    gap = round(12 * scale)
    if mode == "full":
        x, y = (work[0] + work[2] - w) // 2, (work[1] + work[3] - h) // 2
    else:
        x, y = work[2] - w - gap, work[3] - h - gap
        if orb and orb[0] < work[2] and orb[0] + orb[2] > x and orb[1] + orb[2] > y:
            x = max(work[0], orb[0] + orb[2] // 6 - w)  # over the edge of its glow, not over its ring
    return fit((x, y, x + w, y + h), work)


class Placement(ctypes.Structure):
    _fields_ = [("length", wintypes.UINT), ("flags", wintypes.UINT), ("show", wintypes.UINT),
                ("min", wintypes.POINT), ("max", wintypes.POINT), ("normal", wintypes.RECT)]


class MonitorInfo(ctypes.Structure):
    _fields_ = [("size", wintypes.DWORD), ("monitor", wintypes.RECT), ("work", wintypes.RECT), ("flags", wintypes.DWORD)]


def tell(**msg):
    print(json.dumps(msg), flush=True)  # ASCII: safe whatever the pipe's code page


class Bridge:
    """What the page may call. pywebview shows it every name without a leading underscore, so nothing else is public."""

    def __init__(self, app):
        self._app = app

    def voice(self):
        return self._app.voice

    def stop(self):
        tell(do="stop")

    def talk(self):
        tell(do="talk")

    def mic(self, on):
        tell(mic=bool(on))

    def enrolled(self):
        return self._app.enrol

    def enrol(self):
        tell(do="enrol")

    def forget(self):
        tell(do="forget")

    def back(self):
        self._app.to(after_esc(self._app.mode))

    def full(self):
        self._app.to("full")

    def notify(self):
        self._app.notify()


class App:
    def __init__(self, url, orb=None, talkKey=""):
        self.url, self.orb, self.talk_key = url, orb, talkKey
        self.page = url  # what is loaded next, with the screen someone asked for meanwhile
        self.mode, self.quitting = "compact", False
        self.voice = {"state": "off", "until": None, "problem": ""}
        self.enrol = {"on": False, "at": None}  # recording the owner's voice: the last step
        self.loaded_at = None  # when the Pi's page was loaded; None: offline.html is shown
        self.ready = False  # that page is there, with its bridge
        self.show = self.staged = None  # the answer shown now (brief 0050); staged: how the window was before: (seen, minimized)
        self.before = None  # the owner's window that was in front when this one came: it gets the keyboard back
        self.lock = threading.RLock()  # to(): the hotkey, the page and the X come from different threads
        self.made = threading.Event()  # the window exists
        self.spots = {}
        try:
            with open(SPOTS, encoding="utf-8") as f:
                self.spots = {k: v for k, v in json.load(f).items() if k in ("compact", "full") and len(v) == 5 and all(isinstance(n, int) for n in v)}
        except (OSError, ValueError, AttributeError, TypeError):
            pass
        self.u = ctypes.WinDLL("user32")
        self.u.MonitorFromRect.restype = ctypes.c_void_p
        self.u.GetMonitorInfoW.argtypes = (ctypes.c_void_p, ctypes.c_void_p)
        self.u.GetForegroundWindow.restype = ctypes.c_void_p

    # --- the window ----------------------------------------------------------------------------------------------------
    def run(self):
        import webview

        self.u.SetProcessDPIAware()
        ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("vega.desktop")  # its own taskbar button, not Python's
        light = desktop.light_theme("AppsUseLightTheme")
        self.win = webview.create_window(desktop.CHAT, html=self.offline(), js_api=Bridge(self), hidden=True, width=SIZES["compact"][0], height=SIZES["compact"][1],
                                         min_size=(360, 480), background_color="#%02X%02X%02X" % (LIGHT if light else DARK)["bg"])
        self.win.events.before_show += self.hook
        self.win.events.loaded += self.loaded
        self.win.events.closing += self.closing
        webview.start(self.listen, private_mode=False, storage_path=desktop.STORE, icon=desktop.icon_file())

    def offline(self):
        with open(os.path.join(desktop.HERE, "offline.html"), encoding="utf-8") as f, open(os.path.join(desktop.BRAND, "tokens.css"), encoding="utf-8") as t:
            return f.read().replace("/*tokens*/", t.read())

    def hook(self, *_):
        self.hwnd = self.win.native.Handle.ToInt64()
        view = self.win.native.browser.webview
        view.NavigationStarting += self.starting
        view.NavigationCompleted += self.completed
        self.made.set()

    def starting(self, _sender, args):
        uri = str(args.Uri)
        if not allowed(uri, self.url):
            args.Cancel = True
            if urlsplit(uri).scheme in ("http", "https") and origin(uri) != origin(self.url):
                webbrowser.open(uri)

    def completed(self, _sender, args):
        # OperationCanceled: starting() refused a link, the page is still there
        if self.loaded_at and not args.IsSuccess and str(args.WebErrorStatus) != "OperationCanceled":
            self.loaded_at, self.ready = None, False
            threading.Thread(target=self.lost, daemon=True).start()

    def loaded(self, *_):
        if self.loaded_at and origin(self.win.get_current_url() or "") == origin(self.url):
            self.win.run_js(BRIDGE % (json.dumps(self.talk_key), json.dumps(CALLS)))
            with self.lock:
                self.ready = True
                self.stage()  # an answer that began before the page was there

    def closing(self):
        """The X hides it to the tray; only the menu's Thoát ends it."""
        if self.quitting:
            return True
        if self.staged:
            tell(do="stop")  # the X on an answer: the voice goes too
        threading.Thread(target=self.to, args=(None,), daemon=True).start()  # not here: this is the window's own thread
        return False

    def open(self, screen):
        """Full size, at that screen of the app; where the owner left it when it is there already."""
        self.page = f"{self.url}#{screen}"
        self.to("full")  # loads an old page again: at that screen
        if self.loaded_at:
            self.script(f"if (!location.hash.startsWith('#{screen}')) location.hash = '{screen}'")
            self.page = self.url

    def lost(self):
        self.win.load_html(self.offline())
        self.connect()

    def connect(self):
        """Tries the Pi until its page answers, then shows it."""
        while why := probe(self.url):
            self.win.run_js(f"window.say?.({json.dumps(why)})")
            time.sleep(RETRY)
        self.load()

    def load(self):
        self.loaded_at, self.ready = time.time(), False
        self.win.load_url(self.page)
        self.page = self.url

    # --- its size and place --------------------------------------------------------------------------------------------
    def visible(self):
        """Open, though maybe behind others or minimized: the hotkey then brings it back as it was."""
        staged = self.staged  # an answer is shown: as it was before
        return staged[0] if staged else bool(self.u.IsWindowVisible(self.hwnd))

    def work(self, rect=None):
        """The work area (taskbar left out) of the screen `rect` is on, or of the main screen."""
        r = wintypes.RECT(*(rect or (0, 0, 1, 1)))
        info = MonitorInfo(size=ctypes.sizeof(MonitorInfo))
        self.u.GetMonitorInfoW(self.u.MonitorFromRect(ctypes.byref(r), 2 if rect else 1), ctypes.byref(info))  # nearest / main
        return info.work.left, info.work.top, info.work.right, info.work.bottom

    def keep(self):
        """Remembers where the window is, for its size (and whether the full one is maximized)."""
        p = Placement(length=ctypes.sizeof(Placement))
        if not self.visible() or not self.u.GetWindowPlacement(self.hwnd, ctypes.byref(p)):
            return
        n = p.normal
        self.spots[self.mode] = [n.left, n.top, n.right, n.bottom, int(self.mode == "full" and (p.show == 3 or p.show == 2 and p.flags & 2 > 0))]  # 3 maximized; 2 minimized from maximized
        os.makedirs(desktop.STORE, exist_ok=True)
        with open(SPOTS, "w", encoding="utf-8") as f:
            json.dump(self.spots, f)

    def to(self, mode, quiet=False):
        """Shows the window at that size where it last was, or hides it (None). `quiet`: over the others, without the focus."""
        with self.lock:
            if self.staged:  # over an answer: where that stood is not the owner's place for it
                self.staged = None
                self.closed()
            else:
                self.keep()
            if mode is None:
                return self.hide()
            was, now = self.visible(), self.u.GetForegroundWindow()
            if now != self.hwnd:
                self.before = now
            if mode in self.spots:
                *rect, big = self.spots[mode]
                rect = fit(rect, self.work(rect))
            else:
                rect, big = first_spot(mode, self.work(), self.u.GetDpiForSystem() / 96, self.orb), 0
            self.mode = mode
            desktop.frame(self.hwnd, desktop.light_theme("AppsUseLightTheme"))
            self.put(rect, 4 if quiet else 3 if big else 1)
            if quiet:
                self.over()
            else:
                self.u.SetForegroundWindow(self.hwnd)  # the hotkey or the click on the menu gave the agent the right, and it gave it to us
            tell(visible=True)
            if not was and self.loaded_at and time.time() - self.loaded_at > STALE:
                self.load()

    def hide(self):
        front = self.u.GetForegroundWindow() == self.hwnd
        self.u.ShowWindow(self.hwnd, 0)
        if front and self.before:  # else Windows leaves the keyboard on the hidden window
            self.u.SetForegroundWindow(ctypes.c_void_p(self.before))
        tell(visible=False)

    # --- an answer shown while it is read (brief 0050) -----------------------------------------------------------------
    def shows(self, show, orb):
        with self.lock:
            if show["at"] is None:
                return self.show and self.show["id"] == show["id"] and self.unstage()
            if orb:
                self.orb = orb
            self.show = show
            self.stage()
        if show["at"] >= len(show["cards"]):
            threading.Thread(target=self.linger, args=(show,), daemon=True, name="linger").start()

    def stage(self):
        """The page gets the answer, and the window stands beside the orb at a size of its own, over the others and without the
        keyboard; once the page is there. The app in front at full size stays as it is: the owner is looking at it."""
        if not self.show or not self.ready:
            return
        self.event("vega:show", self.show)
        if self.staged:
            return
        front, iconic = self.u.GetForegroundWindow(), bool(self.u.IsIconic(self.hwnd))
        if front == self.hwnd and self.mode == "full":
            return
        if not self.visible() and time.time() - self.loaded_at > STALE:
            return self.load()  # and then here again
        self.keep()
        self.staged = self.visible(), iconic
        if front != self.hwnd:
            self.before = front
        x, y, side = self.orb or (0, 0, 0)
        work = self.work((x, y, x + side, y + side) if side else None)
        desktop.frame(self.hwnd, desktop.light_theme("AppsUseLightTheme"))
        self.put(first_spot("show", work, self.u.GetDpiForSystem() / 96, self.orb))
        self.over()
        tell(visible=True)

    def unstage(self):
        """The answer goes, and the window is as it was before it."""
        staged, self.staged = self.staged, None
        self.closed()
        if not staged:
            return
        seen, iconic = staged
        if not seen:
            return self.hide()
        front = self.u.GetForegroundWindow()
        *rect, big = self.spots.get(self.mode) or (*first_spot(self.mode, self.work(), self.u.GetDpiForSystem() / 96, self.orb), 0)
        # it was behind another window: there again. A maximized one goes to the taskbar, as only the front one can be maximized
        self.put(rect, show=7 if iconic or big else 4, flags=2 if big else 0)
        if front and front != self.hwnd:
            self.u.SetWindowPos(self.hwnd, ctypes.c_void_p(front), 0, 0, 0, 0, 0x1 | 0x2 | 0x10)

    def closed(self):
        if self.show:
            self.event("vega:show", {**self.show, "at": None})
            tell(shown=self.show["id"])
            self.show = None

    def linger(self, show):
        """All is read: the cards stay SHOW_S to be opened, and as long as the mouse is on them."""
        until = time.monotonic() + SHOW_S
        while self.show is show:
            if time.monotonic() >= until and not (self.staged and self.pointed()):
                with self.lock:
                    if self.show is show:
                        self.unstage()
                return
            time.sleep(0.2)

    def pointed(self):
        p, r = wintypes.POINT(), wintypes.RECT()
        return bool(self.u.GetCursorPos(ctypes.byref(p)) and self.u.GetWindowRect(self.hwnd, ctypes.byref(r)) and r.left <= p.x < r.right and r.top <= p.y < r.bottom)

    def put(self, rect, show=4, flags=0):
        if show != 7 and self.u.IsIconic(self.hwnd):  # restored first: else the window's own code gives it back the size it was minimized at
            self.u.ShowWindow(self.hwnd, 4)
        p = Placement(length=ctypes.sizeof(Placement), show=show, flags=flags, normal=wintypes.RECT(*rect))
        self.u.SetWindowPlacement(self.hwnd, ctypes.byref(p))

    def over(self):
        """Raised over the app in front, which keeps the focus."""
        for after in (-1, -2):  # topmost, and back
            self.u.SetWindowPos(self.hwnd, ctypes.c_void_p(after), 0, 0, 0, 0, 0x1 | 0x2 | 0x10)  # no size, no move, no activate

    def notify(self):
        """Something waits for the owner's answer: seen even when the window is hidden or minimized."""
        with self.lock:
            if self.staged:
                self.staged = True, False  # seen once the answer it stands behind is gone
                return
        if not self.visible() or self.u.IsIconic(self.hwnd):
            self.to(self.mode if self.visible() else "compact", quiet=True)

    # --- the agent -----------------------------------------------------------------------------------------------------
    def listen(self):
        from System import Action  # pywebview has loaded .NET by now

        self.made.wait()
        self.Action = Action
        self.win.native.Invoke(Action(lambda: None))  # after its first show and hide, which pywebview does to every hidden window
        threading.Thread(target=self.connect, daemon=True).start()
        for line in sys.stdin:
            msg = json.loads(line)
            if "voice" in msg:
                self.voice = msg["voice"]
                desktop.frame(self.hwnd, desktop.light_theme("AppsUseLightTheme"))  # it also comes when Windows' theme changes
                self.event("vega:voice", self.voice)
            elif "enrol" in msg:
                self.enrol = msg["enrol"]
                self.event("vega:enrol", self.enrol)
            elif "show" in msg:
                self.shows(msg["show"], msg.get("orb"))
            elif "level" in msg:
                self.event("vega:level", msg["level"])
            elif msg.get("do") == "cycle":
                front = self.u.GetForegroundWindow() == self.hwnd and not self.u.IsIconic(self.hwnd)
                self.to(after_hotkey(self.mode, self.visible(), front))
            elif msg.get("do") == "show":
                self.to(self.mode if self.visible() else "compact")
            elif msg.get("do") == "settings":
                self.open("cai-dat")
            elif msg.get("do") == "today":
                self.open("hom-nay")
            elif msg.get("do") == "quit":
                break
        # told to quit, or the agent is gone
        self.quitting = True
        self.keep()
        self.win.destroy()

    def event(self, name, detail):
        self.script(f"window.dispatchEvent(new CustomEvent({json.dumps(name)}, {{ detail: {json.dumps(detail)} }}))")

    def script(self, js):
        """Sent without waiting for the page (run_js waits): a minimized page answers late, and the hotkey is read after this."""
        if self.loaded_at:
            self.win.native.BeginInvoke(self.Action(lambda: self.win.native.browser.webview.ExecuteScriptAsync(js)))


def give_up(args):
    """A thread that dies would leave a window nobody can open or close: end it all, the next Ctrl+Alt+V starts a new one.
    Not for pywebview's answer to a page that has gone to the other one meanwhile."""
    if args.exc_type.__name__ == "JavascriptException":
        return
    sys.excepthook(*args[:3])
    sys.stderr.flush()
    os._exit(1)


if __name__ == "__main__":
    threading.excepthook = give_up
    App(sys.argv[1], **json.loads(sys.argv[2])).run()
