"""The VEGAS orb floating over every app on this PC: always on top, bottom right until dragged elsewhere (the spot is
kept), never takes the focus and is not in the taskbar or Alt+Tab. Only the orb takes clicks: anywhere else, even on
its glow, the click goes to the app under it. A tap opens the ask box beside it (ask.py), a right click the menu.

It is the dashboard's plasma ring with VEGAS inside. Each voice state has its own colour and a caption, so the owner
can tell them apart at a glance: idle dim blue and calm; follow (ready for the next sentence, no wake word needed) bright
blue with a ring running down the time left; listening green, moving with a voice; thinking and speaking violet. While
VEGAS is busy with a conversation a tap stops it (ask.py's box opens only from idle). Each state is a loop of frames drawn
once, so showing it costs a copy; only the follow ring is drawn live.
"""

import ctypes
import json
import math
import os
import threading
import time

import numpy as np

from desktop import ACCENT, INK, STORE

LOOP_S, FPS = 5.0, 16  # every motion below repeats exactly in one loop, drawn at FPS
FRAMES = int(LOOP_S * FPS)
SHOW_FPS = 30  # shown at, blending the two nearest drawn frames: the slow flow then glides instead of stepping
SIDE = 240  # the window, in logical px; the ring is about 52 % of it (some 126 px), the rest is room for its wobble and glow
WHITE = np.array((0.80, 0.92, 1.0), np.float32)  # the strands' hot core, white with the dashboard's blue in it
INK_F = np.array(INK, np.float32) / 255
GLASS = np.array((4, 12, 30), np.float32) / 255  # the dark blue inside the ring
POS_FILE = os.path.join(STORE, "orb.json")

# the dashboard's core (dashboard/src/main.js, MODES[...].look): noise amplitude and frequency, plus here how fast the
# noise flows, how bright it is, whether a voice drives it (the dashboard's fake voice envelope while listening), its
# colour (the dashboard's idle blue, success green for listening, a violet for VEGAS's own turn) and the caption under it
BLUE, GREEN, VIOLET = ACCENT, (94, 240, 160), (176, 124, 255)
hexf = lambda h: tuple(int(h[i:i + 2], 16) / 255 for i in (1, 3, 5))  # noqa: E731
# the core's two colours per state (main.js palettes: rim, deep); violet is this app's own, for VEGAS's turn
PAL = {"blue": (hexf("#4FB8FF"), hexf("#0A2A66")), "green": (hexf("#5EF0A0"), hexf("#05361A")), "violet": (hexf("#B489FF"), hexf("#2A0E5C"))}
# fewer, larger lobes and a slower flow than the dashboard's numbers (amp .1, freq 2.2): at 126 px its finer waves read as
# small and choppy, where the dashboard's full-screen orb, blurred by its bloom, reads smooth
LOOKS = {
    "idle": dict(amp=0.09, freq=1.5, flow=0.45, light=0.72, bloom=0.8, voice=False, sparks=0, col=BLUE, pal="blue", caption=""),
    "follow": dict(amp=0.11, freq=1.5, flow=0.6, light=1.0, bloom=1.0, voice=False, sparks=1, col=BLUE, pal="blue", caption="Sẵn sàng"),
    "listening": dict(amp=0.1, freq=1.4, flow=0.8, light=1.05, bloom=1.0, voice=True, sparks=2, col=GREEN, pal="green", caption="Đang nghe…"),
    "thinking": dict(amp=0.13, freq=1.9, flow=0.8, light=0.95, bloom=0.9, voice=False, sparks=2, col=VIOLET, pal="violet", caption="Đang nghĩ…"),
    "speaking": dict(amp=0.1, freq=1.6, flow=0.8, light=1.05, bloom=1.0, voice=True, sparks=3, col=VIOLET, pal="violet", caption="Đang trả lời"),
}
for _l in LOOKS.values():
    _l["rim"], _l["deep"] = PAL[_l["pal"]]
