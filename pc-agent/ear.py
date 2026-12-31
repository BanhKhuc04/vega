"""Offline hearing for pc-agent (brief 0023): Vietnamese speech to text, the owner's voice, sound events.

Models from k2-fsa sherpa-onnx, run on the CPU from RAM: no audio is ever written to disk (0012 R7). Each loader returns
None when its model is not in models/ (or sherpa-onnx is not installed); the agent then works as before: speech to text
through the brain, no voice check, no sound events. The logic below the loaders is free of models, so it is tested with
fake scores (test_ear.py).
"""

import difflib
import glob
import hashlib
import json
import math
import os
import re
import sys
import threading
import unicodedata
from concurrent.futures import ThreadPoolExecutor
import time
from collections import deque
from urllib.request import urlopen

import numpy as np

from agent import FRAME, RATE, SttError

HERE = os.path.dirname(os.path.abspath(__file__))
MODELS = os.path.join(HERE, "models")
WHISPER_DIR = os.path.join(MODELS, "whisper")  # faster-whisper large-v3-turbo (CTranslate2), run on the GPU
STT_DIR = os.path.join(MODELS, "stt-vi")  # a sherpa-onnx-zipformer-vi-*-int8 folder: encoder/decoder/joiner .onnx, tokens.txt
SPEAKER_MODEL = os.path.join(MODELS, "speaker.onnx")  # 3D-Speaker CAM++
SPEAKER_URL = "https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx"
SPEAKER_SHA = "53cab20ba8f2eb2f6e2d89ecc18e88ef3222169b61b4419cbc13666744a4574b"
VOICEPRINT = os.path.join(MODELS, "owner_voice.json")  # written by enrol.py: a voiceprint, not audio
CED_DIR = os.path.join(MODELS, "ced-tiny")  # model.int8.onnx, class_labels_indices.csv

# --- speech to text (M12) ---

# words to spell right, the brain's STT_PROMPT (brain/src/config.ts): it halves Whisper's word errors (docs/stt-local.md)
PROMPT = "Vegas ơi, mấy giờ rồi? Đun nước, bật đèn phòng khách, tắt quạt. Phòng ngủ mấy độ, độ ẩm, CO2. Nhắc tôi 3 giờ chiều. Lịch hôm nay, mail mới, hạn nộp, chi tiêu. Sao fail? Nghiên cứu, tập trung 25 phút."


CLIPPED = 32000  # of 32767: a sample this high was most likely cut off by the mic's gain
HEARING = threading.Lock()  # the wake word's command and the brain's (stt_server.py) share one model on one GPU


SECOND = ThreadPoolExecutor(1, "ear")


def transcribe(audio, engines, log=print):
    """Words for `audio` (int16, 16 kHz) from the first engine on this PC that answers. Never the cloud: the owner's voice
    is the owner's data (CLAUDE.md), so when every engine fails VEGAS says it could not hear (SttError), and when none is
    installed it says so too."""
    with HEARING:
        return _transcribe(audio, engines, log)


def _transcribe(audio, engines, log):
    for name, stt in engines:
        t = time.perf_counter()
        second = name == "whisper" and next((e for n, e in engines if n == "zipformer"), None)
        also = second and SECOND.submit(second, audio)  # at the same time: one on the card, one on the CPU
        try:
            text = stt(audio)
        except Exception as e:  # noqa: BLE001 - a GPU taken by a game, a missing DLL: the next engine tries
            log(f"[ear] {name} speech to text failed: {type(e).__name__} {e}")
            continue
        if also:
            try:
                text, name = pick(text, getattr(stt, "dropped", ""), also.result())
            except Exception as e:  # noqa: BLE001 - Whisper's words are there
                log(f"[ear] zipformer speech to text failed: {type(e).__name__} {e}")
        log(f"[ear] {name} speech to text (on this PC) {time.perf_counter() - t:.2f} s for {len(audio) / RATE:.1f} s: {len(text)} chars, {level(audio)}")
        return text
    raise SttError("unheard" if engines else "no_stt")


