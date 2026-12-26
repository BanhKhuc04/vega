"""An answer shown while it is read (brief 0050), over whatever program the owner is using: a second window of the app's
process, with no frame and no background, so only the cards, the sentence and the button of /desk.html?float are seen.

It is always on top and never has the keyboard. It takes the mouse only on what the page calls solid; elsewhere a click goes
to the program underneath. It stands by the orb, on the monitor of the program in front.
"""

import ctypes
import threading
import time
from ctypes import wintypes

SIZE = (1000, 660)  # logical px
ORB = 124  # logical px from the middle of the orb to the window's edge, as the page expects
RING = 0.3  # the orb's radius for the page, times its window: where it takes the mouse
STAY_S = 8  # an answer's cards stay this long after the last word, longer while the mouse is on them
GONE_S = 0.5  # the way back into the orb
TICK_S = 0.03
LAYERED, THROUGH, TOPMOST, TOOL, NOACTIVATE, APPWINDOW = 0x80000, 0x20, 0x8, 0x80, 0x8000000, 0x40000  # WS_EX_…


class BlurBehind(ctypes.Structure):
    _fields_ = [("flags", wintypes.DWORD), ("on", wintypes.BOOL), ("region", ctypes.c_void_p), ("max", wintypes.BOOL)]


def spot(work, scale, orb, fit):
    """Where the window stands (left, top, right, bottom): round the orb (left, top, side) when that is on this screen, in the
    corner it is nearest to; else at the bottom right."""
    w, h = (round(v * scale) for v in SIZE)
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

    def solid(self, rects, turn):
        self._cards.solid(rects, turn)


class Cards:
    CALLS = ("voice", "stop")

    def __init__(self, app, tell):
        self.app, self.tell, self.u = app, tell, app.u
        self.url = app.url + "?float"
        self.show = None  # {"id", "cards", "at"}: the answer shown now
        self.loaded_at, self.ready = 0, False  # ready: the page is there and knows how to float; the one of an older Pi does not
        self.rect = None  # where the window stands; None: hidden
        self.boxes, self.turn = [], 0  # what takes the mouse, in the page's pixels; calls of the page come on threads of their own
        self.catching = False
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

    def loaded(self, *_):
        if not self.loaded_at or not self.win.evaluate_js("document.documentElement.classList.contains('float')"):
            return
        self.win.run_js(self.app.bridge(self.CALLS, "solid: (r) => api.solid(r, ++turn),"))
        with self.lock:
            self.ready, self.turn = True, 0
            if self.show:
                self.stage()  # an answer that began before the page was there

    # --- an answer -----------------------------------------------------------------------------------------------------
    def shows(self, show):
        """at: the card being read; the number of cards when all are; None: close."""
        with self.lock:
            if show["at"] is None:
                return self.show and self.show["id"] == show["id"] and self.close()
            new = not self.show or self.show["id"] != show["id"]
            self.show = show
            if self.ready and not (new and time.time() - self.loaded_at > self.app.STALE):
                self.stage()
            elif time.time() - self.loaded_at > 10:  # else it is on its way
                self.load()
        if new:
            threading.Thread(target=self.follow, args=(show["id"],), daemon=True, name="cards").start()

    def stage(self):
        if not self.rect:
            orb = self.app.orb
            work = self.app.work(self.in_front(orb))
            here = orb and work[0] <= orb[0] + orb[2] / 2 < work[2] and work[1] <= orb[1] + orb[2] / 2 < work[3]
            self.rect = spot(work, self.u.GetDpiForSystem() / 96, orb if here else None, self.app.fit)
            self.app.place(self.hwnd, self.rect)
            self.u.SetWindowPos(self.hwnd, ctypes.c_void_p(-1), 0, 0, 0, 0, 0x1 | 0x2 | 0x10)  # topmost; no size, no move, no activate
            self.hear("vega:voice", self.app.voice)  # it was told nothing while hidden
        self.event(self.show)

    def in_front(self, orb):
        """The rectangle of the program the owner is in; of the orb on the bare desktop."""
        front, r = self.u.GetForegroundWindow(), wintypes.RECT()
        if front and front != self.u.GetShellWindow() and self.u.GetWindowRect(ctypes.c_void_p(front), ctypes.byref(r)):
            return r.left, r.top, r.right, r.bottom
        return orb and (orb[0], orb[1], orb[0] + orb[2], orb[1] + orb[2])

    def close(self):
        with self.lock:
            if not self.show:
                return
            if self.rect:
                self.event({**self.show, "at": None})
            self.tell(shown=self.show["id"])
            self.show, self.boxes = None, []
            self.catch(False)

    def event(self, show):
        """With where the orb stands now: the owner may have dragged it since."""
        orb = orb_in(self.rect, self.u.GetDpiForSystem() / 96, self.app.orb)
        self.app.event("vega:show", {**show, **({"orb": orb} if orb else {})}, self.win)

    def hear(self, name, detail):
        """The voice's state and loudness, which the light on the card being read follows. Nothing to a hidden page."""
        if self.show and self.rect:
            self.app.event(name, detail, self.win)

    # --- the mouse -----------------------------------------------------------------------------------------------------
    def solid(self, rects, turn):
        with self.lock:
            if turn > self.turn and self.show:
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

    def follow(self, cid):
        """While this answer is shown: the mouse is the page's on the cards alone, the keyboard stays with the owner's
        program, and STAY_S after the last word all goes."""
        until = owner = None
        while True:
            with self.lock:
                show = self.show
                if not show or show["id"] != cid:
                    break
                self.catch(self.pointed())
                front = self.u.GetForegroundWindow()
                if front == self.hwnd and owner:  # a click on a card made it the front one after all
                    self.u.SetForegroundWindow(ctypes.c_void_p(owner))
                elif front:
                    owner = front
                if show["at"] >= len(show["cards"]):
                    until = until or time.monotonic() + STAY_S
                    if time.monotonic() >= until and not self.catching:
                        self.close()
            time.sleep(TICK_S)
        time.sleep(GONE_S)
        with self.lock:
            if not self.show and self.rect:
                self.rect = None
                self.u.ShowWindow(self.hwnd, 0)
