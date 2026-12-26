"""Draw on the screen (contract v26, brief 0046): `vega/system/pc_draw` -> shapes over the window a `look` read.

One layered window over that window, where it is now: transparent, click-through, topmost, never focused, per-monitor DPI
aware (real pixels on every monitor). Shown SHOW_S, then faded out; a new drawing replaces the one on screen. Labels are
text drawn by Pillow, never markup. Same checks as the other orders: never retained or stale, only on Windows, and only
for an `id` query.py read a window for in the last 2 minutes.
"""

import json
import re
import sys
import threading
import time
from datetime import datetime, timezone

import game
import query
from opener import MAX_AGE_S, order_id

TOPIC = "vega/system/pc_draw"
KEYS = {"v", "ts", "id", "shapes"}
SHAPES = ("box", "circle", "arrow", "highlight")
SHOW_S, FADE_S = 6.0, 0.8
CYAN = (40, 200, 255)  # the orb's light
INK = (14, 18, 26)
POINTS = re.compile(r"\b(?:(?:cái|nút|đoạn|chỗ|dòng|hình|ảnh|chữ|từ|câu|biểu tượng) (?:này|kia|đó)|đây là|con chuột|đang chỉ|this|that)\b", re.I)  # a question about what the mouse is on


def shapes_of(payload, retained, now=None):
    """(id, [{kind, b, label}]) to draw, or (None, why it was dropped)."""
    if retained:
        return None, "retained"
    try:
        msg = json.loads(payload)
        if not isinstance(msg, dict) or set(msg) != KEYS:
            return None, "invalid"
        ts = query.ts_of(msg["ts"])
    except (ValueError, TypeError, RecursionError):
        return None, "invalid"
    oid, raw = order_id(payload), msg["shapes"]
    if type(msg["v"]) is not int or msg["v"] != 1 or oid is None or not isinstance(raw, list) or not 1 <= len(raw) <= 5:
        return None, "invalid"
    out = []
    for s in raw:
        if not isinstance(s, dict) or not {"kind", "b"} <= set(s) <= {"kind", "b", "label"} or s["kind"] not in SHAPES:
            return None, "invalid"
        b, label = s["b"], s.get("label")
        if not isinstance(b, list) or len(b) != 4 or any(type(x) is not int or not 0 <= x <= 1000 for x in b):
            return None, "invalid"
        if label is not None and (not isinstance(label, str) or not 1 <= len(label) <= 40):
            return None, "invalid"
        out.append({"kind": s["kind"], "b": b, "label": query.clean(label or "", 40)})
    if ts.tzinfo is None or abs(((now or datetime.now(timezone.utc)) - ts).total_seconds()) > MAX_AGE_S:
        return None, "stale"
    return oid, out


def handle(payload, retained, log, platform=None, show=None):
    """Draws a valid order over the window its `look` read. Returns how many shapes, or None."""
    if (platform or sys.platform) != "win32":
        return None
    oid, shapes = shapes_of(payload, retained)
    if oid is None:
        log(f"[draw] ignored a drawing: {shapes}")
        return None
    if game.ON.is_set():
        log("[draw] ignored a drawing: a game runs")
        return None
    seen = query.SEEN.get(oid)
    if not seen or not seen[0] or time.monotonic() - seen[2] > query.SEEN_S:
        log("[draw] ignored a drawing: no window was read for it")
        return None
    (show or Overlay.show)(seen[0], seen[1], shapes)
    log(f"[draw] {len(shapes)} shapes on screen")  # never the labels
    return len(shapes)


def mark(asked, oid, look, show=None):
    """The owner asked here about "cái này": the thing under the mouse, as the `look` read it, gets a frame while VEGAS thinks;
    a drawing of the answer takes its place. Not what fills half the window: that says nothing."""
    if not POINTS.search(asked):
        return
    b = (look.get("under") or {}).get("b")
    seen = query.SEEN.get(oid)
    if b and seen and seen[0] and b[2] * b[3] < 500_000 and not game.ON.is_set():
        (show or Overlay.show)(seen[0], seen[1], [{"kind": "box", "b": b, "label": ""}])


# ---- drawing (Pillow, no Windows needed: tested everywhere)


def font(px):
    from PIL import ImageFont

    for name in ("segoeuib.ttf", "C:/Windows/Fonts/segoeuib.ttf", "DejaVuSans-Bold.ttf"):
        try:
            return ImageFont.truetype(name, px)
        except OSError:
            continue
    return ImageFont.load_default(px)


