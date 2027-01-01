#!/usr/bin/env python3
"""VEGA mini: draws the VEGAS front screen straight onto the 2.8" SPI panel (/dev/fb0, 320x240 RGB565), no browser.
Reads the knob (keys from vega-knob) and the XPT2046 touch chip with evdev, the house over MQTT (user `ui`, the same
topics as the dashboard). The pages and their rules are in mini_model.py; this file only draws and does the I/O.
The look follows dashboard/mini.html (Mono: black, a white hero card); the icons are read from dashboard/src/mini/icons.ts.

    vega_mini.py               run (the vega-mini service, infra/pi/setup.sh --mini-screen)
    vega_mini.py --calibrate   tap five crosses, save the touch calibration (stop the service first)
    vega_mini.py --png FILE    draw one sample frame to a PNG, no screen needed
Environment: VEGA_MQTT_HOST, VEGA_MQTT_PORT, VEGA_MQTT_USER, VEGA_MQTT_PASS, VEGA_ROOM, VEGA_FB, VEGA_TOUCH_CAL.
"""

import functools
import io
import json
import math
import os
import queue
import re
import select
import sys
import time
from dataclasses import replace

from PIL import Image, ImageChops, ImageColor, ImageDraw, ImageFilter, ImageFont

import mini_model as m

W, H, S = 320, 240, 2  # drawn at twice the size and scaled down: PIL draws shapes without anti-aliasing
WHITE, INK, ACCENT = (255, 255, 255), (15, 31, 61), (29, 107, 255)
CONN = {"live": (48, 209, 88), "reconnecting": (217, 115, 13), "offline": (255, 69, 58)}
# every colour of the screen, by role (dashboard/mini.html uses the same ones): Mono, black with a white hero card
P = {
    "wall": ((0, (16, 16, 17)), (1, (0, 0, 0))),  # the backdrop, also behind scenes
    "head": (245, 245, 245), "head_dim": (245, 245, 245, 140),  # clock, VEGAS and the quick commands title
    "hero": ((250, 250, 250), (224, 224, 226)), "glow": (WHITE, 0),  # big card and anything on; its corner light
    "hero_ink": (12, 12, 14), "hero_dim": (12, 12, 14, 150),
    "tile": (255, 255, 255, 16), "line": (255, 255, 255, 24), "ink": (245, 245, 245), "dim": (245, 245, 245, 115),
    "icon": (245, 245, 245), "accent": (245, 245, 245), "dot": (255, 255, 255, 45),
    "warn": (255, 159, 10), "pill": ((255, 159, 10), (40, 20, 0)), "alarm": ((255, 69, 58), WHITE),
    "shadow": ((0, 0, 0), 2.0), "scrim": (0, 0, 0, 160), "sheet": (30, 30, 32, 252), "sep": (255, 255, 255, 28),
    "off": (112, 112, 115),  # a button that cannot act now: solid, as Pillow draws text without its colour's alpha
}
# the orb's colours, inner edge to outer (packages/brand/tokens.json `waves.dark`; test_mini.py compares them)
WAVES = {"blue": ("#1450E0", "#2E9BFF", "#7FD4FF"), "teal": ("#0C8F86", "#40E8C8", "#D2FFF5"),
         "violet": ("#5B35D6", "#A97CFF", "#EADFFF"), "red": ("#C21F3F", "#FF5C77", "#FFD0D8")}
SCENE_HUE = {"listen": "teal", "think": "violet", "research": "violet", "alert": "red"}  # else blue
SKY = P["hero"]  # passed to rounded(): fills with sky(), the hero colour
HERE = os.path.dirname(os.path.abspath(__file__))
MANROPE = "/usr/share/fonts/truetype/manrope/Manrope-"  # fonts-manrope: has the Vietnamese marks and the ₂ of CO₂
DEJAVU = "/usr/share/fonts/truetype/dejavu/DejaVuSans"
WEIGHT = {300: "Light", 400: "Regular", 500: "Medium", 600: "SemiBold"}
ROW_ICON = {"Độ ẩm": "droplet", "CO₂": "cloud", "Có người": "user", "VEGAS": "ring", "CPU": "cpu", "RAM": "db",
            "Chạy được": "clock", "Mạng": "wifi", "AI hôm nay": "sparkles", "CI lỗi": "alert", "Tập trung": "target",
            "Máy tính": "desktop", "Pi 4": "cpu"}
# a drive's tile ("Ổ C: trống") takes "db"
ACTION_ICON = {"bản tin sáng": "sun", "xem camera": "camera", "tập trung 25 phút": "target", "dừng tập trung": "stop", "chế độ ngủ": "moon",
               "khoá máy tính": "lock", "tắt tiếng máy tính": "mute", "bật tiếng máy tính": "volume"}
PC_COMMANDS = {c for _, c in m.PC_ACTIONS}
SCENE_ICON = {"listen": "mic", "think": "sparkles", "research": "search", "locate": "pin", "vision": "camera", "briefing": "sun",
              "focus": "target", "alert": "alert", "success": "check", "sleep": "moon", "media": "music"}
SWIPE_PX, HOLD_S = 40, 0.6
PULSE = {"listen": 1.7, "think": 0.8, "research": 0.8}  # scenes of VEGAS at work: how fast the orb's waves flow
TOAST_CHARS = 90  # a longer reply to a button gets the whole screen
LABELS = {cmd: label for items in m.LISTS.values() for label, cmd in items}  # what a button sends -> what it says
SLIDE_S, FADE_S = 0.24, 0.18  # a page turn, a scene or alert or toast coming or going
IDLE_S, INTRO_S, AMBIENT_IN_S = 60, 2.6, 0.8  # a minute with no key or touch: the VEGAS intro, then the ambient clock
NUM = re.compile(r"^(\d[\d.,]*)\s?(%|ppm|ms|GB)$")  # a reading drawn big with its unit small (58 %, 1180 ppm)


def load_icons() -> dict:
    for path in (os.path.join(HERE, "icons.ts"), os.path.join(HERE, "../../../dashboard/src/mini/icons.ts")):
        try:
            src = open(path, encoding="utf-8").read()
        except OSError:
            continue
        block = src[src.index("ICONS = {"):src.index("} as const")]
        return dict(re.findall(r"(\w+):\s*'([^']+)'", block))
    return {}


ICONS = load_icons()


# --- drawing helpers (coordinates in screen pixels; everything is multiplied by S here) -----------------------------

@functools.cache
def font(size: float, weight: int = 400, display: bool = False):
    name = "ExtraLight" if display else WEIGHT[weight]  # display: the large readings, thinner
    for path in (f"{MANROPE}{name}.ttf", DEJAVU + ("-Bold.ttf" if weight >= 600 else ".ttf")):
        try:
            return ImageFont.truetype(path, round(size * S))
        except OSError:
            pass
    return ImageFont.load_default(round(size * S))


def width(f, s: str) -> float:
    return f.getlength(s) / S


def fit(f, s: str, w: float) -> str:
    """`s` cut with an ellipsis to `w` pixels."""
    if width(f, s) <= w:
        return s
    while s and width(f, s + "…") > w:
        s = s[:-1]
    return s.rstrip() + "…"


