"""vega-voice: reads text aloud (M5, brief 0008 V3; brief 0030).

GET /voice/tts?text=...&lang=vi|en  ->  audio/mpeg (edge-tts) or audio/wav (Piper)
GET /health                         ->  {"ok": true}

Only reachable inside the Docker network; nginx of vega-ui forwards /voice/tts to it. With VOICE_ENGINE=edge (default) the
text goes to Microsoft's Edge read-aloud service for the natural voice HoaiMy; Piper, offline, reads it when that fails or
with VOICE_ENGINE=piper. Standard library only, besides edge-tts and Piper.
"""

import io
import json
import os
import re
import threading
import time
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

MAX_CHARS = 500
VOICES = {
    "vi": os.environ.get("VOICE_VI", "vi_VN-vais1000-medium"),
    "en": os.environ.get("VOICE_EN", "en_US-lessac-medium"),
}
VOICE_DIR = os.environ.get("VOICE_DIR", "/voices")
# brief 0030: Microsoft's natural voices through edge-tts (no key; unofficial, so Piper stays as the fallback)
EDGE_VOICES = {
    "vi": os.environ.get("VOICE_EDGE_VI", "vi-VN-HoaiMyNeural"),
    "en": os.environ.get("VOICE_EDGE_EN", "en-US-AvaMultilingualNeural"),
}
ENGINE = os.environ.get("VOICE_ENGINE", "edge")
# after edge-tts fails, Piper reads for this long before edge is tried again: a hung network costs one timeout, not one per answer
EDGE_RETRY_S = 300
# the brain waits VOICE_WAIT_MS (brain/src/tts.ts) for an answer: edge-tts's timeout plus Piper's reading must fit in it
EDGE_TIMEOUT_S = 10
CLOCK = re.compile(r"(?<![\d:])([01]?\d|2[0-3]):([0-5]\d)(?![\d:])")


def spoken(text, lang):
    """Piper's Vietnamese voice reads "22:23" as "22 323": say the time in words ("22 giờ 23", "7 giờ")."""
    if lang != "vi":
        return text
    return CLOCK.sub(lambda m: f"{int(m[1])} giờ" + (f" {int(m[2])}" if m[2] != "00" else ""), text)


def piper_loader(lang):
    from piper import PiperVoice  # imported here so the tests run without Piper installed

    return PiperVoice.load(os.path.join(VOICE_DIR, VOICES[lang] + ".onnx"))


def edge_speak(text, lang, timeout=EDGE_TIMEOUT_S):  # usually < 1.5 s; the first connection took 7 s on the PC
    """MP3 of `text` in Microsoft's natural voice. Raises on any failure (offline, blocked, protocol changed)."""
    import asyncio

    import edge_tts  # imported here so the tests run without it

    async def run():
        audio = bytearray()
        async for chunk in edge_tts.Communicate(text, EDGE_VOICES[lang], rate=os.environ.get("VOICE_EDGE_RATE", "+0%")).stream():
            if chunk["type"] == "audio":
                audio += chunk["data"]
        return bytes(audio)

    audio = asyncio.run(asyncio.wait_for(run(), timeout))
    if not audio:
        raise RuntimeError("no audio")
    return audio


class Speaker:
    """Loads each voice on first use (saves RAM when one language is never spoken) and synthesizes one text at a time."""

    def __init__(self, loader=piper_loader, edge=None, log=print, clock=time.monotonic):
        self.loader = loader
        self.edge = edge
        self.log = log
        self.clock = clock
        self.edge_down = None  # when edge-tts last failed
        self.voices = {}
        self.lock = threading.Lock()  # one synthesis at a time: a Pi has little CPU and RAM to spare

    def audio(self, text, lang, local=False):
        """(bytes, content type): the natural voice when there is one and it answers, else Piper. local: private text, Piper only."""
        if self.edge and not local and (self.edge_down is None or self.clock() - self.edge_down >= EDGE_RETRY_S):
            try:
                audio = self.edge(text, lang)
                if self.edge_down is not None:
                    self.log("edge-tts answers again")
                self.edge_down = None
                return audio, "audio/mpeg"
            except Exception as e:  # any failure falls back to Piper
                self.edge_down = self.clock()
                self.log(f"edge-tts failed ({lang}), Piper reads for {EDGE_RETRY_S // 60} min: {type(e).__name__} {e}")
        return self.wav(text, lang), "audio/wav"

    def voice(self, lang):
        with self.lock:
            if lang not in self.voices:
                self.voices[lang] = self.loader(lang)
            return self.voices[lang]

    def warm(self, lang="vi"):
        """At start, in the background: load Piper's voice and edge-tts's modules, so the first answer is not the one that
        waits for edge-tts to time out and then for the voice to load (it took longer than the brain waits: a 503)."""
        try:  # Piper first: edge-tts missing must not leave the voice unloaded
            self.voice(lang)
            self.log(f"Piper voice ({lang}) loaded")
            if self.edge:
                import edge_tts  # noqa: F401  (its import alone takes seconds on a Pi)
        except Exception as e:  # the first answer will say what is wrong
            self.log(f"warming up failed: {type(e).__name__} {e}")

    def wav(self, text, lang):
        voice = self.voice(lang)
        with self.lock:
            buf = io.BytesIO()
            with wave.open(buf, "wb") as w:
                voice.synthesize_wav(spoken(text, lang), w)
            return buf.getvalue()


def check(query):
    """Returns (text, lang) or raises ValueError with the reason."""
    q = parse_qs(query)
    text = (q.get("text") or [""])[0].strip()
    lang = (q.get("lang") or [""])[0]
    if lang not in VOICES:
        raise ValueError("lang must be vi or en")
    if not text:
        raise ValueError("text is empty")
    if len(text) > MAX_CHARS:
        raise ValueError(f"text longer than {MAX_CHARS} characters")
    return text, lang


def make_handler(speaker):
    class Handler(BaseHTTPRequestHandler):
        server_version = "vega-voice"

        def send(self, status, body, ctype):
            self.send_response(status)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def error(self, status, msg):
            self.send(status, json.dumps({"error": msg}).encode(), "application/json")

        def do_GET(self):
            url = urlsplit(self.path)
            if url.path == "/health":
                return self.send(200, b'{"ok":true}', "application/json")
            if url.path != "/voice/tts":
                return self.error(404, "not found")
            try:
                text, lang = check(url.query)
            except ValueError as e:
                return self.error(400, str(e))
            try:
                audio, ctype = speaker.audio(text, lang, parse_qs(url.query).get("local") == ["1"])
            except Exception as e:  # a missing or broken voice file: say so, keep serving
                self.log_message("synthesis failed (%s): %s", lang, e)
                return self.error(500, "synthesis failed")
            self.send(200, audio, ctype)

        def log_message(self, fmt, *args):
            # the access log would carry what VEGA says (the text is in the URL): keep only errors
            if not fmt.startswith('"'):
                super().log_message(fmt, *args)

    return Handler


def main():
    port = int(os.environ.get("PORT", "5002"))
    edge = edge_speak if ENGINE == "edge" else None
    speaker = Speaker(edge=edge, log=lambda m: print(m, flush=True))
    threading.Thread(target=speaker.warm, daemon=True).start()
    srv = ThreadingHTTPServer(("0.0.0.0", port), make_handler(speaker))
    first = f"edge-tts {EDGE_VOICES['vi']}, {EDGE_VOICES['en']}, then " if edge else ""
    print(f"vega-voice on :{port} (voices {first}{VOICES['vi']}, {VOICES['en']})", flush=True)
    srv.serve_forever()


if __name__ == "__main__":
    main()
