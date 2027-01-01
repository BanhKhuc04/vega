"""The VEGAS edge glow on this PC: while the owner talks to VEGAS and while it answers aloud, soft light flows round the edge
of the active screen. It comes out of the corner where the orb sits and runs round both ways; what the owner or VEGAS says
travels the same way, louder is deeper; while it thinks, two lights run round. It fades out when the talk ends.

Four layered windows, one per edge, with per-pixel alpha: always on top, and never take a click or the focus (they are
transparent to the mouse, never activated, and not in the taskbar or Alt+Tab). They exist only while the glow shows.
Each frame is a lookup in a precomputed table times a colour, so the agent's CPU stays with the wake word.
"""

import ctypes
import math
import sys
import threading
import time
import numpy as np

from tokens import WAVES

STRENGTH = {"listening": 1.0, "thinking": 0.8, "speaking": 1.0}  # agent states that show it; any other fades it out
LEVELS = 64  # depths in the table
FPS = 30
STEP = 4  # px along the edge that share one line of the table
SPEED = 3200  # px/s: how fast the light and the voice run round the screen
_deep, _pink = (58, 116, 255), (212, 138, 255)
_blue, _teal, _violet = (WAVES["dark"][k] for k in ("blue", "teal", "violet"))
# the colours that flow round the screen, in the orb's own hues; the list closes on itself
HUES = {
    "listening": (_teal[1], _blue[1], _blue[2], _teal[1], _deep),
    "thinking": (_deep, _violet[1], _blue[1], _pink, _violet[1]),
    "speaking": (_blue[1], _violet[1], _pink, _blue[1], _blue[2], _deep),
}


def profiles(depth, levels=LEVELS):
    """(levels, depth) the colour's share and the white's (of 255, together never above it), for each depth of light, from
    the screen's edge (index 0) inward. Both end in nothing, with no slope left: no line where the window stops."""
    d = (np.arange(depth, dtype=np.float32) + 0.5) / depth
    reach = np.linspace(0.16, 1.0, levels, dtype=np.float32)[:, None]
    u = np.clip(d / reach, 0, 1)
    body = (0.5 + 0.5 * np.cos(u * math.pi)) ** 1.6 * (0.55 + 0.45 * reach)
    white = 0.5 * np.exp(-((d / 0.05) ** 2)) * body
    # the white goes to all four bytes of a pixel at once (Frame.draw)
    return tuple((255 * a).round().astype(np.uint32) * n for a, n in ((0.84 * body - 0.7 * white, 1), (white, 0x01010101)))


def around(colours, x):
    """(n, 3) the colour at each `x` (turns round the closed list), one melting into the next."""
    c = np.array(colours, np.float32)
    x = np.mod(x, 1) * len(c)
    i = x.astype(np.intp) % len(c)
    f = (x - np.floor(x))[:, None]
    f = f * f * (3 - 2 * f)
    return c[i] * (1 - f) + c[(i + 1) % len(c)] * f


def depths(s, total, away, t, heard, think=0.0, out=1e9):
    """How deep the light stands (0..1) at each `s` (px along the screen's edge, clockwise, `total` in all) at time `t` (s).
    `away`: px from the orb's corner, the short way; `heard(seconds ago)`: the voice's level then; `think`: 0..1, two lights
    running round; `out`: px the light has come from the orb so far. Whole waves fit round the screen: no seam."""
    a = s * (2 * math.pi / total)
    m = 0.4 + 0.09 * np.sin(5 * a - 1.1 * t) + 0.07 * np.sin(8 * a + 1.5 * t) + 0.035 * np.sin(13 * a - 2.1 * t + 1)
    m = m + 0.55 * heard(away / SPEED)
    if think:
        near = np.mod(s / total * 2 - t * 0.55, 1)  # two of them, a tail behind each
        m = m + think * (0.5 * near ** 5 * np.clip((1 - near) * 25, 0, 1) - 0.08)
    return np.clip(m, 0, 1) * np.clip((out - away) / 420, 0, 1) ** 0.7


