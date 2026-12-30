"""The silent lab: made-up people talk to the real ears of this PC without a loudspeaker or a microphone.

    .venv\\Scripts\\python lab.py cases-held [cases-daily …]     # brain/bench/<name>.jsonl

Every sentence of those conversations is read by a synthetic voice (not VEGAS's), put into a room (echo, distance, noise, a TV),
and fed frame by frame to the real wake word, speech detector, Agent and speech to text. Nothing is played, recorded or sent.
What was heard goes to %TEMP%/vega-lab/heard-<name>.jsonl: `VEGA_CASES` of brain/tests/talks.test.ts, so the brain is then asked
what was heard, not what was written. "Hey VEGAS" is the owner's own (voice_clips/, read only, never copied).
"""

import glob
import json
import os
import sys
import tempfile
import time
import wave

import numpy as np

import ear
import main
from agent import FRAME, RATE, Agent, Config, load_env_file
from bench_stt import wer

HERE = os.path.dirname(os.path.abspath(__file__))
CLIPS = os.environ.get("VEGA_CLIPS") or os.path.join(HERE, "voice_clips")
OUT = os.path.join(tempfile.gettempdir(), "vega-lab")
# peak of the voice (of 32767), length of the room's echo in s (0: none), noise and a TV's voice against the owner's in dB
ROOMS = {
    "gần": (9000, 0.0, 35, None),
    "trong phòng": (5000, 0.25, 25, None),
    "xa": (1800, 0.45, 18, None),
    "quạt": (4000, 0.25, 10, None),
    "có TV": (5000, 0.25, 25, 12),
}


def resample(a, rate):
    n = int(len(a) * RATE / rate)
    if rate > RATE:  # a plain mean first: nothing above 8 kHz may fold back
        k = max(1, round(rate / RATE))
        a = np.convolve(a, np.ones(k) / k, "same")
    return np.interp(np.arange(n) * rate / RATE, np.arange(len(a)), a)


def read(path):
    with wave.open(path) as w:
        a = np.frombuffer(w.readframes(w.getnframes()), np.int16).astype(np.float32) / 32768
        return resample(a.reshape(-1, w.getnchannels()).mean(1), w.getframerate())


def rms(a):
    return float(np.sqrt(np.mean(np.square(a)))) + 1e-9


def in_room(voice, room, rng, tv=None, before=2.5, after=1.6):
    """The voice as the microphone would have it: int16, with `before` s of the room before it (the wake model looks at the last 2 s) and `after` s after it."""
    peak, echo, snr, tv_db = ROOMS[room]
    a = np.concatenate([np.zeros(int(before * RATE)), voice, np.zeros(int(after * RATE))])
    if echo:
        n = int(echo * RATE)
        h = rng.normal(0, 1, n) * np.exp(-6.9 * np.arange(n) / n)  # 60 dB down at the end
        h *= 0.6 / np.sqrt(np.sum(h**2))
        h[0] = 1
        a = np.convolve(a, h)[: len(a)]
    a *= peak / max(1e-9, np.abs(a).max())
    loud = rms(a[int(before * RATE) : -int(after * RATE)])
    noise = np.convolve(rng.normal(0, 1, len(a)), np.ones(6) / 6, "same")  # duller than white: a fan
    a = a + noise * loud * 10 ** (-snr / 20) / rms(noise)
    if tv_db is not None and tv is not None:
        t = np.resize(np.roll(tv, -int(rng.integers(len(tv)))), len(a))  # never the same word of the TV over every call
        a = a + t * loud * 10 ** (-tv_db / 20) / rms(t)
    return np.clip(a, -32768, 32767).astype(np.int16)


def frames(a):
    return [a[i : i + FRAME] for i in range(0, len(a) - FRAME + 1, FRAME)]


def lab_agent(cfg, wake, reset, vad, engines, heard):
    return Agent(cfg, wake=wake, wake_reset=reset, vad=lambda f: float(vad.predict(f, FRAME)), stt=lambda a: ear.transcribe(a, engines, lambda m: None),
                 ask=lambda t, who: (heard.append(t), {"result": "Dạ."})[1], speak=lambda t: None, beep=lambda k: None, state=lambda s: None, log=lambda m: None, run=lambda fn: fn())


