"""Room for a game: while the owner plays on this PC, the AI models leave the graphics card and VEGAS stays off the screen.

A game is seen from outside only, so an anti-cheat has nothing to object to: the names in Windows' process list, the size
of the window in front, and Windows' own GPU counters. No handle to the game's process is opened, nothing of it is read,
hooked or drawn over; while ON, query.py answers no question about the windows either.
"""

import ctypes
import json
import os
import threading
import time
import urllib.error
import urllib.request

ON = threading.Event()  # a game runs now: the orb, the glow, the drawings and the screen questions stand back
LOOK_S = 5
END_S = 60  # alt-tab and loading screens do not end a game
BUSY_PCT = 30  # of a 3D engine
UNLOAD_S = 60  # a model the owner's own question loaded meanwhile leaves the card again within a minute
OLLAMA = "http://127.0.0.1:11434"  # on this PC, never through the gate

# running at all is enough for these; PC_GAMES in .env replaces the list
GAMES = "VALORANT-Win64-Shipping,League of Legends,cs2,dota2,TslGame,GTA5,RobloxPlayerBeta,FortniteClient-Win64-Shipping,GenshinImpact"
# full screen and busy on the card, but no game: browsers and players (films), calls, remote desktops, 3D and video tools.
# PC_NOT_GAMES in .env adds to them
NOT_GAMES = (
    "chrome,msedge,firefox,brave,opera,vivaldi,browser,arc,vlc,mpv,mpc-hc64,mpc-be64,PotPlayerMini64,wmplayer,Microsoft.Media.Player,Video.UI,"
    "Spotify,explorer,ApplicationFrameHost,LockApp,ShellExperienceHost,SearchHost,PowerPNT,Acrobat,Zoom,ms-teams,Discord,obs64,mstsc,AnyDesk,"
    "TeamViewer,DeskIn,parsecd,Code,devenv,blender,Unity,UnrealEditor,Resolve,Adobe Premiere Pro,AfterFX,dwm,python,pythonw"
)


def names(text):
    return {n.strip().lower().removesuffix(".exe") for n in text.split(",") if n.strip()}


def running():
    """{pid: program name} from Windows' process list (Toolhelp): no process is opened."""
    from ctypes import wintypes as W

    class Entry(ctypes.Structure):  # PROCESSENTRY32W
        _fields_ = [("size", W.DWORD), ("usage", W.DWORD), ("pid", W.DWORD), ("heap", ctypes.c_size_t), ("module", W.DWORD),
                    ("threads", W.DWORD), ("parent", W.DWORD), ("base", W.LONG), ("flags", W.DWORD), ("exe", W.WCHAR * 260)]

    k = ctypes.WinDLL("kernel32", use_last_error=True)
    k.CreateToolhelp32Snapshot.restype, k.CreateToolhelp32Snapshot.argtypes = W.HANDLE, [W.DWORD, W.DWORD]
    k.Process32FirstW.argtypes = k.Process32NextW.argtypes = [W.HANDLE, ctypes.POINTER(Entry)]
    k.CloseHandle.argtypes = [W.HANDLE]
    snap = k.CreateToolhelp32Snapshot(0x2, 0)  # TH32CS_SNAPPROCESS
    if snap in (None, ctypes.c_void_p(-1).value):
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        e, out = Entry(size=ctypes.sizeof(Entry)), {}
        more = k.Process32FirstW(snap, ctypes.byref(e))
        while more:
            out[e.pid] = e.exe.lower().removesuffix(".exe")
            more = k.Process32NextW(snap, ctypes.byref(e))
        return out
    finally:
        k.CloseHandle(snap)


def full_screen():
    """The pid of the window in front when it covers its whole screen, else None."""
    import glow
    import query

    a = query.api()
    old = a["SetThreadDpiAwarenessContext"](-4)  # real pixels on every screen, as in query.py
    try:
        h = a["GetForegroundWindow"]()
        r = a["W"].RECT()
        if not h or not a["GetWindowRect"](h, a["byref"](r)):
            return None
        left, top, right, bottom = glow.active_screen()
        covers = r.left <= left and r.top <= top and r.right >= right and r.bottom >= bottom
        return query.pid_of(h) if covers else None
    finally:
        a["SetThreadDpiAwarenessContext"](old)


