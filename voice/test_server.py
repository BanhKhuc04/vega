"""python -m unittest discover voice  (no Piper needed: a fake voice writes a short silence)."""

import io
import json
import threading
import sys
import unittest
from unittest import mock
import wave
from http.server import ThreadingHTTPServer
from urllib.error import HTTPError
from urllib.parse import quote
from urllib.request import urlopen

from server import Speaker, make_handler, spoken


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
        self.assertEqual(spoken("Bây giờ là 22:23, thứ Ba.", "vi"), "Bây giờ là 22 giờ 23, thứ Ba.")
        self.assertEqual(spoken("Hẹn lúc 07:00 và 9:05", "vi"), "Hẹn lúc 7 giờ và 9 giờ 5")
        self.assertEqual(spoken("tỉ số 3:45:10 và 25:00", "vi"), "tỉ số 3:45:10 và 25:00")  # not a clock: unchanged

    def test_english_unchanged(self):
        self.assertEqual(spoken("It is 22:23.", "en"), "It is 22:23.")


if __name__ == "__main__":
    unittest.main()
