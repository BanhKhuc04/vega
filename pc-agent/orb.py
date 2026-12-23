"""The VEGAS orb floating over every app on this PC: always on top, bottom right until dragged elsewhere (the spot is
kept), never takes the focus and is not in the taskbar or Alt+Tab. Only the orb takes clicks: anywhere else, even on
its glow, the click goes to the app under it. A tap opens the chat bubble beside it, a right click the menu.

It shows the agent's state like the dashboard does: idle breathing, listening (brighter, ripples going out), thinking
(arcs spinning), speaking (the core pulsing). Each state is a loop of frames drawn once, so showing it costs a copy.
"""

import ctypes
import json
import math
import os
import threading
import time

import numpy as np

from desktop import ACCENT, BG, HI, STORE

LOOP_S, FPS = 4.0, 16  # every motion below repeats exactly in one loop
FRAMES = int(LOOP_S * FPS)
SIDE = 132  # the window, in logical px; the orb itself is 60 % of it, the rest is room for its glow and ripples
CORE = (232, 246, 255)
VIOLET = (140, 150, 255)  # thinking's arcs: still VEGAS blue, leaning to violet so the state reads at a glance
POS_FILE = os.path.join(STORE, "orb.json")

# per state: halo strength, core size and light, arc speed (x120 degrees a loop), breaths a loop, ripples, arc colour
LOOKS = {
    "idle": dict(halo=0.26, core=0.30, light=0.75, spin=1, breaths=1, ripples=0, arcs=ACCENT),
    "listening": dict(halo=0.5, core=0.36, light=1.0, spin=2, breaths=2, ripples=2, arcs=HI),
    "thinking": dict(halo=0.34, core=0.26, light=0.7, spin=4, breaths=4, ripples=0, arcs=VIOLET),
    "speaking": dict(halo=0.44, core=0.36, light=0.95, spin=2, breaths=0, ripples=1, arcs=ACCENT),
}


