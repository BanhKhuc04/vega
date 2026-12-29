"""The VEGAS app on this PC: the orb floating over every app (orb.py) with its ask box (ask.py), the tray icon, the app's
one window (appwindow.py, brief 0048: /desk.html) with its global hotkeys. The page is the
Pi's own, so settings stay in sync: nothing is stored here but the window's cookies and where it and the orb were.
"""

import ctypes
import json
import os
import queue
import subprocess
import sys
import threading
import time
from ctypes import wintypes
from datetime import datetime, timezone
from urllib.parse import urlsplit

import music
import opener
import panel
import query
import remind
from tokens import DARK, LIGHT

HERE = os.path.dirname(os.path.abspath(__file__))
STORE = os.path.join(HERE, ".webview")  # WebView2's profile and the orb's spot: on this drive, not in C:'s AppData
CHAT = "VEGAS"  # the window's title
ASKED_S = 15  # the music card when the owner asks for it
SEEN_S = 600  # the brain said it and sent its panel together: later, those words are another reminder
AGAIN_S = 600  # "hiện lại bảng" works this long after it went
LATE_S = 60  # a timer the brain never said has ended leaves the screen by itself
BG, INK, ACCENT, HI = (DARK[k] for k in ("bg", "ink", "accent", "hi"))  # the shared design tokens (packages/brand/tokens.json)
BRAND = os.path.join(HERE, "..", "packages", "brand")  # the project's one logo


def dashboard_url(mqtt_url, page):
    """The Pi serves the dashboard next to its broker: wss://host/mqtt -> https://host/page. None when MQTT is not reached
    over the web (mqtt:// on this PC), so there is no page to open."""
    u = urlsplit(mqtt_url)
    if u.scheme not in ("ws", "wss") or not u.hostname:
        return None
    host = u.hostname + (f":{u.port}" if u.port else "")  # never the user:password of the MQTT URL
    return f"{'https' if u.scheme == 'wss' else 'http'}://{host}/{page}"


def light_theme(name="SystemUsesLightTheme"):
    """True when Windows uses its light theme for the taskbar (then the logo needs its deeper blues), or with
    "AppsUseLightTheme" for apps."""
    try:
        import winreg

        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize") as k:
            return winreg.QueryValueEx(k, name)[0] == 1
    except (ImportError, OSError):  # not Windows, or never set: Windows' default, dark
        return False


def icon_file(light=None):
    """The VEGAS logo as a .ico (16 to 256 px) for the taskbar's theme. shortcut: read once at start, so switching the
    theme takes an agent restart."""
    light = light_theme() if light is None else light
    return os.path.join(BRAND, "vegas-on-light.ico" if light else "vegas.ico")


MODS = {"alt": 1, "ctrl": 2, "shift": 4, "win": 8}


def parse_hotkey(text):
    """"ctrl+alt+v" -> (modifiers, virtual key) for RegisterHotKey; None when it is not one."""
    *mods, key = (k.strip() for k in text.lower().split("+"))
    if not mods or any(m not in MODS for m in mods):
        return None
    vk = 0x20 if key == "space" else ord(key.upper()) if len(key) == 1 and key.isascii() and key.isalnum() else None
    return (sum({MODS[m] for m in mods}), vk) if vk else None


def hotkeys(keys, log, taken=lambda key: None):
    """Global hotkeys, {"ctrl+alt+v": action}, in a thread of their own. RegisterHotKey, not the `keyboard` library: Windows
    then lets this process, and the window it names, take the foreground."""
    def run():
        u, msg, actions = ctypes.WinDLL("user32"), wintypes.MSG(), []
        for text, action in keys.items():
            k = parse_hotkey(text)
            if not k or not u.RegisterHotKey(None, len(actions), k[0] | 0x4000, k[1]):  # MOD_NOREPEAT
                log(f"[agent] no hotkey {text}: " + ("another program uses it" if k else "write it like ctrl+alt+v"))
                taken(text)
                continue
            actions.append(action)
        while u.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
            if msg.message == 0x312:  # WM_HOTKEY
                try:
                    actions[msg.wParam]()
                except Exception as e:  # noqa: BLE001 - one bad press must not end the hotkeys
                    log(f"[agent] hotkey failed: {e}")

    threading.Thread(target=run, daemon=True, name="hotkeys").start()


