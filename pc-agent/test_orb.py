import os
import tempfile
import unittest
from unittest import mock

import numpy as np

import orb


class Draw(unittest.TestCase):
    def test_every_state_is_a_glowing_ring_with_clear_corners(self):
        for state in orb.LOOKS:
            img = np.asarray(orb.draw(state, 0.25, 160))
            self.assertEqual(img.shape, (160, 160, 4))
            self.assertEqual(img[0, 0, 3], 0, state)  # clicks and looks pass through the corners
            yy, xx = np.mgrid[0:160, 0:160]
            r = np.hypot(xx - 79.5, yy - 79.5)
            ring = img[(r > 30) & (r < 56)]
            self.assertGreater(int(ring[..., :3].min(-1).max()), 140 if state == "idle" else 230, state)  # the strands' hot core (idle: dimmed)
            self.assertGreater(int(img[r < 18][..., 3].min()), 190, state)  # dark glass inside: the word reads on light apps
            self.assertGreater(int(img[74:86, 54:106, :3].min(-1).max()), 150, state)  # VEGΛS, light on the glass

    def test_the_ring_wobbles_and_more_with_a_voice(self):
        def spread(state):
            radius, _ = orb.surface(state, 0.3)
            edge = radius.max(1)  # how far out the sphere reaches, round the ring
            return float(edge.max() - edge.min())

        self.assertGreater(spread("idle"), 0.12)  # visibly not a circle, even at rest
        self.assertGreater(spread("speaking"), spread("idle"))

    def test_a_few_large_lobes_not_many_small_ones(self):
        radius, _ = orb.surface("idle", 0.3)
        edge = radius.max(1)
        win = np.stack([np.roll(edge, k) for k in range(-16, 17)])  # some 11 degrees each side
        bumps = int((edge >= win.max(0)).sum())  # the highest point of its own stretch of the ring
        self.assertLessEqual(bumps, 10)

    def test_the_drawn_loops_are_kept_on_disk(self):
        with tempfile.TemporaryDirectory() as d, mock.patch.object(orb, "STORE", d), mock.patch.object(orb, "FRAMES", 2):
            first = orb.loop("idle", 48)
            self.assertEqual(first.shape, (2, 48, 48, 4))
            with mock.patch.object(orb, "draw", side_effect=AssertionError("drawn again")):
                self.assertTrue((orb.loop("idle", 48) == first).all())

    def test_simplex_noise_is_smooth_and_within_one(self):
        v = np.random.default_rng(1).uniform(-3, 3, (5000, 3))
        n = orb.snoise(v)
        self.assertLess(np.abs(n).max(), 1.0)
        self.assertGreater(n.std(), 0.2)
        step = np.abs(orb.snoise(v + 1e-3) - n)
        self.assertLess(step.max(), 0.02)  # a small move, a small change: no seams in the ring

    def test_states_look_different(self):
        frames = {s: np.asarray(orb.draw(s, 0.25, 64), dtype=int) for s in orb.LOOKS}
        for a in frames:
            for b in frames:
                if a < b:
                    self.assertGreater(np.abs(frames[a] - frames[b]).mean(), 1, (a, b))

    def test_each_state_has_its_own_colour_and_caption(self):
        hue = {}
        for state, look in orb.LOOKS.items():
            img = np.asarray(orb.draw(state, 0.25, 160), dtype=int)
            ring = img[40:120, 20:40, :3].reshape(-1, 3)  # the ring's left side
            hue[state] = ring.mean(0)  # r, g, b
            bottom = img[140:, 40:120, 3]
            self.assertEqual(bool(look["caption"]), int(bottom.max()) > 150, state)  # a caption pill under the ring
        r, g, b = range(3)
        self.assertGreater(hue["idle"][b], hue["idle"][g])  # blue
        self.assertGreater(hue["listening"][g], hue["listening"][b])  # green
        self.assertGreater(hue["speaking"][r], hue["speaking"][g])  # violet
        self.assertGreater(hue["follow"].sum(), hue["idle"].sum())  # ready is brighter than asleep
        self.assertEqual(set(orb.ACTIVE), set(orb.LOOKS) - {"idle"})

    def test_the_follow_ring_runs_down(self):
        frame = orb.premultiplied(orb.draw("follow", 0.0, 160))
        ring = orb.countdown(160)

        def lit(left):
            return int(orb.run_down(frame, left, ring)[..., 3].astype(int).sum() - frame[..., 3].astype(int).sum())

        self.assertGreater(lit(1.0), lit(0.5))
        self.assertGreater(lit(0.5), lit(0.0))
        self.assertGreater(lit(0.0), 0)  # the faint track stays, so the run-down reads

    def test_the_loop_closes(self):
        first, last = (np.asarray(orb.draw("thinking", p, 64), dtype=int) for p in (0.0, 1.0))
        self.assertLess(np.abs(first - last).max(), 3)  # phase 1 is phase 0: no jump when the loop restarts

    def test_premultiplied_bgra(self):
        px = orb.premultiplied(orb.draw("idle", 0, 64))
        self.assertTrue((px[..., :3] <= px[..., 3:4]).all())
        self.assertGreater(int(px[32, 20, 0]), int(px[32, 20, 2]))  # blue first: BGRA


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
