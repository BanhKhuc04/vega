import itertools
import os
import tempfile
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

    def test_the_drawn_brightness_follows_the_grammar(self):
        def light(state):
            px = orb.premultiplied(orb.draw(state, 0.25, 160)).astype(float)
            ring = px[(RR > 36) & (RR < 64)][:, :3].max(-1)
            return np.sort(ring)[-len(ring) // 10:].mean()  # its brightest tenth

        seen = {s: light(s) for s in orb.LOOKS}
        for a, b in itertools.permutations(orb.LOOKS, 2):
            if orb.LOOKS[a]["light"] >= orb.LOOKS[b]["light"] + 0.2:
                self.assertGreater(seen[a], seen[b], (a, b, seen))

    def test_captions_name_the_state_in_vietnamese(self):
        self.assertEqual(orb.label("idle"), "")
        self.assertEqual(orb.label("ready", 6.0), "Sẵn sàng · 0:06")
        self.assertEqual(orb.label("ready", 0.2), "Sẵn sàng · 0:01")
        self.assertEqual(orb.label("listening"), "Đang nghe")
        self.assertIn("chạm để dừng", orb.label("speaking"))
        self.assertIn("micro", orb.label("error", problem=orb.PROBLEM["missing"]))
        for s in orb.LOOKS:
            self.assertNotIn("bạn", orb.label(s, 6.0, orb.PROBLEM["missing"]))  # VEGAS says sếp

    def test_what_is_shown(self):
        def shown(mode, mic):
            return orb.FloatingOrb.shown(SimpleNamespace(mode=mode, mic_state=mic))

        self.assertEqual(shown("idle", None), "off")  # the mic is not open yet
        self.assertEqual(shown("idle", "on"), "idle")
        self.assertEqual(shown("idle", "off"), "muted")
        self.assertEqual(shown("idle", "missing"), "error")
        self.assertEqual(shown("speaking", "off"), "speaking")  # a typed question still gets its answer shown
        o = SimpleNamespace(mode="idle", since=0, active_at=0, wake=lambda: None)
        orb.FloatingOrb.state(o, "follow")
        self.assertEqual(o.mode, "ready")
        orb.FloatingOrb.state(o, "nonsense")
        self.assertEqual(o.mode, "idle")
        self.assertEqual(set(orb.ACTIVE) | set(orb.PASSIVE), set(orb.LOOKS))

    def test_listening_comes_in_fast(self):
        self.assertLessEqual(orb.ease("listening")[0], 0.15)


class Draw(unittest.TestCase):
    def test_every_state_has_clear_corners_and_dark_glass(self):
        for state in orb.LOOKS:
            img = np.asarray(orb.draw(state, 0.25, 160))
            self.assertEqual(img.shape, (160, 160, 4))
            self.assertEqual(img[0, 0, 3], 0, state)  # clicks and looks pass through the corners
            self.assertGreater(int(img[RR < 18][..., 3].min()), 190, state)  # dark glass inside: the word reads on light apps
            self.assertGreater(int(img[74:86, 54:106, :3].min(-1).max()), 90, state)  # VEGΛS, light on the glass

    def test_each_state_has_its_own_colour(self):
        hue = {}
        for state in ("idle", "listening", "speaking"):
            px = orb.premultiplied(orb.draw(state, 0.25, 160)).astype(float)
            hue[state] = px[(RR > 30) & (RR < 64)][:, 2::-1].sum(0)  # r, g, b
        r, g, b = range(3)
        self.assertGreater(hue["idle"][b], hue["idle"][g])  # blue
        self.assertGreater(hue["listening"][g], hue["listening"][r])  # teal
        self.assertGreater(hue["speaking"][r], hue["speaking"][g])  # violet
        for s in ("muted", "error"):  # their red mark
            px = np.asarray(orb.draw(s, 0, 160)).astype(int)
            self.assertTrue(((px[..., 0] > 180) & (px[..., 2] < 140)).any(), s)

    def test_the_ring_wobbles_listening_is_rounder(self):
        def spread(state):
            edge = orb.surface(state, 0.3)[0].max(1)  # how far out the sphere reaches, round the ring
            return float(edge.max() - edge.min())

        self.assertGreater(spread("idle"), 0.12)  # visibly not a circle, even at rest
        self.assertLess(spread("listening"), spread("idle"))  # its smooth rim: the ripples carry the voice

    def test_a_few_large_lobes_not_many_small_ones(self):
        edge = orb.surface("idle", 0.3)[0].max(1)
        win = np.stack([np.roll(edge, k) for k in range(-16, 17)])  # some 11 degrees each side
        self.assertLessEqual(int((edge >= win.max(0)).sum()), 10)

    def test_the_loops_close(self):
        for state in ("thinking", "idle"):
            first, last = (np.asarray(orb.draw(state, p, 64), dtype=int) for p in (0.0, 1.0))
            self.assertLess(np.abs(first - last).max(), 3, state)  # phase 1 is phase 0: no jump when the loop restarts

    def test_the_drawn_loops_are_kept_on_disk(self):
        with tempfile.TemporaryDirectory() as d, mock.patch.object(orb, "STORE", d):
            open(os.path.join(d, "orb-follow-48-0123456789.npy"), "wb").close()  # an older drawing
            first = orb.loop("idle", 48, 2)
            self.assertEqual(first.shape, (2, 48, 48, 4))
            self.assertFalse(os.path.exists(os.path.join(d, "orb-follow-48-0123456789.npy")))
            with mock.patch.object(orb, "draw", side_effect=AssertionError("drawn again")):
                self.assertTrue((orb.loop("idle", 48, 2) == first).all())

    def test_simplex_noise_is_smooth_and_within_one(self):
        v = np.random.default_rng(1).uniform(-3, 3, (5000, 3))
        n = orb.snoise(v)
        self.assertLess(np.abs(n).max(), 1.0)
        self.assertGreater(n.std(), 0.2)
        self.assertLess(np.abs(orb.snoise(v + 1e-3) - n).max(), 0.02)  # a small move, a small change: no seams

    def test_premultiplied_bgra(self):
        px = orb.premultiplied(orb.draw("idle", 0, 64))
        self.assertTrue((px[..., :3] <= px[..., 3:4]).all())
        self.assertGreater(int(px[32, 14, 0]), int(px[32, 14, 2]))  # blue first: BGRA


class Live(unittest.TestCase):
    """The parts drawn each frame over the kept loops."""

    @classmethod
    def setUpClass(cls):
        cls.f = orb.Fields(160)
        cls.loops = {s: orb.premultiplied(orb.draw(s, 0.0, 160))[None] for s in ("ready", "listening", "speaking")}

    def test_ripples_follow_the_real_level(self):
        def added(state, level):
            out = orb.picture(self.loops, self.f, state, 0.7, now=0.7, level_at=lambda ts: np.full(np.shape(ts), level))
            return int(out[..., 3].astype(int).sum() - self.loops[state][0][..., 3].astype(int).sum())

        self.assertEqual(added("listening", 0.0), 0)  # silence: no ripple, nothing faked
        self.assertGreater(added("listening", 1.0), added("listening", 0.3))
        self.assertGreater(added("listening", 0.3), 0)
        self.assertGreater(added("speaking", 1.0), 0)
        quiet = orb.picture(self.loops, self.f, "listening", 0.7, now=0.7, level_at=lambda ts: np.zeros(np.shape(ts)))
        outside = RR > 160 * 0.26 * 1.1
        loud = orb.picture(self.loops, self.f, "listening", 0.7, now=0.7, level_at=lambda ts: np.ones(np.shape(ts)))
        self.assertGreater(int(loud[outside][:, 3].max()), int(quiet[outside][:, 3].max()) + 40)  # out from the rim

    def test_the_ready_arc_drains(self):
        def lit(left):
            out = orb.picture(self.loops, self.f, "ready", 0, left=left)
            return int(out[..., 3].astype(int).sum())

        self.assertGreater(lit(1.0), lit(0.5))
        self.assertGreater(lit(0.5), lit(0.0))

    def test_reduced_motion_keeps_shape_and_drops_motion(self):
        for state, kw in (("listening", dict(level_at=lambda ts: np.ones(np.shape(ts)))), ("ready", dict(left=0.3))):
            out = orb.picture(self.loops, self.f, state, 0.7, still=True, now=0.7, **kw)
            self.assertTrue((out == self.loops[state][0]).all(), state)  # no ripples, no arc: its caption counts down

    def test_the_caption_sits_under_the_ring(self):
        out = orb.picture(self.loops, self.f, "listening", 0, text="Đang nghe")
        self.assertGreater(int(out[142:156, 60:100, 3].min()), 150)  # its dark pill
        two = orb.picture(self.loops, self.f, "speaking", 0, text=orb.label("speaking"))
        self.assertTrue((two[:, :, 3] <= 255).all())

    def test_frames_are_never_drawn_on(self):
        keep = self.loops["ready"].copy()
        orb.picture(self.loops, self.f, "ready", 0, left=0.5, text="Sẵn sàng · 0:03")
        self.assertTrue((keep == self.loops["ready"]).all())

    def test_blend_in_eighths(self):
        a, b = np.zeros((2, 2, 4), np.uint8), np.full((2, 2, 4), 255, np.uint8)
        self.assertIs(orb.blend(a, b, 0), a)
        self.assertIs(orb.blend(a, b, 256), b)
        self.assertAlmostEqual(int(orb.blend(a, b, 128)[0, 0, 0]), 127, delta=1)
        self.assertAlmostEqual(int(orb.blend(a, b, 64)[0, 0, 0]), 64, delta=2)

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


if __name__ == "__main__":
    unittest.main()