def esc_once(action, log):
    """Calls `action` at the next Esc, whichever program is in front, then Esc is everyone's again; so it is once the returned
    release() is called. For a window that shows something without having the keyboard (brief 0050)."""
    tid, ready, free = [], threading.Event(), threading.Event()

    def run():
        u, msg = ctypes.WinDLL("user32"), wintypes.MSG()
        u.PeekMessageW(ctypes.byref(msg), None, 0, 0, 0)  # makes the thread's queue, for release()
        tid.append(ctypes.windll.kernel32.GetCurrentThreadId())
        took = u.RegisterHotKey(None, 1, 0x4000, 0x1B)  # MOD_NOREPEAT, VK_ESCAPE
        if not took:
            free.set()
        ready.set()
        if not took:
            return log("[agent] no Esc while showing: another program holds it")
        while (got := u.GetMessageW(ctypes.byref(msg), None, 0, 0)) > 0 and msg.message != 0x312:  # WM_HOTKEY
            pass
        u.UnregisterHotKey(None, 1)
        free.set()
        if got > 0:
            action()

    threading.Thread(target=run, daemon=True, name="esc").start()

    def release():
        if ready.wait(1) and not free.is_set():  # Windows gives an ended thread's number to another, maybe in another program
            ctypes.windll.user32.PostThreadMessageW(tid[0], 0x12, 0, 0)  # WM_QUIT
            free.wait(1)  # so that the next answer can have it

    return release


