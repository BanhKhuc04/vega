"""Draw on the screen (contract v26, brief 0046): `vega/system/pc_draw` -> shapes over the window a `look` read.

One layered window over that window, where it is now: transparent, click-through, topmost, never focused, per-monitor DPI
aware (real pixels on every monitor). Shown SHOW_S, then faded out; a new drawing replaces the one on screen. Labels are
text drawn by Pillow, never markup.

v34 (brief 0053) has two that stay and move (scenes.py): `spot`, all dark but one place, until the answer is read (read_out);
`text`, a translation written over the words it translates (typeset.py), a paragraph at a time. begin() shows their first light
as soon as the sentence is known, before the window is read. Both follow the window when it moves, and go at once at Esc, or
when the window is resized, closed, left for another one, or scrolled. Same checks as the other orders: never retained or
stale, only on Windows, and only for an `id` query.py read a window for in the last 2 minutes.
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
import scenes
import typeset
from opener import MAX_AGE_S, order_id

TOPIC = "vega/system/pc_draw"
KEYS = {"v", "ts", "id", "shapes"}
SHAPES = ("box", "circle", "arrow", "highlight", "spot")
SHOW_S, FADE_S = 6.0, 0.8
SPOT_S, TEXT_S = 60.0, 600.0  # at most: the voice may never say it is done, the owner may forget it
COME_S, LOOK_S, STILL_S = 0.12, 0.4, 0.3  # a mark comes softly; how often the window under a layer is looked at, and how long after the wheel
WAIT_S = 7.0  # the first light, for the look to answer (query.LIMIT_S)
LABEL_MAX, TEXTS_MAX = 900, 40  # contract v34
CYAN = (40, 200, 255)  # the orb's light
INK = (14, 18, 26)
POINTS = re.compile(r"\b(?:(?:cái|nút|đoạn|chỗ|dòng|hình|ảnh|chữ|từ|câu|biểu tượng) (?:này|kia|đó)|đây là|con chuột|đang chỉ|this|that)\b", re.I)  # a question about what the mouse is on


# As brain/src/onscreen.ts, without accents: what the brain will translate in place or put a light on
WHO = r"(?:giup |ho |cho )?(?:(?:toi|minh|em|anh|sep) )?"
MOVED = re.compile(r"\bdich (?:ca |toan bo )?(?:man hinh|trang)(?: nay)? (?:sang (?:trai|phai|ben|man)|len|xuong|qua)\b")
PAGE = re.compile(rf"\bdich {WHO}(?:ca |het |toan bo |nguyen )?(?:cai )?(?:man hinh|trang)\b|\btranslate (?:the |my |this )?(?:whole )?(?:screen|page|window)\b")
HERE = re.compile(rf"\bdich {WHO}(?:ca )?doan(?: van)? (?:nay|do|kia)\b|\btranslate this paragraph\b")
SPOT = re.compile(rf"\bsoi (?:vao |giup |ho )?(?:cho|doan|cai|dong|hinh|nut|day)\b|\bgiai thich {WHO}cho nay\b|\bspotlight this\b")
on_esc = None  # main.py: what Esc also does while the light is on (the voice stops)
loud = None  # main.py: () -> how loud VEGAS speaks now, 0-1: the light's edge follows it


def wanted(asked):
    """'page', 'here' or 'spot' when the sentence asks for it, else None."""
    f = "".join(c for c in unicodedata.normalize("NFD", asked.lower().replace("đ", "d")) if not unicodedata.combining(c))
    if SPOT.search(f):
        return "spot"
    return None if MOVED.search(f) else "here" if HERE.search(f) else "page" if PAGE.search(f) else None


def begin(asked):
    """The owner just said this (main.py, before the brain has it): the page's first light, in a thread of its own."""
    want = wanted(asked)
    if want and sys.platform == "win32" and not game.ON.is_set():
        threading.Thread(target=first_light, args=(want,), daemon=True, name="vega-first-light").start()


