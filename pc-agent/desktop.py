"""The VEGAS app on this PC: a "V" in the tray by the clock, and a window on the dashboard the Pi serves (index.html to
talk, admin.html for settings). Settings are the Pi's own, so they stay in sync: nothing is stored here but the window's
cookies and localStorage.

    python pc-agent/desktop.py "VEGAS" https://vega.example.ts.net/index.html   # one window (the tray starts these)
"""

import os
import subprocess
import sys
import threading
from urllib.parse import urlsplit

HERE = os.path.dirname(os.path.abspath(__file__))
STORE = os.path.join(HERE, ".webview")  # WebView2's profile: on this drive, not in C:'s AppData
CHAT, SETTINGS = "VEGAS", "VEGAS · Cài đặt"  # window titles, also how an open window is found again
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
    import ctypes

    user32 = ctypes.windll.user32
    hwnd = user32.FindWindowW(None, title)
    if hwnd:
        if user32.IsIconic(hwnd):
            user32.ShowWindow(hwnd, 9)  # SW_RESTORE
        user32.SetForegroundWindow(hwnd)  # allowed: the click on our tray icon gave this process the foreground
        return
    windows.append(subprocess.Popen([sys.executable, os.path.abspath(__file__), title, url], creationflags=subprocess.CREATE_NO_WINDOW))


def v_icon(size=64):
    """A cyan "V" on a dark round tile, drawn here so no image file ships."""
    from PIL import Image, ImageDraw

    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((0, 0, size - 1, size - 1), radius=size // 4, fill=(10, 20, 34, 255))
    s = size / 64
    d.polygon([(p[0] * s, p[1] * s) for p in ((12, 14), (23, 14), (32, 40), (41, 14), (52, 14), (37, 52), (27, 52))], fill=(0, 229, 255, 255))
    return img


def tray(mqtt_url, mic_on, toggle_mic, quit, log):
    """Starts the tray icon in its own thread; returns it (for update_menu) or None when it cannot run here."""
    chat, settings = dashboard_url(mqtt_url, "index.html"), dashboard_url(mqtt_url, "admin.html")
    if not chat:
        log(f"[agent] no tray icon: MQTT_URL {mqtt_url} is not the Pi's wss:// address, so there is no dashboard to open")
        return None
    try:
        import pystray
    except ImportError as e:
        log(f"[agent] no tray icon ({e}): pip install -r requirements.txt")
        return None
    Item = pystray.MenuItem

    def mic(icon):
        toggle_mic()
        icon.update_menu()  # the menu is cached: redraw the tick

    def stop(icon):
        icon.stop()
        for p in windows:
            p.terminate()
        quit()

    icon = pystray.Icon(
        "vega",
        v_icon(),
        "VEGAS",
        pystray.Menu(
            Item("Mở VEGAS", lambda: show(CHAT, chat), default=True),  # default = a left click on the icon
            Item("Cài đặt", lambda: show(SETTINGS, settings)),
            Item("Micro", mic, checked=lambda _: mic_on()),
            pystray.Menu.SEPARATOR,
            Item("Thoát VEGAS trên máy này", stop),
        ),
    )
    threading.Thread(target=icon.run, daemon=True, name="tray").start()
    log("[agent] VEGAS is in the tray")
    return icon


def window(title, url):
    import webview

    webview.create_window(title, url, width=1280, height=800, min_size=(420, 560))
    # not private: the dashboard's choices (quality, voice) and the camera/mic permission are kept between windows
    webview.start(private_mode=False, storage_path=STORE)


if __name__ == "__main__":
    window(*sys.argv[1:3])
