"""The VEGAS orb floating over every app on this PC: always on top, bottom right until dragged elsewhere (the spot is
kept), never takes the focus and is not in the taskbar or Alt+Tab. Only the orb takes clicks: anywhere else, even on
its glow, the click goes to the app under it. A tap opens the ask box beside it (ask.py), a right click the menu.

It is the dashboard's plasma ring with VEGAS inside. Its states follow the voice state grammar of the UI review
(docs/review/2026-12-24-ui-motion-review.md, section 5): any two differ in at least two of shape, motion and brightness,
colour comes fourth, so they read from the corner of the eye and without colour. A short caption names the state.

    off        thin grey ring, no core, still, 25 %           "Giọng nói tắt" (the mic is not open yet)
    muted      thin ring struck through in red, still, 35 %   "Mic tắt"
    idle       small core, breathing over 6 s, 70 %, blue     no caption; fades to 80 % after 2 minutes
    ready      full core and a thick arc draining with the follow-up time left, 75 %, blue   "Sẵn sàng · 0:06"
    listening  smooth round core, ripples out from the rim as loud as the mic really is, 100 %, teal   "Đang nghe"
    thinking   still core, a comet running round it every 1.25 s, 70 %, violet   "Đang nghĩ"
    speaking   ripples out from the core as loud as the voice really is, 100 %, bright violet   "Đang trả lời · chạm để dừng"
    error      grey ring with a red notch, still, 60 %        what is wrong and what to do

The plasma of each state is a loop of frames drawn once (kept on disk) and shown as drawn, so a frame costs a copy:
idle 6 s at 12 fps, the others 2.5 s at 32 fps. The arc, the ripples and the caption are drawn live over it. With Windows' animations off (reduced motion) shapes and brightness stay, ripples, comet and breathing
stop, and ready counts down in its caption only. Nothing is drawn while the PC is locked or its screen is off, nor
while a full-screen app is in front and VEGAS is not in a conversation.
"""

import ctypes
import json
import math
import os
import threading
import time

import numpy as np

from desktop import ACCENT, INK, STORE

SIDE = 240  # the window, in logical px (1.5x the plan's 160); the ring is about 52 % of it, the rest is room for its glow
WHITE = np.array((0.80, 0.92, 1.0), np.float32)  # the strands' hot core, white with the dashboard's blue in it
INK_F = np.array(INK, np.float32) / 255
GLASS = np.array((4, 12, 30), np.float32) / 255  # the dark blue inside the ring
POS_FILE = os.path.join(STORE, "orb.json")
HOP = 0.02  # the voice's loudness, every 20 ms

BLUE, TEAL, VIOLET, BRIGHT, GREY, RED = ACCENT, (64, 232, 200), (176, 124, 255), (206, 160, 255), (150, 162, 180), (255, 84, 84)
hexf = lambda h: tuple(int(h[i:i + 2], 16) / 255 for i in (1, 3, 5))  # noqa: E731
# the core's two colours per state (main.js palettes: rim, deep); teal and the violets are this app's own
PAL = {"blue": (hexf("#4FB8FF"), hexf("#0A2A66")), "teal": (hexf("#4FF0D2"), hexf("#053A33")),
       "violet": (hexf("#B489FF"), hexf("#2A0E5C")), "bright": (hexf("#CDA8FF"), hexf("#3A1470"))}
