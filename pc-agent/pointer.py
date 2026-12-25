"""What the mouse points at (brief 0051): the element under a point of the screen, from Windows UI Automation, the way a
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

PASSWORD, RECT, KIND, NAME, VALUE, OFFSCREEN, HANDLE, ID, CLASS = 30019, 30001, 30003, 30005, 30045, 30022, 30020, 30011, 30012  # UIA_*PropertyId
TEXT_PATTERN, PARAGRAPH, LINE = 10014, 4, 3
COLD_S, TRIES = 0.12, 2  # a browser builds the parts of its page only once somebody asks: the first answer is the bare page
PAGE_TRIES = 6
VISITS = 600  # children looked at on the way down, at most
SMALL = 80  # px
UP = 40  # ancestors looked at, at most
TEXT_MAX = 600
KINDS = {50000: "button", 50002: "checkbox", 50003: "choice", 50004: "edit", 50005: "link", 50006: "image", 50007: "item", 50008: "list", 50011: "menu item", 50013: "option",
         50014: "scroll bar", 50019: "tab", 50020: "text", 50024: "item", 50026: "group", 50029: "cell", 50030: "document", 50031: "button", 50032: "window",
         50033: "pane", 50034: "heading", 50035: "heading", 50037: "title bar"}
BOXES = ("group", "pane", "window", "document", "list", "")  # hold other things: their own name is not what the mouse is on
BROWSERS = ("msedge.exe", "chrome.exe", "firefox.exe", "brave.exe", "opera.exe", "vivaldi.exe", "browser.exe")  # browser.exe: Cốc Cốc
PRIVATE = ("inprivate", "incognito", "ẩn danh", "duyệt web riêng tư", "duyệt riêng tư", "private browsing", "tor browser", "[guest]", "[khách]")
# banks, wallets, brokers and the state's own accounts: a title that names one, or starts as their app's does
BANKS = re.compile(r"(?i)\b(?:\w*bank(?:ing)?|bidv|hsbc|zalopay|vnpay|viettel ?money|shopeepay|vtcpay|payoo|paypal|binance|coinbase|remitano|tcinvest|smartone|vndirect|vneid|vssid)\b"
                   r"|^(?:acb one|momo|ngân hàng số|okx|cake|timo)\b")
# the name a site is registered under ("online.acb.com.vn" is acb); any other with "bank" in it counts too
SITES = set("acb vib shb ocb msb tpb timo cake seanet bidv hsbc sc citi citibank kbstar uob momo zalopay vnpay viettelmoney airpay shopeepay vtcpay payoo moca smartpay "
            "paypal wise payoneer revolut binance okx remitano coinbase bybit kucoin tcbs ssi vndirect vps mbs vcsc vietcap hsc fpts dnse vneid baohiemxahoi gdt dichvucong".split())
SECRET = re.compile(r"(?i)password|passwd|passcode|\bpwd|mật khẩu|mat ?khau|otp|one.?time|mã (?:xác|pin)|verification|\bpin\b|cvv|cvc|card.?num|số thẻ|số tài khoản")  # what a box is called


class Private(Exception):
    """A password box, a private window or a bank: nothing of it is read."""


def private_window(title, url=""):
    """Whether a window's title or a page's address says private browsing or a bank."""
    host = re.match(r"\w+://(?:[^/?#]*@)?([^/?#:]*)", url)
    names = host[1].lower().split(".")[:-1] if host else []
    if len(names) > 1 and names[-1] in ("com", "net", "org", "gov", "edu", "co"):  # .com.vn
        names.pop()
    return any(w in title.lower() for w in PRIVATE) or bool(BANKS.search(title)) or any("bank" in n for n in names) or names[-1:] != [] and names[-1] in SITES


def special(title, root):
    """Whether a Chromium window is a private or a guest one, in any language. Its title does not say so (Chrome); the name it
    gives a screen reader has it at the end: "Bài học - Google Chrome (Ẩn danh)". A profile's name may end the same way:
    "Bài học - Google Chrome - An (Trường)"."""
    title, root = plain(title), plain(root)
    if not root.endswith(")") or root == title:
        return False
    brand = re.search(r"(?:Chrome|Chromium|Edge|Brave|Opera|Vivaldi|Cốc Cốc)$", title)
    return not (brand and root.rpartition(brand[0])[2].startswith(" - "))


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
        return tuple(round(x) if abs(x) < 1e9 else 0 for x in (ctypes.c_double * (top.value + 1)).from_address(data.value))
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


def ask(tries, fn, *args):
    """The first answer of fn(uia, *args) that is not None, in this thread, which must be one of its own (query.within)."""
    ole, _ = dlls()
    ole.CoInitializeEx(None, 0)
    private = False
    try:
        uia, clsid, iid = Com(), guid("ff48dba4-60ef-4201-aa87-54103eef594e"), guid("30cbe57d-d9d0-452a-ab13-7ac5ac4825ee")
        if ole.CoCreateInstance(ctypes.byref(clsid), None, 1, ctypes.byref(iid), uia.out()[1]) < 0:
            return None
        for n in range(tries):
            if n:
                time.sleep(COLD_S)
            if (got := fn(uia, *args)) is not None:
                return got
    except Private:
        private = True  # raised again below: its traceback would keep the pointers past CoUninitialize
    finally:
        uia = None
        ole.CoUninitialize()
    if private:
        raise Private


def under(x, y, hwnd):
    """{"kind", "name", "text", "rect"} of what is at a point of the screen (real pixels) in the window, or None when Windows
    names nothing there. Raises Private on a password box, before anything of it is read."""
    return ask(TRIES, _under, x, y, hwnd)


def address(hwnd):
    """The address of the page a browser's window shows; None when the browser does not say."""
    return ask(PAGE_TRIES, _address, hwnd)


