"""Pure part of vega-mini (the program that draws the 2.8" front screen): MQTT messages -> state, knob and touch ->
navigation, state -> what each page shows. A port of dashboard/src/mini/nav.ts and the parts of dashboard/src/data it
needs; no I/O here, so it runs in tests (test_mini.py). The contract itself is packages/contract (docs/contract.md).
The "pc" page is this screen's only (brief 0044): the browser mini has no vega/system/pc_summary yet.
"""

import json
import math
import re
import time
import unicodedata
from dataclasses import dataclass, field, replace
from datetime import datetime
from typing import NamedTuple

PAYLOAD_VERSION = 1
PAGES = ("home", "system", "next", "pc", "actions")
# quick commands: plain sentences the brain already understands when typed
ACTIONS = (
    ("Bản tin sáng", "bản tin sáng"),
    ("Xem camera", "xem camera"),
    ("Tập trung 25 phút", "tập trung 25 phút"),
    ("Dừng tập trung", "dừng tập trung"),
    ("Chế độ ngủ", "chế độ ngủ"),
)
# the PC's buttons, sentences too: the brain holds a lock for its own Confirm card, which is the second tap here
PC_ACTIONS = (("Khoá máy", "khoá máy tính"), ("Tắt tiếng", "tắt tiếng máy tính"), ("Bật tiếng", "bật tiếng máy tính"))
LISTS = {"actions": ACTIONS, "pc": PC_ACTIONS}  # pages whose tiles are commands, picked with the knob or a tap
DISK_FULL_PCT = 90
DRIVE = re.compile(r"^[A-Z]:$")
SCENES = ("idle", "listen", "think", "research", "locate", "vision", "briefing", "focus", "alert", "success", "sleep", "media")
SCENE_LABEL = {
    "idle": "Sẵn sàng", "listen": "Đang nghe", "think": "Đang nghĩ", "research": "Đang tìm hiểu", "locate": "Định vị",
    "vision": "Camera", "briefing": "Bản tin", "focus": "Tập trung", "alert": "Cảnh báo", "success": "Xong",
    "sleep": "Chế độ ngủ", "media": "Đang phát nhạc",
}
CORE_LABEL = {"idle": "Sẵn sàng", "listening": "Đang nghe", "thinking": "Đang nghĩ", "speaking": "Đang nói", "alert": "Cảnh báo", "sleep": "Đang ngủ"}
NONE = "—"  # no reading
WEEKDAY = ("Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy", "Chủ Nhật")
ENV_STALE_S = 15 * 60  # the same rule as the Idle screen: a sensor silent for 15 minutes shows no reading
ID = re.compile(r"^[a-z0-9_-]+$")


# --- state ------------------------------------------------------------------------------------------------------------

@dataclass
class State:
    room: str = "bedroom"  # the room whose readings the home page shows (VEGA_ROOM)
    conn: str = "offline"  # live | reconnecting | offline
    room_names: dict = field(default_factory=dict)
    env: dict | None = None  # room_name, temp, hum, co2, ts
    co2_threshold: float = 1000
    presence: bool | None = None
    core: str = "idle"
    pi: dict | None = None  # cpu, temp, mem, uptime
    net: float | None = None  # latency ms
    ai: dict | None = None  # spent, budget
    ci: dict | None = None  # repo, failed
    next: dict | None = None  # title, detail, at (epoch s)
    pc: dict | None = None  # online, host, disk (drive, free, used), focus (VEGAS's Focus mode); None until vega/system/pc_summary arrives
    weather: dict | None = None  # sky, temp, min, max, rain, ts (v37): outside
    health: list = field(default_factory=list)  # keys of the Pi's open health problems (the retained `health` event, v27)


def text(v, limit: int) -> str | None:
    """A string from the network, NFC (Vietnamese marks as one glyph) and cut to the contract's length; else None."""
    if not isinstance(v, str) or not v.strip():
        return None
    return unicodedata.normalize("NFC", v.strip())[:limit]