def render(size, shapes, scale=1.0):
    """An RGBA picture of `size` (the window, in pixels) with the shapes; `scale` = the monitor's DPI / 96."""
    from PIL import Image, ImageDraw

    w, h = size
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    k = lambda v: max(1, round(v * scale))  # noqa: E731
    glow, line = CYAN + (70,), CYAN + (255,)
    taken = []  # boxes already drawn: a label goes where it hides none of them
    for s in shapes:
        bx, by, bw, bh = s["b"]
        x0, y0 = bx * w / 1000, by * h / 1000
        x1, y1 = x0 + max(bw * w / 1000, 2), y0 + max(bh * h / 1000, 2)
        if s["kind"] == "circle":
            mx, my = min((x1 - x0) * 0.18, k(40)) + k(8), (y1 - y0) * 0.3 + k(6)  # a long line gets a flat ellipse, not a balloon
            x0, y0, x1, y1 = x0 - mx, y0 - my, x1 + mx, y1 + my
            d.ellipse((x0, y0, x1, y1), outline=glow, width=k(10))
            d.ellipse((x0, y0, x1, y1), outline=line, width=k(4))
        elif s["kind"] == "box":
            d.rounded_rectangle((x0, y0, x1, y1), radius=k(8), outline=glow, width=k(10))
            d.rounded_rectangle((x0, y0, x1, y1), radius=k(8), outline=line, width=k(3))
        elif s["kind"] == "highlight":
            d.rectangle((x0, y0, x1, y1), fill=CYAN + (60,))
            d.line((x0, y1, x1, y1), fill=line, width=k(3))
        else:  # arrow: from the upper left (or right, near the left edge) to the middle of the box's side
            cy = (y0 + y1) / 2
            left = x0 > k(110)
            tx = x0 - k(4) if left else x1 + k(4)
            sx, sy = tx - k(90) if left else tx + k(90), max(k(8), cy - k(60))
            d.line((sx, sy, tx, cy), fill=glow, width=k(14))
            d.line((sx, sy, tx, cy), fill=line, width=k(5))
            ux, uy = tx - sx, cy - sy
            n = max((ux * ux + uy * uy) ** 0.5, 1)
            ux, uy = ux / n, uy / n
            a, b2 = k(22), k(11)
            d.polygon([(tx, cy), (tx - ux * a - uy * b2, cy - uy * a + ux * b2), (tx - ux * a + uy * b2, cy - uy * a - ux * b2)], fill=line)
            x0, y0, x1, y1 = min(sx, tx), min(sy, cy), max(sx, tx), max(sy, cy)
        taken.append((x0, y0, x1, y1))
    for s, (x0, y0, x1, y1) in zip(shapes, taken):
        if s["label"]:
            f = font(k(15))
            tl, tt, tr, tb = d.textbbox((0, 0), s["label"], font=f)
            pw, ph = tr - tl + k(20), tb - tt + k(12)
            px = min(max(0, x0), max(0, w - pw))
            above, below = y0 - ph - k(6), min(y1 + k(6), max(0, h - ph))
            hides = lambda py: any(px < b[2] and b[0] < px + pw and py < b[3] and b[1] < py + ph for b in taken if b != (x0, y0, x1, y1))  # noqa: E731
            py = above if above >= 0 and not (hides(above) and not hides(below)) else below
            taken.append((px, py, px + pw, py + ph))
            d.rounded_rectangle((px, py, px + pw, py + ph), radius=ph // 2, fill=INK + (235,), outline=line, width=k(1.5))
            d.text((px + k(10) - tl, py + k(6) - tt), s["label"], font=f, fill=(255, 255, 255, 255))
    return img


def bgra(img):
    """Premultiplied BGRA bytes, as UpdateLayeredWindow wants them."""
    import numpy as np

    a = np.asarray(img, dtype=np.uint16)
    rgb = a[..., :3] * a[..., 3:4] // 255
    return np.dstack([rgb[..., 2], rgb[..., 1], rgb[..., 0], a[..., 3]]).astype(np.uint8).tobytes()


# ---- Windows, through private ctypes objects (opener.py's and query.py's prototypes stay untouched)

_API = {}


def api():
    if _API:
        return _API
    import ctypes
    from ctypes import POINTER, c_int, c_void_p
    from ctypes import wintypes as W

    u, g, k32 = ctypes.WinDLL("user32", use_last_error=True), ctypes.WinDLL("gdi32"), ctypes.WinDLL("kernel32")
    LRESULT = ctypes.c_ssize_t
    WNDPROC = ctypes.WINFUNCTYPE(LRESULT, W.HWND, W.UINT, W.WPARAM, W.LPARAM)

    class WNDCLASSEXW(ctypes.Structure):
        _fields_ = [("cbSize", W.UINT), ("style", W.UINT), ("lpfnWndProc", WNDPROC), ("cbClsExtra", c_int), ("cbWndExtra", c_int),
                    ("hInstance", W.HINSTANCE), ("hIcon", W.HICON), ("hCursor", W.HANDLE), ("hbrBackground", W.HBRUSH),
                    ("lpszMenuName", W.LPCWSTR), ("lpszClassName", W.LPCWSTR), ("hIconSm", W.HICON)]

    class BLEND(ctypes.Structure):
        _fields_ = [("op", ctypes.c_ubyte), ("flags", ctypes.c_ubyte), ("alpha", ctypes.c_ubyte), ("format", ctypes.c_ubyte)]

    def fn(dll, name, res, *args):
        f = getattr(dll, name)
        f.restype, f.argtypes = res, args
        return f

    fn(u, "DefWindowProcW", LRESULT, W.HWND, W.UINT, W.WPARAM, W.LPARAM)
    proc = WNDPROC(lambda h, m, wp, lp: u.DefWindowProcW(h, m, wp, lp))  # kept alive here: Windows calls it
    _API.update(
        ctypes=ctypes, W=W, BLEND=BLEND, WNDCLASSEXW=WNDCLASSEXW, proc=proc,
        GetModuleHandleW=fn(k32, "GetModuleHandleW", W.HMODULE, W.LPCWSTR),
        RegisterClassExW=fn(u, "RegisterClassExW", W.ATOM, POINTER(WNDCLASSEXW)),
        CreateWindowExW=fn(u, "CreateWindowExW", W.HWND, W.DWORD, W.LPCWSTR, W.LPCWSTR, W.DWORD, c_int, c_int, c_int, c_int, W.HWND, W.HMENU, W.HINSTANCE, c_void_p),
        DestroyWindow=fn(u, "DestroyWindow", W.BOOL, W.HWND),
        ShowWindow=fn(u, "ShowWindow", W.BOOL, W.HWND, c_int),
        UpdateLayeredWindow=fn(u, "UpdateLayeredWindow", W.BOOL, W.HWND, W.HDC, POINTER(W.POINT), POINTER(W.SIZE), W.HDC, POINTER(W.POINT), W.COLORREF, POINTER(BLEND), W.DWORD),
        PeekMessageW=fn(u, "PeekMessageW", W.BOOL, POINTER(W.MSG), W.HWND, W.UINT, W.UINT, W.UINT),
        TranslateMessage=fn(u, "TranslateMessage", W.BOOL, POINTER(W.MSG)),
        DispatchMessageW=fn(u, "DispatchMessageW", LRESULT, POINTER(W.MSG)),
        GetDC=fn(u, "GetDC", W.HDC, W.HWND),
        ReleaseDC=fn(u, "ReleaseDC", c_int, W.HWND, W.HDC),
        IsWindow=fn(u, "IsWindow", W.BOOL, W.HWND),
        IsWindowVisible=fn(u, "IsWindowVisible", W.BOOL, W.HWND),
        IsIconic=fn(u, "IsIconic", W.BOOL, W.HWND),
        GetWindowRect=fn(u, "GetWindowRect", W.BOOL, W.HWND, POINTER(W.RECT)),
        GetDpiForWindow=fn(u, "GetDpiForWindow", W.UINT, W.HWND),
        SetThreadDpiAwarenessContext=fn(u, "SetThreadDpiAwarenessContext", c_void_p, c_void_p),
        CreateCompatibleDC=fn(g, "CreateCompatibleDC", W.HDC, W.HDC),
        CreateDIBSection=fn(g, "CreateDIBSection", W.HBITMAP, W.HDC, c_void_p, W.UINT, POINTER(c_void_p), W.HANDLE, W.DWORD),
        SelectObject=fn(g, "SelectObject", W.HGDIOBJ, W.HDC, W.HGDIOBJ),
        DeleteObject=fn(g, "DeleteObject", W.BOOL, W.HGDIOBJ),
        DeleteDC=fn(g, "DeleteDC", W.BOOL, W.HDC),
    )
    wc = WNDCLASSEXW(ctypes.sizeof(WNDCLASSEXW), 0, proc, 0, 0, _API["GetModuleHandleW"](None), None, None, None, None, "VegaOverlay", None)
    _API["RegisterClassExW"](ctypes.byref(wc))
    return _API


# WS_EX_LAYERED | WS_EX_TRANSPARENT (clicks go through) | WS_EX_TOPMOST | WS_EX_TOOLWINDOW (no taskbar button) | WS_EX_NOACTIVATE
EX_STYLE = 0x80000 | 0x20 | 0x8 | 0x80 | 0x8000000
WS_POPUP = 0x80000000


class Overlay:
    _lock = threading.Lock()
    _stop = None

    @classmethod
    def show(cls, hwnd, rect, shapes):
        """Replaces what is drawn now with `shapes` over `hwnd` (at `rect` if it is gone), in a thread of its own."""
        with cls._lock:
            if cls._stop:
                cls._stop.set()
            stop = cls._stop = threading.Event()
        threading.Thread(target=run, args=(hwnd, rect, shapes, stop), daemon=True, name="vega-overlay").start()


def run(target, rect, shapes, stop):
    a = api()
    ct, W = a["ctypes"], a["W"]
    old = a["SetThreadDpiAwarenessContext"](-4)  # per-monitor v2: the window and its rectangle in real pixels
    win = dc = mem = bmp = prev = None
    try:
        if a["IsWindow"](target) and a["IsWindowVisible"](target) and not a["IsIconic"](target):
            r = W.RECT()
            a["GetWindowRect"](target, ct.byref(r))
            rect = (r.left, r.top, r.right - r.left, r.bottom - r.top)  # it may have moved since it was read
        x, y, w, h = rect
        if w < 16 or h < 16:
            return
        data = bgra(render((w, h), shapes, (a["GetDpiForWindow"](target) or 96) / 96))
        win = a["CreateWindowExW"](EX_STYLE, "VegaOverlay", "VEGAS", WS_POPUP, x, y, w, h, None, None, a["GetModuleHandleW"](None), None)
        if not win:
            raise OSError(f"CreateWindowExW failed ({ct.get_last_error()})")
        dc = a["GetDC"](None)
        mem = a["CreateCompatibleDC"](dc)
        bmi = (ct.c_uint32 * 11)(40, w, ct.c_uint32(-h).value, 1 | (32 << 16))  # BITMAPINFO: top-down, 32 bpp, BI_RGB
        bits = ct.c_void_p()
        bmp = a["CreateDIBSection"](mem, ct.byref(bmi), 0, ct.byref(bits), None, 0)
        if not bmp:
            raise OSError("no memory for the drawing")
        ct.memmove(bits, data, len(data))
        prev = a["SelectObject"](mem, bmp)
        pos, size, src = W.POINT(x, y), W.SIZE(w, h), W.POINT(0, 0)

        def paint(alpha):
            a["UpdateLayeredWindow"](win, dc, ct.byref(pos), ct.byref(size), mem, ct.byref(src), 0, ct.byref(a["BLEND"](0, 0, alpha, 1)), 2)  # ULW_ALPHA

        paint(255)
        a["ShowWindow"](win, 4)  # SW_SHOWNOACTIVATE
        msg, start = W.MSG(), time.monotonic()
        while not stop.is_set():
            while a["PeekMessageW"](ct.byref(msg), None, 0, 0, 1):  # PM_REMOVE
                a["TranslateMessage"](ct.byref(msg))
                a["DispatchMessageW"](ct.byref(msg))
            t = time.monotonic() - start - SHOW_S
            if t >= FADE_S:
                break
            if t > 0:
                paint(round(255 * (1 - t / FADE_S)))
            stop.wait(0.03)
    finally:
        if win:
            a["DestroyWindow"](win)
        if prev:
            a["SelectObject"](mem, prev)
        if bmp:
            a["DeleteObject"](bmp)
        if mem:
            a["DeleteDC"](mem)
        if dc:
            a["ReleaseDC"](None, dc)
        a["SetThreadDpiAwarenessContext"](old)