RESTING = []  # the engines off the graphics card while a game runs


def make_room(engines, log=print):
    """A game needs the graphics card: the engines on it leave, the ones on the CPU hear. Without one of those they stay: a
    deaf VEGAS is worse. `engines` is changed in place, stt_server.py hears with the same list."""
    with HEARING:  # not in the middle of a sentence
        on_card = [e for e in engines if hasattr(e[1], "gpu")]
        if not on_card or len(on_card) == len(engines):
            return
        for e in on_card:
            e[1].gpu.unload_model()
            engines.remove(e)
            RESTING.append(e)
            log(f"[ear] {e[0]} left the graphics card: {engines[0][0]} hears on the CPU")


def come_back(engines, log=print):
    """The game is over: back on the card, first in line again. An engine the card has no room for yet stays in RESTING for
    the next call."""
    with HEARING:
        while RESTING:
            name, stt = RESTING[-1]
            try:
                stt.gpu.load_model()
            except Exception as e:  # noqa: BLE001 - the game has not let go of the card yet
                return log(f"[ear] {name} not back on the graphics card yet: {type(e).__name__}")
            engines.insert(0, RESTING.pop())
            log(f"[ear] {name} hears again, on the graphics card")


def level(audio):
    """How loud the mic was: the peak, and how much of it hit the top (a mic set too high cuts the peaks off)."""
    a = np.abs(audio.astype(np.int32))
    return f"peak {int(a.max(initial=0))}, {100 * np.mean(a >= CLIPPED) if len(a) else 0:.1f}% clipped"


# Whisper invents these on noise, scored like speech (heard() misses them): the brain's list, brain/src/voice.ts cleanTranscript.
# Keep the two lists together.
HALLUCINATIONS = (
    "cảm ơn các bạn đã theo dõi",
    "cám ơn các bạn đã theo dõi",
    "cảm ơn bạn đã theo dõi",
    "cảm ơn các bạn đã xem video",
    "hẹn gặp lại các bạn",
    "để không bỏ lỡ những video",
    "đăng ký kênh",
    "subscribe cho kênh",
    "ghiền mì gõ",
    "la la school",
    "thanks for watching",
    "thank you for watching",
    "subtitles by",
    "please subscribe",
)


def norm(s):
    return " ".join(re.sub(r"[^\w\s]|_", " ", unicodedata.normalize("NFC", s).lower()).split())


def clean(text, prompt=PROMPT):
    """What was said, without what Whisper invents (video outros, one word over and over, the prompt read back); '' when
    nothing is left. Better to ask again than to act on a sentence nobody said. Same rules as the brain's cleanTranscript."""
    kept = []
    for s in re.split(r"(?<=[.!?…])\s+", text.strip()):
        n = norm(s)
        w = n.split()
        if n and not any(h in n for h in HALLUCINATIONS) and not any(w[i] == w[i - 1] == w[i - 2] == w[i - 3] for i in range(3, len(w))):
            kept.append(s)
    out = " ".join(kept).strip()
    p, parts = norm(prompt), [f for f in (norm(x) for x in re.split(r"[,.;!?…]", out)) if f]
    return "" if p and len(parts) >= 2 and all(f in p for f in parts) else out


SYLLABLE = re.compile(
    r"(?:ngh|ng|nh|ch|gh|gi|kh|ph|qu|th|tr|[bcdghklmnpqrstvx])?(?:uye|uya|oai|oay|uay|uyu|ieu|yeu|uoi|uou|oeo|oao|[iyu][aeo]|[aeiouy]{1,2})(?:ng|nh|ch|[cmnpt])?"
)


def foreign(text):
    """A word that cannot be Vietnamese ("Spotify", "mail", "CO2"): Zipformer does not know it."""
    flat = "".join(c for c in unicodedata.normalize("NFD", norm(text).replace("đ", "d")) if not unicodedata.combining(c))
    return any(not w.isdigit() and not SYLLABLE.fullmatch(w) for w in flat.split())


