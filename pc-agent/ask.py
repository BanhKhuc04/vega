"""The orb's ask box: a tap on the orb opens one input line beside it, Enter asks VEGAS, Esc or a click anywhere else
closes it. The answer shows beside the orb for a few seconds, then fades out (the agent also reads it aloud). No history.

Everything here runs in the orb's thread: it creates the windows and pumps their messages. `answer()` is the one call
from other threads; it only leaves the text for the orb's next frame.
"""

import ctypes
import math
import time

from desktop import light_theme
from tokens import DARK, LIGHT

BOX = (300, 40)  # the ask line, logical px
GAP = 10  # between it (or the answer) and the orb
SAY_W = 300  # the answer's widest, logical px
BUSY = "VEGAS đang trả lời câu trước, sếp hỏi lại sau nhé."
# (the box, its text, its edge and the label), in the orb's look: dark glass, or the app's light panel on a light Windows
LOOK = {False: ((6, 14, 30), DARK["ink"], DARK["accent"]), True: (LIGHT["panel"], LIGHT["ink"], LIGHT["accent"])}
PAINTSTRUCT = None  # made with the Win32 types, on Windows only


def beside(orb, w, h, work, gap):
    """Where a w x h box goes next to the orb's window (left, top, side): left of the ring when there is room, else
    right of it; centred on it in height; always inside the work area (left, top, right, bottom)."""
    x, y, side = orb
    left, top, right, bottom = work
    inset = side * 22 // 100  # the ring, wobble included, fills the middle of the window
    bx = x + inset - gap - w if x + inset - gap - w >= left else x + side - inset + gap
    by = y + (side - h) // 2
    return min(max(bx, left), right - w), min(max(by, top), bottom - h)


def say_time(text):
    """How long an answer stays: long enough to read it, 4 to 14 s."""
    return min(14.0, max(4.0, 2.5 + len(text) / 16))


