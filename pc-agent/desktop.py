"""The VEGAS app on this PC: the orb floating over every app (orb.py), its chat bubble beside it, the tray icon, and
windows on the pages the Pi serves (index.html, the full dashboard; admin.html, settings). Everything is the Pi's own, so
settings stay in sync: nothing is stored here but the windows' cookies and the orb's spot.

    python pc-agent/desktop.py "VEGAS" https://vega.example.ts.net/index.html   # one window (the tray starts these)
"""

import ctypes
import os
import subprocess
import sys
import threading
from urllib.parse import urlsplit

HERE = os.path.dirname(os.path.abspath(__file__))
STORE = os.path.join(HERE, ".webview")  # WebView2's profile and the icon file: on this drive, not in C:'s AppData
CHAT, SETTINGS = "VEGAS", "VEGAS · Cài đặt"  # window titles, also how an open window is found again
# the dashboard's own colours (dashboard/src/style.css): --bg, --ink, --accent and --hi (accent 55% with white)
BG, INK, ACCENT, HI = (1, 2, 7), (221, 235, 255), (79, 195, 255), (158, 222, 255)
ICON_SIZES = (16, 20, 24, 32, 40, 48, 64, 256)  # tray at 100..200 % scaling, title bar, taskbar, Alt+Tab
windows = []  # the window processes started, closed on Quit


def dashboard_url(mqtt_url, page):
    """The Pi serves the dashboard next to its broker: wss://host/mqtt -> https://host/page. None when MQTT is not reached
    over the web (mqtt:// on this PC), so there is no page to open."""
    u = urlsplit(mqtt_url)
    if u.scheme not in ("ws", "wss") or not u.hostname:
        return None
    host = u.hostname + (f":{u.port}" if u.port else "")  # never the user:password of the MQTT URL
    return f"{'https' if u.scheme == 'wss' else 'http'}://{host}/{page}"


def show(title, url):
    """Brings the window forward if it is open, otherwise starts it in its own process (a WebView2 crash or its memory
    stays out of the voice agent)."""
    user32 = ctypes.windll.user32
    hwnd = user32.FindWindowW(None, title)
    if hwnd:
        if user32.IsIconic(hwnd):
            user32.ShowWindow(hwnd, 9)  # SW_RESTORE
        user32.SetForegroundWindow(hwnd)  # allowed: the click on our tray icon gave this process the foreground
        return
    windows.append(subprocess.Popen([sys.executable, os.path.abspath(__file__), title, url], creationflags=subprocess.CREATE_NO_WINDOW))


def orb(size):
    """The VEGAS orb of the dashboard (orbcss.ts), drawn for one pixel size: its broken accent ring with three bright
    beads, a light inner ring and a glowing core, on the scene's near-black disc so it reads on light and dark taskbars.
    Small sizes keep only what survives at that size, with strokes at least ~1.3 px."""
    import numpy as np
    from PIL import Image, ImageDraw

    k = 8  # drawn 8x larger, then scaled down: smooth edges at 16 px
    S, px = size * k, k
    c = S / 2
    r = np.hypot(*np.mgrid[0:S, 0:S] - (c - 0.5)) / c  # 0 at the centre, 1 at the edge
    glow = np.clip(1 - r / 0.66, 0, 1) ** 1.2  # the core's halo, then the white-hot core itself
    core = np.clip(1 - r / 0.27, 0, 1) ** 0.9
    rgb = np.array(BG) + glow[..., None] * (np.array(ACCENT) - BG)
    rgb += core[..., None] * (np.array((232, 246, 255)) - rgb)
    alpha = np.clip((0.985 - r) * c / 1.5, 0, 1) * 255  # the disc, its rim anti-aliased
    img = Image.fromarray(np.dstack([rgb, alpha]).clip(0, 255).astype(np.uint8), "RGBA")
    d = ImageDraw.Draw(img)

    def ring(radius, width, colour, arcs=((0, 360),)):
        box = (c - radius, c - radius, c + radius, c + radius)
        for a0, a1 in arcs:
            d.arc(box, -a1, -a0, fill=colour, width=max(1, round(width)))

    w = max(size * 0.09, 1.4) * px
    main = c * 0.8 - w / 2
    ring(main, w, ACCENT, ((0, 110), (120, 230), (240, 350)) if size >= 20 else ((0, 360),))
    if size >= 24:
        ring(c * 0.52, max(size * 0.035, 1) * px, HI)
        b = w * 0.5
        for a in np.radians((110, 230, 350)):  # the beads at the arcs' ends, as on the dashboard
            x, y = c + np.cos(a) * main, c - np.sin(a) * main
            d.ellipse((x - b, y - b, x + b, y + b), fill=(232, 246, 255))
    if size >= 40:
        ring(c * 0.93, size * 0.02 * px, HI + (150,), ((-28, 28), (152, 208)))  # the swinging outer ticks
    return img.resize((size, size), Image.LANCZOS)


