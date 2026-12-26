"""An answer shown while it is read (brief 0050) and the panels (brief 0053), over whatever program the owner is using: a
second window of the app's process, with no frame and no background, so only what /desk.html?float draws is seen.

It is on top of every program, right under the orb, and never has the keyboard. It takes the mouse only on what the page calls solid; elsewhere a click goes
to the program underneath. An answer stands by the orb, on the monitor of the program in front; a panel and the timers always by the orb.
"""

import ctypes
import threading
import time
from ctypes import wintypes

import panel

SIZE = (1000, 660)  # logical px
TALL = 980  # its height when a panel must stand over what the owner is doing
ORB = 124  # logical px from the middle of the orb to the window's edge, as the page expects
RING = 0.3  # the orb's radius for the page, times its window: where it takes the mouse
STAY_S = 8  # an answer's cards stay this long after the last word, longer while the mouse is on them
GONE_S = 0.5  # the way back into the orb
GATHER_S = 0.12  # the orb gathers before a panel leaves it
HOME_S = 0.28  # closed: it is in the orb by then, which swells
ANSWERED_S = {"done": 0.76, "snooze": 1.78}  # the same after a button the page answers on the panel itself before it goes
REHEARSE_S = 0.7  # each sample: long enough to come out of the orb
# what is hardest to draw: a storm with its rain hours, sun and clouds, a cover and its tint, the gauges' three colours
SAMPLES = [{"kind": "weather", "title": "", "weather": {"now": 20, "min": 18, "max": 22, "code": code, "rain": rain}} for code, rain in ((95, [{"at": "12:00", "pct": 60}]), (2, []))]
SAMPLES += [{"kind": "music", "app": "", "title": "-", "artist": "", "playing": True, "pos_s": 1, "dur_s": 9, "art": "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"}]
SAMPLES += [{"kind": "gauges", "title": "", "items": [{"label": "-", "value": pct, "unit": "%", "pct": pct, "level": level} for pct, level in ((40, "ok"), (78, "warn"), (97, "bad"))]}]
RUNG_S = 7  # the last timer has ended: its light
AWAY_S = 30  # without the mouse and the keyboard: nobody saw the reminder
TICK_S, SLOW_S = 0.03, 0.1  # between two looks at the mouse; with nothing but the timers' ring
LAYERED, THROUGH, TOPMOST, TOOL, NOACTIVATE, APPWINDOW = 0x80000, 0x20, 0x8, 0x80, 0x8000000, 0x40000  # WS_EX_…


class BlurBehind(ctypes.Structure):
    _fields_ = [("flags", wintypes.DWORD), ("on", wintypes.BOOL), ("region", ctypes.c_void_p), ("max", wintypes.BOOL)]


def spot(work, scale, orb, fit, size=SIZE):
    """Where the window stands (left, top, right, bottom): round the orb (left, top, side) when that is on this screen, in the
    corner it is nearest to; else at the bottom right."""
    w, h = (round(v * scale) for v in size)
    x, y = work[2] - w, work[3] - h
    if orb:
        cx, cy, pad = orb[0] + orb[2] // 2, orb[1] + orb[2] // 2, round(ORB * scale)
        x = cx + pad - w if cx > (work[0] + work[2]) / 2 else cx - pad
        y = cy + pad - h if cy > (work[1] + work[3]) / 2 else cy - pad
    return fit((x, y, x + w, y + h), work)


def orb_in(rect, scale, orb):
    """The orb in the page's own pixels, for the cards to come out of; None when it is on another screen."""
    x, y = (orb[0] + orb[2] / 2, orb[1] + orb[2] / 2) if orb else (rect[0] - 1, rect[1])
    if rect[0] <= x < rect[2] and rect[1] <= y < rect[3]:
        return {"x": round((x - rect[0]) / scale), "y": round((y - rect[1]) / scale), "r": round(orb[2] * RING / scale)}


class Bridge:
    """What the page may call (see appwindow.Bridge)."""

    def __init__(self, cards):
        self._cards = cards

    def voice(self):
        return self._cards.app.voice

    def stop(self):
        self._cards.tell(do="stop")

    def panel(self, act, id=None):
        self._cards.act(act, id)

    def solid(self, rects, turn):
        self._cards.solid(rects, turn)


class LastInput(ctypes.Structure):
    _fields_ = [("size", wintypes.UINT), ("at", wintypes.DWORD)]


class GuiThread(ctypes.Structure):
    _fields_ = [("size", wintypes.DWORD), ("flags", wintypes.DWORD), *((n, wintypes.HWND) for n in ("active", "focus", "capture", "menu", "moving", "typing")), ("caret", wintypes.RECT)]


