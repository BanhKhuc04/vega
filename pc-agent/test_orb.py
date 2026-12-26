import itertools
import os
import sys
import tempfile
import threading
import time
import unittest
from types import SimpleNamespace
from unittest import mock

import numpy as np

import orb

YY, XX = np.mgrid[0:160, 0:160]
RR = np.hypot(XX - 79.5, YY - 79.5)


class Grammar(unittest.TestCase):
    """The voice state grammar (UI review, section 5): any two states differ in two of shape, motion, brightness."""

    def test_any_two_states_differ_in_two_of_shape_motion_and_brightness(self):
        for a, b in itertools.combinations(orb.LOOKS, 2):
            A, B = orb.LOOKS[a], orb.LOOKS[b]
            differ = (A["shape"] != B["shape"]) + (A["motion"] != B["motion"]) + (abs(A["light"] - B["light"]) >= 0.1 - 1e-9)
            self.assertGreaterEqual(differ, 2, (a, b))

    def test_the_states_read_without_colour_or_motion(self):
        """Both themes, in greyscale, reduced motion, silence, no caption: any two states differ in clearly many places."""
        for light, ground in ((False, 24), (True, 240)):
            f = orb.Fields(160, light)
            seen = {}
            for s in orb.LOOKS:
                px = orb.picture({s: orb.draw(s, 0.3, 160, light)[None]}, f, s, 0, still=True, left=0.6).astype(float)
                grey = px[..., :3] @ (0.114, 0.587, 0.299) + ground * (1 - px[..., 3] / 255)
                seen[s] = grey.reshape(40, 4, 40, 4).mean((1, 3))
            for a, b in itertools.combinations(seen, 2):
                self.assertGreater(int((np.abs(seen[a] - seen[b]) > 12).sum()), 12, (light, a, b))

    def test_captions_name_the_state_in_vietnamese(self):
        self.assertEqual(orb.label("idle"), "")
        self.assertEqual(orb.label("ready", 6.0), "Sẵn sàng · 0:06")
        self.assertEqual(orb.label("ready", 0.2), "Sẵn sàng · 0:01")
        self.assertEqual(orb.label("listening"), "Đang nghe")
        self.assertIn("chạm để dừng", orb.label("speaking"))
        self.assertIn("mic", orb.label("error", problem=orb.PROBLEM["missing"]))
        for s in orb.LOOKS:
            self.assertNotIn("bạn", orb.label(s, 6.0, orb.PROBLEM["missing"]))  # VEGAS says sếp

    def test_what_is_shown(self):
        def shown(mode, mic, urgent=0.0):
            return orb.FloatingOrb.shown(SimpleNamespace(mode=mode, mic_state=mic, urgent_until=urgent))

        self.assertEqual(shown("idle", None), "off")  # the mic is not open yet
        self.assertEqual(shown("idle", "on"), "idle")
        self.assertEqual(shown("idle", "off"), "muted")
        self.assertEqual(shown("idle", "missing"), "error")
        self.assertEqual(shown("speaking", "off"), "speaking")  # a typed question still gets its answer shown
        self.assertEqual(shown("idle", "off", 9.0), "urgent")  # an urgent alert, but not over a conversation
        self.assertEqual(shown("listening", "on", 9.0), "listening")
        o = SimpleNamespace(mode="idle", since=0, active_at=0, wake=lambda: None)
        orb.FloatingOrb.state(o, "follow")
        self.assertEqual(o.mode, "ready")
        orb.FloatingOrb.state(o, "nonsense")
        self.assertEqual(o.mode, "idle")
        self.assertEqual(set(orb.ACTIVE) | set(orb.PASSIVE) | {"urgent"}, set(orb.LOOKS))

    def test_listening_comes_in_fast(self):
        secs, curve = orb.ease("listening")
        self.assertGreater(curve(0.15 / secs), 0.9)  # the wake word shows within 150 ms


