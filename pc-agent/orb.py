"""The VEGAS orb floating over every app on this PC: always on top, bottom right until dragged elsewhere (the spot is
kept), never takes the focus and is not in the taskbar or Alt+Tab. Only the orb takes clicks: anywhere else, even on
its glow, the click goes to the app under it. A tap opens the ask box beside it (ask.py), a right click the menu.

It is the dashboard's plasma ring with VEGAS inside: calm when idle, wilder and brighter while listening or speaking.
Each state is a loop of frames drawn once, so showing it costs a copy.
"""

import ctypes
import json
import math
import os
import threading
import time

import numpy as np

from desktop import ACCENT, INK, STORE

LOOP_S, FPS = 4.0, 16  # every motion below repeats exactly in one loop
FRAMES = int(LOOP_S * FPS)
SIDE = 108  # the window, in logical px; the ring is 60 % of it (about 64 px), the rest is room for its glow and sparks
WHITE = np.array((0.80, 0.92, 1.0), np.float32)  # the strands' hot core, white with the dashboard's blue in it
ACCENT_F, INK_F = np.array(ACCENT, np.float32) / 255, np.array(INK, np.float32) / 255
GLASS = np.array((4, 12, 30), np.float32) / 255  # the dark blue inside the ring
POS_FILE = os.path.join(STORE, "orb.json")
FONT = "segoeuisl.ttf"  # Segoe UI Semilight: thin like the dashboard's VEGAS, still readable at 10 px

# per state: wobble (of the ring's radius), speed (waves per loop), light, halo, ring size, sparks' speed
LOOKS = {
    "idle": dict(wobble=0.075, speed=1, light=0.9, halo=0.32, size=1.0, sparks=1),
    "listening": dict(wobble=0.15, speed=3, light=1.15, halo=0.6, size=1.06, sparks=2),
    "thinking": dict(wobble=0.1, speed=2, light=0.95, halo=0.42, size=1.0, sparks=2),
    "speaking": dict(wobble=0.13, speed=3, light=1.1, halo=0.55, size=1.04, sparks=3),
}
HARMONICS = np.array((2, 3, 5, 7, 9, 12, 15, 19, 24, 30, 38, 47, 58))  # the low ones bend the ring, the high ones make it crackle
STRANDS, SPARKS, N = 4, 7, 1024


def _strands():
    """Each strand's harmonics: amplitude, phase and how many times it travels round in a loop (an integer, so the
    loop closes). Fixed, so the orb looks the same on every start."""
    rng = np.random.default_rng(7)
    amp = HARMONICS.astype(np.float32) ** -0.45
    out = []
    for _ in range(STRANDS):
        a = amp * rng.uniform(0.6, 1.4, len(HARMONICS))
        out.append((rng.uniform(-0.05, 0.05), a / a.sum(), rng.uniform(0, 2 * np.pi, len(HARMONICS)),
                    rng.integers(1, 3, len(HARMONICS)) * rng.choice((-1, 1), len(HARMONICS))))
    return out


STRAND = _strands()
SPARK = [(a, r, o) for a, r, o in zip(np.linspace(0, 2 * np.pi, SPARKS, endpoint=False) + 0.4, (0.95, 1.1, 1.0, 1.15, 1.05, 0.9, 1.2), np.linspace(0, 1, SPARKS, endpoint=False) * 0.83)]
_text = {}


def word(S):
    """VEGAS in spaced thin letters, as a 0..1 mask `S` px square, with its glow; drawn once per size."""
    if S not in _text:
        from PIL import Image, ImageDraw, ImageFilter, ImageFont

        try:
            font = ImageFont.truetype(FONT, max(8, round(S * 0.095)))
        except OSError:  # not on Windows (the tests in CI): any font will do
            font = ImageFont.load_default(max(8, round(S * 0.095)))
        img = Image.new("L", (S, S), 0)
        d = ImageDraw.Draw(img)
        track = S * 0.024
        widths = [d.textlength(ch, font=font) for ch in "VEGAS"]
        x = (S - sum(widths) - track * 4) / 2
        for ch, w in zip("VEGAS", widths):
            d.text((x, S / 2), ch, fill=255, font=font, anchor="lm")
            x += w + track
        glow = img.filter(ImageFilter.GaussianBlur(S * 0.02))
        _text[S] = (np.asarray(img, np.float32) / 255, np.asarray(glow, np.float32) / 255)
    return _text[S]


