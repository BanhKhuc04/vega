import unittest

import numpy as np

from glow import LEVELS, STRENGTH, profiles, thickness


class Profiles(unittest.TestCase):
    def test_bright_on_the_edge_fading_inward_and_premultiplied(self):
        p = profiles(100)
        self.assertEqual(p.shape, (LEVELS, 100, 4))
        a = p[..., 3].astype(int)
        self.assertTrue((np.diff(a, axis=1) <= 0).all())  # never brighter further in
        self.assertGreater(a[:, 0].min(), 200)  # the line on the edge
        self.assertLess(a[0, -1], 5)  # the thinnest is gone before the inner end
        self.assertTrue((a[1:, 50] >= a[:-1, 50]).all())  # a higher level reaches further
        self.assertTrue((p[..., :3] <= p[..., 3:4]).all())  # colour never above alpha
        self.assertGreater(int(p[-1, 40, 0]), int(p[-1, 40, 2]))  # blue (B is the first byte), not red


class Thickness(unittest.TestCase):
    def test_waves_in_range_moving_and_swelling_with_the_voice(self):
        s = np.arange(8000, dtype=np.float32)
        quiet, loud = thickness(s, 1.0, 0.0), thickness(s, 1.0, 1.0)
        self.assertTrue(((0 <= loud) & (loud < LEVELS)).all())
        self.assertGreater(loud.mean(), quiet.mean())
        self.assertFalse((thickness(s, 1.5, 1.0) == loud).all())  # it moves
        self.assertGreater(loud.std(), 1)  # and it waves along the edge

    def test_only_talking_shows_it(self):
        self.assertEqual(set(STRENGTH), {"listening", "thinking", "speaking"})


if __name__ == "__main__":
    unittest.main()