def draw(state, phase, size):
    """One frame (PIL RGBA, `size` px square) of `state` at `phase` (0..1 of the loop)."""
    from PIL import Image, ImageDraw

    L = LOOKS[state]
    k = 2  # drawn 2x larger, then scaled down: smooth edges
    S = size * k
    c = S / 2
    R = S * 0.3  # the orb's radius
    tau = 2 * math.pi * phase
    if state == "speaking":  # a voice-like pulse: three rhythms that all close the loop
        beat = 0.5 + 0.22 * math.sin(tau * 5) + 0.18 * math.sin(tau * 8 + 1) + 0.1 * math.sin(tau * 13)
    else:
        beat = 0.5 + 0.5 * math.sin(tau * L["breaths"] - math.pi / 2)
    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32)
    r = np.hypot(xx - c + 0.5, yy - c + 0.5) / R  # 1 on the orb's edge

    # halo: a soft accent light outside the edge, breathing
    halo = L["halo"] * (0.8 + 0.35 * beat) * np.exp(-(((r - 1) / 0.42) ** 2)) * (r > 0.9)
    # the sphere: dark glass, deep blue at the centre to the scene's black at the edge, lit from inside by the core
    sphere = np.clip((1.0 - r) * R / 1.2, 0, 1)  # its own anti-aliased edge (also good after the 3x scale)
    shade = np.clip(r, 0, 1)[..., None]
    rgb = np.array((10, 30, 66), np.float32) * (1 - shade) + np.array(BG, np.float32) * shade
    core_r = L["core"] * (0.9 + 0.2 * beat)
    core = L["light"] * (0.75 + 0.25 * beat) * np.clip(1 - r / core_r, 0, 1) ** 1.3
    inner = L["light"] * 0.55 * np.exp(-((r / (core_r * 2.2)) ** 2))  # the core's light in the glass
    rgb = rgb + inner[..., None] * (np.array(ACCENT, np.float32) - rgb)
    rgb = rgb + core[..., None] * (np.array(CORE, np.float32) - rgb)
    a_sphere = sphere * 0.94
    # composite sphere over halo (straight alpha)
    a = a_sphere + halo * (1 - a_sphere)
    out = (rgb * a_sphere[..., None] + np.array(ACCENT, np.float32) * (halo * (1 - a_sphere))[..., None]) / np.maximum(a, 1e-6)[..., None]
    img = Image.fromarray(np.dstack([out, a * 255]).clip(0, 255).astype(np.uint8), "RGBA")

    layer = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)

    def ring(radius, width, colour, alpha, arcs=((0, 360),), turn=0.0):
        box = (c - radius, c - radius, c + radius, c + radius)
        for a0, a1 in arcs:
            d.arc(box, -(a1 + turn), -(a0 + turn), fill=tuple(colour) + (int(255 * alpha),), width=max(1, round(width)))

    for i in range(L["ripples"]):  # rings leaving the orb, fading as they go
        p = (phase * (2 if state == "listening" else 3) + i / max(1, L["ripples"])) % 1
        ring(R * (1.02 + 0.6 * p), k * 1.2, HI, 0.55 * (1 - p) ** 1.5)
    turn = 120 * L["spin"] * phase
    w = R * 0.07
    ring(R * 0.74, w, L["arcs"], 0.95, ((0, 100), (120, 220), (240, 340)), turn)  # the dashboard's broken ring
    for a in (100, 220, 340):  # its beads, at the arcs' ends
        x, y = c + math.cos(math.radians(a + turn)) * R * 0.74, c - math.sin(math.radians(a + turn)) * R * 0.74
        b = w * 0.62
        d.ellipse((x - b, y - b, x + b, y + b), fill=CORE + (240,))
    dashes = [(j * 30, j * 30 + 14) for j in range(12)]  # an inner dashed ring turning the other way (12-fold)
    ring(R * 0.56, k * 0.9, HI, 0.45 if state != "thinking" else 0.8, dashes, -30 * L["spin"] * phase * (3 if state == "thinking" else 1))
    ring(R * 0.985, k * 1.1, HI, 0.85)  # the crisp rim, reads on light and dark apps alike
    img.alpha_composite(layer)
    return img.resize((size, size), Image.LANCZOS)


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
    """The orb's window, in its own thread. `on_tap()` runs on a tap; `items()` gives the right-click menu as
    (label, checked() or None, action) tuples, None for a line."""

    def __init__(self, on_tap, items, log):
        self.on_tap, self.items, self.log = on_tap, items, log
        self.mode, self.visible = "idle", True
        self.loops, self.rect = {}, None  # rect: (left, top, side) in pixels, once the window exists
        self.press = self.pane = None
        self.dragging = self.catching = False
        threading.Thread(target=self.run, daemon=True, name="orb").start()

    def state(self, s):
        self.mode = s if s in LOOKS else "idle"

    def toggle(self):
        self.visible = not self.visible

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
        side = int(SIDE * u.GetDpiForSystem() / 96) // 2 * 2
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
        fade, shown, t0, msg = 0.0, True, time.monotonic(), W.MSG()
        cur, prev, blend = "idle", None, 1.0
        while True:
            start = time.monotonic()
            want = 1.0 if self.visible else 0.0
            fade += (want - fade) * 0.25
            if not self.visible and fade < 0.02 and shown:
                u.ShowWindow(self.pane.hwnd, 0)  # SW_HIDE
                shown = False
            elif self.visible and not shown:
                u.ShowWindow(self.pane.hwnd, 4)  # SW_SHOWNOACTIVATE
                shown = True
            mode = self.mode if self.mode in self.loops else "idle"
            if mode != cur:  # crossfade from the old state's loop over ~0.3 s
                prev, cur, blend = cur, mode, 0.0
            i = int((start - t0) * FPS) % FRAMES
            frame = self.loops[cur][i]
            if blend < 1:
                blend = min(1.0, blend + 1 / (0.3 * FPS))
                frame = (self.loops[prev][i] * (1 - blend) + frame * blend).astype(np.uint8)
            if shown:
                self.pane.px[:] = frame
                self.pane.push(255 * fade)
                self.follow_cursor()
            # sleep until the next frame, but wake at once for the mouse (drag, tap)
            u.MsgWaitForMultipleObjects(0, None, False, max(0, int((1 / FPS - (time.monotonic() - start)) * 1000)), 0x4FF)
            while u.PeekMessageW(ctypes.byref(msg), None, 0, 0, 1):
                u.TranslateMessage(ctypes.byref(msg))
                u.DispatchMessageW(ctypes.byref(msg))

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
                self.safe(self.on_tap)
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
