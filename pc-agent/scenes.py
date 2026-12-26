"""What moves over the program in front (brief 0053): the line of light that reads the page, the words that change under it, and
the light on one place. Each scene paints into `px`, the overlay window's own pixels (uint32, premultiplied BGRA), and says
which parts it touched. Only numpy, no window: overlay.py shows it, the tests and the films run it with a clock of their own.

frame(t, px) -> (parts touched [(x0, y0, x1, y1)], alpha 0-1 of the whole, seconds until the next frame is worth it; 0: at once).
"""

import math
import threading

import numpy as np

CYAN = (40, 200, 255)  # the orb's light
SCAN_S, MARK_S, SWEEP_S = 1.1, 0.22, 1.5  # the line's way down, a mark growing, the shimmer once across
COVER_S, WRITE_S, LATE_S = 0.12, 0.17, 0.07  # the ground covers the old words, then the new ones are written, that much later
OPEN_S, DARK_S, CLOSE_S, GONE_S = 0.42, 0.26, 0.15, 0.15  # the light opens; the dark falls; the light closes; the words go
LOST_S = 45.0  # a paragraph promised and never sent


def rise(t):
    return 1 - (1 - min(1.0, max(0.0, t))) ** 3


def fall(t):
    return min(1.0, max(0.0, t)) ** 2