def wrap(f, s: str, w: float, lines: int) -> list:
    """`s` broken on spaces into at most `lines` lines of `w` pixels; the last one ends with an ellipsis if cut."""
    words, out = s.split(), []
    i = 0
    while i < len(words) and len(out) < lines:
        if len(out) == lines - 1:  # the last line takes the rest
            out.append(fit(f, " ".join(words[i:]), w))
            break
        cur = words[i]
        i += 1
        while i < len(words) and width(f, f"{cur} {words[i]}") <= w:
            cur = f"{cur} {words[i]}"
            i += 1
        out.append(fit(f, cur, w))
    return out


def text(d, x, y, s, size, weight=400, fill=INK, anchor="ls", display=False):
    d.text((x * S, y * S), s, font=font(size, weight, display), fill=fill, anchor=anchor)


def box(x0, y0, x1, y1):
    return [round(x0 * S), round(y0 * S), round(x1 * S) - 1, round(y1 * S) - 1]


@functools.cache
def gradient(w: int, h: int, stops: tuple) -> Image.Image:
    """A top-to-bottom gradient of w x h real pixels through `stops` ((position 0..1, colour), ...)."""
    col = Image.new("RGB", (1, h))
    for y in range(h):
        t = y / max(h - 1, 1)
        for (p0, c0), (p1, c1) in zip(stops, stops[1:]):
            if t <= p1:
                k = (t - p0) / (p1 - p0)
                col.putpixel((0, y), tuple(round(a + (b - a) * k) for a, b in zip(c0, c1)))
                break
    return col.resize((w, h))


@functools.cache
def sky(w: int, h: int) -> Image.Image:
    """The blue of cards and scenes, w x h real pixels: the sky gradient with a soft light in the top-right corner."""
    img = gradient(w, h, ((0, P["hero"][0]), (1, P["hero"][1]))).copy()
    glow, r = Image.new("L", (w, h)), max(w, h) * 0.6
    ImageDraw.Draw(glow).ellipse([w - r, -r, w + r, r], fill=P["glow"][1])
    img.paste(P["glow"][0], (0, 0), glow.filter(ImageFilter.GaussianBlur(r / 2)))
    return img


def rounded(img, b, r, fill):
    """A rounded box filled with a colour (RGBA blends) or, for SKY, the hero colour of cards."""
    x0, y0, x1, y1 = box(*b)
    if isinstance(fill[0], tuple):
        mask = Image.new("L", (x1 - x0 + 1, y1 - y0 + 1))
        ImageDraw.Draw(mask).rounded_rectangle([0, 0, mask.width - 1, mask.height - 1], r * S, fill=255)
        img.paste(sky(mask.width, mask.height), (x0, y0), mask)
    else:
        ImageDraw.Draw(img, "RGBA").rounded_rectangle([x0, y0, x1, y1], r * S, fill=fill)


def shadow(img, boxes, alpha=0.15):
    """The soft shadow under cards (CSS 0 2px 8px)."""
    mask = Image.new("L", img.size)
    d = ImageDraw.Draw(mask)
    for b, r in boxes:
        x0, y0, x1, y1 = box(b[0], b[1] + 2, b[2], b[3] + 2)
        d.rounded_rectangle([x0, y0, x1, y1], r * S, fill=min(255, round(255 * alpha * P["shadow"][1])))
    img.paste(P["shadow"][0], (0, 0), mask.filter(ImageFilter.GaussianBlur(4 * S)))


@functools.cache
def icon_mask(name: str, px: float):
    """Alpha mask of one icon (24-unit grid, 2px round stroke) at px pixels, or None without cairosvg or the icon."""
    try:
        import cairosvg
    except ImportError:
        return None
    if name not in ICONS:
        return None
    size = round(px * S)
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="{size}" height="{size}"><path d="{ICONS[name]}" '
           'fill="none" stroke="#000" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>')
    return Image.open(io.BytesIO(cairosvg.svg2png(bytestring=svg.encode()))).getchannel("A")


def icon(img, name, x, y, px, color):
    mask = icon_mask(name, px)
    if mask:
        img.paste(color, (round(x * S), round(y * S)), mask)


def orb(img, cx, cy, r, hue="blue", t=1.3, part=1.0):
    """The VEGAS orb: thin closed waves side by side, as dashboard/src/desk/orb.tsx draws it. `t` moves them; `part` (0..1)
    of the round is drawn, from the top."""
    c = [ImageColor.getrgb(x) for x in WAVES[hue]]
    g = glow_sprite(round(r * S * 1.2), 46)
    img.paste(c[1], (round(cx * S - g.width / 2), round(cy * S - g.height / 2)), g.point(lambda v: round(v * part)) if part < 1 else g)
    d = ImageDraw.Draw(img, "RGBA")
    n, strands = 120, 14
    for i in range(strands):
        u = i / (strands - 1)
        mean, k, f = 1 - abs(2 * u - 1), int(u >= 0.5), u * 2 % 1 if u < 1 else 1
        pts = []
        for j in range(round(n * part) + 1):
            a = j / n * 2 * math.pi
            y = math.sin(6 * a + t + u * 3) * 0.5 + math.sin(9 * a - t * 0.8 - u * 3.6) * 0.32 + math.sin(4 * a + t * 0.6 + u * 2.2) * 0.35
            q = r * S * (1 + 0.14 * y + (u - 0.5) * 0.1)
            pts.append((cx * S + math.sin(a) * q, cy * S - math.cos(a) * q))
        if len(pts) > 1:
            d.line(pts, fill=(*(round(x + (y - x) * f) for x, y in zip(c[k], c[k + 1])), round(255 * (0.3 + 0.5 * mean))), width=S)


# --- the screen ------------------------------------------------------------------------------------------------------

