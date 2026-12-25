"""The parts of pointer.py that need no Windows: what is private, and which text is really at the mouse. Reading real windows
was measured by hand (brief 0051)."""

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
            ("Bài học - [Khách] - Microsoft\u200b Edge", ""),
            ("MoMo", ""),
            ("ACB One", ""),
            ("Ngân hàng số - Đăng nhập", ""),
            ("", "https://online.hsbc.com.vn/"),
            ("", "https://www.seanet.vn/ebank"),
            ("", "https://ebankhn.seabank.com.vn/"),
            ("", "https://www.citi.com/"),
            ("", "https://www.sc.com/vn/"),
            ("", "https://tcinvest.tcbs.com.vn/"),
            ("", "https://iboard.ssi.com.vn/"),
            ("", "https://thuedientu.gdt.gov.vn/"),
            ("", "https://an:x@online.acb.com.vn:443/"),
        ):
            self.assertTrue(pointer.private_window(title, url), (title, url))

    def test_ordinary_pages_are_not(self):
        for title, url in (
            ("Vì sao lá cây đổi màu - Microsoft Edge", "https://tuoitre.vn/la-cay.htm"),
            ("Bài tập Giải tích.pdf", "file:///E:/hoc/giai-tich.pdf"),
            ("Ngân hàng đề thi Vật lý", "https://example.edu.vn/de-thi"),
            ("likewise.com.py - Visual Studio Code", ""),
            ("Máy chủ", "https://vps.example.com/"),
            ("Wikipedia", "https://vi.wikipedia.org/wiki/Bank?x=https://acb.com.vn"),
            ("", "about:blank"),
            ("", "http://localhost:5173/"),
        ):
            self.assertFalse(pointer.private_window(title, url), (title, url))

    def test_the_mark_of_a_private_or_a_guest_window(self):
        """Names as Chrome and Edge give them, in English and in Vietnamese (read from the real ones, 2026-12-26)."""
        for title, root in (
            ("Bai hoc (1) - Google Chrome", "Bai hoc (1) - Google Chrome (Incognito)"),
            ("Bai hoc (1) - Google Chrome", "Bai hoc (1) - Google Chrome (Khách)"),
            ("Bai hoc (1)", "Bai hoc (1) (Ẩn danh)"),  # a page opened as an app
            ("Bai hoc - Google Chrome", "Bai hoc - Audio playing - Google Chrome (Guest)"),
            ("Chrome - x - Google Chrome", "Chrome - x - Google Chrome (Incognito)"),
            ("Bai hoc (1) - [Guest] - Microsoft\u200b Edge", "Bai hoc (1) - Microsoft Edge (Guest)"),
        ):
            self.assertTrue(pointer.special(title, root), root)
        for title, root in (
            ("Bai hoc (1) - Google Chrome", "Bai hoc (1) - Google Chrome"),
            ("Bai hoc (1)", "Bai hoc (1)"),
            ("Bai hoc (1) - Hồ sơ 1 - Microsoft\u200b Edge", "Bai hoc (1) -Microsoft Edge"),
            ("Bai hoc - Google Chrome", "Bai hoc - Google Chrome - An (Trường)"),
        ):
            self.assertFalse(pointer.special(title, root), root)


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
