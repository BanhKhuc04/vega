"""Speech to text for the brain (the dashboard's mic, Telegram voice notes) on this PC, never a cloud (docs/stt-local.md).

The brain already speaks OpenAI's /audio/transcriptions (brain/src/voice.ts), and only to the owner's machines, so this
answers that one route: POST /v1/audio/transcriptions, multipart with a `file` part. Only from the allowed Tailscale peers
(the Pi 4), only with `Authorization: Bearer <STT_SERVE_TOKEN>` (the brain's STT_API_KEY), a body up to MAX_BODY and
audio up to MAX_SECONDS. It hears with the agent's own engines (ear.transcribe: Whisper on the GPU, then Zipformer on the
CPU), so one model sits in GPU memory, not two. The words go only into the reply, never into the log.

    pc-agent/.env:  STT_SERVE=<PC tailscale IP>:8092  STT_SERVE_ALLOW=<Pi tailscale IP>  STT_SERVE_TOKEN=<long random>
"""
import email.parser
import email.policy
import errno
import hmac
import io
import json
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import numpy as np

import ear
from agent import RATE, SttError

PATH = "/v1/audio/transcriptions"
MAX_BODY = 2 * 1024 * 1024  # the brain sends at most 1 MiB of audio (voice.ts MAX_AUDIO_BYTES), plus the form around it
MAX_SECONDS = 65  # Telegram notes up to 60 s (telegram.ts MAX_VOICE_S), the dashboard's mic 15 s
TIMEOUT_S = 30  # a caller that stops sending mid-body frees its thread
RETRY_S = 10
IN_USE = {errno.EADDRINUSE, 10048}  # 10048: WSAEADDRINUSE
ANY = {"", "0.0.0.0", "::"}


def decode(data):
    """Whatever the browser or Telegram recorded (webm or ogg Opus, m4a, wav) -> int16 at 16 kHz, by PyAV (faster-whisper's)."""
    from faster_whisper.audio import decode_audio

    a = decode_audio(io.BytesIO(data), sampling_rate=RATE)
    return (np.clip(a, -1, 1) * 32767).astype(np.int16)


def audio_part(body, content_type):
    """The bytes of the `file` part of a multipart/form-data body, or None."""
    if not content_type.lower().startswith("multipart/form-data"):
        return None
    head = b"Content-Type: " + content_type.encode("latin-1") + b"\r\n\r\n"
    msg = email.parser.BytesParser(policy=email.policy.HTTP).parsebytes(head + body)
    if not msg.is_multipart():
        return None
    for part in msg.iter_parts():
        if part.get_param("name", header="content-disposition") == "file":
            return part.get_payload(decode=True)
    return None


def handler(engines, allow, token, log, decode=decode):
    bearer = f"Bearer {token}".encode()

    class Handler(BaseHTTPRequestHandler):
        timeout = TIMEOUT_S

        def log_message(self, *_):  # the default prints every request to stderr
            pass

        def reply(self, status, body):
            data = json.dumps(body).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(data)
            self.close_connection = True

        def refuse(self, status, why):
            log(f"[stt-server] refused {self.client_address[0]}: {status} {why}")
            self.reply(status, {"error": {"message": why}})

        def do_GET(self):
            self.refuse(405, "method")

        def do_POST(self):
            if self.client_address[0] not in allow:
                return self.refuse(403, "not an allowed peer")
            if self.path != PATH:
                return self.refuse(404, "path")
            if not hmac.compare_digest((self.headers.get("Authorization") or "").encode(), bearer):
                return self.refuse(401, "token")
            if self.headers.get("Transfer-Encoding"):
                return self.refuse(400, "chunked")  # no length to check before reading
            size = self.headers.get("Content-Length") or ""
            if not size.isdigit():
                return self.refuse(411, "no length")
            if int(size) > MAX_BODY:
                return self.refuse(413, "too big")
            data = audio_part(self.rfile.read(int(size)), self.headers.get("Content-Type") or "")
            if not data:
                return self.refuse(400, "no file part")
            try:
                audio = decode(data)
            except Exception as e:  # noqa: BLE001 - not audio, or a codec PyAV lacks
                return self.refuse(415, f"not audio ({type(e).__name__})")
            seconds = len(audio) / RATE
            if seconds > MAX_SECONDS:
                return self.refuse(413, f"{seconds:.0f} s of audio")
            try:
                text = ear.transcribe(audio, engines, log)
            except SttError as e:
                return self.refuse(503, str(e))  # no engine, or every one failed: the brain says it could not hear
            log(f"[stt-server] {seconds:.1f} s of audio from {self.client_address[0]}: {len(text)} chars")
            self.reply(200, {"text": text, "duration": round(seconds, 2), "language": "vi"})

    return Handler


def config(env):
    """(host, port, allow, token) from STT_SERVE*, or a reason it stays off. Never every address: Tailscale's only."""
    addr = (env.get("STT_SERVE") or "").strip()
    if not addr:
        return None, None
    host, _, port = addr.rpartition(":")
    allow = set((env.get("STT_SERVE_ALLOW") or "").split())
    token = (env.get("STT_SERVE_TOKEN") or "").strip()
    if host in ANY or not port.isdigit():
        return None, f"STT_SERVE={addr} must be <PC tailscale IP>:<port>, never every address"
    if not allow:
        return None, "STT_SERVE_ALLOW (the Pi's Tailscale IP) is empty"
    if len(token) < 16:
        return None, "STT_SERVE_TOKEN is missing or shorter than 16 characters"
    return (host, int(port), allow, token), None


def start(env, engines, log, retry_s=RETRY_S):
    """Serves in the background once the address can be bound (Tailscale may come up after sign-in). None when off."""
    c, why = config(env)
    if why:
        log(f"[stt-server] off: {why}")
    if not c:
        return None
    host, port, allow, token = c
    ready = threading.Event()
    box = {}

    def run():
        while True:
            try:
                box["server"] = ThreadingHTTPServer((host, port), handler(engines, allow, token, log))
                break
            except OSError as e:
                if e.errno in IN_USE:
                    log(f"[stt-server] {host}:{port} already in use: not serving")
                    return
                log(f"[stt-server] cannot listen on {host}:{port} yet ({e}), retry in {retry_s} s")
                time.sleep(retry_s)
        log(f"[stt-server] listening on {host}:{port} for {' '.join(sorted(allow))}")
        ready.set()
        box["server"].serve_forever()

    threading.Thread(target=run, daemon=True, name="stt-server").start()
    box["ready"] = ready
    return box