class AppWindow:
    """The app's window seen from the agent: its process (appwindow.py), started when first opened and then kept. `acts`:
    what the window may ask for, {"stop", "talk", "mic", "enrol", "forget"}, and "ask": a typed question (False: busy)."""

    def __init__(self, url, acts, log):
        self.url, self.acts, self.log = url, acts, log
        self.orb = self.proc = None
        self.talk_key = ""
        self.enrol = {"on": False, "at": None}  # the last step of recording the owner's voice (enrol.py)
        self.lock = threading.RLock()  # the hotkey, the menu, the page and the voice may all open it
        self.out = queue.Queue()
        self.visible = False
        self.up = True  # False from the first press until the window is there, 1 to 8 s while its process starts: more presses then would only close it again
        self.showing = None  # {"id", "cards", "at"}: the answer the window shows while it is read (brief 0050)
        self.free_esc = lambda: None
        self.panel, self.timers = None, []  # {"id", "panel"}: the panel shown (brief 0053); the timers that run
        self.last = None  # (when, panel): the one that went last, for "hiện lại bảng"; only ever here
        self.parts = None, []  # the command whose answer came with a panel, and what VEGAS says of it
        self.told, self.watching, self.started, self.news = None, False, -60.0, threading.Event()  # watch()
        self.seen = {}  # the words of each reminder shown as a panel, until remind.py asks: when
        self.missed = lambda at, text: None  # set by start(): a reminder whose panel had to go
        self.aloud = lambda text: None  # set by main.serve(): agent.say, which is made after the window
        self.music = None
        self.live = threading.Event()  # the window is seen while VEGAS listens or speaks: it gets the voice's level
        threading.Thread(target=self.levels, daemon=True, name="app-level").start()

    def open(self, what):
        """"cycle" (the hotkey: small, full, hidden), "show", "today" (Hôm nay, full size) or "settings"."""
        with self.lock:
            if not self.run() and not self.up:
                return
            self.up = self.visible
            ctypes.windll.user32.AllowSetForegroundWindow(-1)  # any: a venv's python.exe only starts the real one, whose id we do not have
        self.changed()
        self.tell(enrol=self.enrol)
        self.tell(do=what)

    def run(self):
        """Starts the window's process if there is none (hidden, until it is told what to do). True when it did."""
        if self.proc and self.proc.poll() is None:
            return False
        self.visible, self.started = False, time.monotonic()
        os.makedirs(STORE, exist_ok=True)
        with open(os.path.join(STORE, "app.log"), "w", encoding="utf-8") as err:
            self.proc = subprocess.Popen([sys.executable, os.path.join(HERE, "appwindow.py"), self.url, json.dumps({"orb": self.orb and self.orb.rect, "talkKey": "+".join(k.strip().capitalize() for k in self.talk_key.split("+"))})],
                                         stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=err, text=True, encoding="utf-8", creationflags=subprocess.CREATE_NO_WINDOW)
        self.out = queue.Queue(maxsize=200)
        threading.Thread(target=self.write, args=(self.proc, self.out), daemon=True, name="app-write").start()
        threading.Thread(target=self.hear, args=(self.proc,), daemon=True, name="app-window").start()
        return True

    # --- an answer shown while it is read (brief 0050) -----------------------------------------------------------------
    def show(self, cid, cards):
        """Shows the cards of an answer by the orb, over the program in front and without the keyboard: returns at(i), which says which one is being read
        (len(cards): all are, the window goes by itself; None: close now). None when it may only be read: a game, a
        full-screen program, a locked or dark screen, or SHOW=0."""
        if not (panel.on("SHOW") and self.free()):
            return None
        try:
            with self.lock:
                if self.run():
                    self.tell(enrol=self.enrol)
                self.drop_panel()
                self.free_esc()  # of an answer still standing there: this one takes its place
                show = self.showing = {"id": cid, "cards": cards, "at": 0}
                self.free_esc = esc_once(self.acts["stop"], self.log)
                self.tell(show=show, orb=self.orb.rect)
                self.watched()
        except OSError as e:
            self.log(f"[agent] no window to show the answer in: {e}")
            return None
        self.changed()

        def at(i):
            with self.lock:
                now = self.showing
                if not now or now["id"] != cid:
                    return  # it was closed meanwhile, or another answer is shown
                if i is None:
                    return self.end_show()
                if i <= now["at"]:
                    return
                self.showing = {**now, "at": i}
                self.tell(show=self.showing, orb=self.orb.rect)

        return at

    def free(self):
        """No game, no full-screen program, and the owner's own screen is on."""
        return bool(self.orb) and not self.orb.unseen("idle")

    def warm(self):
        """Starts the window's process, hidden, before there is anything to show: the first time takes it 2 s, and the voice
        would be ahead of its card. Called for a slow answer, and once the owner begins to speak."""
        try:
            with self.lock:
                if (panel.on("SHOW") or panel.on("PANELS")) and self.free() and self.run():
                    self.tell(enrol=self.enrol)
        except OSError as e:
            self.log(f"[agent] no window to show an answer in: {e}")

    def end_show(self):
        """Closes what is shown, and gives Esc back. Any thread; nothing when nothing is shown."""
        with self.lock:
            self.end_panel()
            if self.showing:
                self.tell(show={**self.showing, "at": None}, orb=self.orb.rect)
                self.shown_out()

    def shown_out(self):
        self.showing = None
        self.free_esc()
        self.free_esc = lambda: None

    # --- the panels (brief 0053) ---------------------------------------------------------------------------------------
    def put(self, pid, what, stay=None, auto=False, parts=None):
        """A panel by the orb: the brain's (panel.py), or the music's. `auto`: nobody asked for it, so it takes neither Esc
        nor another one's place. `parts`: see by_panel(). False when it may not show now."""
        with self.lock:
            if parts:
                self.parts = pid, parts
            if what["kind"] == "timers":
                self.timers = what["items"]
                self.watched()
                return panel.on("PANELS") and self.free()
            if not (panel.on("PANELS") and self.free()) or self.showing or auto and self.panel and self.panel["panel"]["kind"] != "music":
                return False
            if self.panel and self.panel["id"] == pid:
                return True  # QoS 1: the same order may come twice
            try:
                if self.run():
                    self.tell(enrol=self.enrol)
            except OSError as e:
                self.log(f"[agent] no window to show a panel in: {e}")
                return False
            self.drop_panel(replaced=True)
            self.panel = {"id": pid, "panel": what}
            if not auto:
                self.free_esc = esc_once(self.acts["stop"], self.log)
            self.tell(id=pid, panel=what, stay=stay or panel.STAY[what["kind"]], orb=self.orb.rect)
            self.watched()
        self.changed()
        return True

    def end_panel(self):
        """The owner closes it."""
        with self.lock:
            if self.panel:
                self.tell(id=self.panel["id"], panel=None, orb=self.orb.rect)
                self.panel_out()

    def drop_panel(self, replaced=False):
        """It has to go, for a game or for another one, which the window then shows in its place: a reminder comes as a notification."""
        with self.lock:
            was = self.panel and self.panel["panel"]
            self.panel_out() if replaced else self.end_panel()
            if was and was["kind"] == "remind":
                self.seen[query.clean(was["text"], remind.TEXT_MAX)] = time.monotonic()  # this one says it, not the brain's sentence as well
                self.missed(was["at"], was["text"])

    def by_panel(self, cid, speak):
        """How the answer `speak` to `cid` is read when a panel came with it: its sentences and at(i), which lights up what
        sentence i is about. None: as any answer. False: the panel is not there, so the whole answer is read, not its gist."""
        with self.lock:
            (pid, parts), self.parts = self.parts, (None, [])
            if not parts or pid != cid:
                return None
            if not (self.panel and self.panel["id"] == cid):
                return False
        says, over = [p["say"] for p in parts], []
        if " ".join(says) != speak:
            return None

        def at(i):
            if i is None or i >= len(parts):
                over.append(True)
            self.tell(id=cid, lit=None if over else parts[i].get("lit"))

        return says, at

    def again(self):
        """"hiện lại bảng": the last one, for ten minutes after it went."""
        with self.lock:
            if self.panel:
                return ""
            if not self.last or time.monotonic() - self.last[0] > AGAIN_S:
                return "Không có bảng nào vừa hiện, sếp ạ."
            return "" if self.put(f"again.{time.perf_counter_ns()}", self.last[1]) else "Giờ em chưa hiện bảng được, sếp ạ."

    def answered(self):
        """The reminder shown, or the last one, was: it does not come back."""
        if self.panel and self.panel["panel"]["kind"] == "remind":
            self.panel["answered"] = True
        if self.last and self.last[1]["kind"] == "remind":
            self.last = None

    def panel_out(self):
        if self.panel and self.panel["panel"]["kind"] != "music" and not self.panel.get("answered"):
            self.last = time.monotonic(), self.panel["panel"]
        self.panel = None
        self.free_esc()
        self.free_esc = lambda: None

    def watched(self):
        self.news.set()
        if not self.watching:
            self.watching = True
            threading.Thread(target=self.watch, daemon=True, name="show-seen").start()

    def watch(self):
        """While something is shown: a game, a full-screen program or the lock screen sends it away (the voice reads on). The
        timers' ring comes back after it, follows the orb, and outlives the window's process."""
        while True:
            with self.lock:
                if not self.free():
                    self.drop_panel()
                    self.end_show()
                now = datetime.now(timezone.utc)
                self.timers = [t for t in self.timers if (now - query.ts_of(t["end"])).total_seconds() < LATE_S]
                shown = self.timers if self.free() and panel.on("PANELS") else []
                if shown and (not self.proc or self.proc.poll() is not None) and time.monotonic() - self.started > 30:
                    try:
                        self.run()
                        self.tell(enrol=self.enrol)
                        self.changed()
                    except OSError as e:
                        self.log(f"[agent] no window to show the timers in: {e}")
                state = (self.proc, shown, self.orb.rect)
                if (shown or self.told and self.told[1]) and state != self.told:
                    self.tell(timers=shown, orb=self.orb.rect, rung=self.free())
                    self.told = state
                if not (self.showing or self.panel or self.timers):
                    self.watching = False
                    return
            self.news.wait(0.2)
            self.news.clear()

    def pressed(self, act, pid):
        """A button of the panel `pid`, or of the timer: it says what the owner would say, so the same rules hold (B5)."""
        if act in ("prev", "play_pause", "next"):
            return opener.press(act)
        what = self.panel["panel"] if self.panel and self.panel["id"] == pid else {}
        if act == "timer_stop" and any(t["id"] == pid for t in self.timers):
            sentence = f"Hủy hẹn giờ {pid:.0f}"
        elif act in ("snooze", "done") and what.get("kind") == "remind":
            sentence = f"Nhắc lại lời nhắc {what['id']:.0f} sau 10 phút" if act == "snooze" else f"Xong lời nhắc {what['id']:.0f}"
            with self.lock:
                self.answered()
        else:
            return
        threading.Thread(target=self.say, args=(sentence,), daemon=True, name="panel-say").start()

    def say(self, sentence):
        for _ in range(60):
            if self.acts["ask"](sentence):
                return
            time.sleep(0.5)  # it is still reading something aloud
        self.orb.answer("Em đang bận nên chưa làm được. Sếp bấm lại giúp em nhé.")

    def heard(self, text, who=None):
        """What VEGAS says back to a sentence about the panels, "" for nothing; None: not one, the brain gets it. What plays on
        this PC is not told to the Pi, so its card is asked for here."""
        if panel.said(panel.OFF, text):
            if not (self.panel or self.showing):
                return "Không có bảng nào đang mở, sếp ạ."
            self.end_show()
            return ""
        if panel.said(panel.AGAIN, text):
            return "Em chưa nhận ra giọng sếp nên chưa mở lại bảng." if who == "unknown" else self.again()
        if panel.said(panel.MUSIC, text) and self.music and self.music.asked():
            return ""
        if panel.ANSWERED.search(text):
            with self.lock:
                self.answered()
                if self.panel and self.panel["panel"]["kind"] == "remind":
                    self.end_panel()
        return None

    def told_by_panel(self):
        """The panel stands where the orb's own words would."""
        return bool(self.panel) and self.panel["panel"]["kind"] not in ("music", "remind")

    def reminded(self, texts):
        """Which of these reminders were shown as a panel. One may come a moment after the brain's sentence."""
        self.seen = {t: at for t, at in self.seen.items() if time.monotonic() - at < SEEN_S}  # tomorrow's has the same words
        for _ in range(12 if panel.on("PANELS") else 0):
            if self.seen.keys() >= set(texts):
                break
            time.sleep(0.5)
        return {t for t in texts if self.seen.pop(t, None) is not None}

    def play(self, card, why):
        """The music card (music.py): the "next" song's, "asked" for, or the one shown has "changed"."""
        if why != "changed":
            return self.put(f"music.{time.perf_counter_ns()}", card, stay=ASKED_S if why == "asked" else None, auto=why == "next")
        with self.lock:
            if self.playing():
                self.panel["panel"] = card
                self.tell(id=self.panel["id"], panel=card, orb=self.orb.rect)

    def playing(self):
        return bool(self.panel) and self.panel["panel"]["kind"] == "music"

    def tell(self, **msg):
        """Never waits: a window that hangs must not stop the microphone's thread."""
        try:
            self.out.put_nowait(msg)
        except queue.Full:
            pass

    def show_enrol(self, step):
        """A step of recording the owner's voice: the first one brings the window forward, for the sentence to read."""
        first = step["on"] and not self.enrol["on"]
        self.enrol = step
        if first and not self.visible:
            self.open("show")
        else:
            self.tell(enrol=step)

    def write(self, proc, out):
        try:
            while proc.poll() is None:
                proc.stdin.write(json.dumps(out.get()) + "\n")
                proc.stdin.flush()
        except OSError:
            pass  # it is closing: the next open() starts it anew

    def hear(self, proc):
        for line in proc.stdout:
            try:
                msg = json.loads(line)
            except ValueError:
                continue  # not ours: a library's own print
            if "visible" in msg:
                self.visible, self.up = msg["visible"], True
                self.changed()
            elif "shown" in msg:  # the window closed it: read to the end, or the owner opened the app over it
                with self.lock:
                    if self.showing and self.showing["id"] == msg["shown"]:
                        self.shown_out()
                    elif self.panel and self.panel["id"] == msg["shown"]:
                        self.panel_out()
            elif "up" in msg:
                with self.lock:
                    if self.panel and self.panel["id"] == msg["up"] and self.panel["panel"]["kind"] == "remind":
                        self.seen[query.clean(self.panel["panel"]["text"], remind.TEXT_MAX)] = time.monotonic()
            elif "act" in msg:
                self.pressed(msg["act"], msg.get("id"))
            elif "orb" in msg:
                (self.orb.leaves if msg["orb"] == "leave" else self.orb.home)(msg["s"])
            elif "captured" in msg:
                self.log("[panel] Windows cannot keep this panel out of a shared screen")
            elif "mic" in msg:
                self.acts["mic"](msg["mic"])
            elif msg.get("do") in ("stop", "talk", "enrol", "forget"):
                self.acts[msg["do"]]()
        self.live.clear()
        with self.lock:
            if proc is self.proc:
                self.visible, self.up = False, True
                if self.showing:
                    self.shown_out()
                if self.panel:
                    self.panel_out()

    def changed(self):
        """The orb's state changed: the window shows the same one."""
        if not self.orb:
            return
        state = self.orb.shown()
        if not self.proc or self.proc.poll() is not None:
            if state in ("listening", "thinking") and time.monotonic() - self.started > 30:
                threading.Thread(target=self.warm, daemon=True, name="app-warm").start()
            return
        left = self.orb.follow_s - (time.monotonic() - self.orb.since)
        self.tell(voice={"state": state, "until": round((time.time() + left) * 1000) if state == "ready" else None, "problem": self.orb.problem})
        (self.live.set if (self.visible or self.showing or self.panel) and state in ("listening", "speaking") else self.live.clear)()

    def levels(self):
        while self.live.wait():
            self.tell(level=round(self.orb.loudness_now(), 2))
            time.sleep(1 / 15)