def ordinary(hwnd):
    """Raises Private unless a Chromium browser's window says it is neither a private nor a guest one."""
    if ask(PAGE_TRIES, _ordinary, hwnd) is None:
        raise Private


def _ordinary(uia, hwnd):
    win, walk, child = Com(), Com(), Com()
    if not call(uia.p, 6, (ctypes.c_void_p, hwnd), win.out()) or not win or not call(uia.p, 16, walk.out()):  # ElementFromHandle, RawViewWalker
        return None
    call(walk.p, 4, (ctypes.c_void_p, win.p), child.out())  # GetFirstChildElement
    while child:
        if prop(child, CLASS) == "BrowserRootView" and (root := prop(child, NAME)):
            if special(prop(win, NAME) or "", root):
                raise Private
            return True
        after = Com()
        call(walk.p, 6, (ctypes.c_void_p, child.p), after.out())  # GetNextSiblingElement
        child = after
    return None


def _address(uia, hwnd):
    win, cond, doc, v = Com(), Com(), Com(), VARIANT()
    v.vt, v.p = 3, 50030  # I4, document
    return (call(uia.p, 6, (ctypes.c_void_p, hwnd), win.out()) and win  # ElementFromHandle
            and call(uia.p, 23, (ctypes.c_int, KIND), (VARIANT, v), cond.out())  # CreatePropertyCondition
            and call(win.p, 5, (ctypes.c_int, 4), (ctypes.c_void_p, cond.p), doc.out()) and doc  # FindFirst, descendants
            and prop(doc, VALUE)) or None


def inside(rect, pt):
    return bool(rect) and rect[0] <= pt.x < rect[0] + rect[2] and rect[1] <= pt.y < rect[1] + rect[3]


def down(walk, el, pt):
    """The way down from an element to the smallest thing at the point, itself first: a PDF or a page inside a page is one
    "document" to ElementFromPoint. (The idea is rjdotdev/rakazo's, Apache-2.0.)"""
    way, left = [el], VISITS
    while len(way) < UP:
        best, size = None, None
        child = Com()
        call(walk.p, 4, (ctypes.c_void_p, way[-1].p), child.out())  # GetFirstChildElement
        while child and left > 0:
            left -= 1
            rect = prop(child, RECT)
            if inside(rect, pt) and (size is None or rect[2] * rect[3] <= size) and not prop(child, OFFSCREEN):
                best, size = child, rect[2] * rect[3]
            after = Com()
            call(walk.p, 6, (ctypes.c_void_p, child.p), after.out())  # GetNextSiblingElement
            child = after
        if best is None:
            break
        way.append(best)
    return way


def _under(uia, x, y, hwnd):
    pt, win, el, walk = W.POINT(x, y), Com(), Com(), Com()
    if not call(uia.p, 6, (ctypes.c_void_p, hwnd), win.out()) or not win or not call(uia.p, 14, walk.out()):  # ElementFromHandle, ControlViewWalker
        return None
    if not inside(prop(win, RECT), pt):
        return None
    call(uia.p, 7, (W.POINT, pt), el.out())  # ElementFromPoint
    chain = [el] if el else []
    while chain and len(chain) < UP and prop(chain[-1], HANDLE) != hwnd & 0xFFFFFFFF:
        up = Com()
        if not call(walk.p, 3, (ctypes.c_void_p, chain[-1].p), up.out()) or not up:  # GetParentElement
            chain = []  # another window lies over this one there (the orb, a tooltip)
            break
        chain.append(up)
    found = named(chain or [win], pt)
    if not found["name"] and not found["text"]:
        found = named(down(walk, chain[0] if chain else win, pt)[::-1] + chain[1:], pt)
    return found if found["name"] or found["text"] else None


def named(chain, pt):
    """What the innermost of these elements, or the small things round it, say they are."""
    if any(prop(e, PASSWORD) for e in chain):
        raise Private
    kinds = [KINDS.get(prop(e, KIND), "") for e in chain]
    if any(k == "edit" and SECRET.search(f"{prop(e, NAME) or ''} {prop(e, ID) or ''}") for e, k in zip(chain, kinds)):  # shown as plain text, it is no password box any more
        raise Private
    if any(k == "document" and private_window("", prop(e, VALUE) or "") for e, k in zip(chain, kinds)):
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
    elif "edit" in kinds and (prop(chain[kinds.index("edit")], RECT) or (0, 0, 0, 0))[3] <= SMALL:  # one line to fill in: what is typed there may be a password, and nothing says so
        text = ""
    elif kinds[n] == "choice" or kinds[n] == "edit" and not text:
        text = plain(prop(chain[n], VALUE))[:TEXT_MAX]
    return {"kind": kinds[n], "name": name[:200], "text": "" if text == name else text, "rect": prop(chain[n], RECT)}
