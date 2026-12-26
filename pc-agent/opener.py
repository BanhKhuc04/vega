"""Open an app or a web page on this PC, or press a media key, when the brain says so (brief 0031): `vega/system/pc_open`.

The brain only sends what the owner asked for directly (never from mail or web pages), and a page it does not know only after
the owner pressed Confirm; the broker lets only the brain write this topic (ACL). Here, on top of that: a retained or stale
order never runs, an app is a name of the fixed table below (never a path from the message), a page is https only, and
nothing runs off Windows (pc-agent also runs on the Pi 3).
v23 `start`: any installed program, found only by its name among the shortcuts of the two Start Menu folders; the name from
the message is compared with theirs, never used as a path or a command.
v28 `file`: the newest document of that name in Desktop, Documents, Downloads and the folders of PC_FILE_DIRS, by the same rule:
the name is only compared. Neither it nor a path goes to the log or back to the brain.
An order with an `id` gets an answer on `vega/system/pc_open/result` (contract v17), from Windows only: opened, or a fixed reason.
"""

import json
import ntpath
import os
import re
import struct
import subprocess
import sys
import threading
import time
import unicodedata
from collections import deque
from datetime import datetime, timezone
from urllib.parse import urlsplit

import game

TOPIC = "vega/system/pc_open"
RESULT_TOPIC = "vega/system/pc_open/result"
ORDER_ID = re.compile(r"[\w.-]{1,64}", re.ASCII)
MAX_AGE_S = 30
# name (same list as PC_APPS in packages/contract/src/system.ts) -> what Windows opens: a URI, or a program known to App Paths.
def windir(*parts, env=os.environ):
    """A program of Windows by its full path. By a bare name, CreateProcess and ShellExecute look in python.exe's folder and
    the current one before System32, so a planted powershell.exe there would run instead."""
    return ntpath.join(env.get("SystemRoot") or r"C:\Windows", *parts)


POWERSHELL = ("System32", "WindowsPowerShell", "v1.0", "powershell.exe")

# PC_APP_<NAME> in pc-agent/.env overrides one, e.g. PC_APP_ZALO=C:\Users\me\AppData\Local\Programs\Zalo\Zalo.exe
APPS = {
    "chrome": "chrome.exe",
    "edge": "msedge.exe",
    "firefox": "firefox.exe",
    "spotify": "spotify:",
    "vscode": "vscode://",
    "notepad": windir("System32", "notepad.exe"),
    "calculator": "calculator:",
    "explorer": windir("explorer.exe"),
    "settings": "ms-settings:",
    "terminal": "wt.exe",
    "word": "winword.exe",
    "excel": "excel.exe",
    "zalo": "zalo:",
    "discord": "discord://",
    "steam": "steam://open/main",
}
# virtual-key codes of the media keys; a volume key is pressed 5 times (one press is 2 %)
# a Start Menu name with one of these (accents out) is an uninstaller, never started
UNINSTALL = ("uninstall", "uninst", "remove", "go cai dat", "go bo", "deinstall")
# Start Menu folders of system tools (services, disk tools, registry...): never searched, nor their own shortcuts
SKIP_DIRS = {"administrative tools", "windows administrative tools", "windows tools", "system tools", "windows system"}
# v28: the documents a `file` order may open. Never a program, shortcut, page or macro file, nor one that a second ending names
FILE_TYPES = {"pdf", "docx", "xlsx", "pptx", "txt", "md", "csv", "png", "jpg"}
RUNS = re.compile(r"\.(?:exe|com|bat|cmd|ps\w*|vb\w?|js\w?|ws\w|hta|html?|chm|scr|pif|cpl|ms[cip]|reg|lnk|url|jar|py\w?|sh|xll|xlsb|(?:do[ct]|xl[ast]|p[op]t|pp[as])m)\s*", re.I)
# "User Shell Folders" of Explorer, right also when OneDrive or the owner moved them -> their place otherwise
FILE_DIRS = {"Desktop": "Desktop", "Personal": "Documents", "{374DE290-123F-4565-9164-39C4925E467B}": "Downloads"}
FILES_MAX = 50_000  # files and folders looked at for one order
FILES_S = 3  # the brain waits 8 s (PC_FILE_MS)
LINKS = (0xA0000003, 0xA000000C)  # IO_REPARSE_TAG_MOUNT_POINT (a junction), IO_REPARSE_TAG_SYMLINK
KEYS = {"play_pause": (0xB3, 1), "next": (0xB0, 1), "prev": (0xB1, 1), "vol_up": (0xAF, 5), "vol_down": (0xAE, 5), "mute": (0xAD, 1), "stop": (0xB2, 1)}