def lit(alpha, rgb=CYAN):
    """Light of this strength (0-255, an array) as premultiplied pixels."""
    a = np.asarray(alpha, np.uint32)
    r, g, b = (a * c // 255 for c in rgb)
    return a << 24 | r << 16 | g << 8 | b


def cut(r, clip):
    """The part of rectangle r inside clip, or None."""
    x0, y0, x1, y1 = max(r[0], clip[0]), max(r[1], clip[1]), min(r[2], clip[2]), min(r[3], clip[3])
    return (x0, y0, x1, y1) if x1 > x0 and y1 > y0 else None


def mixed(a, b, w):
    """Pixels a to b by w (0-1, broadcast)."""
    shape = np.broadcast_shapes(np.shape(a), np.shape(b), np.shape(w))
    a, b = (np.ascontiguousarray(np.broadcast_to(p, shape)).view(np.uint8).reshape(*shape, 4).astype(np.float32) for p in (a, b))
    w = np.broadcast_to(np.asarray(w, np.float32), shape)[..., None]
    return np.ascontiguousarray((a + (b - a) * w + 0.5).astype(np.uint8)).view(np.uint32).reshape(shape)


class Item:
    """One paragraph: found, being translated, or written over."""

    def __init__(self, box, born):
        self.box, self.born, self.now = box, born, born  # when it was found, and when anything was last heard of it
        self.set = None  # typeset.Setting
        self.ground, self.text, self.under = [], [], None  # when each line's ground and words come, and over which pixels
        self.low = 0  # hidden already down to here, whatever its lines
        self.done = False

    def rect(self, k):
        x0, y0, x1, y1 = self.box
        if self.set:
            h, w = self.set.pixels.shape
            x1, y1 = max(x1, self.set.place.x0 + w), max(y1, self.set.place.y0 + h)
        return x0 - 5 * k, y0, x1, y1


class Words:
    """A page translated in place."""

    kind = "text"

    def __init__(self, size, scale=1.0, calm=False):
        self.w, self.h = size
        self.k, self.calm = max(1, round(scale)), calm
        self.scale = scale
        self.items = {}  # box in 0-1000 -> Item, in reading order
        self.had = self.quiet = False  # any item yet; nothing is on its way
        self.lock = threading.RLock()  # the words are set in one thread and painted in another
        self.scan = self.left = None  # (start, top, bottom) of the line of light; when the words started to go
        self.hidden, self.fresh = False, []  # while the owner scrolls; parts to paint again whatever moves
        self.was = self.light = None  # where the line of light was, and how it looks

    # --- what happens to it
    def read(self, t, top, bottom):
        """The page is being read: a line of light runs down it once."""
        self.scan = (t, max(0, top), min(self.h, bottom))

    def expect(self, t, key, box, late=0.0):
        """A paragraph that will be translated."""
        with self.lock:
            self.had = True
            if key not in self.items:
                self.items[key] = Item(tuple(round(v) for v in box), t + late)

    def write(self, t, key, setting, done):
        """Its words, or the first lines of them, typeset."""
        with self.lock:
            self.place(t, self.items[key], setting, done)

    def place(self, t, i, setting, done):
        i.now, i.done = t, done
        old, i.set = i.set, setting
        i.box = (setting.place.x0, setting.place.y0, setting.place.x1, setting.place.y1)
        n, have = setting.whole, len(i.text)
        if old and old.size != setting.size and have:  # set anew: what stands there is written over, never seen through
            under = np.full(setting.pixels.shape, setting.pixels[0, 0], np.uint32)
            h, w = (min(a, b) for a, b in zip(under.shape, old.pixels.shape))
            h = min(h, old.covers[have - 1] - old.place.y0)
            under[:h, :w] = old.pixels[:h, :w]
            i.low = max(i.low, old.covers[len(i.ground) - 1])
            i.under, i.ground, i.text, have = under, [], [], 0
        step = 0.06 / max(1, n - have - 1)
        i.ground += [t + j * step for j in range(n - len(i.ground))]
        i.text += [t + LATE_S + j * step for j in range(n - have)]

    def drop(self, key):
        """Nothing to change there after all."""
        with self.lock:
            i = self.items.pop(key, None)
            if i:
                self.fresh.append(i.rect(self.k))

    def hide(self, on):
        """At once while the page moves under it: old words are never dragged along."""
        self.hidden = on

    def leave(self, t):
        if self.left is None:
            self.left = t

    def over(self, t):
        return self.left is not None and t - self.left >= GONE_S or self.empty(t)

    def empty(self, t):
        return not self.items and (self.scan is None or t - self.scan[0] > SCAN_S)

    # --- how it looks
    def waiting(self):
        """The paragraph being translated: the first that is not finished."""
        return next((i for i in self.items.values() if not i.done), None)

    def frame(self, t, px):
        with self.lock:
            return self.painted(t, px)

    def painted(self, t, px):
        for key in [key for key, i in self.items.items() if not i.done and t - max(i.now, i.born) > LOST_S]:
            self.drop(key)
        parts, rest = self.fresh, 0.1
        self.fresh = []
        band = self.band(t)
        if band or self.was:
            parts += [b for b in (self.was, band) if b]
            rest = 0.0
        self.was = band
        shines = self.waiting()
        for i in self.items.values():
            last = max(i.born + MARK_S, i.text[-1] + WRITE_S if i.text else 0.0, i.now)
            if self.left is not None or i.born <= t < last + 0.1:
                parts.append(i.rect(self.k))
                rest = 0.0
            elif i is shines and t >= i.born:
                parts.append(i.rect(self.k))
                rest = min(rest, 1 / 30)
            elif i.born > t:
                rest = 0.0
        out = 0.0 if self.left is None else fall((t - self.left) / GONE_S)
        parts = [p for p in (cut(p, (0, 0, self.w, self.h)) for p in parts) if p]
        for p in parts:
            px[p[1] : p[3], p[0] : p[2]] = 0
            for i in self.items.values():
                if t >= i.born and (c := cut(p, i.rect(self.k))):
                    self.item(i, t, px, c, i is shines, out)
            if band and out == 0.0 and (c := cut(p, band)):
                self.line(t, px, c, band)
        self.quiet = rest > 0
        return parts, 0.0 if self.hidden else 1.0, rest

    def band(self, t):
        """Where the line of light and its trail are."""
        if self.scan is None or self.calm:
            return None
        start, top, bottom = self.scan
        u = (t - start) / SCAN_S
        if not 0 <= u < 1 or self.left is not None:
            return None
        y = top + (bottom - top + 2 * self.k) * (0.5 - 0.5 * math.cos(math.pi * (0.06 + 0.94 * u)))  # already on its way at first
        return 0, round(y) - 110 * self.k, self.w, round(y) + 7 * self.k

    def line(self, t, px, c, band):
        k = self.k
        if self.light is None:  # drawn once, then only moved
            ys = np.arange(band[3] - band[1], dtype=np.float32) - (band[3] - band[1] - 7 * k)
            xs = np.arange(self.w, dtype=np.float32)
            trail = np.where(ys <= 0, 62 * np.exp(ys / (34 * k)), 62 * np.exp(-ys / (2 * k)))
            self.light = lit(np.maximum(trail, 215 * np.exp(-((ys / (1.1 * k)) ** 2)))[:, None] * np.clip(np.minimum(xs, self.w - xs) / (60 * k), 0.15, 1)[None, :])
        u = (t - self.scan[0]) / SCAN_S
        light = self.light[c[1] - band[1] : c[3] - band[1], c[0] : c[2]]
        if (strong := min(1.0, 0.3 + u * 12, (1 - u) * 8)) < 1:
            light = mixed(np.uint32(0), light, strong)
        there = px[c[1] : c[3], c[0] : c[2]]
        np.maximum(there, light, out=there)  # alpha is the highest byte: the stronger light wins

    def item(self, i, t, px, c, shines, out):
        k = self.k
        x0, y0, x1, y1 = i.rect(k)
        grown = 1.0 if self.calm else rise((t - i.born) / MARK_S)
        if out:
            grown = 1 - out
        bar = cut((x0, y0, x0 + 2 * k, y0 + round((y1 - y0) * grown)), c)
        if bar:
            px[bar[1] : bar[3], bar[0] : bar[2]] = lit(210 if i.done else 150)
        edge = i.box[0] + round((1 - out) * (x1 - i.box[0])) if out else x1
        c = cut(c, (i.box[0], y0, edge, y1))
        if not c:
            return
        low = i.box[1]
        if i.set:
            low = self.written(i, t, px, c)
        if shines and not out and (r := cut((i.box[0], low, i.box[2], i.box[3]), c)):
            wide = i.box[2] - i.box[0]
            xs = np.arange(r[0], r[2], dtype=np.float32) - i.box[0]
            s = min(150 * k, 0.35 * wide)
            at = ((t - i.born) / SWEEP_S % 1.0) * (wide + 4 * s) - 2 * s
            a = 16 + (0 if self.calm else 66) * np.exp(-(((xs - at) / s) ** 2))
            ends = np.clip(np.minimum(xs, wide - xs) / (14 * k), 0, 1)
            px[r[1] : r[3], r[0] : r[2]] = lit(a * ends * min(1.0, (t - i.born) / 0.2))[None, :]

    def written(self, i, t, px, c):
        """The lines that stand there, and those that come; returns down to where the old words are hidden."""
        s, p = i.set, i.set.place
        w = s.pixels.shape[1]
        soft = 26 * self.k
        solid = s.pixels[0, 0]
        low = max(p.y0, i.low)
        if r := cut((p.x0, p.y0, p.x0 + w, low), c):
            px[r[1] : r[3], r[0] : r[2]] = solid
            old = i.under[r[1] - p.y0 : r[3] - p.y0, r[0] - p.x0 : r[2] - p.x0]
            px[r[1] : r[1] + old.shape[0], r[0] : r[0] + old.shape[1]] = old
        for n, born in enumerate(i.ground):
            u = float(t >= born) if self.calm else rise((t - born) / COVER_S)
            if u <= 0:
                break
            top, low = low, max(low, s.covers[n])
            r = cut((p.x0, top, p.x0 + w, low), c)
            if not r:
                continue
            if u >= 1:
                px[r[1] : r[3], r[0] : r[2]] = solid
            else:
                xs = np.arange(r[0], r[2], dtype=np.float32) - p.x0
                ramp = np.clip((u * (w + soft) - xs) / soft, 0, 1)
                px[r[1] : r[3], r[0] : r[2]] = mixed(np.uint32(0), solid, ramp)[None, :]
        for n, born in enumerate(i.text):
            u = (t - born) / WRITE_S if self.calm else rise((t - born) / WRITE_S)
            if u <= 0:
                break
            top = p.y0 if n == 0 else self.between(s, n)
            r = cut((p.x0, top, p.x0 + w, low if n == len(i.text) - 1 else self.between(s, n + 1)), c)
            if not r:
                continue
            new = s.pixels[r[1] - p.y0 : r[3] - p.y0, r[0] - p.x0 : r[2] - p.x0]
            if u < 1:
                xs = np.arange(r[0], r[2], dtype=np.float32) - p.x0
                ramp = np.full(len(xs), max(0.0, u), np.float32) if self.calm else np.clip((u * (w + soft) - xs) / soft, 0, 1)
                new = mixed(px[r[1] : r[3], r[0] : r[2]], new, ramp[None, :])
            px[r[1] : r[3], r[0] : r[2]] = new
        return low

    @staticmethod
    def between(s, n):
        """Where line n's own part of the picture starts: under the tails of the line before."""
        return round(s.base[n] - 0.72 * s.size[1] if s.size[1] < 1.4 * s.size[0] else s.base[n] - 1.05 * s.size[0])


DARK, DEEP = (4, 8, 16), 178


class Light:
    """All dark but one place. It opens from the mouse, breathes while VEGAS speaks, glides to the next place, and closes back
    to the mouse."""

    kind = "spot"

    def __init__(self, size, scale=1.0, calm=False, mouse=None, loud=None):
        self.w, self.h = size
        self.k, self.calm = scale, calm
        self.mouse = mouse or (self.w / 2, self.h / 2)
        self.loud = loud  # () -> VEGAS's voice now, 0-1
        self.depth, self.level = 0.0, 0.0
        self.begun = self.left = None
        self.shape = self.pool()  # (x, y, half width, half height, corner) now
        self.go = None  # (start, seconds, from, to) while it moves
        self.found = self.hidden = False
        self.painted = self.at = self.index = None
        k = self.k
        self.soft = 64 * k  # the penumbra
        self.off, self.step = 10 * k, 250 / (74 * k)

    def pool(self, size=1.0):
        r = 62 * self.k * size
        return (*self.mouse, r, r, r)

    def point(self, x, y):
        """The mouse moved; the pool follows it until the place is known."""
        self.mouse = (x, y)

    def show(self, t, box):
        x0, y0, x1, y1 = box
        k = self.k
        to = ((x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) / 2 + 12 * k, (y1 - y0) / 2 + 9 * k, 13 * k)
        self.found = True
        if self.calm:
            self.shape, self.at = to, None
        else:
            self.go = (t, OPEN_S, self.shape, to)

    def hide(self, on):
        self.hidden = on

    def leave(self, t):
        if self.left is None:
            self.left = t
            if not self.calm:
                self.go = (t, CLOSE_S, self.shape, self.pool(0.12))

    def over(self, t):
        return self.left is not None and t - self.left >= CLOSE_S

    def frame(self, t, px):
        if self.begun is None:
            self.begun = self.seen = t
        dt, self.seen = min(0.1, t - self.seen), t
        # how dark: half while it looks for the place, all once it stands there
        aim = 1.0 if self.found else 0.55
        self.depth += max(-1.0, min(1.0, (aim - self.depth) / max(1e-6, dt / DARK_S))) * dt / DARK_S if dt else 0.0
        moves = self.go is not None
        if self.go:
            start, long, a, b = self.go
            u = (t - start) / long
            e = fall(u) if self.left is not None else rise(u)
            self.shape = tuple(p + (q - p) * e for p, q in zip(a, b))
            if u >= 1:
                self.go = None
        elif not self.found and self.left is None and not self.calm:
            now = self.pool()
            pull = 1 - math.exp(-dt / 0.06)
            self.shape = tuple(p + (q - p) * pull for p, q in zip(self.shape, now))
            moves = abs(self.shape[0] - now[0]) + abs(self.shape[1] - now[1]) > 0.5
        voice = self.loud() if self.loud and not self.calm else 0.0
        self.level += (max(0.0, min(1.0, voice)) - self.level) * (1 - math.exp(-dt / 0.09)) if dt else 0.0
        parts = self.paint(t, px)
        alpha = self.depth * (1 - fall((t - self.left) / CLOSE_S) if self.left is not None else 1.0)
        rest = 0.0 if moves or self.left is not None or abs(aim - self.depth) > 0.01 else 0.5 if self.calm else 1 / 30 if not self.found or self.level > 0.02 else 0.05
        return parts, 0.0 if self.hidden else alpha, rest

    def paint(self, t, px):
        x, y, hw, hh, r = self.shape
        reach = self.soft + 2
        here = cut((int(x - hw - reach), int(y - hh - reach), int(x + hw + reach) + 1, int(y + hh + reach) + 1), (0, 0, self.w, self.h))
        light = self.lookup(t)
        parts = []
        if self.painted is None:
            px[:] = light[255]
            parts.append((0, 0, self.w, self.h))
        elif self.painted != here:
            a = self.painted
            px[a[1] : a[3], a[0] : a[2]] = light[255]
            parts.append(a)
        if here is None:
            self.painted = (0, 0, 0, 0)
            return parts
        self.still = self.at == (self.shape, here)
        if not self.still:
            self.at = (self.shape, here)
            dx = np.abs(np.arange(here[0], here[2], dtype=np.float32) - x) - hw + r
            dy = np.abs(np.arange(here[1], here[3], dtype=np.float32) - y) - hh + r
            sx, sy = np.maximum(dx, 0) ** 2, np.maximum(dy, 0) ** 2
            far = np.sqrt(sy[:, None] + sx[None, :])
            far += np.minimum(np.maximum(dy[:, None], dx[None, :]), 0)
            far += self.off - r
            far *= self.step
            self.index = np.clip(far, 0, 255, out=far).astype(np.uint8)
        for rows, cols in self.ring(here):
            px[here[1] : here[3], here[0] : here[2]][rows, cols] = light.take(self.index[rows, cols])
        self.painted = here
        parts.append(here)
        return parts

    def ring(self, here):
        """What to colour again: all of it, or only round the lit place when nothing but the light changed."""
        x, y, hw, hh, r = self.shape
        x0, x1, y0, y1 = int(x - hw + self.off) + 2 - here[0], int(x + hw - self.off) - 2 - here[0], int(y - hh + self.off) + 2 - here[1], int(y + hh - self.off) - 2 - here[1]
        if not self.still or min(x0, y0) < 0 or x1 <= x0 or y1 <= y0:
            return [(slice(None), slice(None))]
        return [(slice(0, y0), slice(None)), (slice(y1, None), slice(None)), (slice(y0, y1), slice(0, x0)), (slice(y0, y1), slice(x1, None))]

    def lookup(self, t):
        """The colour at each distance from the lit place: clear, its bright edge, the penumbra, the dark."""
        k = self.k
        d = np.arange(256, dtype=np.float32) / self.step - self.off
        s = np.clip(d / self.soft, 0, 1)
        dark = DEEP * s * (2 - s)  # steep at the edge, long and soft at the far end
        breath = 0.0 if self.calm else 0.5 - 0.5 * math.cos(2 * math.pi * (t - self.begun) / 5.0)
        strong = 0.42 + 0.16 * breath + 0.42 * self.level
        wide = (13 + 5 * breath + 15 * self.level) * k
        glow = 255 * strong * np.where(d >= 0, 0.42 * np.exp(-d / wide) + 0.5 * np.exp(-((d / (1.6 * k)) ** 2)), 0.92 * np.exp(-((d / (1.3 * k)) ** 2)))
        a = glow + dark * (1 - glow / 255)
        out = np.minimum(a, 255).astype(np.uint32) << 24
        for shift, c, n in zip((16, 8, 0), CYAN, DARK):
            out |= np.minimum(c * glow / 255 + n * dark * (1 - glow / 255) / 255, 255).astype(np.uint32) << shift
        return out