def num(v, lo: float = -math.inf, hi: float = math.inf) -> float | None:
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) or not lo <= v <= hi:
        return None
    return float(v)


def when(iso, fallback: float) -> float:
    if isinstance(iso, str):
        try:
            return datetime.fromisoformat(iso.replace("Z", "+00:00")).timestamp()
        except ValueError:
            pass
    return fallback


def payload(raw: bytes):
    try:
        d = json.loads(raw)
    except (ValueError, UnicodeDecodeError):
        return None
    # every JSON payload of the contract carries v; another value is ignored
    return d if isinstance(d, dict) and d.get("v") == PAYLOAD_VERSION else None


def scene_of(d: dict) -> dict | None:
    """The fields of a `vega/ui/scene` message the small screen uses, checked; None if it is not a scene."""
    if d.get("scene") not in SCENES:
        return None
    data = d.get("data") if isinstance(d.get("data"), dict) else {}
    ttl = d.get("ttl")
    return {
        "scene": d["scene"],
        "status": text(d.get("status"), 60),
        "ttl": ttl if isinstance(ttl, int) and not isinstance(ttl, bool) and 1 <= ttl <= 86_400 else None,
        "ts": d.get("ts"),
        "data": {
            "transcript": text(data.get("transcript"), 300), "plan": text(data.get("plan"), 200),
            "title": text(data.get("title"), 120), "error": text(data.get("error"), 300), "note": text(data.get("note"), 160),
            "minutes": data.get("minutes") if isinstance(data.get("minutes"), int) and 1 <= data["minutes"] <= 180 else None,
            "confirm": data.get("confirm") is True, "snooze": data.get("snooze") is True,
        },
    }


def pc_of(d: dict) -> dict | None:
    """A `vega/system/pc_summary` message checked field by field; None without a valid `online`. A bad disk is dropped
    alone, so the PC still shows on or off. The brain sends `focus` only while Focus is on (as the contract's parser reads it)."""
    if not isinstance(d.get("online"), bool):
        return None
    disk = d.get("disk") if isinstance(d.get("disk"), dict) else {}
    drive, free, used = disk.get("drive"), num(disk.get("freeGb"), 0), num(disk.get("usedPct"), 0, 100)
    ok = isinstance(drive, str) and DRIVE.match(drive) and free is not None and used is not None
    return {
        "online": d["online"], "host": text(d.get("host"), 40),
        "disk": {"drive": drive, "free": free, "used": used} if ok else None,
        "focus": d.get("focus") is True,
    }


def health_chip(s: State) -> str | None:
    """The red chip of the header while the Pi has open health problems (stability review P0 #3): it stays until they are
    fixed, so a silent watchdog is not forgotten for days. None when all is well."""
    n = len(s.health)
    if not n:
        return None
    if "watch" in s.health:
        return "Pi 3 im lặng" + (f" +{n - 1}" if n > 1 else "")
    return f"{n} lỗi hệ thống"


def pc_on(s: State) -> bool:
    return bool(s.pc and s.pc["online"])


def scene_expires(scene: dict, now: float) -> float | None:
    """Epoch s at which a scene goes back to idle, or None if it never does (`ttl` counted from `ts`, else arrival)."""
    if scene["ttl"] is None:
        return None
    return when(scene["ts"], now) + scene["ttl"]


