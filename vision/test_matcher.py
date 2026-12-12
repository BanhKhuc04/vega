"""python -m unittest discover vision: learning and matching of the home's objects (brief 0029 T2), with a fake detector and a
fake embedding (the mean colour), numpy and OpenCV only."""

import os
import tempfile
import unittest

import cv2
import numpy as np

from matcher import Matcher

RED, BLUE, GREEN = (0, 0, 255), (255, 0, 0), (0, 255, 0)  # BGR
CUP = {"label": "Cốc", "box": [0.25, 0.25, 0.5, 0.5], "conf": 0.8}


def image(colour, h=120, w=160):
    return np.full((h, w, 3), colour, np.uint8)


def save(root, label, img, n):
    folder = os.path.join(root, "teach", label)
    os.makedirs(folder, exist_ok=True)
    for i in range(n):
        cv2.imencode(".jpg", cv2.resize(img, (img.shape[1] * 2, img.shape[0] * 2)))[1].tofile(os.path.join(folder, f"{i}.jpg"))  # read back at half size


def mean_colour(bgr):
    return bgr.reshape(-1, 3).mean(0) + 1e-3


class Clock:
    t = 0.0

    def __call__(self):
        return self.t


class Learn(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()

    def test_nothing_taught_leaves_the_detector_alone(self):
        m = Matcher(lambda img: [CUP], mean_colour, self.dir)
        self.assertEqual(m.learn(), [])
        self.assertEqual(m.relabel(image(RED), [CUP]), [CUP])

    def test_parent_kind_and_relabel_by_similarity(self):
        save(self.dir, "Cốc đỏ", image(RED), 3)
        save(self.dir, "Cốc xanh", image(BLUE), 3)
        m = Matcher(lambda img: [CUP], mean_colour, self.dir, threshold=0.9)
        self.assertEqual(m.learn(), [{"label": "Cốc xanh", "parent": "Cốc", "photos": 3, "used": 3}, {"label": "Cốc đỏ", "parent": "Cốc", "photos": 3, "used": 3}])  # code point order
        self.assertEqual(m.relabel(image(BLUE), [CUP])[0]["label"], "Cốc xanh")
        self.assertEqual(m.relabel(image(RED), [CUP])[0]["label"], "Cốc đỏ")
        self.assertEqual(m.relabel(image(GREEN), [CUP])[0]["label"], "Cốc")  # like neither: stays a cup
        other = {"label": "Chai", "box": CUP["box"], "conf": 0.7}
        self.assertEqual(m.relabel(image(RED), [other]), [other])  # only boxes of the parent kind are compared

    def test_no_known_kind_uses_tiles_at_most_once_a_second(self):
        save(self.dir, "Chìa khoá", image(RED), 2)
        clock = Clock()
        m = Matcher(lambda img: [], mean_colour, self.dir, threshold=0.9, clock=clock)
        self.assertEqual(m.learn()[0]["parent"], None)
        frame = image(GREEN, 90, 90)
        frame[30:60, 60:90] = RED  # the middle-right tile
        got = m.relabel(frame, [])
        self.assertEqual([(o["label"], o["box"]) for o in got], [("Chìa khoá", [0.667, 0.333, 0.333, 0.333])])
        self.assertEqual(m.relabel(image(GREEN, 90, 90), []), got)  # within the second: the last tiles' result
        clock.t = 1.0
        self.assertEqual(m.relabel(image(GREEN, 90, 90), []), [])

    def test_a_label_that_is_not_a_folder_does_not_drop_the_others(self):
        save(self.dir, "Cốc của tôi", image(RED), 2)
        save(self.dir, "Đũa", image(BLUE), 2)
        open(os.path.join(self.dir, "teach", "Bút"), "wb").close()  # as a folder deleted while learn() lists it: listdir raises
        info = Matcher(lambda img: [CUP], mean_colour, self.dir).learn()
        self.assertEqual([o["label"] for o in info], ["Cốc của tôi", "Đũa"])

    def test_unclear_photos_are_skipped(self):
        save(self.dir, "Cốc đỏ", image(RED), 3)
        open(os.path.join(self.dir, "teach", "Cốc đỏ", "1.unclear"), "w").write("blurred")
        m = Matcher(lambda img: [CUP], mean_colour, self.dir)
        self.assertEqual(m.learn()[0]["photos"], 2)

    def test_a_person_is_never_learned(self):
        # finding 90 (decision 0029 §5): photos of someone labelled "Me" never turn the detector's people into "Me"
        person = {"label": "Người", "box": [0.2, 0.1, 0.6, 0.85], "conf": 0.9}
        save(self.dir, "Me", image(BLUE), 3)
        m = Matcher(lambda img: [person], mean_colour, self.dir)
        self.assertEqual(m.learn(), [{"label": "Me", "parent": None, "photos": 3, "used": 0, "reason": "people are not learned (decision 0029 §5)"}])
        self.assertEqual(m.relabel(image(BLUE), [person]), [person])

    def test_person_photos_mixed_with_empty_ones_never_teach_the_person(self):
        # review of #190: 3 person-only photos + 4 where nothing is detected; only the empty ones are learned (whole frame)
        person = {"label": "Người", "box": [0.2, 0.1, 0.6, 0.85], "conf": 0.9}
        save(self.dir, "Me", image(BLUE), 3)
        for i in range(4):
            cv2.imencode(".jpg", image(GREEN, 240, 320))[1].tofile(os.path.join(self.dir, "teach", "Me", f"e{i}.jpg"))
        m = Matcher(lambda img: [person] if img[0, 0, 0] > 128 else [], mean_colour, self.dir)
        self.assertEqual(m.learn(), [{"label": "Me", "parent": None, "photos": 7, "used": 4}])
        clock = Clock()
        m.clock = clock
        clock.t = 100.0
        self.assertEqual([o["label"] for o in m.relabel(image(BLUE), [person])], ["Người"])  # a blue frame: never "Me"

    def test_a_thing_held_by_a_person_is_learned_as_the_thing(self):
        person = {"label": "Người", "box": [0.0, 0.0, 1.0, 1.0], "conf": 0.9}  # the biggest box: the person holding it
        save(self.dir, "Cốc của mẹ", image(RED), 3)
        m = Matcher(lambda img: [person, CUP], mean_colour, self.dir)
        self.assertEqual(m.learn()[0]["parent"], "Cốc")
        self.assertEqual(m.relabel(image(RED), [person, CUP])[0], person)

    def test_too_few_photos_of_a_kind_means_no_parent(self):
        save(self.dir, "Ví", image(RED), 3)
        calls = iter([[CUP], [], []])
        m = Matcher(lambda img: next(calls), mean_colour, self.dir)
        self.assertEqual(m.learn()[0]["parent"], None)


if __name__ == "__main__":
    unittest.main()