def render(st: m.State, nav: m.Nav, scene, toast: str, now: float, finger=None, answer=None):
    """One frame (320x240 RGB) and its touch targets: [((x0, y0, x1, y1), index), ...] for the listed choices or commands.
    `finger` (x, y): a finger is down there, shown at once although the tap acts when it lifts."""
    img = gradient(W * S, H * S, P["wall"]).copy()
    if answer and not nav.prompt:
        draw_answer(img, answer, now)
        return img.reduce(S), []
    if scene and scene["scene"] != "idle" and not nav.prompt:  # a question shows over the dimmed page, not its scene
        draw_scene(img, scene, now)  # alone: it covers the page, and its waves need the time
        if toast:
            draw_toast(img, toast)
        return img.reduce(S), []
    d = ImageDraw.Draw(img, "RGBA")
    hits = []
    page = m.PAGES[nav.page]
    v = m.page_view(page, st, now)

    # header: clock on the left, VEGAS and the connection dot on the right
    t = time.localtime(now)
    text(d, 12, 15, f"{t.tm_hour:02d}:{t.tm_min:02d}", 12, 600, P["head"], "lm")
    d.ellipse(box(302, 12, 308, 18), fill=CONN.get(st.conn, CONN["offline"]))
    text(d, 297, 15, "VEGAS", 10, 600, P["head_dim"], "rm")
    chip = m.health_chip(st)
    if chip:  # fixed until the problem is fixed: the Telegram reminder comes only once a day
        pill_at(d, 250, 15, chip, colors=P["alarm"])

    # big card (home, next) or strip (system) in solid blue, tiles in white
    if page in ("home", "next"):
        top, body, cols = (12, 28, 136, 222), (142, 28, 308, 222), 2
    elif page in ("system", "pc"):
        top, body, cols = (12, 28, 308, 62), (12, 68, 308, 222), 3
    else:
        top, body, cols = None, (12, 52, 308, 204), 3
    readings = [] if page == "actions" else v.rows  # then the page's commands
    items = list(enumerate([*readings, *m.LISTS.get(page, ())]))
    n = len(items)
    if n == 4:
        cols = 2
    rows = 2 if page == "pc" else -(-n // cols) or 1
    th = (body[3] - body[1] - 6 * (rows - 1)) / rows
    tiles = []
    for i, it in items:
        r, c = divmod(i, cols)
        k = cols if r < rows - 1 else n - cols * r  # the last row fills the width: no hole beside it
        if page == "pc":  # its readings in one row, its buttons in the next, each row filling the width
            r, c, k = (0, i, len(readings)) if i < len(readings) else (1, i - len(readings), len(m.PC_ACTIONS))
        tw = (body[2] - body[0] - 6 * (k - 1)) / k
        x0 = body[0] + c * (tw + 6)
        y0 = body[1] + r * (th + 6)
        tiles.append((i, it, (x0, y0, body[2] if n == 1 else x0 + tw, y0 + th)))
    strip = page in ("system", "pc")
    off = page == "pc" and not m.pc_on(st)  # the PC's buttons are dimmed while it is off or unknown
    shadow(img, ([(top, 14 if strip else 18)] if top and items else []) + [(b, 14) for i, _, b in tiles if not (off and i >= len(readings))])

    pill = {"home": "CO₂ cao", "system": "Nóng", "pc": "Ổ sắp đầy"}.get(page, "") if v.warn else ""
    empty = page == "next" and not v.rows
    if empty:
        orb(img, 160, 96, 32)
        text(d, 160, 158, v.big, 15, 600, P["ink"], "ma")
        text(d, 160, 180, "Sếp nói “nhắc tôi…” là em nhớ.", 12, 400, P["dim"], "ma")
    elif page == "actions":
        text(d, 12, 28, v.title, 15, 600, P["head"], "la")
    elif strip:
        rounded(img, top, 14, SKY)
        text(d, 24, 45, fit(font(11, 500), v.title, 120), 11, 500, P["hero_dim"], "lm")  # pc: the host, up to 40 letters
        x = 296
        if pill:
            x = pill_at(d, x, 45, pill) - 6
        big_at(d, x, 53, v.big, 22, 11, 8, "right")
    else:
        rounded(img, top, 18, SKY)
        text(d, 24, 49, fit(font(11, 500), v.title, 100), 11, 500, P["hero_dim"])
        y = 212
        if pill:
            pill_at(d, 24, y - 9, pill, "left")
            y -= 24
        if page == "next":
            lines = wrap(font(24, 300, True), v.big, 100, 3)
            for k, line in enumerate(reversed(lines)):
                text(d, 24, y - 4 - k * 25, line, 24, 300, P["hero_ink"], display=True)
        else:
            big_at(d, 24, y - 8, v.big, 38 if v.what else 46, 16, 22, "left")  # 13:00 is wider than 26,4
            for k, line in enumerate(wrap(font(15, 600), v.what, 100, 4) if v.what else ()):
                text(d, 24, 72 + k * 19, line, 15, 600, P["hero_ink"])

    for i, it, b in tiles:
        if i >= len(readings):
            j = i - len(readings)
            label, command = it
            sel = nav.in_list and j == nav.item
            rounded(img, b, 14, SKY if sel else P["tile"])
            if not sel:
                d.rounded_rectangle(box(*b), 14 * S, outline=P["line"], width=S)
            ink = P["hero_ink"] if sel else P["off"] if off else P["ink"]
            icon(img, ACTION_ICON.get(command, "ring"), b[0] + 9, b[1] + 8, 18, P["hero_ink"] if sel else P["off"] if off else P["icon"])
            lines = wrap(font(12, 600), label, b[2] - b[0] - 18, 2)
            for k, line in enumerate(reversed(lines)):
                text(d, b[0] + 9, b[3] - 9 - k * 14, line, 12, 600, ink)
            hits.append((b, j))  # a dimmed one too: tapped, it says why instead of turning the page
            continue
        label, value = it
        on = (label == "Có người" and value == "Có") or (label == "Tập trung" and value == "Đang bật")
        warn = (label == "CO₂" and v.warn) or label == "CI lỗi" or (label.startswith("Ổ ") and v.warn)
        rounded(img, b, 14, SKY if on else P["tile"])
        if not on:
            d.rounded_rectangle(box(*b), 14 * S, outline=P["line"], width=S)
        small = strip
        ink = P["hero_ink"] if on else P["warn"] if warn else P["ink"]
        icon(img, ROW_ICON.get(label, "db" if label.startswith("Ổ ") else "bell"), b[0] + 9, b[1] + (6 if small else 8), 15 if small else 18, ink if on or warn else P["icon"])
        bottom = b[3] - (5 if small else 7)
        inner = b[2] - b[0] - 18
        text(d, b[0] + 9, bottom - 3, fit(font(10, 500), label, inner), 10, 500, P["hero_dim"] if on else P["dim"])
        num = NUM.match(value)
        f, fu = font(20, 300, True), font(10, 500)
        if num and width(f, num[1]) + 2 + width(fu, num[2]) <= inner:
            text(d, b[0] + 9, bottom - 15, num[1], 20, 300, ink, display=True)
            text(d, b[0] + 11 + width(f, num[1]), bottom - 15, num[2], 10, 500, ink)
        elif page == "next":  # the reminder itself has the tile alone: larger, on as many lines as it needs
            for k, line in enumerate(reversed(wrap(font(17, 600), value, inner, 4))):
                text(d, b[0] + 9, bottom - 17 - k * 21, line, 17, 600, ink)
        elif value:
            text(d, b[0] + 9, bottom - 15, fit(font(13, 600), value, inner), 13, 600, ink)

    if page == "actions":
        hint = "Xoay để chọn · nhấn để gửi · giữ để thoát" if nav.in_list else "Chạm một lệnh để gửi · giữ để quay lại"
        text(d, 160, 216, hint, 10, 500, P["dim"], "ms")

    # page dots
    for i in range(len(m.PAGES)):
        x = 160 - 19 + i * 11
        d.ellipse(box(x, 228, x + 5, 233), fill=P["accent"] if i == nav.page else P["dot"])

    if nav.prompt:
        hits = draw_prompt(img, nav)
    if toast:
        draw_toast(img, toast)
    if finger:
        x, y = finger
        ImageDraw.Draw(img, "RGBA").ellipse(box(x - 16, y - 16, x + 16, y + 16), fill=(*P["accent"], 70), outline=(*P["accent"], 230), width=2 * S)
    return img.reduce(S), hits


def big_at(d, x, y, big, size, unit_size, raise_px, align):
    """A reading with its unit small and raised (23.5 °C), its baseline at y."""
    num, unit = (big[:-2], big[-2:]) if big.endswith("°C") else (big, "")
    f, fu = font(size, 300, True), font(unit_size, 400)
    total = width(f, num) + (1 + width(fu, unit) if unit else 0)
    x0 = x - total if align == "right" else x
    text(d, x0, y, num, size, 300, P["hero_ink"], display=True)
    if unit:
        text(d, x0 + width(f, num) + 1, y - raise_px, unit, unit_size, 400, P["hero_ink"])


def pill_at(d, x, y, s, align="right", colors=None):
    """The orange warning pill (or `colors`: fill, ink), vertically centred on y; returns its left edge."""
    fill, ink = colors or P["pill"]
    w = width(font(10, 600), s) + 14
    x0 = x - w if align == "right" else x
    d.rounded_rectangle(box(x0, y - 9, x0 + w, y + 9), 9 * S, fill=fill)
    text(d, x0 + 7, y, s, 10, 600, ink, "lm")
    return x0


def draw_scene(img, scene, now=0.0):
    """What VEGAS is doing: its orb with the scene's icon inside. On the dark wall: a scene can stay on for hours at night."""
    d = ImageDraw.Draw(img, "RGBA")
    label, line = m.scene_text(scene)
    lines = wrap(font(13), line, 288, 4) if line else []
    y = (H - (96 + 12 + 24 + (6 + len(lines) * 16 if lines else 0))) / 2
    name = scene["scene"]
    orb(img, 160, y + 48, 38, SCENE_HUE.get(name, "blue"), now * PULSE[name] if name in PULSE else 1.3)
    icon(img, SCENE_ICON.get(name, "ring"), 147, y + 35, 26, P["ink"])
    text(d, 160, y + 108, label, 20, 600, P["ink"], "ma")
    for k, s in enumerate(lines):
        text(d, 160, y + 138 + k * 16, s, 13, 400, P["dim"], "ma")


ANSWER_FITS = ((22, 27, 5), (18, 23, 6), (15, 19, 7))  # size, line height, lines: the largest that holds the whole answer


def draw_answer(img, answer, now=0.0):
    """What VEGAS has just said, large enough to read from the bed, under its orb and the question."""
    d = ImageDraw.Draw(img, "RGBA")
    asked, said = answer
    for size, step, most in ANSWER_FITS:
        lines = wrap(font(size, 600), said, 292, most + 1)
        if len(lines) <= most:
            break
    else:
        lines = wrap(font(size, 600), said, 292, most)
    orb(img, 160, 38, 21, "blue", now * 1.4)
    text(d, 160, 72, fit(font(12), asked, 280), 12, 400, P["dim"], "ma")
    y = 92 + (H - 8 - 92 - len(lines) * step) / 2
    for k, line in enumerate(lines):
        text(d, 160, y + k * step, line, size, 600, P["ink"], "ma")


def draw_prompt(img, nav):
    """The brain's question: a white alert over the dimmed page. Returns the choices' touch targets."""
    d = ImageDraw.Draw(img, "RGBA")
    d.rectangle([0, 0, W * S, H * S], fill=P["scrim"])
    title, choices = nav.prompt
    lines = wrap(font(16, 600), title, 220, 3)
    h = 16 + len(lines) * 19 + 14 + 41
    y = (H - h) / 2
    shadow(img, [((36, y, 284, y + h), 18)], 0.25)
    rounded(img, (36, y, 284, y + h), 18, P["sheet"])
    for k, s in enumerate(lines):
        text(d, 160, y + 16 + k * 19, s, 16, 600, P["ink"], "ma")
    yc = y + h - 41
    d.line([36 * S, yc * S, 284 * S, yc * S], fill=P["sep"], width=S)
    cw = 248 / len(choices)
    hits = []
    for i, (label, _) in enumerate(choices):
        x0 = 36 + i * cw
        if i == nav.choice:
            sel = Image.new("L", img.size)
            ImageDraw.Draw(sel).rounded_rectangle(box(36, y, 284, y + h), 18 * S, fill=255)
            cell = Image.new("L", img.size)
            ImageDraw.Draw(cell).rectangle(box(x0, yc + 1, x0 + cw, y + h), fill=31)
            img.paste(P["accent"], (0, 0), ImageChops.multiply(sel, cell))  # the cell, clipped to the alert's round corners
        if i:
            d.line([x0 * S, yc * S, x0 * S, (y + h) * S], fill=P["sep"], width=S)
        text(d, x0 + cw / 2, yc + 20.5, fit(font(16, 600 if i == 0 else 400), label, cw - 12), 16, 600 if i == 0 else 400, P["accent"], "mm")
        hits.append(((x0, yc, x0 + cw, y + h), i))
    return hits


def draw_toast(img, s):
    d = ImageDraw.Draw(img, "RGBA")
    lines = wrap(font(13, 500), s, 252, 4)
    h = 16 + max(24, 12 + len(lines) * 16)
    shadow(img, [((8, 8, 312, 8 + h), 16)], 0.2)
    rounded(img, (8, 8, 312, 8 + h), 16, P["sheet"])
    cy = 8 + h / 2
    rounded(img, (16, cy - 12, 40, cy + 12), 7, P["accent"])
    icon(img, "ring", 20.5, cy - 7.5, 15, P["sheet"][:3])
    ty = cy - (12 + len(lines) * 16) / 2
    text(d, 48, ty, "VEGAS", 10, 600, P["dim"], "la")
    for k, line in enumerate(lines):
        text(d, 48, ty + 12 + k * 16, line, 13, 500, P["ink"], "la")


# --- framebuffer ---------------------------------------------------------------------------------------------------

LUT_HI_R = [v & 0xF8 for v in range(256)]
LUT_HI_G = [v >> 5 for v in range(256)]
LUT_LO_G = [(v << 3) & 0xE0 for v in range(256)]
LUT_LO_B = [v >> 3 for v in range(256)]


@functools.cache
def dither(w: int, h: int) -> tuple:
    """4x4 ordered-dither offsets for the 5-bit (red, blue) and 6-bit (green) channels, w x h: without them the
    panel's 16-bit colour shows a soft gradient (the white hero card) as bands."""
    bayer = (0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5)
    out = []
    for div in (2, 4):  # 0..7 below a 5-bit step of 8, 0..3 below a 6-bit step of 4
        tile, full = Image.new("L", (4, 4)), Image.new("L", (w, h))
        tile.putdata([v // div for v in bayer])
        for y in range(0, h, 4):
            for x in range(0, w, 4):
                full.paste(tile, (x, y))
        out.append(full)
    return tuple(out)


def rgb565(img: Image.Image) -> bytes:
    """Little-endian RGB565, the format of the panel-mipi-dbi framebuffer, without numpy (the bits never overlap)."""
    d5, d6 = dither(*img.size)
    r, g, b = (ImageChops.add(c, d) for c, d in zip(img.split(), (d5, d6, d5)))
    hi = ImageChops.add(r.point(LUT_HI_R), g.point(LUT_HI_G))
    lo = ImageChops.add(g.point(LUT_LO_G), b.point(LUT_LO_B))
    return Image.merge("LA", (lo, hi)).tobytes()


def find_fb() -> str:
    """The SPI panel's framebuffer (HDMI may hold another one), else /dev/fb0."""
    for n in range(4):
        try:
            if "mipi" in open(f"/sys/class/graphics/fb{n}/name").read():
                return f"/dev/fb{n}"
        except OSError:
            pass
    return "/dev/fb0"


class Screen:
    def __init__(self, path: str):
        self.fd = os.open(path, os.O_RDWR)
        name = os.path.basename(path)
        self.stride = int(open(f"/sys/class/graphics/{name}/stride").read())
        self.last = b""

    def show(self, img: Image.Image) -> None:
        data = rgb565(img)
        if data == self.last:
            return
        self.last = data
        if self.stride != W * 2:  # rows padded by the driver
            data = b"".join(data[y * W * 2:(y + 1) * W * 2].ljust(self.stride, b"\0") for y in range(H))
        os.pwrite(self.fd, data, 0)


def tween(old: Image.Image, new: Image.Image, motion: int, t: float) -> Image.Image:
    """The frame at t (0..1, eased) of a change. motion +1 / -1: the page body slides in from the right / left
    (the header and dots stay put); 0: a cross-fade."""
    if not motion:
        return Image.blend(old, new, t)
    out, band = new.copy(), (0, 24, W, 224)
    x = round(W * t) * motion
    out.paste(old.crop(band), (-x, 24))
    out.paste(new.crop(band), (W * motion - x, 24))
    return out


def animate(screen, old: Image.Image, new: Image.Image, motion: int) -> None:
    """Plays a change on the panel, as many frames as it takes (~45 ms each over SPI) in a fixed time."""
    start, dur = time.monotonic(), SLIDE_S if motion else FADE_S
    while (t := (time.monotonic() - start) / dur) < 1:
        screen.show(tween(old, new, motion, 1 - (1 - t) ** 3))
    screen.show(new)


# --- ambient: what the screen does when nobody uses it --------------------------------------------------------------

def ease(t: float) -> float:
    """0..1 eased out (fast, then settling); t is clamped."""
    t = min(max(t, 0.0), 1.0)
    return 1 - (1 - t) ** 3


def spaced(d, cx, y, s, size, weight, fill, track):
    """`s` centred on cx with `track` px between letters (a wordmark)."""
    f = font(size, weight)
    ws = [width(f, c) for c in s]
    x = cx - (sum(ws) + track * (len(s) - 1)) / 2
    for c, w in zip(s, ws):
        text(d, x, y, c, size, weight, fill)
        x += w + track


def draw_intro(k: float) -> Image.Image:
    """The intro, k seconds in: the orb draws itself, VEGAS closes up below, all fades away."""
    wall = gradient(W * S, H * S, P["wall"])
    img, mask = wall.copy(), Image.new("L", (W * S, H * S))
    d, out = ImageDraw.Draw(mask), 1 - ease((k - 2.0) / 0.6)
    orb(img, 160, 84, 34, t=1.3 + k * 0.9, part=ease(k / 1.0))
    b = ease((k - 0.6) / 1.0)
    spaced(d, 160, 158, "VEGAS", 22, 600, round(255 * b), 4 + 14 * (1 - b))
    spaced(d, 160, 180, "trợ lý của ngôi nhà", 11, 500, round(115 * ease((k - 1.2) / 0.6)), 1)
    img.paste(P["ink"], (0, 0), mask)
    return (Image.blend(wall, img, out) if out < 1 else img).reduce(S)


@functools.cache
def glow_sprite(r: int, alpha: int) -> Image.Image:
    """A soft round light of radius r px, 4r wide, for the ambient backdrop."""
    g = Image.new("L", (4 * r, 4 * r))
    ImageDraw.Draw(g).ellipse((r, r, 3 * r, 3 * r), fill=alpha)
    return g.filter(ImageFilter.GaussianBlur(r / 2))


@functools.lru_cache(maxsize=8)
def ambient_face(f: m.Face) -> Image.Image:
    """The still part of one idle face (icon, value, its two lines) as a 320x240 mask, drawn at 2x and reduced."""
    mask = Image.new("L", (W * S, H * S))
    d = ImageDraw.Draw(mask)
    if f.icon:
        icon(mask, f.icon, 147, 30, 26, 190)
    size = 54 if re.search(r"[a-zờú]", f.big) else 76  # "2 giờ 15" is wider than "13:00", and its g hangs lower
    text(d, 160, 128 if size == 76 else 118, f.big, size, 300, 255, "ms", display=True)
    text(d, 160, 156, fit(font(14, 500), f.under, 288), 14, 500, 170, "ms")
    if f.line:
        text(d, 160, 184, fit(font(13, 500), f.line, 288), 13, 500, 200 if f.key == "clock" else 130, "ms")
    return mask.reduce(S)


@functools.cache
def wordmark() -> Image.Image:
    mask = Image.new("L", (W * S, H * S))
    spaced(ImageDraw.Draw(mask), 160, 222, "VEGAS", 9, 600, 90, 4)
    return mask.reduce(S)


@functools.cache
def sweep() -> tuple:
    """(mask, light): a wavy edge, soft, three screens wide. Left of it the new face stands, right of it the old one; the
    light is brightest on the edge. Cropped at another place for each frame, so a change costs as little as a still picture."""
    mask, light = Image.new("L", (3 * W, H)), Image.new("L", (3 * W, H))
    a, b = mask.load(), light.load()
    for y in range(H):
        edge = 1.5 * W + 16 * math.sin(y / H * 2 * math.pi * 1.25) + 7 * math.sin(y / H * 2 * math.pi * 3 + 1)
        for x in range(round(1.5 * W) - 90, round(1.5 * W) + 90):
            u = (x - edge) / 46
            k = min(max((1 - u * 3) / 2, 0), 1)
            a[x, y] = round(255 * k * k * (3 - 2 * k))
            b[x, y] = round(210 * math.exp(-((u * 1.9) ** 2)) + 45 * math.exp(-((u * 9) ** 2))) if abs(u) < 2 else 0
    mask.paste(255, (0, 0, round(1.5 * W) - 90, H))
    return mask, light


GLOWS = ((47, 90, 50, 46, 44, 0.0), (61, 110, 60, 34, 34, 2.1))  # period s, x and y reach, radius, brightness, phase


def draw_ambient(now: float, k: float = 1.0, faces=None, idle: float = 0.0) -> Image.Image:
    """The idle screen: one big value over two soft lights drifting slowly, now the clock, now the weather, the room, what
    comes next. `k` (0..1) fades it in; `idle`: s since then. A wave of light sweeps the next face in. Drawn at 1x from
    cached faces, so ~5 frames a second cost a few ms each."""
    img, k = gradient(W, H, P["wall"]).copy(), min(k, 1.0)
    faces = faces or m.idle_faces(m.State(), now)
    i, was, t = m.idle_turn(len(faces), idle)
    new, old = faces[i], faces[was]
    t = t * t * (3 - 2 * t)
    hue = tuple(round(x + (y - x) * t) for x, y in zip(*(ImageColor.getrgb(WAVES[f.hue][0]) for f in (old, new))))
    for period, rx, ry, r, a, ph in GLOWS:
        at = now / period * 2 * math.pi + ph
        x, y = 160 + rx * math.sin(at), 120 + ry * math.sin(1.37 * at + 1)
        img.paste(hue, (round(x - 2 * r), round(y - 2 * r)), glow_sprite(r, round(a * k)))
    face = ambient_face(new)
    if t < 1:
        mask, light = (x.crop((left := round(1.5 * W + 80 - t * (W + 160)), 0, left + W, H)) for x in sweep())
        # the old one leaves upwards, the new one rises into place
        face = Image.composite(ImageChops.offset(face, 0, round(14 * (1 - t))), ImageChops.offset(ambient_face(old), 0, round(-10 * t)), mask)
        img.paste(ImageColor.getrgb(WAVES[new.hue][1]), (0, 0), light.point(lambda v: v * 0.55))
    face = ImageChops.lighter(face, wordmark())
    img.paste(P["ink"], (0, 0), face if k >= 1 else face.point(lambda v: round(v * k)))
    return img


# --- touch ---------------------------------------------------------------------------------------------------------

class Touch:
    """Raw XPT2046 samples -> screen pixels through an affine calibration, and one gesture per press."""

    def __init__(self, dev, cal_path: str):
        from evdev import ecodes as e
        self.e, self.dev = e, dev
        self.matrix = None
        try:
            self.matrix = json.load(open(cal_path))["matrix"]
        except (OSError, ValueError, KeyError):
            ax, ay = dev.absinfo(e.ABS_X), dev.absinfo(e.ABS_Y)  # uncalibrated: the axes as they come
            self.matrix = [W / (ax.max - ax.min), 0, -ax.min * W / (ax.max - ax.min), 0, H / (ay.max - ay.min), -ay.min * H / (ay.max - ay.min)]
        self.rx = self.ry = 0
        self.pressed = False
        self.samples = []
        self.t0 = 0.0
        self.fresh = False  # the first sample of a press, not yet reported

    def to_screen(self, rx, ry):
        a, b, c, d, e, f = self.matrix
        return a * rx + b * ry + c, d * rx + e * ry + f

    def feed(self, ev):
        """Returns (first, last, mean, held s) in raw units when the finger lifts, else None."""
        e = self.e
        if ev.type == e.EV_ABS and ev.code == e.ABS_X:
            self.rx = ev.value
        elif ev.type == e.EV_ABS and ev.code == e.ABS_Y:
            self.ry = ev.value
        elif ev.type == e.EV_KEY and ev.code == e.BTN_TOUCH:
            self.pressed = ev.value == 1
            if self.pressed:
                self.samples, self.t0 = [], ev.timestamp()
            elif self.samples:
                n = len(self.samples)
                mean = (sum(p[0] for p in self.samples) / n, sum(p[1] for p in self.samples) / n)
                return self.samples[0], self.samples[-1], mean, ev.timestamp() - self.t0
        elif ev.type == e.EV_SYN and self.pressed:
            self.fresh = self.fresh or not self.samples
            self.samples.append((self.rx, self.ry))
        return None


KEYS = {"KEY_DOWN": "down", "KEY_RIGHT": "down", "KEY_UP": "up", "KEY_LEFT": "up", "KEY_ENTER": "enter", "KEY_KPENTER": "enter",
        "KEY_SPACE": "enter", "KEY_ESC": "back", "KEY_BACKSPACE": "back"}


class Inputs:
    """The touch chip and every keyboard (the knob is one, from vega-knob); devices that appear later are picked up."""

    def __init__(self, cal_path: str):
        self.cal_path = cal_path
        self.devs = {}  # path -> (device, Touch or None)
        self.scanned = 0.0

    def scan(self, now: float) -> None:
        from evdev import InputDevice, ecodes as e, list_devices
        self.scanned = now
        for path in list_devices():
            if path in self.devs:
                continue
            try:
                dev = InputDevice(path)
            except OSError:
                continue
            keys = dev.capabilities().get(e.EV_KEY, [])
            if e.BTN_TOUCH in keys and e.EV_ABS in dev.capabilities():
                self.devs[path] = (dev, Touch(dev, self.cal_path))
                print(f"vega-mini: touch {dev.name} ({path})", flush=True)
            elif e.KEY_ENTER in keys:
                self.devs[path] = (dev, None)
                print(f"vega-mini: keys {dev.name} ({path})", flush=True)
            else:
                dev.close()

    def fds(self):
        return {dev.fd: path for path, (dev, _) in self.devs.items()}

    def read(self, path):
        """Yields ("key", name), ("press", (touch, raw)) and ("touch", (touch, gesture)) from one device that is ready;
        drops it if it went away."""
        from evdev import ecodes as e
        dev, touch = self.devs[path]
        try:
            events = list(dev.read())
        except (BlockingIOError, OSError) as err:
            if not isinstance(err, BlockingIOError):
                del self.devs[path]
            return
        for ev in events:
            if touch:
                g = touch.feed(ev)
                if touch.fresh:
                    touch.fresh = False
                    yield "press", (touch, touch.samples[0])
                if g:
                    yield "touch", (touch, g)
            elif ev.type == e.EV_KEY and ev.value == 1:
                name = e.KEY.get(ev.code)
                key = KEYS.get(name if isinstance(name, str) else "")
                if key:
                    yield "key", key


# --- the program -----------------------------------------------------------------------------------------------------

class App:
    def __init__(self, room: str, publish):
        self.st = m.State(room=room)
        self.nav = m.Nav()
        self.scene = None
        self.scene_until = None
        self.toast, self.toast_until = "", 0.0
        self.mine = {}  # id -> what its button says
        self.asked = None  # (id, words) of the last thing said aloud to VEGAS
        self.answer, self.answer_until = None, 0.0  # (words asked, words said back), over the pages for a while
        self.publish = publish  # (text) -> command id, or None when not connected
        self.hits = []
        self.finger = None  # where a finger is down, in screen pixels
        self.view = None  # what is on screen, to tell how the next frame comes in
        self.motion = None  # set by frame(): None (just draw), 0 (fade), +1 / -1 (page slides in from right / left)
        self.last_input = None  # the last key or touch, for the ambient screen
        self.ambient_from = None  # when the intro started, while nobody uses the screen
        self.idle = []  # the faces it turns through meanwhile (faces())
        self.swallow = False  # a touch that only woke the screen: its lift does nothing either

    def show_toast(self, s: str, secs: float, now: float):
        self.toast, self.toast_until = s, now + secs

    def send(self, cmd: str, now: float):
        if cmd in PC_COMMANDS and not m.pc_on(self.st):
            return self.show_toast("Máy tính đang tắt" if self.st.pc else "Chưa biết máy tính có bật không", 4, now)
        cid, name = self.publish(cmd), LABELS.get(cmd, cmd)
        if cid:
            self.mine[cid] = name
        self.show_toast(f"Đã gửi: {name}" if cid else "Không gửi được: mất kết nối", 4 if cid else 6, now)

    def show_answer(self, asked: str, said: str, now: float):
        self.answer, self.answer_until, self.toast = (asked, said), now + m.answer_s(said), ""

    def act(self, nxt, now: float):
        if not self.nav.prompt and self.answer:  # read: any press or tap goes back to the pages
            self.answer = self.scene = None
            return
        # a scene on screen (not a question): any press or tap goes back to the pages
        if not self.nav.prompt and self.scene and self.scene["scene"] != "idle":
            self.scene = None
            return
        asked = bool(self.nav.prompt)
        self.nav, cmd = nxt(self.nav)
        if asked and not self.nav.prompt:
            self.scene = None  # answered (or dismissed): back to the pages, not to the alert card
        if cmd:
            self.send(cmd, now)

    def wake(self, now: float) -> bool:
        """Any key or touch restarts the idle minute. True when it only woke the screen and must do nothing else."""
        was = self.ambient_from is not None
        self.last_input, self.ambient_from = now, None
        return was

    def key(self, k: str, now: float):
        if not self.wake(now):
            self.act(lambda s: m.step(s, k), now)

    def press(self, touch: Touch, raw, now: float):
        if self.wake(now):
            self.swallow = True
        else:
            self.finger = touch.to_screen(*raw)

    def gesture(self, touch: Touch, g, now: float):
        """Swipe = turn, hold 0.6 s = back, tap = what is under the finger (else the left or right half)."""
        self.finger = None
        if self.wake(now) or self.swallow:
            self.swallow = False
            return
        first, last, mean, held = g
        (x0, y0), (x1, y1) = touch.to_screen(*first), touch.to_screen(*last)
        dx, dy = x1 - x0, y1 - y0
        if abs(dx) > SWIPE_PX and abs(dx) > abs(dy):
            return self.key("down" if dx < 0 else "up", now)
        if held >= HOLD_S:
            return self.key("back", now)
        x, y = touch.to_screen(*mean)
        hit = next((i for (b, i) in self.hits if b[0] <= x <= b[2] and b[1] <= y <= b[3]), None)
        self.act(lambda s: m.tap(s, index=hit, side=-1 if x < W / 2 else 1), now)

    def message(self, topic: str, raw: bytes, now: float):
        ev = m.apply(self.st, topic, raw, now)
        if not ev:
            return
        if ev[0] == "scene":
            sc = ev[1]
            until = m.scene_expires(sc, now)
            if until is not None and until <= now:
                return
            self.scene, self.scene_until = sc, until
            if sc["scene"] in ("listen", "think", "alert"):  # the next thing has begun
                self.answer = None
            self.nav = replace(self.nav, prompt=m.prompt_of(sc), choice=0)
        elif ev[0] == "asked":
            self.asked = ev[1:]
        elif ev[0] == "result" and ev[1] in self.mine:
            name = self.mine.pop(ev[1])
            if len(ev[3]) > TOAST_CHARS:
                self.show_answer(name, ev[3], now)
            else:
                self.show_toast(ev[2], 8, now)
        elif ev[0] == "result" and self.asked and ev[1] == self.asked[0] and ev[3]:
            self.show_answer(self.asked[1], ev[3], now)
            self.asked = None
        elif ev[0] == "announce":
            self.show_toast(ev[1], 15, now)

    def frame(self, now: float):
        if self.scene and self.scene_until is not None and self.scene_until <= now:
            self.scene = None
            self.nav = replace(self.nav, prompt=None, choice=0)  # the brain stopped waiting for the answer
        if self.toast and self.toast_until <= now:
            self.toast = ""
        if self.answer and self.answer_until <= now:
            self.answer = None
        if self.last_input is None:
            self.last_input = now
        busy = self.nav.prompt or self.toast or self.answer or (self.scene and self.scene["scene"] != "idle")
        if busy or now - self.last_input < IDLE_S:
            self.ambient_from = None  # an announcement, a question or a scene comes first; after it the intro plays again
        elif self.ambient_from is None:
            self.ambient_from, self.idle, self.nav = now, [], m.Nav()  # it wakes on the home page
        if self.ambient_from is not None:
            k = now - self.ambient_from
            img, self.hits = draw_intro(k) if k < INTRO_S else draw_ambient(now, (k - INTRO_S) / AMBIENT_IN_S, self.faces(now), k - INTRO_S), []
            view = (0, "ambient", False, False)
        else:
            img, self.hits = render(self.st, self.nav, self.scene, self.toast, now, self.finger, self.answer)
            shown = None if self.nav.prompt else self.answer or (self.scene["scene"] if self.scene else None)
            view = (self.nav.page, shown, bool(self.nav.prompt), bool(self.toast))
        old, self.view, self.motion = self.view, view, None
        if old and old[1:] != view[1:]:
            self.motion = 0
        elif old and old[0] != view[0]:
            n = len(m.PAGES)
            self.motion = 1 if (view[0] - old[0]) % n <= n // 2 else -1
        return img

    def faces(self, now: float) -> list:
        """The idle faces, looked at again each time the clock is back: one that comes or goes then moves none of the others."""
        idle = now - (self.ambient_from or now) - INTRO_S
        if not self.idle or m.idle_turn(len(self.idle), idle)[0] == 0:
            self.idle = m.idle_faces(self.st, now)
        return self.idle

    def next_wake(self, now: float) -> float:
        """The next moment the picture changes by itself: the clock's minute, a toast or scene running out, a ripple."""
        if self.ambient_from is not None:  # ~25 frames a second through the intro and while a face changes, else ~5 for the drifting lights
            k = now - self.ambient_from
            return now + (0.04 if k < INTRO_S + AMBIENT_IN_S or m.idle_turn(len(self.faces(now)), k - INTRO_S)[2] < 1 else 0.2)
        t = (now // 60 + 1) * 60
        if self.last_input is not None and self.last_input + IDLE_S > now:
            t = min(t, self.last_input + IDLE_S)
        if not self.nav.prompt and (self.answer or (self.scene and self.scene["scene"] in PULSE)):
            t = now + 0.08
        for u in (self.toast_until if self.toast else None, self.answer_until if self.answer else None, self.scene_until if self.scene else None):
            if u is not None and u > now:
                t = min(t, u)
        return t


def mqtt_client(q: queue.Queue, wake: int):
    import paho.mqtt.client as mqtt
    c = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id="vega-mini")
    c.username_pw_set(os.environ.get("VEGA_MQTT_USER", "ui"), os.environ.get("VEGA_MQTT_PASS", ""))
    c.reconnect_delay_set(1, 30)
    subs = ["vega/+/+/state", "vega/+/+/meta", "vega/system/events", "vega/system/events/+", "vega/system/pi", "vega/system/net", "vega/ui/scene",
            "vega/system/pc_summary", "vega/system/command"]

    def put(item):
        q.put(item)
        os.write(wake, b"x")

    def on_connect(client, _ud, _flags, rc, _props):
        if rc == 0:
            client.subscribe([(t, 0) for t in subs])
            put(("conn", "live"))
        else:
            print(f"vega-mini: MQTT refused: {rc}", flush=True)

    c.on_connect = on_connect
    c.on_disconnect = lambda *_: put(("conn", "down"))
    c.on_message = lambda _c, _ud, msg: put(("msg", msg.topic, msg.payload))
    # IPv4 loopback, not "localhost" (may be ::1): the Pi binds 1883 on 127.0.0.1 and Tailscale only (security review L1)
    c.connect_async(os.environ.get("VEGA_MQTT_HOST", "127.0.0.1"), int(os.environ.get("VEGA_MQTT_PORT", "1883")), keepalive=30)
    c.loop_start()
    return c


def run() -> None:
    screen = Screen(os.environ.get("VEGA_FB") or find_fb())
    inputs = Inputs(os.environ.get("VEGA_TOUCH_CAL", "/var/lib/vega-mini/touch.json"))
    q, (wake_r, wake_w) = queue.Queue(), os.pipe()
    os.set_blocking(wake_r, False)
    seq = [0]
    connected = [False]
    client = None

    def publish(cmd: str):
        if not connected[0]:
            return None
        ms = int(time.time() * 1000)
        cid = f"MINI-{ms:x}-{seq[0]}"
        seq[0] += 1
        ts = time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(ms / 1000)) + f".{ms % 1000:03d}Z"
        client.publish("vega/system/command", json.dumps({"v": m.PAYLOAD_VERSION, "id": cid, "text": cmd, "ts": ts}, ensure_ascii=False))
        return cid

    app = App(os.environ.get("VEGA_ROOM", "bedroom"), publish)
    client = mqtt_client(q, wake_w)
    ever = False
    shown = app.frame(time.time())
    screen.show(shown)
    while True:
        now = time.time()
        if now - inputs.scanned > 10:
            inputs.scan(now)
        fds = inputs.fds()
        ready, _, _ = select.select([wake_r, *fds], [], [], max(0.0, min(app.next_wake(now), inputs.scanned + 10) - now))
        now = time.time()
        # a finger on the chip sends ~60 samples a second: draw only when something changed, so the lift is never late
        changed = not ready or wake_r in ready
        for fd in ready:
            if fd == wake_r:
                try:
                    os.read(wake_r, 4096)
                except BlockingIOError:
                    pass
                continue
            for kind, ev in inputs.read(fds[fd]):
                changed = True
                if kind == "key":
                    app.key(ev, now)
                elif kind == "press":
                    app.press(*ev, now)
                else:
                    app.gesture(*ev, now)
        while not q.empty():
            item = q.get()
            if item[0] == "conn":
                connected[0] = item[1] == "live"
                ever = ever or connected[0]
                app.st.conn = "live" if connected[0] else "reconnecting" if ever else "offline"
            else:
                try:
                    app.message(item[1], item[2], now)
                except Exception as err:  # one odd message must not take the screen down
                    print(f"vega-mini: dropped a message on {item[1]}: {err!r}", flush=True)
        if changed:
            img = app.frame(now)
            if app.motion is None:
                screen.show(img)
            else:
                animate(screen, shown, img, app.motion)
            shown = img


# --- calibration -----------------------------------------------------------------------------------------------------

def solve3(rows, rhs):
    """Cramer's rule for a 3x3 system."""
    def det(a):
        return (a[0][0] * (a[1][1] * a[2][2] - a[1][2] * a[2][1]) - a[0][1] * (a[1][0] * a[2][2] - a[1][2] * a[2][0])
                + a[0][2] * (a[1][0] * a[2][1] - a[1][1] * a[2][0]))
    dt = det(rows)
    if abs(dt) < 1e-6:
        raise ValueError("the taps are on one line")
    return [det([[rhs[i] if j == k else rows[i][j] for j in range(3)] for i in range(3)]) / dt for k in range(3)]


def calibration(points, raws):
    """The affine matrix [a, b, c, d, e, f] that takes the raw taps to the screen points (sx = a*rx + b*ry + c, ...),
    fitted by least squares: the 2.8" panel is not quite linear, so taps beyond three average its bends out."""
    rows = [[rx, ry, 1] for rx, ry in raws]
    ata = [[sum(r[i] * r[j] for r in rows) for j in range(3)] for i in range(3)]

    def fit(target):
        return solve3(ata, [sum(r[i] * t for r, t in zip(rows, target)) for i in range(3)])
    return fit([p[0] for p in points]) + fit([p[1] for p in points])


def calibrate() -> None:
    screen = Screen(os.environ.get("VEGA_FB") or find_fb())
    path = os.environ.get("VEGA_TOUCH_CAL", "/var/lib/vega-mini/touch.json")
    inputs = Inputs("/nonexistent")
    inputs.scan(time.time())
    touch = next((t for _, t in inputs.devs.values() if t), None)
    if not touch:
        sys.exit("vega-mini: no touch chip found")
    points = ((32, 32), (288, 32), (288, 208), (32, 208), (160, 120))  # corners and centre
    raws = []
    for k, (px, py) in enumerate(points):
        img = gradient(W * S, H * S, P["wall"]).copy()
        d = ImageDraw.Draw(img, "RGBA")
        d.line([(px - 12) * S, py * S, (px + 12) * S, py * S], fill=P["ink"], width=S * 2)
        d.line([px * S, (py - 12) * S, px * S, (py + 12) * S], fill=P["ink"], width=S * 2)
        text(d, 160, 80, f"Chạm vào dấu + ({k + 1}/{len(points)})", 15, 600, P["ink"], "mm")
        screen.show(img.reduce(S))
        g = None
        while not g:
            select.select([touch.dev.fd], [], [])
            for ev in touch.dev.read():
                g = g or touch.feed(ev)
        raws.append(g[2])
        print(f"vega-mini: target {px},{py} raw {g[2][0]:.0f},{g[2][1]:.0f}", flush=True)
    matrix = calibration(points, raws)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w") as f:
        json.dump({"matrix": matrix}, f)
    img = gradient(W * S, H * S, P["wall"]).copy()
    text(ImageDraw.Draw(img, "RGBA"), 160, 120, "Đã lưu. Khởi động lại vega-mini.", 14, 600, P["ink"], "mm")
    screen.show(img.reduce(S))
    print(f"vega-mini: saved {path}: {matrix}", flush=True)


def sample() -> tuple:
    """A filled-in state for --png and the tests."""
    now = time.time()
    st = m.State(room="bedroom", conn="live")
    for topic, d in (
        ("vega/bedroom/env/meta", {"kind": "env", "room_name": "Phòng ngủ"}),
        ("vega/bedroom/env/state", {"temp_c": 26.4, "humidity": 58, "co2_ppm": 1180}),
        ("vega/bedroom/radar/state", {"presence": True}),
        ("vega/system/pi", {"cpu_pct": 23, "temp_c": 52.3, "mem_pct": 41, "uptime_s": 200_000}),
        ("vega/system/net", {"latency_ms": 18}),
        ("vega/system/pc_summary", {"ts": "2026-12-23T08:00:00Z", "online": True, "host": "DESKTOP-VEGAS",
                                    "disk": {"drive": "C:", "freeGb": 21.4, "usedPct": 91}, "focus": True}),
        ("vega/system/events/weather", {"type": "weather", "sky": "cloudy", "temp_c": 21.3, "min_c": 16.2, "max_c": 24, "rain_pct": 30}),
        ("vega/system/events/llm_usage", {"type": "llm_usage", "day": "2026-12-17", "spent_usd": 0.42, "budget_usd": 2, "calls": 9, "tokens_in": 1, "tokens_out": 1}),
    ):
        m.apply(st, topic, json.dumps({"v": 1, **d}).encode(), now)
    return st, now


if __name__ == "__main__":
    if sys.argv[1:2] == ["--calibrate"]:
        calibrate()
    elif sys.argv[1:2] == ["--png"]:  # --png FILE [0-4 | next | clock | pc-off | prompt | scene | answer | toast | health]
        st, now = sample()
        what = sys.argv[3] if len(sys.argv) > 3 else "0"
        if what == "health":
            st.health, what = ["watch", "disk"], "0"
        alert = m.scene_of({"scene": "alert", "data": {"title": "Mở khoá cửa chính?", "confirm": True}})
        listen = m.scene_of({"scene": "listen", "data": {"transcript": "Bật đèn phòng ngủ và tắt quạt"}})
        nav = m.Nav(page=int(what)) if what.isdigit() else m.Nav(prompt=m.prompt_of(alert)) if what == "prompt" else m.Nav()
        scene = alert if what == "prompt" else listen if what == "scene" else None
        toast = "Đã gửi: tập trung 25 phút. VEGAS sẽ nhắc khi hết giờ." if what == "toast" else ""
        if what in ("next", "clock"):  # no sensor board, a class ahead
            st.env = st.presence = None
            st.next = {"title": "Giải tích hàm nhiều biến", "detail": "D9-102", "at": now + 7200}
        if what == "clock":
            draw_ambient(now, 1.0, m.idle_faces(st, now), float(sys.argv[4]) if len(sys.argv) > 4 else 0.0).save(sys.argv[2])
            sys.exit()
        if what == "pc-off":
            st.pc, nav = {**st.pc, "online": False}, m.Nav(page=m.PAGES.index("pc"))
        answer = ("ngày mai tôi học gì", sys.argv[4] if len(sys.argv) > 4 else "Mai sếp có 2 lớp: 7:00 Giải tích phòng D9-301; 13:00 Vật lý phòng D3-105.") if what == "answer" else None
        render(st, nav, scene, toast, now, None, answer)[0].save(sys.argv[2])
    else:
        run()