def draw_say(text, scale=1.0, light=False):
    """The answer card (PIL RGBA), in the panels' shape and lettering: a short answer large, at most 6 lines; what is longer fades out (the whole of it is in Trò chuyện)."""
    from PIL import Image, ImageDraw

    import typeset

    fill, ink, accent = LOOK[light]
    k = 2  # drawn 2x, then scaled down
    size = 18 if len(text) <= 60 else 15
    font = typeset.face(typeset.PLAIN[0], round(size * scale * k))
    pad, line = round(18 * scale * k), round(size * 1.45 * scale * k)
    probe = ImageDraw.Draw(Image.new("L", (1, 1)))
    width = SAY_W * scale * k - 2 * pad
    lines = []
    for para in text.strip().splitlines() or [""]:  # wrapped by measured width: letters are not all one size
        cur = ""
        for wd in para.split():
            trial = f"{cur} {wd}".strip()
            if probe.textlength(trial, font=font) <= width or not cur:
                cur = trial
            else:
                lines.append(cur)
                cur = wd
        lines.append(cur)
    more = len(lines) > 6
    lines = lines[:6]
    w = round(min(width, max(probe.textlength(s, font=font) for s in lines)) + 2 * pad)
    h = round(len(lines) * line + 2 * pad - (line - size * scale * k) * 0.6)
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    r = round(20 * scale * k)
    d.rounded_rectangle((0, 0, w - 1, h - 1), r, fill=fill + (240,), outline=accent + (150,), width=max(1, round(scale * k)))
    for n, s in enumerate(lines):
        faint = more and n >= 4
        d.text((pad, pad + n * line), s, fill=tuple(round(a + (b - a) * (0.35 if n == 5 else 0.7)) for a, b in zip(fill, ink)) + (255,) if faint else ink + (255,), font=font, anchor="la")
    return img.resize((max(1, w // k), max(1, h // k)), Image.LANCZOS)


def premultiplied(img):
    """A PIL RGBA picture as BGRA uint8 with colour times alpha: what a layered window takes."""
    import numpy as np

    a = np.asarray(img, np.uint16)
    return np.dstack([a[..., 2::-1] * a[..., 3:] // 255, a[..., 3]]).astype(np.uint8)


def label_bgra(width, light=False):
    """The box's label: the logo's VEGΛS in the accent blue on the box's fill, as BGRA rows for a DIB."""
    import numpy as np

    import orb

    fill, _, accent = LOOK[light]
    a = np.asarray(orb.lettering(width), np.float32)[..., None] / 255
    rgb = np.array(fill, np.float32) * (1 - a) + np.array(accent, np.float32) * a
    out = np.zeros(a.shape[:2] + (4,), np.uint8)
    out[..., :3] = rgb[..., ::-1].round()
    out[..., 3] = 255
    return np.ascontiguousarray(out)


def colorref(rgb):
    return rgb[0] | rgb[1] << 8 | rgb[2] << 16


class AskBox:
    def __init__(self, on_ask, log):
        """`on_ask(text)`: sends the question; False when VEGAS is busy with the last one."""
        self.on_ask, self.log = on_ask, log
        self.hwnd = self.edit = None
        self.pending = None  # an answer waiting for the orb's thread
        self.say = None  # (pane, shown at, stays for)

    # --- set up, in the orb's thread --------------------------------------------------------------------------------
    def setup(self, u, W, scale, orb_hwnd):
        import glow

        self.u, self.W, self.g, self.scale, self.orb_hwnd = u, W, glow.gdi32, scale, orb_hwnd
        self.BMI = glow.BITMAPINFOHEADER
        _api(u, glow.gdi32, W)
        self.proc_ref = glow.WNDPROC(self.proc)  # kept: Windows calls it
        wc = glow.WNDCLASSEXW(ctypes.sizeof(glow.WNDCLASSEXW), 0, self.proc_ref, 0, 0, None, None, u.LoadCursorW(None, 32512), None, None, "vega-ask", None)
        u.RegisterClassExW(ctypes.byref(wc))
        wc = glow.WNDCLASSEXW(ctypes.sizeof(glow.WNDCLASSEXW), 0, glow._proc, 0, 0, None, None, None, None, None, "vega-say", None)
        u.RegisterClassExW(ctypes.byref(wc))
        w, h = (round(v * scale) for v in BOX)
        # a popup: topmost, toolwindow (no taskbar, no Alt+Tab), clipping its child; shown only when asked
        self.hwnd = u.CreateWindowExW(0x8 | 0x80, "vega-ask", "VEGAS · Hỏi", 0x80000000 | 0x02000000, 0, 0, w, h, None, None, None, None)
        self.font = self.g.CreateFontW(-round(15 * scale), 0, 0, 0, 400, 0, 0, 0, 1, 0, 0, 5, 0, "Segoe UI")
        self.dress(light_theme("AppsUseLightTheme"))
        self.text_x = round(76 * scale)  # after the VEGAS label
        eh = round(22 * scale)
        self.edit = u.CreateWindowExW(0, "EDIT", "", 0x40000000 | 0x10000000 | 0x80, self.text_x, (h - eh) // 2, w - self.text_x - round(14 * scale), eh, self.hwnd, 1, None, None)
        u.SendMessageW(self.edit, 0x30, self.font, 1)  # WM_SETFONT
        u.SendMessageW(self.edit, 0xC5, 500, 0)  # EM_LIMITTEXT: the agent keeps 500 characters
        self.size = (w, h)

    def dress(self, light):
        """The box in Windows' light or dark colours."""
        self.light = light
        fill, _, accent = LOOK[light]
        old, self.brush = getattr(self, "brush", None), self.g.CreateSolidBrush(colorref(fill))
        self.u.SetClassLongPtrW(self.hwnd, -10, self.brush)  # GCLP_HBRBACKGROUND
        if old:
            self.g.DeleteObject(old)
        self.label = label_bgra(round(46 * self.scale), light)
        for attr, value in ((20, int(not light)), (33, 2), (34, colorref(accent))):  # dark, round corners, a blue edge
            v = ctypes.c_int(value)
            ctypes.windll.dwmapi.DwmSetWindowAttribute(self.W.HWND(self.hwnd), attr, ctypes.byref(v), 4)

    # --- the ask line -----------------------------------------------------------------------------------------------
    def toggle(self, orb, work):
        if self.hwnd is None:
            return
        if self.u.IsWindowVisible(self.hwnd):
            self.close()
        else:
            self.open(orb, work)

    def open(self, orb, work):
        u = self.u
        self.drop_say()
        light = light_theme("AppsUseLightTheme")
        if light != self.light:
            self.dress(light)
        w, h = self.size
        x, y = beside(orb, w, h, work, round(GAP * self.scale))
        u.SetWindowTextW(self.edit, "")
        u.SetWindowPos(self.hwnd, ctypes.c_void_p(-1), x, y, w, h, 0x40)  # HWND_TOPMOST, SWP_SHOWWINDOW
        u.SetForegroundWindow(self.hwnd)  # allowed: the tap on the orb was this process's input
        u.SetFocus(self.edit)

    def close(self):
        if self.hwnd and self.u.IsWindowVisible(self.hwnd):
            self.u.ShowWindow(self.hwnd, 0)  # SW_HIDE
            # the window that gets the focus back may be topmost too: the orb goes back on top of it
            self.u.SetWindowPos(self.orb_hwnd, ctypes.c_void_p(-1), 0, 0, 0, 0, 0x1 | 0x2 | 0x10)  # NOSIZE, NOMOVE, NOACTIVATE

    def key(self, msg):
        """From the orb's message loop, before dispatch: Enter asks, Esc closes. True when it took the key."""
        if self.edit is None or msg.message != 0x100 or msg.hWnd != self.edit:  # WM_KEYDOWN in the line
            return False
        if msg.wParam == 0x1B:  # VK_ESCAPE
            self.close()
            return True
        if msg.wParam == 0x0D:  # VK_RETURN
            buf = ctypes.create_unicode_buffer(501)
            self.u.GetWindowTextW(self.edit, buf, 501)
            text = buf.value.strip()
            if text:
                self.close()
                try:
                    if not self.on_ask(text):
                        self.answer(BUSY)
                except Exception as e:  # noqa: BLE001 - a failed question must not stop the orb
                    self.log(f"[agent] ask box failed: {e}")
            return True
        return False

    def proc(self, hwnd, msg, wp, lp):
        u, g = self.u, self.g
        if msg == 0x6 and wp & 0xFFFF == 0:  # WM_ACTIVATE, WA_INACTIVE: a click anywhere else closes it
            self.close()
        elif msg == 0x133:  # WM_CTLCOLOREDIT: the line's colours
            fill, ink, _ = LOOK[self.light]
            g.SetTextColor(wp, colorref(ink))
            g.SetBkColor(wp, colorref(fill))
            return self.brush
        elif msg == 0xF:  # WM_PAINT: the VEGAS label before the line
            ps = PAINTSTRUCT()
            hdc = u.BeginPaint(hwnd, ctypes.byref(ps))
            px = self.label
            lh, lw = px.shape[:2]
            bmi = self.BMI(ctypes.sizeof(self.BMI), lw, -lh, 1, 32, 0)  # top-down rows
            g.SetDIBitsToDevice(hdc, round(16 * self.scale), (self.size[1] - lh) // 2, lw, lh, 0, 0, 0, lh, px.ctypes.data, ctypes.byref(bmi), 0)
            u.EndPaint(hwnd, ctypes.byref(ps))
            return 0
        return u.DefWindowProcW(hwnd, msg, wp, lp)

    # --- the answer -------------------------------------------------------------------------------------------------
    def answer(self, text):
        """Any thread: the answer to show next to the orb."""
        self.pending = text

    def tick(self, orb, work):
        """Each orb frame: shows a waiting answer, fades the shown one in and out."""
        if self.hwnd is None:
            return
        text, self.pending = self.pending, None
        if text:
            self.show_say(text, orb, work)
        if not self.say:
            return
        pane, t0, stay = self.say
        now = time.monotonic()
        if self.hovered(pane):  # the owner is reading it: it stays, and leaves 1.5 s after the cursor does
            t0 = self.say[1] = max(t0, now - stay + 1.5)
        t = now - t0
        alpha = min(1.0, t / 0.2) * min(1.0, max(0.0, (stay - t) / 0.6))
        if t >= stay:
            self.drop_say()
        else:
            pane.push(255 * math.sin(alpha * math.pi / 2))

    def show_say(self, text, orb, work):
        import glow

        self.drop_say()
        img = draw_say(text, self.scale, light_theme("AppsUseLightTheme"))
        px = premultiplied(img)  # before the window: one that cannot be drawn leaves none behind
        w, h = img.size
        x, y = beside(orb, w, h, work, round(GAP * self.scale))
        pane = glow.Pane(x, y, w, h, "vega-say", glow.EX_STYLE, "VEGAS · Trả lời")
        pane.px[:] = px
        self.say = [pane, time.monotonic(), say_time(text)]

    def hovered(self, pane):
        pt = self.W.POINT()
        self.u.GetCursorPos(ctypes.byref(pt))
        return 0 <= pt.x - pane.pos.x < pane.size.cx and 0 <= pt.y - pane.pos.y < pane.size.cy

    def drop_say(self):
        if self.say:
            self.say[0].close()
            self.say = None


def _api(u, g, W):
    """The calls the box needs, with 64-bit-safe types (on glow's own WinDLLs)."""
    global PAINTSTRUCT

    class PAINTSTRUCT(ctypes.Structure):
        _fields_ = [("hdc", W.HDC), ("fErase", W.BOOL), ("rcPaint", W.RECT), ("fRestore", W.BOOL), ("fIncUpdate", W.BOOL), ("rgbReserved", ctypes.c_byte * 32)]

    u.SendMessageW.argtypes = [W.HWND, W.UINT, W.WPARAM, W.LPARAM]
    u.SendMessageW.restype = ctypes.c_ssize_t
    u.SetWindowPos.argtypes = [W.HWND, ctypes.c_void_p, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, W.UINT]
    u.IsWindowVisible.argtypes = [W.HWND]
    u.SetFocus.argtypes = [W.HWND]
    u.SetWindowTextW.argtypes = [W.HWND, W.LPCWSTR]
    u.GetWindowTextW.argtypes = [W.HWND, W.LPWSTR, ctypes.c_int]
    u.BeginPaint.argtypes = [W.HWND, ctypes.POINTER(PAINTSTRUCT)]
    u.BeginPaint.restype = W.HDC
    u.EndPaint.argtypes = [W.HWND, ctypes.POINTER(PAINTSTRUCT)]
    u.SetClassLongPtrW.argtypes = [W.HWND, ctypes.c_int, ctypes.c_void_p]
    u.SetClassLongPtrW.restype = ctypes.c_void_p
    g.CreateSolidBrush.argtypes = [W.COLORREF]
    g.CreateSolidBrush.restype = W.HBRUSH
    g.CreateFontW.argtypes = [ctypes.c_int] * 5 + [W.DWORD] * 8 + [W.LPCWSTR]
    g.CreateFontW.restype = W.HFONT
    g.SetTextColor.argtypes = [W.HDC, W.COLORREF]
    g.SetBkColor.argtypes = [W.HDC, W.COLORREF]
    g.SetDIBitsToDevice.argtypes = [W.HDC, ctypes.c_int, ctypes.c_int, W.DWORD, W.DWORD, ctypes.c_int, ctypes.c_int, W.UINT, W.UINT, ctypes.c_void_p, ctypes.c_void_p, W.UINT]
