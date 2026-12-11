"""Enrol the owner's voice for the voice check (brief 0023, M12). Use the microphone the agent will listen with.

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
from agent import FRAME, RATE

SENTENCES = [
    "Hey Vegas, bật đèn phòng khách giúp mình",
    "Phòng ngủ bây giờ bao nhiêu độ",
    "Tắt hết đèn rồi chuyển sang chế độ ngủ",
    "Nhắc tôi ba giờ chiều mai gọi cho mẹ",
    "Hôm nay trời có mưa không",
    "Bật quạt lên một chút",
    "Lịch của tôi ngày mai có gì",
    "Bắt đầu tập trung hai mươi lăm phút",
    "Build trên GitHub có lỗi gì không",
    "Cảm ơn, tạm biệt nhé",
]
LOUD, QUIET_FRAMES = 600, 10  # start level (as record_wake.py), 0.8 s of quiet ends a sentence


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


def vieneu_voices(sentences):
    """Every preset voice of VieNeu-TTS saying the sentences: other people for the threshold, made in RAM."""
    from scipy.signal import resample_poly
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
        sys.exit(f"only {len(owner)} sentences of your voice: need at least 5 (10 is better)")
    print("\ngiọng khác…")
    others = wavs(args.others) if args.others else vieneu_voices(SENTENCES[:3])
    mine = [embed(a) for a in owner]
    vp = ear.voiceprint(mine)
    own = ear.own_scores(mine)
    theirs = [float(ear.unit(embed(a)) @ vp) for a in others]
    # every way out below leaves a working owner_voice.json as it was: a failed enrolment must not lock the owner out
    if not theirs:
        sys.exit("Không có giọng khác để so: chưa ghi gì. Cài VieNeu-TTS (pip install vieneu) hoặc dùng --others DIR.")
    if not all(math.isfinite(s) for s in own + theirs):
        sys.exit("Có câu không chấm được (thu trống hoặc im lặng?): chưa ghi gì. Thu lại.")
    t = ear.pick_threshold(own, theirs)
    refused, let_in = sum(s < t for s in own), sum(s >= t for s in theirs)
    print(f"\nchủ: {len(own)} câu, điểm thấp nhất {min(own):.3f}, trung bình {np.mean(own):.3f}")
    print(f"giọng khác: {len(theirs)} câu, điểm cao nhất {max(theirs):.3f}")
    print(f"ngưỡng {t:.3f}: chủ bị từ chối {refused}/{len(own)}, giọng khác lọt {let_in}/{len(theirs)}")
    if not math.isfinite(t) or let_in:  # pick_threshold never lets a voice in; checked here too, the saved file is what the agent trusts
        sys.exit("Có giọng khác vượt ngưỡng: chưa ghi gì. Thu lại ở chỗ yên tĩnh, gần mic hơn, hoặc thêm câu.")
    if refused * 2 > len(own):
        sys.exit("Hơn nửa số câu của bạn dưới ngưỡng, agent sẽ không nhận ra bạn: chưa ghi gì. Thu lại ở chỗ yên tĩnh, gần mic hơn.")
    tmp = ear.VOICEPRINT + ".tmp"  # written whole, then swapped in: a crash never leaves a cut-off file
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(
            {
                "model": os.path.basename(ear.SPEAKER_MODEL),
                "at": datetime.now().isoformat(timespec="seconds"),
                "sentences": len(own),
                "threshold": round(t, 4),
                "owner_scores": [round(s, 4) for s in own],
                "other_scores": [round(s, 4) for s in theirs],
                "embedding": [round(float(x), 6) for x in vp],
            },
            f,
        )
    os.replace(tmp, ear.VOICEPRINT)
    print(f"đã ghi {ear.VOICEPRINT}: khởi động lại agent để dùng")


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\nDừng: chưa ghi gì.")