def merge(whisper, zipformer):
    """Where the two differ: Whisper's words when one of them is foreign ("Chrome", "VEGAS"), Zipformer's in the rest. As many
    words on both sides are taken one by one: "Tập TV" and "bật tivi" are "bật TV"."""
    a, b = whisper.split(), zipformer.split()
    out = []
    for op, i, j, k, m in difflib.SequenceMatcher(None, [norm(w) for w in a], [norm(w) for w in b], autojunk=False).get_opcodes():
        if op == "replace" and j - i == m - k:
            out += [w if foreign(w) else z for w, z in zip(a[i:j], b[k:m])]
        else:
            out += a[i:j] if op == "equal" or any(foreign(w) for w in a[i:j]) else b[k:m]
    return " ".join(out)


def pick(whisper, dropped, zipformer):
    """(words, whose). Zipformer has half of Whisper's word errors, across the room above all (docs/stt-local.md), but no
    foreign words (those stay Whisper's: merge), and it makes words of noise: with nothing from Whisper there was no one, unless what was `dropped` as
    its hint read back is what Zipformer heard too."""
    if not whisper:
        same = dropped and difflib.SequenceMatcher(None, norm(dropped), norm(zipformer)).ratio() >= 0.6
        return (dropped, "whisper") if same else ("", "whisper")
    if not zipformer or norm(whisper) == norm(zipformer):
        return whisper, "whisper"
    if foreign(whisper):
        return merge(whisper, zipformer), "whisper and zipformer"
    return zipformer, "zipformer"


UNSURE = -0.4  # avg_logprob: real commands that contain a hint phrase scored -0.27 or better, made-up ones -0.46 and -0.98


def echoes_prompt(text, logprob, prompt=PROMPT):
    """A whole phrase of the hint ("tập trung 25 phút") in what Whisper is unsure of: on mangled audio it reads its hint
    back as a command (docs/stt-local.md). A single phrase gets past clean(), so the confidence decides."""
    if logprob >= UNSURE:
        return False
    t = f" {norm(text)} "
    return any(f" {f} " in t for f in (norm(x) for x in re.split(r"[,.;!?…]", prompt)) if len(f.split()) >= 2)


def heard(segment):
    """Whisper's own test against words made up from noise: a segment it thinks is not speech and is unsure of."""
    return not (segment.no_speech_prob > 0.6 and segment.avg_logprob < -1.0)


def f32(audio):
    return audio.astype(np.float32) / 32768


def whisper_stt(log=print):
    """faster-whisper from models/whisper on the GPU, or None (not installed, no model, no CUDA): stt(audio) -> text."""
    if not os.path.isdir(WHISPER_DIR):
        return None
    for d in glob.glob(os.path.join(sys.prefix, "Lib", "site-packages", "nvidia", "*", "bin")):  # cuBLAS, cuDNN (pip nvidia-*-cu12)
        os.add_dll_directory(d)
        os.environ["PATH"] = d + os.pathsep + os.environ["PATH"]
    try:
        from faster_whisper import WhisperModel

        model = WhisperModel(WHISPER_DIR, device="cuda", compute_type="int8_float16")
        card = threading.Lock()  # never leaves the card in the middle of the next sentence

        def leave():
            with card:
                if stt.gpu.model_is_loaded:
                    stt.gpu.unload_model(to_cpu=True)

        def stt(audio):
            stt.dropped = ""
            # on the card only while it hears: after a sentence it keeps so much of 4 GB that the PC's AI, which answers next,
            # reads 110 tokens/s, not 1,000 (docs/local-ai-speed.md). 0.2 s to come; 0.2 s to go, which nobody waits for
            try:
                with card:
                    if not stt.gpu.model_is_loaded:
                        stt.gpu.load_model()
                    segments, _ = model.transcribe(f32(audio), language="vi", initial_prompt=PROMPT, condition_on_previous_text=False, without_timestamps=True)
                    kept = [s for s in segments if heard(s)]
            finally:
                threading.Thread(target=leave, daemon=True).start()
            text = clean(" ".join(s.text.strip() for s in kept))
            unsure = min((s.avg_logprob for s in kept), default=0.0)
            if text and echoes_prompt(text, unsure):
                log(f"[ear] Whisper unsure ({unsure:.2f}) of a phrase from its hint: dropped, unless Zipformer hears it too")
                stt.dropped = text
                return ""
            return text

        stt.gpu = model.model  # CTranslate2's: it can leave the graphics card and come back (make_room)
        stt(np.zeros(RATE, dtype=np.int16))  # loads cuBLAS/cuDNN now, not on the owner's first command
    except Exception as e:  # noqa: BLE001 - ImportError, no CUDA, out of GPU memory: Zipformer on the CPU hears instead
        log(f"[ear] Whisper not loaded ({type(e).__name__} {e})")
        return None
    log("[ear] speech to text: Whisper large-v3-turbo on the GPU")
    return stt