def first_light(want):
    try:
        hwnd = query.pointed()[0]
        seen = []
        check = threading.Thread(target=lambda: seen.append(readable()), daemon=True)
        check.start()
        check.join(0.05)  # a password manager is known at once, a bank's page in a browser a little later
        if not hwnd or seen == [False]:
            return
        layer = Overlay.first(hwnd, want)
        check.join()
        if seen != [True]:
            layer.stop.set()
    except OSError as e:
        print(f"[draw] no first light: {e}")


def readable():
    """Whether the look that comes now will be allowed: no light runs over what VEGAS may not read."""
    try:
        query.allowed(os.environ, query.pointed)
        return True
    except (query.Denied, OSError):
        return False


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
        if not isinstance(s, dict) or not {"kind", "b"} <= set(s) <= {"kind", "b", "label", *(["more"] if texts else [])} or s["kind"] not in kinds or s.get("more", True) is not True:
            return None, "invalid"
        b, label = s["b"], s.get("label")
        if not isinstance(b, list) or len(b) != 4 or any(type(x) is not int or not 0 <= x <= 1000 for x in b):
            return None, "invalid"
        if label is not None and (not isinstance(label, str) or not 1 <= len(label) <= long):
            return None, "invalid"
        out.append({"kind": s["kind"], "b": b, "label": query.clean(label or "", long), **({"more": True} if "more" in s else {})})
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
    """The window is read for the question `asked` here. Asked about "cái này": the thing under the mouse, as the `look` read it,
    gets a frame while VEGAS thinks; a drawing of the answer takes its place. Not what fills half the window: that says
    nothing. A translation in place or a light has its first light already (begin): it is told which look it belongs to."""
    want = wanted(asked)
    if want:
        Overlay.adopt(oid)
        if want != "spot":
            (keep or remember)(oid, look.get("lines") or [])
        return
    if not POINTS.search(asked):
        return
    b = (look.get("under") or {}).get("b")
    seen = query.SEEN.get(oid)
    if b and seen and seen[0] and b[2] * b[3] < 500_000 and not game.ON.is_set():
        (show or Overlay.show)(seen[0], seen[1], [{"kind": "box", "b": b, "label": ""}], oid)


def read_out(cid):
    """The answer to the command `cid` is read, or the owner stopped it (main.py): its light goes out."""
    now = Overlay.now
    if now and now.kind == "spot" and now.oid.rpartition(".")[0] in (cid, ""):
        now.end()


PAGES = {}  # the last window asked to be translated, as it was when it was read: {its look's id: (its picture, its lines)}. Memory only
PAGES_LOCK = threading.Lock()  # held while the picture is taken: the first paragraph waits for it


def remember(oid, lines):
    seen = query.SEEN.get(oid)
    with PAGES_LOCK:
        PAGES.clear()
        try:
            if seen and seen[0]:
                PAGES[oid] = photo(seen[0]), lines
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


def pixels(b, w, h):
    """A box in 0-1000 as (x0, y0, x1, y1) in pixels of a w x h window."""
    x0, y0 = b[0] * w / 1000, b[1] * h / 1000
    return x0, y0, x0 + max(b[2] * w / 1000, 2), y0 + max(b[3] * h / 1000, 2)


