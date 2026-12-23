import os
import tempfile
import unittest
from unittest import mock

import numpy as np

import orb


class Draw(unittest.TestCase):
    def test_every_state_is_a_round_orb_with_clear_corners(self):
        for state in orb.LOOKS:
            img = np.asarray(orb.draw(state, 0.25, 132))
            self.assertEqual(img.shape, (132, 132, 4))
            self.assertEqual(img[0, 0, 3], 0, state)  # clicks and looks pass through the corners
            self.assertGreater(img[66, 66, 3], 230, state)  # the orb itself is all but solid (dark glass)
            self.assertGreater(int(img[66, 66, :3].min()), 110, state)  # with its lit core (dimmest while thinking)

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
