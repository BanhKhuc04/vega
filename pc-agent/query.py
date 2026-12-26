"""Answer the brain's questions about this PC (contract v23): `vega/system/pc_query` -> `vega/system/pc_query/result`.

What: the disks, the apps with a window, the window in front, the text on it (read here by Windows OCR: the picture stays in
memory, is never written to disk and never sent), and CPU / memory / battery. v26 `look` (brief 0046): the window's OCR lines with their boxes, the mouse, and a JPEG of it for
the PC's own model, sent to the brain only (PC_SCREEN_PICTURE=off keeps it here). Same checks as opener.py: never a retained or
stale request, nothing off Windows (pc-agent also runs on the Pi 3), and an answer only to a request with a valid `id`.
Every string from the PC (window titles, screen text, disk labels) is untrusted for the brain: control characters out, cut
to the contract's length in UTF-16 units (what zod's .max() counts).
"""

import functools
import json
import ntpath  # exe paths are Windows paths, also when the tests run on Linux CI
import os
import re
import subprocess
import sys
import threading
import time
import unicodedata
from datetime import datetime, timezone

import game
import pointer
from opener import LINKS, MAX_AGE_S, POWERSHELL, order_id, windir

TOPIC = "vega/system/pc_query"
RESULT_TOPIC = "vega/system/pc_query/result"
WHATS = ("disks", "apps", "window", "screen", "system", "space", "look")
KEYS = {"v", "ts", "id", "what"}
# never read the screen of these (matched in the app's name, its exe and the window title, case ignored); PC_SCREEN_DENY overrides
DENY = "1Password,Bitwarden,KeePass,LastPass,Dashlane,Enpass,NordPass,Proton Pass,RoboForm"
# seconds a probe may take before the answer is "failed": the brain waits 8 s for screen, 5 s for the others
LIMIT_S = {"screen": 6.0, "space": 7.0, "look": 6.0}
# v26: the window each `look` read, by its order id, so pc_draw (overlay.py) draws over it: {id: (hwnd, rect, monotonic)}
SEEN = {}
SEEN_S = 120
DEFAULT_LIMIT_S = 4.0
# probes still running (stuck on a dead network drive, a hung window...): past this many, new questions fail at once
RUNNING = threading.BoundedSemaphore(4)


class Denied(Exception):
    pass


def clean(s, n):
    """No control or format characters, at most n UTF-16 units, a surrogate pair never split. A control character (a
    newline, a tab) becomes a space, then runs of spaces one; the invisible rest (bidi overrides, joiners, lone surrogates,
    private use) goes, so a word stays whole."""
    s = " ".join("".join((" " if unicodedata.category(c) == "Cc" else "") if unicodedata.category(c)[0] == "C" else c for c in str(s)).split())
    units = 0
    for i, c in enumerate(s):
        units += 2 if ord(c) > 0xFFFF else 1
        if units > n:
            return s[:i].rstrip()
    return s


def ts_of(ts):
    """ISO 8601 with an offset, as on every system topic (contract v23 confirmed: not epoch ms)."""
    if not isinstance(ts, str):
        raise TypeError("ts")
    return datetime.fromisoformat(ts.replace("Z", "+00:00"))


def request_of(payload, retained, now=None):
    """(what, "") to answer, or (None, why it was dropped)."""
    if retained:
        return None, "retained"
    try:
        msg = json.loads(payload)
        if not isinstance(msg, dict) or set(msg) != KEYS:
            return None, "invalid"
        ts = ts_of(msg["ts"])
    except (ValueError, TypeError, RecursionError):  # RecursionError: JSON nested deeper than Python parses
        return None, "invalid"
    if type(msg["v"]) is not int or msg["v"] != 1 or msg["what"] not in WHATS or order_id(payload) is None:
        return None, "invalid"
    if ts.tzinfo is None or abs(((now or datetime.now(timezone.utc)) - ts).total_seconds()) > MAX_AGE_S:
        return None, "stale"
    return msg["what"], ""


def within(fn, env, limit, pool=None):
    """fn(env) in its own thread, at most `limit` seconds. Windows calls cannot be cancelled: a late probe finishes
    in the background, its answer dropped, and holds one of the places of `pool` (RUNNING) until then."""
    pool = pool or RUNNING
    if not pool.acquire(blocking=False):
        raise TimeoutError("too many questions still running")
    box = {}

    def work():
        try:
            box["data"] = fn(env)
        except BaseException as e:  # noqa: BLE001 - handed to the waiting thread
            box["error"] = e
        finally:
            pool.release()

    t = threading.Thread(target=work, daemon=True)
    t.start()
    t.join(limit)
    if t.is_alive():
        raise TimeoutError(f"no answer in {limit} s")
    if "error" in box:
        raise box["error"]
    return box["data"]


def handle(payload, retained, log, reply, platform=None, env=os.environ, probes=None, limits=None):
    """Answers with reply(id, error, data): error None and data {what: ...}, or stale / invalid / denied / failed. Returns what
    was answered, or None. Never a retained request, never one without an id, and never off Windows: the Pi 3's agent sees
    the same requests and must not answer for the PC. A probe that takes too long (LIMIT_S) is answered "failed"."""
    if (platform or sys.platform) != "win32":
        return None
    what, why = request_of(payload, retained)
    oid = None if retained else order_id(payload)
    if not what:
        log(f"[query] ignored a request on {TOPIC}: {why}")
        if oid and why in ("stale", "invalid"):
            reply(oid, why, None)
        return None
    try:
        if game.ON.is_set() and what in ("window", "screen", "look", "apps"):
            raise Denied("a game runs, and these look into its window or process")
        data = within((probes or PROBES)[what], env, (limits or LIMIT_S).get(what, DEFAULT_LIMIT_S))
    except Denied as e:
        log(f"[query] {what} denied: {e}")
        reply(oid, "denied", None)
        return None
    except Exception as e:  # noqa: BLE001 - any Windows failure is a "failed" answer, never a silent brain
        log(f"[query] {what} failed: {type(e).__name__}: {e}")
        reply(oid, "failed", None)
        return None
    if what == "look" and "_window" in data:
        now = time.monotonic()
        for k in [k for k, (_, _, t) in SEEN.items() if now - t > SEEN_S]:
            del SEEN[k]
        data = dict(data)
        SEEN[oid] = (*data.pop("_window"), now)
    log(f"[query] {what} answered")  # never the titles or the text (finding 77): they stay off the log
    reply(oid, None, {what: data})
    return what


