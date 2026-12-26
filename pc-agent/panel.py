"""A panel over the programs (brief 0053, contract v34 `vega/system/pc_panel`): the day, the weather, timers, a reminder, gauges,
a list. The same checks as every order (never retained or stale, strict), then desktop.AppWindow shows it in the window of
cards.py. It may hold the owner's own data: only its kind is ever logged.
"""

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
STAY = {"day": 12, "weather": 10, "gauges": 10, "list": 15, "remind": 60, "music": 6}
PRIVATE = {"day", "timers", "remind", "list"}  # kept out of screenshots and shared screens
ACTS = ("close", "snooze", "done", "timer_stop", "prev", "play_pause", "next")  # the page's buttons

_END = r"(?:\s+(?:này|đó|đi|lại|giúp|cho|anh|em|tôi|mình|nhé|nha|với|please))*[\s.!?]*"
OFF = re.compile(rf"\s*(?:(?:tắt|đóng|ẩn|cất)\s+(?:cái\s+|các\s+)?(?:bảng|thẻ)(?:\s+(?:nhạc|nhắc|hôm nay|thời tiết))?|(?:close|hide)\s+(?:the\s+)?(?:panel|card)){_END}", re.I)
MUSIC = re.compile(rf"\s*(?:(?:mở|bật|hiện|(?:cho\s+(?:anh\s+|tôi\s+|mình\s+)?)?xem)\s+(?:cái\s+)?(?:bảng|thẻ)\s+nhạc|(?:đang\s+(?:phát|nghe|mở)\s+|đây\s+là\s+)bài\s+(?:hát\s+)?(?:gì|nào)|bài\s+(?:hát\s+)?này\s+(?:tên\s+(?:là\s+)?|là\s+(?:bài\s+)?)gì|(?:show|open)\s+the\s+music\s+(?:panel|card)|what\s+song\s+is\s+this){_END}", re.I)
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
}


def panel_ok(v):
    return isinstance(v, dict) and isinstance(v.get("kind"), str) and v["kind"] in KINDS and KINDS[v["kind"]](v)


def handle(payload, retained, log, show):
    """`show(id, panel)`: False when it may not show now."""
    field, value = control.order_of(payload, retained, {"panel": panel_ok})
    if not field:
        return log(f"[panel] ignored: {value}")
    log(f"[panel] {value['kind']}{'' if show(order_id(payload), value) else ': not shown now'}")