def start_name(name):
    """The contract's START_NAME ^[\\p{L}\\p{N} ._+&'-]{2,60}$ (code points, as a /u regex counts them)."""
    return isinstance(name, str) and 2 <= len(name) <= 60 and all(unicodedata.category(c)[0] in "LN" or c in " ._+&'-" for c in name)


def plain(s):
    """Case and accents out, so "zalo", "Zalô" and "ZALO" are one name (đ has no accent to strip: it becomes d by hand)."""
    s = unicodedata.normalize("NFD", s.casefold().replace("đ", "d"))
    return " ".join("".join(c for c in s if unicodedata.category(c) != "Mn").split())


def start_menus(env=os.environ):
    return [os.path.join(env[k], "Microsoft", "Windows", "Start Menu", "Programs") for k in ("APPDATA", "PROGRAMDATA") if env.get(k)]


def lnk_target(path):
    """The local file a .lnk points to, from its LinkInfo (MS-SHLLINK 2.3), or None when it has none (a Store app, an
    advertised Office shortcut, a network path) or cannot be read. Only read, never followed or run."""
    try:
        with open(path, "rb") as f:
            data = f.read(1 << 16)
        size, flags = struct.unpack_from("<I", data, 0)[0], struct.unpack_from("<I", data, 0x14)[0]
        if size != 0x4C or not flags & 0x2:  # HasLinkInfo
            return None
        at = 0x4C + (2 + struct.unpack_from("<H", data, 0x4C)[0] if flags & 0x1 else 0)  # skip the LinkTargetIDList
        hsize, info, _vol, base, _net, suffix = struct.unpack_from("<6I", data, at + 4)
        if not info & 0x1:  # VolumeIDAndLocalBasePath
            return None
        if hsize >= 0x24:
            ubase, usuffix = struct.unpack_from("<2I", data, at + 0x1C)
            return wide(data, at + ubase) + wide(data, at + usuffix)
        code = "mbcs" if sys.platform == "win32" else "latin-1"
        return narrow(data, at + base).decode(code, "replace") + narrow(data, at + suffix).decode(code, "replace")
    except (OSError, struct.error, IndexError, ValueError):  # ValueError: a path with no end (a damaged file)
        return None


def narrow(data, at):
    return data[at:data.index(b"\0", at)]


def wide(data, at):
    end = at
    while data[end:end + 2] != b"\0\0":
        end += 2
        if end >= len(data):
            raise IndexError("no end")
    return data[at:end].decode("utf-16-le")


def pick(name, items):
    """The value of the item named `name` (case and accents ignored); else, for a name of 3 letters or more, of the one item
    whose name starts with it, if exactly one name does (several: None, never a guess: "s" must not open Services).
    `items` are (name, value) in order of preference: the first of two with one name wins."""
    want = plain(name)
    if not want:
        return None
    named = [(plain(n), v) for n, v in items]
    exact = [v for n, v in named if n == want]
    if exact:
        return exact[0]
    if len(want) < 3:
        return None
    starts = {n for n, _ in named if n.startswith(want)}
    return next(v for n, v in named if n in starts) if len(starts) == 1 else None


def skipped(name):
    n = plain(name)
    return n in SKIP_DIRS or any(w in n for w in UNINSTALL)


def shortcut(name, menus):
    """The Start Menu .lnk for `name` by pick()'s rule."""
    return pick(name, shortcuts(menus))


def shortcuts(menus):
    """(name, path) of the Start Menu .lnk files, in order of preference. Never in a system-tools folder, never an
    uninstaller, never one whose program is gone (Windows would show a "Problem with Shortcut" box): of two with one name,
    the one that still works, then the user's own folder."""
    items = []
    for i, menu in enumerate(menus):
        for root, dirs, files in os.walk(menu):
            dirs[:] = [d for d in dirs if plain(d) not in SKIP_DIRS]
            for f in files:
                if f.lower().endswith(".lnk") and not skipped(f[:-4]):
                    path = os.path.join(root, f)
                    items.append(((i, path.count(os.sep), path), f[:-4], path))
    return [(n, p) for _, n, p in sorted(items) if alive(p)]


def alive(lnk):
    """False only when the shortcut's program is known to be gone (a shortcut without LinkInfo cannot be checked)."""
    target = lnk_target(lnk)
    return target is None or os.path.exists(target)