def corner(d):
    """(turn 0..1, depth index) of each pixel of a d x d corner at the top right: the light goes round it in a soft curve."""
    y, x = np.mgrid[0:d, 0:d].astype(np.float32) + 0.5
    p, q = 1 - y / d, x / d
    most, least = np.maximum(p, q), np.minimum(p, q)
    m = most * (1 + 1.6 * (1 - most) * ((1 + (least / most) ** 2.5) ** 0.4 - 1))  # square at the very edge, round further in
    return np.arctan2(q, p) / (math.pi / 2), np.clip((1 - m) * d, 0, d - 1).astype(np.intp)


if sys.platform == "win32":  # the drawing above is tested anywhere; the windows exist only on Windows
    from ctypes import wintypes as W

    # --- Win32 (own WinDLL instances: their argtypes do not touch pystray's or keyboard's) ---------------------------------
    user32, gdi32 = ctypes.WinDLL("user32", use_last_error=True), ctypes.WinDLL("gdi32")
    LRESULT = ctypes.c_ssize_t
    WNDPROC = ctypes.WINFUNCTYPE(LRESULT, W.HWND, W.UINT, W.WPARAM, W.LPARAM)


    class WNDCLASSEXW(ctypes.Structure):
        _fields_ = [("cbSize", W.UINT), ("style", W.UINT), ("lpfnWndProc", WNDPROC), ("cbClsExtra", ctypes.c_int),
                    ("cbWndExtra", ctypes.c_int), ("hInstance", W.HINSTANCE), ("hIcon", W.HICON), ("hCursor", W.HANDLE),
                    ("hbrBackground", W.HBRUSH), ("lpszMenuName", W.LPCWSTR), ("lpszClassName", W.LPCWSTR), ("hIconSm", W.HICON)]


    class BITMAPINFOHEADER(ctypes.Structure):
        _fields_ = [("biSize", W.DWORD), ("biWidth", W.LONG), ("biHeight", W.LONG), ("biPlanes", W.WORD), ("biBitCount", W.WORD),
                    ("biCompression", W.DWORD), ("biSizeImage", W.DWORD), ("biXPelsPerMeter", W.LONG),
                    ("biYPelsPerMeter", W.LONG), ("biClrUsed", W.DWORD), ("biClrImportant", W.DWORD)]


    class BLENDFUNCTION(ctypes.Structure):
        _fields_ = [("BlendOp", ctypes.c_ubyte), ("BlendFlags", ctypes.c_ubyte), ("SourceConstantAlpha", ctypes.c_ubyte), ("AlphaFormat", ctypes.c_ubyte)]


    class MONITORINFO(ctypes.Structure):
        _fields_ = [("cbSize", W.DWORD), ("rcMonitor", W.RECT), ("rcWork", W.RECT), ("dwFlags", W.DWORD)]


    user32.DefWindowProcW.argtypes = [W.HWND, W.UINT, W.WPARAM, W.LPARAM]
    user32.DefWindowProcW.restype = LRESULT
    user32.CreateWindowExW.argtypes = [W.DWORD, W.LPCWSTR, W.LPCWSTR, W.DWORD, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int,
                                       W.HWND, W.HMENU, W.HINSTANCE, W.LPVOID]
    user32.CreateWindowExW.restype = W.HWND
    user32.UpdateLayeredWindow.argtypes = [W.HWND, W.HDC, ctypes.POINTER(W.POINT), ctypes.POINTER(W.SIZE), W.HDC, ctypes.POINTER(W.POINT),
                                           W.COLORREF, ctypes.POINTER(BLENDFUNCTION), W.DWORD]
    user32.MonitorFromWindow.restype = W.HMONITOR
    user32.MonitorFromWindow.argtypes = [W.HWND, W.DWORD]
    user32.GetForegroundWindow.restype = W.HWND
    user32.GetMonitorInfoW.argtypes = [W.HMONITOR, ctypes.POINTER(MONITORINFO)]
    user32.ShowWindow.argtypes = [W.HWND, ctypes.c_int]
    user32.DestroyWindow.argtypes = [W.HWND]
    user32.PeekMessageW.argtypes = [ctypes.POINTER(W.MSG), W.HWND, W.UINT, W.UINT, W.UINT]
    user32.DispatchMessageW.argtypes = [ctypes.POINTER(W.MSG)]
    gdi32.CreateCompatibleDC.argtypes = [W.HDC]
    gdi32.CreateCompatibleDC.restype = W.HDC
    gdi32.CreateDIBSection.argtypes = [W.HDC, ctypes.c_void_p, W.UINT, ctypes.POINTER(ctypes.c_void_p), W.HANDLE, W.DWORD]
    gdi32.CreateDIBSection.restype = W.HBITMAP
    gdi32.SelectObject.argtypes = [W.HDC, W.HGDIOBJ]
    gdi32.SelectObject.restype = W.HGDIOBJ
    gdi32.DeleteObject.argtypes = [W.HGDIOBJ]
    gdi32.DeleteDC.argtypes = [W.HDC]
    _proc = WNDPROC(lambda h, m, wp, lp: user32.DefWindowProcW(h, m, wp, lp))  # kept alive here: Windows calls it

