"""Close an app and set the volume when the brain says so (contract v24): `vega/system/pc_close` and `vega/system/pc_volume`.

Like pc_open: a retained or stale order (a replay) never runs, every payload is strict, and only the agent on Windows answers
(the Pi 3 runs pc-agent too). Closing is the polite way only, WM_CLOSE to the app's windows on screen, as the X button does:
an unsaved document still asks. A process is never terminated, and never one of Windows' own nor the agent itself.
"""

import functools
import json
import ntpath
import os
import sys
import threading
from datetime import datetime, timezone

import query
from opener import APPS, MAX_AGE_S, SCHEME, order_id, plain, start_name

CLOSE_TOPIC = "vega/system/pc_close"
CLOSE_RESULT = "vega/system/pc_close/result"
VOLUME_TOPIC = "vega/system/pc_volume"
VOLUME_RESULT = "vega/system/pc_volume/result"
LIMIT_S = 4.0  # the brain waits 5 s for pc_close/result
VOLUME_LIMIT_S = 2.5  # and 3 s for pc_volume/result: a hung Core Audio answers failed before it gives up
RUNNING = threading.BoundedSemaphore(4)  # orders of their own, never refused because questions (space: 5 s) are running
# Windows' own programs (the stem of the exe, lower case): their windows are never closed, whatever name they go by
SYSTEM = {"explorer", "dwm", "winlogon", "csrss", "lsass", "services", "svchost", "smss", "wininit", "fontdrvhost", "sihost",
          "taskhostw", "ctfmon", "searchhost", "searchapp", "searchui", "startmenuexperiencehost", "shellexperiencehost",
          "textinputhost", "applicationframehost", "lockapp", "logonui", "conhost", "runtimebroker", "dllhost", "audiodg",
          "spoolsv", "registry", "system", "securityhealthsystray", "systemsettingsbroker", "shellhost", "widgets"}
# a console or a terminal stops what runs in it at once on WM_CLOSE, never asking (the agent itself, if run in one): denied
CONSOLE_CLASSES = {"ConsoleWindowClass", "CASCADIA_HOSTING_WINDOW_CLASS", "PseudoConsoleWindow"}
CONSOLE_EXES = {"windowsterminal", "openconsole", "cmd", "powershell", "pwsh", "wsl", "bash"}
SYSTEM_NAMES = SYSTEM | {"file explorer", "windows explorer", "desktop window manager", "windows shell experience host",
                         "windows start experience host", "client server runtime process", "local security authority process"}


def order_of(payload, retained, fields, now=None, may=None):
    """(field, value) of a strict {v, ts, id, <one field>} order, or (None, why it was dropped). `fields` maps each field
    the order may carry to the check of its value; `may`, one that may come with it, to a check of both values."""
    if retained:
        return None, "retained"
    try:
        msg = json.loads(payload)
        if not isinstance(msg, dict):
            return None, "invalid"
        ts = query.ts_of(msg.get("ts"))
    except (ValueError, TypeError, RecursionError):  # RecursionError: JSON nested deeper than Python parses
        return None, "invalid"
    named = [f for f in fields if f in msg]
    if len(named) != 1 or set(msg) - set(may or ()) != {"v", "ts", "id", named[0]} or type(msg["v"]) is not int or msg["v"] != 1 or order_id(payload) is None:
        return None, "invalid"
    field, value = named[0], msg[named[0]]
    if not fields[field](value) or not all(ok(msg[f], value) for f, ok in (may or {}).items() if f in msg):
        return None, "invalid"
    if ts.tzinfo is None or abs(((now or datetime.now(timezone.utc)) - ts).total_seconds()) > MAX_AGE_S:
        return None, "stale"
    return field, value


def level_ok(v):
    """0-100, a whole number (JSON 50.0 is one too); never true/false, which Python counts as 1/0."""
    return type(v) in (int, float) and v == v and 0 <= v <= 100 and float(v).is_integer()


CLOSE_FIELDS = {"app": start_name}
VOLUME_FIELDS = {"level": level_ok, "mute": lambda v: type(v) is bool}


class Answer(Exception):
    """An answer that is not ok: not_running, denied."""


