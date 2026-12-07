"""python -m unittest discover vision: matching and preprocessing of bench_embed (brief 0029 T1), numpy and OpenCV only."""

import unittest

import numpy as np

from bench_embed import nearest
from matcher import preprocess


class Nearest(unittest.TestCase):
    def test_picks_most_similar_and_respects_threshold(self):
        protos = np.array([[1, 0, 0], [0, 1, 0]], np.float32)
        vecs = np.array([[0.9, 0.1, 0], [0.1, 2.0, 0], [0, 0, 1]], np.float32)  # length must not matter, only direction
        self.assertEqual(nearest(protos, ["cốc", "ví"], vecs, 0.5), [{"cốc"}, {"ví"}, set()])


class Preprocess(unittest.TestCase):
    def test_shape_and_normalisation(self):
        x = preprocess(np.full((360, 640, 3), 124, np.uint8))  # 124/255 is about the ImageNet mean
        self.assertEqual(x.shape, (1, 3, 224, 224))
        self.assertEqual(x.dtype, np.float32)
        self.assertLess(abs(float(x.mean())), 0.2)


if __name__ == "__main__":
    unittest.main()
