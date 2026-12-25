"""Enrol the owner's voice for the voice check (brief 0023, M12), with the microphone the agent listens with.

On the PC the agent does it itself (Voice below): "thu giọng của tôi", or Thu giọng in Cài đặt. It shows and reads each
sentence, says at once when one was no good, and saves only after it knew the owner in a sentence said freely. The
recordings stay in RAM, the voiceprint on this PC. Without the agent (the Pi 3's ear), or from files, run this one:

    .venv\\Scripts\\python enrol.py                # read the sentences below aloud (kept in RAM only, nothing saved)
    .venv\\Scripts\\python enrol.py --owner DIR    # or 16 kHz mono WAV files of your own voice
    .venv\\Scripts\\python enrol.py --others DIR   # other voices (WAV) to set the threshold against; default: every
                                                   # VieNeu-TTS voice on this PC (pip install vieneu), made in RAM

Writes models/owner_voice.json: the voiceprint (a vector, not audio) and the threshold the scores call for. Needs
models/speaker.onnx (README). Run it again to re-enrol; the agent reads the file when it starts.
"""

import argparse
import glob
import json
import math
import os
import queue
import sys
import wave
from datetime import datetime

import numpy as np

import ear
import game
from agent import FRAME, RATE

SENTENCES = [
    "Hey Vegas, bật đèn phòng khách giúp tôi",
    "Phòng ngủ bây giờ bao nhiêu độ",
    "Tắt hết đèn rồi chuyển sang chế độ ngủ",
    "Nhắc tôi ba giờ chiều mai gọi cho mẹ",
    "Hôm nay trời có mưa không",
    "Lịch của tôi ngày mai có gì",
    "Bắt đầu tập trung hai mươi lăm phút",
    "Cảm ơn, tạm biệt nhé",
]
LOUD, QUIET_FRAMES = 600, 10  # start level (as record_wake.py), 0.8 s of quiet ends a sentence
# shortcut: a peak under this is "too quiet" and shorter speech "too short"; set by hand, change them if the owner's own mic is refused
QUIET_PEAK, MIN_SPEECH_S = 1200, 1.0
TRIES = 3  # of one sentence; then it ends, or a noisy room would keep the owner there
AGAIN = {
    "nothing": "Em chưa nghe thấy gì, sếp đọc lại nhé.",
    "quiet": "Hơi nhỏ, sếp đọc lại gần mic hơn nhé.",
    "short": "Hơi ngắn, sếp đọc lại cả câu nhé.",
    "stranger": "Em chưa nhận ra, sếp nói thử một câu dài hơn nhé.",
}


def record(sentences):
    import sounddevice as sd

    q, out = queue.Queue(), []
    with sd.InputStream(samplerate=RATE, channels=1, dtype="int16", blocksize=FRAME, callback=lambda d, *_: q.put(d[:, 0].copy())):
        print(f"mic: {sd.query_devices(kind='input')['name']}")
        for i, s in enumerate(sentences, 1):
            print(f'\n{i}/{len(sentences)}  Đọc: "{s}"')
            while not q.empty():
                q.get()
            clip, quiet = [], 0
            while not clip or quiet < QUIET_FRAMES:
                f = q.get()
                loud = int(np.abs(f.astype(np.int32)).max()) > LOUD
                if clip or loud:
                    clip.append(f)
                    quiet = 0 if loud else quiet + 1
            out.append(np.concatenate(clip))
            print(f"  ok ({len(out[-1]) / RATE:.1f} s)")
    return out


def read_wav(path):
    with wave.open(path) as w:
        if (w.getframerate(), w.getnchannels(), w.getsampwidth()) != (RATE, 1, 2):
            sys.exit(f"{path}: need 16 kHz mono 16-bit")
        return np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16)


def wavs(folder):
    return [read_wav(p) for p in sorted(glob.glob(os.path.join(folder, "*.wav")))]


def vieneu_voices(sentences, tts=None):
    """Every preset voice of VieNeu-TTS saying the sentences: other people for the threshold, made in RAM."""
    from scipy.signal import resample_poly

    if not tts:
        from vieneu import Vieneu

        tts = Vieneu(precision="int8")
    clips = []
    for name, vid in tts.list_preset_voices():
        print(f"  giọng khác: {name}")
        for s in sentences:
            a = np.concatenate(list(tts.infer_stream(s, voice=vid)))
            a = resample_poly(a, RATE, tts.sample_rate)
            clips.append((np.clip(a, -1, 1) * 32767).astype(np.int16))
    return clips


