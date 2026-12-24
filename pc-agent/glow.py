"""The VEGAS edge glow on this PC: while the owner talks to VEGAS and while it answers aloud, a soft blue light waves
around the edge of the active screen, and breathes with the voice. It fades out when the talk ends.

Four layered windows, one per edge, with per-pixel alpha: always on top, and never take a click or the focus (they are
transparent to the mouse, never activated, and not in the taskbar or Alt+Tab). They exist only while the glow shows.
Each frame is a lookup in a precomputed table, so the agent's CPU stays with the wake word.
"""

import ctypes
import math
import sys
import threading
import time
import numpy as np

from desktop import ACCENT, HI

DEEP = (30, 96, 255)  # the glow's inner end: a deeper blue than the accent
STRENGTH = {"listening": 1.0, "thinking": 0.6, "speaking": 0.9}  # agent states that show it; any other fades it out
LEVELS = 24  # thicknesses in the table
FPS = 30


def profiles(depth, levels=LEVELS):
    """(levels, depth, 4) BGRA uint8, premultiplied: for each thickness, the light from the screen's edge (index 0) inward.
    A thin bright line on the edge, a soft body after it; light blue at the edge, the accent, then a deep blue."""
    d = np.arange(depth, dtype=np.float32)
    reach = depth * np.linspace(0.1, 0.5, levels, dtype=np.float32)[:, None]
    a = np.clip(0.95 * np.exp(-d / reach) + 0.45 * np.exp(-d / 2.5), 0, 1)
    t = np.clip(d / (depth * 0.6), 0, 1)[:, None]
    hi, acc, deep = (np.array(c, np.float32) for c in (HI, ACCENT, DEEP))
    rgb = np.where(t < 0.25, hi + (acc - hi) * (t / 0.25), acc + (deep - acc) * ((t - 0.25) / 0.75))
    out = np.empty((levels, depth, 4), np.uint8)
    out[..., :3] = (rgb[None, :, ::-1] * a[..., None]).round()  # BGR, times alpha
    out[..., 3] = (a * 255).round()
    return out


def thickness(s, t, level, levels=LEVELS):
    """The level of the table at each position `s` (px along the screen's edge, clockwise from the top left) at time `t`
    (s): two waves running round the screen in opposite directions, swelling with the voice `level` (0..1)."""
    m = 0.5 + 0.27 * np.sin(s * (2 * math.pi / 720) - 1.4 * t) + 0.23 * np.sin(s * (2 * math.pi / 260) + 2.3 * t)
    m *= 0.55 + 0.45 * level
    return np.clip(m * (levels - 1), 0, levels - 1).astype(np.intp)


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
_registered = False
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
    """The four panes round one screen: top and bottom span its width, left and right fill between them. A corner gets the
    brighter of its two edges, so the light turns the corner without a seam."""

    def __init__(self, left, top, right, bottom):
        global _registered
        if not _registered:
            wc = WNDCLASSEXW(ctypes.sizeof(WNDCLASSEXW), 0, _proc, 0, 0, None, None, None, None, None, CLASS, None)
            user32.RegisterClassExW(ctypes.byref(wc))
            _registered = True
        w, h = right - left, bottom - top
        self.d = d = max(24, int(min(w, h) * 0.07))  # how far the light reaches in
        self.table = profiles(d)
        x, y = np.arange(w, dtype=np.float32), np.arange(h, dtype=np.float32)
        # position along the edge, clockwise from the top left, so the waves run round the screen
        self.s = {"top": x, "right": w + y, "bottom": w + h + (w - x), "left": 2 * w + h + (h - y)}
        self.panes = {
            "top": Pane(left, top, w, d),
            "bottom": Pane(left, bottom - d, w, d),
            "left": Pane(left, top + d, d, h - 2 * d),
            "right": Pane(right - d, top + d, d, h - 2 * d),
        }

    def draw(self, t, level, alpha):
        P, d = self.table, self.d
        i = {k: thickness(s, t, level) for k, s in self.s.items()}
        top, bottom, left, right = (self.panes[k].px for k in ("top", "bottom", "left", "right"))
        top[:] = P[i["top"]].swapaxes(0, 1)
        bottom[:] = P[i["bottom"]].swapaxes(0, 1)[::-1]
        left[:] = P[i["left"][d:-d]]
        right[:] = P[i["right"][d:-d]][:, ::-1]
        for px, rows in ((top, slice(0, d)), (bottom, slice(-d, None))):
            np.maximum(px[:, :d], P[i["left"][rows]], out=px[:, :d])
            np.maximum(px[:, -d:], P[i["right"][rows]][:, ::-1], out=px[:, -d:])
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


class EdgeGlow:
    """Fed the agent's state (`state`) and the mic's frames (`hear`); draws in its own thread."""

    def __init__(self, log):
        self.log, self.mode, self.level = log, "idle", 0.0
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
        frame, fade, t0, msg = Frame(*active_screen()), 0.0, time.monotonic(), W.MSG()
        try:
            while True:
                start = time.monotonic()
                want = STRENGTH.get(self.mode, 0.0)
                fade += (want - fade) * (0.2 if want > fade else 0.07)  # in within ~0.3 s, out over ~1.5 s
                if not want and fade < 0.01:
                    return
                t = start - t0
                if self.mode == "speaking":  # no level from the speaker: a calm pulse instead
                    self.level = 0.5 + 0.3 * math.sin(t * 5.1) * math.sin(t * 1.7)
                elif self.mode != "listening":
                    self.level *= 0.95
                frame.draw(t, self.level, 255 * fade * (0.7 + 0.3 * self.level))
                while user32.PeekMessageW(ctypes.byref(msg), None, 0, 0, 1):  # PM_REMOVE: keep the panes responsive
                    user32.DispatchMessageW(ctypes.byref(msg))
                time.sleep(max(0.0, 1 / FPS - (time.monotonic() - start)))
        finally:
            frame.close()


if __name__ == "__main__":  # a look at it: python glow.py  (8 s: listening, speaking, then it fades out)
    g = EdgeGlow(print)
    for s, secs in (("listening", 3), ("speaking", 3), ("idle", 2)):
        g.state(s)
        end = time.monotonic() + secs
        while time.monotonic() < end:
            g.hear((np.random.randn(1280) * 3000 * abs(math.sin(time.monotonic() * 3))).astype(np.int16))
            time.sleep(0.08)
