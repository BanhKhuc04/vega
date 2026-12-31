"""The listening loop of pc-agent (brief 0009), free of hardware so it can be tested with fake audio.

Frames of 80 ms (1280 samples, 16 kHz, int16) go in through Agent.feed(). Nothing leaves the machine until the wake word
is heard: then the command is recorded until 0.7 s of silence, turned into words on this machine only (ear.transcribe:
the owner's voice never goes to a cloud AI), tagged with the owner's voice check when enrolled (brief 0023), sent as a command over MQTT,
and the answer is read aloud. For FOLLOW_UP_S after an answer the next sentence needs no wake word.
"""

import io
import json
import os
import queue
import re
import threading
import time
import unicodedata
import wave
from collections import deque
from dataclasses import dataclass
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

import numpy as np

RATE = 16000
FRAME = 1280  # 80 ms
FRAME_S = FRAME / RATE


@dataclass
class Config:
    """Everything pc-agent needs. On purpose no API key: speech to text runs on this PC (ear.py)."""

    mqtt_url: str = "mqtt://127.0.0.1:1883"
    mqtt_user: str = ""
    mqtt_pass: str = ""
    stt_url: str = "http://127.0.0.1:8091/voice/stt"  # the brain's (cloud) speech to text: bench_stt.py only
    tts_url: str = "http://127.0.0.1:5002/voice/tts"
    voice_local: str = ""  # a VieNeu-TTS preset voice on this PC ("Hải Đăng"); empty = Piper on the Pi only
    voice_robot: float = 0.6  # 0 = plain voice .. 1 = strong robot
    wake_model: str = "hey_jarvis"
    wake_threshold: float = 0.5
    vad_threshold: float = 0.5
    follow_up_s: float = 6.0
    hotkey: str = "ctrl+alt+m"
    end_silence_s: float = 0.7  # 0.5 cuts more of those who stop to think: lab.py --ends, 2026-12-31
    no_speech_s: float = 4.0  # after the wake word; 3 s left 31 % of wakes without a command (agent.log, 2026-12-24)
    # noise must not become a command: a follow-up needs this much uninterrupted speech, a command this much in all
    follow_start_s: float = 0.24
    min_speech_s: float = 0.4
    max_command_s: float = 20.0  # with the pauses of someone thinking aloud
    hum_after_s: float = 2.0  # no answer this long after the owner stopped talking: "Để em xem"
    # barge-in: while VEGAS speaks, "Hey VEGAS" stops it and listens, and so does the owner talking over it once VEGAS's own
    # voice is taken out of the mic (echo.py); without that the speech detector takes VEGAS for the owner
    barge_in: bool = True
    barge_threshold: float = 0.0

    @classmethod
    def from_env(cls, env=None):
        env = os.environ if env is None else env
        c = cls()
        num = lambda k, d: float(env[k]) if env.get(k, "").strip() else d  # noqa: E731
        return cls(
            mqtt_url=env.get("MQTT_URL") or c.mqtt_url,
            mqtt_user=env.get("MQTT_USER", ""),
            mqtt_pass=env.get("MQTT_PASS", ""),
            stt_url=env.get("VEGA_STT_URL") or c.stt_url,
            tts_url=env["VEGA_TTS_URL"] if "VEGA_TTS_URL" in env else c.tts_url,  # empty = do not read aloud
            voice_local=env.get("VOICE_LOCAL", "").strip(),
            voice_robot=num("VOICE_ROBOT", c.voice_robot),
            wake_model=env.get("WAKE_MODEL") or c.wake_model,
            wake_threshold=num("WAKE_THRESHOLD", c.wake_threshold),
            follow_up_s=num("FOLLOW_UP_S", c.follow_up_s),
            barge_in=env.get("BARGE_IN", "1").strip() not in ("0", "false", "no", "off"),
            barge_threshold=num("BARGE_THRESHOLD", c.barge_threshold),
            hotkey=env.get("HOTKEY", c.hotkey),
        )


def load_env_file(path, env):
    """KEY=value lines into `env` (never overriding what is already set). No dependency for a dozen lines."""
    if not os.path.exists(path):
        return
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                env.setdefault(k.strip(), v.strip())


def to_wav(frames):
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes(b"".join(f.tobytes() for f in frames))
    return buf.getvalue()


class SttError(Exception):
    def __init__(self, code):
        super().__init__(code)
        self.code = code


