"""What the mouse points at (brief 0050): the element under a point of the screen, from Windows UI Automation, the way a
screen reader sees it. Asked once per question of the owner's, never in a loop; nothing is kept, logged or written.

UI Automation is called through ctypes, like the rest of query.py: no new dependency. Order matters: what must stay private
(a password box, a private window, a bank) is looked for first, and only then is any name or text read.
"""

import ctypes
import functools
import re
import time
import unicodedata
from ctypes import wintypes as W

PASSWORD, RECT, KIND, NAME, VALUE = 30019, 30001, 30003, 30005, 30045  # UIA_*PropertyId
TEXT_PATTERN, PARAGRAPH, LINE = 10014, 4, 3
COLD_S, TRIES = 0.12, 2  # a browser finds the part of its page only once asked about that point: the first answer is the bare page
SMALL = 80  # px
UP = 40  # ancestors looked at, at most
TEXT_MAX = 600
KINDS = {50000: "button", 50002: "checkbox", 50003: "choice", 50004: "edit", 50005: "link", 50006: "image", 50007: "item", 50008: "list", 50011: "menu item", 50013: "option",
         50014: "scroll bar", 50019: "tab", 50020: "text", 50024: "item", 50026: "group", 50029: "cell", 50030: "document", 50031: "button", 50032: "window",
         50033: "pane", 50034: "heading", 50035: "heading", 50037: "title bar"}
BOXES = ("group", "pane", "window", "document", "list", "")  # hold other things: their own name is not what the mouse is on
PRIVATE = ("inprivate", "incognito", "ẩn danh", "duyệt web riêng tư", "private browsing")
BANKS = re.compile(r"(?i)\b(?:\w*bank(?:ing)?|bidv|(?:acb|vib|shb|ocb|msb|wise)\.com|(?:tpb|timo|cake|momo)\.vn|zalopay|vnpay|paypal|binance)\b")


class Private(Exception):
    """A password box, a private window or a bank: nothing of it is read."""


def private_window(title, url=""):
    """Whether a window's title or a page's address says private browsing or a bank."""
    return any(w in title.lower() for w in PRIVATE) or bool(BANKS.search(f"{url} {title}"))


class VARIANT(ctypes.Structure):
    _fields_ = [("vt", ctypes.c_ushort), ("r", ctypes.c_ushort * 3), ("p", ctypes.c_void_p), ("q", ctypes.c_void_p)]


class GUID(ctypes.Structure):
    _fields_ = [("b", ctypes.c_ubyte * 16)]


def guid(s):
    import uuid

    return GUID((ctypes.c_ubyte * 16)(*uuid.UUID(s).bytes_le))


@functools.cache
def dlls():
    ole, aut = ctypes.WinDLL("ole32"), ctypes.WinDLL("oleaut32")
    aut.SysStringLen.argtypes = aut.SysFreeString.argtypes = [ctypes.c_void_p]
    aut.VariantClear.argtypes = [ctypes.POINTER(VARIANT)]
    aut.SafeArrayAccessData.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p)]
    aut.SafeArrayUnaccessData.argtypes = aut.SafeArrayDestroy.argtypes = [ctypes.c_void_p]
    aut.SafeArrayGetUBound.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.POINTER(ctypes.c_long)]
    return ole, aut


def call(this, slot, *args):
    """COM method number `slot` of `this`; each argument is a (type, value). True when it succeeded."""
    return ctypes.WINFUNCTYPE(ctypes.c_long, *(t for t, _ in args))(slot, "uia")(this, *(v for _, v in args)) >= 0


class Com:
    """A COM pointer that lets go of itself."""

    def __init__(self):
        self.p = ctypes.c_void_p()

    def __bool__(self):
        return bool(self.p.value)

    def out(self):
        return ctypes.POINTER(ctypes.c_void_p), ctypes.byref(self.p)

    def __del__(self):
        if self.p.value:
            ctypes.WINFUNCTYPE(ctypes.c_ulong)(2, "Release")(self.p)
            self.p.value = None


def doubles(arr):
    """The rounded numbers of a SAFEARRAY of doubles."""
    _, aut = dlls()
    data, top = ctypes.c_void_p(), ctypes.c_long(-1)
    if not arr or aut.SafeArrayGetUBound(arr, 1, ctypes.byref(top)) < 0 or top.value < 0 or aut.SafeArrayAccessData(arr, ctypes.byref(data)) < 0:
        return ()
    try:
        return tuple(round(x) for x in (ctypes.c_double * (top.value + 1)).from_address(data.value))
    finally:
        aut.SafeArrayUnaccessData(arr)


def prop(el, pid):
    """A property of an element: str, bool, int or a rectangle (left, top, width, height); None when it has none."""
    _, aut = dlls()
    v = VARIANT()
    if not call(el.p, 10, (ctypes.c_int, pid), (ctypes.POINTER(VARIANT), ctypes.byref(v))):  # GetCurrentPropertyValue
        return None
    try:
        if v.vt == 8:  # BSTR
            return ctypes.wstring_at(v.p, aut.SysStringLen(v.p)) if v.p else ""
        if v.vt == 11:  # BOOL
            return bool((v.p or 0) & 0xFFFF)
        if v.vt == 3:  # I4
            return (v.p or 0) & 0xFFFFFFFF
        return doubles(v.p) or None if v.vt == 0x2005 else None  # an array of doubles
    finally:
        aut.VariantClear(ctypes.byref(v))


