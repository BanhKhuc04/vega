"""python -m unittest discover voice  (no Piper needed: a fake voice writes a short silence)."""

import io
import json
import threading
import sys
import time
import unittest
from unittest import mock
import wave
from http.server import ThreadingHTTPServer
from urllib.error import HTTPError
from urllib.parse import quote
from urllib.request import urlopen

from server import Speaker, make_handler
from spoken import spoken


class FakeVoice:
    def __init__(self, lang):
        self.lang = lang

    def synthesize_wav(self, text, w):
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(22050)
        w.writeframes(b"\0\0" * 2205)


class TtsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.loaded = []

        def loader(lang):
            cls.loaded.append(lang)
            return FakeVoice(lang)

        cls.srv = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(Speaker(loader)))
        cls.base = f"http://127.0.0.1:{cls.srv.server_port}"
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()

    def get(self, path):
        try:
            with urlopen(self.base + path) as r:
                return r.status, r.headers["Content-Type"], r.read()
        except HTTPError as e:
            with e:
                return e.code, e.headers["Content-Type"], e.read()

    def test_vietnamese_wav(self):
        status, ctype, body = self.get("/voice/tts?text=" + quote("Xin chào") + "&lang=vi")
        self.assertEqual((status, ctype), (200, "audio/wav"))
        with wave.open(io.BytesIO(body)) as w:
            self.assertEqual(w.getframerate(), 22050)
            self.assertGreater(w.getnframes(), 0)

    def test_voice_loaded_once(self):
        self.get("/voice/tts?text=a&lang=vi")
        self.get("/voice/tts?text=b&lang=vi")
        self.assertEqual(self.loaded.count("vi"), 1)

    def test_rejects_long_text_unknown_lang_empty(self):
        for path in ["/voice/tts?text=" + "a" * 501 + "&lang=vi", "/voice/tts?text=hi&lang=fr", "/voice/tts?text=%20&lang=en", "/voice/tts?text=hi"]:
            status, ctype, body = self.get(path)
            self.assertEqual((status, ctype), (400, "application/json"), path)
            self.assertIn("error", json.loads(body))

    def test_500_chars_is_fine(self):
        self.assertEqual(self.get("/voice/tts?text=" + "a" * 500 + "&lang=en")[0], 200)

    def test_missing_voice_is_500_not_a_crash(self):
        def missing(lang):
            raise FileNotFoundError(lang)

        srv = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(Speaker(missing)))
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        try:
            base, self.base = self.base, f"http://127.0.0.1:{srv.server_port}"
            self.assertEqual(self.get("/voice/tts?text=hi&lang=en")[0], 500)
            self.assertEqual(self.get("/health")[0], 200)
        finally:
            self.base = base
            srv.shutdown()

    def test_unknown_path(self):
        self.assertEqual(self.get("/voice/other")[0], 404)