ACTIVE = ("follow", "listening", "thinking", "speaking")  # a tap stops these
RING = 1.36  # the follow ring's radius, times the plasma ring's: outside its wobble, above the caption
# the sphere in polar form: angles round the ring, and from the eye (0, the centre) to the edge (pi/2)
TH = np.linspace(-np.pi, np.pi, 512, endpoint=False, dtype=np.float32)
AL = (np.pi / 2 * (1 - (1 - np.linspace(0, 1, 72)) ** 2)).astype(np.float32)  # denser near the edge, where the folds are
SPARKS = 7
SPARK = [(a, r, o) for a, r, o in zip(np.linspace(0, 2 * np.pi, SPARKS, endpoint=False) + 0.4, (0.95, 1.1, 1.0, 1.15, 1.05, 0.9, 1.2), np.linspace(0, 1, SPARKS, endpoint=False) * 0.83)]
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


def voice(phase):
    """The dashboard's fake voice envelope (main.js, while listening), its rhythms rounded so they close the loop."""
    t = 2 * np.pi * phase
    return max(0.0, np.sin(t * 5) * np.sin(t * 2) * 0.6 + np.sin(t * 11) * 0.25 + 0.35)


def surface(state, phase, theta=TH, alpha=AL):
    """The dashboard's core, a displaced sphere seen from the front, in polar form: for each angle round the ring (theta)
    and each point from the centre of the sphere to its edge (alpha, the angle from the eye), how far out it lands (1 = the
    ring's rest radius) and its light (RGB, the core's fragment shader times its alpha, as it is added on screen)."""
    L = LOOKS[state]
    amp = L["amp"] + (voice(phase) * 0.12 * L["voice"])  # main.js adds audio x .32; gentler at this size
    st, ct, sa, ca = np.sin(theta)[:, None], np.cos(theta)[:, None], np.sin(alpha)[None], np.cos(alpha)[None]
    normal = np.stack(np.broadcast_arrays(sa * ct, sa * st, ca), -1)
    # the dashboard moves its noise along a line (time x 0.65 and x -0.95); here round a circle, so the loop closes
    a = 2 * np.pi * phase
    r1 = 0.65 * L["flow"] * LOOP_S * np.sqrt(3) / (2 * np.pi)
    r2 = 0.95 * L["flow"] * LOOP_S * np.sqrt(3) / (2 * np.pi)
    o1 = np.array((np.cos(a) * r1, np.sin(a) * r1, 3.1), np.float32)
    o2 = np.array((5.7, np.cos(a) * r2, -np.sin(a) * r2), np.float32)
    # the finer octave at 0.3, not the dashboard's 0.5: at this size it breaks the rim into small shards
    n = snoise(normal * L["freq"] + o1) + 0.3 * snoise(normal * L["freq"] * 2.1 + o2)
    radius = (0.92 + n * amp * 1.6) * sa / 0.92
    # the fragment shader: fresnel from the sphere's own normal (main.js does not recompute it after the displacement)
    f = (1 - ca) ** 2.3
    glow = np.clip((n + 0.6) / 1.4, 0, 1)
    glow = glow * glow * (3 - 2 * glow)  # smoothstep(-0.6, 0.8, n)
    rim = np.clip(f + glow * 0.45 * f, 0, 1)[..., None]
    col = np.array(L["deep"], np.float32) * 0.2 * (1 - rim) + np.array(L["rim"], np.float32) * 0.9 * rim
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
    """One frame (PIL RGBA, `size` px square) of `state` at `phase` (0..1 of the loop)."""
    from PIL import Image, ImageFilter

    L = LOOKS[state]
    S = size
    c = S / 2
    tau = 2 * np.pi * phase
    R = S * 0.26
    breath = 0.5 + 0.5 * np.sin(tau - np.pi / 2)
    light = L["light"] * (0.92 + 0.08 * breath) * ((1 + voice(phase) * 0.35) if L["voice"] else 1)
    col = np.array(L["col"], np.float32) / 255

    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32)
    dx, dy = xx - c + 0.5, yy - c + 0.5
    r = np.hypot(dx, dy)
    sub = 4
    polar = raster(*surface(state, phase), R, S, sub)
    ti = ((np.arctan2(dy, dx) + np.pi) / (2 * np.pi) * len(TH)).astype(np.int32) % len(TH)
    lit = polar[ti, np.minimum((r * sub).astype(np.int32), polar.shape[1] - 1)] * 3.0  # the dashboard's tone: its rim burns white
    # the dashboard's bloom (UnrealBloomPass: strength .7, threshold .32): the bright parts, blurred wide, added back
    bright = np.clip(lit - 0.25, 0, None)
    img = Image.fromarray((np.clip(bright, 0, 1) * 255).astype(np.uint8), "RGB")
    bloom = sum(w * np.asarray(img.filter(ImageFilter.GaussianBlur(S * k)), np.float32) / 255
                for w, k in ((1.0, 0.012), (1.0, 0.035), (0.9, 0.07)))
    lit = lit + bloom * 0.7 * L["bloom"]
    lit += (0.24 * (0.85 + 0.3 * breath) * np.exp(-(((r - R * 0.9) / (R * 0.45)) ** 2)))[..., None] * col  # its haze, in and out
    for a, rr, o in SPARK:  # a few sparks leaving the ring and fading out
        q = (phase * L["sparks"] + o) % 1
        sx, sy = c + np.cos(a + q * 0.6) * R * (rr + 0.45 * q), c + np.sin(a + q * 0.6) * R * (rr + 0.45 * q)
        lit += (np.exp(-(((xx - sx) ** 2 + (yy - sy) ** 2) / (S / 150) ** 2)) * np.sin(np.pi * q) ** 2)[..., None] * (L["sparks"] > 0)
    lit *= light

    # the glass inside the ring: a dark blue disc, so the word reads over light apps too
    glass = np.clip((R * 0.93 - r) / (R * 0.12), 0, 1) * 0.85
    P, A = GLASS * glass[..., None], glass  # premultiplied colour, alpha
    lc = np.clip(lit, 0, 1)
    la = lc.max(-1)
    P, A = lc + P * (1 - la)[..., None], la + A * (1 - la)
    text, halo = word(S)
    tg = np.clip(halo * 0.8 * light, 0, 1)
    P, A = col * tg[..., None] + P * (1 - tg)[..., None], tg + A * (1 - tg)
    t = text * min(1.0, 0.8 + 0.2 * light)
    P, A = INK_F * t[..., None] + P * (1 - t)[..., None], t + A * (1 - t)
    if L["caption"]:  # a dark pill under the ring, so it reads over light and dark apps
        pill, ink = caption(L["caption"], S)
        h, w = pill.shape
        y0 = min(round(S * 0.875), S - h)
        x0 = (S - w) // 2
        sl = np.s_[y0:y0 + h, x0:x0 + w]
        P[sl], A[sl] = GLASS * pill[..., None] + P[sl] * (1 - pill)[..., None], pill + A[sl] * (1 - pill)
        P[sl], A[sl] = col * ink[..., None] + P[sl] * (1 - ink)[..., None], ink + A[sl] * (1 - ink)
    rgb = P / np.maximum(A, 1e-6)[..., None]
    return Image.fromarray(np.dstack([rgb * 255, A * 255]).clip(0, 255).round().astype(np.uint8), "RGBA")