# ---- Windows, through ctypes (no extra dependency): private DLL objects, so opener.py's windll prototypes stay untouched


@functools.cache
def api():
    import ctypes
    from ctypes import POINTER, byref, sizeof
    from ctypes import wintypes as W

    def fn(dll, name, res, *args):
        f = getattr(dll, name)
        f.restype, f.argtypes = res, args
        return f

    k = ctypes.WinDLL("kernel32", use_last_error=True)
    u = ctypes.WinDLL("user32", use_last_error=True)
    g = ctypes.WinDLL("gdi32")
    v = ctypes.WinDLL("version")
    d = ctypes.WinDLL("dwmapi")
    H, P = W.HANDLE, ctypes.c_void_p
    ENUM = ctypes.WINFUNCTYPE(W.BOOL, W.HWND, W.LPARAM)

    class PMC(ctypes.Structure):  # PROCESS_MEMORY_COUNTERS_EX
        _fields_ = [("cb", W.DWORD), ("PageFaultCount", W.DWORD)] + [(f, ctypes.c_size_t) for f in ("PeakWorkingSetSize", "WorkingSetSize", "QuotaPeakPagedPoolUsage", "QuotaPagedPoolUsage", "QuotaPeakNonPagedPoolUsage", "QuotaNonPagedPoolUsage", "PagefileUsage", "PeakPagefileUsage", "PrivateUsage")]

    class MEM(ctypes.Structure):  # MEMORYSTATUSEX
        _fields_ = [("dwLength", W.DWORD), ("dwMemoryLoad", W.DWORD)] + [(f, ctypes.c_ulonglong) for f in ("total", "avail", "a", "b", "c", "d", "e")]

    class POWER(ctypes.Structure):  # SYSTEM_POWER_STATUS
        _fields_ = [("ac", ctypes.c_ubyte), ("flag", ctypes.c_ubyte), ("pct", ctypes.c_ubyte), ("saver", ctypes.c_ubyte), ("life", W.DWORD), ("full", W.DWORD)]

    class BIH(ctypes.Structure):  # BITMAPINFOHEADER
        _fields_ = [("biSize", W.DWORD), ("biWidth", W.LONG), ("biHeight", W.LONG), ("biPlanes", W.WORD), ("biBitCount", W.WORD), ("biCompression", W.DWORD), ("biSizeImage", W.DWORD), ("x", W.LONG), ("y", W.LONG), ("c", W.DWORD), ("i", W.DWORD)]

    return dict(
        ctypes=ctypes, byref=byref, sizeof=sizeof, W=W, ENUM=ENUM, PMC=PMC, MEM=MEM, POWER=POWER, BIH=BIH,
        OpenProcess=fn(k, "OpenProcess", H, W.DWORD, W.BOOL, W.DWORD),
        CloseHandle=fn(k, "CloseHandle", W.BOOL, H),
        QueryFullProcessImageNameW=fn(k, "QueryFullProcessImageNameW", W.BOOL, H, W.DWORD, W.LPWSTR, POINTER(W.DWORD)),
        EnumProcesses=fn(k, "K32EnumProcesses", W.BOOL, POINTER(W.DWORD), W.DWORD, POINTER(W.DWORD)),
        GetProcessMemoryInfo=fn(k, "K32GetProcessMemoryInfo", W.BOOL, H, POINTER(PMC), W.DWORD),
        GetLogicalDrives=fn(k, "GetLogicalDrives", W.DWORD),
        GetDriveTypeW=fn(k, "GetDriveTypeW", W.UINT, W.LPCWSTR),
        GetDiskFreeSpaceExW=fn(k, "GetDiskFreeSpaceExW", W.BOOL, W.LPCWSTR, POINTER(ctypes.c_ulonglong), POINTER(ctypes.c_ulonglong), P),
        GetVolumeInformationW=fn(k, "GetVolumeInformationW", W.BOOL, W.LPCWSTR, W.LPWSTR, W.DWORD, P, P, P, P, W.DWORD),
        SetThreadErrorMode=fn(k, "SetThreadErrorMode", W.BOOL, W.DWORD, P),
        GlobalMemoryStatusEx=fn(k, "GlobalMemoryStatusEx", W.BOOL, POINTER(MEM)),
        GetTickCount64=fn(k, "GetTickCount64", ctypes.c_ulonglong),
        GetSystemTimes=fn(k, "GetSystemTimes", W.BOOL, POINTER(W.FILETIME), POINTER(W.FILETIME), POINTER(W.FILETIME)),
        GetSystemPowerStatus=fn(k, "GetSystemPowerStatus", W.BOOL, POINTER(POWER)),
        EnumWindows=fn(u, "EnumWindows", W.BOOL, ENUM, W.LPARAM),
        EnumChildWindows=fn(u, "EnumChildWindows", W.BOOL, W.HWND, ENUM, W.LPARAM),
        IsWindowVisible=fn(u, "IsWindowVisible", W.BOOL, W.HWND),
        GetWindow=fn(u, "GetWindow", W.HWND, W.HWND, W.UINT),
        GetWindowLongW=fn(u, "GetWindowLongW", W.LONG, W.HWND, ctypes.c_int),
        GetWindowTextLengthW=fn(u, "GetWindowTextLengthW", ctypes.c_int, W.HWND),
        GetWindowTextW=fn(u, "GetWindowTextW", ctypes.c_int, W.HWND, W.LPWSTR, ctypes.c_int),
        GetClassNameW=fn(u, "GetClassNameW", ctypes.c_int, W.HWND, W.LPWSTR, ctypes.c_int),
        GetWindowThreadProcessId=fn(u, "GetWindowThreadProcessId", W.DWORD, W.HWND, POINTER(W.DWORD)),
        GetForegroundWindow=fn(u, "GetForegroundWindow", W.HWND),
        GetWindowRect=fn(u, "GetWindowRect", W.BOOL, W.HWND, POINTER(W.RECT)),
        GetCursorPos=fn(u, "GetCursorPos", W.BOOL, POINTER(W.POINT)),
        GetDC=fn(u, "GetDC", W.HDC, W.HWND),
        ReleaseDC=fn(u, "ReleaseDC", ctypes.c_int, W.HWND, W.HDC),
        SetThreadDpiAwarenessContext=fn(u, "SetThreadDpiAwarenessContext", P, P),
        OpenInputDesktop=fn(u, "OpenInputDesktop", H, W.DWORD, W.BOOL, W.DWORD),
        GetUserObjectInformationW=fn(u, "GetUserObjectInformationW", W.BOOL, H, ctypes.c_int, P, W.DWORD, POINTER(W.DWORD)),
        CloseDesktop=fn(u, "CloseDesktop", W.BOOL, H),
        CreateCompatibleDC=fn(g, "CreateCompatibleDC", W.HDC, W.HDC),
        CreateCompatibleBitmap=fn(g, "CreateCompatibleBitmap", W.HBITMAP, W.HDC, ctypes.c_int, ctypes.c_int),
        SelectObject=fn(g, "SelectObject", W.HGDIOBJ, W.HDC, W.HGDIOBJ),
        PrintWindow=fn(u, "PrintWindow", W.BOOL, W.HWND, W.HDC, W.UINT),
        IsIconic=fn(u, "IsIconic", W.BOOL, W.HWND),
        IsHungAppWindow=fn(u, "IsHungAppWindow", W.BOOL, W.HWND),
        SetStretchBltMode=fn(g, "SetStretchBltMode", ctypes.c_int, W.HDC, ctypes.c_int),
        StretchBlt=fn(g, "StretchBlt", W.BOOL, W.HDC, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, W.HDC, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, W.DWORD),
        GetDIBits=fn(g, "GetDIBits", ctypes.c_int, W.HDC, W.HBITMAP, W.UINT, W.UINT, P, POINTER(BIH), W.UINT),
        DeleteObject=fn(g, "DeleteObject", W.BOOL, W.HGDIOBJ),
        DeleteDC=fn(g, "DeleteDC", W.BOOL, W.HDC),
        GetFileVersionInfoSizeW=fn(v, "GetFileVersionInfoSizeW", W.DWORD, W.LPCWSTR, P),
        GetFileVersionInfoW=fn(v, "GetFileVersionInfoW", W.BOOL, W.LPCWSTR, W.DWORD, W.DWORD, P),
        VerQueryValueW=fn(v, "VerQueryValueW", W.BOOL, P, W.LPCWSTR, POINTER(P), POINTER(W.UINT)),
        DwmGetWindowAttribute=fn(d, "DwmGetWindowAttribute", ctypes.c_long, W.HWND, W.DWORD, P, W.DWORD),
    )