def apply(s: State, topic: str, raw: bytes, now: float):
    """Applies one MQTT message to `s` in place. Returns what is not state: ("scene", scene), ("asked", id, text),
    ("result", id, text, spoken text), ("announce", text), or None. Anything outside the contract is dropped, never raised."""
    if topic == "vega/ui/scene":
        d = payload(raw) if raw else None
        sc = scene_of(d) if d else None
        return ("scene", sc) if sc else None
    d = payload(raw) if not topic.endswith("/availability") else None
    if d is None:
        return None
    if topic == "vega/system/command":  # only what was said aloud: a typed question may be meant for one pair of eyes
        cid, said = text(d.get("id"), 64), text(d.get("text"), 500)
        return ("asked", cid, said) if d.get("via") == "voice" and cid and said else None
    if topic == "vega/system/events" or (topic.startswith("vega/system/events/") and topic.count("/") == 3):
        t = d.get("type")
        if t == "command_result" and text(d.get("id"), 64) and isinstance(d.get("result"), str):
            full = text(d["result"], 2000) or ""
            return ("result", d["id"], full, text(d.get("speak"), 300) or full)
        if t == "announce" and text(d.get("text"), 300):
            return ("announce", text(d["text"], 300))
        if t == "ci" and text(d.get("repo"), 80) and isinstance(d.get("failed"), int):
            s.ci = {"repo": text(d["repo"], 80), "failed": d["failed"]}
        elif t == "next_event" and text(d.get("title"), 80) and isinstance(d.get("at"), str):
            s.next = {"title": text(d["title"], 80), "detail": text(d.get("detail"), 80), "at": when(d["at"], now)}
        elif t == "weather" and d.get("sky") in SKY and None not in (w := [num(d.get(k), -60, 100) for k in ("temp_c", "min_c", "max_c", "rain_pct")]):
            s.weather = {"sky": d["sky"], "temp": w[0], "min": w[1], "max": w[2], "rain": w[3], "ts": when(d.get("ts"), now)}
        elif t == "co2_series" and num(d.get("threshold_ppm"), 1) is not None:
            s.co2_threshold = num(d["threshold_ppm"])
        elif t == "health" and isinstance(d.get("problems"), list):
            s.health = [p["key"] for p in d["problems"][:20] if isinstance(p, dict) and isinstance(p.get("key"), str) and ID.match(p["key"])]
        elif t == "llm_usage" and num(d.get("spent_usd"), 0) is not None and num(d.get("budget_usd"), 0) is not None:
            s.ai = {"spent": d["spent_usd"], "budget": d["budget_usd"]}
        return None
    if topic == "vega/system/pi":
        s.pi = {"cpu": num(d.get("cpu_pct"), 0, 100), "temp": num(d.get("temp_c"), -50, 150),
                "mem": num(d.get("mem_pct"), 0, 100), "uptime": num(d.get("uptime_s"), 0)}
        return None
    if topic == "vega/system/pc_summary":
        s.pc = pc_of(d) or s.pc  # a bad message leaves what was shown
        return None
    if topic == "vega/system/net":
        s.net = num(d.get("latency_ms"), 0)
        return None
    if topic == "vega/desk/core/state":
        if d.get("state") in CORE_LABEL:
            s.core = d["state"]
        return None
    p = topic.split("/")
    if len(p) != 4 or p[0] != "vega" or p[1] in ("system", "ui") or not ID.match(p[1]) or not ID.match(p[2]):
        return None
    room, leaf = p[1], p[3]
    if leaf == "meta" and text(d.get("room_name"), 40):
        s.room_names[room] = text(d["room_name"], 40)
        if s.env and room == s.room:
            s.env["room_name"] = s.room_names[room]
    elif leaf == "state" and room == s.room:
        # field by field, so partial states from separate sensors do not erase each other
        t, h, c = num(d.get("temp_c"), -50, 150), num(d.get("humidity"), 0, 100), num(d.get("co2_ppm"), 0, 100_000)
        if t is not None or h is not None or c is not None:
            prev = s.env or {}
            s.env = {
                "room_name": s.room_names.get(room) or prev.get("room_name"),
                "temp": t if t is not None else prev.get("temp"),
                "hum": h if h is not None else prev.get("hum"),
                "co2": c if c is not None else prev.get("co2"),
                "ts": when(d.get("ts"), now),
            }
        if isinstance(d.get("presence"), bool):
            s.presence = d["presence"]
    return None


# --- navigation (knob, keys and touch) ---------------------------------------------------------------------------------

@dataclass(frozen=True)
class Nav:
    page: int = 0
    in_list: bool = False
    item: int = 0
    prompt: tuple | None = None  # (title, ((label, command or None), ...))
    choice: int = 0