CLASS = "vega-glow"
_registered = set()


def register(cls):
    """The window class of a Pane, once."""
    if cls not in _registered:
        wc = WNDCLASSEXW(ctypes.sizeof(WNDCLASSEXW), 0, _proc, 0, 0, None, None, None, None, None, cls, None)
        user32.RegisterClassExW(ctypes.byref(wc))
        _registered.add(cls)


# layered (per-pixel alpha) + transparent (clicks go through) + topmost + toolwindow (no taskbar, no Alt+Tab) + noactivate
EX_STYLE = 0x80000 | 0x20 | 0x8 | 0x80 | 0x08000000
WS_POPUP = 0x80000000


class Pane:
    """One layered window and the pixels it shows (`px`, a numpy view of its bitmap, rows top to bottom)."""

    def __init__(self, x, y, w, h, cls=CLASS, ex_style=EX_STYLE, title="VEGAS glow"):
        self.pos, self.size, self.src = W.POINT(x, y), W.SIZE(w, h), W.POINT(0, 0)
        self.hwnd = user32.CreateWindowExW(ex_style, cls, title, WS_POPUP, x, y, w, h, None, None, None, None)
        self.dc = gdi32.CreateCompatibleDC(None)
        bmi = BITMAPINFOHEADER(ctypes.sizeof(BITMAPINFOHEADER), w, -h, 1, 32, 0)  # negative height: top-down rows
        bits = ctypes.c_void_p()
        self.bmp = gdi32.CreateDIBSection(self.dc, ctypes.byref(bmi), 0, ctypes.byref(bits), None, 0)
        gdi32.SelectObject(self.dc, self.bmp)
        self.px = np.ctypeslib.as_array((ctypes.c_uint8 * (w * h * 4)).from_address(bits.value)).reshape(h, w, 4)
        self.px[:] = 0
        self.shown = False

    def push(self, alpha):
        blend = BLENDFUNCTION(0, 0, max(0, min(255, int(alpha))), 1)  # AC_SRC_OVER, constant alpha, AC_SRC_ALPHA
        user32.UpdateLayeredWindow(self.hwnd, None, self.pos, self.size, self.dc, self.src, 0, blend, 2)  # ULW_ALPHA
        if not self.shown:
            user32.ShowWindow(self.hwnd, 4)  # SW_SHOWNOACTIVATE: never takes the focus
            self.shown = True

    def close(self):
        user32.DestroyWindow(self.hwnd)
        gdi32.DeleteDC(self.dc)
        gdi32.DeleteObject(self.bmp)