# a packaged (Store) app's ID: Name_PublisherHash!App, e.g. Microsoft.WindowsNotepad_8wekyb3d8bbwe!App; never a path
APP_ID = re.compile(r"[A-Za-z0-9.-]{1,100}_[a-z0-9]{13}![A-Za-z0-9._-]{1,100}", re.ASCII)
STORE_PS = "[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-StartApps | % { $_.Name + [char]9 + $_.AppID }"
STORE_CACHE = {"at": None, "apps": [], "tried": None}  # at: when the list last came; tried: when PowerShell was last run
STORE_FETCH = threading.Lock()  # one Get-StartApps at a time


def fetch_store(run, limit):
    """Runs Get-StartApps once (no console, `limit` s at most) and keeps its list if it gave one; a failure keeps the old list."""
    try:
        out = run([windir(*POWERSHELL), "-NoProfile", "-NonInteractive", "-Command", STORE_PS], capture_output=True, timeout=limit, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)).stdout
    except (OSError, subprocess.SubprocessError):
        out = b""
    apps = [(n.strip(), a.strip()) for n, _, a in (line.partition("\t") for line in (out or b"").decode("utf-8", "replace").splitlines()) if APP_ID.fullmatch(a.strip())]
    now = time.monotonic()
    STORE_CACHE["tried"] = now
    if apps:
        STORE_CACHE.update(at=now, apps=apps)


BACKGROUND_S = 30  # a cold PowerShell (right after logon) took 8-15 s here; nobody waits for these


def fetch_in_background(run):
    try:
        fetch_store(run, BACKGROUND_S)
    finally:
        STORE_FETCH.release()


def warm_store(run=subprocess.run):
    """The first list, when the agent connects."""
    with STORE_FETCH:
        fetch_store(run, BACKGROUND_S)


def store_apps(run=subprocess.run, ttl=600, early=120, retry=60, wait=4):
    """(name, AppID) of the Store apps of the Start menu (Windows 11's Notepad, Calculator, Photos have no .lnk), from
    Get-StartApps (~2 s). Only packaged-app IDs: never a path or a command. A start order only reads the list: it is renewed
    in the background from 2 minutes before it is 10 minutes old, and an old list is kept while PowerShell fails. Only the
    very first call, with no list yet, waits for PowerShell (`wait` s at most, also for the fetch begun at connect), and
    after a failure not again for a minute."""
    c, now = STORE_CACHE, time.monotonic()
    tried_long_ago = c["tried"] is None or now - c["tried"] >= retry
    if c["at"] is None:
        if tried_long_ago and STORE_FETCH.acquire(blocking=False):
            try:
                if c["at"] is None:
                    fetch_store(run, wait)
            finally:
                STORE_FETCH.release()
        elif STORE_FETCH.acquire(timeout=wait):  # one is running (the one at connect): its list, if it comes in time
            STORE_FETCH.release()
    elif now - c["at"] >= ttl - early and tried_long_ago and STORE_FETCH.acquire(blocking=False):
        try:
            threading.Thread(target=fetch_in_background, args=(run,), daemon=True).start()  # it releases STORE_FETCH
        except RuntimeError:  # no thread to be had: the next call tries again
            STORE_FETCH.release()
    return c["apps"]


def open_store(app_id, spawn=subprocess.Popen, env=os.environ):
    """Explorer opens the Store app as the Start menu would; an argument list, no shell, and an ID of the strict form only."""
    if not APP_ID.fullmatch(app_id):
        raise ValueError("not a Store app ID")
    spawn([windir("explorer.exe", env=env), "shell:AppsFolder\\" + app_id], creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))


def words(name):
    """"BaoCao_Lab3" and "báo cáo lab 3" are the same words: accents out, a new one at a capital, a digit or a sign."""
    name = unicodedata.normalize("NFC", name)
    apart = "".join((" " if (a.islower() and b.isupper()) or a.isdigit() != b.isdigit() else "") + b for a, b in zip(" " + name, name))
    return re.findall(r"[^\W_]+", plain(apart))


def names(want, name):
    """Whether the file `name` is a document whose name has the words `want` (joined) next to each other, whole ones only:
    "lab" is in "Lab 1.pdf", not in "label.pdf". The ending may be said after them."""
    stem, ext = os.path.splitext(name)
    ext = ext[1:].lower()
    if ext not in FILE_TYPES or RUNS.fullmatch(os.path.splitext(stem)[1]):  # "report.exe.pdf"
        return False
    parts = words(stem)
    return any("".join((parts + [ext])[i:j]) == want for i in range(len(parts)) for j in range(i + 1, len(parts) + 2))