def step(s: Nav, key: str) -> tuple[Nav, str | None]:
    """One knob event (up, down, enter, back). Returns the new state and a command to send, or None.
    A question from the brain always comes first."""
    d = 1 if key == "down" else -1 if key == "up" else 0
    if s.prompt:
        choices = s.prompt[1]
        if d:
            return replace(s, choice=(s.choice + d) % len(choices)), None
        send = choices[s.choice][1] if key == "enter" else None
        return replace(s, prompt=None, choice=0), send
    if s.in_list:
        items = LISTS[PAGES[s.page]]
        if d:
            return replace(s, item=(s.item + d) % len(items)), None
        send = items[s.item][1] if key == "enter" else None
        return replace(s, in_list=False), send
    if d:
        return replace(s, page=(s.page + d) % len(PAGES)), None
    if key == "enter" and PAGES[s.page] in LISTS:
        return replace(s, in_list=True, item=0), None
    if key == "back":
        return replace(s, page=0), None
    return s, None


def tap(s: Nav, index: int | None = None, side: int = 1) -> tuple[Nav, str | None]:
    """A tap on a listed choice or command tile (its index), or elsewhere on the left (-1) or right (1) half.
    A tapped choice or command is sent at once; a side tap turns the page (not inside a list or question)."""
    if s.prompt:
        return step(replace(s, choice=index), "enter") if index is not None else (s, None)
    if index is not None:
        return step(replace(s, in_list=True, item=index), "enter") if PAGES[s.page] in LISTS else (s, None)
    if s.in_list:
        return s, None
    return step(s, "down" if side > 0 else "up")


def answer_s(s: str) -> float:
    """How long an answer stands: a little longer than reading it aloud takes."""
    return min(25.0, max(8.0, 4 + len(s) / 14))


def prompt_of(scene: dict) -> tuple | None:
    """The question an alert scene asks, or None. Cancel is listed first so a stray press never confirms."""
    if scene["scene"] != "alert":
        return None
    d = scene["data"]
    # a Confirm card's title is a label ("confirm action"); the question itself is in error
    title = (d["error"] if d["confirm"] else None) or d["title"] or d["note"] or "Xác nhận"
    if d["confirm"]:
        return title, (("Huỷ", "no"), ("Đồng ý", "yes"))
    if d["snooze"]:
        return title, (("Đã xem", None), ("Báo lại 10 phút", "snooze"))
    return None


def scene_text(scene: dict) -> tuple[str, str]:
    """Heading and one line for a scene on the small screen."""
    d, name = scene["data"], scene["scene"]
    line = {
        "listen": d["transcript"] or "…",
        "think": d["plan"] or "",
        "research": d["title"] or "",
        "focus": f"{d['minutes']} phút" if d["minutes"] else "",
        "alert": d["title"] or d["error"] or d["note"] or "",
        "success": d["title"] or "",
        "media": d["title"] or "",
    }.get(name, scene["status"] or "")
    return SCENE_LABEL[name], line


# --- what each page shows ------------------------------------------------------------------------------------------------

def rnd(v: float) -> int:
    return math.floor(v + 0.5)  # as JavaScript's Math.round, not Python's round-half-even


def pct(v) -> str:
    return NONE if v is None else f"{rnd(v)}%"


def vi(s: str) -> str:
    return s.replace(".", ",")  # 23,5


def deg(v) -> str:
    return NONE if v is None else f"{vi(f'{v:.1f}')}°C"


