"""Word error rate and latency of speech to text: Whisper (models/whisper), Zipformer (models/stt-vi), the brain (Groq).

    .venv\\Scripts\\python bench_stt.py DIR    # DIR/transcripts.tsv: "file.wav<TAB>what was said", one line per clip

Clips are only read. The brain part sends them to a cloud AI: use clips without anything private. It needs VEGA_STT_URL
(pc-agent/.env) and spends STT minutes like a command. docs/stt-local.md has the 2026-12-24 results.
"""

import argparse
import os
import re
import sys
import time

import ear
from agent import Config, SttError, load_env_file, post_stt, to_wav
from enrol import read_wav


def words(text):
    return re.sub(r"[^\w\s]", " ", text.lower()).split()


def wer(ref, hyp):
    """Word error rate: (substitutions + deletions + insertions) / words said."""
    r, h = words(ref), words(hyp)
    row = list(range(len(h) + 1))
    for i, rw in enumerate(r, 1):
        prev, row[0] = row[0], i
        for j, hw in enumerate(h, 1):
            prev, row[j] = row[j], min(row[j] + 1, row[j - 1] + 1, prev + (rw != hw))
    return row[-1] / max(1, len(r))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("dir")
    folder = ap.parse_args().dir
    load_env_file(os.path.join(ear.HERE, ".env"), os.environ)
    cfg = Config.from_env()
    engines = [(n, f) for n, f in (("whisper", ear.whisper_stt()), ("zipformer", ear.local_stt())) if f]
    if not engines:
        sys.exit(f"no model in {ear.WHISPER_DIR} nor {ear.STT_DIR} (README)")
    engines.append(("cloud", lambda a: post_stt(cfg.stt_url, to_wav([a]))))
    rows = [line.rstrip("\n").split("\t", 1) for line in open(os.path.join(folder, "transcripts.tsv"), encoding="utf-8") if "\t" in line]
    tot = {kind: [0.0, 0.0, 0] for kind, _ in engines}  # sum of WER, sum of seconds, clips
    for name, ref in rows:
        audio = read_wav(os.path.join(folder, name))
        for kind, fn in engines:
            t = time.perf_counter()
            try:
                hyp = fn(audio)
            except SttError as e:
                print(f"{name} {kind}: {e.code}")
                continue
            dt = time.perf_counter() - t
            w = wer(ref, hyp)
            tot[kind][0] += w
            tot[kind][1] += dt
            tot[kind][2] += 1
            print(f"{name} {kind}: WER {w:.0%} {dt:.2f} s ({len(audio) / 16000:.1f} s audio) {hyp!r}")
    for kind, (w, dt, n) in tot.items():
        if n:
            print(f"== {kind}: {n} clips, WER {w / n:.1%}, {dt / n:.2f} s per clip")


if __name__ == "__main__":
    main()