def run(payload, retained, log, reply, fields, act, name, platform=None, limit=LIMIT_S):
    """The shared path of both topics: check, answer stale/invalid, run act(value) off this thread for at most `limit`
    seconds, answer ok / not_running / denied / failed. Returns the value acted on, or None."""
    if (platform or sys.platform) != "win32":
        return None
    oid = None if retained else order_id(payload)
    field, value = order_of(payload, retained, fields)
    if not field:
        log(f"[{name}] ignored an order: {value}")
        if oid and value in ("stale", "invalid"):
            reply(oid, value)
        return None
    try:
        query.within(lambda _env: act(field, value), None, limit, RUNNING)
    except Answer as e:
        log(f"[{name}] {value}: {e}")
        reply(oid, str(e))
        return None
    except Exception as e:  # noqa: BLE001 - any Windows failure is a "failed" answer, never a silent brain
        log(f"[{name}] {value} failed: {type(e).__name__}: {e}")
        reply(oid, "failed")
        return None
    log(f"[{name}] {field} {value}")
    reply(oid, None)
    return value


# ---- pc_close


def friendly(path):
    """The name `apps` gives a program ("Google Chrome"), so the brain can close what it was told is open."""
    return query.clean(query.app_name(path), 60) or query.clean(ntpath.basename(path), 60)


# the exe that runs for each PC_APPS key that opener.APPS opens by a URI or an alias (the others: the stem of their exe
# there); a Store app by the exe behind ApplicationFrameHost
EXES = {"spotify": ("spotify",), "vscode": ("code",), "calculator": ("calculatorapp", "calculator"), "settings": ("systemsettings",),
        "terminal": ("windowsterminal",), "zalo": ("zalo",), "discord": ("discord",), "steam": ("steam",)}


def names_of(name, env=os.environ):
    """The names the app `name` may go by: itself and, for a key of PC_APPS (the brain sends "edge", "word"...), its exes."""
    want, key = {plain(name)}, plain(name)
    if key in APPS:
        target = env.get(f"PC_APP_{key.upper()}") or APPS[key]
        if not SCHEME.match(target):  # a path or an exe name: its stem
            want.add(plain(ntpath.splitext(ntpath.basename(target))[0]))
        want.update(EXES.get(key, ()))
    return want


def matching(name, found=None):
    """[(window, pid, exe stem)] of the windows on screen of the app called `name` (its friendly name or its exe, whole,
    case and accents ignored; a PC_APPS key by its exe)."""
    want, out = names_of(name), []
    for h in (found or query.windows)():
        try:
            pid = query.app_pid(h)
            path = query.exe_of(pid)
            stem = ntpath.splitext(ntpath.basename(path))[0]
            if path and want & {plain(friendly(path)), plain(stem)}:
                out.append((h, pid, stem.lower()))
        except Exception:  # noqa: BLE001 - a window gone meanwhile
            continue
    return out


def class_of(h):
    import ctypes

    buf = ctypes.create_unicode_buffer(256)
    query.api()["GetClassNameW"](h, buf, 256)
    return buf.value


@functools.cache
def post():
    import ctypes
    from ctypes import wintypes as W

    u = ctypes.WinDLL("user32", use_last_error=True)
    f = u.PostMessageW
    f.restype, f.argtypes = W.BOOL, (W.HWND, W.UINT, W.WPARAM, W.LPARAM)
    return f


def close_app(name, found=None, send=None, me=None):
    """Asks each window of the app to close (WM_CLOSE, posted: a hung app cannot hold the agent). Never a process killed."""
    if plain(name) in SYSTEM_NAMES:
        raise Answer("denied")
    wins = matching(name, found)
    if not wins:
        raise Answer("not_running")
    if any(pid == (me or os.getpid()) or stem in SYSTEM or stem in CONSOLE_EXES or class_of(h) in CONSOLE_CLASSES for h, pid, stem in wins):
        raise Answer("denied")
    sent = [bool((send or post())(h, 0x0010, 0, 0)) for h, _, _ in wins]  # WM_CLOSE
    if not any(sent):  # e.g. an app run as administrator: Windows lets no ordinary program post to it
        raise OSError("no window took the message")
    return len(wins)


def handle_close(payload, retained, log, reply, platform=None, close=None):
    return run(payload, retained, log, reply, CLOSE_FIELDS, lambda _f, v: (close or close_app)(v), "close", platform)


# ---- pc_volume, through Windows Core Audio (IAudioEndpointVolume), by ctypes COM: no extra package

CLSID_ENUMERATOR = "BCDE0395-E52F-467C-8E3D-C4579291692E"
IID_ENUMERATOR = "A95664D2-9614-4F35-A746-DE8DB63617E6"
IID_ENDPOINT_VOLUME = "5CDF2C82-841E-4546-9722-0CF74078229A"