def draw(state, phase, size):
    """One frame (PIL RGBA, `size` px square) of `state` at `phase` (0..1 of the loop)."""
    from PIL import Image

    L = LOOKS[state]
    k = 2  # drawn 2x larger, then averaged down: smooth edges
    S = size * k
    c = S / 2
    tau = 2 * np.pi * phase
    if state == "speaking":  # a voice-like pulse: three rhythms that all close the loop
        beat = 0.5 + 0.22 * np.sin(tau * 5) + 0.18 * np.sin(tau * 8 + 1) + 0.1 * np.sin(tau * 13)
    elif state == "idle":  # a slow, subtle breath
        beat = 0.5 + 0.5 * np.sin(tau - np.pi / 2)
    else:
        beat = 0.5 + 0.5 * np.sin(tau * 2 - np.pi / 2)
    R = S * 0.3 * L["size"] * (1 + 0.015 * beat)
    wobble = L["wobble"] * (0.75 + 0.5 * beat if state == "speaking" else 1)
    light = L["light"] * (0.92 + 0.08 * beat)

    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32)
    dx, dy = xx - c + 0.5, yy - c + 0.5
    r = np.hypot(dx, dy)
    th = np.arctan2(dy, dx)
    idx = ((th + np.pi) / (2 * np.pi) * N).astype(np.int32) % N
    grid = np.linspace(-np.pi, np.pi, N, endpoint=False, dtype=np.float32)[:, None]

    # the ring: a few jagged strands, each a closed wave round the circle; thin white core, blue glow round it
    lit = np.zeros((S, S, 3), np.float32)
    w, gw = 1.25, S * 0.03
    for off, amp, ph, f in STRAND:
        arg = grid * HARMONICS + ph + tau * f * L["speed"]
        rs = R * (1 + off + wobble * (amp * np.sin(arg)).sum(1))
        slope = R * wobble * (amp * HARMONICS * np.cos(arg)).sum(1) / rs  # steep parts: measure across the line
        hot = 0.35 + 0.65 * np.sin(grid[:, 0] * 3 + ph[0] + tau * f[0] * L["speed"])  # bright patches running round
        d = np.abs(r - rs[idx]) / np.sqrt(1 + slope[idx] ** 2)
        h = hot[idx]
        core = np.exp(-((d / w) ** 2)) * h
        lit += core[..., None] * WHITE * 0.85 + (0.4 * np.exp(-d / gw) * (0.5 + 0.5 * h))[..., None] * ACCENT_F
    # soft blue light round the ring, inside and out
    lit += (L["halo"] * (0.85 + 0.3 * beat) * np.exp(-(((r - R) / (R * 0.3)) ** 2)))[..., None] * ACCENT_F
    lit += (0.22 * np.exp(-(((r - R) / (R * 0.45)) ** 2)) * (r < R))[..., None] * ACCENT_F  # its light in the glass
    # a few sparks leaving the ring and fading out
    for a, rr, o in SPARK:
        q = (phase * L["sparks"] + o) % 1
        sx, sy = c + np.cos(a + q * 0.6) * R * (rr + 0.35 * q), c + np.sin(a + q * 0.6) * R * (rr + 0.35 * q)
        dot = np.exp(-(((xx - sx) ** 2 + (yy - sy) ** 2) / (k * 0.9) ** 2)) * np.sin(np.pi * q) ** 2
        lit += dot[..., None] * WHITE
    lit *= light

    # the glass inside the ring: a dark blue disc, so the word reads over light apps too
    glass = np.clip((R * 1.02 - r) / (R * 0.12), 0, 1) * 0.9
    P = GLASS * glass[..., None]  # premultiplied colour
    A = glass
    lc = np.clip(lit, 0, 1)
    la = lc.max(-1)
    P, A = lc + P * (1 - la)[..., None], la + A * (1 - la)
    text, halo = word(S)
    tg = np.clip(halo * 0.7 * light, 0, 1)
    P, A = ACCENT_F * tg[..., None] + P * (1 - tg)[..., None], tg + A * (1 - tg)
    t = text * min(1.0, 0.75 + 0.25 * light)
    P, A = INK_F * t[..., None] + P * (1 - t)[..., None], t + A * (1 - t)

    P = P.reshape(size, k, size, k, 3).mean((1, 3))
    A = A.reshape(size, k, size, k).mean((1, 3))
    rgb = P / np.maximum(A, 1e-6)[..., None]
    return Image.fromarray(np.dstack([rgb * 255, A * 255]).clip(0, 255).round().astype(np.uint8), "RGBA")


