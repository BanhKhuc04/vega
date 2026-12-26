"""The VEGAS orb floating over every app on this PC: always on top, bottom right until dragged elsewhere (the spot is
kept), never takes the focus and is not in the taskbar or Alt+Tab. Only the orb takes clicks: anywhere else, even on
its glow, the click goes to the app under it. A tap opens the ask box beside it (ask.py), a right click the menu.

It looks like the orb in the PC app (docs/design.md; dashboard/src/desk/orb.tsx): many thin closed waves laid side by side,
VEGAS inside, one version for each Windows theme. Its states follow the voice state grammar of the UI review
(docs/review/2026-12-24-ui-motion-review.md, section 5): shape, motion and brightness first, colour last, so they read from
the corner of the eye and without colour. A short caption names the state.

    off        thin grey ring, still           "Giọng nói tắt" (the mic is not open yet)
    muted      thin ring struck through in red "Mic tắt"
    idle       small waves, blue, breathing for 12 s and then still   no caption; the waves fade to 80 % after 2 minutes, the ground never does
    ready      waves and an arc draining with the follow-up time left, blue   "Sẵn sàng · 0:06"
    listening  waves, ripples outside as loud as the mic really is, teal   "Đang nghe"
    thinking   calm waves, a comet running round them every 1.25 s, violet   "Đang nghĩ"
    speaking   large waves, ripples outside as loud as the voice really is, violet   "Đang trả lời · chạm để dừng"
    error      grey ring with a red notch      what is wrong and what to do

The waves of each state are a loop of frames drawn once at the start, so a frame costs a copy: idle 6 s at 12 fps, the
others 2.5 s at 32 fps. The arc, the ripples and the caption are drawn live over it. At rest nothing is drawn at all. From one
state to the next the waves are drawn live too: place, colour and strength move together in 0.2 to 0.3 s. The ground is opaque, so
nothing behind shows through the name. What cards.py sends out of the orb comes from behind it: the orb gathers first, pushes it out,
and swells once when it is back (`leaves`, `home`). With
Windows' animations off (reduced motion) every shape stays and nothing moves; ready counts down once a second. Nothing is
drawn while the PC is locked or its screen is off, nor while a full-screen app is in front and VEGAS is not in a conversation,
nor at all while a game runs (game.py).
"""

import ctypes
import functools
import json
import math
import os
import threading
import time

import numpy as np

import game
from desktop import STORE, light_theme
from tokens import DARK, LIGHT, VOICE, WAVES

SIDE = 240  # the window, in logical px (1.5x the plan's 160); the ring is about 52 % of it, the rest is room for its glow and ripples
POS_FILE = os.path.join(STORE, "orb.json")
HOP = 0.02  # the voice's loudness, every 20 ms

# Each state's shape, motion, waves, colour and caption come from the design tokens (tokens.py), shared with the PC app.
# Here is only how long its loop is: (seconds, frames a second).
LOOPS = {"idle": (6.0, 12), "ready": (2.5, 32), "listening": (2.5, 32), "thinking": (2.5, 32), "speaking": (2.5, 32), "urgent": (1.0, 1)}  # urgent: one still picture
LOOKS = {s: dict(v) for s, v in VOICE.items()}
LOOKS["speaking"]["caption"] += "\nchạm để dừng"  # a tap on the orb; the app has a button for it
LOOKS["urgent"]["caption"] += "\nchạm để xem"
URGENT_S = 600.0  # an urgent alert stays on the orb this long, or until a tap
AGENT = {"follow": "ready"}  # the agent's names for the orb's states
ACTIVE = ("ready", "listening", "thinking", "speaking")  # a tap stops these
PASSIVE = ("off", "muted", "idle", "error")  # hidden behind a full-screen app; what is urgent is not
MIC = {None: "off", "off": "muted", "missing": "error"}  # the mic's state shown while VEGAS is not talking
PROBLEM = {"missing": "Không thấy mic\nsếp cắm lại giúp em"}
DIM_AFTER, DIM = 120.0, 0.8  # idle this long: fades to 80 %; at the review's 45 % x 40 % the owner saw a dead grey ring
BREATHE = 12.0  # idle this long: the breathing has faded out, and nothing is drawn until something happens
PULL, DAMP = 22.0, 0.45  # the spring of the orb's size: some 0.28 s a swing, over after one
GATHERED, THROW, SWELL = 0.9, 1.4, 2.4  # its size before something leaves it; the push as it goes, and as it comes home (sizes a second)
RING = 1.36  # the ready arc's radius, times the waves' ring's
COMET_TURNS = 2  # in the thinking loop's 2.5 s: 1.25 s a turn
STRANDS = 26
# the wordmark of packages/brand/vegas-lockup.svg (its strokes, in its own units): V, E as three bars, G, Λ, S
WORD = (
    [(84, 23), (92, 41), (100, 23)],
    [(111, 23), (127, 23)], [(111, 32), (124, 32)], [(111, 41), (127, 41)],
    "G", [(167, 41), (175, 23), (183, 41)], "S",
)
_text = {}


def lettering(width):
    """VEGΛS as drawn in the logo, a PIL L mask `width` px wide (drawn 8x, then scaled), a little bolder than the logo's
    1.7 strokes so it reads small."""
    from PIL import Image, ImageDraw

    k, pad = 8, 2.5  # pad: room for the strokes' half width, in the logo's units
    u = width * k / (126 + 2 * pad)  # the word is 126 units wide, 18 high
    big = (width * k, round((18 + 2 * pad) * u))

    def arc(cx, cy, r, a0, a1, n=24):
        return [(cx + r * math.cos(math.radians(a0 + (a1 - a0) * t / n)), cy + r * math.sin(math.radians(a0 + (a1 - a0) * t / n))) for t in range(n + 1)]

    shapes = {"G": arc(147, 32, 9, -50, -360, 48) + [(148, 32)],
              "S": [(210, 23), (198.5, 23)] + arc(198.5, 27.5, 4.5, -90, -270) + [(205.5, 32)] + arc(205.5, 36.5, 4.5, -90, 90)[1:] + [(194, 41)]}
    img = Image.new("L", big, 0)
    d = ImageDraw.Draw(img)
    stroke_w = max(1, round(max(2.4 * u, 1.1 * k)))
    for stroke in WORD:
        pts = [((x - 84 + pad) * u, (y - 23 + pad) * u) for x, y in (shapes[stroke] if isinstance(stroke, str) else stroke)]
        d.line(pts, fill=255, width=stroke_w, joint="curve")
    return img.resize((width, max(1, round(big[1] / k))), Image.LANCZOS)