def exe_of(pid):
    """The full path of a process's program, or "" (gone, or protected)."""
    a = api()
    h = a["OpenProcess"](0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
    if not h:
        return ""
    try:
        buf, n = a["ctypes"].create_unicode_buffer(1024), a["W"].DWORD(1024)
        return buf.value if a["QueryFullProcessImageNameW"](h, 0, buf, a["byref"](n)) else ""
    finally:
        a["CloseHandle"](h)


@functools.lru_cache(maxsize=512)
def app_name(path):
    """The program's FileDescription ("Google Chrome"), else its file name without .exe."""
    a = api()
    ct, W, byref = a["ctypes"], a["W"], a["byref"]
    stem = ntpath.splitext(ntpath.basename(path))[0]
    size = a["GetFileVersionInfoSizeW"](path, None)
    if not size:
        return stem
    data = ct.create_string_buffer(size)
    if not a["GetFileVersionInfoW"](path, 0, size, data):
        return stem
    p, n = ct.c_void_p(), W.UINT()
    langs = ["040904b0", "040904e4"]
    if a["VerQueryValueW"](data, "\\VarFileInfo\\Translation", byref(p), byref(n)) and n.value >= 4:
        lang, cp = ct.cast(p, ct.POINTER(W.WORD))[0:2]
        langs.insert(0, f"{lang:04x}{cp:04x}")
    for tag in langs:
        if a["VerQueryValueW"](data, f"\\StringFileInfo\\{tag}\\FileDescription", byref(p), byref(n)) and n.value > 1:
            desc = ct.wstring_at(p, n.value - 1).strip()
            if desc:
                return desc
    return stem


def pid_of(hwnd):
    a = api()
    pid = a["W"].DWORD()
    a["GetWindowThreadProcessId"](hwnd, a["byref"](pid))
    return pid.value


def app_pid(hwnd):
    """The process of a window; for a Store app, the app behind ApplicationFrameHost.exe (Calculator, Settings...)."""
    a = api()
    pid = pid_of(hwnd)
    if not exe_of(pid).lower().endswith("\\applicationframehost.exe"):
        return pid
    inner = []
    cb = a["ENUM"](lambda h, _: inner.append(pid_of(h)) or True)
    a["EnumChildWindows"](hwnd, cb, 0)
    return next((p for p in inner if p != pid), pid)


def title_of(hwnd):
    a = api()
    n = a["GetWindowTextLengthW"](hwnd)
    buf = a["ctypes"].create_unicode_buffer(n + 1)
    a["GetWindowTextW"](hwnd, buf, n + 1)
    return buf.value


def windows():
    """Top-level windows the owner can see: visible, with a title, not cloaked (another virtual desktop, a hidden Store
    app), not a tool window, not owned by another window, not the desktop itself."""
    a = api()
    out = []
    a["EnumWindows"](a["ENUM"](lambda h, _: (shown(h) and out.append(h)) or True), 0)
    return out


def shown(h):
    a = api()
    ct, byref = a["ctypes"], a["byref"]
    cls, cloaked = ct.create_unicode_buffer(64), ct.c_int(0)
    a["GetClassNameW"](h, cls, 64)
    a["DwmGetWindowAttribute"](h, 14, byref(cloaked), 4)  # DWMWA_CLOAKED
    return bool(a["IsWindowVisible"](h) and a["GetWindowTextLengthW"](h) and not a["GetWindow"](h, 4)  # GW_OWNER
                and not a["GetWindowLongW"](h, -20) & 0x80 and not cloaked.value and cls.value not in ("Progman", "WorkerW"))  # GWL_EXSTYLE, WS_EX_TOOLWINDOW


def all_pids():
    a = api()
    pids, used = (a["W"].DWORD * 8192)(), a["W"].DWORD()
    a["EnumProcesses"](pids, a["ctypes"].sizeof(pids), a["byref"](used))
    return list(pids[: used.value // 4])


def private_bytes(pid):
    """Memory the process alone holds (a browser's dozens of processes share pages: those are not counted again), or
    None when Windows refuses (a protected process)."""
    a = api()
    h = a["OpenProcess"](0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION: enough even for an elevated process
    if not h:
        return None
    try:
        pmc = a["PMC"]()
        pmc.cb = a["ctypes"].sizeof(pmc)
        return pmc.PrivateUsage if a["GetProcessMemoryInfo"](h, a["byref"](pmc), pmc.cb) else None
    finally:
        a["CloseHandle"](h)


def apps(_env):
    """The apps with a window, each with the memory of all its processes. A process Windows will not open (access
    denied, gone meanwhile) is left out, never the whole list."""
    paths = set()
    for h in windows():
        try:
            path = exe_of(app_pid(h))
        except Exception:  # noqa: BLE001 - one window that cannot be read
            continue
        # a minimized Store app leaves only its frame behind: no app to name, so it is left out
        if path and not path.lower().endswith("\\applicationframehost.exe"):
            paths.add(path)
    mem = {}
    for pid in all_pids():
        try:
            path = exe_of(pid)
            if path not in paths:
                continue
            name = clean(app_name(path), 60) or clean(ntpath.basename(path), 60)
            mem[name] = mem.get(name, 0) + (private_bytes(pid) or 0)
        except Exception:  # noqa: BLE001 - one process that cannot be read
            continue
    top = sorted(mem.items(), key=lambda kv: (-kv[1], kv[0]))[:30]
    return [{"name": n, "mem_mb": round(b / 2**20)} for n, b in top]


def front():
    """(window, app name, exe path, title) of the window in front; window 0 when there is none. pc-agent's own windows (the
    orb, its ask box, the drawing layer) never count: the owner asks about what is under them (v26)."""
    a = api()
    h = a["GetForegroundWindow"]()
    mine = os.getpid()
    while h and pid_of(h) == mine:
        h = a["GetWindow"](h, 2)  # GW_HWNDNEXT: the next window down the z-order
        while h and not (shown(h) and pid_of(h) != mine):
            h = a["GetWindow"](h, 2)
    if not h:
        return 0, "", "", ""
    return named(h)


def named(h):
    path = exe_of(app_pid(h))
    return h, (app_name(path) if path else ""), path, title_of(h)


def window(env):
    _, app, path, title = allowed(env)
    return {"app": clean(app or ntpath.basename(path), 60), "title": clean(title, 200)}


def locked():
    """The lock screen or the secure desktop (sign-in, UAC) is in front: no screen is read then."""
    a = api()
    if ntpath.basename(front()[2]).lower() == "lockapp.exe":
        return True
    h = a["OpenInputDesktop"](0, False, 0x0001)  # DESKTOP_READOBJECTS; fails on the Winlogon desktop
    if not h:
        return True
    try:
        buf = a["ctypes"].create_unicode_buffer(64)
        return not a["GetUserObjectInformationW"](h, 2, buf, a["ctypes"].sizeof(buf), None) or buf.value.lower() != "default"  # UOI_NAME
    finally:
        a["CloseDesktop"](h)


RAW_MAX = 16384  # pixels a side drawn at most (a window larger than any desktop is cut there)
OCR_MAX = 4096  # longest side given to the OCR (its own limit is 10000): a wider picture is scaled down first


def fit(w, h, side=None):
    """(w, h) scaled down to fit `side` (OCR_MAX) on its longest side, never up."""
    k = min(1.0, (side or OCR_MAX) / max(w, h))
    return max(1, round(w * k)), max(1, round(h * k))


def grab(hwnd):
    """(width, height, BGRA bytes) of the window alone, in memory only; None if it is minimized or has no size. PrintWindow
    draws the window itself wherever it is (another monitor, partly off screen) and nothing else, so a toast or an
    always-on-top window over it (a password manager's) is not in the picture."""
    a = api()
    ct, byref = a["ctypes"], a["byref"]
    if a["IsIconic"](hwnd):
        return None
    old = a["SetThreadDpiAwarenessContext"](-4)  # per-monitor v2: real pixels whatever the monitor's scale
    try:
        r = a["W"].RECT()
        a["GetWindowRect"](hwnd, byref(r))  # PrintWindow draws the whole window rectangle, invisible borders included
        w0, h0 = min(r.right - r.left, RAW_MAX), min(r.bottom - r.top, RAW_MAX)
        if w0 < 16 or h0 < 16:
            return None
        w, h = fit(w0, h0)
        screen = a["GetDC"](None)
        dcs, bmps, olds = [], [], []
        try:
            for bw, bh in [(w0, h0)] + ([(w, h)] if (w, h) != (w0, h0) else []):
                dcs.append(a["CreateCompatibleDC"](screen))
                bmps.append(a["CreateCompatibleBitmap"](screen, bw, bh))
                if not dcs[-1] or not bmps[-1]:
                    raise OSError("no memory for the picture")
                olds.append(a["SelectObject"](dcs[-1], bmps[-1]))
            if not a["PrintWindow"](hwnd, dcs[0], 2):  # PW_RENDERFULLCONTENT: GPU-drawn windows (browsers) too
                raise OSError("PrintWindow")
            if len(dcs) == 2:
                a["SetStretchBltMode"](dcs[1], 4)  # HALFTONE: text stays readable when scaled down
                a["StretchBlt"](dcs[1], 0, 0, w, h, dcs[0], 0, 0, w0, h0, 0x00CC0020)  # SRCCOPY
            bih = a["BIH"](biSize=ct.sizeof(a["BIH"]), biWidth=w, biHeight=-h, biPlanes=1, biBitCount=32)  # top-down BGRA
            pixels = ct.create_string_buffer(w * h * 4)
            if a["GetDIBits"](dcs[-1], bmps[-1], 0, h, pixels, byref(bih), 0) != h:
                raise OSError("GetDIBits")
        finally:
            for dc, bmp, prev in zip(dcs, bmps, olds + [None] * (len(dcs) - len(olds))):
                if prev:
                    a["SelectObject"](dc, prev)
                if bmp:
                    a["DeleteObject"](bmp)
                if dc:
                    a["DeleteDC"](dc)
            a["ReleaseDC"](None, screen)
        return w, h, pixels
    finally:
        a["SetThreadDpiAwarenessContext"](old)


def ocr(w, h, pixels):
    """The words Windows OCR reads in the picture, Vietnamese if its language pack is installed, else English."""
    return " ".join(t for t, _ in ocr_lines(w, h, pixels))


def ocr_lines(w, h, pixels):
    """[(text, (x, y, w, h) in pixels)] per line Windows OCR reads, in reading order."""
    from winrt.windows.globalization import Language
    from winrt.windows.graphics.imaging import BitmapAlphaMode, BitmapPixelFormat, SoftwareBitmap
    from winrt.windows.media.ocr import OcrEngine
    from winrt.windows.storage.streams import Buffer

    tags = [t for t in ("vi-VN", "vi", "en-US", "en") if OcrEngine.is_language_supported(Language(t))]
    engine = OcrEngine.try_create_from_language(Language(tags[0])) if tags else OcrEngine.try_create_from_user_profile_languages()
    if engine is None:
        raise OSError("no OCR language installed")
    buf = Buffer(len(pixels))
    buf.length = len(pixels)
    memoryview(buf)[:] = memoryview(pixels).cast("B")
    bmp = SoftwareBitmap.create_copy_from_buffer(buf, BitmapPixelFormat.BGRA8, w, h, BitmapAlphaMode.IGNORE)
    try:
        out = []
        for line in engine.recognize_async(bmp).get().lines:
            rs = [wd.bounding_rect for wd in line.words]
            x0, y0 = min(r.x for r in rs), min(r.y for r in rs)
            out.append((line.text, (x0, y0, max(r.x + r.width for r in rs) - x0, max(r.y + r.height for r in rs) - y0)))
        return out
    finally:
        bmp.close()


def hung(hwnd):
    return bool(api()["IsHungAppWindow"](hwnd))


def pointed():
    """front(), or the window under the mouse when that is another one (two side by side): "this" is what is pointed at."""
    a = api()
    first, pt = front(), a["W"].POINT()
    old = a["SetThreadDpiAwarenessContext"](-4)
    try:
        if not a["GetCursorPos"](a["byref"](pt)) or over(first[0], pt):
            return first
        # windows() goes down the z-order; layered and transparent: a layer clicks fall through (a game bar, a colour filter)
        h = next((h for h in windows() if pid_of(h) != os.getpid() and not a["IsIconic"](h) and a["GetWindowLongW"](h, -20) & 0x80020 != 0x80020 and over(h, pt)), 0)
    finally:
        a["SetThreadDpiAwarenessContext"](old)
    return named(h) if h else first


def over(hwnd, pt):
    a = api()
    r = a["W"].RECT()
    return bool(hwnd and a["GetWindowRect"](hwnd, a["byref"](r)) and r.left <= pt.x < r.right and r.top <= pt.y < r.bottom)


def allowed(env, pick=None):
    """front() (or `pick`), unless what is on screen must stay private: Denied when PC_SCREEN=off, the screen is locked, the
    app is in PC_SCREEN_DENY, or the window is a browser's private one or a bank's. Shared by window, screen and look: a
    title can say as much as the text."""
    if env.get("PC_SCREEN", "on").strip().lower() == "off":
        raise Denied("PC_SCREEN=off")
    if locked():
        raise Denied("the screen is locked")
    hwnd, app, path, title = (pick or front)()
    deny = [w.strip().lower() for w in env.get("PC_SCREEN_DENY", DENY).split(",") if w.strip()]
    seen = f"{app}\n{ntpath.basename(path)}\n{title}".lower()
    if hwnd and any(w in seen for w in deny):
        raise Denied("an app of PC_SCREEN_DENY")
    exe = ntpath.basename(path).lower()
    if pointer.private_window(title) or hwnd and exe in pointer.BROWSERS and exe != "firefox.exe" and secret(lambda _: pointer.ordinary(hwnd)):
        raise Denied("a private window or a bank")
    return hwnd, app, path, title


def secret(fn):
    """Whether pointer.py found something private while it ran fn, in a thread of its own."""
    try:
        within(fn, None, UIA_S)
    except pointer.Private:
        return True
    return False


def no_bank(hwnd, path):
    """Denied when a browser's window shows a bank's page: its title may not say so, its address does (brief 0051). A browser
    that names no address passes on its title; one too slow to answer does not."""
    if ntpath.basename(path).lower() in pointer.BROWSERS and pointer.private_window("", within(lambda _: pointer.address(hwnd), None, UIA_S) or ""):
        raise Denied("a bank")


def screen(env):
    hwnd, app, path, title = allowed(env)
    if not hwnd:  # nothing in front: nothing to read, as window says
        return {"app": "", "title": "", "text": ""}
    if hung(hwnd):  # PrintWindow would wait for a window that does not paint
        raise OSError("the window in front is not responding")
    no_bank(hwnd, path)
    shot = grab(hwnd)
    text = ocr(*shot) if shot else ""  # minimized: nothing on screen to read
    del shot  # the picture lives only here, for the OCR
    return {"app": clean(app or ntpath.basename(path), 60), "title": clean(title, 200), "text": clean(masked(text), 3000)}


CODES = re.compile(r"\b(?:otp|ma (?:xac (?:thuc|nhan|minh)|pin)|(?:verification|security|pin) code|cvv2?|cvc2?|stk|so tai khoan|account number)\b\D{0,15}(\d(?:[ .-]?\d){2,})"
                   r"|\b(?:mat khau|password|passcode)(?: \w+){0,2} ?(?:[:=] ?(\S{4,})|(?:la|is) (\S*\d\S*))")
CARD = re.compile(r"(?<!\d)\d(?:[ -]?\d){12,18}(?!\d)")


def flat(s):
    """Lower case and no accents, character for character: a place in it is the same place in s. OCR loses accents."""
    return "".join({"đ": "d"}.get(c.lower(), unicodedata.normalize("NFD", c.lower())[0]) for c in s)


def luhn(digits):
    return sum(sum(divmod(int(d) * (1 + i % 2), 10)) for i, d in enumerate(reversed(digits))) % 10 == 0


def masked(s):
    """s without card numbers, one-time codes, account numbers and passwords that are named as such: no AI needs them."""
    spans = [m.span(m.lastindex) for m in CODES.finditer(flat(s))] + [m.span() for m in CARD.finditer(s) if luhn(re.sub(r"\D", "", m[0]))]
    for a, b in sorted(spans, reverse=True):
        s = f"{s[:a]}•••{s[b:]}"
    return s


HIDDEN = 16  # letters in a row that nobody sees


LOOKALIKE = str.maketrans("hl1j0b", "niiioo")  # what the OCR takes for one another in small Vietnamese text


def letters(s):
    return "".join(c for c in flat(s) if c.isalnum()).translate(LOOKALIKE)


def shared(s, other, n):
    """For each letter of s, whether it is in n letters in a row that `other` has too."""
    out = [False] * len(s)
    for i in range(len(s) - n + 1):
        if s[i : i + n] in other:
            out[i : i + n] = [True] * n
    return out


def visible(under, lines):
    """Whether what Windows says of the thing under the mouse is also what the owner sees there: a page can give a screen
    reader other words (text 1 px high, or white on white; a "Delete" button that calls itself "Safe"). `lines` is what the
    OCR read, with boxes, in the same units. OCR misreads, so five letters in a row that it has too are enough: of
    288 real paragraphs 2.4 % are taken for hidden (then the OCR lines do), and every hidden sentence of 23 letters or more was found.
    shortcut: about half of the shorter ones pass, compare word boxes if that ever matters."""
    said, page = letters(under.get("text", "")), " ".join(letters(ln["t"]) for ln in lines)
    page += " " + page.replace(" ", "")  # a line broken elsewhere
    seen = shared(said, page, 5)
    if any(sum(seen[i : i + HIDDEN]) < HIDDEN * 0.3 for i in range(len(said) - HIDDEN + 1)):
        return False
    # a text without a name may come with the box of the whole page; a field shows what is in it, not what it is called
    if "name" not in under or under["kind"] in ("edit", "choice"):
        return True
    x, y, w, h = under["b"]
    here = letters("".join(ln["t"] for ln in lines if x <= ln["b"][0] + ln["b"][2] / 2 <= x + w and y <= ln["b"][1] + ln["b"][3] / 2 <= y + h and ln["b"][2] <= w * 1.2))
    name = letters(under.get("name", "") + under.get("text", ""))
    return len(here) < 5 or not name or sum(shared(here, name, 3)) >= len(here) * 0.4


LOOK_LINES, LOOK_CHARS = 150, 4000  # what one look sends at most (contract v26)
PICTURE_SIDE, PICTURE_MAX = 1280, 600_000  # the JPEG's longest side; its base64 length at most


def unit(v, size):
    """A pixel coordinate as 0-1000 of `size` (contract v26)."""
    return max(0, min(1000, round(v * 1000 / size))) if size else 0


def lines_of(found, w, h):
    """OCR lines as the contract's {t, b}, cleaned, within LOOK_LINES and LOOK_CHARS."""
    out, chars = [], 0
    for text, (x, y, bw, bh) in found:
        t = clean(masked(text), 300)
        if not t:
            continue
        chars += len(t)
        if chars > LOOK_CHARS or len(out) == LOOK_LINES:
            break
        out.append({"t": t, "b": [unit(x, w), unit(y, h), unit(bw, w), unit(bh, h)]})
    return out


def picture(w, h, pixels, side=PICTURE_SIDE, limit=PICTURE_MAX):
    """The BGRA picture as a base64 JPEG no wider than `side`, within `limit` characters (smaller and coarser until it fits)."""
    import base64
    import io

    from PIL import Image

    img = Image.frombuffer("RGBA", (w, h), bytes(pixels), "raw", "BGRA", 0, 1).convert("RGB")
    for q, s in ((70, side), (55, side), (50, side * 3 // 4), (45, side // 2)):
        im = img.copy()
        im.thumbnail((s, s))
        buf = io.BytesIO()
        im.save(buf, "JPEG", quality=q)
        b64 = base64.b64encode(buf.getvalue()).decode("ascii")
        if len(b64) <= limit:
            return b64
    return None


UIA_S = 1.5  # what Windows says of a window comes on top of its lines, and they take up to 2 s of LIMIT_S


def under(hwnd, pt, rect):
    """What the mouse points at (v32) as the contract's {kind, name?, text?, b}, or None. Denied on a password box."""
    try:
        got = within(lambda _: at(hwnd, pt), None, UIA_S)
    except pointer.Private:
        raise Denied("the mouse is on a password box")
    except Exception:  # noqa: BLE001 - too slow, or a program that answers nonsense: the lines still do
        return None
    x, y, w, h = got["rect"] if got and got["rect"] else rect
    said = {k: v for k in ("name", "text") if (v := clean(masked(got[k]), 200 if k == "name" else 600))} if got else {}
    return {"kind": got["kind"], **said, "b": [unit(x - rect[0], rect[2]), unit(y - rect[1], rect[3]), unit(w, rect[2]), unit(h, rect[3])]} if said else None


def at(hwnd, pt):
    api()["SetThreadDpiAwarenessContext"](-4)  # this thread's own, gone with it
    return pointer.under(pt.x, pt.y, hwnd)


def look(env):
    """The window under the mouse, else the one in front, for a question about it (v26): its OCR lines with boxes, the mouse
    when over it and what it points at (v32), and its picture unless PC_SCREEN_PICTURE=off. `_window` (its handle and rectangle) stays here: handle() keeps it for pc_draw."""
    hwnd, app, path, title = allowed(env, pointed)
    data = {"app": clean(app or ntpath.basename(path), 60), "title": clean(title, 200), "lines": []}
    if not hwnd:
        return {**data, "_window": (0, (0, 0, 0, 0))}
    if hung(hwnd):
        raise OSError("the window in front is not responding")
    no_bank(hwnd, path)
    a = api()
    old = a["SetThreadDpiAwarenessContext"](-4)  # per-monitor v2, as grab(): real pixels on every monitor
    try:
        r, pt = a["W"].RECT(), a["W"].POINT()
        a["GetWindowRect"](hwnd, a["byref"](r))
        got = a["GetCursorPos"](a["byref"](pt))
    finally:
        a["SetThreadDpiAwarenessContext"](old)
    rect = (r.left, r.top, r.right - r.left, r.bottom - r.top)
    found = under(hwnd, pt, rect) if got else None  # before any picture: it may be Denied
    shot = grab(hwnd)
    if shot:
        w, h, pixels = shot
        read = ocr_lines(w, h, pixels)
        data["lines"] = lines_of(read, w, h)
        if found and visible(found, data["lines"]):
            data["under"] = found
        # a card number or a password is in the picture as well
        if all(masked(t) == t for t, _ in read) and env.get("PC_SCREEN_PICTURE", "on").strip().lower() != "off":
            img = picture(w, h, pixels)
            if img:
                data["image"] = img
        del shot, pixels  # the picture lives only here and in the answer
    if got and rect[2] > 0 and rect[3] > 0 and r.left <= pt.x < r.right and r.top <= pt.y < r.bottom:
        data["cursor"] = [unit(pt.x - r.left, rect[2]), unit(pt.y - r.top, rect[3])]
    return {**data, "_window": (hwnd, rect)}


# Get-PhysicalDisk's health per drive letter, through the partition's disk number; one PowerShell (~4 s), at most 15 s
HEALTH_PS = "$h=@{}; Get-PhysicalDisk | % { $h[[string]$_.DeviceId]=[string]$_.HealthStatus }; Get-Partition | ? DriveLetter | % { '{0}={1}' -f $_.DriveLetter, $h[[string]$_.DiskNumber] }"
HEALTH = {"healthy": "ok", "warning": "warning", "unhealthy": "bad"}


def disk_health(run=subprocess.run):
    """{"C": "ok", ...}; {} when PowerShell or the Storage module is not there (every drive is then "unknown")."""
    try:
        out = run([windir(*POWERSHELL), "-NoProfile", "-NonInteractive", "-Command", HEALTH_PS], capture_output=True, text=True, timeout=15, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)).stdout or ""
    except (OSError, subprocess.SubprocessError):
        return {}
    return {line[0].upper(): HEALTH.get(line[2:].strip().lower(), "unknown") for line in out.splitlines() if len(line) > 2 and line[1] == "=" and line[0].isalpha()}


HEALTH_CACHE = {"at": None, "data": {}, "job": None}
HEALTH_LOCK = threading.Lock()


def health_now(wait=1.5, probe=None):
    """The last health seen, refreshed in the background when older than an hour: the PowerShell takes seconds, longer than
    the brain waits for an answer, and a disk's health does not change by the minute. Only the very first answer waits for
    it (`wait` s at most, then "unknown"); a failed refresh is not kept, so the next question tries again."""
    c = HEALTH_CACHE

    def refresh():
        data = (probe or disk_health)()
        if data:
            c.update(at=time.monotonic(), data=data)

    with HEALTH_LOCK:
        if (c["at"] is None or time.monotonic() - c["at"] > 3600) and not (c["job"] and c["job"].is_alive()):
            c["job"] = threading.Thread(target=refresh, daemon=True)
            c["job"].start()
        job = c["job"]
    if not c["data"] and wait:
        job.join(wait)
    return c["data"]


DRIVE_S = 2.0  # all drives are asked together; one that has not answered by then is left out of this answer
SLOW_S = 300  # and is not asked again for 5 minutes, so a dead network drive does not hold a new thread on every question
SLOW = {}  # root -> time.monotonic() until which it is skipped


def roots():
    """The drive roots Windows has letters for ("C:\\" ...)."""
    mask = api()["GetLogicalDrives"]()
    return [f"{chr(65 + i)}:\\" for i in range(26) if mask >> i & 1]


def drive(root):
    """(kind, label, total bytes, free bytes) of one drive, or None: a CD, a RAM disk, or a drive that is not ready.
    May block for long on a network drive whose server is gone: disks() never waits for it past DRIVE_S."""
    a = api()
    ct, byref = a["ctypes"], a["byref"]
    a["SetThreadErrorMode"](0x0001, None)  # SEM_FAILCRITICALERRORS: an empty card reader is skipped, never an "insert a disk" box
    kind = {2: "removable", 3: "fixed", 4: "network"}.get(a["GetDriveTypeW"](root))
    free, total = ct.c_ulonglong(), ct.c_ulonglong()
    if not kind or not a["GetDiskFreeSpaceExW"](root, byref(free), byref(total), None) or not total.value:
        return None
    label = ct.create_unicode_buffer(261)
    a["GetVolumeInformationW"](root, label, 261, None, None, None, None, 0)
    return kind, label.value, total.value, free.value


def disks(_env):
    health, found, now = health_now(), {}, time.monotonic()
    asked = [r for r in roots() if SLOW.get(r, 0) <= now]
    jobs = [(r, threading.Thread(target=lambda r=r: found.__setitem__(r, drive(r)), daemon=True)) for r in asked]
    for _, t in jobs:
        t.start()
    deadline = now + DRIVE_S
    out = []
    for r, t in jobs:
        t.join(max(0.0, deadline - time.monotonic()))
        if t.is_alive():
            SLOW[r] = time.monotonic() + SLOW_S
            continue
        if found.get(r):
            kind, label, total, free = found[r]
            out.append({"drive": r[:2], "label": clean(label, 40), "kind": kind, "total_gb": round(total / 2**30, 1), "free_gb": round(free / 2**30, 1), "health": health.get(r[0], "unknown")})
    return out


SPACE_WAIT_S = 5.0  # the answer waits this long for the walk, then sends what it has ("partial")
SPACE_WALK_S = 60.0  # the walk goes on in the background this long, for the next question
SPACE_KEEP_S = 300  # a finished walk is reused this long
SPACE_FILE_MIN = 2**30 // 10  # files at the drive's root shown from 0.1 GB (pagefile.sys, hiberfil.sys)
SPACE = {"walk": None}
SPACE_LOCK = threading.Lock()
NOT_HERE = 0x1000 | 0x40000 | 0x400000  # FILE_ATTRIBUTE_OFFLINE, RECALL_ON_OPEN, RECALL_ON_DATA_ACCESS: a OneDrive file in the cloud


class Walk:
    """The sizes of some folders, walked in turn one folder listing at a time, so each gets its share of the time. A folder
    that is itself one of them is left to its own walk, then added to its nearest walked parent. Never through a junction or
    a symlink; unreadable folders are skipped; files only in the cloud count nothing."""

    def __init__(self, drive, dirs, files=()):
        self.drive, self.files, self.started, self.ended = drive, list(files), time.monotonic(), None
        self.dirs, self.key = [], set()
        for d in map(os.path.normpath, dirs):  # one walk per folder, however its name is spelled
            if d.casefold() not in self.key:
                self.dirs.append(d)
                self.key.add(d.casefold())
        self.own = {d: 0 for d in self.dirs}
        self.todo = {d: [d] for d in self.dirs}
        self.done = threading.Event()

    def run(self, budget):
        end = time.monotonic() + budget
        try:
            while time.monotonic() < end:
                busy = [d for d in self.dirs if self.todo[d]]
                if not busy:
                    break
                for d in busy:
                    self.step(d)
        finally:
            self.ended = time.monotonic()
            self.done.set()

    def step(self, d):
        try:
            with os.scandir(self.todo[d].pop()) as entries:
                for e in entries:
                    try:
                        st = e.stat(follow_symlinks=False)
                        if e.is_symlink() or getattr(st, "st_reparse_tag", 0) in LINKS:
                            continue
                        if e.is_dir(follow_symlinks=False):
                            if e.path.casefold() not in self.key:
                                self.todo[d].append(e.path)
                        elif not getattr(st, "st_file_attributes", 0) & NOT_HERE:
                            self.own[d] += st.st_size
                    except OSError:
                        continue
        except OSError:  # no right to list it, or gone meanwhile
            pass

    def snapshot(self):
        partial = any(self.todo[d] for d in self.dirs)
        sizes = sorted(self.sizes().items(), key=lambda kv: (-kv[1], kv[0]))[:15]
        return {"drive": self.drive, "items": [{"path": clean(p, 120), "gb": round(b / 2**30, 2)} for p, b in sizes], "partial": partial}

    def sizes(self):
        """{path: bytes so far} of the folders and the files."""
        total = dict(self.own)
        by_key = {d.casefold(): d for d in self.dirs}
        for d in sorted(self.dirs, key=lambda p: -p.count(os.sep)):  # the deepest first, so each is added once, whole
            here, up = d, os.path.dirname(d)
            while up != here and up.casefold() not in by_key:
                here, up = up, os.path.dirname(up)
            if up != here:
                total[by_key[up.casefold()]] += total[d]
        return {**total, **dict(self.files)}


def space_targets(root, env, file_min=SPACE_FILE_MIN):
    """The folders to size on the drive `root`: its first level, the user's folder and its first level, and the folders that
    tend to swell; plus the big files at the root. Only real folders (no junction, no symlink) on that drive."""
    dirs, files = [], []

    def first_level(path):
        try:
            with os.scandir(path) as entries:
                for e in entries:
                    try:
                        st = e.stat(follow_symlinks=False)
                        if e.is_symlink() or getattr(st, "st_reparse_tag", 0) in LINKS:
                            continue
                        if e.is_dir(follow_symlinks=False):
                            dirs.append(e.path)
                        elif path == root and st.st_size >= file_min:
                            files.append((e.path, st.st_size))
                    except OSError:
                        continue
        except OSError:
            pass

    first_level(root)
    home, local, windows = env.get("USERPROFILE", ""), env.get("LOCALAPPDATA", ""), env.get("SystemRoot", "")
    if home:
        dirs.append(home)
        first_level(home)
    swell = [local, env.get("TEMP", ""), env.get("APPDATA", ""), home and os.path.join(home, "Downloads"),
             local and os.path.join(local, "Packages"), local and os.path.join(local, "Temp"),
             windows and os.path.join(windows, "Temp"), windows and os.path.join(windows, "SoftwareDistribution"), windows and os.path.join(windows, "WinSxS")]
    dirs += [d for d in swell if d]
    on_drive = os.path.normpath(root).casefold().rstrip(os.sep) + os.sep
    real = []
    for d in dirs:
        try:
            if os.path.isdir(d) and not os.path.islink(d) and getattr(os.lstat(d), "st_reparse_tag", 0) not in LINKS:
                d = os.path.realpath(d)  # the long name (TEMP may be C:\Users\JOHNSM~1\...), as the walks spell it
                if (d.casefold() + os.sep).startswith(on_drive):
                    real.append(d)
        except OSError:  # gone meanwhile, or not ours to look at
            continue
    return real, files


def own_volume(root):
    """Not a subst letter (Windows calls it fixed too): its root resolves to itself, not to a folder of another drive."""
    try:
        return os.path.realpath(root).rstrip("\\/").casefold() == root.rstrip("\\/").casefold()
    except OSError:
        return True


def fullest():
    """The root of the fixed drive with the least room left, in share of its size."""
    a = api()
    fixed = [r for r in roots() if a["GetDriveTypeW"](r) == 3 and own_volume(r)]  # DRIVE_FIXED: never a network drive that could hang
    sizes = [(r, drive(r)) for r in fixed]
    used = [(1 - d[3] / d[2], r) for r, d in sizes if d]
    if not used:
        raise OSError("no fixed drive")
    return max(used)[1]


def space(env, wait=SPACE_WAIT_S, keep=SPACE_KEEP_S, walk_s=SPACE_WALK_S, pick=None):
    """The biggest folders of the fullest fixed drive. A walk takes longer than one answer can wait: it goes on in the
    background and its sizes so far are sent ("partial"); a question a little later gets the same walk, further on."""
    with SPACE_LOCK:
        w = SPACE["walk"]
        if w is None or (w.done.is_set() and time.monotonic() - w.ended > keep):
            root = (pick or fullest)()
            w = Walk(root[:2], *space_targets(root, env))
            SPACE["walk"] = w
            threading.Thread(target=w.run, args=(walk_s,), daemon=True).start()
    w.done.wait(max(0.0, wait - (time.monotonic() - w.started)))
    return w.snapshot()


def system(_env, wait=0.2):  # the panel of "máy thế nào" waits for it
    a = api()
    W, byref = a["W"], a["byref"]

    def times():
        idle, kern, user = W.FILETIME(), W.FILETIME(), W.FILETIME()
        a["GetSystemTimes"](byref(idle), byref(kern), byref(user))
        n = lambda f: f.dwHighDateTime << 32 | f.dwLowDateTime  # noqa: E731
        return n(idle), n(kern) + n(user)  # kernel time includes idle time

    i1, t1 = times()
    time.sleep(wait)
    i2, t2 = times()
    m = a["MEM"]()
    m.dwLength = a["ctypes"].sizeof(m)
    a["GlobalMemoryStatusEx"](byref(m))
    out = {
        "cpu_pct": round(max(0.0, min(100.0, 100 * (1 - (i2 - i1) / (t2 - t1)))) if t2 > t1 else 0.0, 1),
        "mem_pct": round(100 * (m.total - m.avail) / m.total, 1) if m.total else 0.0,
        "uptime_h": round(a["GetTickCount64"]() / 3_600_000, 1),
    }
    p = a["POWER"]()
    if a["GetSystemPowerStatus"](byref(p)) and not p.flag & 128 and p.flag != 255 and p.pct <= 100:  # 128: no battery, 255: unknown
        out.update(battery_pct=p.pct, plugged=p.ac == 1)
    return out


PROBES = {"disks": disks, "apps": apps, "window": window, "screen": screen, "system": system, "space": space, "look": look}