class Draw(unittest.TestCase):
    def test_every_state_has_clear_corners_and_a_readable_word(self):
        for state, light in itertools.product(orb.LOOKS, (False, True)):
            img = orb.draw(state, 0.25, 160, light)
            self.assertEqual(img.shape, (160, 160, 4))
            self.assertEqual(img[0, 0, 3], 0, state)  # clicks and looks pass through the corners
            glass = img[RR < 30]  # where the word is
            self.assertEqual(int(glass[:, 3].min()), 255, state)  # nothing of the app behind shows under the word
            self.assertEqual(int(orb.paint([(state, 1.0, 0.25)], 160, light, orb.DIM)[RR < 30][:, 3].min()), 255, state)  # nor when it has dimmed
            word = img[74:86, 54:106, :3].max(-1).astype(int)
            contrast = 255 - word.min() if light else word.max()  # VEGΛS: dark on white glass, light on dark glass
            self.assertGreater(contrast, 90, (state, light))
            self.assertTrue((img[..., :3] <= img[..., 3:4]).all(), (state, light))  # premultiplied, as the window takes it

    def test_each_state_has_its_own_colour(self):
        b, g, r = range(3)
        for light in (False, True):
            hue = {}
            for state in ("idle", "listening", "speaking", "muted", "error"):
                px = orb.draw(state, 0.25, 160, light).astype(int)
                hue[state] = (px[..., :3] - (px[..., 3:] if light else 0))[(RR > 36) & (RR < 64)].sum(0)
                if state in ("muted", "error"):  # their red mark
                    self.assertTrue((px[..., r] - px[..., g] > 100).any(), state)
            self.assertGreater(hue["idle"][b], hue["idle"][g])  # blue
            self.assertGreater(hue["listening"][g], hue["listening"][r])  # teal
            self.assertGreater(hue["speaking"][r], hue["speaking"][g])  # violet

    def test_clear_waves_in_every_state(self):
        a = np.linspace(-np.pi, np.pi, 720, endpoint=False, dtype=np.float32)

        def edge(state):
            w = orb.LOOKS[state]["wave"]
            return w["swing"] * orb.swing(a, 0.3, w["flow"], orb.LOOPS[state][0])[0].mean(0)

        for state in orb.LOOPS:
            e = edge(state)
            self.assertGreater(np.ptp(e), 0.08, state)  # visibly not a circle, listening too
            self.assertLessEqual(int(((e > np.roll(e, 1)) & (e >= np.roll(e, -1))).sum()), 9, state)  # round waves, not a jagged edge

    def test_the_loops_close(self):
        for state in orb.LOOPS:
            first, last = (orb.draw(state, p, 64).astype(int) for p in (0.0, 1.0))
            self.assertLess(np.abs(first - last).max(), 3, state)  # phase 1 is phase 0: no jump when the loop restarts

    def test_the_movement_is_smooth(self):
        for state, (secs, fps) in orb.LOOPS.items():
            n = secs * fps
            for i in (0, n // 3):  # the waves' edge moves less than a pixel a frame at 240 px
                w = orb.LOOKS[state]["wave"]
                a = np.linspace(-np.pi, np.pi, 720, dtype=np.float32)
                one, two = (orb.swing(a, 2 * np.pi * k / n, w["flow"], secs)[0] * w["swing"] * 240 * 0.26 for k in (i, i + 1))
                self.assertLess(np.abs(one - two).max(), 1, state)

    def test_at_rest_it_comes_to_a_stop(self):
        self.assertEqual(orb.pace("idle", 0), 1)
        self.assertTrue(0 < orb.pace("idle", orb.BREATHE - 1) < 1)  # slows down, no sudden stop
        self.assertEqual(orb.pace("idle", orb.BREATHE), 0)  # nothing moves: serve() draws nothing
        self.assertEqual(orb.pace("thinking", 60), 1)


class Live(unittest.TestCase):
    """The parts drawn each frame over the kept loops."""

    @classmethod
    def setUpClass(cls):
        cls.f = orb.Fields(160)
        cls.loops = {s: orb.draw(s, 0.0, 160)[None] for s in ("ready", "listening", "speaking")}

    def test_ripples_follow_the_real_level(self):
        def lit(state, level):
            out = orb.picture(self.loops, self.f, state, 0.7, now=0.7, level_at=lambda ts: np.full(np.shape(ts), level))
            return int(out[RR > 160 * 0.26 * 1.12][:, 3].astype(int).sum())  # out from the waves

        for state in ("listening", "speaking"):
            self.assertGreater(lit(state, 1.0), lit(state, 0.3))
            self.assertGreater(lit(state, 0.3), lit(state, 0.0))

    def test_the_ready_arc_drains(self):
        def lit(left):
            out = orb.picture(self.loops, self.f, "ready", 0, left=left)
            return int(out[..., 3].astype(int).sum())

        self.assertGreater(lit(1.0), lit(0.5))
        self.assertGreater(lit(0.5), lit(0.0))

    def test_reduced_motion_keeps_shape_and_drops_motion(self):
        for state in ("listening", "speaking", "ready"):
            one, two = (orb.picture(self.loops, self.f, state, now, still=True, now=now, left=0.3,
                                    level_at=lambda ts, v=v: np.full(np.shape(ts), v)) for now, v in ((0.7, 1.0), (1.9, 0.2)))
            self.assertTrue((one == two).all(), state)  # neither time nor the voice moves it
            self.assertFalse((one == self.loops[state][0]).all(), state)  # its rings or its arc are still there

    def test_the_caption_sits_under_the_ring(self):
        out = orb.picture(self.loops, self.f, "listening", 0, text="Đang nghe")
        self.assertGreater(int(out[142:156, 60:100, 3].min()), 150)  # its dark pill
        two = orb.picture(self.loops, self.f, "speaking", 0, text=orb.label("speaking"))
        self.assertTrue((two[:, :, 3] <= 255).all())

    def test_frames_are_never_drawn_on(self):
        keep = self.loops["ready"].copy()
        orb.picture(self.loops, self.f, "ready", 0, left=0.5, text="Sẵn sàng · 0:03")
        self.assertTrue((keep == self.loops["ready"]).all())

    def test_one_state_becomes_another_without_a_cut(self):
        """Every change, frame by frame as serve() draws it: colour, shape, ripples, arc and caption; both themes."""
        for light in (False, True):
            f = orb.Fields(160, light)
            loops = {s: np.stack([orb.draw(s, p, 160, light) for p in (0.0, 0.5)]) if s in orb.LOOPS else orb.draw(s, 0, 160, light)[None] for s in orb.LOOKS}
            loud = lambda ts: np.full(np.shape(ts), 0.8)  # noqa: E731
            for a, b in itertools.permutations(orb.LOOKS, 2):
                def at(w):
                    was = [(a, 1 - w, orb.label(a, 0.5))] if w < 1 else []
                    return orb.picture(loops, f, b, 0.0, level_at=loud, now=0.7, left=0.6, text=orb.label(b, 3), was=was).astype(int)

                frames = [at(w) for w in np.linspace(0, 1, 9)]
                whole = np.abs(frames[-1] - frames[0]).mean()
                for one, two in zip(frames, frames[1:]):
                    self.assertLess(np.abs(two - one).mean(), max(1.0, whole * 0.45), (light, a, b))
                self.assertEqual(min(int(x[RR < 30][:, 3].min()) for x in frames), 255, (light, a, b))  # nor does the ground let the app through

    def test_gathering_and_swelling_never_jump_and_come_to_rest(self):
        x, v, sizes = 1.0, 0.0, []
        for ms in range(0, 1500, 16):
            goal = orb.GATHERED if ms < 120 else 1.0
            v += orb.THROW if 112 < ms <= 128 else orb.SWELL if 592 < ms <= 608 else 0
            x, v = orb.spring(x, v, goal, 0.016)
            sizes.append(x)
        self.assertLess(np.abs(np.diff(sizes)).max(), 0.05)
        self.assertLess(min(sizes[:9]), 0.92)
        self.assertGreater(max(sizes[8:30]), 1.02)
        self.assertGreater(max(sizes[36:]), 1.05)
        self.assertLess(max(sizes), 1.12)  # it stays inside its window
        self.assertAlmostEqual(sizes[-1], 1, delta=0.003)
        img = orb.draw("idle", 0.2, 160)
        big, small = (orb.sized(img, k) for k in (1.1, 0.9))
        self.assertGreater(big[..., 3].astype(int).sum(), img[..., 3].astype(int).sum())
        self.assertGreater(img[..., 3].astype(int).sum(), small[..., 3].astype(int).sum())
        self.assertTrue((big[..., :3] <= big[..., 3:]).all())

    def test_the_voice_timeline(self):
        rate = 24000
        loud = (np.sin(np.arange(rate // 5) * 0.1) * 0.5).astype(np.float32)  # 0.2 s
        self.assertTrue((orb.envelope(loud, rate) > 0.8).all())
        self.assertTrue((orb.envelope(loud * 0.001, rate) == 0).all())
        o = SimpleNamespace(voice=(0.0, np.zeros(0, np.float32)))
        with mock.patch.object(orb.time, "monotonic", return_value=100.0):
            orb.FloatingOrb.out(o, loud, rate, 0.1)
            orb.FloatingOrb.out(o, loud * 0.001, rate, 0.1)  # the next chunk follows on, not 0.1 s from now
        self.assertEqual(o.voice[0], 100.1)
        self.assertEqual(len(o.voice[1]), 20)
        self.assertGreater(orb.at(o.voice, 100.2), 0.8)
        self.assertEqual(orb.at(o.voice, 100.4), 0.0)
        self.assertEqual(orb.at(o.voice, 99.0), 0.0)

    def test_the_mic_loudness(self):
        rng = np.random.default_rng(2)
        self.assertEqual(orb.loudness(np.zeros(1280, np.int16)), 0.0)
        self.assertLess(orb.loudness((rng.standard_normal(1280) * 60).astype(np.int16)), 0.05)  # a quiet room
        self.assertGreater(orb.loudness((rng.standard_normal(1280) * 5000).astype(np.int16)), 0.8)  # a voice up close


class Place(unittest.TestCase):
    def test_kept_on_screen(self):
        work = (0, 0, 1920, 1040)
        self.assertEqual(orb.clamp(1900, -50, 132, work), (1788, 0))
        self.assertEqual(orb.clamp(500, 400, 132, work), (500, 400))

    def test_the_spot_is_remembered(self):
        with tempfile.TemporaryDirectory() as d, mock.patch.object(orb, "POS_FILE", os.path.join(d, "orb.json")), mock.patch.object(orb, "STORE", d):
            self.assertIsNone(orb.load_pos())
            orb.save_pos(1200, 640)
            self.assertEqual(orb.load_pos(), (1200, 640))
            with open(orb.POS_FILE, "w") as f:
                f.write("{broken")
            self.assertIsNone(orb.load_pos())  # a broken file means the default spot, not a crash


class Alive(unittest.TestCase):
    """2026-12-25: an answer that could not be drawn took the whole orb off the screen until the next restart."""

    def test_a_broken_part_is_left_out_and_logged_once(self):
        log = []
        o = SimpleNamespace(broken=set(), log=log.append)
        for _ in range(3):
            self.assertIsNone(orb.FloatingOrb.part(o, "answer", lambda: 1 / 0))
        self.assertEqual(orb.FloatingOrb.part(o, "answer", lambda: 7), 7)
        self.assertEqual(log, ["[agent] orb without its answer: ZeroDivisionError division by zero"])

    @unittest.skipUnless(sys.platform == "win32", "the orb's window")
    def test_the_orb_goes_on_without_its_answer_and_its_caption(self):
        """The real thread and window, off the screen."""
        import ask

        log, seen, done, game = [], [], threading.Event(), threading.Event()
        real = orb.picture

        def picture(*a, **k):
            if done.is_set():
                raise SystemExit  # ends the orb's thread
            f = real(*a, **k)
            seen.append(k["text"])
            return f

        with tempfile.TemporaryDirectory() as d, mock.patch.multiple(orb, STORE=d, picture=picture, caption=mock.Mock(side_effect=OSError("no font"))), \
                mock.patch.multiple(orb.FloatingOrb, start_pos=lambda *a: (-9000, -9000), unseen=lambda *a: game.is_set()), \
                mock.patch.object(ask, "draw_say", side_effect=ValueError("no card")) as card:
            game.set()
            o = orb.FloatingOrb(None, None, log.append)
            o.mic("on")
            end = time.monotonic() + 20
            while time.monotonic() < end and not o.hwnd:
                time.sleep(0.02)
            o.answer("trong ván")
            while time.monotonic() < end and o.box.pending:
                time.sleep(0.02)
            game.clear()
            time.sleep(0.5)
            card.assert_not_called()  # an answer given during a game does not come up after it
            o.answer("Dạ")
            o.state("listening")  # it moves, and has a caption
            end = time.monotonic() + 20
            while time.monotonic() < end and not (len(log) >= 2 and len(seen) > 20):
                time.sleep(0.02)
            frames = len(seen)
            done.set()
            for th in threading.enumerate():
                if th.name == "orb":
                    th.join(5)
        self.assertGreater(frames, 20, log)
        self.assertEqual(sorted(log), ["[agent] orb without its answer: ValueError no card", "[agent] orb without its caption: OSError no font"])


if __name__ == "__main__":
    unittest.main()