def main_(names):
    load_env_file(os.path.join(HERE, ".env"), os.environ)
    os.environ.setdefault("HF_HUB_OFFLINE", "1")
    from openwakeword.vad import VAD
    from vieneu import Vieneu

    cfg, quiet = Config.from_env(), lambda m: None
    main.log = quiet
    os.makedirs(os.path.join(OUT, "say"), exist_ok=True)
    tts = Vieneu(precision="int8")
    voices = [v[1] if isinstance(v, tuple) else v for v in tts.list_preset_voices()]
    voices = [v for v in voices if v != cfg.voice_local]

    def say(text, v):
        path = os.path.join(OUT, "say", f"{abs(hash_of(text + v)):x}.npy")
        if not os.path.exists(path):
            np.save(path, resample(np.concatenate(list(tts.infer_stream(text, voice=v))), tts.sample_rate).astype(np.float32))
        return np.load(path)

    wake, reset = main.wake_model(cfg.wake_model)
    engines = [(n, s) for n, s in (("whisper", ear.whisper_stt(quiet)), ("zipformer", ear.local_stt(quiet))) if s]
    tv = np.concatenate([say(t, voices[-1]) for t in ("Giá vàng trong nước sáng nay tăng nhẹ so với hôm qua.", "Đội tuyển sẽ có trận giao hữu vào tối thứ bảy tuần này.")])
    rng, rooms = np.random.default_rng(0), list(ROOMS)

    calls = [(read(p), p) for p in sorted(glob.glob(os.path.join(CLIPS, "holdout", "pos*.wav")))]
    others = [read(p) for p in sorted(glob.glob(os.path.join(CLIPS, "holdout", "neg*.wav")) + glob.glob(os.path.join(CLIPS, "negative", "*.wav")))]

    def called(a):
        reset()
        return max(wake(f) for f in frames(a)) >= cfg.wake_threshold

    for room in rooms:
        yes = [called(in_room(a, room, rng, tv)) for a, _ in calls]
        no = [called(in_room(a, room, rng, tv)) for a in others]
        print(f"gọi tên · {room:12} nghe {sum(yes)}/{len(yes)} · gọi nhầm {sum(no)}/{len(no)}", flush=True)

    vad, all_rows = VAD(), []
    for name in names:
        with open(os.path.join(HERE, "..", "brain", "bench", f"{name}.jsonl"), encoding="utf-8") as f:
            talks = [json.loads(x) for x in f if x.strip()]
        for i, talk in enumerate(talks):
            voice, room = voices[i % len(voices)], rooms[i % len(rooms)]
            for turn in talk["turns"]:
                heard, said, t0 = [], turn["say"], time.time()
                agent = lab_agent(cfg, lambda f: 0.0, lambda: None, vad, engines, heard)
                agent.start(heard=False)
                sound, n = say(said, voice), 0
                for f in frames(in_room(sound, room, rng, tv, before=0.6, after=22)):  # a TV does not stop with the owner
                    agent.feed(f)
                    n += 1
                    if n > 60 and agent.mode != "listening":  # shortcut: a second sentence in one breath is not looked at
                        break
                got = " ".join(heard)
                all_rows.append((room, wer(said, got), said, got, voice))
                turn.update(wrote=said, say=got or "…")
                print(f"{'  ' if all_rows[-1][1] == 0 else '≠ '}{talk['id']} [{room}, {voice}] {said} → {got or '(không nghe thấy)'}  {time.time() - t0:.1f}s", flush=True)
        with open(os.path.join(OUT, f"heard-{name}.jsonl"), "w", encoding="utf-8") as f:
            f.writelines(json.dumps(t, ensure_ascii=False) + "\n" for t in talks)
    print("\n== nghe câu nói")
    for room in rooms + [None]:
        rs = [r for r in all_rows if room in (None, r[0])]
        if rs:
            print(f"{room or 'tất cả':12} {len(rs)} câu · đúng từng chữ {sum(r[1] == 0 for r in rs) / len(rs):.0%} · sai chữ {np.mean([min(1, r[1]) for r in rs]):.1%} · mất hẳn {sum(not r[3] for r in rs)}")


def hash_of(s):
    import hashlib

    return int(hashlib.sha1(s.encode()).hexdigest()[:12], 16)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main_(sys.argv[1:] or ["cases-held"])