def start(mqtt_url, mic_on, toggle_mic, quit, ask, stop_talk, talk, log, acts):
    """The VEGAS app on this PC: the orb floating over every app, its ask box, the app's window and the tray icon. `ask(text)`
    sends a typed question (False: busy); `stop_talk()` ends a conversation (the voice stops, no follow-up; False: there was
    none); `talk()` listens now, without the wake word. Returns the orb (to feed it the agent's state and answers) and the
    tray icon (its mic tick follows the hotkey); `acts`: "enrol" and "forget" for the owner's voice; (None, None) when there is no Pi dashboard to talk to. `orb.remind` takes
    the brain's announcements (remind.py), None without a tray icon."""
    base = dashboard_url(mqtt_url, "")
    if not base:
        log(f"[agent] no VEGAS orb: MQTT_URL {mqtt_url} is not the Pi's wss:// address, so there is no VEGAS to talk to")
        return None, None
    import orb as orb_module

    def stop_all():
        app.end_show()
        return stop_talk()

    app = AppWindow(base + "desk.html", {"stop": stop_all, "talk": talk, "ask": ask, "mic": lambda on: on == mic_on() or mic(), **acts}, log)

    def stop():
        app.tell(do="quit")  # and when this process ends, its stdin does too
        quit()

    icon = None

    def mic():
        toggle_mic()
        if icon:
            icon.update_menu()  # its mic tick follows the page and the orb's menu too

    def items():
        return [
            ("Mở VEGAS", None, lambda: app.open("show")),
            ("Cài đặt", None, lambda: app.open("settings")),
            ("Dừng", None, stop_all),
            ("Nghe sếp nói", mic_on, mic),
            None,
            ("Thoát", None, stop),
        ]

    app.orb = orb_module.FloatingOrb(ask, items, log, stop_all, app.changed)
    app.orb.show_enrol, app.orb.show, app.orb.warm, app.orb.panels = app.show_enrol, app.show, app.warm, app
    app.music = music.Music(app.play, app.playing, lambda: panel.on("MUSIC_CARD") and panel.on("PANELS") and app.free(), log).start()
    app_key, app.talk_key = os.environ.get("APP_HOTKEY", "ctrl+alt+v"), os.environ.get("TALK_HOTKEY", "ctrl+alt+n")

    def taken(key):
        if key == app.talk_key:
            app.talk_key = ""  # the page must not name a key that does nothing

    keys = {app_key: lambda: app.open("cycle"), app.talk_key: lambda: stop_all() or talk()}
    hotkeys({k: v for k, v in keys.items() if k}, log, taken)
    icon = tray(items, log)
    if icon:
        reminders = remind.Reminders(notice(icon, lambda: app.open("today")), lambda: app.orb.full, log, urgent=app.orb.urgent, panelled=app.reminded, say=lambda text: app.aloud(text))
        app.orb.remind, app.missed = reminders.handle, reminders.missed
    else:
        app.orb.remind = None
    app.orb.on_urgent = lambda: app.open("show")
    return app.orb, icon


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


