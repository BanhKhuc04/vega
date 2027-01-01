"""A panel over the programs (brief 0053, contract v34 `vega/system/pc_panel`): the day, the weather, timers, a reminder, gauges,
a list, and since v38 the week, the deadlines, the money spent, rows and one fact. The same checks as every order (never retained or stale, strict), then desktop.AppWindow shows it in the window of
cards.py. It may hold the owner's own data: only its kind is ever logged.
"""

import json
import math
import os
import re
import sys
import unicodedata

import control
import query
from opener import order_id

TOPIC = "vega/system/pc_panel"
# seconds on the screen once VEGAS has stopped talking, longer while the mouse is on it; timers stay until none is left
STAY = {"day": 12, "weather": 10, "gauges": 10, "list": 15, "remind": 60, "music": 6, "week": 18, "due": 12, "spend": 12, "rows": 18, "fact": 7}
PRIVATE = {"day", "timers", "remind", "list", "week", "due", "spend", "rows", "fact"}  # kept out of screenshots and shared screens
ACTS = ("close", "keep", "snooze", "done", "timer_stop", "prev", "play_pause", "next")  # the page's buttons

_END = r"(?:\s+(?:này|đó|đi|lại|giúp|cho|anh|em|tôi|mình|nhé|nha|với|please))*[\s.!?]*"
OFF = re.compile(rf"\s*(?:(?:tắt|đóng|ẩn|cất)\s+(?:cái\s+|các\s+)?(?:bảng|thẻ)(?:\s+(?:nhạc|nhắc|hôm nay|thời tiết))?|(?:close|hide)\s+(?:the\s+)?(?:panel|card)){_END}", re.I)
MUSIC = re.compile(rf"\s*(?:(?:mở|bật|hiện|(?:cho\s+(?:anh\s+|tôi\s+|mình\s+)?)?xem)\s+(?:cái\s+)?(?:bảng|thẻ)\s+nhạc|(?:đang\s+(?:phát|nghe|mở)\s+|đây\s+là\s+)bài\s+(?:hát\s+)?(?:gì|nào)|bài\s+(?:hát\s+)?này\s+(?:tên\s+(?:là\s+)?|là\s+(?:bài\s+)?)gì|(?:show|open)\s+the\s+music\s+(?:panel|card)|what\s+song\s+is\s+this){_END}", re.I)
_AGO = r"(?:\s+(?:lúc\s+nãy|vừa\s+(?:nãy|rồi|xong)|hồi\s+nãy|ban\s+nãy))"
AGAIN = re.compile(rf"\s*(?:(?:(?:cho\s+(?:anh\s+|tôi\s+|mình\s+)?xem|hiện|mở|bật)\s+lại\s+(?:cái\s+)?bảng{_AGO}?|(?:(?:cho\s+(?:anh\s+|tôi\s+|mình\s+)?)?xem\s+|hiện\s+|mở\s+|bật\s+)?(?:cái\s+)?bảng{_AGO})(?:\s+đâu(?:\s+rồi)?)?|(?:show|open)\s+(?:the\s+)?(?:last\s+panel|panel\s+again)|bring\s+(?:back\s+the\s+panel|the\s+panel\s+back)){_END}", re.I)
ANSWERED = re.compile(r"\b(?:nhắc\s+(?:tôi\s+|anh\s+|em\s+|mình\s+)?lại|hoãn|xong|snooze|done)\b", re.I)  # said while a reminder stands there


def on(name):
    return os.environ.get(name, "1").strip().lower() not in ("0", "off", "no", "false")


def said(pattern, text):
    return bool(pattern.fullmatch(unicodedata.normalize("NFC", text)))


# ---- the contract's shapes (packages/contract/src/system.ts pcPanelBody), each a check of one value


def _text(most=200, least=1):
    return lambda v: isinstance(v, str) and least <= len(v) <= most


def _num(lo=-math.inf, hi=math.inf):
    return lambda v: type(v) in (int, float) and abs(v) <= sys.float_info.max and lo <= v <= hi  # NaN is under nothing


def _whole(lo, hi=2**53):
    return lambda v: _num(lo, hi)(v) and v % 1 == 0


def _one_of(*words):
    return lambda v: isinstance(v, str) and v in words


def _many(item, least, most):
    return lambda v: isinstance(v, list) and least <= len(v) <= most and all(map(item, v))