class Cards:
    """One big thing at a time: an answer (`show`) or a panel (brief 0053); the timers' ring may stand there with either."""

    CALLS = ("voice", "stop", "panel")

    def __init__(self, app, tell):
        self.app, self.tell, self.u = app, tell, app.u
        self.u.FindWindowW.restype = ctypes.c_void_p
        self.url = app.url + "?float"
        self.show = None  # {"id", "cards", "at"}: the answer shown now
        self.panel = None  # {"id", "panel", "stay"}
        self.timers = []
        self.until = None  # when the big thing goes by itself; None: not yet known
        self.leave = 0.0  # what closed last is back in the orb by then
        self.following = False
        self.loaded_at, self.ready = 0, False  # ready: the page is there and knows how to float; the one of an older Pi does not
        self.rect = None  # where the window stands; None: hidden
        self.boxes, self.turn = [], 0  # what takes the mouse, in the page's pixels; calls of the page come on threads of their own
        self.catching = self.private = False
        self.lock = threading.RLock()

    # --- the window ----------------------------------------------------------------------------------------------------
    def create(self, webview):
        # not `transparent`: pywebview then takes the keyboard whenever the page loads
        self.win = webview.create_window("VEGAS thẻ", html="", js_api=Bridge(self), hidden=True, frameless=True, easy_drag=False, focus=False, shadow=False, width=SIZE[0], height=SIZE[1])
        self.win.events.before_show += self.hook
        self.win.events.loaded += self.loaded
        self.win.events.closing += lambda: self.app.quitting

    def hook(self, *_):
        from System.Drawing import Color

        form = self.win.native
        self.hwnd = form.Handle.ToInt64()
        form.BackColor = Color.Black  # what GDI paints black has no alpha: glass
        view = form.browser.webview
        view.DefaultBackgroundColor = Color.Transparent
        view.NavigationStarting += self.app.starting
        view.NavigationCompleted += self.completed
        self.app.made.set()

    def prepare(self):
        """Once pywebview has shown and hidden it: that resets the styles."""
        region = ctypes.WinDLL("gdi32").CreateRectRgn
        region.restype = ctypes.c_void_p
        # an empty blur region: Windows then mixes the window in by its own alpha, as every toolkit's transparent window does
        ctypes.WinDLL("dwmapi").DwmEnableBlurBehindWindow(ctypes.c_void_p(self.hwnd), ctypes.byref(BlurBehind(3, True, region(0, 0, -1, -1), False)))
        self.style(LAYERED | THROUGH | TOPMOST | TOOL | NOACTIVATE, APPWINDOW)
        self.u.SetLayeredWindowAttributes(self.hwnd, 0, 255, 2)

    def style(self, on, off=0):
        self.u.SetWindowLongW(self.hwnd, -20, self.u.GetWindowLongW(self.hwnd, -20) & ~off | on)  # GWL_EXSTYLE

    def load(self):
        self.loaded_at, self.ready = time.time(), False
        self.win.load_url(self.url)

    def completed(self, _sender, args):
        if not args.IsSuccess and str(args.WebErrorStatus) != "OperationCanceled":
            self.ready = False  # the next answer tries again

    def soon(self, s, action):
        t = threading.Timer(s, action)
        t.daemon = True
        t.start()

    def loaded(self, *_):
        if not self.loaded_at or not self.win.evaluate_js("document.documentElement.classList.contains('float')"):
            return
        self.win.run_js(self.app.bridge(self.CALLS, "solid: (r) => api.solid(r, ++turn),"))
        with self.lock:
            self.turn = 0
            if self.show or self.panel or self.timers or self.busy():
                self.begin()
            else:
                self.rehearse()

    def begin(self):
        """The page can show: what began before it was there, or outlived the one before it."""
        self.ready = True
        if self.panel and not self.panel.get("up"):
            self.launch()
        elif self.show or self.panel:
            self.stage()
            if self.panel:
                self.panel.pop("goes", None)
        if self.timers:
            self.ring()

    def rehearse(self):
        """The first panel after a start stuttered: fonts, canvases and the graphics chip were only then made ready. So one comes and
        goes in a window nobody can see, left of every screen and wholly transparent, and what is wanted meanwhile waits for it."""
        samples = iter(enumerate(SAMPLES))
        self.u.SetLayeredWindowAttributes(self.hwnd, 0, 0, 2)
        left, top, right, bottom = self.by_the_orb()
        away = right - self.u.GetSystemMetrics(76) + 100  # SM_XVIRTUALSCREEN
        self.stand((left - away, top, right - away, bottom))

        def go():
            n, sample = (len(SAMPLES), None) if self.show or self.panel else next(samples, (len(SAMPLES), None))  # wanted: no more of them
            self.send("vega:panel", {"id": f"rehearsal {n}", "panel": sample})
            self.soon(REHEARSE_S, go) if sample else self.soon(GONE_S, over)

        def over():
            with self.lock:
                self.rect = None
                self.u.ShowWindow(self.hwnd, 0)
                self.u.SetLayeredWindowAttributes(self.hwnd, 0, 255, 2)
                self.begin()

        go()

    def busy(self):
        """A full-screen program is in front: no window of ours over it, not even one that nobody can see."""
        state = ctypes.c_int()
        return ctypes.windll.shell32.SHQueryUserNotificationState(ctypes.byref(state)) == 0 and state.value in (2, 3, 4)  # as orb.py

    def there(self, new):
        """Is the page there? If not, or it is old, it comes, and loaded() shows what is up by then."""
        if self.ready and not (new and time.time() - self.loaded_at > self.app.STALE):
            return True
        if time.time() - self.loaded_at > 10:  # else it is on its way
            self.load()
        return False

    # --- what it shows -------------------------------------------------------------------------------------------------
    def shows(self, show):
        """at: the card being read; the number of cards when all are; None: close."""
        with self.lock:
            if show["at"] is None:
                return self.show and self.show["id"] == show["id"] and self.close()
            first, new = not self.show, not self.show or self.show["id"] != show["id"]
            if new:
                self.close_panel()
                self.until = None
            self.show = show
            if self.there(new):
                if first:
                    self.tell(orb="leave", s=0)  # the voice does not wait for it
                self.stage(new)
            self.start()

    def panels(self, msg):
        """{"id", "panel", "stay"}: it takes the place of the one before; without `stay` only the words of the one shown change; `panel` None: close."""
        with self.lock:
            ours = self.panel and self.panel["id"] == msg["id"]
            if msg["panel"] is None:
                return ours and self.close_panel()
            new = "stay" in msg
            if not new and not ours or self.show:  # an answer's cards win
                return
            other = self.panel and self.panel.get("up")
            if new:
                self.until = None
                song = self.panel and self.panel["panel"]["kind"] == msg["panel"]["kind"] == "music"
                self.panel = {**msg, "kept": song and self.panel.get("kept"), "tall": other and self.panel.get("tall")}  # the next song on a card that was kept
            else:
                self.panel.update(msg)
            if self.there(new):
                if other:
                    self.stage(new)  # in the place of the one that stands there
                elif new:
                    self.launch()
            self.start()

    def launch(self):
        """The panel comes out of the orb, which gathers first."""
        pid = self.panel["id"]
        # shortcut: not while the timers' ring stands, which would jump; when that is missed, the page has to move it with the window
        if not self.timers and self.avoid(self.by_the_orb()):
            self.panel["tall"] = True
            self.stand(self.by_the_orb())  # now, so that the page is laid out by the time the panel comes

        def go():
            with self.lock:
                if self.panel and self.panel["id"] == pid:
                    self.stage(True)

        self.tell(orb="leave", s=GATHER_S)
        self.soon(GATHER_S, go)

    def counts(self, items, rung=True):
        """The timers' ring, by the orb, which may have moved."""
        with self.lock:
            if self.timers and not items:
                self.leave = max(self.leave, time.monotonic() + (RUNG_S if rung else GONE_S))
                if self.rect:
                    self.ring([])
            new, self.timers = not self.timers, items
            if items and self.there(new):
                self.ring()
            self.start()

    def stage(self, new=False):
        if not self.rect or new:
            self.stand(self.by_the_program() if self.show else self.by_the_orb())
            self.hear("vega:voice", self.app.voice)  # it was told nothing while hidden
        if self.show:
            self.event(self.show)
        else:
            self.privately(self.panel["panel"]["kind"])
            avoid = new and self.avoid(self.rect)
            self.send("vega:panel", {"id": self.panel["id"], "panel": self.panel["panel"], **({"avoid": avoid} if avoid else {})})
            if new or not self.panel.get("up"):
                self.panel["up"] = True
                self.tell(up=self.panel["id"])
            if self.panel.get("lit"):
                self.light(self.panel)

    def avoid(self, rect):
        """Where the owner types, else the mouse, with some room round it, in the page's pixels: a panel that comes now leaves it
        free. None when neither is in `rect`, the window. Not every program tells Windows where its text cursor is."""
        info, p = GuiThread(ctypes.sizeof(GuiThread)), wintypes.POINT()
        spots, scale = [], self.u.GetDpiForSystem() / 96
        if self.u.GetGUIThreadInfo(0, ctypes.byref(info)) and info.typing:  # 0: the program in front
            p.x, p.y = info.caret.left, info.caret.top
            if self.u.ClientToScreen(ctypes.c_void_p(info.typing), ctypes.byref(p)):
                spots.append((p.x, p.y, 120, 28, info.caret.bottom - info.caret.top))
        if self.u.GetCursorPos(ctypes.byref(p)):
            spots.append((p.x, p.y, 24, 24, 0))
        for x, y, w, h, tall in spots:
            if rect[0] <= x < rect[2] and rect[1] <= y < rect[3]:
                x, y = (x - rect[0]) / scale, (y - rect[1]) / scale
                return [round(x - w), round(y - h), 2 * w, round(2 * h + tall / scale)]

    def light(self, msg):
        """What VEGAS speaks about now."""
        with self.lock:
            if self.panel and self.panel["id"] == msg["id"]:
                self.panel["lit"] = msg["lit"]
                if self.panel.get("up") and self.rect:
                    self.app.event("vega:panel-lit", {"id": msg["id"], "lit": msg["lit"]}, self.win)

    def leaving(self, now):
        """The page hears when the panel goes, and its light burns down until then; or that it stays, and whether it was kept."""
        goes = self.until, bool(self.panel.get("kept"))
        if self.panel.get("up") and self.rect and goes != self.panel.get("goes"):
            self.panel["goes"] = goes
            self.app.event("vega:leaving", {"ms": goes[0] and max(0, round((goes[0] - now) * 1000)), "kept": goes[1]}, self.win)

    def ring(self, items=None):
        if not (self.show or self.panel) and time.monotonic() >= self.leave:
            self.stand(self.by_the_orb())
        elif not self.rect:
            return
        self.privately("timers")
        self.send("vega:timers", {"items": self.timers if items is None else items})

    def stand(self, rect):
        if rect == self.rect:
            return
        self.rect = rect
        self.app.place(self.hwnd, rect)
        # over every program but under the orb: what leaves it comes from behind it and goes back there; no size, no move, no activate
        self.u.SetWindowPos(self.hwnd, ctypes.c_void_p(self.u.FindWindowW("vega-orb", None) or -1), 0, 0, 0, 0, 0x1 | 0x2 | 0x10)

    def by_the_program(self):
        orb = self.app.orb
        work = self.app.work(self.in_front(orb))
        here = orb and work[0] <= orb[0] + orb[2] / 2 < work[2] and work[1] <= orb[1] + orb[2] / 2 < work[3]
        return spot(work, self.u.GetDpiForSystem() / 96, orb if here else None, self.app.fit)

    def by_the_orb(self):
        orb = self.app.orb
        size = (SIZE[0], TALL) if self.panel and self.panel.get("tall") else SIZE
        return spot(self.app.work(orb and (orb[0], orb[1], orb[0] + orb[2], orb[1] + orb[2])), self.u.GetDpiForSystem() / 96, orb, self.app.fit, size)

    def in_front(self, orb):
        """The rectangle of the program the owner is in; of the orb on the bare desktop."""
        front, r = self.u.GetForegroundWindow(), wintypes.RECT()
        if front and front != self.u.GetShellWindow() and self.u.GetWindowRect(ctypes.c_void_p(front), ctypes.byref(r)):
            return r.left, r.top, r.right, r.bottom
        return orb and (orb[0], orb[1], orb[0] + orb[2], orb[1] + orb[2])

    def privately(self, kind):
        """The owner's own data is not in what other programs capture of the screen; until the window is hidden again."""
        if kind in panel.PRIVATE and not self.private:
            self.private = bool(self.u.SetWindowDisplayAffinity(self.hwnd, 0x11))  # WDA_EXCLUDEFROMCAPTURE
            if not self.private:
                self.tell(captured=True)

    def close(self):
        """An answer's cards and a panel; the timers stay."""
        with self.lock:
            if self.show:
                if self.rect:
                    self.event({**self.show, "at": None})
                self.tell(shown=self.show["id"])
                self.show = None
                self.closed()
            self.close_panel()

    def close_panel(self, home=HOME_S):
        with self.lock:
            if self.panel:
                if self.rect and home == HOME_S:  # else the page lets it go by itself
                    self.send("vega:panel", {"id": self.panel["id"], "panel": None})
                self.tell(shown=self.panel["id"])
                out, self.panel = self.panel.get("up"), None
                self.closed(home, out)

    def closed(self, home=HOME_S, out=True):
        """In `home` s it is back in the orb, if it ever was `out`."""
        self.leave = max(self.leave, time.monotonic() + home - HOME_S + GONE_S)
        self.catch(False)
        if self.rect and out:
            self.tell(orb="home", s=home)

    def act(self, act, timer=None):
        """A button of a panel, or of the ring of that `timer`."""
        with self.lock:
            if act not in panel.ACTS:
                return
            if act == "keep":
                if self.panel:
                    self.panel["kept"] = not self.panel.get("kept")
                return  # follow() tells the page
            if act != "close":
                self.tell(act=act, id=timer if act == "timer_stop" else self.panel and self.panel["id"])
            if act in ("close", "snooze", "done"):
                self.close_panel(ANSWERED_S.get(act, HOME_S))

    def event(self, show):
        self.send("vega:show", show)

    def send(self, name, detail):
        """With where the orb stands now: the owner may have dragged it since."""
        orb = orb_in(self.rect, self.u.GetDpiForSystem() / 96, self.app.orb)
        self.app.event(name, {**detail, **({"orb": orb} if orb else {})}, self.win)

    def hear(self, name, detail):
        """The voice's state and loudness, which the light on the card being read follows. Nothing to a hidden page."""
        if (self.show or self.panel) and self.rect:
            self.app.event(name, detail, self.win)

    # --- the mouse -----------------------------------------------------------------------------------------------------
    def solid(self, rects, turn):
        with self.lock:
            if turn > self.turn and (self.show or self.panel or self.timers):
                self.turn, self.boxes = turn, [tuple(map(float, r)) for r in rects if len(r) == 4]

    def catch(self, on):
        if on != self.catching:
            self.catching = on
            self.style(0, THROUGH) if on else self.style(THROUGH)

    def pointed(self):
        p = wintypes.POINT()
        if not self.rect or not self.u.GetCursorPos(ctypes.byref(p)):
            return False
        scale = self.u.GetDpiForSystem() / 96
        x, y = (p.x - self.rect[0]) / scale, (p.y - self.rect[1]) / scale
        return any(bx <= x < bx + w and by <= y < by + h for bx, by, w, h in self.boxes)

    def start(self):
        if not self.following:
            self.following = True
            threading.Thread(target=self.follow, daemon=True, name="cards").start()

    def away_s(self):
        """Seconds since the owner last touched the mouse or the keyboard."""
        last = LastInput(ctypes.sizeof(LastInput))
        self.u.GetLastInputInfo(ctypes.byref(last))
        return (ctypes.windll.kernel32.GetTickCount() - last.at) % 2**32 / 1000

    def over(self, now):
        """Has the big thing stood long enough? It is counted from the last word read, and a reminder's time from when the
        owner is there. A panel's starts again when the mouse has left it; one that was kept stays."""
        if self.show:
            busy, stay = self.show["at"] < len(self.show["cards"]), STAY_S
        else:
            busy = self.panel.get("kept") or self.catching or self.app.voice["state"] in ("thinking", "speaking") or self.panel["panel"]["kind"] == "remind" and self.away_s() > AWAY_S
            stay = self.panel["stay"]
        self.until = None if busy else self.until or now + stay
        return not busy and now >= self.until

    def follow(self):
        """While anything is shown: the mouse is the page's on the solid places alone, the keyboard stays with the owner's
        program, and what has stood long enough goes."""
        owner = None
        while True:
            with self.lock:
                now, big = time.monotonic(), self.show or self.panel
                if big or self.timers:
                    self.catch(self.pointed())
                    front = self.u.GetForegroundWindow()
                    if front == self.hwnd and owner:  # a click on a card made it the front one after all
                        self.u.SetForegroundWindow(ctypes.c_void_p(owner))
                    elif front:
                        owner = front
                    if big and self.over(now) and not self.catching:
                        self.close()
                    elif self.panel:
                        self.leaving(now)
                    elif not big and self.rect and now >= self.leave and self.rect != self.by_the_orb():
                        self.ring()  # an answer stood by another program
                elif now >= self.leave:
                    self.boxes = []  # not before: the page only sends them when they change
                    if self.rect:
                        self.rect = None
                        self.u.ShowWindow(self.hwnd, 0)
                    if self.private:
                        self.private = not self.u.SetWindowDisplayAffinity(self.hwnd, 0)
                    self.following = False
                    return
            time.sleep(TICK_S if big else SLOW_S)
