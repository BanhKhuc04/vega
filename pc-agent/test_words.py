import os
import sys
import threading
import time
import unittest
from types import SimpleNamespace

import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "voice"))
import main
from words import WIDE, Page, Words, beats, lines, sentences


class Split(unittest.TestCase):
    def test_sentences(self):
        self.assertEqual(sentences("Mai sếp có 3 buổi, sớm nhất 10:00. Sếp nhớ mang laptop nhé."), ["Mai sếp có 3 buổi, sớm nhất 10:00.", "Sếp nhớ mang laptop nhé."])
        self.assertEqual(sentences("Dạ vâng. Em tắt đèn rồi ạ."), ["Dạ vâng. Em tắt đèn rồi ạ."])  # a short one goes with the next
        self.assertEqual(sentences("Trời 21.5 độ, phòng P. 402 thì ấm hơn."), ["Trời 21.5 độ, phòng P. 402 thì ấm hơn."])
        self.assertEqual(sentences("Việc hôm nay có:\n1. Nộp bài tập\n2. Gọi cho mẹ"), ["Việc hôm nay có:", "1. Nộp bài tập", "2. Gọi cho mẹ"])
        self.assertEqual(sentences(""), [])
        for text in ("Mai mưa. Sếp mang ô nhé! Được không ạ?", "Không có dấu chấm"):
            self.assertEqual(" ".join(sentences(text)), text)  # nothing is lost

    def test_beats(self):
        self.assertEqual([beats(w) for w in ("sếp", "3", "DB-512.")], [1, 1, 5])
        self.assertGreater(beats("1.250.000đ"), 5)

    def test_lines(self):
        words = "một hai ba bốn năm sáu bảy tám chín mười".split()
        for width in (8, 15, 30, 100):
            got = lines(words, width, len)
            self.assertEqual([w for a, b in got for w in words[a:b]], words)
            self.assertTrue(all(len(" ".join(words[a:b])) <= width or b - a == 1 for a, b in got))
        self.assertGreater(lines("a b c d e f g h i".split(), 16, len)[-1][1] - lines("a b c d e f g h i".split(), 16, len)[-1][0], 2)
        self.assertEqual(lines([], 10, len), [])


class Drawn(unittest.TestCase):
    def setUp(self):
        self.page = Page(1.0, False)
        self.words = "Thứ Ba sếp có ba buổi học ở trường, sớm nhất là lúc mười giờ sáng môn Giải tích nhé".split()
        self.due = np.arange(len(self.words) + 1, dtype=float)

    def draw(self, said, **kw):
        return self.page.draw(0, self.words, self.due, said, **kw).astype(int)

    def test_words_come_one_by_one_on_nothing(self):
        few, more, all_of_them = (self.draw(n, still=True)[..., 3] for n in (1.5, 4.5, 1e9))
        self.assertLess((few > 0).sum(), (more > 0).sum())
        self.assertEqual(few[0, 0], 0)  # no box: clear between and around the letters
        self.assertLess((all_of_them > 0).mean(), 0.8)
        self.assertEqual(self.draw(-1)[..., 3].max(), 0)  # nothing before the voice
        f = self.draw(4.5)
        self.assertTrue((f[..., :3] <= f[..., 3:4] + 1).all())  # premultiplied: no colour above its alpha

    def test_a_long_word_stays_inside(self):
        self.page.draw(1, ["https://example.com/" + "a" * 90, "xong"], np.arange(3.0), 1e9)
        self.assertEqual(self.page.w, WIDE + 40)


class Followed(unittest.TestCase):
    def words(self):
        box = SimpleNamespace(say=None, pending=None)
        w = Words.__new__(Words)
        w.log, w.orb, w.pace, w.said, w.now, w.ended = print, SimpleNamespace(box=box, unseen=lambda s: False), 5.0, [], (-1, 0.0), None
        w.go = threading.Event()
        return w

    def test_the_voice_says_a_sentence_at_a_time_and_the_words_follow(self):
        said, w = [], self.words()
        speak = main.make_speak(main.Config(), lambda data: None, {"say": lambda text, quiet, parts, at: [(said.append(p), at(i)) for i, p in enumerate(parts)]})
        speak.words = w
        speak("Thứ Ba 5/1 sếp học ở phòng DB-512. Sếp nhớ mang laptop nhé.")
        self.assertEqual(said, ["Thứ Ba ngày mùng 5 tháng 1 sếp học ở phòng đê bê, năm một hai.", "Sếp nhớ mang laptop nhé."])
        self.assertEqual([" ".join(x) for x, _ in w.said], ["Thứ Ba 5/1 sếp học ở phòng DB-512.", "Sếp nhớ mang laptop nhé."])  # shown as written
        self.assertEqual(w.now[0], 1)
        self.assertIsNotNone(w.ended)
        w.orb.box.say = ["pane"]  # the typed question's answer stands there
        self.assertFalse(w.free())

    def test_it_learns_the_pace(self):
        w = self.words()
        w.follow("Một hai ba bốn năm sáu bảy tám chín mười. Xong rồi sếp ơi nhé.")
        w.at(0)
        w.now = (0, time.monotonic() - 3.5)
        w.at(1)
        self.assertLess(w.pace, 4.5)


if __name__ == "__main__":
    unittest.main()