def _of(need, may={}):  # noqa: B006 (only read)
    every = {**need, **may}
    return lambda v: isinstance(v, dict) and need.keys() <= v.keys() <= every.keys() and all(every[k](v[k]) for k in v)


def _ts(v):
    try:
        return query.ts_of(v).tzinfo is not None
    except (ValueError, TypeError):
        return False


def _clock(v):
    return isinstance(v, str) and re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", v, re.ASCII) is not None


def _day(v):
    return isinstance(v, str) and re.fullmatch(r"\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])", v, re.ASCII) is not None


_MIN = _whole(0, 1440)
_LESSON = _of({"start": _MIN, "end": _MIN, "text": _text()}, {"room": _text(), "off": lambda v: v is True})
_WEATHER = _of({"now": _num(), "min": _num(), "max": _num(), "code": _whole(0, 99)}, {"rain": _many(_of({"at": _clock, "pct": _num(0, 100)}), 0, 12)})
_ITEM = _of({"what": _one_of("class", "event", "deadline", "reminder", "task"), "text": _text()}, {"at": _clock})
_TIMER = _of({"id": _whole(1), "text": _text(), "start": _ts, "end": _ts})
_GAUGE = _of({"label": _text(24), "value": _num(), "unit": _text(8, 0), "level": _one_of("ok", "warn", "bad")}, {"pct": _num(0, 100)})
KINDS = {
    "day": _of({"kind": _text(), "title": _text(), "items": _many(_ITEM, 0, 8)}, {"weather": _WEATHER}),
    "weather": _of({"kind": _text(), "title": _text(), "weather": _WEATHER}),
    "timers": _of({"kind": _text(), "items": _many(_TIMER, 0, 3)}),
    "remind": _of({"kind": _text(), "id": _whole(1), "text": _text(), "at": _clock}),
    "gauges": _of({"kind": _text(), "title": _text(), "items": _many(_GAUGE, 1, 8)}),
    "list": _of({"kind": _text(), "title": _text(), "items": _many(_of({"text": _text(), "done": lambda v: type(v) is bool}), 0, 12)}),
    "week": _of({"kind": _text(), "title": _text(), "days": _many(_of({"day": _day, "items": _many(lambda v: _LESSON(v) and v["start"] < v["end"], 0, 8)}), 7, 7)}),
    "due": _of({"kind": _text(), "title": _text(), "items": _many(_of({"text": _text(), "day": _day}), 1, 8)}),
    "spend": _of({"kind": _text(), "title": _text(), "items": _many(_of({"text": _text(), "vnd": _whole(1)}), 1, 8)}),
    "rows": _of({"kind": _text(), "title": _text(), "items": _many(_of({"text": _text()}, {"note": _text(), "at": _text(20)}), 1, 12)}),
    "fact": _of({"kind": _text(), "title": _text(), "value": _text(40)}, {"note": _text()}),
}


def panel_ok(v):
    return isinstance(v, dict) and isinstance(v.get("kind"), str) and v["kind"] in KINDS and KINDS[v["kind"]](v)


def parts_ok(parts, what):
    """What VEGAS says about the panel, sentence by sentence, and what lights up on it meanwhile: only what it has."""
    w = what.get("weather")
    there = lambda v: v == "weather" and bool(w) or v == "rain" and bool(w and w.get("rain")) or _whole(0, len(what.get("items", ())) - 1)(v)  # noqa: E731
    say = lambda v: _text(300)(v) and re.fullmatch(r"\S(?:.*\S)?", v) is not None  # noqa: E731
    return _many(_of({"say": say}, {"lit": _many(there, 1, 8)}), 1, 2)(parts)


def handle(payload, retained, log, show):
    """`show(id, panel)`, with `parts` when the answer to that command is read here: False when it may not show now."""
    field, value = control.order_of(payload, retained, {"panel": panel_ok}, may={"parts": parts_ok})
    if not field:
        return log(f"[panel] ignored: {value}")
    more = {k: v for k, v in json.loads(payload).items() if k == "parts"}
    log(f"[panel] {value['kind']}{'' if show(order_id(payload), value, **more) else ': not shown now'}")


def unseen():
    """A PC without the floating orb, in the place of AppWindow's (put, by_panel): no panel shows, so the whole answer is read."""
    last = []

    def put(pid, what, parts=None):
        last[:] = [pid] if parts else []
        return False

    return put, lambda cid, speak: False if cid in last else None