def local_stt(log=print, threads=2):
    """Zipformer-vi (sherpa-onnx offline transducer) from models/stt-vi, or None: stt(audio) -> text."""
    if not os.path.isdir(STT_DIR):
        return None
    import sherpa_onnx

    def one(name):
        return sorted(glob.glob(os.path.join(STT_DIR, name)), key=lambda p: ("int8" not in p, p))[0]  # the int8 file if both

    rec = sherpa_onnx.OfflineRecognizer.from_transducer(
        encoder=one("encoder*.onnx"), decoder=one("decoder*.onnx"), joiner=one("joiner*.onnx"), tokens=one("tokens.txt"), num_threads=threads, sample_rate=RATE, decoding_method="greedy_search"
    )
    log(f"[ear] offline speech to text: {os.path.basename(one('encoder*.onnx'))}")

    def stt(audio):
        s = rec.create_stream()
        s.accept_waveform(RATE, f32(audio))
        rec.decode_stream(s)
        return s.result.text.strip().lower()

    return stt


# --- the owner's voice (M12) ---


def unit(v):
    v = np.asarray(v, dtype=np.float32)
    return v / (np.linalg.norm(v) or 1.0)


def voiceprint(embeddings):
    """The owner's voice: the mean of the enrolment sentences' unit embeddings, as a unit vector."""
    return unit(np.mean([unit(e) for e in embeddings], axis=0))


def own_scores(embeddings):
    """Each enrolment sentence against the voiceprint of the others: how the owner scores on a sentence never enrolled."""
    return [float(unit(e) @ voiceprint(embeddings[:i] + embeddings[i + 1 :])) for i, e in enumerate(embeddings)]


MARGIN = 0.02  # the cut sits at least this far above every other voice: a near miss today may pass on another day


def pick_threshold(owner, others):
    """The cut that lets no other voice in, at least MARGIN above the highest of them, and refuses the fewest owner
    sentences; on a tie the higher, safer one. Another voice passing as the owner may switch devices and confirm cards, so it
    is never traded for an owner sentence asked again. Candidates sit halfway between neighbouring scores."""
    if not owner or not others:
        raise ValueError("need scores of the owner and of other voices")
    s = sorted(set(owner) | set(others))
    floor = max(others) + MARGIN
    cuts = [max(c, floor) for c in [(a + b) / 2 for a, b in zip(s, s[1:])] + [s[-1] + 1e-3]]
    return min(cuts, key=lambda t: (sum(x >= t for x in others), sum(x < t for x in owner), -t))