class Refused(Exception):
    """This enrolment is no good; the words say why. The voiceprint that was there stays."""


def fit(mine, theirs):
    """The voiceprint file's content from the owner's and the other voices' embeddings, or Refused: a bad one would lock the
    owner out, or let someone else in."""
    vp = ear.voiceprint(mine)
    own = ear.own_scores(mine)
    others = [float(ear.unit(e) @ vp) for e in theirs]
    if not others:
        raise Refused("Không có giọng khác để so nên em chưa lưu gì. Máy này cần VieNeu-TTS (pip install vieneu), hoặc --others DIR.")
    if not all(math.isfinite(s) for s in own + others):
        raise Refused("Có câu em không chấm được nên em chưa lưu gì. Sếp thu lại nhé.")
    t = ear.pick_threshold(own, others)
    if not math.isfinite(t) or any(s >= t for s in others):  # pick_threshold never lets a voice in; checked here too, the saved file is what the agent trusts
        raise Refused("Có giọng khác giống giọng sếp quá nên em chưa lưu gì. Sếp thu lại ở chỗ yên tĩnh, gần mic hơn nhé.")
    if sum(s < t for s in own) * 2 > len(own):
        raise Refused("Em chưa phân biệt được giọng sếp nên chưa lưu gì. Sếp thu lại ở chỗ yên tĩnh, gần mic hơn nhé.")
    return {
        "model": os.path.basename(ear.SPEAKER_MODEL),
        "at": datetime.now().isoformat(timespec="seconds"),
        "sentences": len(own),
        "threshold": round(t, 4),
        "owner_scores": [round(s, 4) for s in own],
        "other_scores": [round(s, 4) for s in others],
        "embedding": [round(float(x), 6) for x in vp],
    }


def save(voice):
    tmp = ear.VOICEPRINT + ".tmp"  # written whole, then swapped in: a crash never leaves a cut-off file
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(voice, f)
    os.replace(tmp, ear.VOICEPRINT)


def fault(audio, speech_s, best_vad):
    """What was wrong with a recorded sentence (a key of AGAIN), or None."""
    if audio is None:
        return "quiet" if best_vad >= 0.2 else "nothing"
    if speech_s < MIN_SPEECH_S:
        return "short"
    return "quiet" if int(np.abs(audio.astype(np.int32)).max()) < QUIET_PEAK else None


class Stopped(Exception):
    pass


