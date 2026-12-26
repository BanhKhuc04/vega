"""Other words in the place of a paragraph, in its own type (brief 0053): which letters the page is set in, how large, on which
lines, in which colours; and the same page's look for the words that take their place. Numpy and Pillow only: tested everywhere.
"""

import unicodedata

import numpy as np

FONTS = "C:/Windows/Fonts/"
# (what the page may be set in, what is written instead: the same, or its nearest kin with Vietnamese letters), regular and bold.
# A web font that is not here is taken for the one it resembles most.
FACES = [
    (("arial.ttf", "arialbd.ttf"),) * 2,
    (("segoeui.ttf", "segoeuib.ttf"),) * 2,
    (("verdana.ttf", "verdanab.ttf"),) * 2,
    (("calibri.ttf", "calibrib.ttf"),) * 2,
    (("times.ttf", "timesbd.ttf"),) * 2,
    (("georgia.ttf", "georgiab.ttf"), ("cambria.ttc", "cambriab.ttf")),
    (("cambria.ttc", "cambriab.ttf"),) * 2,
    (("consola.ttf", "consolab.ttf"),) * 2,
]
PLAIN = ("segoeui.ttf", "segoeuib.ttf")
GROWS = 1.1  # a translation is taken to be this much longer than what it replaces until all of it is there


def face(name, px):
    from PIL import ImageFont

    for path in (name, FONTS + name, "DejaVuSans-Bold.ttf" if name[:-4].endswith("b") or name.endswith("bd.ttf") else "DejaVuSans.ttf"):
        try:
            return ImageFont.truetype(path, px)
        except OSError:
            continue
    return ImageFont.load_default(px)


def ground(part):
    """(the colour behind the words in this part of the window, the words' colour, how much each pixel is ink, 0-1)."""
    part = part.astype(np.int32)
    flat = part.reshape(-1, 3)
    _, at, n = np.unique((flat >> 3) @ (1024, 32, 1), return_inverse=True, return_counts=True)
    back = np.median(flat[at.ravel() == n.argmax()], axis=0)
    far = np.abs(part - back).sum(axis=2)
    top = far.max()
    if top < 120:  # nothing to read there: any ink that shows
        return tuple(int(v) for v in back), (20, 20, 20) if back.sum() > 380 else (240, 240, 240), np.zeros(far.shape)
    ink = part[far > top * 0.6]
    grey = ink.max(axis=1) - ink.min(axis=1) < 60
    if grey.mean() > 0.12:  # the words' own colour, not that of the links among them
        ink = ink[grey]
    much = np.abs(ink - back).sum(axis=1)
    ink = np.median(ink[much >= np.percentile(much, 70)], axis=0)
    return tuple(int(v) for v in back), tuple(int(v) for v in ink), far / top


def tight(ink):
    """The box (x0, y0, x1, y1) of what is ink, or None."""
    on = ink > 0.35
    ys, xs = np.flatnonzero(on.any(axis=1)), np.flatnonzero(on.any(axis=0))
    return (int(xs[0]), int(ys[0]), int(xs[-1]) + 1, int(ys[-1]) + 1) if len(ys) else None


def likeness(ink, text, name, px):
    """How like the ink of a line these letters are, -1 to 1."""
    from PIL import Image, ImageDraw

    f = face(name, px)
    x0, y0, x1, y1 = f.getbbox(text)
    if x1 <= x0 or y1 <= y0:
        return -1.0
    m = Image.new("L", (x1 - x0, y1 - y0))
    ImageDraw.Draw(m).text((-x0, -y0), text, font=f, fill=255)
    h, w = ink.shape
    tall = 1 - min(1.0, abs((y1 - y0) - h) / h)  # the same width, so the height tells the families apart
    a, b = np.asarray(m.resize((w, h)), np.float32) / 255, ink.astype(np.float32)
    a, b = a - a.mean(), b - b.mean()
    return float((a * b).sum() / max(1e-6, (float((a * a).sum()) * float((b * b).sum())) ** 0.5)) * tall


def matched(found):
    """(the page's face, the one to write in, its size) for lines of known words, [(ink, text)]: the OCR may have misread one."""
    best = (-2.0, None)
    for family, instead in FACES:
        for name, use in zip(family, instead):
            sizes = [100 * ink.shape[1] / max(1, face(name, 100).getlength(text)) for ink, text in found]
            if all(6 <= px <= 200 for px in sizes):
                like = sum(likeness(ink, text, name, px) for (ink, text), px in zip(found, sizes)) / len(found)
                best = max(best, (like, (name, use, float(np.median(sizes)))))
    return best[1]