class EdgeTest(unittest.TestCase):
    def test_natural_voice_first_piper_when_it_fails(self):
        logs = []
        ok = Speaker(lambda lang: FakeVoice(lang), edge=lambda text, lang: b"ID3mp3", log=logs.append)
        self.assertEqual(ok.audio("Xin chào", "vi"), (b"ID3mp3", "audio/mpeg"))

        def down(text, lang):
            raise TimeoutError("offline")

        fallback = Speaker(lambda lang: FakeVoice(lang), edge=down, log=logs.append)
        body, ctype = fallback.audio("Xin chào", "vi")
        self.assertEqual(ctype, "audio/wav")
        self.assertTrue(body.startswith(b"RIFF"))
        self.assertIn("TimeoutError", logs[0])

    def test_private_text_is_read_by_piper_only(self):
        called = []
        s = Speaker(lambda lang: FakeVoice(lang), edge=lambda text, lang: called.append(text) or b"ID3mp3", log=lambda m: None)
        self.assertEqual(s.audio("riêng tư", "vi", local=True)[1], "audio/wav")
        self.assertEqual(called, [])

    def test_edge_down_costs_one_timeout_not_one_per_answer(self):
        calls = []

        def hung(text, lang):  # a black-holed route: in production each try waits the whole 10 s timeout
            calls.append(text)
            raise TimeoutError("timed out")

        s = Speaker(lambda lang: FakeVoice(lang), edge=hung, log=lambda m: None)
        for _ in range(3):
            self.assertEqual(s.audio("Đèn phòng khách đã bật.", "vi")[1], "audio/wav")
        self.assertEqual(len(calls), 1)  # one timeout, then Piper straight away

    def test_edge_is_tried_again_after_five_minutes(self):
        calls, now = [], [1000.0]

        def hung(text, lang):
            calls.append(now[0])
            raise TimeoutError("timed out")

        s = Speaker(lambda lang: FakeVoice(lang), edge=hung, log=lambda m: None, clock=lambda: now[0])
        s.audio("Xin chào", "vi")
        now[0] += 299
        s.audio("Xin chào", "vi")
        self.assertEqual(len(calls), 1)
        now[0] += 2
        s.edge = lambda text, lang: b"ID3mp3"
        self.assertEqual(s.audio("Xin chào", "vi"), (b"ID3mp3", "audio/mpeg"))  # tried again, and back
        s.edge = hung
        s.audio("Xin chào", "vi")
        self.assertEqual(len(calls), 2)  # a fresh failure after it came back is tried at once


class WarmTest(unittest.TestCase):
    def test_warm_loads_the_voice_once_before_the_first_answer(self):
        loaded = []
        logs = []
        s = Speaker(lambda lang: loaded.append(lang) or FakeVoice(lang), log=logs.append)
        s.warm()
        s.wav("Xin chào", "vi")
        self.assertEqual(loaded, ["vi"])
        broken = Speaker(lambda lang: (_ for _ in ()).throw(FileNotFoundError("no voice")), log=logs.append)
        broken.warm()  # never raises: the first answer says what is wrong
        self.assertIn("warming up failed: FileNotFoundError no voice", logs)
        loaded.clear()
        no_edge = Speaker(lambda lang: loaded.append(lang) or FakeVoice(lang), edge=lambda *a: None, log=logs.append)
        with mock.patch.dict(sys.modules, {"edge_tts": None}):  # import edge_tts raises ImportError
            no_edge.warm()
        self.assertEqual(loaded, ["vi"])  # Piper's voice is loaded all the same


