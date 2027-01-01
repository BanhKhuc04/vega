"""The words beside the orb while VEGAS speaks: a few at a time, each one popping up as it is said, without a box. The line
before stays above, faint. Nothing to click: the window never takes the mouse or the focus.

`Words.follow(text)` splits an answer into its sentences; the voice reads them one by one and calls `at(i)` as each is heard.
Between two calls a word comes when it is due, at the pace the last sentence was spoken.
"""

import re
import threading
import time

import numpy as np

from spoken import spoken
from tokens import DARK, LIGHT

ROW, TEXT = 31, 20  # a line's height and its letters, logical px
WIDE = 440  # the longest line, logical px
POP, STAY, OUT = 0.22, 1.2, 0.5  # s: a word comes up; the last line stays once all is said; it fades
FPS = 30


def sentences(text):
    """An answer in pieces to say one by one. A very short one ("Dạ.") goes with the next: alone it sounds cut off."""
    out = []
    for s in re.split(r"(?<=\w[\w)”\"%°][.!?…])\s+(?=[^\W\d_]|\d|[“\"(])|\s*\n+\s*", text.strip()):
        if s and out and len(out[-1]) < 14:
            out[-1] += " " + s
        elif s:
            out.append(s)
    return out


def beats(word):
    """How many syllables a written word is when said: two in "10:00", five in "DB-512"."""
    digits = [sum(c.isdigit() for c in w) for w in spoken(word, "vi").split()]
    return sum((1.0, 1.0, 2.3, 4.0, 6.0)[min(n, 4)] for n in digits) or 1.0


def lines(words, width, measure):
    """[(first, end)] of the words of each line: as many as fit, and a new one after a comma once it is half full."""
    whole = measure(" ".join(words))
    width = min(width, whole / max(1, np.ceil(whole / width)) * 1.15)  # lines of about one length: no word left alone
    out, first = [], 0
    for i in range(len(words)):
        if i > first and measure(" ".join(words[first : i + 1])) > width:
            out.append((first, i))
            first = i
        if words[i][-1] in ",;:" and i + 2 < len(words) and measure(" ".join(words[first : i + 1])) > width * 0.6:
            out.append((first, i + 1))
            first = i + 1
    return out + [(first, len(words))] if words else []


class Words:
    def __init__(self, log, orb):
        """`orb`: the floating orb (its place, the free part of the screen, its theme)."""
        self.log, self.orb, self.pace = log, orb, 5.0  # syllables a second, learnt from each sentence
        self.said, self.now, self.ended = [], (-1, 0.0), None  # [(words, when each is due)], (sentence, when it began)
        self.go = threading.Event()
        threading.Thread(target=self.run, daemon=True, name="words").start()

    # --- any thread --------------------------------------------------------------------------------------------------
    def follow(self, text):
        """(its sentences, at(i)) for the voice. Call `end()` when it is over or cut."""
        parts = sentences(text)
        said = []
        for p in parts:
            words = p.split()
            w = np.array([beats(x) + 0.9 * (x[-1] in ",;:.") for x in words])
            w[-1] += 1.6  # the rest main.py puts after a sentence, or the pace learnt would be too slow
            said.append((words, np.concatenate([[0.0], np.cumsum(w)])))
        self.said, self.now, self.ended = said, (-1, 0.0), None
        return parts, self.at

    def free(self):
        """Not when the answer to a typed question stands there, and not over a game."""
        return not (self.orb.box.say or self.orb.box.pending or self.orb.unseen("speaking"))

    def at(self, i):
        was, since = self.now
        now = time.monotonic()
        if 0 <= was < i and self.said[was][1][-1] >= 6:
            self.pace += (min(8.0, max(3.0, self.said[was][1][-1] / max(0.3, now - since))) - self.pace) * 0.5
        self.now = (i, now)
        self.go.set()

    def end(self):
        self.ended = time.monotonic()

    # --- its own thread ----------------------------------------------------------------------------------------------
    def run(self):
        while True:
            self.go.wait()
            self.go.clear()
            try:
                if not self.ended:
                    self.show()
            except Exception as e:  # noqa: BLE001 - the words must never stop the voice
                self.log(f"[agent] the words beside the orb failed: {e}")
                time.sleep(5)

    def show(self):
        import ctypes

        import glow
        from ask import beside

        u, W = glow.user32, glow.W
        glow.register("vega-words")
        scale = self.orb.rect[2] / 240
        page = Page(scale, self.orb.light)
        w, h = page.w, page.h
        x, y = beside(self.orb.rect, w, h, self.orb.work(), round(6 * scale))
        page.right = x < self.orb.rect[0] + self.orb.rect[2] / 2
        pane, msg = glow.Pane(x, y, w, h, "vega-words", glow.EX_STYLE, "VEGAS · Lời đang nói"), W.MSG()
        try:
            while True:
                now = time.monotonic()
                i, since = self.now
                if self.ended and now > self.ended + STAY + OUT or self.orb.unseen("speaking"):
                    return
                fade = 1.0 if not self.ended else min(1.0, 1 - (now - self.ended - STAY) / OUT)
                if 0 <= i < len(self.said):
                    words, due = self.said[i]
                    pane.px[:] = page.draw(i, words, due, (now - since) * self.pace if not self.ended else 1e9, self.pace, self.orb.still)
                    pane.push(255 * fade)
                while u.PeekMessageW(ctypes.byref(msg), None, 0, 0, 1):
                    u.DispatchMessageW(ctypes.byref(msg))
                time.sleep(max(0.0, 1 / FPS - (time.monotonic() - now)))
        finally:
            pane.close()