def halo(img, box, radius, far):
    """The orb's light round a frame: it fades outwards and leaves what is inside as it is."""
    from PIL import Image, ImageChops, ImageDraw, ImageFilter

    x0, y0, x1, y1 = (round(v) for v in box)
    pad = far * 3
    size = (x1 - x0 + 2 * pad, y1 - y0 + 2 * pad)
    shape = Image.new("L", size, 0)
    ImageDraw.Draw(shape).rounded_rectangle((pad, pad, size[0] - pad, size[1] - pad), radius=radius, fill=255)
    light = ImageChops.subtract(shape.filter(ImageFilter.GaussianBlur(far)), shape).point(lambda v: min(255, int(v * 1.5)))
    layer = Image.new("RGBA", size, CYAN + (0,))
    layer.putalpha(light)
    left, top = max(0, pad - x0), max(0, pad - y0)  # it may reach past the window's edge
    img.alpha_composite(layer.crop((left, top, *size)), (max(0, x0 - pad), max(0, y0 - pad)))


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
        x0, y0, x1, y1 = pixels(s["b"], w, h)
        if s["kind"] == "circle":
            mx, my = min((x1 - x0) * 0.18, k(40)) + k(8), (y1 - y0) * 0.3 + k(6)  # a long line gets a flat ellipse, not a balloon
            x0, y0, x1, y1 = x0 - mx, y0 - my, x1 + mx, y1 + my
            d.ellipse((x0, y0, x1, y1), outline=glow, width=k(10))
            d.ellipse((x0, y0, x1, y1), outline=line, width=k(4))
        elif s["kind"] == "box":
            halo(img, (x0, y0, x1, y1), k(14), k(9))
            d.rounded_rectangle((x0, y0, x1, y1), radius=k(14), outline=line, width=k(2))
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
            f = typeset.face(typeset.PLAIN[1], k(15))
            tl, tt, tr, tb = d.textbbox((0, 0), s["label"], font=f)
            pw, ph = tr - tl + k(28), tb - tt + k(16)
            px = min(max(0, x0), max(0, w - pw))
            above, below = y0 - ph - k(10), min(y1 + k(10), max(0, h - ph))
            hides = lambda py: any(px < b[2] and b[0] < px + pw and py < b[3] and b[1] < py + ph for b in taken if b != (x0, y0, x1, y1))  # noqa: E731
            py = above if above >= 0 and not (hides(above) and not hides(below)) else below
            taken.append((px, py, px + pw, py + ph))
            d.rounded_rectangle((px, py, px + pw, py + ph), radius=ph // 2, fill=INK + (240,), outline=CYAN + (110,), width=k(1))
            d.text((px + k(14) - tl, py + k(8) - tt), s["label"], font=f, fill=(255, 255, 255, 255))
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

    class UPDATE(ctypes.Structure):  # UPDATELAYEREDWINDOWINFO
        _fields_ = [("cbSize", W.DWORD), ("hdcDst", W.HDC), ("pptDst", POINTER(W.POINT)), ("psize", POINTER(W.SIZE)), ("hdcSrc", W.HDC), ("pptSrc", POINTER(W.POINT)),
                    ("crKey", W.COLORREF), ("pblend", POINTER(BLEND)), ("dwFlags", W.DWORD), ("prcDirty", POINTER(W.RECT))]

    class RAWDEVICE(ctypes.Structure):
        _fields_ = [("usUsagePage", W.USHORT), ("usUsage", W.USHORT), ("dwFlags", W.DWORD), ("hwndTarget", W.HWND)]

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
        UpdateLayeredWindowIndirect=fn(u, "UpdateLayeredWindowIndirect", W.BOOL, W.HWND, POINTER(UPDATE)), UPDATE=UPDATE,
        DwmFlush=fn(ctypes.WinDLL("dwmapi"), "DwmFlush", ctypes.c_long),
        RegisterRawInputDevices=fn(u, "RegisterRawInputDevices", W.BOOL, POINTER(RAWDEVICE), W.UINT, W.UINT), RAWDEVICE=RAWDEVICE,
        GetRawInputData=fn(u, "GetRawInputData", W.UINT, c_void_p, W.UINT, c_void_p, POINTER(W.UINT), W.UINT),
        GetCursorPos=fn(u, "GetCursorPos", W.BOOL, POINTER(W.POINT)),
        GetAsyncKeyState=fn(u, "GetAsyncKeyState", ctypes.c_short, c_int),
        SystemParametersInfoW=fn(u, "SystemParametersInfoW", W.BOOL, W.UINT, W.UINT, c_void_p, W.UINT),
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
    """One drawing over a window. `kind`: "spot" and "text" stay and are told more, "mark" goes by itself. `want`: the sentence it
    began with, when it began before the window was read ("" is its `oid` until then)."""

    def __init__(self, hwnd, oid, shapes=(), want=None):
        kinds = {s["kind"] for s in shapes}
        self.kind = want and ("spot" if want == "spot" else "text") or ("text" if "text" in kinds else "spot" if "spot" in kinds else "mark")
        self.hwnd, self.oid, self.want, self.born = hwnd, oid, want, time.monotonic()
        self.inbox = [list(shapes)] if shapes else []
        self.stop, self.news = threading.Event(), threading.Event()
        self.closed = False  # by the owner (Esc, a scroll): what comes for it later is not shown any more

    def tell(self, shapes):
        self.inbox.append(shapes)
        self.news.set()

    def end(self, closed=False):
        self.closed |= closed
        self.stop.set()
        self.news.set()


class Overlay:
    lock = threading.Lock()
    now = None  # the Layer on screen, or the last one
    gone = collections.deque(maxlen=20)  # the looks whose drawing was closed: the rest of their page is not drawn any more

    @classmethod
    def first(cls, hwnd, want):
        """The first light of a translation or a spotlight, before the window is read. A light that is on stays: it will glide."""
        with cls.lock:
            now = cls.now
            if now and want == now.kind == "spot" and now.hwnd == hwnd and not now.stop.is_set():
                return now
            return cls.start(Layer(hwnd, "", want=want), (0, 0, 0, 0))

    @classmethod
    def start(cls, layer, rect):
        if cls.now:
            cls.now.end()
        cls.now = layer
        threading.Thread(target=run, args=(layer.hwnd, rect, layer), daemon=True, name="vega-overlay").start()
        return layer

    @classmethod
    def adopt(cls, oid):
        """The window was read as `oid` for the first light that is on."""
        with cls.lock:
            now = cls.now
            seen = query.SEEN.get(oid)
            if now and not now.oid and seen and now.hwnd == seen[0] and time.monotonic() - now.born < 2 * WAIT_S:
                now.oid = oid
                if now.closed:
                    cls.gone.append(oid)

    @classmethod
    def show(cls, hwnd, rect, shapes, oid=""):
        """Replaces what is drawn now with `shapes` over `hwnd` (at `rect` if it is gone), in a thread of its own. More of the
        translation that is there joins it, and a light that is on glides to its new place."""
        cls.adopt(oid)
        new = Layer(hwnd, oid, shapes)
        with cls.lock:
            now = cls.now
            if new.kind != "mark":
                if oid in cls.gone:
                    return
                if now and now.kind == new.kind and now.hwnd == hwnd and not now.stop.is_set() and (new.kind == "spot" or now.oid == oid):
                    now.oid = oid
                    now.tell(shapes)
                    return
                if new.kind == "text" and not any(s["label"] or s.get("more") for s in shapes):
                    return  # nothing there to take away
            cls.start(new, rect)

    @classmethod
    def over(cls, layer):
        with cls.lock:
            if layer.kind != "mark" and layer.oid:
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


SCROLLS = (0x21, 0x22, 0x23, 0x24, 0x26, 0x28, 0x20)  # Page Up, Page Down, End, Home, Up, Down, Space


class Watch:
    """What a layer that stays is over: gone() once it no longer belongs there, moving() while the owner scrolls."""

    def __init__(self, a, target, win):
        self.a, self.target, self.next = a, target, 0.0
        self.base, self.boxes = None, GRID  # the window as it was read, and where to compare it
        self.rolled = self.until = -1.0  # when the wheel last turned; until when the window is compared after a click or a key
        self.typed, self.checking, self.differs = None, None, False
        self.home = {os.getpid(), query.pid_of(target), query.pid_of(a["GetForegroundWindow"]() or target)}
        # the wheel and the buttons, told to this window whoever has the focus, without a hook: no other program's mouse waits for us
        self.raw = bool(a["RegisterRawInputDevices"](a["ctypes"].byref(a["RAWDEVICE"](1, 2, 0x100, win)), 1, a["ctypes"].sizeof(a["RAWDEVICE"])))  # RIDEV_INPUTSINK

    def close(self):
        if self.raw:
            self.a["RegisterRawInputDevices"](self.a["ctypes"].byref(self.a["RAWDEVICE"](1, 2, 1, None)), 1, self.a["ctypes"].sizeof(self.a["RAWDEVICE"]))  # RIDEV_REMOVE

    def mouse(self, handle, now):
        """One raw input message."""
        ct, n = self.a["ctypes"], self.a["W"].UINT(64)
        buf = (ct.c_ubyte * 64)()
        head = 24 if ct.sizeof(ct.c_void_p) == 8 else 16
        if self.a["GetRawInputData"](handle, 0x10000003, buf, ct.byref(n), head) in (0, 0xFFFFFFFF):
            return
        buttons = int.from_bytes(bytes(buf[head + 4 : head + 6]), "little")
        if buttons & 0x0C00:
            self.wheel(now)
        elif buttons & 0x002A:  # a button let go: a link, a scroll bar
            self.until = now + 1.5

    def wheel(self, now):
        pt = self.a["W"].POINT()
        if self.a["GetCursorPos"](self.a["ctypes"].byref(pt)) and query.over(self.target, pt):
            self.rolled = now

    def moving(self, now):
        return now - self.rolled < STILL_S

    def gone(self, now):
        a = self.a
        if game.ON.is_set() or not a["IsWindow"](self.target) or not a["IsWindowVisible"](self.target) or a["IsIconic"](self.target) or self.differs:
            return True
        front = a["GetForegroundWindow"]()
        if front and query.pid_of(front) not in self.home:
            return True  # the owner went to another program: these words are not about it
        info = a["LASTINPUT"](8, 0)
        if a["GetLastInputInfo"](a["ctypes"].byref(info)) and info.dwTime != self.typed:
            first, self.typed = self.typed is None, info.dwTime
            if front == self.target and any(a["GetAsyncKeyState"](v) & 0x8000 for v in SCROLLS):
                self.rolled = now
            elif not self.raw and not first:
                self.until = now + 1.5
        # compared only after the owner did something: nothing scrolls by itself, and a look costs tens of ms
        if now >= self.next and now < self.until and self.base is not None:
            self.next = now + LOOK_S
            self.compare()
        return False

    def compare(self):
        """Looks at the window in a thread of its own (the picture goes on moving) and tells `differs`."""
        if self.checking is None or not self.checking.is_alive():
            self.checking = threading.Thread(target=self.look, daemon=True, name="vega-look")
            self.checking.start()

    def look(self):
        try:
            self.differs |= changed(self.base, photo(self.target), self.boxes)
        except OSError:
            pass


class Canvas:
    """The layered window and its pixels: `px` is the window's own memory, premultiplied BGRA."""

    def __init__(self, a, x, y, w, h):
        import numpy as np

        ct, W = a["ctypes"], a["W"]
        self.a, self.size, self.pos, self.src = a, W.SIZE(w, h), W.POINT(x, y), W.POINT(0, 0)
        self.dc = self.mem = self.bmp = self.prev = None
        self.win = a["CreateWindowExW"](EX_STYLE, "VegaOverlay", "VEGAS", WS_POPUP, x, y, w, h, None, None, a["GetModuleHandleW"](None), None)
        if not self.win:
            raise OSError(f"CreateWindowExW failed ({ct.get_last_error()})")
        self.dc = a["GetDC"](None)
        self.mem = a["CreateCompatibleDC"](self.dc)
        bmi = (ct.c_uint32 * 11)(40, w, ct.c_uint32(-h).value, 1 | (32 << 16))  # BITMAPINFO: top-down, 32 bpp, BI_RGB
        bits = ct.c_void_p()
        self.bmp = a["CreateDIBSection"](self.mem, ct.byref(bmi), 0, ct.byref(bits), None, 0)
        if not self.bmp:
            self.close()
            raise OSError("no memory for the drawing")
        self.prev = a["SelectObject"](self.mem, self.bmp)
        self.px = np.ctypeslib.as_array(ct.cast(bits, ct.POINTER(ct.c_uint32)), (h, w))
        self.shown = False

    def paint(self, alpha, parts=None):
        """Shows the pixels (only `parts` of them changed) at this strength, where `pos` says."""
        ct, W = self.a["ctypes"], self.a["W"]
        blend = self.a["BLEND"](0, 0, round(255 * alpha), 1)
        dirty = None
        if parts is not None and self.shown:
            dirty = W.RECT(*(f(p[i] for p in parts) for i, f in enumerate((min, min, max, max)))) if parts else W.RECT(0, 0, 1, 1)
        info = self.a["UPDATE"](ct.sizeof(self.a["UPDATE"]), self.dc, ct.pointer(self.pos), ct.pointer(self.size), self.mem, ct.pointer(self.src), 0, ct.pointer(blend), 2, dirty and ct.pointer(dirty))  # ULW_ALPHA
        self.a["UpdateLayeredWindowIndirect"](self.win, ct.byref(info))
        if not self.shown:
            self.shown = True
            self.a["ShowWindow"](self.win, 4)  # SW_SHOWNOACTIVATE

    def close(self):
        a = self.a
        self.px = None
        if self.win:
            a["DestroyWindow"](self.win)
        if self.prev:
            a["SelectObject"](self.mem, self.prev)
        if self.bmp:
            a["DeleteObject"](self.bmp)
        if self.mem:
            a["DeleteDC"](self.mem)
        if self.dc:
            a["ReleaseDC"](None, self.dc)


class Still:
    """Marks: a picture that comes, stands SHOW_S and fades."""

    kind = "mark"

    def __init__(self, img):
        self.img, self.start, self.end = img, None, None

    def leave(self, t):
        self.end = min(self.end, t)

    def over(self, t):
        return self.end is not None and t >= self.end + FADE_S

    def frame(self, t, px):
        parts = []
        if self.start is None:
            import numpy as np

            self.start, self.end = t, t + SHOW_S
            px[:] = np.frombuffer(bgra(self.img), np.uint32).reshape(px.shape)
            self.img, parts = None, [(0, 0, px.shape[1], px.shape[0])]
        alpha = max(0.0, min(1.0, (t - self.start) / COME_S, 1 - (t - self.end) / FADE_S))
        return parts, alpha, 0.1 if self.start + COME_S < t < self.end - 0.1 else 0.0


def run(target, rect, layer):
    try:
        draw(target, rect, layer)
    finally:
        layer.stop.set()
        Overlay.over(layer)


def calm(a):
    """Windows' "Animation effects" are off: things fade in place."""
    on = a["W"].BOOL(1)
    a["SystemParametersInfoW"](0x1042, 0, a["ctypes"].byref(on), 0)  # SPI_GETCLIENTAREAANIMATION
    return not on.value


def draw(target, rect, layer):
    a = api()
    ct, W = a["ctypes"], a["W"]
    old = a["SetThreadDpiAwarenessContext"](-4)  # per-monitor v2: the window and its rectangle in real pixels
    canvas = watch = None
    free_esc = lambda: None  # noqa: E731
    stays = layer.kind != "mark"
    clock = time.perf_counter

    def where():
        r = W.RECT()
        a["GetWindowRect"](target, ct.byref(r))
        return r.left, r.top, r.right - r.left, r.bottom - r.top

    def cursor():
        pt = W.POINT()
        a["GetCursorPos"](ct.byref(pt))
        return pt.x - x, pt.y - y

    try:
        if a["IsWindow"](target) and a["IsWindowVisible"](target) and not a["IsIconic"](target):
            rect = where()  # it may have moved since it was read
        elif stays:
            return
        x, y, w, h = rect
        if w < 16 or h < 16:
            return
        scale = (a["GetDpiForWindow"](target) or 96) / 96
        if layer.kind == "spot":
            mx, my = cursor()
            scene = scenes.Light((w, h), scale, calm(a), (mx, my) if 0 <= mx < w and 0 <= my < h else None, loud)
        elif layer.kind == "text":
            scene = scenes.Words((w, h), scale, calm(a))
            if layer.want:
                mid = cursor()[1]
                scene.read(clock(), *((0.07 * h, h) if layer.want == "page" else (mid - 0.16 * h, mid + 0.16 * h)))
        else:
            scene = Still(render((w, h), layer.inbox.pop(0), scale))
        canvas = Canvas(a, x, y, w, h)
        parts, alpha, rest = scene.frame(clock(), canvas.px)
        canvas.paint(alpha)
        start = seen = time.monotonic()
        if stays:
            import desktop

            watch = Watch(a, target, canvas.win)
            threading.Thread(target=typist if layer.kind == "text" else keeper, args=(layer, scene, watch, (w, h), scale, clock), daemon=True, name="vega-type").start()

            def esc():
                layer.end(closed=True)
                if layer.kind == "spot" and on_esc:
                    on_esc()

            taken, again = threading.Event(), 0.0  # Esc is with an answer's cards or a panel: asked for again until they let go
            free_esc = desktop.esc_once(esc, lambda _: taken.set())
        msg, hidden, last, glide, due = W.MSG(), False, alpha, 0.0, 0.0
        while True:
            while a["PeekMessageW"](ct.byref(msg), None, 0, 0, 1):  # PM_REMOVE
                if msg.message == 0xFF and watch:  # WM_INPUT
                    watch.mouse(msg.lParam, time.monotonic())
                a["TranslateMessage"](ct.byref(msg))
                a["DispatchMessageW"](ct.byref(msg))
            now, moved = time.monotonic(), False
            if stays and not layer.stop.is_set():
                if now >= seen:  # ten times a second, and at every frame while the window is being dragged
                    seen = now + (0.1 if now > glide else 0.0)
                    if watch.gone(now):
                        layer.end(closed=True)
                    if taken.is_set() and now >= again:
                        taken.clear()
                        again = now + 1
                        free_esc = desktop.esc_once(esc, lambda _: taken.set())
                    x, y, nw, nh = where()
                    if (nw, nh) != (w, h):
                        layer.closed = True
                        break  # resized: every line is elsewhere now
                    if (x, y) != (canvas.pos.x, canvas.pos.y):
                        canvas.pos.x, canvas.pos.y = x, y
                        moved, glide = True, now + 0.5
                if watch.moving(now):
                    if not hidden:
                        hidden, due = True, 0.0
                        scene.hide(True)
                elif hidden and (watch.checking is None or not watch.checking.is_alive()):
                    if watch.base is None:
                        layer.end(closed=True)  # it moved before it was known: the marks would stand elsewhere
                    elif hidden is True:
                        hidden = "looked"
                        watch.compare()
                    elif not watch.differs:  # nothing moved after all: the page's end, a list beside it
                        hidden, due = False, 0.0
                        scene.hide(False)
                if layer.kind == "spot":
                    while layer.inbox:
                        scene.show(clock(), pixels(layer.inbox.pop(0)[0]["b"], w, h))
                    if not scene.found:
                        scene.point(*cursor())
                there = scene.found if layer.kind == "spot" else scene.had
                if now - start > (WAIT_S if not there else SPOT_S if layer.kind == "spot" else TEXT_S):
                    layer.end()
            t = clock()
            if t < due and not moved and not layer.stop.is_set():  # nothing to paint yet, but the wheel is heard within 30 ms
                if layer.news.wait(min(due - t, 0.02)):
                    layer.news.clear()
                    due = 0.0
                continue
            if layer.stop.is_set():
                if hidden:
                    break
                scene.leave(t)
            if scene.over(t) and (layer.stop.is_set() or layer.kind != "text" or scene.had):  # a page may have nothing to say yet
                break
            parts, alpha, rest = scene.frame(t, canvas.px)
            if parts or moved or alpha != last:
                canvas.paint(alpha, parts)
                last = alpha
            if hidden or rest > 0.034:
                due = t + (0.05 if hidden else rest)
            else:
                while a["DwmFlush"]() == 0 and clock() - t < max(0.012, rest - 0.004):  # 60 to 75 pictures a second also on a faster monitor
                    pass
                if clock() - t < 0.004:
                    time.sleep(0.012)  # no compositor to wait for
    finally:
        layer.stop.set()
        layer.news.set()
        free_esc()
        if watch:
            watch.close()
        if canvas:
            canvas.close()
        a["SetThreadDpiAwarenessContext"](old)


def keeper(layer, scene, watch, size, scale, clock):
    """A light's window as it was, to see it scroll."""
    try:
        watch.base = photo(layer.hwnd)
    except OSError:
        pass


def typist(layer, scene, watch, size, scale, clock):
    """Sets the translation in the page's own type, off the drawing's thread: finding a paragraph's letters takes a tenth of a second."""
    places, sets, page, w, h = {}, {}, None, *size
    turn = sys.getswitchinterval()
    sys.setswitchinterval(0.0001)  # this thread works hard: the drawing one must not wait 5 ms at each of its steps
    try:
        while not layer.stop.is_set():
            if not layer.inbox:
                key = next((key for key in list(scene.items) if key not in places), None) if page and scene.quiet else None
                if key is None:
                    layer.stop.wait(0.02)
                    continue
                shapes = [{"b": key, "label": "", "more": True}]  # nothing to write yet: the next place's letters meanwhile
            else:
                shapes = layer.inbox.pop(0)
            fresh = [s for s in shapes if s.get("more") and not s["label"] and tuple(s["b"]) not in scene.items]
            for n, s in enumerate(fresh):  # marked one after another, in the order they will be translated
                scene.expect(clock(), tuple(s["b"]), pixels(s["b"], w, h), n * min(0.045, 0.6 / len(fresh)))
            if page is None:
                page = known(layer, watch)
                if page is None:
                    return
                watch.base, watch.boxes = page[0], [s["b"] for s in shapes]
                if page[0].shape[:2] != (h, w):
                    return layer.end()
            for s in shapes:
                key = tuple(s["b"])
                if not s["label"] and not s.get("more"):
                    scene.drop(key)
                    continue
                if any(tuple(o["b"]) == key and o["label"] for later in layer.inbox for o in later):
                    continue  # more of it is there already
                if key not in places and (s["label"] or s not in fresh):
                    places[key] = typeset.Paragraph(page[0], pixels(key, w, h), page[1], scale)
                if s["label"]:
                    new = places[key].set(s["label"], bool(s.get("more")), sets.get(key))
                    if new.whole or not s.get("more"):
                        scene.expect(clock(), key, pixels(key, w, h))
                        scene.write(clock(), key, new, not s.get("more"))
                    sets[key] = new
            layer.news.set()
    except Exception as e:  # noqa: BLE001 - a page that cannot be set must not leave its marks standing
        print(f"[draw] the translation stopped: {type(e).__name__}: {e}")
        layer.end()
    finally:
        sys.setswitchinterval(turn)


def known(layer, watch):
    """(the window's picture, its lines in pixels) for this layer's look; None when it shows something else by now."""
    with PAGES_LOCK:
        base, lines = PAGES.pop(layer.oid, (None, []))
    now = photo(layer.hwnd) if base is None or not layer.want else base  # with a first light, the watch was there all along
    if now is None or base is not None and base is not now and changed(base, now, GRID):
        layer.end(closed=True)
        return None
    base = now if base is None else base
    h, w = base.shape[:2]
    return base, [(q["t"], pixels(q["b"], w, h)) for q in lines]