def fetch_speaker_model(log=print):
    """Puts models/speaker.onnx there when it is missing (28 MB, a public file: nothing of the owner goes out). OSError when
    it cannot, or when what came is not that file."""
    if os.path.exists(SPEAKER_MODEL):
        return
    log("[ear] downloading the speaker model (28 MB)")
    with urlopen(SPEAKER_URL, timeout=30) as r:
        data = r.read()
    if hashlib.sha256(data).hexdigest() != SPEAKER_SHA:
        raise OSError("the speaker model that came is not the right file")
    os.makedirs(MODELS, exist_ok=True)
    with open(SPEAKER_MODEL + ".tmp", "wb") as f:
        f.write(data)
    os.replace(SPEAKER_MODEL + ".tmp", SPEAKER_MODEL)


def speaker_model(log=print, threads=1):
    """3D-Speaker CAM++ (sherpa-onnx speaker embeddings) from models/speaker.onnx, or None: embed(audio) -> vector."""
    if not os.path.exists(SPEAKER_MODEL):
        return None
    import sherpa_onnx

    ex = sherpa_onnx.SpeakerEmbeddingExtractor(sherpa_onnx.SpeakerEmbeddingExtractorConfig(model=SPEAKER_MODEL, num_threads=threads))
    log(f"[ear] speaker model: {os.path.basename(SPEAKER_MODEL)} ({ex.dim} values)")

    def embed(audio):
        s = ex.create_stream()
        s.accept_waveform(RATE, f32(audio))
        s.input_finished()
        return np.array(ex.compute(s), dtype=np.float32)

    return embed


def load_voice(embed, log=print, path=VOICEPRINT):
    """who(audio) -> ("owner" | "unknown", score) against the enrolled voiceprint, or None when not enrolled (no check)."""
    if not embed or not os.path.exists(path):
        if embed:
            log("[ear] no voiceprint yet (\"thu giọng của tôi\", or Cài đặt): commands go without a speaker tag")
        return None
    with open(path, encoding="utf-8") as f:
        v = json.load(f)
    log(f"[ear] owner's voice enrolled from {v.get('sentences', '?')} sentences, threshold {v['threshold']:.3f}")
    return check(embed, v)


def check(embed, v):
    """who(audio) for the voiceprint `v` (enrol.fit)."""
    vp, t = unit(v["embedding"]), float(v["threshold"])

    def who(audio):
        score = float(unit(embed(audio)) @ vp)
        return ("owner" if score >= t else "unknown"), score

    return who


def require_voice(who, required, log=print):
    """VOICE_REQUIRED=1 (the Pi 3's ear, set by infra/pi3/setup.sh): it hears the whole room, TV and guests included, so
    without a voiceprint (or the speaker model) nobody is the owner: every command is tagged unknown and the brain refuses
    actions and "yes". The PC's mic keeps brief 0023 E3: no voiceprint, no tag."""
    if who or not required:
        return who
    log("[ear] VOICE_REQUIRED: no voiceprint, every voice counts as a stranger until python enrol.py")
    return lambda _audio: ("unknown", 0.0)


# --- sound events (M13) ---

# AudioSet labels of CED (class_labels_indices.csv) -> the event they mean
LABELS = {
    "Smoke detector, smoke alarm": "smoke_alarm",
    "Fire alarm": "smoke_alarm",
    "Doorbell": "doorbell",
    "Ding-dong": "doorbell",
    "Knock": "knock",
    "Shatter": "glass_break",
    "Water tap, faucet": "water_running",
    "Sink (filling or washing)": "water_running",
    "Bathtub (filling or washing)": "water_running",
    "Vehicle horn, car horn, honking": "car_horn",
}
# windows in a row before it counts (windows overlap, so a short sound fills 2); running water must last a minute
NEED = {"smoke_alarm": 3, "doorbell": 2, "knock": 2, "glass_break": 2, "water_running": 60, "car_horn": 2}
MIN_SCORE = 0.3  # brief 0023: to tune on the test recordings and one week of listening (0012 M13: at most 1 false alarm a day)
COOLDOWN_S = 120  # an alarm that keeps ringing is one Alert every 2 minutes, not one a second
# a tap left running is no emergency: each event is a phone push, so one every 30 minutes, not 15 in that time
LONG_COOLDOWN_S = {"water_running": 30 * 60}