def file_dirs(env=os.environ):
    """The folders a `file` order looks in, full paths on a drive only (a share that does not answer would hold the search)."""
    import winreg

    dirs = []
    for value, name in FILE_DIRS.items():
        try:
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders") as k:
                dirs.append(os.path.expandvars(str(winreg.QueryValueEx(k, value)[0])))
        except OSError:
            dirs.append(ntpath.join(env.get("USERPROFILE", ""), name))
    dirs += [d.strip().strip('"') for d in env.get("PC_FILE_DIRS", "").split(";")]
    return [d for d in dirs if re.match(r"[A-Za-z]:[\\/]", d)]


def find_file(name, folders, log=lambda _: None, clock=time.monotonic):
    """The real path of the most recently changed document named so in `folders` or below, or None. Folders near the top
    come first; past FILES_MAX or FILES_S the newest found so far is taken. Never through a link or a junction, and the real
    path is checked again at the end."""
    want = "".join(words(name))
    if len(want) < 2:
        return None
    roots = [os.path.realpath(d) for d in folders]
    todo, hits, seen, until = deque(roots), [], 0, clock() + FILES_S
    while todo:
        try:
            with os.scandir(todo.popleft()) as entries:
                for e in entries:
                    seen += 1
                    if seen > FILES_MAX or clock() > until:
                        log("[open] too many files: not all of them were looked at")
                        todo.clear()
                        break
                    if e.name.startswith((".", "$", "~$")) or e.name == "node_modules":  # "~$x.docx": Word's lock beside an open file
                        continue
                    try:
                        st = e.stat(follow_symlinks=False)
                        if e.is_symlink() or getattr(st, "st_reparse_tag", 0) in LINKS:
                            continue
                        if e.is_dir(follow_symlinks=False):
                            todo.append(e.path)
                        elif e.is_file(follow_symlinks=False) and names(want, e.name):
                            hits.append((st.st_mtime, e.path))
                    except OSError:
                        continue
        except OSError:  # gone, or not ours to look at
            continue
    for _, path in sorted(hits, reverse=True):
        real = os.path.realpath(path)
        if names(want, os.path.basename(real)) and any(inside(real, r) for r in roots):
            return real
    return None


def inside(path, folder):
    try:
        return os.path.normcase(os.path.commonpath([path, folder])) == os.path.normcase(folder)
    except ValueError:  # another drive
        return False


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
    except (ValueError, KeyError, TypeError, AttributeError, RecursionError):  # RecursionError: "[[[[..." too deep to parse
        return None, "invalid"
    what = [k for k in ("app", "url", "key", "start", "file") if k in msg]
    if msg.get("v") != 1 or len(what) != 1:
        return None, "invalid"
    kind, value = what[0], msg[what[0]]
    # a JSON list or object is unhashable: `in` would raise TypeError outside any try
    if not isinstance(value, str) or (kind == "app" and value not in APPS) or (kind == "key" and value not in KEYS) or (kind == "url" and not safe_url(value)) or (kind in ("start", "file") and not start_name(value)):
        return None, "invalid"
    if ts.tzinfo is None or abs(((now or datetime.now(timezone.utc)) - ts).total_seconds()) > MAX_AGE_S:
        return None, "stale"
    return kind, value


def order_id(payload):
    """The order's `id` if it is a valid one, else None (then nobody waits for an answer)."""
    try:
        oid = json.loads(payload).get("id")
    except (ValueError, AttributeError, RecursionError):
        return None
    return oid if isinstance(oid, str) and ORDER_ID.fullmatch(oid) else None


SCHEME = re.compile(r"([a-z][a-z0-9+.-]+):", re.I)  # 2+ letters: "C:\..." is a path


def bare(target):
    """A program by its name alone ("chrome.exe"): neither a URI nor a path."""
    return not SCHEME.match(target) and "\\" not in target and "/" not in target


def program(name, env=os.environ):
    """The full path of a program named in APPS, looked up as Windows would minus the current folder: a folder of PATH written
    as a full path (wt.exe: its alias in WindowsApps), then App Paths (HKCU, HKLM). Never the current folder nor a relative
    one, where Windows would look first for a bare name. None if none."""
    import winreg

    key = r"Software\Microsoft\Windows\CurrentVersion\App Paths" + "\\" + name
    found = [ntpath.join(d.strip().strip('"'), name) for d in env.get("PATH", "").split(";")]
    for root in (winreg.HKEY_CURRENT_USER, winreg.HKEY_LOCAL_MACHINE):
        try:
            with winreg.OpenKey(root, key) as k:
                found.append(os.path.expandvars(str(winreg.QueryValueEx(k, None)[0]).strip().strip('"')))
        except OSError:
            pass
    return next((p for p in found if ntpath.splitdrive(p)[0] and ntpath.isabs(p) and os.path.isfile(p)), None)