# shape, motion, light: the three channels the grammar asks two of to differ; col: the fourth, also the caption's ink.
# The plasma states: pal, core (its size), amp, freq and flow (the dashboard's noise: how far, how fine, how fast), loop
# (seconds, frames a second) and fps (shown at). Larger lobes and a slower flow than the dashboard's: at 126 px its finer
# waves read as small and choppy.
LOOKS = {
    "off": dict(shape="thin", motion="still", light=0.25, col=GREY, caption="Giọng nói tắt"),
    "muted": dict(shape="struck", motion="still", light=0.35, col=GREY, caption="Mic tắt"),
    "idle": dict(shape="small", motion="breathe", light=0.7, col=BLUE, caption="", pal="blue", core=0.85, amp=0.09, freq=1.5, flow=0.3, loop=(6.0, 12), fps=12),
    "ready": dict(shape="arc", motion="drain", light=0.75, col=BLUE, caption="Sẵn sàng · {left}", pal="blue", core=1.0, amp=0.09, freq=1.5, flow=0.5, loop=(2.5, 32), fps=32),
    "listening": dict(shape="rim ripples", motion="mic", light=1.0, col=TEAL, caption="Đang nghe", pal="teal", core=1.0, amp=0.04, freq=1.4, flow=0.5, loop=(2.5, 32), fps=32),
    "thinking": dict(shape="comet", motion="spin", light=0.7, col=VIOLET, caption="Đang nghĩ", pal="violet", core=1.0, amp=0.09, freq=1.6, flow=0.0, loop=(2.5, 32), fps=32),
    "speaking": dict(shape="core ripples", motion="voice", light=1.0, col=BRIGHT, caption="Đang trả lời\nchạm để dừng", pal="bright", core=1.0, amp=0.1, freq=1.6, flow=0.7, loop=(2.5, 32), fps=32),
    "error": dict(shape="notched", motion="still", light=0.6, col=GREY, caption="Có lỗi"),
}
AGENT = {"follow": "ready"}  # the agent's names for the orb's states
ACTIVE = ("ready", "listening", "thinking", "speaking")  # a tap stops these
PASSIVE = ("off", "muted", "idle", "error")  # hidden behind a full-screen app
MIC = {None: "off", "off": "muted", "missing": "error"}  # the mic's state shown while VEGAS is not talking
PROBLEM = {"missing": "Không thấy micro\nsếp cắm lại giúp em"}
DIM_AFTER, DIM = 120.0, 0.8  # idle this long: fades to 80 %; at the review's 45 % x 40 % the owner saw a dead grey ring
RING = 1.36  # the ready arc's radius, times the plasma ring's: outside its wobble, above the caption
COMET_TURNS = 2  # in the thinking loop's 2.5 s: 1.25 s a turn
# the sphere in polar form: angles round the ring, and from the eye (0, the centre) to the edge (pi/2)
TH = np.linspace(-np.pi, np.pi, 512, endpoint=False, dtype=np.float32)
AL = (np.pi / 2 * (1 - (1 - np.linspace(0, 1, 72)) ** 2)).astype(np.float32)  # denser near the edge, where the folds are
# the wordmark of packages/brand/vegas-lockup.svg (its strokes, in its own units): V, E as three bars, G, Λ, S
WORD = (
    [(84, 23), (92, 41), (100, 23)],
    [(111, 23), (127, 23)], [(111, 32), (124, 32)], [(111, 41), (127, 41)],
    "G", [(167, 41), (175, 23), (183, 41)], "S",
)
_text = {}