# what VEGA says when hearing failed (read aloud if possible, always logged): never silent
PROBLEM = {
    "off": "Chưa bật nhận dạng giọng nói: bộ não chưa có STT_API_KEY.",
    "budget": "Hết ngân sách AI hôm nay, mai em nghe tiếp nhé sếp.",
    "minutes": "Hết phút nghe giọng nói của hôm nay.",
    "offline": "Mất mạng, chưa nghe được.",
    "provider": "Dịch vụ nhận dạng không trả lời, thử lại sau nhé.",
    "unreachable": "Không nối được tới bộ não.",
    # one brain command may take minutes (6 AI turns, a queue): it may still act, so the owner must not say it again (finding 100)
    "no_answer": "Bộ não chưa trả lời, có thể vẫn đang làm. Đừng nhắc lại, kết quả sẽ hiện trên màn hình.",
    # the command never left this PC (MQTT down): nothing can run it, so saying it again is safe (finding 107)
    "not_sent": "Chưa gửi được tới bộ não, sếp nói lại sau nhé.",
    # speech to text runs on this PC only (ear.transcribe): when it fails nothing is sent to the cloud instead
    "unheard": "Em chưa nghe được, sếp nói lại giúp em nhé.",
    "no_stt": "Máy này chưa cài bộ nghe giọng nói nên em chưa nghe được sếp.",
}


def post_stt(url, wav, timeout=30):
    """POST the WAV to the brain; the words, or SttError with the brain's code."""
    req = Request(url, data=wav, method="POST", headers={"content-type": "audio/wav"})
    try:
        with urlopen(req, timeout=timeout) as r:
            return str(json.loads(r.read()).get("text", "")).strip()
    except HTTPError as e:
        with e:
            try:
                code = json.loads(e.read()).get("error")
            except ValueError:
                code = None
        raise SttError(code if code in PROBLEM else "provider") from None
    except (URLError, OSError):
        raise SttError("unreachable") from None


def get_tts(url, text, lang, timeout=30):
    """WAV bytes from vega-voice, or None when it is not there. Read by Piper on the Pi (`local`): the answer may be private,
    and the natural voice is a cloud's (and an MP3, which play_wav cannot open)."""
    try:
        with urlopen(f"{url}?{urlencode({'text': text[:500], 'lang': lang, 'local': 1})}", timeout=timeout) as r:
            return r.read() if r.headers.get("content-type", "").startswith("audio/") else None
    except (URLError, OSError):
        return None


class Robot:
    """Robot colour, chunk by chunk (streamed audio): metallic comb echoes, a low ring-modulation buzz ("rè rè") and a
    little saturation for grit. amount 0 = the plain voice, 1 = strong."""

    TAPS = ((0.007, 0.35), (0.013, 0.25), (0.045, 0.12))  # (delay s, gain): short = metallic, 45 ms = room, never an echo
    BUZZ_HZ = 70

    def __init__(self, rate, amount=0.6):
        self.rate, self.a = rate, min(1.0, max(0.0, float(amount)))
        self.taps = [(int(rate * s), g * self.a) for s, g in self.TAPS]
        self.hist = np.zeros(max(d for d, _ in self.taps), np.float32)
        self.done = 0  # samples so far: the buzz keeps its phase across chunks

    def __call__(self, x):
        x = x.astype(np.float32)
        if not self.a:
            return x
        buf = np.concatenate([self.hist, x])
        n, y = len(self.hist), x.copy()
        for d, g in self.taps:
            y += g * buf[n - d : len(buf) - d]
        self.hist = buf[-n:]
        t = (self.done + np.arange(len(x))) / self.rate
        self.done += len(x)
        m = 0.5 * self.a
        y *= (1 - m) + m * np.sin(2 * np.pi * self.BUZZ_HZ * t)
        drive = 1 + 1.5 * self.a
        y /= 1 + sum(g for _, g in self.taps)  # a fixed level: a streamed peak is not known in advance
        return (np.tanh(drive * y) / np.tanh(drive)).astype(np.float32)


VI = set("àáảãạăằắẳẵặâầấẩẫậđèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵ")


# ends the conversation: back to needing the wake word right after the answer
BYE = re.compile(r"\b(tạm biệt|bye|goodbye|good night|chúc ngủ ngon|thôi nhé|dừng lại|stop listening)\b", re.I)
# a whole sentence that only means "stop": nothing goes to the brain, back to idle. Only the whole sentence, so "tắt đèn thôi"
# stays a command. Vietnamese speech to text writes these as "Thôi.", "Thôi, dừng lại.", "Dừng!", "Thôi được rồi."
STOP = re.compile(r"^\W*(?:(?:ok|thôi|vậy)\W+)*(?:thôi|dừng|dừng lại|ngừng|ngừng lại|im|im đi|đủ rồi|được rồi|không cần nữa|stop|"
                  r"cancel|that'?s all)(?:\W+(?:đi|nhé|nha|ạ|lại|nào|đã|được rồi|vegas))*\W*$", re.I)
