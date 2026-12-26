"""Draw on the screen (contract v26, brief 0046): `vega/system/pc_draw` -> shapes over the window a `look` read.

One layered window over that window, where it is now: transparent, click-through, topmost, never focused, per-monitor DPI
aware (real pixels on every monitor). Shown SHOW_S, then faded out; a new drawing replaces the one on screen. Labels are
text drawn by Pillow, never markup.

v34 (brief 0053) has two that stay: `spot`, all dark but one place, until the answer is read (read_out); `text`, a translation
over the words it translates, a paragraph at a time. Both follow the window when it moves, and go at once at Esc, or when the
window is resized, closed, left for another one, or shows something else there (a scroll). Same checks as the other orders: never retained or stale, only on Windows, and only
for an `id` query.py read a window for in the last 2 minutes.
"""

import collections
import json
import os
import re
import sys
import threading
import time
import unicodedata
from datetime import datetime, timezone

import game
import query
from opener import MAX_AGE_S, order_id

TOPIC = "vega/system/pc_draw"
KEYS = {"v", "ts", "id", "shapes"}
SHAPES = ("box", "circle", "arrow", "highlight", "spot")
SHOW_S, FADE_S = 6.0, 0.8
SPOT_S, TEXT_S = 60.0, 600.0  # at most: the voice may never say it is done, the owner may forget it
COME_S, GO_S, LOOK_S = 0.25, 0.2, 0.4  # the light comes and goes softly; how often the window under it is looked at
LABEL_MAX, TEXTS_MAX = 900, 40  # contract v34
CYAN = (40, 200, 255)  # the orb's light
INK = (14, 18, 26)
POINTS = re.compile(r"\b(?:(?:cái|nút|đoạn|chỗ|dòng|hình|ảnh|chữ|từ|câu|biểu tượng) (?:này|kia|đó)|đây là|con chuột|đang chỉ|this|that)\b", re.I)  # a question about what the mouse is on


SPOTS = re.compile(r"\b(?:soi\b|giải thích (?:\w+ ){0,2}chỗ này|spotlight)", re.I)  # the light comes in a moment: no frame first
TRANSLATE = re.compile(r"\b(?:dịch|translate)\b", re.I)
on_esc = None  # main.py: what Esc also does while the light is on (the voice stops)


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
    if type(msg["v"]) is not int or msg["v"] != 1 or oid is None or not isinstance(raw, list) or not raw:
        return None, "invalid"
    texts = isinstance(raw[0], dict) and raw[0].get("kind") == "text"  # words over words come alone
    kinds, many, long = (("text",), TEXTS_MAX, LABEL_MAX) if texts else (SHAPES, 5, 40)
    if len(raw) > many:
        return None, "invalid"
    out = []
    for s in raw:
        if not isinstance(s, dict) or not {"kind", "b"} <= set(s) <= {"kind", "b", "label"} or s["kind"] not in kinds:
            return None, "invalid"
        b, label = s["b"], s.get("label")
        if not isinstance(b, list) or len(b) != 4 or any(type(x) is not int or not 0 <= x <= 1000 for x in b):
            return None, "invalid"
        if label is None and texts or label is not None and (not isinstance(label, str) or not 1 <= len(label) <= long):
            return None, "invalid"
        out.append({"kind": s["kind"], "b": b, "label": query.clean(label or "", long)})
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
    (show or Overlay.show)(seen[0], seen[1], shapes, oid)
    log(f"[draw] {len(shapes)} shapes on screen")  # never the labels
    return len(shapes)


def mark(asked, oid, look, show=None, keep=None):
    """The owner asked here about "cái này": the thing under the mouse, as the `look` read it, gets a frame while VEGAS thinks;
    a drawing of the answer takes its place. Not what fills half the window: that says nothing."""
    if TRANSLATE.search(asked):
        (keep or remember)(oid)
    if not POINTS.search(asked) or SPOTS.search(asked):
        return
    b = (look.get("under") or {}).get("b")
    seen = query.SEEN.get(oid)
    if b and seen and seen[0] and b[2] * b[3] < 500_000 and not game.ON.is_set():
        (show or Overlay.show)(seen[0], seen[1], [{"kind": "box", "b": b, "label": ""}], oid)