def snoise(v):
    """3D simplex noise, the dashboard's own GLSL (dashboard/src/noise.js, Ashima Arts) in numpy: v is (..., 3)."""
    def mod289(x):
        return x - np.floor(x / 289.0) * 289.0

    def permute(x):
        return mod289((x * 34.0 + 1.0) * x)

    C1, C2 = 1.0 / 6.0, 1.0 / 3.0
    i = np.floor(v + v.sum(-1, keepdims=True) * C2)
    x0 = v - i + i.sum(-1, keepdims=True) * C1
    g = (x0[..., [1, 2, 0]] <= x0).astype(v.dtype)  # step(x0.yzx, x0.xyz)
    l = 1.0 - g
    i1 = np.minimum(g, l[..., [2, 0, 1]])
    i2 = np.maximum(g, l[..., [2, 0, 1]])
    x1, x2, x3 = x0 - i1 + C1, x0 - i2 + C2, x0 - 0.5
    i = mod289(i)
    z = np.zeros_like(v[..., 0])
    o = np.ones_like(z)
    corner = lambda k: np.stack([z, i1[..., k], i2[..., k], o], -1)  # noqa: E731
    p = permute(permute(permute(i[..., 2:3] + corner(2)) + i[..., 1:2] + corner(1)) + i[..., 0:1] + corner(0))
    n_ = 1.0 / 7.0
    j = p - 49.0 * np.floor(p * n_ * n_)
    x_ = np.floor(j * n_)
    y_ = np.floor(j - 7.0 * x_)
    x = x_ * (2 * n_) + (0.5 * n_ - 1.0)
    y = y_ * (2 * n_) + (0.5 * n_ - 1.0)
    h = 1.0 - np.abs(x) - np.abs(y)
    sh = -(h <= 0).astype(v.dtype)
    gx = x + (np.floor(x) * 2.0 + 1.0) * sh
    gy = y + (np.floor(y) * 2.0 + 1.0) * sh
    grads = np.stack([gx, gy, h], -1)  # (..., 4, 3)
    grads = grads * (1.79284291400159 - 0.85373472095314 * (grads ** 2).sum(-1, keepdims=True))
    xs = np.stack([x0, x1, x2, x3], -2)  # (..., 4, 3)
    m = np.maximum(0.6 - (xs ** 2).sum(-1), 0.0) ** 2
    return 42.0 * ((m * m) * (grads * xs).sum(-1)).sum(-1)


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
    """The lettering in the middle of the orb's window, a 0..1 mask `S` px square with its glow; drawn once per size."""
    if S not in _text:
        from PIL import Image, ImageFilter

        text = lettering(round(S * 0.36))  # 36 % of the window (with its margins): inside the ring
        img = Image.new("L", (S, S), 0)
        img.paste(text, ((S - text.width) // 2, (S - text.height) // 2))
        glow = img.filter(ImageFilter.GaussianBlur(S * 0.02))
        _text[S] = (np.asarray(img, np.float32) / 255, np.asarray(glow, np.float32) / 255)
    return _text[S]


def surface(state, phase, theta=TH, alpha=AL):
    """The dashboard's core, a displaced sphere seen from the front, in polar form: for each angle round the ring (theta)
    and each point from the centre of the sphere to its edge (alpha, the angle from the eye), how far out it lands (1 = the
    ring's rest radius) and its light (RGB, the core's fragment shader times its alpha, as it is added on screen)."""
    L = LOOKS[state]
    rim_c, deep_c = PAL[L["pal"]]
    st, ct, sa, ca = np.sin(theta)[:, None], np.cos(theta)[:, None], np.sin(alpha)[None], np.cos(alpha)[None]
    normal = np.stack(np.broadcast_arrays(sa * ct, sa * st, ca), -1)
    # the dashboard moves its noise along a line (time x 0.65 and x -0.95); here round a circle, so the loop closes
    a = 2 * np.pi * phase
    secs = L["loop"][0]
    r1 = 0.65 * L["flow"] * secs * np.sqrt(3) / (2 * np.pi)
    r2 = 0.95 * L["flow"] * secs * np.sqrt(3) / (2 * np.pi)
    o1 = np.array((np.cos(a) * r1, np.sin(a) * r1, 3.1), np.float32)
    o2 = np.array((5.7, np.cos(a) * r2, -np.sin(a) * r2), np.float32)
    # the finer octave at 0.3, not the dashboard's 0.5: at this size it breaks the rim into small shards
    n = snoise(normal * L["freq"] + o1) + 0.3 * snoise(normal * L["freq"] * 2.1 + o2)
    radius = (0.92 + n * L["amp"] * 1.6) * sa / 0.92
    # the fragment shader: fresnel from the sphere's own normal (main.js does not recompute it after the displacement)
    f = (1 - ca) ** 2.3
    glow = np.clip((n + 0.6) / 1.4, 0, 1)
    glow = glow * glow * (3 - 2 * glow)  # smoothstep(-0.6, 0.8, n)
    rim = np.clip(f + glow * 0.45 * f, 0, 1)[..., None]
    col = np.array(deep_c, np.float32) * 0.2 * (1 - rim) + np.array(rim_c, np.float32) * 0.9 * rim
    col = col + np.array((0.88, 0.96, 1.0), np.float32) * (f ** 5 * 0.5)[..., None]
    a_ = np.clip(f * 0.72 + glow * 0.16 * f + 0.02, 0, 1)[..., None]
    return radius, col * a_


def raster(radius, light, R, S, sub=4):
    """The surface onto pixels: each stretch of it adds its light to every pixel it covers, as the dashboard's additive
    mesh does, so folds add up into bright strands. Both faces count: with the dashboard's culling, the white-hot edge
    disappears wherever the surface curls back just before it, and at this size the ring then looks patchy."""
    bins = int(S / 2 * 1.5 * sub)
    rb = np.clip(radius * R * sub, 0, bins - 2)
    lo, hi = np.minimum(rb[:, :-1], rb[:, 1:]), np.maximum(rb[:, :-1], rb[:, 1:])
    v = light[:, :-1]
    rows = np.arange(radius.shape[0])[:, None] * (bins + 2)
    # each stretch [lo, hi) adds its light to the bins it covers, in proportion (a stretch smaller than a bin still counts)
    delta = np.zeros((radius.shape[0] * (bins + 2), 3), np.float32)
    for edge, sign in ((lo, 1), (hi, -1)):
        i = np.floor(edge).astype(np.int64)
        fr = edge - i
        for at, w in ((rows + i, 1 - fr), (rows + i + 1, fr)):
            for ch in range(3):
                delta[:, ch] += np.bincount(at.ravel(), (sign * v[..., ch] * w).ravel(), len(delta))
    polar = np.cumsum(delta.reshape(radius.shape[0], bins + 2, 3), 1)
    c = np.cumsum(polar, 1)  # then a moving average one pixel (sub bins) wide: no stair steps
    polar = (c[:, sub:] - c[:, :-sub])[:, :bins] / sub
    return polar


def draw(state, phase, size):
    """One frame (PIL RGBA, `size` px square) of `state` at `phase` (0..1 of its loop), without the live parts (arc,
    ripples, caption)."""
    from PIL import Image, ImageFilter

    L = LOOKS[state]
    S = size
    c = S / 2
    tau = 2 * np.pi * phase
    R = S * 0.26
    col = np.array(L["col"], np.float32) / 255
    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32)
    dx, dy = xx - c + 0.5, yy - c + 0.5
    r = np.hypot(dx, dy)
    light = L["light"]
    if "pal" in L:
        breath = np.sin(tau - np.pi / 2) if L["motion"] == "breathe" else 0.0
        Rc = R * L["core"] * (1 + 0.03 * breath)  # idle breathes by 3 %
        sub = 4
        polar = raster(*surface(state, phase), Rc, S, sub)
        ti = ((np.arctan2(dy, dx) + np.pi) / (2 * np.pi) * len(TH)).astype(np.int32) % len(TH)
        lit = polar[ti, np.minimum((r * sub).astype(np.int32), polar.shape[1] - 1)] * 3.0  # the dashboard's tone: its rim burns white
        if L["shape"] == "comet":  # a bright head running round just outside the core, its tail fading behind it
            behind = (tau * COMET_TURNS - np.arctan2(dx, -dy)) % (2 * np.pi)
            tail = np.exp(-behind / 1.1)
            band = np.exp(-(((r - R * 1.22) / (S * (0.006 + 0.014 * tail))) ** 2))
            lit += (band * tail * 3.0)[..., None] * (0.5 * col + 0.5 * WHITE)
        # the dashboard's bloom (UnrealBloomPass: strength .7, threshold .32): the bright parts, blurred wide, added back
        bright = np.clip(lit - 0.25, 0, None)
        img = Image.fromarray((np.clip(bright, 0, 1) * 255).astype(np.uint8), "RGB")
        bloom = sum(w * np.asarray(img.filter(ImageFilter.GaussianBlur(S * k)), np.float32) / 255
                    for w, k in ((1.0, 0.012), (1.0, 0.035), (0.9, 0.07)))
        lit = lit + bloom * 0.7
        lit += (0.24 * np.exp(-(((r - Rc * 0.9) / (Rc * 0.45)) ** 2)))[..., None] * col  # its haze
        lit = np.clip(lit, 0, 1) * light * (1 + 0.06 * breath)  # after the tone: the state's brightness reads
    else:  # no core: a thin ring, struck through or notched
        line = np.exp(-(((r - R) / max(1.0, S / 160)) ** 2))
        lit = (line * light * 1.6)[..., None] * col
        red = np.array(RED, np.float32) / 255
        if L["shape"] == "struck":  # a red stroke from top right to bottom left, across the ring
            dist = np.abs(dx + dy) / np.sqrt(2)
            along = np.abs(dx - dy) / np.sqrt(2)
            mark = np.exp(-((dist / max(1.2, S / 110)) ** 2)) * np.clip((R * 1.15 - along) / 2, 0, 1)
        elif L["shape"] == "notched":  # a thick red stretch at the top of the ring, cut off from it by two gaps
            ang = np.abs(np.arctan2(dx, -dy))
            lit *= np.clip((ang - 0.42) / 0.05, 0, 1)[..., None]
            mark = np.exp(-(((r - R) / max(1.5, S / 70)) ** 2)) * np.clip((0.32 - ang) / 0.04, 0, 1)
        else:
            mark = np.zeros_like(r)
        lit = lit * (1 - mark)[..., None] + mark[..., None] * red

    # the glass inside the ring: a dark blue disc, so the word reads over light apps too
    glass = np.clip((R * 0.93 - r) / (R * 0.12), 0, 1) * 0.85
    P, A = GLASS * glass[..., None], glass  # premultiplied colour, alpha
    lc = np.clip(lit, 0, 1)
    la = lc.max(-1)
    P, A = lc + P * (1 - la)[..., None], la + A * (1 - la)
    text, halo = word(S)
    tg = np.clip(halo * 0.8 * light, 0, 1)
    P, A = col * tg[..., None] + P * (1 - tg)[..., None], tg + A * (1 - tg)
    t = text * (0.35 + 0.65 * light)  # the word as bright as the state
    P, A = INK_F * t[..., None] + P * (1 - t)[..., None], t + A * (1 - t)
    rgb = P / np.maximum(A, 1e-6)[..., None]
    return Image.fromarray(np.dstack([rgb * 255, A * 255]).clip(0, 255).round().astype(np.uint8), "RGBA")


def caption(text, S, col):
    """A caption on its dark pill for a window `S` px square: (premultiplied BGRA uint16, 256 - alpha) of the same size.
    A second line (after a newline) is smaller and dimmer: the hint."""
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
    ImageDraw.Draw(pill).rounded_rectangle((0, 0, w - 1, h - 1), radius=min(h // 2, round(sizes[0] * 0.75)), fill=225)
    d, y = ImageDraw.Draw(ink), round(sizes[0] * 0.1)
    for n, (f, s, b, lh) in enumerate(zip(fonts, lines, boxes, heights)):
        d.text(((w - (b[2] - b[0])) // 2 - b[0], y + (lh - (b[3] - b[1])) // 2 - b[1]), s, fill=255 if n == 0 else 185, font=f)
        y += lh
    p, k = np.asarray(pill, np.float32) / 255, np.asarray(ink, np.float32) / 255
    a = p * (1 - k) + k
    rgb = GLASS[::-1] * (p * (1 - k))[..., None] + (np.array(col[::-1], np.float32) / 255) * k[..., None]
    img = np.dstack([rgb, a]) * 255
    return img.round().astype(np.uint16), (256 - np.round(a * 256)).astype(np.uint16)


def label(state, left=0.0, problem=""):
    """The caption under the orb: ready counts the follow-up's seconds down (`left`), an error says what is wrong."""
    text = LOOKS[state]["caption"]
    if state == "error" and problem:
        return problem
    secs = max(0, math.ceil(left))
    return text.replace("{left}", f"{secs // 60}:{secs % 60:02d}")


def premultiplied(img):
    """BGRA uint8 with colour times alpha: what a layered window takes."""
    a = np.asarray(img, dtype=np.uint16)
    out = np.empty(a.shape, np.uint8)
    out[..., :3] = (a[..., 2::-1] * a[..., 3:4] // 255).astype(np.uint8)
    out[..., 3] = a[..., 3]
    return out


def frames_of(state):
    L = LOOKS[state]
    return round(L["loop"][0] * L["loop"][1]) if "loop" in L else 1


def loop(state, size, n=None):
    """The state's frames (n x size x size x 4, BGRA). Drawing the plasma takes some 15 s a state, so they are kept on
    disk (next to the orb's spot, ~18 MB a state at 240 px) under a hash of this file: a change to the drawing draws them
    anew, and the frames of older drawings are deleted."""
    import glob
    import hashlib

    n = n or frames_of(state)
    with open(__file__, "rb") as f:
        key = hashlib.sha1(f.read()).hexdigest()[:10]
    path = os.path.join(STORE, f"orb-{state}-{size}-{key}.npy")
    try:
        frames = np.load(path)
        if frames.shape == (n, size, size, 4):
            return frames
    except (OSError, ValueError):
        pass
    frames = np.stack([premultiplied(draw(state, i / n, size)) for i in range(n)])
    try:
        for old in glob.glob(os.path.join(STORE, "orb-*.npy")):
            if f"-{key}" not in old or os.path.basename(old).startswith(f"orb-{state}-{size}-"):
                os.remove(old)
        os.makedirs(STORE, exist_ok=True)
        np.save(path + ".tmp.npy", frames)
        os.replace(path + ".tmp.npy", path)
    except OSError:
        pass  # no cache: drawn again next time
    return frames


def blend(a, b, w):
    """Two uint8 frames mixed, `w` of 256 parts of b, in eighths: a few halvings in uint8, no wider copy."""
    k = round(w / 32)
    if k <= 0:
        return a
    if k >= 8:
        return b
    x = a
    for bit in range(3):  # x = (x + a or b) / 2 per bit of k, lowest first: k / 8 of b
        y = b if k >> bit & 1 else a
        if x is not y:
            x = (x & y) + ((x ^ y) >> 1)
    return x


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

    def __init__(self, S):
        yy, xx = np.mgrid[0:S, 0:S].astype(np.float32)
        dx, dy = xx - S / 2 + 0.5, yy - S / 2 + 0.5
        r = np.hypot(dx, dy)
        self.S, self.ridx = S, np.minimum((r * 2).astype(np.intp), S * 2)
        line = np.exp(-(((r - S * 0.26 * RING) / max(1.2, S / 100)) ** 2))  # some 4 px thick at 240
        self.arc_px = np.flatnonzero(line > 0.02)
        self.arc_place = ((np.arctan2(dx, -dy) / (2 * np.pi)) % 1).ravel()[self.arc_px]
        self.arc_line = line.ravel()[self.arc_px]
        self.captions = {}

    def arc(self, frame, left):
        """The ready arc over a BGRA frame (in place): in full the `left` part (1..0) of the follow-up, a faint track after."""
        flat = frame.reshape(-1).view(np.uint32)  # a pixel as one number: taken and put back in one go
        a = (self.arc_line * np.where(self.arc_place <= left, 0.95, 0.18) * 256).astype(np.uint16)[:, None]
        px = np.take(flat, self.arc_px).view(np.uint8).reshape(-1, 4).astype(np.uint16)
        add = np.array(BLUE[::-1] + (255,), np.uint16)
        np.put(flat, self.arc_px, ((px * (256 - a) + add * a) >> 8).astype(np.uint8).view(np.uint32).ravel())

    def ripples(self, frame, kind, level_at, now, col):
        """Rings running out from the rim (kind "rim") or the core ("core") over a BGRA frame (in place). Each ring is as
        bright as the voice was when it left: one 1D profile a frame, looked up by each pixel's distance."""
        S = self.S
        R = S * 0.26
        r = np.arange(S * 2 + 1, dtype=np.float32) / 2
        r0, secs = (R * 1.05, 0.9) if kind == "rim" else (R * 0.3, 1.1)
        r1 = S * 0.5
        v = (r1 - r0) / secs
        d = r - r0
        amp = level_at(now - np.clip(d, 0, None) / v)
        crest = (0.5 + 0.5 * np.cos(2 * np.pi * (d - v * now) / (S * 0.09))) ** 3
        fade = np.clip(1 - d / (r1 - r0), 0, 1) ** 1.3 * np.clip(d / (S * 0.02), 0, 1)
        prof = np.clip(amp * crest * fade * np.where(r < R * 0.93, 0.45, 1.0) * 1.1, 0, 1)  # gentler over the word
        if prof.max() < 0.004:
            return
        tint = 0.6 * np.array(col[::-1], np.float32) + 0.4 * 255
        lut = (prof[:, None] * np.append(tint, 255)).astype(np.uint8)  # BGRA per distance, taken as one uint32
        out = frame.astype(np.uint16)
        out += np.take(lut.view(np.uint32).ravel(), self.ridx).view(np.uint8).reshape(frame.shape)
        np.minimum(out, 255, out=out)
        frame[:] = out

    def caption(self, frame, text, col):
        """The caption's pill at the bottom of a BGRA frame (in place)."""
        if not text:
            return
        key = (text, col)
        if key not in self.captions:
            self.captions[key] = caption(text, self.S, col)
        img, inv = self.captions[key]
        h, w = inv.shape
        S = self.S
        y0 = S - h - max(2, S // 80) if "\n" in text else min(round(S * 0.875), S - h)
        x0 = (S - w) // 2
        sl = frame[y0:y0 + h, x0:x0 + w]
        sl[:] = np.minimum(((sl * inv[..., None]) >> 8) + img, 255)


def picture(loops, fields, state, t, *, still=False, level_at=None, now=0.0, left=1.0, text="", prev=None, mix=1.0):
    """The frame shown (BGRA uint8) of `state` at `t` s into its loop: its plasma (blended from the state before, `prev`,
    while `mix` < 1), then the live parts. `level_at(times)`: the voice's loudness then (listening, speaking)."""
    def base(s):
        frames, L = loops[s], LOOKS[s]
        if len(frames) == 1 or still:
            return frames[0]
        return frames[int(t * L["loop"][1]) % len(frames)]

    frame = base(state)
    if prev is not None and mix < 1:
        frame = blend(base(prev), frame, int(mix * 256))
    L = LOOKS[state]
    if frame.base is not None and (text or L["motion"] in ("drain", "mic", "voice")):
        frame = frame.copy()  # never draw on the kept frames
    if not still:
        if L["motion"] == "drain":
            fields.arc(frame, left)
        elif L["motion"] in ("mic", "voice") and level_at:
            fields.ripples(frame, "rim" if L["motion"] == "mic" else "core", level_at, now, L["col"])
    fields.caption(frame, text, L["col"])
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
    150 ms), back to idle slowly, the rest in between."""
    if state == "listening":
        return 0.12, lambda x: 1 - (1 - x) ** 3
    if state == "idle":
        return 0.6, lambda x: 1 - (1 - x) ** 2
    return 0.28, lambda x: x * x * (3 - 2 * x)


class FloatingOrb:
    """The orb's window, in its own thread. `on_ask(text)` sends a question typed in its ask box (False: busy);
    `items()` gives the right-click menu as (label, checked() or None, action) tuples, None for a line. The agent feeds
    it its state (`state`), the mic's state (`mic`), the mic's frames (`hear`) and the voice it plays (`out`)."""

    def __init__(self, on_ask, items, log, on_stop=None):
        import ask

        self.items, self.log, self.on_stop = items, log, on_stop
        self.follow_s, self.since = 6.0, time.monotonic()  # the follow window, and when the state last changed
        self.active_at = self.since  # the last state change or hover: idle dims a while after it
        self.box = ask.AskBox(on_ask, log)
        self.mode, self.mic_state, self.problem = "idle", None, ""
        self.mic_level, self.mic_t = 0.0, 0.0
        self.voice = (0.0, np.zeros(0, np.float32))  # the voice being played: (start, loudness every HOP)
        self.loops, self.rect, self.hwnd = {}, None, None  # rect: (left, top, side) in pixels, once the window exists
        self.press = self.pane = None
        self.dragging = self.catching = False
        self.still = self.full = self.locked = False
        self.screen_on = True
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

    def answer(self, text):
        """Any thread: shows the answer beside the orb for a few seconds."""
        self.box.answer(text)

    def wake(self):
        if self.hwnd:
            self.u.PostMessageW(self.hwnd, 0x8000, 0, 0)  # WM_APP: the orb's loop draws the change now, not next frame

    def shown(self):
        """The state to show: VEGAS's own while it talks, else what the mic says."""
        if self.mode != "idle":
            return self.mode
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
        for s in ("off", "muted", "error", "idle"):
            self.loops[s] = loop(s, side)
        fields = Fields(side)
        threading.Thread(target=self.draw_rest, args=(side,), daemon=True, name="orb-draw").start()

        proc = glow.WNDPROC(self.proc)
        wc = glow.WNDCLASSEXW(ctypes.sizeof(glow.WNDCLASSEXW), 0, proc, 0, 0, None, None, u.LoadCursorW(None, 32649), None, None, "vega-orb", None)
        u.RegisterClassExW(ctypes.byref(wc))
        x, y = self.start_pos(u, W, side)
        # layered, topmost, toolwindow (no taskbar, no Alt+Tab), noactivate; WS_EX_TRANSPARENT comes and goes with the cursor
        self.pane = glow.Pane(x, y, side, side, "vega-orb", 0x80000 | 0x8 | 0x80 | 0x08000000 | 0x20, "VEGAS orb")
        self.hwnd = self.pane.hwnd
        self.catching = False
        self.rect = (x, y, side)
        self.box.setup(u, W, scale, self.pane.hwnd)
        _watch(u, W, self.hwnd)
        msg = W.MSG()
        t0 = last = polled = time.monotonic()
        self.poll()
        cur, prev, changed, curve, dur = self.shown(), None, t0, None, 0.0
        cur = cur if cur in self.loops else "idle"
        fade, dim, level, hist, drawn, visible = 0.0, 1.0, 0.0, [], None, True
        while True:
            now = time.monotonic()
            dt, last = now - last, now
            if now - polled >= 1:
                self.poll()
                polled = now
            want = self.shown()
            want = want if want in self.loops else "idle"
            if want != cur:
                prev, cur, changed = cur, want, now
                dur, curve = (0.0, None) if self.still else ease(cur)
            if self.locked or not self.screen_on or (self.full and cur in PASSIVE):  # nobody sees it: nothing drawn
                if visible:
                    self.pane.push(0)
                    visible, drawn = False, None
                self.pump(u, msg, 250)
                continue
            visible = True
            if self.follow_cursor():
                self.active_at = now
            # the voice's loudness: rises within 40 ms, falls over 200 ms
            target = 0.0
            if cur == "listening" and now - self.mic_t < 0.3:
                target = self.mic_level
            elif cur == "speaking":
                target = at(self.voice, now)
            level += (target - level) * (1 - math.exp(-dt / (0.04 if target > level else 0.2)))
            if cur in ("listening", "speaking"):
                hist = [h for h in hist if now - h[0] < 1.5] + [(now, level)]
                ht, hv = np.array([h[0] for h in hist]), np.array([h[1] for h in hist])
            fade += (1 - fade) * 0.25  # fades in once, at the start
            dim_to = DIM if cur == "idle" and now - self.active_at > DIM_AFTER else 1.0
            dim += (dim_to - dim) * min(1.0, dt / 0.4)
            mix = curve(min(1.0, (now - changed) / dur)) if dur and now - changed < dur else 1.0
            L = LOOKS[cur]
            left = 1 - (now - self.since) / max(0.1, self.follow_s)
            text = label(cur, left * self.follow_s, self.problem)
            moving = not self.still and L["motion"] != "still"
            alpha = round(255 * fade * dim)
            key = (cur, text, alpha, mix)
            if moving or key != drawn:
                self.pane.px[:] = picture(self.loops, fields, cur, now - t0, still=self.still, now=now, left=left, text=text,
                                          level_at=lambda ts: np.interp(ts, ht, hv), prev=prev, mix=mix)
                self.pane.push(alpha)
                drawn = key
            settling = mix < 1 or abs(dim - dim_to) > 0.01 or fade < 0.99 or self.box.say
            fps = L.get("fps", 10) if moving else 30 if settling else 10  # still: 10 a second, for the cursor
            self.pump(u, msg, max(0, int((1 / fps - (time.monotonic() - now)) * 1000)))
            self.box.tick(self.rect, self.work())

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
        self.full = busy and quns.value in (2, 3, 4)  # QUNS_BUSY (full screen), RUNNING_D3D_FULL_SCREEN, PRESENTATION_MODE

    def draw_rest(self, side):
        for s in ("listening", "ready", "speaking", "thinking"):
            self.loops[s] = loop(s, side)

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

    def safe(self, fn):
        try:
            fn()
        except Exception as e:  # noqa: BLE001
            self.log(f"[agent] orb action failed: {e}")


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