def rows_of(lines, box):
    """The lines read in this box, as rows of (text, box) pieces from the top: a bold word may cut a line in pieces."""
    x0, y0, x1, y1 = box
    rows = []
    for t, b in sorted(lines, key=lambda p: p[1][1]):
        if t.strip() and x0 - 4 <= (b[0] + b[2]) / 2 <= x1 + 4 and y0 - 4 <= (b[1] + b[3]) / 2 <= y1 + 4:
            for row in rows:
                top, low = max(b[1], min(p[1][1] for p in row)), min(b[3], max(p[1][3] for p in row))
                if low - top > 0.5 * min(b[3] - b[1], row[0][1][3] - row[0][1][1]):
                    row.append((t, b))
                    break
            else:
                rows.append([(t, b)])
    return rows


def runs(flags):
    """[(start, end)] of the runs of True."""
    edge = np.flatnonzero(np.diff(np.concatenate([[0], np.asarray(flags, np.int8), [0]])))
    return list(zip(edge[::2].tolist(), edge[1::2].tolist()))


class Paragraph:
    """The place of one paragraph in the window's picture `base` and how it is set. `box`: pixels; `lines`: [(text, box)] as read."""

    def __init__(self, base, box, lines, scale=1.0):
        k = lambda v: max(1, round(v * scale))  # noqa: E731
        H, W = base.shape[:2]
        x0, y0, x1, y1 = (round(v) for v in box)
        x0, y0, x1, y1 = max(0, x0 - k(3)), max(0, y0 - k(3)), min(W, x1 + k(3)), min(H, y1 + k(3))
        part = base[y0:y1, x0:x1]
        self.back, self.ink, ink = ground(part)
        self.name, self.px, self.words = PLAIN[0], 0.0, 0.0
        found = []  # (baseline, how sure) of each row
        rows = rows_of(lines, (x0, y0, x1, y1))
        cut = lambda b: ink[max(0, round(b[1]) - y0 - 2) : round(b[3]) - y0 + 2, max(0, round(b[0]) - x0 - 2) : round(b[2]) - x0 + 2]  # noqa: E731
        pieces = [p for row in rows for p in row]
        long = []
        for text, b in sorted(pieces, key=lambda p: -len(p[0]))[:3]:
            if len(text) > 2 and (c := cut(b)).size and (t := tight(c)):
                long.append((c[t[1] : t[3], t[0] : t[2]], text))
        got = matched(long) if long else None
        if got:
            real, self.name, px = got
            # another family's letters are drawn as tall as the page's: the small ones make the look
            small = lambda name: -face(name, 100).getbbox("x", anchor="ls")[1]  # noqa: E731
            self.px = px * small(real) / small(self.name)
            f = face(real, px)
            for row in rows:
                text, b = max(row, key=lambda p: len(p[0]))
                c = cut(b)
                if c.size and (t := tight(c)):
                    found.append(max(0, round(b[1]) - y0 - 2) + y0 + t[1] - f.getbbox(text, anchor="ls")[1])
            self.words = sum(face(self.name, self.px).getlength(p[0]) for p in pieces)
        else:
            at = [r for r in runs((ink > 0.35).any(axis=1)) if r[1] - r[0] >= k(5)]
            tall = float(np.median([b - a for a, b in at])) if at else (y1 - y0) * 0.8
            strokes = [b - a for line in ink[::3] > 0.35 for a, b in runs(line)]
            self.name = PLAIN[bool(strokes) and float(np.median(strokes)) > tall * 0.165]  # 0.08 to 0.13 in ordinary letters
            self.px = max(k(9), tall * 1.08)
            found = [y0 + b - 0.2 * (b - a) for a, b in at]
            self.words = (x1 - x0) * max(1, len(at))
        self.base = found or [y1 - 0.25 * (y1 - y0)]
        n = len(self.base)
        self.pitch = (self.base[-1] - self.base[0]) / (n - 1) if n > 1 else self.px * 1.3
        self.base = [self.base[0] + i * self.pitch for i in range(n)]
        # room: a longer line may run on into the empty page beside, one more line below
        empty = lambda p: np.abs(p.astype(np.int16) - np.array(self.back)).sum(axis=2) < 40  # noqa: E731
        right = min(W - k(8), x0 + round((x1 - x0) * (2.5 if n <= 1 else 1.03)))
        free = empty(base[y0:y1, x1:right]).all(axis=0)
        self.wide = x1 + (int(len(free) if free.all() else max(0, free.argmin() - k(8))) if len(free) else 0)
        below = empty(base[y1 : y1 + round(self.px * 1.2), x0 : self.wide]).all(axis=1)
        self.low = y1 + max(0, int(len(below) if below.all() else below.argmin()) - k(3))
        self.x0, self.y0, self.x1, self.y1, self.left = x0, y0, x1, y1, x0 + k(3)
        # where the old rows part: the new ground covers whole ones, never half a letter
        mids = [(a + b) / 2 - 0.3 * self.px for a, b in zip(self.base, self.base[1:])]
        self.parts = [y0, *(round(m + 0.0) for m in mids), y1]

    def fit(self, count):
        """(size, line height, lines there is room for) of the largest letters that fit; count(size) -> how many lines they make."""
        n, least = len(self.base), min(self.px, 9.0)
        # a little smaller before the lines come much closer together, much smaller only when nothing else is left
        for tight, floor in ((0.85 * self.pitch, 0.88 * self.px), (0.0, least)):
            px = self.px
            while px >= floor:
                need = count(px)
                if need <= n:
                    return px, self.pitch, n
                pitch = min(self.pitch, (self.low - self.y0) / need)
                if pitch >= max(tight, 1.18 * px) or px <= least:
                    return px, pitch, need
                px -= 0.5 if px - 0.5 >= least or px <= least else px - least
        return least, 1.18 * least, count(least)

    def set(self, text, more=False, was=None):
        """The words set in this place: a Setting. `more`: this is their beginning, `was`: the Setting of a shorter one, kept
        when it still fits, so that no line that stands there moves."""
        words = unicodedata.normalize("NFC", text).split()
        width = self.wide - self.left
        lines_at = lambda px: wrap(words, face(self.name, px), width)  # noqa: E731
        guess = lambda px: max(1, int(np.ceil(self.words * GROWS * (px / self.px) / (0.95 * width))))  # noqa: E731
        if more:
            size = was.size if was else self.fit(lambda px: max(guess(px), len(lines_at(px))))
            if len(lines_at(size[0])) > size[2]:
                size = self.fit(lambda px: len(lines_at(px)) + 1)
        else:
            size = was.size if was and len(lines_at(was.size[0])) <= was.size[2] else self.fit(lambda px: len(lines_at(px)))
        return Setting(self, size, lines_at(size[0]), more)