def notice(icon, on_click):
    """show(title, text): a Windows notification from the tray icon, without a sound; a click on it calls `on_click`."""
    # shortcut: pystray's private parts, as its notify() plays Windows' sound and never tells about a click; test_remind.py
    # checks they are still there
    ours = icon._message_handlers[0x40B]  # WM_NOTIFY

    def heard(wparam, lparam):
        if lparam == 0x405:  # NIN_BALLOONUSERCLICK
            return on_click()
        return ours(wparam, lparam)

    icon._message_handlers[0x40B] = heard
    # NIM_MODIFY, NIF_INFO; NIIF_USER (the V, not a blue "i") and NIIF_NOSOUND
    return lambda title, text: icon._message(1, 0x10, szInfo=text, szInfoTitle=title, dwInfoFlags=0x4 | 0x10)


def frame(hwnd, light=False):
    """Windows 11 frame in the page's colours: its background on the title bar, its ink for the text, a faint border and
    round corners."""
    ref = lambda rgb: rgb[0] | rgb[1] << 8 | rgb[2] << 16  # noqa: E731 (COLORREF is 0x00BBGGRR)
    c = LIGHT if light else DARK
    # 20 dark mode, 33 round corners, 34 border, 35 caption, 36 caption text (Windows 11; older builds ignore them)
    for attr, value in ((20, int(not light)), (33, 2), (34, ref(c["line"] if light else (30, 74, 102))), (35, ref(c["bg"])), (36, ref(c["ink"]))):
        ctypes.windll.dwmapi.DwmSetWindowAttribute(wintypes.HWND(hwnd), attr, ctypes.byref(ctypes.c_int(value)), 4)
