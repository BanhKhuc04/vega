"""Open an app or a web page on this PC, or press a media key, when the brain says so (brief 0031): `vega/system/pc_open`.

The brain only sends what the owner asked for directly (never from mail or web pages), and a page it does not know only after
the owner pressed Confirm; the broker lets only the brain write this topic (ACL). Here, on top of that: a retained or stale
order never runs, an app is a name of the fixed table below (never a path from the message), a page is https only, and
nothing runs off Windows (pc-agent also runs on the Pi 3).
"""

import json
import os
import sys
from datetime import datetime, timezone
from urllib.parse import urlsplit

TOPIC = "vega/system/pc_open"
MAX_AGE_S = 30
# name (same list as PC_APPS in packages/contract/src/system.ts) -> what Windows opens: a URI, or a program known to App Paths.
# PC_APP_<NAME> in pc-agent/.env overrides one, e.g. PC_APP_ZALO=C:\Users\me\AppData\Local\Programs\Zalo\Zalo.exe
APPS = {
    "chrome": "chrome.exe",
    "edge": "msedge.exe",
    "firefox": "firefox.exe",
    "spotify": "spotify:",
    "vscode": "vscode://",
    "notepad": "notepad.exe",
    "calculator": "calculator:",
    "explorer": "explorer.exe",
    "settings": "ms-settings:",
    "terminal": "wt.exe",
    "word": "winword.exe",
    "excel": "excel.exe",
    "zalo": "zalo:",
    "discord": "discord://",
    "steam": "steam://open/main",
}
# virtual-key codes of the media keys; a volume key is pressed 5 times (one press is 2 %)
KEYS = {"play_pause": (0xB3, 1), "next": (0xB0, 1), "prev": (0xB1, 1), "vol_up": (0xAF, 5), "vol_down": (0xAE, 5), "mute": (0xAD, 1)}


def safe_url(url):
    """https, a host with a dot, no user or password, no spaces or control characters, at most 500 characters."""
    if not isinstance(url, str) or len(url) > 500 or any(c.isspace() or ord(c) < 32 for c in url):
        return False
    try:
        u = urlsplit(url)
        return u.scheme == "https" and u.username is None and u.password is None and "." in (u.hostname or "")
    except ValueError:
        return False


def order_of(payload, retained, now=None):
    """(kind, value) to run, or (None, why it was dropped)."""
    if retained:
        return None, "retained"
    try:
        msg = json.loads(payload)
        ts = datetime.fromisoformat(msg["ts"].replace("Z", "+00:00"))
    except (ValueError, KeyError, TypeError, AttributeError):
        return None, "invalid"
    what = [k for k in ("app", "url", "key") if k in msg]
    if msg.get("v") != 1 or len(what) != 1:
        return None, "invalid"
    kind, value = what[0], msg[what[0]]
    if (kind == "app" and value not in APPS) or (kind == "key" and value not in KEYS) or (kind == "url" and not safe_url(value)):
        return None, "invalid"
    if ts.tzinfo is None or abs(((now or datetime.now(timezone.utc)) - ts).total_seconds()) > MAX_AGE_S:
        return None, "stale"
    return kind, value


def press(key):
    import ctypes

    vk, times = KEYS[key]
    for _ in range(times):
        ctypes.windll.user32.keybd_event(vk, 0, 0, 0)
        ctypes.windll.user32.keybd_event(vk, 0, 2, 0)  # KEYEVENTF_KEYUP


def handle(payload, retained, log, start=None, key=None, platform=sys.platform, env=os.environ):
    """Runs the order if it passes every check; returns (kind, value) run, or None."""
    kind, value = order_of(payload, retained)
    if not kind:
        log(f"[open] ignored an order on {TOPIC}: {value}")
        return None
    if platform != "win32":
        log(f"[open] ignored '{value}': only on Windows")
        return None
    log(f"[open] {kind} {value}")
    try:
        if kind == "key":
            (key or press)(value)
        else:
            (start or os.startfile)((env.get(f"PC_APP_{value.upper()}") or APPS[value]) if kind == "app" else value)
    except OSError as e:  # an app of the list that is not installed here
        log(f"[open] could not open {value}: {e}")
        return None
    return kind, value