class SpokenTest(unittest.TestCase):
    def test_vietnamese_clock_in_words(self):
        self.assertEqual(spoken("Bây giờ là 22:23, thứ Ba.", "vi"), "Bây giờ là 10 giờ 23 đêm, thứ Ba.")
        self.assertEqual(spoken("Hẹn lúc 07:00 và 9:05", "vi"), "Hẹn lúc 7 giờ sáng và 9 giờ 5 phút sáng")
        self.assertEqual(spoken("tỉ số 3:45:10 và 25:00", "vi"), "tỉ số 3:45:10 và 25:00")  # not a clock: unchanged

    def test_said_as_a_person_says_it(self):
        for written, said in (
            ("Được, 15:00 em sẽ nhắc: gọi mẹ (#5).", "Được, 3 giờ chiều em sẽ nhắc: gọi mẹ."),
            ("7:00–9:30 Giải tích phòng D9 (tiết 1-3).", "7 giờ đến 9 giờ rưỡi sáng, Giải tích phòng D9, tiết 1 đến 3."),
            ("học từ 07:00-09:30", "học từ 7 giờ đến 9 giờ rưỡi sáng"),
            ("tuần 1-8 và 10-16", "tuần 1 đến 8 và 10 đến 16"),
            ("Họp nhóm ở P.402", "Họp nhóm ở phòng 402"),
            ("#1 báo cáo lab, thứ sáu 1/1 (còn 3 ngày)", "số 1 báo cáo lab, thứ sáu ngày mùng 1 tháng 1, còn 3 ngày"),
            ("Lần đầu là ngày 05/01.", "Lần đầu là ngày mùng 5 tháng 1."),
            ("Hôm nay là thứ Tư, 30/12/2026.", "Hôm nay là thứ Tư, ngày 30 tháng 12 năm 2026."),
            ("nghỉ từ 1/2 đến 14/2", "nghỉ từ ngày mùng 1 tháng 2 đến ngày 14 tháng 2"),
            ("31/12 20:00 Mai là hạn", "ngày 31 tháng 12 8 giờ tối, Mai là hạn"),
            ("Trời 19–27 độ", "Trời 19 đến 27 độ"),
            ("Thứ Ba 5/1: ABC301 phòng DB-512", "Thứ Ba ngày mùng 5 tháng 1: a bê xê, ba không một phòng đê bê, năm một hai"),
            (f"nghỉ 1/1 và 5/1/{time.localtime().tm_year}", "nghỉ 1/1 và ngày mùng 5 tháng 1"),  # a date alone may be a fraction
            ("WXY203c ở DB-C207 và D9-301", "đắp liu ích i, hai không ba xê ở đê bê xê, hai không bảy và đê, chín ba không một"),
            ("lên phòng DE nhé", "lên phòng đê e nhé"),
            ("Đèn bật · Quạt tắt", "Đèn bật. Quạt tắt"),
            ("Danh sách mua sắm (2): 1. sữa · 2. trứng gà", "Danh sách mua sắm có 2 mục. sữa, trứng gà."),
            ("Mai sếp có 2 lớp: 7:00–9:30 Giải tích phòng D9-301; 13:00–15:00 Vật lý.", "Mai sếp có 2 lớp. 7 giờ đến 9 giờ rưỡi sáng, Giải tích phòng đê, chín ba không một. 1 giờ đến 3 giờ chiều, Vật lý."),
            ("Hôm nay có 2 lớp: 10:30 Giải tích, 16:05 Vật lý.", "Hôm nay có 2 lớp. 10 giờ rưỡi sáng, Giải tích. 4 giờ 5 phút chiều, Vật lý."),
            ("Em sẽ nhắc 20 giờ hôm trước và 7 giờ sáng hôm đó.", "Em sẽ nhắc 8 giờ tối hôm trước và 7 giờ sáng hôm đó."),
            ("ăn trưa 45k, CO2 620 ppm", "ăn trưa 45 nghìn, CO2 620 phần triệu"),
            ("Tháng này 1.250.000 đồng", "Tháng này 1 triệu 250 nghìn"),
            ("Có ạ, mai mưa.", "Dạ có ạ, mai mưa."),
            ("Báo cáo lab hạn hôm qua, sếp nộp chưa ạ?", "Báo cáo lab hạn hôm qua. Sếp nộp chưa ạ?"),
            ("Theo báo mới [1], giá tăng [2, 3].", "Theo báo mới, giá tăng."),
            ("Ổ C còn 15 GB trống, ổ E còn 200 GB.", "Ổ đĩa C còn 15 GB trống, ổ đĩa E còn 200 GB."),
        ):
            self.assertEqual(spoken(written, "vi"), said)
            self.assertEqual(spoken(said, "vi"), said)  # the PC's voice may hand on what it already said this way
        for same in ("đúng 7/10 câu", "thêm 1/2 thìa muối", "ESP32 và HTML5", "RTX 3050", "MH-Z19B", "phòng ngủ", "NASA", "gọi 0912-345-678", "còn 13 giờ nữa", "giá 1.500 điểm", "tăng 1,5 lần"):
            self.assertEqual(spoken(same, "vi"), same)

    def test_the_natural_voice_reads_it_the_same_way(self):
        heard = []
        Speaker(lambda lang: FakeVoice(lang), edge=lambda text, lang: heard.append(text) or b"ID3", log=lambda m: None).audio("Lúc 07:00 (#3)", "vi")
        self.assertEqual(heard, ["Lúc 7 giờ sáng"])

    def test_english_unchanged(self):
        self.assertEqual(spoken("It is 22:23.", "en"), "It is 22:23.")


if __name__ == "__main__":
    unittest.main()
