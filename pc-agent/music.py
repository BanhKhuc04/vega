"""The music card (brief 0053, P6): what Windows says is playing (Spotify, a browser's YouTube...), shown for a few seconds when
the song changes and when the owner asks. Read from Windows and shown on this PC only: the title and the artist are never
logged and never sent to the Pi. Without the package winrt-Windows.Media.Control there is simply no card.
"""

import base64
import io
import threading
import time
from datetime import datetime, timezone

import query

LOOK_S = 1
ART = 512  # px, its longer side: a video's is 16:9, drawn 232 wide, and a screen may be scaled to 200 %
ART_MAX = 8_000_000  # bytes read from the player, and
PIXELS_MAX = 25_000_000  # pixels decoded: a cover comes from a web page as well
# parts of a program's id (AppUserModelID), as Windows gives it
APPS = {"spotify": "Spotify", "msedge": "Edge", "microsoftedge": "Edge", "chrome": "Chrome", "firefox": "Firefox", "308046b0af4a39cb": "Firefox", "brave": "Brave",
        "opera": "Opera", "coccoc": "Cốc Cốc", "zunemusic": "Media Player", "vlc": "VLC", "itunes": "iTunes", "applemusic": "Apple Music", "zing": "Zing MP3"}


def app_name(aumid):
    return next((name for part, name in APPS.items() if part in aumid.lower()), "")


def cover(data):
    """The cover as a JPEG made here, so the page never gets the player's own bytes; None when it is not a picture."""
    from PIL import Image

    try:
        img = Image.open(io.BytesIO(data), formats=("JPEG", "PNG", "BMP", "WEBP"))
        if img.width * img.height > PIXELS_MAX:
            return None
        img = img.convert("RGB")
        img.thumbnail((ART, ART))
        out = io.BytesIO()
        img.save(out, "JPEG", quality=88)
        return "data:image/jpeg;base64," + base64.b64encode(out.getvalue()).decode()
    except Exception:  # noqa: BLE001 - Pillow raises many kinds for a damaged picture; the card does without
        return None


def picture(ref):
    """The bytes of a WinRT stream reference (a cover)."""
    from winrt.windows.storage.streams import Buffer, InputStreamOptions

    stream = ref.open_read_async().get()
    try:
        n = min(stream.size, ART_MAX)
        return bytes(memoryview(stream.read_async(Buffer(n), n, InputStreamOptions.NONE).get())) if n else b""
    finally:
        stream.close()


def reader():
    """read() -> {"title", "artist", "app", "playing", "pos_s", "dur_s", "ref"} or None. ImportError without the package."""
    from winrt.windows.media.control import GlobalSystemMediaTransportControlsSessionManager as Manager

    manager = Manager.request_async().get()

    def read():
        session = manager.get_current_session()
        return song(session) if session else None

    return read


def song(session):
    what, line = session.try_get_media_properties_async().get(), session.get_timeline_properties()
    title = query.clean(what.title or "", 200)
    if not title:
        return None
    playing = int(session.get_playback_info().playback_status) == 4  # PLAYING
    length = max(0.0, (line.end_time - line.start_time).total_seconds())
    pos = (line.position - line.start_time).total_seconds()
    if playing and length:  # players say where they are only now and then
        pos += max(0.0, (datetime.now(timezone.utc) - line.last_updated_time).total_seconds())
    return {"title": title, "artist": query.clean(what.artist or "", 200), "app": app_name(session.source_app_user_model_id or ""), "playing": playing,
            "pos_s": round(min(max(pos, 0.0), length), 1), "dur_s": round(length, 1), "ref": what.thumbnail}


class Music:
    """`show(card, why)`: why is "next" (another song), "asked" or "changed" (only the one on the screen); `up()`: is it there;
    `pops()`: may it come by itself."""

    def __init__(self, show, up, pops, log, read=None, art=picture):
        self.show, self.up, self.pops, self.log, self.read, self.art = show, up, pops, log, read, art
        self.now = self.card = None  # what plays, as last read; the card as last shown
        self.known = self.last = None  # the song shown or passed over already; the one of the look before
        self.first = True

    def start(self):
        threading.Thread(target=self.run, daemon=True, name="music").start()
        return self

    def run(self):
        try:
            self.read = self.read or reader()
        except Exception as e:  # noqa: BLE001 - not installed, or an older Windows: no card
            return self.log(f"[music] no card: {type(e).__name__}")
        failed = False
        while True:
            try:
                self.read = self.read or reader()
                self.look()
                if failed:
                    self.log("[music] read again")
                failed = False
            except Exception as e:  # noqa: BLE001 - a player that closes meanwhile
                self.now = self.read = None  # a new one next time: Windows' own service may have gone with the player
                if not failed:
                    self.log(f"[music] not read: {type(e).__name__}")
                failed = True
            time.sleep(LOOK_S)

    def look(self):
        now, was = self.read(), self.last
        self.now = now
        key = self.last = now and (now["app"], now["title"], now["artist"])
        if self.first:  # what played before VEGAS started is not news
            self.first, self.known = False, key
        if key and now["playing"] and key != self.known and key == was:  # there for two looks: not a song skipped over
            self.known = key
            if self.pops() or self.up():
                return self.come(now, "next")
        if self.card and self.up():
            self.follow(now)

    def come(self, now, why):
        card = {"kind": "music", **{k: v for k, v in now.items() if k != "ref"}}
        try:
            art = now["ref"] and cover(self.art(now["ref"]))
        except Exception:  # noqa: BLE001 - a card without its cover
            art = None
        self.card, self.at = {**card, **({"art": art} if art else {})}, time.monotonic()
        return self.show(self.card, why)

    def follow(self, now):
        """The card on the screen stops, goes on and jumps with the player; the next song is a card of its own."""
        same = now and (now["app"], now["title"], now["artist"]) == (self.card["app"], self.card["title"], self.card["artist"])
        if not same:
            return
        should = self.card["pos_s"] + (time.monotonic() - self.at if self.card["playing"] else 0)
        if now["playing"] != self.card["playing"] or abs(now["pos_s"] - should) > 2:
            self.card, self.at = {**self.card, **{k: now[k] for k in ("playing", "pos_s", "dur_s")}}, time.monotonic()
            self.show(self.card, "changed")

    def asked(self):
        """The owner wants to see it: False when nothing plays or it may not show now."""
        now = self.now
        if not now:
            return False
        self.known = self.last
        return self.come(now, "asked")