def icon_file():
    """Writes the orb as a .ico with one hand-drawn image per size (not one image scaled) and returns its path."""
    os.makedirs(STORE, exist_ok=True)
    path = os.path.join(STORE, "vegas.ico")
    imgs = [orb(s) for s in ICON_SIZES]
    imgs[-1].save(path, sizes=[(s, s) for s in ICON_SIZES], append_images=imgs[:-1])
    return path


def start(mqtt_url, mic_on, toggle_mic, quit, log):
    """The VEGAS app on this PC: the orb floating over every app, its chat bubble, and the tray icon. Returns the orb (to
    feed it the agent's state) and the tray icon (its Micro tick follows the hotkey); (None, None) when there is no Pi
    dashboard to talk to."""
    base = dashboard_url(mqtt_url, "")
    if not base:
        log(f"[agent] no VEGAS orb: MQTT_URL {mqtt_url} is not the Pi's wss:// address, so there is no VEGAS to talk to")
        return None, None
    import orb as orb_module

    def stop():
        for p in windows:
            p.terminate()
        quit()

    def items():
        return [
            ("Trò chuyện", None, lambda: bubble(base, the_orb)),
            ("Mở bảng điều khiển", None, lambda: show(CHAT, base + "index.html")),
            ("Cài đặt", None, lambda: show(SETTINGS, base + "admin.html")),
            None,
            ("Hiện quả cầu", lambda: the_orb.visible, the_orb.toggle),
            ("Micro", mic_on, toggle_mic),
            None,
            ("Thoát VEGAS trên máy này", None, stop),
        ]

    the_orb = orb_module.FloatingOrb(lambda: bubble(base, the_orb), items, log)
    return the_orb, tray(items, log)


def tray(items, log):
    """Starts the tray icon in its own thread, with the orb's menu (a left click: its first item); returns it, or None."""
    try:
        import pystray
    except ImportError as e:
        log(f"[agent] no tray icon ({e}): pip install -r requirements.txt")
        return None

    def run(action):
        def go(icon):
            action()
            icon.update_menu()  # the menu is cached: redraw the ticks

        return go

    def entries():
        for n, item in enumerate(items()):
            if item is None:
                yield pystray.Menu.SEPARATOR
            else:
                label, checked, action = item
                tick = (lambda f: lambda _: f())(checked) if checked else None
                yield pystray.MenuItem(label, run(action), checked=tick, default=n == 0)

    icon = pystray.Icon("vega", orb(64), "VEGAS", pystray.Menu(entries))
    user32 = ctypes.WinDLL("user32")
    user32.LoadImageW.restype = ctypes.c_void_p
    user32.SetProcessDPIAware()  # real pixel sizes, so the tray gets the image drawn for its size, not a blurred 16 px
    sm = user32.GetSystemMetrics(49)  # SM_CXSMICON: the tray's icon size at this scaling
    # shortcut: sets pystray's private handle (pystray loads its ICO at the 32 px default size and lets Windows shrink it);
    # if a pystray upgrade renames it, the icon is just scaled again
    icon._icon_handle = user32.LoadImageW(None, icon_file(), 1, sm, sm, 0x10)  # IMAGE_ICON, LR_LOADFROMFILE
    threading.Thread(target=icon.run, daemon=True, name="tray").start()
    log("[agent] VEGAS is in the tray and floats over the screen")
    return icon