def read_out(cid):
    """The answer to the command `cid` is read, or the owner stopped it (main.py): its light goes out."""
    now = Overlay.now
    if now and now.kind == "spot" and now.oid.rpartition(".")[0] == cid:
        now.stop.set()


SHOTS = {}  # the last window asked to be translated, as it was when it was read: {its look's id: its picture}. Memory only


def remember(oid):
    seen = query.SEEN.get(oid)
    SHOTS.clear()
    try:
        if seen and seen[0]:
            SHOTS[oid] = photo(seen[0])
    except OSError:
        pass  # the drawing takes its own


def photo(hwnd):
    """The window alone as an (h, w, 3) array of RGB, without what is drawn over it; None when it cannot be had."""
    import numpy as np

    if query.hung(hwnd):
        return None
    shot = query.grab(hwnd)
    return shot and np.frombuffer(shot[2], np.uint8).reshape(shot[1], shot[0], 4)[..., 2::-1].copy()


# ---- drawing (Pillow, no Windows needed: tested everywhere)


def font(px, bold=True):
    from PIL import ImageFont

    for name in ("segoeuib.ttf", "C:/Windows/Fonts/segoeuib.ttf", "DejaVuSans-Bold.ttf") if bold else ("segoeui.ttf", "C:/Windows/Fonts/segoeui.ttf", "DejaVuSans.ttf"):
        try:
            return ImageFont.truetype(name, px)
        except OSError:
            continue
    return ImageFont.load_default(px)


def pixels(b, w, h):
    """A box in 0-1000 as (x0, y0, x1, y1) in pixels of a w x h window."""
    x0, y0 = b[0] * w / 1000, b[1] * h / 1000
    return x0, y0, x0 + max(b[2] * w / 1000, 2), y0 + max(b[3] * h / 1000, 2)


