import os
import tempfile
import unittest
from unittest import mock

import numpy as np

import orb


class Draw(unittest.TestCase):
    def test_every_state_is_a_glowing_ring_with_clear_corners(self):
        for state in orb.LOOKS:
            img = np.asarray(orb.draw(state, 0.25, 108))
            self.assertEqual(img.shape, (108, 108, 4))
            self.assertEqual(img[0, 0, 3], 0, state)  # clicks and looks pass through the corners
            yy, xx = np.mgrid[0:108, 0:108]
            r = np.hypot(xx - 53.5, yy - 53.5)
            ring = img[(r > 28) & (r < 37)]
            self.assertGreater(int(ring[..., :3].min(-1).max()), 230, state)  # the ring's white-hot core
            self.assertGreater(int(img[r < 22][..., 3].min()), 200, state)  # dark glass inside: the word reads on light apps
            self.assertGreater(int(img[48:60, 30:78, :3].min(-1).max()), 150, state)  # VEGAS, light on the glass

    def test_states_look_different(self):
        frames = {s: np.asarray(orb.draw(s, 0.25, 64), dtype=int) for s in orb.LOOKS}
        for a in frames:
            for b in frames:
                if a < b:
                    self.assertGreater(np.abs(frames[a] - frames[b]).mean(), 1, (a, b))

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