# the owner's voice for the voice check (enrol.py): a whole sentence, answered on this PC, never sent to the brain
VOICE_ACT = re.compile(r"^\W*(?:(?:em|vegas|hãy|giúp|cho)\W+)*(?:(?P<enrol>(?:thu|ghi|đăng ký|học|nhớ)(?: lại)?(?: âm)?)|(?P<forget>(?:xoá|xóa|quên|bỏ)(?: hết)?))"
                       r" giọng(?: nói)?(?: của)? (?:tôi|sếp|anh|chị|mình|tao)(?:\W+(?:đi|nhé|nha|ạ|lại|giúp tôi|vegas|em))*\W*$", re.I)
# the wake word said again (the owner did not know VEGAS was still listening): speech to text writes "Hey VEGAS" as "Hoi Vegas!",
# "Hai Vegas.", "Ê Vê-ga"... Cut from the start of a sentence; alone, it means "listen", not a question
WAKE_AGAIN = re.compile(r"^\W*(?:(?:hey|hây|hê|hi|hai|hoi|ê|ơi|này|ok)\W+)?v[eê]\W?ga(?:s|x|z)?\b\W*", re.I)

# what Zipformer makes of "Hey VEGAS" said once more, and VEGAS's own "Để em xem" under the owner's next words
HEY = re.compile(r"^\W*(?:hey|hây|hê|ê|này|ơi)\W*$", re.I)
HUM = re.compile(r"\W*\b(?:để em xem|chờ em chút ạ|em xem ngay đây)\b\W*", re.I)


def cards_of(r):
    """The answer's parts with the page each speaks of (contract v33 `show`), in the order they are read, or None: then it is
    only read, as before. Checked again here: these words and links come from the web."""
    try:
        pages = {s["n"]: s for s in r.get("sources") or []}
        cards = []
        for p in r.get("show") or []:
            page = pages.pop(p["n"])  # each once: the page keys its cards by it
            card = {"n": p["n"], "title": page["title"], "url": page["url"], "say": p["say"]}
            if not all(isinstance(v, str) and v.strip() for v in (card["title"], card["url"], card["say"])) or not card["url"].startswith("https://"):
                return None
            if re.fullmatch(r"/show/[\w-]{8,64}", str(page.get("image")), re.ASCII):
                card["image"] = page["image"]
            cards.append(card)
    except (KeyError, TypeError, AttributeError):
        return None
    return cards if 1 <= len(cards) <= 4 and sum(len(c["say"]) for c in cards) <= 300 else None


def lang_of(text):
    return "vi" if any(c in VI for c in text.lower()) else "en"


# talking over VEGAS: speech in this many of the last frames, and so loud after echo.py (measured with VEGAS's voice on the monitor's
# speakers: 0 false stops in 9 answers, 13 to 18 of 18 owners found within 1 s, from quiet to loud)
OVER_NEED, OVER_OF, OVER_LEVEL = 7, 10, 120
OVER_KEEP = 16  # frames before that: the owner's first words


def own_words(text, reply):
    """What was heard over VEGAS is VEGAS itself: nearly every word of it is in what was being read."""
    words = lambda s: re.findall(r"\w+", unicodedata.normalize("NFC", s).lower())  # noqa: E731
    said, read = words(text), set(words(reply))
    return bool(said) and sum(w in read for w in said) >= 0.7 * len(said)


SAME_VOICE = 0.35  # who goes on while VEGAS thinks is at least this loud, beside the sentence before
STILL_TALKS = 0.35  # the same within a sentence: what is quieter is the TV, or the owner's voice falling away
LAST_WORD, AFTER_IT = 0.25, 4  # with a TV talking on, speech to text gets the sentence up to its last frame this loud and 0.3 s more


def loudest(frames):
    return max((float(np.sqrt(np.mean(np.square(f, dtype=np.float32)))) for f in frames), default=0.0)