def in_vi(s: float) -> str:
    if s <= 0:
        return "bây giờ"
    m = int(s // 60)
    return f"{m // 60} giờ {m % 60:02d} phút nữa" if m >= 60 else f"{m} phút nữa"


def gb(v: float) -> str:
    return vi(f"{v:.1f} GB") if v < 10 else f"{rnd(v)} GB"


def uptime_vi(s: float) -> str:
    """Short enough for a third of the 320 px screen: 50 phút, 31 giờ, 5 ngày."""
    h = int(s // 3600)
    return f"{h // 24} ngày" if h >= 48 else f"{h} giờ" if h else f"{int(s // 60)} phút"


@dataclass
class PageView:
    title: str
    big: str  # one big figure (or short text) under the title
    rows: list  # (label, value)
    warn: bool = False
    what: str = ""  # the big figure's own words, larger than the title: the class at 13:00


def next_line(s: State, now: float) -> str:
    """What comes next, for the idle clock: "13:00 · Giải tích · D9-102", "Thứ Sáu 07:00 · …" on another day; "" for none."""
    n = s.next
    if not n or n["at"] <= now:
        return ""
    t, today = time.localtime(n["at"]), time.localtime(now)
    day = "" if t[:3] == today[:3] else f"{WEEKDAY[t.tm_wday]} "
    return " · ".join(filter(None, (f"{day}{t.tm_hour:02d}:{t.tm_min:02d}", n["title"], n["detail"])))


# sky: its words and its icon (dashboard/src/mini/icons.ts), as in dashboard/src/mini/nav.ts
SKY = {"clear": ("Trời quang", "sun"), "cloudy": ("Có mây", "cloud"), "fog": ("Sương mù", "cloud"), "rain": ("Có mưa", "droplet"),
       "snow": ("Có tuyết", "cloud"), "storm": ("Có dông", "cloud")}


class Face(NamedTuple):
    """One thing the idle screen shows for a while: an icon, a big value, a line under it and a fainter one."""
    key: str
    hue: str  # of the drifting lights and of the light that sweeps it in
    icon: str
    big: str
    under: str
    line: str = ""


def idle_faces(s: State, now: float) -> list:
    """What the idle screen turns through, the clock first. Only what is known and fresh."""
    t, w, e, n = time.localtime(now), s.weather, s.env, s.next
    faces = [Face("clock", "blue", "", f"{t.tm_hour:02d}:{t.tm_min:02d}", f"{WEEKDAY[t.tm_wday]}, {t.tm_mday} tháng {t.tm_mon}", next_line(s, now))]
    if w and now - w["ts"] < 3 * 3600:
        rain = f" · {'' if w['sky'] == 'rain' else 'mưa '}{rnd(w['rain'])} %" if w["rain"] >= 20 else ""
        faces.append(Face("weather", "teal", SKY[w["sky"]][1], f"{rnd(w['temp'])}°", SKY[w["sky"]][0] + rain, f"Hôm nay {rnd(w['min'])}° đến {rnd(w['max'])}°"))
    if e and e.get("temp") is not None:
        more = [f"ẩm {rnd(e['hum'])} %" if e.get("hum") is not None else "", f"CO₂ {rnd(e['co2'])} ppm" if e.get("co2") is not None else ""]
        faces.append(Face("room", "blue", "home", f"{rnd(e['temp'])}°", e.get("room_name") or "Trong phòng", " · ".join(filter(None, more))))
    if n and 60 <= n["at"] - now < 12 * 3600:  # a span, never a second time of day: it would be read as the clock
        mins = int((n["at"] - now) // 60)
        left = f"{mins} phút" if mins < 60 else f"{mins // 60} giờ" + (f" {mins % 60}" if mins % 60 else "")
        faces.append(Face("next", "violet", "clock", left, f"nữa tới {n['title']}", n["detail"] or ""))
    return faces


CLOCK_S, FACE_S, SWEEP_S = 14.0, 7.0, 0.9  # how long the clock and each other face stands; how long the change takes


def idle_turn(count: int, idle: float) -> tuple:
    """(face shown, face before it, 0..1 of the change) `idle` s into the idle screen."""
    if count < 2:
        return 0, 0, 1.0
    at = idle % (CLOCK_S + FACE_S * (count - 1))
    i = 0 if at < CLOCK_S else 1 + int((at - CLOCK_S) // FACE_S)
    since = at if i == 0 else at - CLOCK_S - FACE_S * (i - 1)
    if i == 0 and idle < CLOCK_S:
        return 0, 0, 1.0  # the intro has just brought the clock
    return i, (i - 1) % count, min(1.0, since / SWEEP_S)


def page_view(page: str, s: State, now: float) -> PageView:
    if page == "home" and s.env is None and s.presence is None:  # no sensor board: what the house does know, not five dashes
        n = s.next if s.next and s.next["at"] > now else None
        today, t = time.localtime(now), time.localtime(n["at"] if n else now)
        p = s.pi or {}
        return PageView(
            title=WEEKDAY[t.tm_wday] if not n or t[:3] != today[:3] else "Tiếp theo",
            what=", ".join(filter(None, (n["title"], n["detail"]))) if n else f"tháng {t.tm_mon}",
            big=f"{t.tm_hour:02d}:{t.tm_min:02d}" if n else str(t.tm_mday),  # nothing known ahead: the date
            rows=[
                ("Máy tính", NONE if not s.pc else "Đang bật" if s.pc["online"] else "Đã tắt"),
                ("Pi 4", deg(p.get("temp"))),
                ("Mạng", NONE if s.net is None else f"{rnd(s.net)} ms"),
                ("VEGAS", CORE_LABEL[s.core] if s.conn == "live" else "Chưa nối"),
            ],
        )
    if page == "home":
        e = s.env or {}
        fresh = bool(e) and now - e["ts"] <= ENV_STALE_S
        co2 = e.get("co2") if fresh else None
        return PageView(
            title=e.get("room_name") or s.room_names.get(s.room) or "Phòng",
            big=deg(e.get("temp") if fresh else None),
            warn=co2 is not None and co2 >= s.co2_threshold,
            rows=[
                ("Độ ẩm", pct(e.get("hum") if fresh else None)),
                ("CO₂", NONE if co2 is None else f"{rnd(co2)} ppm"),
                ("Có người", NONE if s.presence is None else "Có" if s.presence else "Không"),
                ("VEGAS", CORE_LABEL[s.core] if s.conn == "live" else "Chưa nối"),
            ],
        )
    if page == "system":
        p = s.pi or {}
        rows = [
            ("CPU", pct(p.get("cpu"))),
            ("RAM", pct(p.get("mem"))),
            ("Chạy được", uptime_vi(p["uptime"]) if p.get("uptime") else NONE),
            ("Mạng", NONE if s.net is None else f"{rnd(s.net)} ms"),
        ]
        if s.ai:
            rows.append(("AI hôm nay", vi(f"${s.ai['spent']:.2f}/{round(s.ai['budget'], 2):g}")))  # fits a third of the screen
        if s.ci and s.ci["failed"] > 0:
            rows.append(("CI lỗi", f"{s.ci['failed']} · {s.ci['repo']}"))
        return PageView("Pi 4", deg(p.get("temp")), rows, (p.get("temp") or 0) >= 75)
    if page == "next":
        n = s.next
        if n:
            t = time.localtime(n["at"])
            at = f"lúc {t.tm_hour:02d}:{t.tm_min:02d}" + (f" · {n['detail']}" if n["detail"] else "")
            return PageView("Việc tiếp theo", in_vi(n["at"] - now), [(at, n["title"])])  # the title is the bold line
        return PageView("Việc tiếp theo", "Chưa có việc nào", [])
    if page == "pc":
        p = s.pc
        if not p:
            return PageView("Máy tính", NONE, [("Ổ đĩa trống", NONE), ("Tập trung", NONE)])
        k = p["disk"]
        return PageView(
            title=p["host"] or "Máy tính",
            big="Đang bật" if p["online"] else "Đã tắt",
            warn=bool(k) and k["used"] > DISK_FULL_PCT,
            rows=[
                (f"Ổ {k['drive']} trống", gb(k["free"])) if k else ("Ổ đĩa trống", NONE),
                ("Tập trung", "Đang bật" if p["focus"] else "Không"),
            ],
        )
    return PageView("Lệnh nhanh", "", [])