def covers(rects, x, y, margin=8):
    """Whether one of the rectangles (left, top, width, height one after another) is at the point, or next to it."""
    return any(l - margin <= x <= l + w + margin and t - margin <= y <= t + h + margin for l, t, w, h in zip(*[iter(rects)] * 4))


def on_text(rng, pt):
    """Whether the range is really at the point: a program gives its nearest text, however far."""
    _, aut = dlls()
    arr = ctypes.c_void_p()
    if not call(rng.p, 10, (ctypes.POINTER(ctypes.c_void_p), ctypes.byref(arr))) or not arr:  # GetBoundingRectangles
        return False
    try:
        return covers(doubles(arr), pt.x, pt.y)
    finally:
        aut.SafeArrayDestroy(arr)


def plain(s):
    """Without icon-font glyphs and the marks that stand for a picture in a text."""
    return "".join(" " if c == "\ufffc" or unicodedata.category(c) == "Co" else c for c in s or "" if unicodedata.category(c) != "Cf").strip()


def text_at(el, pt):
    """The paragraph at the point, from the element's text pattern; "" when the point is not on its text, None when it has no pattern."""
    _, aut = dlls()
    pat = Com()
    iid = guid("32eba289-3583-42c9-9c59-3b6d9a1e9b6a")  # IUIAutomationTextPattern
    if not call(el.p, 14, (ctypes.c_int, TEXT_PATTERN), (ctypes.POINTER(GUID), ctypes.byref(iid)), pat.out()) or not pat:  # GetCurrentPatternAs
        return None
    got = ""
    for size in (PARAGRAPH, LINE):  # a program that knows no paragraphs gives the whole document: then the line
        s, rng = ctypes.c_void_p(), Com()
        if not call(pat.p, 3, (W.POINT, pt), rng.out()) or not rng:  # RangeFromPoint
            return ""
        if not call(rng.p, 6, (ctypes.c_int, size)) or not on_text(rng, pt):  # ExpandToEnclosingUnit
            continue
        if call(rng.p, 12, (ctypes.c_int, TEXT_MAX + 1), (ctypes.POINTER(ctypes.c_void_p), ctypes.byref(s))) and s.value:  # GetText
            try:
                got = plain(ctypes.wstring_at(s.value, aut.SysStringLen(s)))
            finally:
                aut.SysFreeString(s)
        if got and len(got) <= TEXT_MAX:
            break
    return got[:TEXT_MAX]


def under(x, y, title=""):
    """{"kind", "name", "text", "rect"} of the element at a point of the screen (real pixels), or None when Windows names
    none. Raises Private before anything of a private place is read. Run it in a thread of its own (query.within)."""
    ole, _ = dlls()
    ole.CoInitializeEx(None, 0)
    private = False
    try:
        for n in range(TRIES):
            got = _under(W.POINT(x, y), title)
            if got and (got["name"] or got["text"]) or n == TRIES - 1:
                return got
            time.sleep(COLD_S)
    except Private:
        private = True  # raised again below: its traceback would keep the pointers past CoUninitialize
    finally:
        ole.CoUninitialize()
    if private:
        raise Private


def _under(pt, title):
    ole, _ = dlls()
    uia, el, walk = Com(), Com(), Com()
    clsid, iid = guid("ff48dba4-60ef-4201-aa87-54103eef594e"), guid("30cbe57d-d9d0-452a-ab13-7ac5ac4825ee")
    if private_window(title):
        raise Private
    if ole.CoCreateInstance(ctypes.byref(clsid), None, 1, ctypes.byref(iid), ctypes.byref(uia.p)) < 0:
        return None
    if not call(uia.p, 7, (W.POINT, pt), el.out()) or not el:  # ElementFromPoint
        return None
    call(uia.p, 14, walk.out())  # get_ControlViewWalker
    chain = [el]
    while len(chain) < UP:
        up = Com()
        if not call(walk.p, 3, (ctypes.c_void_p, chain[-1].p), up.out()) or not up:  # GetParentElement
            break
        chain.append(up)
    kinds = [KINDS.get(prop(e, KIND), "") for e in chain]
    if any(prop(e, PASSWORD) for e in chain):
        raise Private
    for e, k in zip(chain, kinds):  # a browser's page says its address, its window that it is private
        if k == "document" and private_window("", prop(e, VALUE) or "") or k == "window" and private_window(prop(e, NAME) or ""):
            raise Private
    text = next((t for e in chain if (t := text_at(e, pt)) is not None), "")
    # the picture in a button has no name, the button round it has: the smallest thing with a name, not taller than a button or a row
    n, name = 0, ""
    for n, (e, k) in enumerate(zip(chain, kinds)):
        if k not in ("document", "window", "pane") and (prop(e, RECT) or (0, 0, 0, SMALL + 1))[3] <= SMALL or n == 0 and k not in BOXES:
            name = plain(prop(e, NAME))
        if name:
            break
    n = n if name else 0
    if kinds[n] in ("button", "checkbox", "option", "tab", "menu item"):  # the line round a button is its neighbours
        text = ""
    elif kinds[n] == "choice" or kinds[n] == "edit" and not text:
        text = plain(prop(chain[n], VALUE))[:TEXT_MAX]
    return {"kind": kinds[n], "name": name[:200], "text": "" if text == name else text, "rect": prop(chain[n], RECT)}