def endpoint(act, iid=IID_ENDPOINT_VOLUME, mics=False):
    """act(call, volume) with the default speakers' IAudioEndpointVolume (or their `iid`), COM set up and released in this thread.
    `mics`: with each microphone's instead, one after the other; none of them is opened."""
    import ctypes
    import uuid
    from ctypes import POINTER, byref, c_void_p

    class GUID(ctypes.Structure):
        _fields_ = [("bytes", ctypes.c_ubyte * 16)]

    def guid(s):
        return GUID.from_buffer_copy(uuid.UUID(s).bytes_le)

    def call(obj, index, argtypes, *args):  # obj->lpVtbl[index](obj, ...); a failed HRESULT raises OSError
        vtbl = ctypes.cast(obj, POINTER(POINTER(c_void_p)))[0]
        return ctypes.WINFUNCTYPE(ctypes.HRESULT, c_void_p, *argtypes)(vtbl[index])(obj, *args)

    def release(obj):
        if obj.value:
            vtbl = ctypes.cast(obj, POINTER(POINTER(c_void_p)))[0]
            ctypes.WINFUNCTYPE(ctypes.c_ulong, c_void_p)(vtbl[2])(obj)

    call.guid, call.release = guid, release  # duck.py goes further from here
    ole = ctypes.OleDLL("ole32")
    ole.CoInitializeEx.argtypes, ole.CoCreateInstance.argtypes = (c_void_p, ctypes.c_ulong), (POINTER(GUID), c_void_p, ctypes.c_ulong, POINTER(GUID), POINTER(c_void_p))
    ole.CoUninitialize.restype, ole.CoUninitialize.argtypes = None, ()
    ole.CoInitializeEx(None, 0)  # COINIT_MULTITHREADED, this thread only
    enum, found = c_void_p(), c_void_p()

    def use(get, *args):
        dev, vol = c_void_p(), c_void_p()
        try:
            get(*args, byref(dev))
            call(dev, 3, (POINTER(GUID), ctypes.c_ulong, c_void_p, POINTER(c_void_p)), byref(guid(iid)), 0x17, None, byref(vol))  # Activate
            return act(call, vol)
        finally:
            release(vol)
            release(dev)

    try:
        ole.CoCreateInstance(byref(guid(CLSID_ENUMERATOR)), None, 0x17, byref(guid(IID_ENUMERATOR)), byref(enum))  # CLSCTX_ALL
        if not mics:
            return use(call, enum, 4, (ctypes.c_int, ctypes.c_int, POINTER(c_void_p)), 0, 1)  # GetDefaultAudioEndpoint(eRender, eMultimedia)
        call(enum, 3, (ctypes.c_int, ctypes.c_ulong, POINTER(c_void_p)), 1, 1, byref(found))  # EnumAudioEndpoints(eCapture, ACTIVE)
        n = ctypes.c_uint()
        call(found, 3, (POINTER(ctypes.c_uint),), byref(n))  # GetCount
        for i in range(n.value):
            use(call, found, 4, (ctypes.c_uint, POINTER(c_void_p)), i)  # Item
    finally:
        release(found)
        release(enum)
        ole.CoUninitialize()


def volume(level=None, mute=None):
    """Sets the master volume (0-100) or mute, if given; returns (level, muted) as they are then."""
    import ctypes
    from ctypes import POINTER, byref, c_void_p

    def act(call, vol):
        if level is not None:
            call(vol, 7, (ctypes.c_float, c_void_p), level / 100, None)  # SetMasterVolumeLevelScalar
        if mute is not None:
            call(vol, 14, (ctypes.c_int, c_void_p), bool(mute), None)  # SetMute
        now, muted = ctypes.c_float(), ctypes.c_int()
        call(vol, 9, (POINTER(ctypes.c_float),), byref(now))  # GetMasterVolumeLevelScalar
        call(vol, 15, (POINTER(ctypes.c_int),), byref(muted))  # GetMute
        return round(now.value * 100), bool(muted.value)

    return endpoint(act)


def handle_volume(payload, retained, log, reply, platform=None, set_volume=None):
    return run(payload, retained, log, reply, VOLUME_FIELDS, lambda f, v: (set_volume or volume)(**{f: int(v) if f == "level" else v}), "volume", platform, VOLUME_LIMIT_S)