def spots(size, boxes, scale):
    """All dark but these places, a ring of light round each."""
    from PIL import Image, ImageChops, ImageDraw, ImageFilter

    k = lambda v: max(1, round(v * scale))  # noqa: E731
    around = [(x0 - k(10), y0 - k(8), x1 + k(10), y1 + k(8)) for x0, y0, x1, y1 in (pixels(b, *size) for b in boxes)]

    def drawn(width):  # width None: the places themselves
        m = Image.new("L", size, 0)
        for r in around:
            ImageDraw.Draw(m).rounded_rectangle(r, radius=k(12), fill=255 if width is None else None, outline=255, width=width or 1)
        return m

    hole = drawn(None)
    dark = ImageChops.invert(hole.filter(ImageFilter.GaussianBlur(k(5)))).point(lambda v: v * 175 // 255)
    dark = ImageChops.multiply(dark, ImageChops.invert(hole))  # the thing itself stays as clear as it was
    img = Image.merge("RGBA", (*Image.new("RGB", size, (4, 8, 16)).split(), dark))
    glow = ImageChops.multiply(drawn(k(12)).filter(ImageFilter.GaussianBlur(k(9))), ImageChops.invert(hole))
    for light in (glow, drawn(k(2.5))):
        img.alpha_composite(Image.merge("RGBA", (*Image.new("RGB", size, CYAN).split(), light)))
    return img


def ground(base, box):
    """(the colour behind the words in this part of the window, the words' colour, where they are) as RGB, RGB and a mask."""
    import numpy as np

    x0, y0, x1, y1 = box
    part = base[y0:y1, x0:x1].astype(np.int32)
    flat = part.reshape(-1, 3)
    _, at, n = np.unique((flat >> 3) @ (1024, 32, 1), return_inverse=True, return_counts=True)
    back = np.median(flat[at.ravel() == n.argmax()], axis=0)
    far = np.abs(part - back).sum(axis=2)
    top = far.max()
    if top < 120:  # nothing to read there: any ink that shows
        return tuple(int(v) for v in back), (20, 20, 20) if back.sum() > 380 else (240, 240, 240), far > 60
    ink = np.median(part[far > top * 0.8], axis=0)
    return tuple(int(v) for v in back), tuple(int(v) for v in ink), far > top * 0.35


def runs(flags):
    """[(start, end)] of the runs of True."""
    out, start = [], None
    for i, on in enumerate([*flags, False]):
        if on and start is None:
            start = i
        elif not on and start is not None:
            out.append((start, i))
            start = None
    return out


def wrap(words, f, width):
    lines, line = [], ""
    for word in words:
        if line and f.getlength(f"{line} {word}") > width:
            lines.append(line)
            line = word
        else:
            line = f"{line} {word}".strip()
    return [*lines, line]


def write(img, base, shape, scale):
    """Other words over the words at a place: a solid ground of the window's own colour, letters no larger than those that
    were there and small enough to fit; into the empty room beside and below when the translation is longer."""
    import numpy as np
    from PIL import ImageDraw

    w, h = img.size
    k = lambda v: max(1, round(v * scale))  # noqa: E731
    x0, y0, x1, y1 = (round(v) for v in pixels(shape["b"], w, h))
    x0, y0, x1, y1 = max(0, x0 - k(3)), max(0, y0 - k(3)), min(w, x1 + k(3)), min(h, y1 + k(3))
    back, ink, tall, rows, bold = INK, (255, 255, 255), k(16), 2, False
    if base is not None and base.shape[:2] == (h, w) and x1 > x0 and y1 > y0:
        back, ink, on = ground(base, (x0, y0, x1, y1))
        at = [b - a for a, b in runs(on.any(axis=1)) if b - a >= k(5)]
        tall, rows = float(np.median(at)) if at else (y1 - y0) * 0.8, len(at)
        strokes = [b - a for line in on[::3] for a, b in runs(line)]
        bold = bool(strokes) and float(np.median(strokes)) > tall * 0.165  # 0.08 to 0.13 in ordinary letters, 0.19 and more in bold ones
        empty = lambda part: np.abs(part.astype(np.int16) - np.array(back)).sum(axis=2) < 40  # noqa: E731
        was = x1
        right = min(w - k(8), x0 + round((x1 - x0) * (2.5 if rows <= 1 else 1.03)))
        free = empty(base[y0:y1, x1:right]).all(axis=0)
        x1 += int(len(free) if free.all() else max(0, free.argmin() - k(8)))
        below = empty(base[y1:y1 + round(tall), x0:x1]).all(axis=1)
        room = int(len(below) if below.all() else below.argmin())
    else:
        room, was = 0, x1
    words, width = unicodedata.normalize("NFC", shape["label"]).split(), x1 - x0 - k(6)
    px = max(k(9), round(tall * 1.08))
    while True:
        f = font(px, bold)
        lines = wrap(words, f, width)
        need = len(lines) * px * 1.25
        if need <= y1 - y0 + room or px <= k(9):
            break
        px -= 1
    y1 = min(h, max(y1, round(y0 + need)))
    x1 = max(was, min(x1, round(x0 + max(f.getlength(line) for line in lines) + k(6))))  # no wider than the words need
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((x0, y0, x1, y1), radius=k(3), fill=back + (255,))
    d.rectangle((x0 - k(4), y0, x0 - k(2), y1), fill=CYAN + (255,))  # whose words these are
    step = min((y1 - y0) / len(lines), px * 1.6)
    for i, line in enumerate(lines):
        d.text((x0 + k(3), y0 + (i + 0.5) * step), line, font=f, fill=ink + (255,), anchor="lm")


def render(size, shapes, scale=1.0, base=None, img=None):
    """An RGBA picture of `size` (the window, in pixels) with the shapes; `scale` = the monitor's DPI / 96. `base`: the window's
    own picture, for the colours under a translation. `img`: draw on this one, what is there stays."""
    from PIL import Image, ImageDraw

    w, h = size
    lit = [s["b"] for s in shapes if s["kind"] == "spot"]
    img = spots(size, lit, scale) if lit else img or Image.new("RGBA", (w, h), (0, 0, 0, 0))
    if shapes[0]["kind"] == "text":
        for s in shapes:
            write(img, base, s, scale)
        return img
    d = ImageDraw.Draw(img)
    k = lambda v: max(1, round(v * scale))  # noqa: E731
    glow, line = CYAN + (70,), CYAN + (255,)
    taken = []  # boxes already drawn: a label goes where it hides none of them
    for s in shapes:
        x0, y0, x1, y1 = pixels(s["b"], w, h)
        if s["kind"] == "spot":
            x0, y0, x1, y1 = x0 - k(10), y0 - k(8), x1 + k(10), y1 + k(8)
        elif s["kind"] == "circle":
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

    class LASTINPUT(ctypes.Structure):
        _fields_ = [("cbSize", W.UINT), ("dwTime", W.DWORD)]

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
        GetForegroundWindow=fn(u, "GetForegroundWindow", W.HWND),
        GetLastInputInfo=fn(u, "GetLastInputInfo", W.BOOL, POINTER(LASTINPUT)),
        LASTINPUT=LASTINPUT,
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


class Layer:
    """One drawing over a window: its shapes, and whether it stays ("spot", "text") or goes by itself ("mark")."""

    def __init__(self, oid, shapes):
        kinds = {s["kind"] for s in shapes}
        self.oid, self.shapes, self.kind = oid, shapes, "text" if "text" in kinds else "spot" if "spot" in kinds else "mark"
        self.stop, self.more = threading.Event(), []


class Overlay:
    lock = threading.Lock()
    now = None  # the Layer on screen, or the last one
    gone = collections.deque(maxlen=20)  # the translations that were closed: the rest of their page is not drawn any more

    @classmethod
    def show(cls, hwnd, rect, shapes, oid=""):
        """Replaces what is drawn now with `shapes` over `hwnd` (at `rect` if it is gone), in a thread of its own. More of the
        translation that is there joins it."""
        new = Layer(oid, shapes)
        with cls.lock:
            now = cls.now
            if new.kind == "text":
                if oid in cls.gone:
                    return
                if now and now.oid == oid and now.kind == "text":
                    now.more.append(shapes)
                    return
            if now:
                now.stop.set()
            cls.now = new
        threading.Thread(target=run, args=(hwnd, rect, new), daemon=True, name="vega-overlay").start()

    @classmethod
    def over(cls, layer):
        with cls.lock:
            if layer.kind == "text":
                cls.gone.append(layer.oid)


def changed(was, now, boxes):
    """Whether most of these places (0-1000) with something in them look different now: the page scrolled, or is another one."""
    import numpy as np

    if was is None or now is None:
        return False  # not known
    if was.shape != now.shape:
        return True
    h, w = was.shape[:2]
    seen = moved = 0
    for b in boxes:
        x0, y0, x1, y1 = (round(v) for v in pixels(b, w, h))
        a, c = (p[y0:y1:2, x0:x1:2].astype(np.int16) for p in (was, now))
        if a.size and a.std() > 5:
            seen += 1
            moved += (np.abs(a - c).max(axis=2) > 40).mean() > 0.04
    return moved * 2 > seen


GRID = [(x, y, 100, 100) for x in range(0, 1000, 100) for y in range(100, 1000, 100)]  # below the tabs, which may move by themselves


class Watch:
    """What a drawing that stays is over: gone() once it no longer belongs there."""

    def __init__(self, a, target, layer, base):
        self.a, self.target, self.layer, self.base, self.typed, self.next, self.until = a, target, layer, base, None, 0.0, 0.0
        self.home = {os.getpid(), query.pid_of(target), query.pid_of(a["GetForegroundWindow"]() or target)}

    def gone(self):
        a = self.a
        if game.ON.is_set() or not a["IsWindow"](self.target) or not a["IsWindowVisible"](self.target) or a["IsIconic"](self.target):
            return True
        now = time.monotonic()
        if now < self.next:
            return False
        self.next = now + LOOK_S
        front = a["GetForegroundWindow"]()
        if front and query.pid_of(front) not in self.home:
            return True  # the owner went to another program: these words are not about it
        info = a["LASTINPUT"](8, 0)
        if a["GetLastInputInfo"](a["ctypes"].byref(info)) and info.dwTime != self.typed:
            self.typed, self.until = info.dwTime, now + 1.5  # a page glides on a moment after the wheel stops
        # looked at only after the owner did something: nothing scrolls by itself, and a look costs tens of ms
        return now < self.until and changed(self.base, photo(self.target), GRID if self.layer.kind == "spot" else [s["b"] for s in self.layer.shapes])


def run(target, rect, layer):
    try:
        draw(target, rect, layer)
    finally:
        Overlay.over(layer)


def draw(target, rect, layer):
    a = api()
    ct, W = a["ctypes"], a["W"]
    old = a["SetThreadDpiAwarenessContext"](-4)  # per-monitor v2: the window and its rectangle in real pixels
    win = dc = mem = bmp = prev = None
    free_esc = lambda: None  # noqa: E731
    stays = layer.kind != "mark"

    def where():
        r = W.RECT()
        a["GetWindowRect"](target, ct.byref(r))
        return r.left, r.top, r.right - r.left, r.bottom - r.top

    try:
        there = a["IsWindow"](target) and a["IsWindowVisible"](target) and not a["IsIconic"](target)
        if there:
            rect = where()  # it may have moved since it was read
        elif stays:
            return
        x, y, w, h = rect
        if w < 16 or h < 16:
            return
        base = None
        if stays:
            base, now = SHOTS.pop(layer.oid, None), photo(target)
            if changed(base, now, [s["b"] for s in layer.shapes]):
                return  # the page moved while the AI read it
            base = now if base is None else base
        scale = (a["GetDpiForWindow"](target) or 96) / 96
        img = render((w, h), layer.shapes, scale, base)
        data = bgra(img)
        watch = Watch(a, target, layer, base) if stays else None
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

        if stays:
            import desktop

            def esc():
                layer.stop.set()
                if layer.kind == "spot" and on_esc:
                    on_esc()

            taken, again = threading.Event(), 0.0  # Esc is with an answer's cards or a panel: asked for again until they let go
            free_esc = desktop.esc_once(esc, lambda _: taken.set())
        paint(0 if stays else 255)
        a["ShowWindow"](win, 4)  # SW_SHOWNOACTIVATE
        msg, start = W.MSG(), time.monotonic()
        shown = 0 if stays else 255
        end, fade = (start + (SPOT_S if layer.kind == "spot" else TEXT_S), GO_S) if stays else (start + SHOW_S, FADE_S)
        while stays or not layer.stop.is_set():
            while a["PeekMessageW"](ct.byref(msg), None, 0, 0, 1):  # PM_REMOVE
                a["TranslateMessage"](ct.byref(msg))
                a["DispatchMessageW"](ct.byref(msg))
            now = time.monotonic()
            if stays and now < end:
                if layer.stop.is_set() or watch.gone():
                    end = now
                    layer.stop.set()
                else:
                    if taken.is_set() and now >= again:
                        taken.clear()
                        again = now + 1
                        free_esc = desktop.esc_once(esc, lambda _: taken.set())
                    x, y, nw, nh = where()
                    if (nw, nh) != (w, h):
                        break  # resized: every line is elsewhere now
                    moved = (x, y) != (pos.x, pos.y)
                    pos.x, pos.y = x, y
                    if layer.more:
                        new = layer.more.pop(0)
                        layer.shapes = [*layer.shapes, *new]
                        data = bgra(render((w, h), new, scale, base, img))
                        ct.memmove(bits, data, len(data))
                        moved = True
                    if moved:
                        paint(shown)
            t = now - end
            if t >= fade:
                break
            alpha = round(255 * min(1 if not stays else min(1, (now - start) / COME_S), 1 - max(0, t) / fade))
            if alpha != shown:
                shown = alpha
                paint(alpha)
            layer.stop.wait(0.03) if not layer.stop.is_set() else time.sleep(0.03)
    finally:
        free_esc()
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