BUBBLE = "VEGAS · Trò chuyện"  # the chat bubble's window title
BUBBLE_SIZE = (352, 480)  # logical px


def bubble_place(orb_rect, work, scale, size=BUBBLE_SIZE):
    """Where the chat bubble opens, in pixels: beside the orb (left of it, or right when the orb is near the left edge),
    its bottom level with the orb's, inside the work area. `orb_rect` is (left, top, side) of the orb's window."""
    x, y, side = orb_rect
    w, h = int(size[0] * scale), int(size[1] * scale)
    left, top, right, bottom = work
    gap = int(8 * scale)
    bx = x + int(side * 0.2) - w - gap  # the orb fills the middle 60 % of its window
    if bx < left:
        bx = x + int(side * 0.8) + gap
    by = y + int(side * 0.8) - h
    return min(max(bx, left), right - w), min(max(by, top), bottom - h), w, h


def bubble(base, the_orb):
    """A tap on the orb: opens the chat bubble beside it, or closes it if it is open."""
    user32 = ctypes.WinDLL("user32")
    user32.SetWindowPos.argtypes = [ctypes.c_void_p, ctypes.c_void_p] + [ctypes.c_int] * 4 + [ctypes.c_uint]  # HWND_TOPMOST is -1
    hwnd = user32.FindWindowW(None, BUBBLE)
    if hwnd and user32.IsWindowVisible(hwnd):
        user32.ShowWindow(hwnd, 0)  # SW_HIDE
        return
    scale = user32.GetDpiForSystem() / 96
    x, y, w, h = bubble_place(the_orb.rect, the_orb.work(), scale)
    if hwnd:  # opened once already: kept alive hidden, so it is back at once
        user32.SetWindowPos(hwnd, -1, x, y, 0, 0, 0x1 | 0x40)  # HWND_TOPMOST, SWP_NOSIZE | SWP_SHOWWINDOW
        user32.SetForegroundWindow(hwnd)  # allowed: the tap on the orb was the last input
        return
    user32.AllowSetForegroundWindow(-1)  # let the new window take the focus, for typing
    windows.append(subprocess.Popen([sys.executable, os.path.abspath(__file__), "--bubble", base, str(x / scale), str(y / scale)],
                                    creationflags=subprocess.CREATE_NO_WINDOW))


def placement(work, scale, size=(1280, 820), margin=12):
    """Where the window opens: in the corner above the tray (bottom right of the work area, which leaves the taskbar
    out), at most 72 % x 90 % of it. `work` is (left, top, right, bottom) in pixels; the result is in logical pixels."""
    left, top, right, bottom = (v / scale for v in work)
    w, h = min(size[0], int((right - left) * 0.72)), min(size[1], int((bottom - top) * 0.9))
    return int(right - w - margin), int(bottom - h - margin), w, h


def frame(title):
    """Windows 11 frame in the dashboard's colours: a dark title bar of the page's own black, its text in the page's ink,
    a faint accent border and round corners."""
    hwnd = ctypes.windll.user32.FindWindowW(None, title)
    ref = lambda rgb: rgb[0] | rgb[1] << 8 | rgb[2] << 16  # noqa: E731 (COLORREF is 0x00BBGGRR)
    # 20 dark mode, 33 round corners, 34 border, 35 caption, 36 caption text (Windows 11; older builds ignore them)
    for attr, value in ((20, 1), (33, 2), (34, ref((30, 74, 102))), (35, ref(BG)), (36, ref(INK))):
        ctypes.windll.dwmapi.DwmSetWindowAttribute(hwnd, attr, ctypes.byref(ctypes.c_int(value)), 4)


def window(title, url):
    import webview

    user32 = ctypes.windll.user32
    user32.SetProcessDPIAware()
    ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("vega.desktop")  # its own taskbar button, not Python's
    work = (ctypes.c_long * 4)()
    user32.SystemParametersInfoW(0x30, 0, work, 0)  # SPI_GETWORKAREA
    x, y, w, h = placement(tuple(work), user32.GetDpiForSystem() / 96)
    # the page's black from the first frame: no white flash while WebView2 starts
    win = webview.create_window(title, url, x=x, y=y, width=w, height=h, min_size=(420, 560), background_color="#010207")
    win.events.before_show += lambda *_: frame(title)
    # not private: the dashboard's choices (quality, voice) and the mic permission are kept between windows
    webview.start(private_mode=False, storage_path=STORE, icon=icon_file())