def word(S):
    """The lettering in the middle of the orb's window, a 0..1 mask `S` px square; drawn once per size."""
    if S not in _text:
        from PIL import Image

        text = lettering(round(S * 0.36))  # inside the ring
        img = Image.new("L", (S, S), 0)
        img.paste(text, ((S - text.width) // 2, (S - text.height) // 2))
        _text[S] = np.asarray(img, np.float32) / 255
    return _text[S]


def theme(light):
    """The colours for Windows' light or dark theme, and the glass under the word: it reads over any app's window."""
    return (LIGHT, WAVES["light"], (255, 255, 255)) if light else (DARK, WAVES["dark"], (4, 12, 30))


def unit(rgb):
    return np.array(rgb, np.float32) / 255


U = np.linspace(0, 1, STRANDS, dtype=np.float32)[:, None]  # each strand's place, from the inner edge to the outer one
MEAN = 1 - np.abs(2 * U - 1)  # the middle strands are the strongest


def swing(a, tau, flow, secs):
    """The waves' shape at the angles `a`: for each strand (row) how far out it swings (-1..1) and how fast that changes with
    the angle. The app's three sines; there they flow on for ever, here each sways round a circle, so the loop closes."""
    far = flow * secs / (2 * np.pi)
    y = slope = 0.0
    for k, part, at, turn in ((6, 0.5, 1.3 + 3.0 * U, 0.0), (9, 0.32, -1.04 - 3.6 * U, 2.1), (4, 0.35, 0.78 + 2.2 * U, 4.2)):
        p = at + np.float32(far * math.sin(tau + turn))
        s, c = part * np.sin(k * a), part * np.cos(k * a)
        sp, cp = np.sin(p), np.cos(p)
        y = y + cp * s + sp * c
        slope = slope + (k * cp) * c - (k * sp) * s
    return y, slope


@functools.lru_cache(maxsize=2)
def grid(S):
    """For a window `S` px square: each pixel's place from the centre, its distance, and which of the TURN angles it is at."""
    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32)
    dx, dy = xx - S / 2 + 0.5, yy - S / 2 + 0.5
    return dx, dy, np.hypot(dx, dy), np.rint((np.arctan2(dy, dx) / (2 * np.pi) + 0.5) * len(TURN)).astype(np.intp) % len(TURN)


TURN = np.linspace(-np.pi, np.pi, 1024, endpoint=False, dtype=np.float32)  # some 2 to a pixel at 240 px


def line(dist, width):
    """How much of each pixel a line `width` px wide covers, `dist` px from its middle."""
    return np.clip(width / 2 + 0.5 - dist, 0, np.minimum(1, width))


def lay(X, rgb, alpha):
    """`rgb` as strong as `alpha` over X: blue, green, red (premultiplied) and alpha, a plane each, which is much quicker."""
    X *= 1 - alpha
    for plane, v in zip(X, (rgb[2] / 255, rgb[1] / 255, rgb[0] / 255, 1.0)):
        plane += np.float32(v) * alpha


def waves(parts, S, light, lit, share=1.0):
    """The states with waves, [(state, weight, phase)] with weights that make 1: between two states the strands themselves are on
    their way from the one's place, colour and strength to the other's. `share`: less than 1 while a plain ring (`ring`) comes or goes;
    the waves lie down into it."""
    ink, hues, glass = theme(light)
    R = S * 0.26
    dx, dy, r, turn = grid(S)
    r0 = reach = slope = strength = 0.0
    c = np.zeros((3, 3), np.float32)
    for state, weight, phase in parts:
        L, tau = LOOKS[state], 2 * np.pi * phase
        w = L["wave"]
        size = (0.92 if L["shape"] == "small" else 1) * (1 + 0.02 * math.sin(tau) if L["motion"] == "breathe" else 1)
        y, dy_da = swing(TURN, tau, w["flow"], LOOPS[state][0])
        r0 += weight * size
        reach = reach + weight * (1 - share + share * size * (1 + w["swing"] * y + (U - 0.5) * 0.1))
        slope = slope + weight * share * w["swing"] * dy_da
        strength += weight * w["strength"]
        c += weight * unit(hues[w["hue"]])
    # the ground ends at the outermost wave, wherever that is: the waves read over any app, light or dark, and no disc shows outside them
    edge = np.float32(R) * reach.max(0)[turn]
    X = np.zeros((4, S, S), np.float32)
    lay(X, glass, np.clip((edge - r) / (R * 0.03), 0, 1))
    x = r / (R * r0)
    lay(X, c[1] * 255, np.clip(np.minimum((x - 0.72) / 0.27, (1.62 - x) / 0.63), 0, 1) * (0.17 if light else 0.3) * strength * lit)
    band = np.flatnonzero((r > R * reach.min() - 2) & (r < R * reach.max() + 2))
    at = turn.ravel()[band]
    dist = np.take(np.float32(R) * reach.astype(np.float32), at, 1)
    np.abs(np.subtract(r.ravel()[band], dist, out=dist), out=dist)
    dist *= np.take((1 / np.sqrt(1 + slope ** 2)).astype(np.float32), at, 1)  # across the strand, not along the radius
    cover = line(dist, np.float32(S) * (0.0032 + 0.0022 * MEAN)) * ((0.2 + 0.42 * MEAN) * np.float32(strength * lit))
    cols = np.where(U < 0.5, c[0] + (c[1] - c[0]) * U * 2, c[1] + (c[2] - c[1]) * (U * 2 - 1)).astype(np.float32)
    flat = X.reshape(4, -1)
    under = flat[:, band]
    if light:  # ink: what the strands let through of white, as colour and alpha
        through = np.stack([np.prod(1 - cover * (1 - cols[:, n:n + 1]), 0) for n in (2, 1, 0)])
        sa = 1 - through.min(0)
        lit_by = through - (1 - sa)
    else:  # light: the strands add up
        lit_by = np.clip(cols[:, ::-1].T @ cover, 0, 1)
        sa = lit_by.max(0)
    al = sa + under[3] * (1 - sa)
    flat[:3, band] = lit_by + under[:3] * (1 - sa) if light else np.minimum(under[:3] + lit_by, al)
    flat[3, band] = al
    for state, weight, phase in parts:
        if LOOKS[state]["shape"] == "comet":  # a bright head running round just outside the waves, its tail thinner and fading behind it
            head = 2 * np.pi * phase * COMET_TURNS
            step = (head - np.arctan2(dx, -dy)) % (2 * np.pi) / 0.045
            tail = np.clip(1 - step / 46, 0, 1) ** 1.6 * line(np.abs(r - R * 1.27), S * 0.021 * np.clip(1 - step / 60, 0.05, 1))
            tip = line(np.hypot(dx - R * 1.27 * np.sin(head), dy + R * 1.27 * np.cos(head)), S * 0.021)
            lay(X, c[1] * 255, 0.95 * weight * np.maximum(tail, tip))
        elif LOOKS[state]["shape"] == "ringed":  # a thick ring round the waves
            lay(X, ink["bad"], weight * line(np.abs(r - R * 1.3), S * 0.024))
    lay(X, ink["ink"], word(S) * 0.9 * lit)
    return X


def ring(state, S, light):
    """A state without waves: a thin ring, struck through or notched."""
    ink, _, glass = theme(light)
    shape, R = LOOKS[state]["shape"], S * 0.26
    dx, dy, r, _ = grid(S)
    X = np.zeros((4, S, S), np.float32)
    lay(X, glass, np.clip((R - r) / (R * 0.03), 0, 1))
    thin = line(np.abs(r - R), S * 0.009)
    top = np.abs(np.arctan2(dx, -dy))
    if shape == "notched":  # a thick red stretch at the top, cut off from the ring by two gaps
        thin = thin * np.clip((top - 0.62) * R, 0, 1)
    lay(X, ink[LOOKS[state]["color"]], thin)
    if shape == "notched":
        lay(X, ink["bad"], line(np.abs(r - R), S * 0.022) * np.clip((0.42 - top) * R + 1, 0, 1))
    if shape == "struck":  # from top right to bottom left, across the ring
        lay(X, ink["bad"], line(np.abs(dx + dy) / np.sqrt(2), S * 0.014) * np.clip(R * 1.13 - np.abs(dx - dy) / np.sqrt(2), 0, 1))
    lay(X, ink["ink"], word(S) * (0.5 if state in ("off", "muted") else 0.9))
    return X


def paint(parts, size, light=False, lit=1.0):
    """One frame (premultiplied BGRA, uint8, `size` px square) for a theme, without the live parts (arc, ripples, caption), of the
    states [(state, weight, phase 0..1 of its loop)], several while one becomes another. `lit`: how strong its lines are; the
    ground stays whole, or the text of the app behind would show through."""
    wavy = [p for p in parts if "wave" in LOOKS[p[0]]]
    share = sum(p[1] for p in wavy)
    X = share * waves([(s, w / share, ph) for s, w, ph in wavy], size, light, lit, share) if share else 0
    X = X + sum(w * ring(s, size, light) for s, w, _ in parts if "wave" not in LOOKS[s])
    return np.ascontiguousarray((X.clip(0, 1) * 255).round().astype(np.uint8).transpose(1, 2, 0))


def draw(state, phase, size, light=False):
    """One frame of one state."""
    return paint([(state, 1.0, phase)], size, light)


def caption(text, S, col, glass, written=True):
    """A caption on its pill of glass for a window `S` px square: (premultiplied BGRA uint16, 256 - alpha) of the same size.
    A second line (after a newline) is smaller and dimmer: the hint. Not `written`: the pill alone."""
    from PIL import Image, ImageDraw, ImageFont

    lines = text.split("\n")
    sizes = [max(8, round(S * 0.075))] + [max(7, round(S * 0.06))] * (len(lines) - 1)
    fonts = []
    for sz in sizes:
        try:
            fonts.append(ImageFont.truetype("seguisb.ttf", sz))  # Segoe UI Semibold
        except OSError:
            fonts.append(ImageFont.load_default(sz))
    boxes = [f.getbbox(s) for f, s in zip(fonts, lines)]
    pad = round(sizes[0] * 0.55)
    heights = [round(sz * 1.3) for sz in sizes]
    w, h = min(S, max(b[2] - b[0] for b in boxes) + 2 * pad), sum(heights) + round(sizes[0] * 0.2)
    pill, ink = Image.new("L", (w, h), 0), Image.new("L", (w, h), 0)
    ImageDraw.Draw(pill).rounded_rectangle((0, 0, w - 1, h - 1), radius=min(h // 2, round(sizes[0] * 0.75)), fill=250)
    d, y = ImageDraw.Draw(ink), round(sizes[0] * 0.1)
    for n, (f, s, b, lh) in enumerate(zip(fonts, lines, boxes, heights)):
        d.text(((w - (b[2] - b[0])) // 2 - b[0], y + (lh - (b[3] - b[1])) // 2 - b[1]), s, fill=255 if n == 0 else 185, font=f)
        y += lh
    p, k = np.asarray(pill, np.float32) / 255, np.asarray(ink, np.float32) / 255 * written
    a = p * (1 - k) + k
    rgb = unit(glass[::-1]) * (p * (1 - k))[..., None] + (np.array(col[::-1], np.float32) / 255) * k[..., None]
    img = np.dstack([rgb, a]) * 255
    return img.round().astype(np.uint16), (256 - np.round(a * 256)).astype(np.uint16)


def label(state, left=0.0, problem=""):
    """The caption under the orb: ready counts the follow-up's seconds down (`left`), an error says what is wrong."""
    text = LOOKS[state]["caption"]
    if state == "error" and problem:
        return problem
    secs = max(0, math.ceil(left))
    return text.replace("{left}", f"{secs // 60}:{secs % 60:02d}")


def loop(state, size, light=False, n=None):
    """The state's frames (n x size x size x 4, BGRA)."""
    secs, fps = LOOPS.get(state, (0, 0))
    n = n or max(1, round(secs * fps))
    frames = np.empty((n, size, size, 4), np.uint8)
    for i in range(n):
        frames[i] = draw(state, i / n, size, light)
        time.sleep(0.002)  # drawn while the agent starts: the others get their turn
    return frames


def sized(frame, k):
    """The frame `k` times as large, round its middle."""
    from PIL import Image

    S = len(frame)
    off = S / 2 * (1 - 1 / k)
    img = Image.frombuffer("RGBa", (S, S), frame, "raw", "RGBa", 0, 1)  # premultiplied: mixed as it is
    return np.array(img.transform((S, S), Image.AFFINE, (1 / k, 0, off, 0, 1 / k, off), Image.BILINEAR))


def spring(x, v, to, dt):
    """The orb's size `x` and how fast it changes, `dt` s later, on a spring that pulls to `to`: a new push at any moment, never a jump."""
    n = max(1, math.ceil(dt / 0.004))
    for _ in range(n):
        v += (-(PULL ** 2) * (x - to) - 2 * DAMP * PULL * v) * dt / n
        x += v * dt / n
    return x, v


def envelope(samples, rate):
    """The voice's loudness (0..1) every 20 ms of float samples (-1..1): -40 dBFS is silence, -10 dBFS full."""
    hop = max(1, round(rate * HOP))
    n = len(samples) // hop
    x = np.asarray(samples[:n * hop], np.float32).reshape(n, hop)
    rms = np.sqrt((x * x).mean(1))
    return np.clip((20 * np.log10(rms + 1e-9) + 40) / 30, 0, 1)


def loudness(frame):
    """The mic's loudness (0..1) in one int16 frame: a quiet room is 0, a voice near the mic 1."""
    rms = float(np.sqrt(np.mean(np.square(frame, dtype=np.float32))))
    return min(1.0, max(0.0, (20 * math.log10(rms + 1e-9) - 46) / 30))


def at(timeline, t):
    """The loudness at time `t` on a (start, values every HOP) timeline; 0 off it."""
    start, values = timeline
    i = int((t - start) / HOP)
    return float(values[i]) if 0 <= i < len(values) else 0.0


class Fields:
    """What the live parts need for a window `S` px square, worked out once: each pixel's distance from the centre (in
    half pixels), and the ready arc's pixels with their place round it (0 at the top, clockwise to 1)."""

    def __init__(self, S, light=False):
        self.light = light
        yy, xx = np.mgrid[0:S, 0:S].astype(np.float32)
        dx, dy = xx - S / 2 + 0.5, yy - S / 2 + 0.5
        r = np.hypot(dx, dy)
        self.S, self.ridx = S, np.minimum((r * 2).astype(np.intp), S * 2)
        line = np.exp(-(((r - S * 0.26 * RING) / max(1.2, S / 100)) ** 2))  # some 4 px thick at 240
        self.arc_px = np.flatnonzero(line > 0.02)
        self.arc_place = ((np.arctan2(dx, -dy) / (2 * np.pi)) % 1).ravel()[self.arc_px]
        self.arc_line = line.ravel()[self.arc_px]
        self.captions = {}

    def arc(self, frame, left, w=1.0):
        """The ready arc over a BGRA frame (in place), `w` strong: in full the `left` part (1..0) of the follow-up, a faint track after."""
        flat = frame.reshape(-1).view(np.uint32)  # a pixel as one number: taken and put back in one go
        a = (self.arc_line * np.where(self.arc_place <= left, 1.0, 0.18) * 256 * w).astype(np.uint16)[:, None]
        px = np.take(flat, self.arc_px).view(np.uint8).reshape(-1, 4).astype(np.uint16)
        add = np.array(theme(self.light)[1]["blue"][1][::-1] + (255,), np.uint16)
        np.put(flat, self.arc_px, ((px * (256 - a) + add * a) >> 8).astype(np.uint8).view(np.uint32).ravel())

    def ripples(self, frame, state, level_at, now, w=1.0):
        """Three thin rings running out from the waves over a BGRA frame (in place), `w` strong. Each is as bright as the voice was when it
        left, and always faintly there, so the state shows in silence too: one 1D profile a frame, looked up by distance."""
        S = self.S
        R = S * 0.26
        x = (np.arange(S * 2 + 1, dtype=np.float32) / 2 / R - 1.12) / 0.5  # the way out, 0 to 1
        off = ((x - 0.55 * now) * 3 + 0.5) % 1 - 0.5  # to the nearest ring, in thirds of the way
        width = np.maximum(1.0, S * 0.008 * (1 - 0.5 * np.clip(x, 0, 1)))
        prof = np.clip(width / 2 + 0.5 - np.abs(off) / 3 * 0.5 * R, 0, 1) * np.clip(1 - x, 0, 1) * (x > 0)
        prof *= 0.35 + 0.65 * level_at(now - np.clip(x, 0, 1) / 0.55)
        col = theme(self.light)[1][LOOKS[state]["wave"]["hue"]][1]
        lut = (prof[:, None] * np.array(col[::-1] + (255,)) * (0.6 if state == "speaking" else 1) * w).astype(np.uint8)  # BGRA per distance, taken as one uint32
        add = np.take(lut.view(np.uint32).ravel(), self.ridx).view(np.uint8).reshape(frame.shape)
        room = 255 - frame
        frame += np.minimum(add, room, out=room)

    def caption(self, frame, said):
        """The captions' pill at the bottom of a BGRA frame (in place); `said`: [(text, colour, weight)], one turning into the next."""
        said = [(text, col, w) for text, col, w in said if text and w > 0]
        if not said:
            return
        if said[0][2] >= 1:
            img, inv = self.strip(*said[0][:2])
        else:  # one pill becomes the other, and the first words are gone before the next ones come: never two on top of each other
            img, inv = np.zeros((self.S // 4, self.S, 4), np.float32), np.full((self.S // 4, self.S), 256, np.float32)
            for text, col, w in said:
                bare, full, ink = self.strip(text, col, False), self.strip(text, col), max(0.0, 2 * w - 1) if len(said) > 1 else w
                img += np.float32(w - ink) * bare[0] + np.float32(ink) * full[0]
                inv -= np.float32(w - ink) * (256 - bare[1]) + np.float32(ink) * (256 - full[1])
            img, inv = img.astype(np.uint16), inv.astype(np.uint16)
        sl = frame[-len(img):]
        sl[:] = np.minimum(((sl * inv[..., None]) >> 8) + img, 255)

    def strip(self, text, col, written=True):
        """The window's lowest quarter with only that caption on it."""
        key = (text, col, written)
        if key not in self.captions:
            pill, seen = caption(text, self.S, col, theme(self.light)[2], written)
            S, (h, w) = self.S, seen.shape
            y = S // 4 - h - max(2, S // 80) if "\n" in text else min(round(S * 0.875), S - h) - S + S // 4
            x = (S - w) // 2
            img, inv = np.zeros((S // 4, S, 4), np.uint16), np.full((S // 4, S), 256, np.uint16)
            img[y:y + h, x:x + w], inv[y:y + h, x:x + w] = pill, seen
            self.captions[key] = img, inv
        return self.captions[key]


def picture(loops, fields, state, t, *, still=False, level_at=None, now=0.0, left=1.0, text="", was=(), lit=1.0, size=1.0):
    """The frame shown (BGRA uint8) of `state` at `t` s into its loop: its waves, then the live parts. `was`: what it still is of
    other states while it changes, [(state, weight, text)]. `lit`: how strong its lines are (paint). `size`: of the orb, 1 at rest.
    `level_at(times)`: the voice's loudness then (listening, speaking)."""
    parts = [(state, 1 - sum(p[1] for p in was), text), *was]
    if was or lit != 1:
        def phase(s):
            return 0 if still or LOOKS[s]["motion"] == "still" else t / LOOPS[s][0] % 1

        frame, ours = paint([(s, w, phase(s)) for s, w, _ in parts], fields.S, fields.light, lit), True
    else:
        frames = loops[state]
        frame, ours = frames[0 if len(frames) == 1 or still else int(t * LOOPS[state][1]) % len(frames)], False
    if size != 1:
        frame, ours = sized(frame, size), True
    if not ours and (text or LOOKS[state]["motion"] in ("drain", "mic", "voice")):
        frame = frame.copy()  # never draw on the kept frames
    for s, w, _ in parts:
        if LOOKS[s]["motion"] == "drain":
            fields.arc(frame, left if s == state else 0.0, w)
        elif LOOKS[s]["motion"] in ("mic", "voice"):
            silent = still or not level_at
            fields.ripples(frame, s, np.zeros_like if silent else level_at, 0.7 if still else now, w)
    ink = theme(fields.light)[0]
    fields.caption(frame, [(said, ink[LOOKS[s]["color"]], w) for s, w, said in parts])
    return frame


def clamp(x, y, size, work):
    """Keeps the window inside a work area (left, top, right, bottom)."""
    left, top, right, bottom = work
    return min(max(x, left), right - size), min(max(y, top), bottom - size)


def load_pos():
    try:
        with open(POS_FILE, encoding="utf-8") as f:
            p = json.load(f)
        return int(p["x"]), int(p["y"])
    except (OSError, ValueError, KeyError, TypeError):
        return None


def save_pos(x, y):
    os.makedirs(STORE, exist_ok=True)
    with open(POS_FILE, "w", encoding="utf-8") as f:
        json.dump({"x": x, "y": y}, f)


def ease(state):
    """How long the change to `state` takes, and its easing: listening at once (the wake word must show within
    150 ms: it is nearly all there by then), back to idle slowly, the rest in between."""
    if state == "listening":
        return 0.2, lambda x: 1 - (1 - x) ** 3
    if state == "idle":
        return 0.6, lambda x: 1 - (1 - x) ** 2
    return 0.28, lambda x: x * x * (3 - 2 * x)


def pace(state, quiet):
    """How fast the waves move, 1..0: at rest, `quiet` s after the last thing that happened, they slow down and stop."""
    return min(1.0, max(0.0, (BREATHE - quiet) / 3)) if state == "idle" else 1.0


class FloatingOrb:
    """The orb's window, in its own thread. `on_ask(text)` sends a question typed in its ask box (False: busy);
    `items()` gives the right-click menu as (label, checked() or None, action) tuples, None for a line. The agent feeds
    it its state (`state`), the mic's state (`mic`), the mic's frames (`hear`) and the voice it plays (`out`)."""

    def __init__(self, on_ask, items, log, on_stop=None, on_change=None):
        import ask

        self.items, self.log, self.on_stop = items, log, on_stop
        self.on_change = on_change  # called after any change of state (the PC app shows the same one)
        self.follow_s, self.since = 6.0, time.monotonic()  # the follow window, and when the state last changed
        self.active_at = self.since  # the last state change or hover: idle dims a while after it
        self.box = ask.AskBox(on_ask, log)
        self.mode, self.mic_state, self.problem = "idle", None, ""
        self.urgent_until, self.on_urgent = 0.0, None  # on_urgent: a tap on an urgent orb (the agent opens the app)
        self.mic_level, self.mic_t = 0.0, 0.0
        self.voice = (0.0, np.zeros(0, np.float32))  # the voice being played: (start, loudness every HOP)
        self.loops, self.rect, self.hwnd = {}, None, None  # rect: (left, top, side) in pixels, once the window exists
        self.press = self.pane = None
        self.dragging = self.catching = False
        self.still = self.full = self.locked = self.light = False
        self.screen_on = True
        self.beats = []  # (when, the size it goes to, a push): panels leave it and come home
        self.broken = set()  # the parts left out so far (`part`)
        threading.Thread(target=self.run, daemon=True, name="orb").start()

    # --- fed by the agent, from its threads ----------------------------------------------------------------------------
    def state(self, s):
        s = AGENT.get(s, s)
        s = s if s in LOOKS else "idle"
        if s != self.mode:
            self.since = self.active_at = time.monotonic()
        self.mode = s
        self.wake()

    def mic(self, m):
        """The mic: "on", "off" (closed by the owner) or "missing"."""
        self.mic_state, self.problem = m, PROBLEM.get(m, "")
        self.active_at = time.monotonic()
        self.wake()

    def urgent(self):
        """Any thread: an urgent alert (contract v30) has just been announced."""
        self.active_at = time.monotonic()
        self.urgent_until = self.active_at + URGENT_S
        self.wake()

    def hear(self, frame):
        """One int16 mic frame: its loudness drives the listening ripples."""
        if self.mode == "listening":
            self.mic_level, self.mic_t = loudness(frame), time.monotonic()

    def out(self, samples, rate, delay=0.1):
        """A chunk of the voice (float -1..1) about to be played, `delay` s from now when nothing plays before it: its
        loudness joins the timeline the speaking ripples follow. A stream's chunks follow each other on it."""
        lv = envelope(samples, rate)
        now = time.monotonic()
        start, values = self.voice
        if start + len(values) * HOP < now:
            self.voice = (now + delay, lv)
        else:
            drop = max(0, int((now - 1 - start) / HOP))  # the past, but for a second
            self.voice = (start + drop * HOP, np.concatenate([values[drop:], lv]))

    def leaves(self, s):
        """Any thread: a panel comes out of the orb in `s` s. It gathers until then, and gives it a push."""
        now = time.monotonic()
        self.beats += [(now, GATHERED, 0.0), (now + s, 1.0, THROW)] if s else [(now, 1.0, THROW)]
        self.wake()

    def home(self, s):
        """Any thread: a panel is back in the orb in `s` s, which swells once."""
        self.beats.append((time.monotonic() + s, 1.0, SWELL))

    def unseen(self, cur):
        """Nobody sees the orb now. Over a game it never comes, urgent or not: what is urgent is said, and rings the phone."""
        return self.locked or not self.screen_on or (self.full and cur in PASSIVE) or game.ON.is_set()

    def calm(self):
        """The urgent alert is seen, or old."""
        self.urgent_until = 0.0
        self.wake()

    def answer(self, text):
        """Any thread: shows the answer beside the orb for a few seconds."""
        self.box.answer(text)

    def wake(self):
        if self.hwnd:
            self.u.PostMessageW(self.hwnd, 0x8000, 0, 0)  # WM_APP: the orb's loop draws the change now, not next frame
        if self.on_change:
            self.on_change()

    def loudness_now(self):
        """The voice's real loudness (0..1) at this moment: the mic's while listening, VEGAS's own while it speaks."""
        now = time.monotonic()
        state = self.shown()
        return self.mic_level if state == "listening" and now - self.mic_t < 0.3 else at(self.voice, now) if state == "speaking" else 0.0

    def shown(self):
        """The state to show: VEGAS's own while it talks, else an urgent alert, else what the mic says."""
        if self.mode != "idle":
            return self.mode
        if self.urgent_until:
            return "urgent"
        return MIC.get(self.mic_state, "idle")

    # --- the orb's thread ----------------------------------------------------------------------------------------------
    def run(self):
        try:
            self.serve()
        except Exception as e:  # noqa: BLE001 - a broken orb must never stop the voice agent
            self.log(f"[agent] floating orb failed: {e}")

    def serve(self):
        import glow
        from glow import W, gdi32, user32  # noqa: F401 (gdi32: the Pane's bitmap)

        u = _api(user32, W)
        self.u, self.W = u, W  # before the window: it gets messages from CreateWindowEx on
        u.SetProcessDPIAware()
        scale = u.GetDpiForSystem() / 96
        side = int(SIDE * scale) // 2 * 2
        _forget_old_drawings()
        self.light = light_theme("AppsUseLightTheme")
        self.loops = {s: loop(s, side, self.light, 1) for s in LOOKS}  # every state at once, its movement a moment later
        threading.Thread(target=self.draw_loops, args=(side, self.light, self.loops), daemon=True, name="orb-draw").start()
        fields = Fields(side)

        proc = glow.WNDPROC(self.proc)
        wc = glow.WNDCLASSEXW(ctypes.sizeof(glow.WNDCLASSEXW), 0, proc, 0, 0, None, None, u.LoadCursorW(None, 32649), None, None, "vega-orb", None)
        u.RegisterClassExW(ctypes.byref(wc))
        x, y = self.start_pos(u, W, side)
        # layered, topmost, toolwindow (no taskbar, no Alt+Tab), noactivate; WS_EX_TRANSPARENT comes and goes with the cursor
        self.pane = glow.Pane(x, y, side, side, "vega-orb", 0x80000 | 0x8 | 0x80 | 0x08000000 | 0x20, "VEGAS orb")
        self.hwnd = self.pane.hwnd
        self.catching = False
        self.rect = (x, y, side)
        self.part("ask box", lambda: self.box.setup(u, W, scale, self.pane.hwnd))
        _watch(u, W, self.hwnd)
        msg = W.MSG()
        last = polled = changed = time.monotonic()
        t = 0.0  # the waves' own time
        self.part("look at Windows", self.poll)
        cur, curve, dur = self.shown(), None, 0.0
        parts, was, texts = {cur: 1.0}, {}, {}  # how much of each state it is, what it was when the last change began, and each one's caption
        fade, dim, level, hist, drawn, visible, away = 0.0, 1.0, 0.0, [(0.0, 0.0)], None, True, False
        size, speed_of, goal = 1.0, 0.0, 1.0  # see spring()
        winmm, fine = ctypes.WinDLL("winmm"), False
        while True:
            now = time.monotonic()
            dt, last = now - last, now
            if now - polled >= 1:
                self.part("look at Windows", self.poll)
                polled = now
                if away != game.ON.is_set():  # no window of ours over a game, not even an empty one
                    away = not away
                    u.ShowWindow(self.hwnd, 0 if away else 4)  # SW_HIDE, SW_SHOWNOACTIVATE
            want = self.shown()
            if want != cur:
                was, cur, changed = parts, want, now  # from where it is, maybe between two others
                dur, curve = (0.0, None) if self.still else ease(cur)
            if self.unseen(cur):  # nothing drawn
                self.box.pending = None  # an answer of now is old news after the game
                self.beats, size, speed_of, goal = [], 1.0, 0.0, 1.0
                if visible:
                    self.pane.push(0)
                    visible, drawn = False, None
                self.pump(u, msg, 250)
                continue
            visible = True
            if self.follow_cursor():
                self.active_at = now
            # the voice's loudness: rises within 40 ms, falls over 200 ms
            target = self.loudness_now()
            level += (target - level) * (1 - math.exp(-dt / (0.04 if target > level else 0.2)))
            if parts.keys() & {"listening", "speaking"} or cur in ("listening", "speaking"):
                hist = [h for h in hist if now - h[0] < 1.5] + [(now, level)]
            ht, hv = np.array([h[0] for h in hist]), np.array([h[1] for h in hist])
            fade += (1 - fade) * 0.25  # fades in once, at the start
            dim_to = DIM if cur == "idle" and now - self.active_at > DIM_AFTER else 1.0
            dim += (dim_to - dim) * min(1.0, dt / 0.4)
            if abs(dim - dim_to) < 0.005:
                dim = dim_to
            mix = curve(min(1.0, (now - changed) / dur)) if dur and now - changed < dur else 1.0
            rest = {s: w * (1 - mix) for s, w in was.items() if s != cur and w * (1 - mix) > 0.004}
            parts = {cur: 1 - sum(rest.values()), **rest}
            for beat in sorted(b for b in self.beats if b[0] <= now):
                self.beats.remove(beat)
                goal, speed_of = beat[1], speed_of + beat[2]
            if self.still or abs(size - goal) < 0.002 and abs(speed_of) < 0.03:
                size, speed_of = 1.0 if self.still else goal, 0.0
            else:
                size, speed_of = spring(size, speed_of, goal, min(dt, 1 / 30))  # it may have slept before the push
            L = LOOKS[cur]
            left = min(1.0, 1 - (now - self.since) / max(0.1, self.follow_s))  # the state may have changed just after `now`
            text = texts[cur] = label(cur, left * self.follow_s, self.problem)
            speed = pace(cur, now - self.active_at)
            t += min(dt, 0.1) * speed
            moving = not self.still and L["motion"] != "still" and speed > 0
            alpha = round(255 * fade)
            loops, fields.light = self.loops, self.light
            key = (cur, text, alpha, mix, dim, size, id(loops[cur]))
            if moving or key != drawn:
                draw = lambda text: picture(loops, fields, cur, t, still=self.still, now=now, left=left, text=text,  # noqa: E731
                                            level_at=lambda ts: np.interp(ts, ht, hv), was=[(s, w, texts.get(s, "")) for s, w in rest.items()], lit=dim, size=size)
                frame = self.part("caption", lambda: draw(text))
                if frame is None:
                    frame = self.part("picture", lambda: draw(""))
                if frame is not None:  # else the last one stays
                    self.pane.px[:] = frame
                self.pane.push(alpha)
                drawn = key
            settling = dim != dim_to or fade < 0.99 or self.box.say
            fps = LOOPS[cur][1] if moving else 30 if settling else 10  # still: 10 a second, for the cursor
            if moving != fine:  # else each wait is rounded up to Windows' 15.6 ms and the waves limp; only while they move
                fine = moving
                (winmm.timeBeginPeriod if fine else winmm.timeEndPeriod)(1)
            wait = max(0, int((1 / fps - (time.monotonic() - now)) * 1000))
            if rest or size != 1 or self.beats:  # as smooth as the screen
                wait = 15 if ctypes.windll.dwmapi.DwmFlush() else 0
            self.pump(u, msg, wait)
            self.part("answer", lambda: self.box.tick(self.rect, self.work()))

    def pump(self, u, msg, ms):
        """Sleeps up to `ms`, but wakes at once for the mouse (drag, tap) or a change of state, and handles them."""
        u.MsgWaitForMultipleObjects(0, None, False, ms, 0x4FF)
        while u.PeekMessageW(ctypes.byref(msg), None, 0, 0, 1):
            if self.box.key(msg):
                continue
            u.TranslateMessage(ctypes.byref(msg))
            u.DispatchMessageW(ctypes.byref(msg))

    def poll(self):
        """Once a second: Windows' animations setting (reduced motion) and whether a full-screen app is in front."""
        on, quns = ctypes.c_int(1), ctypes.c_int(0)
        self.u.SystemParametersInfoW(0x1042, 0, ctypes.byref(on), 0)  # SPI_GETCLIENTAREAANIMATION
        self.still = not on.value
        busy = ctypes.windll.shell32.SHQueryUserNotificationState(ctypes.byref(quns)) == 0
        self.full = game.ON.is_set() or busy and quns.value in (2, 3, 4)  # QUNS_BUSY (full screen), RUNNING_D3D_FULL_SCREEN, PRESENTATION_MODE
        if self.urgent_until and time.monotonic() > self.urgent_until:
            self.calm()
        light = light_theme("AppsUseLightTheme")
        if light != self.light:  # the owner changed Windows' theme
            side = self.rect[2]
            loops = {s: loop(s, side, light, 1) for s in LOOKS}
            self.light, self.loops = light, loops
            threading.Thread(target=self.draw_loops, args=(side, light, loops), daemon=True, name="orb-draw").start()
            self.wake()  # the app's window frame follows too

    def draw_loops(self, side, light, loops):
        """Draws the moving states' loops into `loops`, unless the theme has changed meanwhile."""
        for s in ("idle", "listening", "thinking", "speaking", "ready"):
            if loops is not self.loops:
                return
            loops[s] = loop(s, side, light)

    def start_pos(self, u, W, side):
        """The spot it was left at, else bottom right; kept inside the screen it lands on."""
        p = load_pos()
        if p is None:
            work = self.work_area(u, W, None)
            margin = side // 5
            return work[2] - side - margin, work[3] - side - margin
        return clamp(*p, side, self.work_area(u, W, (p[0] + side // 2, p[1] + side // 2)))

    def work_area(self, u, W, point):
        """The work area (taskbar left out) of the screen at `point`, or of the primary screen."""
        mon = u.MonitorFromPoint(W.POINT(*(point or (0, 0))), 2 if point else 1)  # nearest / primary
        mi = _monitor_info(u, W, mon)
        r = mi.rcWork
        return r.left, r.top, r.right, r.bottom

    def work(self):
        """The work area of the screen the orb is on."""
        x, y, side = self.rect
        return self.work_area(self.u, self.W, (x + side // 2, y + side // 2))

    def follow_cursor(self):
        """Takes the mouse only over the orb itself: elsewhere (its glow, the corners) clicks go through. True while the
        cursor is over it."""
        if self.dragging or self.press:
            return True
        pt = self.W.POINT()
        self.u.GetCursorPos(ctypes.byref(pt))
        x, y, side = self.rect
        inside = math.hypot(pt.x - x - side / 2, pt.y - y - side / 2) <= side * 0.3
        if inside != self.catching:
            self.catching = inside
            style = self.u.GetWindowLongPtrW(self.pane.hwnd, -20)  # GWL_EXSTYLE
            self.u.SetWindowLongPtrW(self.pane.hwnd, -20, style & ~0x20 if inside else style | 0x20)
        return inside

    def move(self, x, y):
        self.rect = (x, y, self.rect[2])
        self.pane.pos = self.W.POINT(x, y)
        self.pane.push(255)

    def proc(self, hwnd, msg, wp, lp):
        u, W = self.u, self.W
        if msg == 0x21:  # WM_MOUSEACTIVATE: a click never activates it, the app in front keeps the focus
            return 3  # MA_NOACTIVATE
        if msg == 0x2B1 and wp in (7, 8):  # WM_WTSSESSION_CHANGE: WTS_SESSION_LOCK, UNLOCK
            self.locked = wp == 7
            return 0
        if msg == 0x218 and wp == 0x8013:  # WM_POWERBROADCAST, PBT_POWERSETTINGCHANGE: the display's state (0 = off)
            self.screen_on = ctypes.c_uint32.from_address(lp + 20).value != 0  # POWERBROADCAST_SETTING.Data
            return 1
        if msg == 0x201:  # WM_LBUTTONDOWN
            u.SetCapture(hwnd)
            pt = W.POINT()
            u.GetCursorPos(ctypes.byref(pt))
            self.press, self.dragging = (pt.x, pt.y, self.rect[0], self.rect[1]), False
            return 0
        if msg == 0x200 and self.press:  # WM_MOUSEMOVE while pressed: a drag once it moved a few pixels
            pt = W.POINT()
            u.GetCursorPos(ctypes.byref(pt))
            px, py, x0, y0 = self.press
            if not self.dragging and math.hypot(pt.x - px, pt.y - py) > 4:
                self.dragging = True
            if self.dragging:
                self.move(x0 + pt.x - px, y0 + pt.y - py)
            return 0
        if msg == 0x202 and self.press:  # WM_LBUTTONUP: the end of a drag, or a tap
            dragged, self.press = self.dragging, None
            u.ReleaseCapture()
            self.dragging = False
            if dragged:
                x, y, side = self.rect
                x, y = clamp(x, y, side, self.work_area(u, W, (x + side // 2, y + side // 2)))
                self.move(x, y)
                save_pos(x, y)
            elif self.mode in ACTIVE and self.on_stop:
                self.safe(self.on_stop)  # a conversation going on: the tap ends it
            elif self.urgent_until:
                self.calm()
                self.on_urgent and self.safe(self.on_urgent)
            else:
                self.safe(lambda: self.box.toggle(self.rect, self.work()))
            return 0
        if msg == 0x205:  # WM_RBUTTONUP
            self.menu(hwnd)
            return 0
        if msg == 0x215:  # WM_CAPTURECHANGED: the press is over whatever happened
            self.press, self.dragging = None, False
        return u.DefWindowProcW(hwnd, msg, wp, lp)

    def menu(self, hwnd):
        u, W = self.u, self.W
        items = self.items()
        hm = u.CreatePopupMenu()
        for n, item in enumerate(items, 1):
            if item is None:
                u.AppendMenuW(hm, 0x800, 0, None)  # MF_SEPARATOR
            else:
                text, checked, _ = item
                u.AppendMenuW(hm, 0x8 if checked and checked() else 0, n, text)  # MF_CHECKED
        pt = W.POINT()
        u.GetCursorPos(ctypes.byref(pt))
        u.SetForegroundWindow(hwnd)  # or the menu would not close on a click elsewhere
        cmd = u.TrackPopupMenu(hm, 0x100 | 0x2 | 0x20, pt.x, pt.y, 0, hwnd, None)  # RETURNCMD, RIGHTBUTTON, BOTTOMALIGN
        u.PostMessageW(hwnd, 0, 0, 0)
        u.DestroyMenu(hm)
        if cmd:
            self.safe(items[cmd - 1][2])

    def part(self, what, fn):
        """`fn()`, or None when it fails: the orb goes on without that part, and says so once in the log."""
        try:
            return fn()
        except Exception as e:  # noqa: BLE001
            if what not in self.broken:
                self.broken.add(what)
                self.log(f"[agent] orb without its {what}: {type(e).__name__} {e}")

    def safe(self, fn):
        try:
            fn()
        except Exception as e:  # noqa: BLE001
            self.log(f"[agent] orb action failed: {e}")


def _forget_old_drawings():
    """The orb's frames were kept on disk once (some 90 MB); drawing them is quick now."""
    import glob

    for old in glob.glob(os.path.join(STORE, "orb-*.npy")):
        try:
            os.remove(old)
        except OSError:
            pass  # in use or not ours to delete: they do no harm


def _api(user32, W):
    """The user32 calls the orb needs beyond glow's, with 64-bit-safe types (on glow's own WinDLL)."""
    f = user32
    f.GetCursorPos.argtypes = [ctypes.POINTER(W.POINT)]
    f.GetWindowLongPtrW.argtypes = [W.HWND, ctypes.c_int]
    f.GetWindowLongPtrW.restype = ctypes.c_ssize_t
    f.SetWindowLongPtrW.argtypes = [W.HWND, ctypes.c_int, ctypes.c_ssize_t]
    f.SetWindowLongPtrW.restype = ctypes.c_ssize_t
    f.SetCapture.argtypes = [W.HWND]
    f.MsgWaitForMultipleObjects.argtypes = [W.DWORD, ctypes.c_void_p, W.BOOL, W.DWORD, W.DWORD]
    f.TranslateMessage.argtypes = [ctypes.POINTER(W.MSG)]
    f.MonitorFromPoint.argtypes = [W.POINT, W.DWORD]
    f.MonitorFromPoint.restype = W.HMONITOR
    f.LoadCursorW.argtypes = [W.HINSTANCE, ctypes.c_void_p]
    f.LoadCursorW.restype = W.HANDLE
    f.CreatePopupMenu.restype = W.HMENU
    f.AppendMenuW.argtypes = [W.HMENU, W.UINT, ctypes.c_size_t, W.LPCWSTR]
    f.TrackPopupMenu.argtypes = [W.HMENU, W.UINT, ctypes.c_int, ctypes.c_int, ctypes.c_int, W.HWND, ctypes.c_void_p]
    f.DestroyMenu.argtypes = [W.HMENU]
    f.SetForegroundWindow.argtypes = [W.HWND]
    f.PostMessageW.argtypes = [W.HWND, W.UINT, W.WPARAM, W.LPARAM]
    f.SystemParametersInfoW.argtypes = [W.UINT, W.UINT, ctypes.c_void_p, W.UINT]
    f.RegisterPowerSettingNotification.argtypes = [W.HANDLE, ctypes.c_void_p, W.DWORD]
    f.RegisterPowerSettingNotification.restype = ctypes.c_void_p
    return f


def _watch(u, W, hwnd):
    """Tells the orb's window when the PC is locked or unlocked, and when the screen goes off or on."""
    import uuid

    ctypes.WinDLL("wtsapi32").WTSRegisterSessionNotification(W.HWND(hwnd), 0)  # NOTIFY_FOR_THIS_SESSION
    display = (ctypes.c_ubyte * 16).from_buffer_copy(uuid.UUID("6fe69556-704a-47a0-8f24-c28d936fda47").bytes_le)  # GUID_CONSOLE_DISPLAY_STATE
    _watch.keep = display
    u.RegisterPowerSettingNotification(hwnd, ctypes.byref(display), 0)  # DEVICE_NOTIFY_WINDOW_HANDLE


def _monitor_info(u, W, mon):
    import glow

    mi = glow.MONITORINFO(ctypes.sizeof(glow.MONITORINFO))
    u.GetMonitorInfoW(mon, ctypes.byref(mi))
    return mi
