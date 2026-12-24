"""The VEGAS app on this PC: the orb floating over every app (orb.py) with its ask box (ask.py), the tray icon, and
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
STORE = os.path.join(HERE, ".webview")  # WebView2's profile and the orb's spot: on this drive, not in C:'s AppData
CHAT, SETTINGS = "VEGAS", "VEGAS · Cài đặt"  # window titles, also how an open window is found again
# the dashboard's own colours (dashboard/src/style.css): --bg, --ink, --accent and --hi (accent 55% with white)
BG, INK, ACCENT, HI = (1, 2, 7), (221, 235, 255), (79, 195, 255), (158, 222, 255)
BRAND = os.path.join(HERE, "..", "packages", "brand")  # the project's one logo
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


def light_taskbar():
    """True when Windows uses its light theme for the taskbar (then the logo needs its deeper blues)."""
    try:
        import winreg

        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize") as k:
            return winreg.QueryValueEx(k, "SystemUsesLightTheme")[0] == 1
    except (ImportError, OSError):  # not Windows, or never set: Windows' default dark taskbar
        return False


def icon_file(light=None):
    """The VEGAS logo as a .ico (16 to 256 px) for the taskbar's theme. shortcut: read once at start, so switching the
    theme takes an agent restart."""
    light = light_taskbar() if light is None else light
    return os.path.join(BRAND, "vegas-on-light.ico" if light else "vegas.ico")


def start(mqtt_url, mic_on, toggle_mic, quit, ask, stop_talk, log):
    """The VEGAS app on this PC: the orb floating over every app, its ask box, and the tray icon. `ask(text)` sends a
    typed question (False: busy); `stop_talk()` ends a conversation (the voice stops, no follow-up). Returns the orb (to
    feed it the agent's state and answers) and the tray icon (its Micro tick follows the hotkey); (None, None) when there
    is no Pi dashboard to talk to."""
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
            ("Mở VEGAS", None, lambda: show(CHAT, base + "index.html")),
            ("Cài đặt", None, lambda: show(SETTINGS, base + "admin.html")),
            ("Dừng", None, stop_talk),
            ("Micro", mic_on, toggle_mic),
            None,
            ("Thoát", None, stop),
        ]

    return orb_module.FloatingOrb(ask, items, log, stop_talk), tray(items, log)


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

    from PIL import Image

    ico = icon_file()
    icon = pystray.Icon("vega", Image.open(ico), "VEGAS", pystray.Menu(entries))
    user32 = ctypes.WinDLL("user32")
    user32.LoadImageW.restype = ctypes.c_void_p
    user32.SetProcessDPIAware()  # real pixel sizes, so the tray gets the image drawn for its size, not a blurred 16 px
    sm = user32.GetSystemMetrics(49)  # SM_CXSMICON: the tray's icon size at this scaling
    # shortcut: sets pystray's private handle (pystray loads its ICO at the 32 px default size and lets Windows shrink it);
    # if a pystray upgrade renames it, the icon is just scaled again
    icon._icon_handle = user32.LoadImageW(None, ico, 1, sm, sm, 0x10)  # IMAGE_ICON, LR_LOADFROMFILE
    threading.Thread(target=icon.run, daemon=True, name="tray").start()
    log("[agent] VEGAS is in the tray and floats over the screen")
    return icon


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


if __name__ == "__main__":
    window(*sys.argv[1:3])