class Agent:
    """
    idle      waiting for the wake word (nothing is sent anywhere)
    listening recording a command until silence
    follow    after an answer: a sentence without the wake word starts a command (published as "follow")
    busy      transcribing, asking, speaking. The owner is heard all the same (brief 0054): who goes on before the words
              went to the brain has one sentence, not two (`resume`); who says something else while VEGAS thinks gets that
              answered instead; who talks over VEGAS stops it (`over`: with VEGAS's own voice taken out, echo.py)
    `hush()` cuts the voice short. stop() (a click on the orb, "thôi") ends it all: no speech, no follow-up, idle.
    """

    def __init__(self, cfg, *, wake, wake_reset, vad, stt, ask, speak, beep, state, log=print, run=None, who=None, hush=None, hum=None, voice=None, show=None, read=None, panels=None, by_panel=None, playing=None, recorder=None, echo=None, vad_over=None, wake_over=None, drop=None, again=None):
        self.cfg = cfg
        self.who = who  # audio -> ("owner" | "unknown", score); None = no voiceprint, commands go untagged
        self.voice = voice  # enrol.Voice: records and forgets the owner's voice; None = not on this machine
        self.show = show  # (id, cards) -> at(i) of the window that shows them, or None when it may not show now (desktop.AppWindow.show)
        self.panels = panels or (lambda text, who: None)  # -> what to say back when it is about the panels on this PC, else None
        self.drop = drop or (lambda: None)  # ends the wait for the answer, which may still be had with again()
        self.again = again or (lambda: None)
        self.by_panel = by_panel or (lambda cid, speak: None)  # how an answer that came with a panel is read (desktop.AppWindow.by_panel)
        self.read = read or (lambda stopped: None)  # the answer is read, or the owner stopped it: a page may be waiting for that
        self.tap = None  # a queue while listen() records: it gets the frames, nothing else does
        self.wake, self.wake_reset, self.vad = wake, wake_reset, vad
        self.stt, self.ask, self.speak, self.beep, self.publish = stt, ask, speak, beep, state
        self.log = log
        self.hush = hush or (lambda: None)
        self.hum = hum  # starts "Để em xem" and returns at once, False when it cannot; None = never said
        self.hum_lock = threading.Lock()  # it never starts after the answer came or the owner said stop
        self.waiting = False  # the brain has the question: is the owner still talking?
        self.cancelled = self.barged = self.speaking = False
        self.barge_best = 0.0  # the wake word's best score while VEGAS spoke, for the log: is barge-in close?
        self.playing = playing or (lambda: False)  # another program makes a sound: a singer is not the owner (duck.py)
        self.recorder = recorder or (lambda: "")  # the program that has the microphone too: the owner is on a call (duck.py)
        self.echo, self.vad_over = echo, vad_over  # echo.Echo and a speech detector of its own; None: only the wake word stops VEGAS
        self.wake_over = wake_over  # the wake word on the raw microphone: a second (score, reset), it remembers what it heard
        self.over_last, self.over_hits = deque(maxlen=OVER_KEEP), deque(maxlen=OVER_OF)
        self.cut = None  # what the owner said over VEGAS so far
        self.lock = threading.RLock()  # the mic's thread and the answer's hand the microphone to each other
        self.hears = self.going = False  # busy and not yet speaking: what comes in is kept; the owner went on
        self.talks = False  # and talks right now: the orb shows it is heard, not that VEGAS thinks
        self.said, self.more, self.more_from = [], [], 0
        self.deaf_until = 0.0  # "Để em xem" is VEGAS, not the owner
        self.held = None  # the answer to the sentence before, should what came after it be no words
        self.reply = ""  # what is being read
        self.follow = False  # the sentence came without the wake word: the brain says whether it was meant for VEGAS (v36)
        self.run = run or (lambda fn: threading.Thread(target=fn, daemon=True).start())
        self.mode = "idle"
        self.pre = deque(maxlen=4)  # 320 ms before speech starts in the follow window, so the first word is not cut
        self.frames = []
        self.heard = False
        self.silent = 0
        self.count = 0
        self.speech = 0  # speech frames in the command being recorded
        self.run_len = 0  # uninterrupted speech frames in the follow window
        self.answered = 0
        self.marks = []  # of this turn: the owner's last word, the silence after it over, the words known, the answer there, the voice heard
        self.vad_best = 0.0  # the highest VAD score since listening started (logged when no speech came)

    def frames_for(self, seconds):
        return max(1, round(seconds / FRAME_S))

    def feed(self, frame):
        with self.lock:
            self._feed(frame)

    def _feed(self, frame):
        if self.mode == "busy":
            tap = self.tap
            if tap:
                return tap.put(frame)
            if self.hears:
                self.go_on(frame)
            if self.speaking and self.cfg.barge_in and not self.barged:
                score = self.wake(frame)
                self.barge_best = max(self.barge_best, score)
                if score >= max(self.cfg.wake_threshold, self.cfg.barge_threshold):
                    self.log(f"[agent] wake word while speaking ({score:.2f}): stops and listens")
                    self.barged = True
                    self.hush()
            return
        if self.mode == "idle":
            self.called(self.wake(frame))
            return
        level = self.vad(frame)
        speech = level >= self.cfg.vad_threshold
        self.vad_best = max(self.vad_best, level)
        self.count += 1
        if self.mode == "follow":
            self.pre.append(frame)
            self.run_len = self.run_len + 1 if speech else 0
            if self.run_len >= self.frames_for(self.cfg.follow_start_s) and self.playing():
                self.log("[agent] the PC plays something: it takes the wake word")
                self.to_idle()
            elif self.run_len >= self.frames_for(self.cfg.follow_start_s) and self.on_call():  # it began after the answer
                self.to_idle()
            elif self.run_len >= self.frames_for(self.cfg.follow_start_s):
                self.log("[agent] follow-up speech")
                self.frames, ran = list(self.pre), self.run_len
                self.start(heard=True, keep=True)  # resets run_len
                self.speech, self.follow = ran, True
            elif self.count >= self.frames_for(self.cfg.follow_up_s):
                self.to_idle()
            return
        self.frames.append(frame)
        if speech:
            self.heard, self.last = True, len(self.frames)
            self.speech += 1
            self.top = max(self.top, loudest([frame]))
        if speech and loudest([frame]) >= STILL_TALKS * self.top:
            self.silent = 0
        elif self.heard:  # a TV talks on after the owner: its words do not keep the sentence open, it only ends a little later
            self.silent += 0.7 if speech else 1
        if self.heard and self.silent >= self.frames_for(self.cfg.end_silence_s) or self.count >= self.frames_for(self.cfg.max_command_s):
            self.finish()
        elif not self.heard and self.count >= self.frames_for(self.cfg.no_speech_s):
            # the best VAD score tells a quiet owner (just under the threshold: the mic) from no one speaking (near 0)
            self.log(f"[agent] wake word but no speech (best VAD {self.vad_best:.2f}): nothing sent")
            self.to_idle()

    def called(self, score):
        if score >= self.cfg.wake_threshold:
            self.log(f"[agent] wake word ({score:.2f})")
            self.wake_reset()  # its score stays high for a while: do not trigger twice
            self.wake_over and self.wake_over[1]()
            self.start(heard=False)  # shown before the beep, which takes 120 ms
            self.beep("wake")

    def start(self, heard, keep=False):
        if not keep:
            self.frames = []
        if not heard:
            self.follow = False  # the wake word was said
        self.mode, self.heard, self.silent, self.count, self.speech, self.run_len, self.vad_best = "listening", heard, 0, 0, 0, 0, 0.0
        self.top, self.last = loudest(self.frames), 0  # the loudest word so far; the last frame with speech
        self.publish("listening")

    def go_on(self, frame):
        """The mic from the end of a sentence until VEGAS speaks. Someone far quieter than the sentence is not who asked: the TV, a call."""
        speech = self.vad(frame) >= self.cfg.vad_threshold
        self.silent = 0 if speech else self.silent + 1
        self.more.append(frame)
        self.run_len = self.run_len + 1 if speech and time.monotonic() >= self.deaf_until else 0
        if not self.going and self.run_len >= self.frames_for(self.cfg.follow_start_s) and loudest(self.more[-self.run_len :]) >= SAME_VOICE * loudest(self.said):
            self.going, self.more_from = True, max(0, len(self.more) - self.run_len - self.pre.maxlen)
        talks = self.going and self.silent < self.frames_for(self.cfg.end_silence_s)
        if talks != self.talks:
            self.talks = talks
            self.publish("listening" if talks else "thinking")
            if not talks and self.waiting:
                self.drop()  # a new sentence is complete: the answer to the one before is not waited for

    def resume(self, whole):
        """Back to listening when the owner went on meanwhile: to the `whole` sentence, or only what came after it."""
        with self.lock:
            if not self.going or self.cancelled or whole and len(self.said) >= self.frames_for(self.cfg.max_command_s):
                return False
            if self.playing():
                self.going = False
                return False
            self.log("[agent] the owner goes on: listening" + ("" if whole else ", the answer waits"))
            frames, silent = self.said + self.more if whole else self.more[self.more_from :], self.silent
            self.start(heard=True)
            self.frames, self.count, self.silent, self.speech = frames, len(frames), silent, max(1, len(frames) - silent)
            self.top = loudest(frames)
            self.hears = self.going = False
            return True

    def over(self, raw_frame):
        """The raw microphone (no driver in between, see echo.py) while VEGAS speaks: the owner talking over it stops it.
        While nothing goes on, the wake word a second time: the driver's filter often cuts "Hey" off (17 of 28 calls heard, 22 with both)."""
        if self.wake_over and self.mode == "idle":
            with self.lock:
                if self.mode == "idle":
                    self.called(self.wake_over[0](raw_frame))
            return
        if not (self.speaking and self.echo and self.cfg.barge_in):
            return
        clean = self.echo.clean(raw_frame)
        if clean is None:
            return
        if self.cut is not None:
            self.cut.append(clean)
            return
        self.over_last.append(clean)
        loud, all_of_it = (float(np.sqrt(np.mean(np.square(f, dtype=np.float32)))) for f in (clean, raw_frame))
        speech = self.vad_over(clean)
        # sure of the speech, or half sure while most of what the microphone hears is not VEGAS
        self.over_hits.append(speech >= self.cfg.vad_threshold and loud > OVER_LEVEL or speech >= 0.2 and loud > max(300, 0.4 * all_of_it))
        if sum(self.over_hits) >= OVER_NEED and not self.barged and not self.playing():
            self.log("[agent] the owner talks over VEGAS: stops and listens")
            self.cut, self.barged = list(self.over_last), True
            self.hush()

    def on_call(self):
        """Another program has the microphone: what is said is for the call, unless the wake word comes first."""
        name = self.recorder()
        if name:
            self.log(f"[agent] {name} uses the microphone: it takes the wake word")
        return bool(name)

    def to_idle(self):
        self.mode, self.frames, self.run_len = "idle", [], 0
        self.pre.clear()
        self.publish("idle")

    def finish(self):
        if self.speech < self.frames_for(self.cfg.min_speech_s) and not self.held:
            if self.count < self.frames_for(self.cfg.no_speech_s):
                # the tail of "Hey VEGAS", a click of the tongue: the owner is still to speak
                self.frames, self.heard, self.silent, self.speech, self.top = self.frames[-self.pre.maxlen :], False, 0, 0, 0.0
                return
            self.log(f"[agent] only {self.speech * FRAME_S:.2f} s of speech (noise?): nothing sent")
            return self.to_idle()
        frames, self.frames = self.frames, []
        self.said, self.more, self.run_len, self.hears, self.going, self.talks = frames, [], 0, True, False, False
        self.mode, self.cancelled, self.barged = "busy", False, False
        now = time.monotonic()
        self.ended = now - self.silent * FRAME_S  # when the owner stopped talking
        self.marks = [self.ended, now]
        self.publish("thinking")
        end = next((i for i in range(len(frames), 0, -1) if loudest([frames[i - 1]]) >= LAST_WORD * self.top), len(frames))
        end += AFTER_IT  # a TV talks on after it: its words are not the owner's. After silence nothing is cut, Whisper hears worse without it
        said = frames[:end] if self.last > end else frames
        self.run(lambda: self.handle(said))

    def sounds(self, delay=0.0):
        """The voice goes to the speakers, to be heard `delay` s later: how long the owner waited is known with its first sound."""
        if self.speaking and len(self.marks) == 4:
            self.marks.append(time.monotonic() + delay)

    def type(self, text, shown=None):
        """A question typed on the floating orb: the spoken path from the brain on (no hearing, no voice check, no
        follow-up listening). `shown(text)` gets the answer, or the problem, before it is read aloud. False while busy."""
        text = text.strip()[:500]
        if not text or self.mode == "busy":
            return False
        self.frames, self.mode, self.cancelled, self.barged = [], "busy", False, False
        self.publish("thinking")
        self.run(lambda: self.handle(None, text, shown))
        return True

    def say(self, text):
        """What the brain says on its own (remind.py). False while anything goes on: never over the owner or an answer."""
        with self.lock:
            if self.mode != "idle":
                return False
            self.frames, self.mode, self.cancelled, self.barged = [], "busy", False, False
        self.run(lambda: self.handle(None, text, own=True))
        return True

    def enrol(self):
        """The app's button: records the owner's voice, sentence by sentence. False while busy."""
        if not self.voice or self.mode == "busy":
            return False
        self.frames, self.mode, self.cancelled, self.barged = [], "busy", False, False
        self.run(lambda: self.handle(None, enrol=True))
        return True

    def listen(self, wait_s, max_s=12.0):
        """One sentence from the microphone while busy (enrol.py), in the caller's thread: (audio, seconds of speech, the best
        VAD score). No audio (None) when nobody spoke for `wait_s`. OSError when the microphone gives nothing."""
        q = self.tap = queue.Queue()
        frames, speech, silent, best = [], 0, 0, 0.0
        self.publish("listening")
        try:
            while not self.cancelled and len(frames) < self.frames_for(max_s if speech else wait_s) and silent < self.frames_for(self.cfg.end_silence_s):
                try:
                    frames.append(q.get(timeout=2))
                except queue.Empty:
                    raise OSError("no audio from the microphone") from None
                level = self.vad(frames[-1])
                best = max(best, level)
                if level >= self.cfg.vad_threshold:
                    speech, silent = speech + 1, 0
                elif speech:
                    silent += 1
        finally:
            self.tap = None
        return np.concatenate(frames) if speech and not self.cancelled else None, speech * FRAME_S, best

    def stop(self):
        """The owner's stop, from any thread (a click on the orb, its menu): the voice stops, no follow-up, back to idle.
        An answer still on its way is not read. False when there was nothing to stop."""
        if self.mode == "idle":
            return False
        self.log(f"[agent] stopped by the owner ({self.mode})")
        if self.mode == "busy":
            with self.hum_lock:
                self.cancelled = True  # handle() ends in idle
            if self.waiting:
                self.drop()  # now, not when the answer comes
            self.hush()
        else:
            self.wake_reset()
            self.to_idle()
        return True

    def handle(self, frames, typed=None, shown=None, enrol=False, own=False):
        answered, at, on = False, None, False  # on: listening again already
        marks = self.marks if frames else []
        held, self.held = self.held, None
        over, self.cut = self.cut is not None, None
        try:
            if enrol:
                return self.voice.enrol(self)
            act = typed is not None and not own and self.voice and VOICE_ACT.match(unicodedata.normalize("NFC", typed))
            if act:
                return self.voice.enrol(self) if act["enrol"] else self.voice.forget(self)
            if typed is None:
                audio = np.concatenate(frames)
                self.log(f"[agent] {len(frames) * FRAME_S:.1f} s of audio to speech to text")
                text = self.stt(audio)
                marks.append(time.monotonic())
                if not held and self.resume(whole=True):  # a pause for breath is not the end of the sentence
                    on = True
                    return
                if over and own_words(text, self.reply):
                    self.log("[agent] that was VEGAS itself: nothing sent")
                    text = ""
                if not text and not held:
                    self.log("[agent] heard nothing")
                    return
                self.log(f"[agent] heard: {len(text)} chars")  # never the words (finding 77): a private sentence stays off disk
                if held and not text:
                    self.log("[agent] no words: the answer from before")
                if STOP.match(text):
                    self.log("[agent] the owner said stop: nothing sent")
                    return
                text = HUM.sub(" ", text)
                if WAKE_AGAIN.match(text):
                    self.follow = False
                text = HEY.sub("", WAKE_AGAIN.sub("", text, count=1)).strip()
                if not text and not held:
                    self.log("[agent] the wake word again: listening")
                    self.barged = True  # listen once more, as after a barge-in
                    return
                who = self.speaker(audio) if text else None
                act = self.voice and VOICE_ACT.match(unicodedata.normalize("NFC", text))
                if act and who == "unknown":  # or a guest could take the owner's place
                    self.log("[agent] a stranger asked to change the owner's voice: refused")
                    return self.speak("Em chưa nhận ra giọng sếp nên chưa làm. Sếp bấm nút trong Cài đặt, phần Giọng nói nhé.")
                if act:
                    return self.voice.enrol(self) if act["enrol"] else self.voice.forget(self)
            else:
                text, who = typed, None
            here = self.panels(text, who) if text and not own else None
            if here is not None:
                self.hears = False
                self.log("[agent] about the panels on this PC: nothing sent")
                if here and shown:
                    shown(here)
                return self.speak(here)
            r = {"speak": text} if own else held if not text else self.ask(text, who) if typed is not None else self.ask_aloud(text, who) if self.hum else self.ask_voice(text, who)
            while True:
                if self.cancelled:
                    return
                if r is not None and self.resume(whole=False):
                    self.held, on = r, True
                    return
                if not (r and r.get("later")):
                    break
                self.waiting = True  # that was no new sentence after all: the answer is still to come
                try:
                    r = self.again()
                finally:
                    self.waiting = False
            self.hears = False
            marks.append(time.monotonic())
            if r is None:
                return self.say_problem("no_answer", shown)
            if r.get("ignored"):
                return self.log("[agent] that was said to someone else: no answer")
            reply = r.get("speak") or r.get("result") or ""
            cards = cards_of(r) if self.show else None
            at = self.show(r.get("id"), cards) if cards else None
            says = [c["say"] for c in cards] if at else None
            gist = None if at else self.by_panel(r.get("id"), reply)
            if gist is False:
                reply = r.get("result") or reply
            if shown and not at:  # the cards stand where the orb's answer would
                shown(reply)
            if gist:
                says, at = gist
            self.publish("speaking")
            if self.echo:
                self.echo.start()
            self.over_last.clear()
            self.over_hits.clear()
            self.reply = " ".join(says) if says else reply
            self.speaking, self.barge_best = True, 0.0
            try:
                if at:
                    self.speak(reply, says, at)
                else:
                    self.speak(reply)
            finally:
                self.speaking = False
            if at and not self.cancelled and not self.barged:
                at(len(says))  # all read: they stand a while, to be opened
                at = None
            if self.cfg.barge_in and not self.barged:
                self.log(f"[agent] wake word while speaking: best {self.barge_best:.2f}")
            answered = typed is None and not BYE.search(text) and not self.cancelled
            self.answered += 1
        except SttError as e:
            self.say_problem(e.code, shown)
        except Exception as e:  # noqa: BLE001 - the loop must survive anything a request throws
            self.log(f"[agent] failed: {e}")
            if shown:
                shown(PROBLEM["provider"])
            self.beep("error")
        finally:
            if at:
                at(None)  # cut short: the pictures go with the voice
            if len(marks) > 3:
                steps = zip(("silence", "hearing", "brain", "voice"), marks, marks[1:])
                self.log("[agent] times: " + ", ".join(f"{name} {b - a:.2f} s" for name, a, b in steps) + f", in all {marks[-1] - marks[0]:.2f} s")
            self.read(self.cancelled or self.barged)
            self.wake_reset()
            if on:
                return
            self.hears = False
            if self.cut and not self.cancelled:  # talked over: the sentence is on its way already
                with self.lock:
                    self.start(heard=True)
                    self.frames, self.count, self.speech = list(self.cut), len(self.cut), len(self.cut)
                    self.follow = True
                    self.top = loudest(self.cut)
            elif self.barged and not self.cancelled:
                self.beep("wake")
                self.start(heard=False)
            elif answered and not self.on_call() and not self.cancelled:  # a stop can land between the end of the voice and here
                self.mode, self.count, self.run_len = "follow", 0, 0
                self.pre.clear()
                self.publish("follow")
            else:
                self.to_idle()

    def ask_voice(self, text, who):
        return self.ask(text, who, follow=True) if self.follow else self.ask(text, who)

    def ask_aloud(self, text, who):
        """ask(), with "Để em xem" once when the answer takes long. The microphone is not listened to meanwhile (busy), so
        it is never a command; what is left of it is cut when the answer comes, which is not delayed."""
        done, hummed = threading.Event(), []

        def wait():
            # a slow hearing used the time up: still a moment for a quick answer, or it would be cut at its first word
            # and one that may be meant for someone else is first judged: "Để em xem" to them would be an answer
            after = self.cfg.hum_after_s + (1.5 if self.follow else 0)
            if done.wait(max(self.cfg.hum_after_s / 4, self.ended + after - time.monotonic())):
                return
            while self.silent < self.frames_for(self.cfg.end_silence_s):  # the owner is talking again
                if done.wait(FRAME_S):
                    return
            with self.hum_lock:
                if done.is_set() or self.cancelled:
                    return
                try:
                    if s := self.hum():
                        self.deaf_until = time.monotonic() + s + 0.6  # the speakers are up to that much behind
                        hummed.append(1)
                        self.log("[agent] no answer yet: said so")
                except Exception as e:  # noqa: BLE001 - the answer is what matters
                    self.log(f"[agent] could not say it is still thinking: {e}")

        self.waiting = True
        threading.Thread(target=wait, daemon=True).start()
        try:
            return self.ask_voice(text, who)
        finally:
            self.waiting = False
            with self.hum_lock:
                done.set()
            if hummed:
                self.hush()

    def speaker(self, audio):
        """The voice check, or None when not enrolled. A failing check counts as a stranger: the brain then refuses actions."""
        if not self.who:
            return None
        try:
            who, score = self.who(audio)
        except Exception as e:  # noqa: BLE001
            self.log(f"[agent] voice check failed ({e}): unknown")
            return "unknown"
        self.log(f"[agent] voice: {who} ({score:.2f})")
        return who

    def say_problem(self, code, shown=None):
        self.hears = False
        msg = PROBLEM.get(code, PROBLEM["provider"])
        self.log(f"[agent] {code}: {msg}")
        if shown:
            shown(msg)
        self.beep("error")
        self.speak(msg)