def caption(text, S):
    """A caption's pill and ink (two 0..1 masks of the same size) for a window `S` px square."""
    from PIL import Image, ImageDraw, ImageFont

    size = max(8, round(S * 0.075))
    try:
        font = ImageFont.truetype("seguisb.ttf", size)  # Segoe UI Semibold
    except OSError:
        font = ImageFont.load_default(size)
    x0, y0, x1, y1 = font.getbbox(text)
    pad = round(size * 0.55)
    w, h = min(S, x1 - x0 + 2 * pad), round(size * 1.45)
    pill, ink = Image.new("L", (w, h), 0), Image.new("L", (w, h), 0)
    ImageDraw.Draw(pill).rounded_rectangle((0, 0, w - 1, h - 1), radius=h // 2, fill=225)
    ImageDraw.Draw(ink).text(((w - (x1 - x0)) // 2 - x0, (h - (y1 - y0)) // 2 - y0), text, fill=255, font=font)
    return np.asarray(pill, np.float32) / 255, np.asarray(ink, np.float32) / 255


def countdown(S):
    """For the follow ring: each pixel's place round it (0 at the top, clockwise to 1) and how much of the ring it is."""
    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32)
    dx, dy = xx - S / 2 + 0.5, yy - S / 2 + 0.5
    place = (np.arctan2(dx, -dy) / (2 * np.pi)) % 1
    line = np.exp(-(((np.hypot(dx, dy) - S * 0.26 * RING) / max(1.0, S / 110)) ** 2))
    return place, line


def run_down(frame, left, ring):
    """The follow ring over a premultiplied BGRA frame: a faint track, and in full the `left` part (1..0) of the time."""
    place, line = ring
    a = line * np.where(place <= left, 0.95, 0.18)
    out = frame.astype(np.float32) * (1 - a)[..., None]
    out[..., :3] += a[..., None] * np.array(BLUE[::-1], np.float32)
    out[..., 3] += a * 255
    return out.clip(0, 255).astype(np.uint8)


def premultiplied(img):
    """BGRA uint8 with colour times alpha: what a layered window takes."""
    a = np.asarray(img, dtype=np.uint16)
    out = np.empty(a.shape, np.uint8)
    out[..., :3] = (a[..., 2::-1] * a[..., 3:4] // 255).astype(np.uint8)
    out[..., 3] = a[..., 3]
    return out


def loop(state, size):
    """The state's frames (FRAMES x size x size x 4, BGRA). Drawing them takes some 15 s a state, so they are kept on disk
    (next to the orb's spot, ~18 MB a state at 240 px) under a hash of this file: a change to the drawing draws them anew."""
    import glob
    import hashlib

    with open(__file__, "rb") as f:
        key = hashlib.sha1(f.read()).hexdigest()[:10]
    path = os.path.join(STORE, f"orb-{state}-{size}-{key}.npy")
    try:
        frames = np.load(path)
        if frames.shape == (FRAMES, size, size, 4):
            return frames
    except (OSError, ValueError):
        pass
    frames = np.stack([premultiplied(draw(state, i / FRAMES, size)) for i in range(FRAMES)])
    try:
        for old in glob.glob(os.path.join(STORE, f"orb-{state}-{size}-*.npy")):
            os.remove(old)
        os.makedirs(STORE, exist_ok=True)
        np.save(path + ".tmp.npy", frames)
        os.replace(path + ".tmp.npy", path)
    except OSError:
        pass  # no cache: drawn again next time
    return frames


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


class FloatingOrb:
    """The orb's window, in its own thread. `on_ask(text)` sends a question typed in its ask box (False: busy);
    `items()` gives the right-click menu as (label, checked() or None, action) tuples, None for a line."""

    def __init__(self, on_ask, items, log, on_stop=None):
        import ask

        self.items, self.log, self.on_stop = items, log, on_stop
        self.follow_s, self.since = 6.0, time.monotonic()  # the follow window, and when the state last changed
        self.box = ask.AskBox(on_ask, log)
        self.mode = "idle"
        self.loops, self.rect = {}, None  # rect: (left, top, side) in pixels, once the window exists
        self.press = self.pane = None
        self.dragging = self.catching = False
        threading.Thread(target=self.run, daemon=True, name="orb").start()

    def state(self, s):
        s = s if s in LOOKS else "idle"
        if s != self.mode:
            self.since = time.monotonic()
        self.mode = s

    def answer(self, text):
        """Any thread: shows the answer beside the orb for a few seconds."""
        self.box.answer(text)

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
        self.loops["idle"] = loop("idle", side)
        ring = countdown(side)
        threading.Thread(target=self.draw_rest, args=(side,), daemon=True, name="orb-draw").start()

        proc = glow.WNDPROC(self.proc)
        wc = glow.WNDCLASSEXW(ctypes.sizeof(glow.WNDCLASSEXW), 0, proc, 0, 0, None, None, u.LoadCursorW(None, 32649), None, None, "vega-orb", None)
        u.RegisterClassExW(ctypes.byref(wc))
        x, y = self.start_pos(u, W, side)
        # layered, topmost, toolwindow (no taskbar, no Alt+Tab), noactivate; WS_EX_TRANSPARENT comes and goes with the cursor
        self.pane = glow.Pane(x, y, side, side, "vega-orb", 0x80000 | 0x8 | 0x80 | 0x08000000 | 0x20, "VEGAS orb")
        self.catching = False
        self.rect = (x, y, side)
        self.box.setup(u, W, scale, self.pane.hwnd)
        fade, t0, msg = 0.0, time.monotonic(), W.MSG()
        cur, prev, blend = "idle", None, 1.0
        while True:
            start = time.monotonic()
            fade += (1 - fade) * 0.25  # fades in once, at the start
            mode = self.mode if self.mode in self.loops else "idle"
            if mode != cur:  # crossfade from the old state's loop over ~0.3 s
                prev, cur, blend = cur, mode, 0.0
            pos = (start - t0) * FPS
            i, j, w = int(pos) % FRAMES, (int(pos) + 1) % FRAMES, pos % 1

            def at(state):
                return self.loops[state][i] * (1 - w) + self.loops[state][j] * w

            frame = at(cur)
            if blend < 1:
                blend = min(1.0, blend + 1 / (0.3 * SHOW_FPS))
                frame = at(prev) * (1 - blend) + frame * blend
            frame = frame.astype(np.uint8)
            if cur == "follow":
                frame = run_down(frame, 1 - (start - self.since) / max(0.1, self.follow_s), ring)
            self.pane.px[:] = frame
            self.pane.push(255 * fade)
            self.follow_cursor()
            # sleep until the next frame, but wake at once for the mouse (drag, tap)
            u.MsgWaitForMultipleObjects(0, None, False, max(0, int((1 / SHOW_FPS - (time.monotonic() - start)) * 1000)), 0x4FF)
            while u.PeekMessageW(ctypes.byref(msg), None, 0, 0, 1):
                if self.box.key(msg):
                    continue
                u.TranslateMessage(ctypes.byref(msg))
                u.DispatchMessageW(ctypes.byref(msg))
            self.box.tick(self.rect, self.work())

    def draw_rest(self, side):
        for s in ("listening", "follow", "speaking", "thinking"):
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
        """Takes the mouse only over the orb itself: elsewhere (its glow, the corners) clicks go through."""
        if self.dragging or self.press:
            return
        pt = self.W.POINT()
        self.u.GetCursorPos(ctypes.byref(pt))
        x, y, side = self.rect
        inside = math.hypot(pt.x - x - side / 2, pt.y - y - side / 2) <= side * 0.3
        if inside != self.catching:
            self.catching = inside
            style = self.u.GetWindowLongPtrW(self.pane.hwnd, -20)  # GWL_EXSTYLE
            self.u.SetWindowLongPtrW(self.pane.hwnd, -20, style & ~0x20 if inside else style | 0x20)

    def move(self, x, y):
        self.rect = (x, y, self.rect[2])
        self.pane.pos = self.W.POINT(x, y)
        self.pane.push(255)

    def proc(self, hwnd, msg, wp, lp):
        u, W = self.u, self.W
        if msg == 0x21:  # WM_MOUSEACTIVATE: a click never activates it, the app in front keeps the focus
            return 3  # MA_NOACTIVATE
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
                label, checked, _ = item
                u.AppendMenuW(hm, 0x8 if checked and checked() else 0, n, label)  # MF_CHECKED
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
    return f


def _monitor_info(u, W, mon):
    import glow

    mi = glow.MONITORINFO(ctypes.sizeof(glow.MONITORINFO))
    u.GetMonitorInfoW(mon, ctypes.byref(mi))
    return mi
