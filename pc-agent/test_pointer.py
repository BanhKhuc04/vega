"""The parts of pointer.py that need no Windows: what is private, and which text is really at the mouse. Reading real windows
was measured by hand (brief 0050)."""

import unittest

import pointer


class Private(unittest.TestCase):
    def test_private_windows_and_banks(self):
        for title, url in (
            ("Tuổi Trẻ - [InPrivate] - Microsoft Edge", ""),
            ("Thẻ mới - Google Chrome (Ẩn danh)", ""),
            ("New tab - Google Chrome (Incognito)", ""),
            ("Mozilla Firefox Private Browsing", ""),
            ("Vietcombank Digibank", ""),
            ("Đăng nhập", "https://online.mbbank.com.vn/pl/login"),
            ("Đăng nhập", "https://ebank.tpb.vn/retail/"),
            ("Đăng nhập", "https://online.acb.com.vn/acbib/"),
            ("Ví của tôi", "https://www.paypal.com/myaccount"),
        ):
            self.assertTrue(pointer.private_window(title, url), (title, url))

    def test_ordinary_pages_are_not(self):
        for title, url in (
            ("Vì sao lá cây đổi màu - Microsoft Edge", "https://tuoitre.vn/la-cay.htm"),
            ("Bài tập Giải tích.pdf", "file:///E:/hoc/giai-tich.pdf"),
            ("Ngân hàng đề thi Vật lý", "https://example.edu.vn/de-thi"),
            ("likewise.com.py - Visual Studio Code", ""),
        ):
            self.assertFalse(pointer.private_window(title, url), (title, url))


class Text(unittest.TestCase):
    def test_covers(self):
        two = (100, 100, 200, 20, 100, 130, 50, 20)  # two lines of a paragraph
        self.assertTrue(pointer.covers(two, 250, 110))
        self.assertTrue(pointer.covers(two, 120, 155))  # just under the second
        self.assertFalse(pointer.covers(two, 250, 145))  # right of the second line's end
        self.assertFalse(pointer.covers((), 250, 110))

    def test_plain(self):
        self.assertEqual(pointer.plain("\ue721 Tìm\u200e kiếm\ufffc "), "Tìm kiếm")
        self.assertEqual(pointer.plain(None), "")


if __name__ == "__main__":
    unittest.main()
