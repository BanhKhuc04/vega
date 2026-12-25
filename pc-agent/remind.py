"""Reminders on this PC: a quiet Windows notification for what the brain announces (`vega/system/events/announce`).

The brain decides what is said and when (during Focus it holds a reminder and still says a class); this only shows the
reminders among its sentences: "Nhắc sếp: …" (a deadline's too), one missed while VEGAS was off, and a class about to start.
Everything else it announces (the briefing, Focus) stays off. Same checks as the orders: never retained or stale. The text
is the owner's: never logged.
"""

import json
import queue
import re
import threading
import time
from datetime import datetime, timezone

import query
from opener import MAX_AGE_S

TOPIC = "vega/system/events/announce"
# shortcut: known by the brain's own words (assistant.ts fire(), study.ts takeClassReminder()), test_remind.py fails when they
# change; a `kind` in the contract is the way out once a third reader needs it
SAID = re.compile(r"(?:Nhắc sếp|Reminder|(?P<missed>Lời nhắc bị lỡ lúc|Missed reminder from) \d\d:\d\d): (?P<text>.+)|(?P<cls>\d+ phút nữa sếp học .+)", re.S)
WAIT_S = 600  # a reminder waits this long for a full-screen app to go; the phone has it anyway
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
    title = "Sắp tới giờ học" if m["cls"] else "Lời nhắc bị lỡ" if m["missed"] else "Nhắc sếp"
    # the time it was said: one that waited behind a full-screen app must not read "15 phút nữa" as if it were now
    return f"{title} · {ts.astimezone():%H:%M}", query.clean(m["cls"] or m["text"], 250)  # Windows takes 255


class Reminders:
    """Shows them one after another, off the MQTT thread. `show(title, text)`; `full()`: a full-screen app is in front;
    `urgent()`: the brain said something urgent (`level` high, contract v30), which the orb shows instead."""

    def __init__(self, show, full, log, sleep=time.sleep, urgent=lambda: None):
        self.show, self.full, self.log, self.sleep, self.urgent = show, full, log, sleep, urgent
        self.queue = queue.Queue()
        threading.Thread(target=self.run, daemon=True, name="reminders").start()

    def handle(self, payload, retained):
        got = said(payload, retained)
        if got and got[0].get("level") == "high":
            return self.urgent()
        r = reminder_of(payload, retained)
        if r:
            self.queue.put((time.monotonic() + WAIT_S, r))

    def run(self):
        while True:
            until, r = self.queue.get()
            try:
                self.one(until, *r)
            except Exception as e:  # noqa: BLE001 - one that fails must not end the ones after it
                self.log(f"[remind] not shown: {type(e).__name__}")
            self.sleep(APART_S)

    def one(self, until, title, text):
        while self.full():
            if time.monotonic() > until:
                return self.log("[remind] not shown: a full-screen app stayed in front")
            self.sleep(2)
        self.show(title, text)
        self.log("[remind] shown")
