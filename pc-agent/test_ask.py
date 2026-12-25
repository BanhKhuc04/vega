import unittest

import numpy as np

import ask


class Beside(unittest.TestCase):
    def test_left_of_the_ring_centred_on_it(self):
        x, y = ask.beside((2440, 1270, 108), 300, 40, (0, 0, 2560, 1392), 10)
        self.assertEqual(x + 300, 2440 + 23 - 10)  # 10 px left of the ring (23 px into the orb's window)
        self.assertEqual(y + 20, 1270 + 54)  # centred on the orb

    def test_right_of_it_near_the_left_edge_and_inside_the_screen(self):
        x, y = ask.beside((10, -90, 162), 450, 60, (0, 0, 1920, 1040), 15)
        self.assertEqual(x, 10 + 162 - 35 + 15)
        self.assertEqual(y, 0)  # pushed down into the screen


class Say(unittest.TestCase):
    def test_short_answers_stay_4_s_long_ones_longer_but_not_for_ever(self):
        self.assertEqual(ask.say_time("Dạ"), 4.0)
        self.assertGreater(ask.say_time("x" * 120), 7)
        self.assertEqual(ask.say_time("x" * 5000), 14.0)

    def test_the_card_wraps_long_answers_and_stops_at_six_lines(self):
        one = ask.draw_say("Đã bật đèn.")
        long = ask.draw_say("Nhiệt độ phòng ngủ đang là 28 độ, độ ẩm 72 phần trăm. " * 10)
        self.assertLessEqual(long.width, ask.SAY_W)
        self.assertGreater(long.height, one.height * 3)
        self.assertLess(long.height, one.height * 6)  # six lines at most
        px = np.asarray(one)
        self.assertEqual(px[0, 0, 3], 0)  # round corners
        self.assertGreater(px[one.height // 2, one.width // 2, 3], 200)  # dark glass under the text

    def test_it_follows_a_light_windows(self):
        middle = lambda light: np.asarray(ask.draw_say("Dạ", 1.0, light).convert("RGB"))[2:5, 20:-20].mean()  # noqa: E731 (above the text)
        self.assertLess(middle(False), 60)
        self.assertGreater(middle(True), 200)

    def test_hidpi_is_bigger(self):
        self.assertGreater(ask.draw_say("Dạ", 1.5).height, ask.draw_say("Dạ").height)


class Label(unittest.TestCase):
    def test_the_logo_lettering_in_accent_blue_on_the_box(self):
        px = ask.label_bgra(46)
        self.assertEqual(px.shape[1], 46)
        self.assertTrue(4 <= px.shape[0] <= 12)  # one thin line of letters
        self.assertTrue((px[..., 3] == 255).all())  # opaque, on the box's fill
        self.assertEqual(tuple(px[-1, 0, :3]), ask.LOOK[False][0][::-1])  # BGR; bottom left is clear (V meets in the middle)
        lit = px[..., 0].astype(int).max()
        self.assertGreater(lit, 180)  # the strokes: blue (B first)


if __name__ == "__main__":
    unittest.main()