class Page:
    """Two lines of words drawn on nothing: letters with a soft shade behind them, to be read over any program."""

    def __init__(self, scale, light):
        from PIL import ImageFont

        self.w, self.h, self.pad, self.row = round((WIDE + 40) * scale), round(3.2 * ROW * scale), round(18 * scale), round(ROW * scale)
        try:
            self.font = ImageFont.truetype("seguisb.ttf", round(TEXT * scale))  # Segoe UI Semibold
        except OSError:
            self.font = ImageFont.load_default(round(TEXT * scale))
        theme = LIGHT if light else DARK
        self.ink, self.new = (np.array(theme[k][::-1], np.float32) for k in ("ink", "accent"))
        self.shade = np.array((255, 255, 255) if light else (20, 9, 4), np.float32)
        self.scale, self.right, self.cut, self.kept = scale, True, None, {}

    def sprite(self, word):
        """(letters, shade) of a word, both 0..1, with `pad` px round it."""
        if word not in self.kept:
            from PIL import Image, ImageDraw, ImageFilter

            p = self.pad
            im = Image.new("L", (round(self.font.getlength(word)) + 2 * p, self.row + 2 * p))
            ImageDraw.Draw(im).text((p, p + self.row // 2), word, font=self.font, fill=255, anchor="lm")
            soft = np.asarray(im.filter(ImageFilter.GaussianBlur(5 * self.scale)), np.float32) / 255
            near = np.asarray(im.filter(ImageFilter.GaussianBlur(1.6 * self.scale)), np.float32) / 255
            self.kept[word] = np.asarray(im, np.float32) / 255, np.clip(2.6 * soft + 1.2 * near, 0, 1)
        return self.kept[word]

    def draw(self, sentence, words, due, said, pace=5.0, still=False):
        """BGRA (premultiplied) of `words` with `said` syllables of them spoken."""
        if self.cut is None or self.cut[0] != sentence:
            self.kept = {k: v for k, v in self.kept.items() if k in words}
            self.cut = sentence, lines(words, WIDE * self.scale, self.font.getlength)
        rows = self.cut[1]
        n = max(k for k, (a, _) in enumerate(rows) if k == 0 or due[a] <= said)
        ink, shade, fresh = (np.zeros((self.h, self.w), np.float32) for _ in range(3))
        since = (said - due[rows[n][0]]) / pace
        up = 1.0 if still or n == 0 else ease(since / 0.35)  # the lines move up by one
        gap = self.font.getlength(" ")
        for k in (n - 1, n):
            if k < 0:
                continue
            a, b = rows[k]
            x = self.w - 2 * self.pad - self.font.getlength(" ".join(words[a:b])) if self.right else 0
            y0 = self.h - 2 * self.pad - self.row - (self.row * (up if k < n else up - 1))
            strong = 1 - 0.62 * up if k < n else 1.0
            for j in range(a, b):
                age = (said - due[j]) / pace
                if age < 0:
                    break
                come = 1.0 if still else min(1.0, age / POP)
                m, s = self.sprite(words[j])
                y = round(y0 + (1 - back(come)) * 12 * self.scale)
                self.put(ink, m * (come * strong), round(x), y)
                self.put(shade, s * (come * strong), round(x), y)
                self.put(fresh, (m > 0) * max(0.0, 1 - age / 0.6), round(x), y)
                x += self.font.getlength(words[j]) + gap
        a = ink + 0.72 * shade * (1 - ink)
        rgb = (self.ink + (self.new - self.ink) * fresh[..., None]) * ink[..., None] + self.shade * (0.72 * shade * (1 - ink))[..., None]
        return np.dstack([rgb, a * 255]).round().astype(np.uint8)

    def put(self, on, what, x, y):
        h, w = what.shape
        x0, y0 = max(0, x), max(0, y)
        x1, y1 = min(on.shape[1], x + w), min(on.shape[0], y + h)
        if x1 > x0 and y1 > y0:
            part = on[y0:y1, x0:x1]
            np.maximum(part, what[y0 - y : y1 - y, x0 - x : x1 - x], out=part)


def ease(t):
    t = min(max(t, 0.0), 1.0)
    return 1 - (1 - t) ** 3


def back(t):
    """0..1 that goes a little past its end and comes back: the hop of a word."""
    t -= 1
    return 1 + 2.7 * t ** 3 + 1.7 * t ** 2