class Voice:
    """The owner's voice in the running agent. `show(state)` puts a step on the app's screen: `on` while it runs, `say` what
    VEGAS says, `read` the sentence to read, `n` of `of`; at the end `ok`, and `at` when a voice is saved. `others()` gives
    clips of other voices."""

    def __init__(self, show, others, log=print, embed=None):
        self.show, self.others, self.log, self.embed = show, others, log, embed

    def at(self):
        """When the saved voice was recorded, or None."""
        try:
            with open(ear.VOICEPRINT, encoding="utf-8") as f:
                return json.load(f)["at"]
        except (OSError, ValueError, KeyError):
            return None

    def enrol(self, agent):
        """The whole of it, in the agent's own thread while it is busy; agent.stop() ends it."""
        if game.ON.is_set():  # it opens the app's window and talks for a minute: never over a game
            self.log("[enrol] not now: a game runs")
            agent.publish("speaking")
            return agent.speak("Sếp đang chơi game nên em chưa thu. Chơi xong sếp bảo em thu lại nhé.")
        ok, say = False, ""
        self.log("[enrol] started")
        try:
            say, ok = self.guide(agent), True
        except Stopped:
            pass
        except Refused as e:
            say = str(e)
        except ImportError as e:
            self.log(f"[enrol] not installed: {e}")
            say = "Máy này chưa cài đủ phần nhận giọng nên em chưa thu được."
        except Exception as e:  # noqa: BLE001 - whatever broke, the owner hears it and the old voice stays
            self.log(f"[enrol] failed: {type(e).__name__} {e}")
            say = "Em gặp lỗi nên chưa lưu gì. Sếp thử lại sau nhé."
        self.log(f"[enrol] {'saved' if ok else 'nothing saved'}")
        self.show({"on": False, "ok": ok, "say": say, "at": self.at()})
        if say and not agent.cancelled and not game.ON.is_set():  # a game came up meanwhile: the window keeps the words
            agent.publish("speaking")
            agent.speak(say)

    def guide(self, agent):
        def step(say, state="speaking", **more):
            if agent.cancelled:
                raise Stopped
            if game.ON.is_set():
                raise Refused("Sếp vào game nên em dừng ở đây, chưa lưu gì. Chơi xong sếp thu lại nhé.")
            self.show({"on": True, "say": say, **more})
            agent.publish(state)
            if state == "speaking":
                agent.speak(say)
            if agent.cancelled:
                raise Stopped

        def sentence(ask, check=lambda _audio: None, **more):
            for _ in range(TRIES):
                step(ask, **more)
                agent.beep("wake")
                self.show({"on": True, "say": "Em đang nghe…", **more})
                try:
                    audio, speech_s, best = agent.listen(8)
                except OSError:
                    raise Refused("Em không nghe được mic nên chưa lưu gì. Sếp kiểm tra mic rồi thử lại nhé.") from None
                if agent.cancelled:
                    raise Stopped
                self.show({"on": True, "say": "Em nghe xong, đang xem lại câu này…", **more})  # the mic is closed
                why = fault(audio, speech_s, best) or check(audio)
                if not why:
                    return audio
                self.log(f"[enrol] again: {why}")
                ask = AGAIN[why]
            if why == "stranger":
                raise Refused("Em chưa nhận ra giọng sếp. Sếp thu lại giúp em nhé.")
            raise Refused("Em thử mấy lần chưa được nên dừng ở đây, chưa lưu gì. Sếp thử lại ở chỗ yên tĩnh, gần mic hơn nhé.")

        if not self.embed:
            if not os.path.exists(ear.SPEAKER_MODEL):
                step("Em tải phần nhận giọng một lần, chờ em một chút.")
                try:
                    ear.fetch_speaker_model(self.log)
                except OSError as e:
                    self.log(f"[enrol] no speaker model: {e}")
                    raise Refused("Em chưa tải được phần nhận giọng. Sếp thử lại khi có mạng nhé.") from None
            self.embed = ear.speaker_model(self.log)
        of = len(SENTENCES)
        step(f"Sếp đọc giúp em {of} câu ngắn. Em đọc trước, sếp đọc lại sau tiếng bíp.")
        mine = [self.embed(sentence(s, n=n, of=of, read=s)) for n, s in enumerate(SENTENCES, 1)]
        step("Em nghe đủ rồi. Em so với các giọng khác, chờ em một chút.")
        step("Em đang so với các giọng khác…", "thinking")
        voice = fit(mine, [self.embed(a) for a in self.others()])
        who = ear.check(self.embed, voice)
        sentence("Sếp nói thử một câu bất kỳ, để em xem có nhận ra không.", lambda a: None if who(a)[0] == "owner" else "stranger")
        save(voice)
        agent.who = who
        return "Em nhận ra giọng sếp rồi."

    def forget(self, agent, aloud=True):
        had = self.at()
        for p in (ear.VOICEPRINT, ear.VOICEPRINT + ".tmp"):
            if os.path.exists(p):
                os.remove(p)
        agent.who = None
        self.log("[enrol] the owner's voice is deleted")
        self.show({"on": False, "at": None})
        if aloud:
            agent.publish("speaking")
            agent.speak("Em xoá giọng sếp rồi. Từ giờ ai nói em cũng nghe như nhau." if had else "Em chưa lưu giọng sếp nên không có gì để xoá.")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--owner", help="folder of WAV files of your voice instead of the microphone")
    ap.add_argument("--others", help="folder of WAV files of other voices (default: VieNeu-TTS voices)")
    args = ap.parse_args()
    embed = ear.speaker_model()
    if not embed:
        sys.exit(f"no speaker model: put it at {ear.SPEAKER_MODEL} (README)")
    owner = wavs(args.owner) if args.owner else record(SENTENCES)
    if len(owner) < 5:
        sys.exit(f"only {len(owner)} sentences of your voice: need at least 5 (8 is better)")
    print("\ngiọng khác…")
    others = wavs(args.others) if args.others else vieneu_voices(SENTENCES[:3])
    try:
        voice = fit([embed(a) for a in owner], [embed(a) for a in others])
    except Refused as e:
        sys.exit(str(e))
    own, theirs, t = voice["owner_scores"], voice["other_scores"], voice["threshold"]
    print(f"\nchủ: {len(own)} câu, điểm thấp nhất {min(own):.3f}, trung bình {np.mean(own):.3f}")
    print(f"giọng khác: {len(theirs)} câu, điểm cao nhất {max(theirs):.3f}")
    print(f"ngưỡng {t:.3f}: chủ bị từ chối {sum(s < t for s in own)}/{len(own)}")
    save(voice)
    print(f"đã ghi {ear.VOICEPRINT}: khởi động lại agent để dùng")


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\nDừng: chưa ghi gì.")
