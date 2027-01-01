import unittest

import numpy as np

from glow import HUES, LEVELS, STRENGTH, around, corner, depths, profiles

S = np.arange(0, 6000, 4, dtype=np.float32)
AWAY = np.minimum(S, 6000 - S)  # the orb at the top left corner


def quiet(ago):
    return np.zeros_like(ago)


class Profiles(unittest.TestCase):
    def test_it_melts_into_the_screen(self):
        colour, white = profiles(135)
        white = white & 255
        self.assertEqual(colour.shape, (LEVELS, 135))
        a = (colour + white).astype(int)
        self.assertLessEqual(a.max(), 255)  # a byte each: more would spill into the next colour
        self.assertTrue((np.diff(a, axis=1) <= 1).all())  # never brighter further in
        self.assertGreater(a[-1, 0], 200)
        self.assertEqual(a[:, -1].max(), 0)  # nothing is left where the window stops: the line the owner saw there
        self.assertLess(a[:, -8:].max(), 4)  # nor a step just before it
        self.assertTrue((a[1:, 50] >= a[:-1, 50]).all())  # a higher level reaches further


class Light(unittest.TestCase):
    def test_it_waves_moves_and_has_no_seam(self):
        d = depths(S, 6000, AWAY, 1.0, quiet)
        self.assertTrue(((0 <= d) & (d <= 1)).all())
        self.assertGreater(d.max() - d.min(), 0.15)
        self.assertGreater(abs(d - depths(S, 6000, AWAY, 1.5, quiet)).max(), 0.05)
        self.assertLess(abs(d[0] - d[-1]), 0.01)
        self.assertLess(abs(np.diff(d)).max(), 0.01)  # soft waves, no jags
        c = around(HUES["speaking"], S / 6000 * 2)
        self.assertLess(abs(c[0] - c[-1]).max(), 8)

    def test_the_voice_runs_out_from_the_orb(self):
        said = lambda ago: np.exp(-((ago - 0.5) / 0.1) ** 2)  # noqa: E731 - one word, half a second ago
        more = depths(S, 6000, AWAY, 1.0, said) - depths(S, 6000, AWAY, 1.0, quiet)
        self.assertGreater(more.max(), 0.3)
        self.assertAlmostEqual(float(AWAY[more.argmax()]), 1600, delta=200)

    def test_it_comes_out_of_the_orb(self):
        d = depths(S, 6000, AWAY, 1.0, quiet, out=1000)
        self.assertGreater(d[0], 0.2)
        self.assertEqual(d[AWAY > 1000].max(), 0)

    def test_thinking_runs_round(self):
        d = depths(S, 6000, AWAY, 1.0, quiet, 1.0) - depths(S, 6000, AWAY, 1.0, quiet)
        self.assertGreater(d.max(), 0.3)
        self.assertLess(d.min(), 0)

    def test_a_corner_goes_on_where_its_two_edges_stop(self):
        turn, deep = corner(100)
        self.assertEqual((deep[0, 0], deep[-1, -1]), (0, 0))
        self.assertTrue((abs(deep[:, 0] - np.arange(100)) <= 2).all())  # the top edge, on into the corner
        self.assertTrue((abs(deep[-1, ::-1] - np.arange(100)) <= 2).all())  # and out again down the right edge
        self.assertTrue(0 <= turn.min() and turn.max() <= 1)

    def test_only_talking_shows_it(self):
        self.assertEqual(set(STRENGTH), {"listening", "thinking", "speaking"})
        self.assertEqual(set(HUES), set(STRENGTH))


if __name__ == "__main__":
    unittest.main()