def installed(target):
    """Is there something Windows can open for this target? Asked first so a missing app is an answer, not a Windows error
    or Store dialog. A URI ("zalo:") needs its scheme registered (UWP apps too); a path must exist; a bare name is never
    opened (program() turns it into a path first)."""
    import winreg

    m = SCHEME.match(target)
    if not m:
        return not bare(target) and os.path.exists(target)
    keys = [(winreg.HKEY_CLASSES_ROOT, m.group(1), "URL Protocol")]
    for root, key, value in keys:
        try:
            with winreg.OpenKey(root, key) as k:
                if value:
                    winreg.QueryValueEx(k, value)
                return True
        except OSError:
            pass
    return False


def press(key):
    import ctypes

    vk, times = KEYS[key]
    for _ in range(times):
        ctypes.windll.user32.keybd_event(vk, 0, 0, 0)
        ctypes.windll.user32.keybd_event(vk, 0, 2, 0)  # KEYEVENTF_KEYUP


def handle(payload, retained, log, start=None, key=None, platform=sys.platform, env=os.environ, reply=None, found=None, menus=None, store=None, launch=None, where=None, folders=None, updating=None, stopped=None):
    """Runs the order if it passes every check; returns (kind, value) run, or None. On Windows, an order with an `id` is
    answered with reply(id, error): error None (opened) or not_installed / not_found / updating / stopped / failed / stale / invalid. Never a retained one,
    and never off Windows: the Pi 3's agent sees the same orders and must not answer for the PC. v33: a page with `after` waits in
    stopped(id of a command) until the answer to it is read; True, the owner stopped VEGAS: it is not opened."""
    oid = order_id(payload) if platform == "win32" and not retained else None

    def answer(error=None):
        if reply and oid:
            reply(oid, error)

    kind, value = order_of(payload, retained)
    if not kind:
        log(f"[open] ignored an order on {TOPIC}: {value}")
        answer(value if value in ("stale", "invalid") else None)
        return None
    shown = "a document" if kind == "file" else value  # its name is the owner's: never logged
    if platform != "win32":
        log(f"[open] ignored '{shown}': only on Windows")
        return None
    log(f"[open] {kind} {shown}")
    target = (env.get(f"PC_APP_{value.upper()}") or APPS[value]) if kind == "app" else value
    app_id = None
    after = json.loads(payload).get("after") if kind == "url" else None
    if stopped and isinstance(after, str) and stopped(after):
        log("[open] not opened: the owner stopped VEGAS")
        answer("stopped")
        return None
    if kind == "start":
        items = [(n, ("lnk", p)) for n, p in shortcuts(start_menus(env) if menus is None else menus)]
        if not any(plain(n) == plain(value) for n, _ in items):  # no .lnk of that whole name: the Store apps join, by one rule
            items += [(n, ("app", a)) for n, a in (store or store_apps)() if APP_ID.fullmatch(a) and not skipped(n)]
        how, hit = pick(value, items) or (None, None)
        target, app_id = (hit, None) if how == "lnk" else (None, hit)
        if not target and not app_id:
            log(f"[open] no Start Menu shortcut or Store app named '{value}'")
            answer("not_installed")
            return None
    if kind == "file":
        target = find_file(value, file_dirs(env) if folders is None else folders, log)
        if not target:
            log("[open] no document of that name")
            answer("not_found")
            return None
    if kind == "app" and bare(target):  # chrome.exe -> its full path, so no chrome.exe of the current folder is run
        target = (where or program)(target) or target
    if kind == "app" and (bare(target) or not (found or installed)(target)):
        log(f"[open] {value} is not installed here ({target}); PC_APP_{value.upper()} in .env points it elsewhere")
        answer("not_installed")
        return None
    ollama = kind == "start" and plain(value) == "ollama"
    if ollama and (updating or game.ollama_updating)():  # it comes back by itself; a second start would meet a half-installed one
        log("[open] Ollama is updating itself: not started")
        answer("updating")
        return None
    try:
        if kind == "key":
            (key or press)(value)
        elif app_id:
            (launch or open_store)(app_id)
        else:
            if ollama:
                os.environ["OLLAMA_HOST"] = "127.0.0.1:11434"  # it inherits ours: it has no password, so this PC only
            (start or os.startfile)(target)
    except OSError as e:
        log(f"[open] could not open {shown}: {type(e).__name__ if kind == 'file' else e}")  # the error has the path in it
        answer(("not_found" if kind == "file" else "not_installed") if isinstance(e, FileNotFoundError) else "failed")
        return None
    answer()
    return kind, value