def gpu_3d(pid, wait=0.5):
    """How busy `pid` keeps the graphics card's 3D engines, in percent, from Windows' performance counters (Task Manager's)."""
    from ctypes import wintypes as W

    class Item(ctypes.Structure):  # PDH_FMT_COUNTERVALUE_ITEM_W with a double
        _fields_ = [("name", ctypes.c_void_p), ("status", W.DWORD), ("value", ctypes.c_double)]

    pdh, q, c = ctypes.WinDLL("pdh"), ctypes.c_void_p(), ctypes.c_void_p()
    if pdh.PdhOpenQueryW(None, ctypes.c_size_t(0), ctypes.byref(q)):
        return 0.0
    try:
        if pdh.PdhAddEnglishCounterW(q, rf"\GPU Engine(pid_{pid}_*engtype_3D)\Utilization Percentage", ctypes.c_size_t(0), ctypes.byref(c)):
            return 0.0
        pdh.PdhCollectQueryData(q)
        time.sleep(wait)  # a rate: two samples
        if pdh.PdhCollectQueryData(q):
            return 0.0
        size, n = W.DWORD(0), W.DWORD(0)
        pdh.PdhGetFormattedCounterArrayW(c, 0x200, ctypes.byref(size), ctypes.byref(n), None)  # PDH_FMT_DOUBLE
        buf = ctypes.create_string_buffer(size.value or 1)
        if not size.value or pdh.PdhGetFormattedCounterArrayW(c, 0x200, ctypes.byref(size), ctypes.byref(n), buf):
            return 0.0
        return sum(i.value for i in ctypes.cast(buf, ctypes.POINTER(Item))[: n.value] if i.status <= 1)  # valid or new data
    finally:
        pdh.PdhCloseQuery(q)


def see(playing=None, env=os.environ, running=running, full_screen=full_screen, gpu=gpu_3d):
    """The game's program name, or None. `playing`: the one seen before; it needs no busy card again (a menu, a loading screen)."""
    procs = running()
    listed = names(env.get("PC_GAMES", GAMES)).intersection(procs.values())
    if listed:
        return min(listed)
    pid = full_screen()
    name = procs.get(pid)
    if not name or name in names(NOT_GAMES + "," + env.get("PC_NOT_GAMES", "")):
        return None
    return name if name == playing or gpu(pid) >= BUSY_PCT else None


class Watch:
    """Looks every LOOK_S and calls `do(playing)` each time: seen twice in a row starts a game, not seen for END_S ends it."""

    def __init__(self, do, log, see=see, clock=time.monotonic):
        self.do, self.log, self.see, self.clock = do, log, see, clock
        self.name, self.seen = None, 0.0

    def start(self):
        threading.Thread(target=self.run, daemon=True, name="game").start()

    def run(self):
        failed = None
        while True:
            try:
                self.tick()
                failed = None
            except Exception as e:  # noqa: BLE001 - VEGAS works on without it; the same failure is logged once
                if repr(e) != failed:
                    failed = repr(e)
                    self.log(f"[game] could not look: {failed}")
            time.sleep(LOOK_S)

    def tick(self):
        name, now = self.see(self.name), self.clock()
        if name:
            if self.name and not ON.is_set():
                ON.set()
                self.log(f"[game] {name} runs: the models leave the graphics card, VEGAS stays quiet")
            self.name, self.seen = name, now
        elif not ON.is_set():
            self.name = None
        elif now - self.seen >= END_S:
            ON.clear()
            self.name = None
            self.log("[game] over: everything comes back")
        self.do(ON.is_set())


def ollama_updating(running=running):
    """Ollama's own installer runs: Ollama is gone for a few minutes and comes back by itself."""
    return any(n.startswith("ollamasetup") for n in running().values())  # OllamaSetup.exe, and the .tmp it unpacks and runs


LOCAL = urllib.request.build_opener(urllib.request.ProxyHandler({}))  # never through a proxy


def ollama(path, body=None):
    data = None if body is None else json.dumps(body).encode()
    with LOCAL.open(urllib.request.Request(OLLAMA + path, data, {"Content-Type": "application/json"}), timeout=5) as r:
        return json.load(r)


def unload(log, call=ollama):
    """Ollama's own way to take its models off the card (keep_alive 0): an answer being written is finished first, and
    Ollama itself stays up. Nothing when Ollama is off: it is never started from here."""
    try:
        for m in call("/api/ps").get("models") or []:
            call("/api/generate", {"model": m["name"], "keep_alive": 0})
            log(f"[game] {m['name']} left the graphics card")
    except urllib.error.HTTPError as e:
        log(f"[game] Ollama kept its model: {e}")
    except OSError:
        pass  # off