class BubbleApi:
    """What the chat bubble's page may ask of Python: the Pi's recent talk and a new question, as the owner (the admin
    page's route, POST /api/command, with the token the Pi hands out in /config.js), and hiding itself."""

    def __init__(self, base):
        self._base, self._token = base, None

    def _call(self, method, path, **kw):
        import re

        import requests

        if self._token is None:
            js = requests.get(self._base + "config.js", timeout=5).text
            m = re.search(r'consoleToken"?\s*:\s*"([^"]+)"', js)
            self._token = m.group(1) if m else ""
        r = requests.request(method, self._base + path, headers={"authorization": f"Bearer {self._token}"}, timeout=40, **kw)
        if r.status_code == 401:
            self._token = None  # the Pi's token changed (setup.sh again): read it afresh next time
        r.raise_for_status()
        return r.json()

    def history(self):
        """The last exchanges, oldest first: typed here, on the dashboard or said aloud."""
        try:
            rows = self._call("GET", "api/commands?limit=12")
            return {"rows": [{"text": str(c.get("text", "")), "answer": str(c.get("answer") or "")} for c in reversed(rows)]}
        except Exception as e:  # noqa: BLE001 - the page shows it
            return {"error": f"Không nối được VEGAS ({type(e).__name__})."}

    def ask(self, text):
        text = str(text).strip()[:500]
        if not text:
            return {"error": "Chưa có câu hỏi."}
        try:
            return {"answer": str(self._call("POST", "api/command", json={"text": text}).get("answer") or "Xong.")}
        except Exception as e:  # noqa: BLE001
            return {"error": f"VEGAS chưa trả lời được ({type(e).__name__})."}

    def hide(self):
        ctypes.windll.user32.ShowWindow(ctypes.windll.user32.FindWindowW(None, BUBBLE), 0)


def chat_bubble(base, x, y):
    """The chat bubble: a frameless window drawn by bubble.html, with Windows 11's round corners, accent border and
    shadow, on top and out of the taskbar. (pywebview's see-through windows are not see-through on Windows.)"""
    import webview

    ctypes.windll.user32.SetProcessDPIAware()
    with open(os.path.join(HERE, "bubble.html"), encoding="utf-8") as f:
        page = f.read()
    win = webview.create_window(BUBBLE, html=page, js_api=BubbleApi(base), x=int(float(x)), y=int(float(y)), width=BUBBLE_SIZE[0],
                                height=BUBBLE_SIZE[1], frameless=True, on_top=True, shadow=True, resizable=False,
                                easy_drag=False, background_color="#040A18")

    def dress(*_):
        user32 = ctypes.WinDLL("user32")
        user32.GetWindowLongPtrW.restype = user32.SetWindowLongPtrW.restype = ctypes.c_ssize_t
        user32.SetWindowLongPtrW.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_ssize_t]
        hwnd = user32.FindWindowW(None, BUBBLE)
        ex = user32.GetWindowLongPtrW(ctypes.c_void_p(hwnd), -20)
        user32.SetWindowLongPtrW(hwnd, -20, (ex | 0x80) & ~0x40000)  # WS_EX_TOOLWINDOW, not WS_EX_APPWINDOW
        ref = lambda rgb: rgb[0] | rgb[1] << 8 | rgb[2] << 16  # noqa: E731
        for attr, value in ((33, 2), (34, ref((44, 110, 150)))):  # round corners, a faint accent border
            ctypes.windll.dwmapi.DwmSetWindowAttribute(hwnd, attr, ctypes.byref(ctypes.c_int(value)), 4)

    win.events.before_show += dress
    webview.start(private_mode=False, storage_path=STORE)


if __name__ == "__main__":
    if sys.argv[1] == "--bubble":
        chat_bubble(*sys.argv[2:5])
    else:
        window(*sys.argv[1:3])