def premultiplied(img):
    """BGRA uint8 with colour times alpha: what a layered window takes."""
    a = np.asarray(img, dtype=np.uint16)
    out = np.empty(a.shape, np.uint8)
    out[..., :3] = (a[..., 2::-1] * a[..., 3:4] // 255).astype(np.uint8)
    out[..., 3] = a[..., 3]
    return out


def loop(state, size):
    return [premultiplied(draw(state, i / FRAMES, size)) for i in range(FRAMES)]


def clamp(x, y, size, work):
    """Keeps the window inside a work area (left, top, right, bottom)."""
    left, top, right, bottom = work
    return min(max(x, left), right - size), min(max(y, top), bottom - size)


def load_pos():
    try:
        with open(POS_FILE, encoding="utf-8") as f:
            p = json.load(f)
        return int(p["x"]), int(p["y"])
    except (OSError, ValueError, KeyError, TypeError):
        return None


def save_pos(x, y):
    os.makedirs(STORE, exist_ok=True)
    with open(POS_FILE, "w", encoding="utf-8") as f:
        json.dump({"x": x, "y": y}, f)


class FloatingOrb:
    """The orb's window, in its own thread. `on_ask(text)` sends a question typed in its ask box (False: busy);
    `items()` gives the right-click menu as (label, checked() or None, action) tuples, None for a line."""

    def __init__(self, on_ask, items, log):
        import ask

        self.items, self.log = items, log
        self.box = ask.AskBox(on_ask, log)
        self.mode = "idle"
        self.loops, self.rect = {}, None  # rect: (left, top, side) in pixels, once the window exists
        self.press = self.pane = None
        self.dragging = self.catching = False
        threading.Thread(target=self.run, daemon=True, name="orb").start()

    def state(self, s):
        self.mode = s if s in LOOKS else "idle"

    def answer(self, text):
        """Any thread: shows the answer beside the orb for a few seconds."""
        self.box.answer(text)

    def run(self):
        try:
            self.serve()
        except Exception as e:  # noqa: BLE001 - a broken orb must never stop the voice agent
            self.log(f"[agent] floating orb failed: {e}")

    def serve(self):
        import glow
        from glow import W, gdi32, user32  # noqa: F401 (gdi32: the Pane's bitmap)

        u = _api(user32, W)
        self.u, self.W = u, W  # before the window: it gets messages from CreateWindowEx on
        u.SetProcessDPIAware()
        scale = u.GetDpiForSystem() / 96
        side = int(SIDE * scale) // 2 * 2
        self.loops["idle"] = loop("idle", side)
        threading.Thread(target=self.draw_rest, args=(side,), daemon=True, name="orb-draw").start()

        proc = glow.WNDPROC(self.proc)
        wc = glow.WNDCLASSEXW(ctypes.sizeof(glow.WNDCLASSEXW), 0, proc, 0, 0, None, None, u.LoadCursorW(None, 32649), None, None, "vega-orb", None)
        u.RegisterClassExW(ctypes.byref(wc))
        x, y = self.start_pos(u, W, side)
        # layered, topmost, toolwindow (no taskbar, no Alt+Tab), noactivate; WS_EX_TRANSPARENT comes and goes with the cursor
        self.pane = glow.Pane(x, y, side, side, "vega-orb", 0x80000 | 0x8 | 0x80 | 0x08000000 | 0x20, "VEGAS orb")
        self.catching = False
        self.rect = (x, y, side)
        self.box.setup(u, W, scale, self.pane.hwnd)
        fade, t0, msg = 0.0, time.monotonic(), W.MSG()
        cur, prev, blend = "idle", None, 1.0
        while True:
            start = time.monotonic()
            fade += (1 - fade) * 0.25  # fades in once, at the start
            mode = self.mode if self.mode in self.loops else "idle"
            if mode != cur:  # crossfade from the old state's loop over ~0.3 s
                prev, cur, blend = cur, mode, 0.0
            i = int((start - t0) * FPS) % FRAMES
            frame = self.loops[cur][i]
            if blend < 1:
                blend = min(1.0, blend + 1 / (0.3 * FPS))
                frame = (self.loops[prev][i] * (1 - blend) + frame * blend).astype(np.uint8)
            self.pane.px[:] = frame
            self.pane.push(255 * fade)
            self.follow_cursor()
            # sleep until the next frame, but wake at once for the mouse (drag, tap)
            u.MsgWaitForMultipleObjects(0, None, False, max(0, int((1 / FPS - (time.monotonic() - start)) * 1000)), 0x4FF)
            while u.PeekMessageW(ctypes.byref(msg), None, 0, 0, 1):
                if self.box.key(msg):
                    continue
                u.TranslateMessage(ctypes.byref(msg))
                u.DispatchMessageW(ctypes.byref(msg))
            self.box.tick(self.rect, self.work())

    def draw_rest(self, side):
        for s in ("listening", "speaking", "thinking"):
            self.loops[s] = loop(s, side)

    def start_pos(self, u, W, side):
        """The spot it was left at, else bottom right; kept inside the screen it lands on."""
        p = load_pos()
        if p is None:
            work = self.work_area(u, W, None)
            margin = side // 5
            return work[2] - side - margin, work[3] - side - margin
        return clamp(*p, side, self.work_area(u, W, (p[0] + side // 2, p[1] + side // 2)))

    def work_area(self, u, W, point):
        """The work area (taskbar left out) of the screen at `point`, or of the primary screen."""
        mon = u.MonitorFromPoint(W.POINT(*(point or (0, 0))), 2 if point else 1)  # nearest / primary
        mi = _monitor_info(u, W, mon)
        r = mi.rcWork
        return r.left, r.top, r.right, r.bottom

    def work(self):
        """The work area of the screen the orb is on."""
        x, y, side = self.rect
        return self.work_area(self.u, self.W, (x + side // 2, y + side // 2))

    def follow_cursor(self):
        """Takes the mouse only over the orb itself: elsewhere (its glow, the corners) clicks go through."""
        if self.dragging or self.press:
            return
        pt = self.W.POINT()
        self.u.GetCursorPos(ctypes.byref(pt))
        x, y, side = self.rect
        inside = math.hypot(pt.x - x - side / 2, pt.y - y - side / 2) <= side * 0.3
        if inside != self.catching:
            self.catching = inside
            style = self.u.GetWindowLongPtrW(self.pane.hwnd, -20)  # GWL_EXSTYLE
            self.u.SetWindowLongPtrW(self.pane.hwnd, -20, style & ~0x20 if inside else style | 0x20)

    def move(self, x, y):
        self.rect = (x, y, self.rect[2])
        self.pane.pos = self.W.POINT(x, y)
        self.pane.push(255)

    def proc(self, hwnd, msg, wp, lp):
        u, W = self.u, self.W
        if msg == 0x21:  # WM_MOUSEACTIVATE: a click never activates it, the app in front keeps the focus
            return 3  # MA_NOACTIVATE
        if msg == 0x201:  # WM_LBUTTONDOWN
            u.SetCapture(hwnd)
            pt = W.POINT()
            u.GetCursorPos(ctypes.byref(pt))
            self.press, self.dragging = (pt.x, pt.y, self.rect[0], self.rect[1]), False
            return 0
        if msg == 0x200 and self.press:  # WM_MOUSEMOVE while pressed: a drag once it moved a few pixels
            pt = W.POINT()
            u.GetCursorPos(ctypes.byref(pt))
            px, py, x0, y0 = self.press
            if not self.dragging and math.hypot(pt.x - px, pt.y - py) > 4:
                self.dragging = True
            if self.dragging:
                self.move(x0 + pt.x - px, y0 + pt.y - py)
            return 0
        if msg == 0x202 and self.press:  # WM_LBUTTONUP: the end of a drag, or a tap
            dragged, self.press = self.dragging, None
            u.ReleaseCapture()
            self.dragging = False
            if dragged:
                x, y, side = self.rect
                x, y = clamp(x, y, side, self.work_area(u, W, (x + side // 2, y + side // 2)))
                self.move(x, y)
                save_pos(x, y)
            else:
                self.safe(lambda: self.box.toggle(self.rect, self.work()))
            return 0
        if msg == 0x205:  # WM_RBUTTONUP
            self.menu(hwnd)
            return 0
        if msg == 0x215:  # WM_CAPTURECHANGED: the press is over whatever happened
            self.press, self.dragging = None, False
        return u.DefWindowProcW(hwnd, msg, wp, lp)

    def menu(self, hwnd):
        u, W = self.u, self.W
        items = self.items()
        hm = u.CreatePopupMenu()
        for n, item in enumerate(items, 1):
            if item is None:
                u.AppendMenuW(hm, 0x800, 0, None)  # MF_SEPARATOR
            else:
                label, checked, _ = item
                u.AppendMenuW(hm, 0x8 if checked and checked() else 0, n, label)  # MF_CHECKED
        pt = W.POINT()
        u.GetCursorPos(ctypes.byref(pt))
        u.SetForegroundWindow(hwnd)  # or the menu would not close on a click elsewhere
        cmd = u.TrackPopupMenu(hm, 0x100 | 0x2 | 0x20, pt.x, pt.y, 0, hwnd, None)  # RETURNCMD, RIGHTBUTTON, BOTTOMALIGN
        u.PostMessageW(hwnd, 0, 0, 0)
        u.DestroyMenu(hm)
        if cmd:
            self.safe(items[cmd - 1][2])

    def safe(self, fn):
        try:
            fn()
        except Exception as e:  # noqa: BLE001
            self.log(f"[agent] orb action failed: {e}")


def _api(user32, W):
    """The user32 calls the orb needs beyond glow's, with 64-bit-safe types (on glow's own WinDLL)."""
    f = user32
    f.GetCursorPos.argtypes = [ctypes.POINTER(W.POINT)]
    f.GetWindowLongPtrW.argtypes = [W.HWND, ctypes.c_int]
    f.GetWindowLongPtrW.restype = ctypes.c_ssize_t
    f.SetWindowLongPtrW.argtypes = [W.HWND, ctypes.c_int, ctypes.c_ssize_t]
    f.SetWindowLongPtrW.restype = ctypes.c_ssize_t
    f.SetCapture.argtypes = [W.HWND]
    f.MsgWaitForMultipleObjects.argtypes = [W.DWORD, ctypes.c_void_p, W.BOOL, W.DWORD, W.DWORD]
    f.TranslateMessage.argtypes = [ctypes.POINTER(W.MSG)]
    f.MonitorFromPoint.argtypes = [W.POINT, W.DWORD]
    f.MonitorFromPoint.restype = W.HMONITOR
    f.LoadCursorW.argtypes = [W.HINSTANCE, ctypes.c_void_p]
    f.LoadCursorW.restype = W.HANDLE
    f.CreatePopupMenu.restype = W.HMENU
    f.AppendMenuW.argtypes = [W.HMENU, W.UINT, ctypes.c_size_t, W.LPCWSTR]
    f.TrackPopupMenu.argtypes = [W.HMENU, W.UINT, ctypes.c_int, ctypes.c_int, ctypes.c_int, W.HWND, ctypes.c_void_p]
    f.DestroyMenu.argtypes = [W.HMENU]
    f.SetForegroundWindow.argtypes = [W.HWND]
    f.PostMessageW.argtypes = [W.HWND, W.UINT, W.WPARAM, W.LPARAM]
    return f


def _monitor_info(u, W, mon):
    import glow

    mi = glow.MONITORINFO(ctypes.sizeof(glow.MONITORINFO))
    u.GetMonitorInfoW(mon, ctypes.byref(mi))
    return mi