class Events:
    """Turns per-window scores into events: one counts once its score stays >= MIN_SCORE for NEED windows in a row, and
    while it goes on, again every COOLDOWN_S (LONG_COOLDOWN_S for running water). A short sound inside the cooldown only
    delays the next count."""

    def __init__(self, min_score=MIN_SCORE, cooldown_s=COOLDOWN_S, clock=time.monotonic):
        self.min, self.clock = min_score, clock
        self.cooldown = {e: LONG_COOLDOWN_S.get(e, cooldown_s) for e in NEED}
        self.run = dict.fromkeys(NEED, 0)
        self.last = {}

    def feed(self, scores):
        """scores: {AudioSet label: probability} of one window. Returns [(event, score)] that count now."""
        best = dict.fromkeys(NEED, 0.0)
        for label, p in scores.items():
            if label in LABELS:
                best[LABELS[label]] = max(best[LABELS[label]], p)
        out, now = [], self.clock()
        for e, p in best.items():
            self.run[e] = self.run[e] + 1 if p >= self.min else 0
            if self.run[e] >= NEED[e] and now - self.last.get(e, -math.inf) >= self.cooldown[e]:
                self.last[e] = now
                out.append((e, p))
        return out

    def reset(self):
        self.run = dict.fromkeys(NEED, 0)


def tagger(log=print, threads=1):
    """CED-tiny (sherpa-onnx audio tagging) from models/ced-tiny, or None: tag(audio) -> {AudioSet label: probability}."""
    if not os.path.isdir(CED_DIR):
        return None
    import sherpa_onnx

    model = os.path.join(CED_DIR, "model.int8.onnx")
    at = sherpa_onnx.AudioTagging(
        sherpa_onnx.AudioTaggingConfig(model=sherpa_onnx.AudioTaggingModelConfig(ced=model, num_threads=threads), labels=os.path.join(CED_DIR, "class_labels_indices.csv"), top_k=50)
    )
    log(f"[ear] sound events: {os.path.basename(CED_DIR)}/{os.path.basename(model)}")

    def tag(audio):
        s = at.create_stream()
        s.accept_waveform(RATE, f32(audio))
        return {e.name: e.prob for e in at.compute(s)}

    return tag


class EventListener:
    """Fed the mic's 80 ms frames; every HOP frames the last WINDOW frames go to the tagger in its own thread. While the
    previous window is still being tagged the next is dropped, never queued, so the wake word is never kept waiting.
    Audio lives only in this 2-second ring (R7)."""

    WINDOW, HOP = 25, 12  # 2.0 s of audio every 0.96 s

    def __init__(self, tag, events, emit, log=print, run=None):
        self.tag, self.events, self.emit, self.log = tag, events, emit, log
        self.run = run or (lambda fn: threading.Thread(target=fn, daemon=True).start())
        self.buf = deque(maxlen=self.WINDOW)
        self.n = 0
        self.busy = False

    def feed(self, frame):
        self.buf.append(frame)
        self.n += 1
        if self.n % self.HOP or len(self.buf) < self.WINDOW or self.busy:
            return
        self.busy = True
        audio = np.concatenate(self.buf)
        self.run(lambda: self.score(audio))

    def score(self, audio):
        try:
            for e, p in self.events.feed(self.tag(audio)):
                self.log(f"[ear] heard {e} ({p:.2f})")
                self.emit(e, p)
        except Exception as e:  # noqa: BLE001 - a model error must not stop the mic loop
            self.log(f"[ear] tagging failed: {e}")
        finally:
            self.busy = False

    def reset(self):
        """Switched off: forget the audio and the runs."""
        self.buf.clear()
        self.n = 0
        self.events.reset()


assert FRAME * EventListener.WINDOW == 2 * RATE