def wrap(words, f, width):
    lines, line, at, space = [], [], 0.0, f.getlength(" ")
    for word in words:
        n = f.getlength(word)
        if line and at + space + n > width:
            lines.append(" ".join(line))
            line, at = [word], n
        else:
            at += n + (space if line else 0)
            line.append(word)
    return [*lines, " ".join(line)] if line else lines


class Setting:
    """Lines of words in a paragraph's place. `whole`: how many of them are finished; `covers`: down to where the old words
    are hidden once line i stands; `pixels`: the picture of it all, the ground included."""

    def __init__(self, place, size, lines, more):
        self.place, self.size, self.lines = place, size, lines
        px, pitch, _ = size
        first = place.base[0] if pitch == place.pitch else place.y0 + 0.86 * pitch
        self.base = [first + i * pitch for i in range(len(lines))]
        self.whole = max(0, len(lines) - 1) if more else len(lines)
        ends = [b + 0.3 * px for b in self.base]
        self.covers = [max(next((p for p in place.parts[1:] if p >= e - 2), 0), round(e)) for e in ends]
        if lines and not more:
            self.covers[-1] = max(place.y1, self.covers[-1])
        f = face(place.name, px)
        self.x1 = max(place.x1, min(place.wide, round(place.left + max((f.getlength(t) for t in lines), default=0)) + 3))
        self.pixels = self.draw(f)

    def draw(self, f):
        from PIL import Image, ImageDraw

        p = self.place
        m = Image.new("L", (self.x1 - p.x0, max([p.y1, *self.covers]) - p.y0))
        d = ImageDraw.Draw(m)
        for y, line in zip(self.base, self.lines):
            d.text((p.left - p.x0, y - p.y0), line, font=f, fill=255, anchor="ls")
        a = np.asarray(m, np.float32)[..., None] / 255
        rgb = (np.array(p.back) * (1 - a) + np.array(p.ink) * a + 0.5).astype(np.uint32)
        return 0xFF000000 | rgb[..., 0] << 16 | rgb[..., 1] << 8 | rgb[..., 2]
