"""The silent lab: made-up people talk to the real ears of this PC without a loudspeaker or a microphone.

    .venv\\Scripts\\python lab.py cases-held [cases-daily …]     # brain/bench/<name>.jsonl
    .venv\\Scripts\\python lab.py --ends cases-held …           # who stops to think: is the sentence cut? For other `end_silence_s`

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
from dataclasses import replace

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


# --ends, in s: how long the speaker stops to think, how long speech to text takes (docs/stt-local.md; the owner's log), `end_silence_s`
PAUSES, HEARINGS, SILENCES = (0.0, 0.5, 0.7, 0.9, 1.1), (0.5, 0.9), (0.72, 0.64, 0.56, 0.48)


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


def with_pause(voice, seconds):
    """The speaker stops to think, in the quietest place of the middle of the sentence."""
    n = RATE // 20
    spots = range(int(0.3 * len(voice)), int(0.7 * len(voice)), n)
    i = min(spots, key=lambda i: rms(voice[i : i + n])) + n // 2
    return np.concatenate([voice[:i], np.zeros(int(seconds * RATE)), voice[i:]])


def end_of(cfg, sound, levels, hearing_s):
    """The frame at which the sentence ended that went to the brain, or None. The microphone goes on while the words are being made
    out (`hearing_s`), as it does for real: that is when a sentence cut too early is joined again (Agent.resume)."""
    at, due, asked = 0, [], []
    agent = Agent(cfg, wake=lambda f: 0.0, wake_reset=lambda: None, vad=lambda f: levels[at], stt=lambda a: "x", ask=lambda t, who: asked.append(t) or {"result": "x"},
                  speak=lambda t: None, beep=lambda k: None, state=lambda s: None, log=lambda m: None, run=lambda fn: due.append((at, fn)))
    agent.start(heard=False)
    for at, f in enumerate(sound):
        agent.feed(f)
        if due and at >= due[0][0] + hearing_s * RATE / FRAME:
            end, fn = due.pop()
            fn()
            if asked:
                return end
    return None


def ends(names):
    """How many sentences are cut, and how long the silence after a whole one is, for each `end_silence_s`, pause and time of hearing."""
    from openwakeword.vad import VAD

    cfg, say, voices = talkers()
    vad, rooms, rng, rows = VAD(), [r for r in ROOMS if ROOMS[r][3] is None], np.random.default_rng(0), {}
    said = [(turn["say"], voices[i % len(voices)]) for name in names for i, talk in enumerate(talks_of(name)) for turn in talk["turns"]]
    for k, (text, v) in enumerate(said):
        for pause in PAUSES:
            sound = with_pause(say(text, v), pause)
            loud = [rms(sound[i : i + FRAME]) for i in range(0, len(sound), FRAME)]
            last = 0.6 * RATE / FRAME + max(i for i, x in enumerate(loud) if x > 0.05 * max(loud))
            heard = frames(in_room(sound, rooms[k % len(rooms)], rng, before=0.6, after=4))
            vad.reset_states()
            levels = [float(vad.predict(f, FRAME)) for f in heard]
            for hearing in HEARINGS:
                for silence in SILENCES:
                    end = end_of(replace(cfg, end_silence_s=silence), heard, levels, hearing)
                    rows.setdefault((hearing, pause, silence), []).append(None if end is None else (end - last) * FRAME / RATE)
    print(f"{len(said)} câu, {len(rooms)} phòng; mỗi ô: câu bị cụt + câu mất hẳn, và giây chờ sau câu (trung vị)")
    print("nghe   ngừng  " + "".join(f"im {x:.2f} s      " for x in SILENCES))
    for hearing in HEARINGS:
        for pause in PAUSES:
            cells = [rows[hearing, pause, silence] for silence in SILENCES]
            print(f"{hearing} s  {pause} s  " + "".join(f"{sum(w is not None and w < 0 for w in c):3} +{c.count(None):2}  {np.median([w for w in c if w is not None and w >= 0]):.2f}   " for c in cells))


def talks_of(name):
    with open(os.path.join(HERE, "..", "brain", "bench", f"{name}.jsonl"), encoding="utf-8") as f:
        return [json.loads(x) for x in f if x.strip()]


def talkers():
    """(settings, say(text, voice), the voices that are not VEGAS's)"""
    load_env_file(os.path.join(HERE, ".env"), os.environ)
    os.environ.setdefault("HF_HUB_OFFLINE", "1")
    from vieneu import Vieneu

    cfg = Config.from_env()
    os.makedirs(os.path.join(OUT, "say"), exist_ok=True)
    tts = Vieneu(precision="int8")
    voices = [v[1] if isinstance(v, tuple) else v for v in tts.list_preset_voices()]
    voices = [v for v in voices if v != cfg.voice_local]

    def say(text, v):
        path = os.path.join(OUT, "say", f"{abs(hash_of(text + v)):x}.npy")
        if not os.path.exists(path):
            np.save(path, resample(np.concatenate(list(tts.infer_stream(text, voice=v))), tts.sample_rate).astype(np.float32))
        return np.load(path)

    return cfg, say, voices


def main_(names):
    cfg, say, voices = talkers()
    from openwakeword.vad import VAD

    quiet = lambda m: None  # noqa: E731
    main.log = quiet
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
        talks = talks_of(name)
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
    look = ends if "--ends" in sys.argv else main_
    look([a for a in sys.argv[1:] if a != "--ends"] or ["cases-held"])
