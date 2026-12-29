"""Reminders on this PC: a Windows notification for what the brain announces (`vega/system/events/announce`), read aloud
when it is just due and nobody is talking (agent.py say()).

The brain decides what is said and when (during Focus it holds a reminder and still says a class); this only shows the
reminders among its sentences: "Nhắc sếp: …" (a deadline's too), one missed while VEGAS was off, and a class about to start.
Everything else it announces (the briefing, Focus) stays off. Same checks as the orders: never retained or stale. The text
is the owner's: never logged.
What comes while a full-screen app is in front waits for as long as it stays, then shows as one notice. After a game that
notice also holds the brain's own line (assistant.ts endGame(): what it held back, and the next thing to do).
"""

import json
import queue
import re
import threading
import time
from datetime import datetime, timezone

import game
import query
from opener import MAX_AGE_S

TOPIC = "vega/system/events/announce"
# shortcut: known by the brain's own words (assistant.ts fire(), study.ts takeClassReminder()), test_remind.py fails when they
# change; a `kind` in the contract is the way out once a third reader needs it
SAID = re.compile(r"(?:Nhắc sếp|Reminder|(?P<missed>Lời nhắc bị lỡ lúc|Missed reminder from) \d\d:\d\d): (?P<text>.+)|(?P<cls>\d+ phút nữa sếp học .+)|(?P<after>(?:Lúc sếp chơi|While you played) .+)", re.S)
AFTER_S = 25  # the brain looks every 15 s whether the game is over; without its line the reminders show alone
AFTER, CLASS, MISSED = "Sau khi chơi", "Sắp tới giờ học", "Nhắc sếp, chưa xem"
TEXT_MAX = 250  # Windows takes 255
APART_S = 8  # two at once: Windows replaces the one on screen


def said(payload, retained, now=None):
    """What the brain announced just now: (its message, when), or None."""
    if retained:
        return None
    try:
        msg = json.loads(payload)
        if not isinstance(msg, dict) or msg.get("v") != 1 or msg.get("type") != "announce" or not isinstance(msg.get("text"), str):
            return None
        ts = query.ts_of(msg["ts"])
    except (ValueError, TypeError, KeyError, RecursionError):
        return None
    if ts.tzinfo is None or abs(((now or datetime.now(timezone.utc)) - ts).total_seconds()) > MAX_AGE_S:
        return None
    return msg, ts


def reminder_of(payload, retained, now=None):
    """(title, text) to show, or None: not a reminder, or not said just now."""
    got = said(payload, retained, now)
    if not got:
        return None
    msg, ts = got
    m = SAID.fullmatch(msg["text"])
    if not m:
        return None
    title = AFTER if m["after"] else CLASS if m["cls"] else "Lời nhắc bị lỡ" if m["missed"] else "Nhắc sếp"
    # the time it was said: one that waited behind a full-screen app must not read "15 phút nữa" as if it were now
    return f"{title} · {ts.astimezone():%H:%M}", query.clean(m["after"] or m["cls"] or m["text"], TEXT_MAX)


def together(rs):
    """One notice from what waited: each reminder with its time, then the brain's line whole. One that line tells already is not said twice."""
    after = next((r for r in reversed(rs) if r[0].startswith(AFTER)), None)
    line = after[1] if after else ""
    rest = [f"{title[-5:]} {text}" for title, text in rs if not title.startswith(AFTER) and text[:30] not in line]
    room = TEXT_MAX - len(line) - 2
    if after and (not rest or room < 20):
        return after
    if len(rs) == 1:
        return rs[0]
    return after[0] if after else f"{len(rest)} lời nhắc đã chờ", f"{query.clean(' · '.join(rest), room)}{'. ' if line else ''}{line}"


class Reminders:
    """Shows them one after another, off the MQTT thread. `show(title, text)`; `full()`: a full-screen app is in front;
    `urgent()`: the brain said something urgent (`level` high, contract v30), which the orb shows instead; `panelled(texts)`:
    those shown as a panel by the orb (brief 0053), which are not shown twice; `say(text)`: reads one aloud."""

    def __init__(self, show, full, log, sleep=time.sleep, urgent=lambda: None, clock=time.monotonic, panelled=lambda texts: (), say=lambda text: None):
        self.show, self.full, self.log, self.sleep, self.urgent, self.clock = show, full, log, sleep, urgent, clock
        self.panelled, self.say = panelled, say
        self.queue = queue.Queue()
        threading.Thread(target=self.run, daemon=True, name="reminders").start()

    def handle(self, payload, retained):
        got = said(payload, retained)
        if got and got[0].get("level") == "high":
            return self.urgent()
        r = reminder_of(payload, retained)
        if r:
            self.queue.put(r)

    def missed(self, at, text):
        """Its panel had to go before the owner was done with it."""
        self.queue.put((f"{MISSED} · {at}", query.clean(text, TEXT_MAX)))

    def run(self):
        while True:
            try:
                first = [self.queue.get()]
                came = self.clock()
                rs = self.wait(first)
                if len(rs) == 1 and self.clock() - came < 5:  # one that waited behind a film is late: shown only
                    title, text = rs[0]
                    if title.startswith("Nhắc sếp ·"):
                        self.say(f"Nhắc sếp: {text}")
                    elif title.startswith(CLASS):
                        self.say(text)
                ours = lambda r: not r[0].startswith((MISSED, AFTER, CLASS))  # noqa: E731 (one that may have a panel)
                if texts := [r[1] for r in rs if ours(r)]:
                    done = self.panelled(texts)
                    rs = [r for r in rs if not (ours(r) and r[1] in done)]
                if not rs:
                    continue
                self.show(*together(rs))
                self.log(f"[remind] shown{f': {len(rs)} at once' if len(rs) > 1 else ''}")
            except Exception as e:  # noqa: BLE001 - one that fails must not end the ones after it
                self.log(f"[remind] not shown: {type(e).__name__}")
            self.sleep(APART_S)

    def wait(self, rs):
        """`rs` and what else comes until no full-screen app is in front and, after a game, the brain has said its line."""
        played, until = False, None
        while True:
            if self.full():
                played, until = played or game.ON.is_set(), None
                self.sleep(2)
            elif played and not any(t.startswith(AFTER) for t, _ in rs) and (until is None or self.clock() < until):
                until = until or self.clock() + AFTER_S
                self.sleep(1)
            else:
                return rs
            while not self.queue.empty():
                rs.append(self.queue.get())