class Frame:
    """The four panes round one screen: top and bottom span its width, left and right fill between them."""

    def __init__(self, left, top, right, bottom):
        register(CLASS)
        w, h = right - left, bottom - top
        self.box = left, top, w, h
        self.d = d = max(24, int(min(w, h) * 0.125))  # how far the loudest light reaches in
        self.total = 2 * (w + h)
        self.s = np.arange(0, self.total, STEP, dtype=np.float32)  # along the edge, clockwise from the top left
        self.body, self.white = profiles(d)
        turn, self.cd = corner(d)
        # where along the edge each pixel of the four corners is: top right, bottom right, bottom left, top left
        self.cs = [(((c + (turn * 2 - 1) * d) % self.total) / STEP).astype(np.intp) % len(self.s) for c in (w, w + h, 2 * w + h, 0)]
        self.panes = {
            "top": Pane(left, top, w, d),
            "bottom": Pane(left, bottom - d, w, d),
            "left": Pane(left, top + d, d, h - 2 * d),
            "right": Pane(right - d, top + d, d, h - 2 * d),
        }

    def corner(self):
        """Where the orb sits when nobody says: the lower right corner."""
        left, top, w, h = self.box
        return left + w, top + h

    def away(self, x, y):
        """px from the point of the edge nearest to (x, y) on the screen, the short way round."""
        left, top, w, h = self.box
        x, y = min(max(x - left, 0), w), min(max(y - top, 0), h)
        at = min((y, x), (w - x, w + y), (h - y, w + h + w - x), (x, 2 * w + h + h - y))[1]
        far = np.abs(self.s - at)
        return np.minimum(far, self.total - far)

    def draw(self, depth, colour, alpha):
        """`depth` (0..1) and `colour` (RGB) at each of self.s."""
        d, (_, _, w, h) = self.d, self.box
        k = np.rint(depth * (LEVELS - 1)).astype(np.intp)
        red, green, blue = colour.astype(np.uint32).T[..., None]
        much = self.body[k]
        # premultiplied BGRA, a pixel in one number, (along, in): two colours in each multiplication, 8 bits of room above each
        px = ((much * (blue | red << 16)) >> 8 & 0xFF00FF) | ((much * (green | 255 << 16)) & 0xFF00FF00)
        px += self.white[k]

        def strip(a, n):
            return np.repeat(px[a // STEP : (a + n) // STEP + 1], STEP, 0)[a % STEP : a % STEP + n]

        top, bottom, left, right = (self.panes[n].px.view(np.uint32)[..., 0] for n in ("top", "bottom", "left", "right"))
        top[:, d : w - d] = strip(d, w - 2 * d).swapaxes(0, 1)
        right[:] = strip(w + d, h - 2 * d)[:, ::-1]
        bottom[:, d : w - d] = strip(w + h + d, w - 2 * d)[::-1].swapaxes(0, 1)[::-1]
        left[:] = strip(2 * w + h + d, h - 2 * d)[::-1]
        turned = [np.rot90(px[c, self.cd], -n) for n, c in enumerate(self.cs)]
        top[:, -d:], bottom[:, -d:], bottom[:, :d], top[:, :d] = turned
        for p in self.panes.values():
            p.push(alpha)

    def close(self):
        for p in self.panes.values():
            p.close()


def active_screen():
    """(left, top, right, bottom) in pixels of the screen with the window in front."""
    mi = MONITORINFO(ctypes.sizeof(MONITORINFO))
    user32.GetMonitorInfoW(user32.MonitorFromWindow(user32.GetForegroundWindow(), 1), ctypes.byref(mi))  # else primary
    r = mi.rcMonitor
    return r.left, r.top, r.right, r.bottom


def calm():
    """Windows' "Animation effects" are off."""
    on = W.BOOL(1)
    user32.SystemParametersInfoW(0x1042, 0, ctypes.byref(on), 0)  # SPI_GETCLIENTAREAANIMATION
    return not on.value


class EdgeGlow:
    """Fed the agent's state (`state`) and the mic's frames (`hear`); draws in its own thread. `loud()`: how loud VEGAS's own
    voice is now (0..1); `orb()`: (left, top, side) of the floating orb, where the light comes from."""

    def __init__(self, log, loud=None, orb=None):
        self.log, self.mode, self.level, self.loud, self.orb = log, "idle", 0.0, loud, orb
        self.go = threading.Event()
        user32.SetProcessDPIAware()  # the screen's real pixels, so the light is sharp at any scaling
        threading.Thread(target=self.run, daemon=True, name="glow").start()

    def state(self, s):
        self.mode = s
        if s in STRENGTH:
            self.go.set()

    def hear(self, frame):
        """The owner's voice level from one int16 mic frame, while listening."""
        if self.mode == "listening":
            rms = float(np.sqrt(np.mean(np.square(frame, dtype=np.float32))))
            self.level = max(min(1.0, rms / 2500), self.level * 0.85)  # rises at once, falls softly

    def run(self):
        while True:
            self.go.wait()
            self.go.clear()
            try:
                self.show()
            except Exception as e:  # noqa: BLE001 - a broken glow must never stop the voice agent
                self.log(f"[agent] edge glow failed: {e}")
                time.sleep(5)

    def show(self):
        frame, fade, think, t0, msg = Frame(*active_screen()), 0.0, 0.0, time.monotonic(), W.MSG()
        x, y, side = (self.orb and self.orb()) or (*frame.corner(), 0)
        away, still = frame.away(x + side / 2, y + side / 2), calm()
        past, hue = np.zeros(64, np.float32), None  # the voice's level, frame by frame, the newest first
        try:
            while True:
                start = time.monotonic()
                mode, t = self.mode, start - t0
                want = STRENGTH.get(mode, 0.0)
                fade += (want - fade) * (0.2 if want > fade else 0.07)  # in within ~0.3 s, out over ~1.5 s
                if not want and fade < 0.01:
                    return
                if mode == "speaking" and self.loud:
                    self.level = max(float(self.loud()), self.level * 0.8)
                elif mode != "listening":
                    self.level *= 0.9
                past[1:] = past[:-1].copy()
                past[0] = past[1] + (self.level - past[1]) * 0.45  # a voice's jumps become slopes
                think += ((mode == "thinking") - think) * 0.12
                if mode in HUES:  # one state's colours melt into the next one's
                    to = around(HUES[mode], frame.s / frame.total * 2 - (0 if still else t * 0.045))
                    hue = to if hue is None else hue + (to - hue) * 0.12
                if still:  # Windows' animations are off: an even light, no deeper and no shallower
                    depth = np.full_like(frame.s, 0.4)
                else:
                    heard = lambda ago: np.interp(ago * FPS, np.arange(len(past)), past)  # noqa: E731
                    depth = depths(frame.s, frame.total, away, t, heard, think, t * frame.total)
                frame.draw(depth, hue, 255 * fade)
                while user32.PeekMessageW(ctypes.byref(msg), None, 0, 0, 1):  # PM_REMOVE: keep the panes responsive
                    user32.DispatchMessageW(ctypes.byref(msg))
                time.sleep(max(0.0, (0.2 if still and want and fade > 0.99 * want else 1 / FPS) - (time.monotonic() - start)))
        finally:
            frame.close()


if __name__ == "__main__":  # a look at it: python glow.py  (11 s: listening, thinking, speaking, then it fades out)
    g = EdgeGlow(print, lambda: abs(math.sin(time.monotonic() * 7) * math.sin(time.monotonic() * 1.9)))
    for s, secs in (("listening", 3), ("thinking", 3), ("speaking", 3), ("idle", 2)):
        g.state(s)
        end = time.monotonic() + secs
        while time.monotonic() < end:
            g.hear((np.random.randn(1280) * 3000 * abs(math.sin(time.monotonic() * 3))).astype(np.int16))
            time.sleep(0.08)
