import http.client
import importlib.util
import io
import json
import threading
import unittest
import wave
from http.server import ThreadingHTTPServer

import numpy as np

import stt_server

TOKEN = "t" * 24
SAID = "bật đèn phòng khách"


def form(audio, boundary="----vega"):
    """multipart/form-data as the brain's fetch(FormData) sends it."""
    parts = [
        f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="speech.webm"\r\nContent-Type: audio/webm\r\n\r\n'.encode() + audio + b"\r\n",
        f'--{boundary}\r\nContent-Disposition: form-data; name="model"\r\n\r\nwhisper\r\n'.encode(),
        f"--{boundary}--\r\n".encode(),
    ]
    return b"".join(parts), f"multipart/form-data; boundary={boundary}"


class AudioPartTest(unittest.TestCase):
    def test_every_byte_comes_back_as_sent(self):
        audio = bytes(range(256)) * 40 + b"\r\n--x\r\n"
        body, ctype = form(audio)
        self.assertEqual(stt_server.audio_part(body, ctype), audio)

    def test_not_a_form(self):
        self.assertIsNone(stt_server.audio_part(b"RIFF....", "audio/wav"))
        body, _ = form(b"abc")
        self.assertIsNone(stt_server.audio_part(body.replace(b'name="file"', b'name="other"'), "multipart/form-data; boundary=----vega"))


class ConfigTest(unittest.TestCase):
    def test_off_without_address(self):
        self.assertEqual(stt_server.config({}), (None, None))

    def test_refuses_every_address_and_missing_parts(self):
        ok = {"STT_SERVE": "100.64.0.5:8092", "STT_SERVE_ALLOW": "100.64.0.9", "STT_SERVE_TOKEN": TOKEN}
        self.assertEqual(stt_server.config(ok)[0], ("100.64.0.5", 8092, {"100.64.0.9"}, TOKEN))
        for bad in ({"STT_SERVE": "0.0.0.0:8092"}, {"STT_SERVE": ":8092"}, {"STT_SERVE_ALLOW": ""}, {"STT_SERVE_TOKEN": "short"}):
            c, why = stt_server.config({**ok, **bad})
            self.assertIsNone(c)
            self.assertTrue(why)

    def test_start_logs_why_it_is_off(self):
        lines = []
        self.assertIsNone(stt_server.start({"STT_SERVE": "0.0.0.0:8092"}, [], lines.append))
        self.assertIn("never every address", lines[0])


class ServerTest(unittest.TestCase):
    def serve(self, engines, allow=("127.0.0.1",), seconds=2.0):
        self.lines = []
        h = stt_server.handler(engines, set(allow), TOKEN, self.lines.append, decode=lambda _d: np.zeros(int(16000 * seconds), np.int16))
        srv = ThreadingHTTPServer(("127.0.0.1", 0), h)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        self.addCleanup(srv.server_close)
        self.addCleanup(srv.shutdown)
        return srv.server_address[1]

    def post(self, port, body=None, ctype=None, token=TOKEN, path=stt_server.PATH, headers=None):
        if body is None:
            body, ctype = form(b"opus...")
        c = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        c.request("POST", path, body=body, headers={"Content-Type": ctype or "", "Authorization": f"Bearer {token}", **(headers or {})})
        r = c.getresponse()
        out = r.status, json.loads(r.read() or b"{}")
        c.close()
        return out

    def test_words_back_with_the_length_and_never_in_the_log(self):
        port = self.serve([("fake", lambda a: SAID)])
        self.assertEqual(self.post(port), (200, {"text": SAID, "duration": 2.0, "language": "vi"}))
        self.assertIn(f"{len(SAID)} chars", self.lines[-1])
        self.assertNotIn("đèn", "\n".join(self.lines))

    def test_refusals(self):
        port = self.serve([("fake", lambda a: SAID)])
        self.assertEqual(self.post(port, token="wrong" * 5)[0], 401)
        self.assertEqual(self.post(port, path="/v1/chat/completions")[0], 404)
        self.assertEqual(self.post(port, body=b"x", ctype="audio/webm")[0], 400)
        c = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        c.putrequest("POST", stt_server.PATH)
        c.putheader("Authorization", f"Bearer {TOKEN}")
        c.putheader("Content-Length", str(stt_server.MAX_BODY + 1))
        c.endheaders()
        self.assertEqual(c.getresponse().status, 413)  # refused before reading a byte of it
        c.close()

    def test_only_allowed_peers(self):
        port = self.serve([("fake", lambda a: SAID)], allow=("100.64.0.9",))
        self.assertEqual(self.post(port)[0], 403)

    def test_too_long_audio(self):
        port = self.serve([("fake", lambda a: SAID)], seconds=stt_server.MAX_SECONDS + 1)
        self.assertEqual(self.post(port)[0], 413)

    def test_no_engine_or_all_failed_is_503(self):
        self.assertEqual(self.post(self.serve([]))[0], 503)

        def broken(_a):
            raise RuntimeError("CUDA out of memory")

        self.assertEqual(self.post(self.serve([("whisper", broken)])), (503, {"error": {"message": "unheard"}}))


@unittest.skipUnless(importlib.util.find_spec("faster_whisper"), "faster-whisper is installed on the PC, not in CI")
class DecodeTest(unittest.TestCase):
    def test_wav_at_another_rate_comes_out_16k_int16(self):
        buf = io.BytesIO()
        with wave.open(buf, "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(48000)
            w.writeframes((np.sin(np.arange(48000) / 10) * 10000).astype(np.int16).tobytes())
        a = stt_server.decode(buf.getvalue())
        self.assertEqual(a.dtype, np.int16)
        self.assertAlmostEqual(len(a) / 16000, 1.0, places=1)


if __name__ == "__main__":
    unittest.main()
