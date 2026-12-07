"""python vision/bench_embed.py <model.onnx>... [--set <vision-set dir>] [--runs 30]: compare image-embedding models (brief 0029 T1).

For each model: load time, median and p90 time per 224x224 crop on 2 threads (L10), memory the process grew by, and, when a
vision-set is given, how well nearest-neighbour matching tells the taught objects apart:
  prototypes = the vectors of <set>/teach/<label>/*.jpg (the whole photo: the owner holds the object in front of the camera)
  each photo of <set>/test/<label>/ gets the label of its most similar prototype, if the similarity >= --threshold
then found/false per label as in eval.py (found >= 90 %, false <= 5 %). Without --set only speed and memory are measured,
on the sample photo. A model's input is NCHW 224x224 RGB with ImageNet normalisation; its first output is the vector.
"""

import argparse
import os
import sys
import time

import numpy as np

from eval import met, score
from matcher import normalise, preprocess


def nearest(protos, labels, vecs, threshold):
    """Cosine nearest prototype per vector -> [set of labels] (empty when the best similarity is under the threshold)."""
    sims = normalise(vecs) @ normalise(protos).T
    best = sims.argmax(1)
    return [{labels[b]} if sims[i, b] >= threshold else set() for i, b in enumerate(best)]


def rss_mb():
    """Resident memory of this process in MB, or None where it cannot be read without extra packages."""
    try:
        with open("/proc/self/status") as f:  # Linux: the Pi and Docker
            return next(int(l.split()[1]) / 1024 for l in f if l.startswith("VmRSS:"))
    except OSError:
        try:
            import psutil

            return psutil.Process().memory_info().rss / 2**20
        except ImportError:
            return None


def photos(folder):
    import cv2

    for f in sorted(os.listdir(folder)):
        if f.endswith(".jpg"):
            bgr = cv2.imdecode(np.fromfile(os.path.join(folder, f), np.uint8), cv2.IMREAD_COLOR)
            if bgr is not None:
                yield cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)


def load_set(root, name):
    """<root>/<name>/<label>/*.jpg -> [(label, rgb)]."""
    d = os.path.join(root, name)
    return [(label, img) for label in sorted(os.listdir(d)) for img in photos(os.path.join(d, label))] if os.path.isdir(d) else []


def bench(path, sample, teach, test, runs, threshold):
    import onnxruntime as ort

    before = rss_mb()
    t0 = time.perf_counter()
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 2
    sess = ort.InferenceSession(path, opts, providers=["CPUExecutionProvider"])
    load_s = time.perf_counter() - t0
    name = sess.get_inputs()[0].name

    def embed(rgb):
        return sess.run(None, {name: preprocess(rgb)})[0].reshape(-1)

    x = preprocess(sample)
    sess.run(None, {name: x})  # warm-up
    times = []
    for _ in range(runs):
        t = time.perf_counter()
        sess.run(None, {name: x})
        times.append((time.perf_counter() - t) * 1000)
    after = rss_mb()
    row = {
        "model": os.path.basename(path),
        "size_mb": os.path.getsize(path) / 2**20,
        "load_s": load_s,
        "ms": float(np.median(times)),
        "p90_ms": float(np.percentile(times, 90)),
        "ram_mb": after - before if before is not None and after is not None else None,
        "dim": embed(sample).size,
        "acc": None,
    }
    if teach and test:
        protos = np.stack([embed(img) for _, img in teach])
        got = nearest(protos, [l for l, _ in teach], np.stack([embed(img) for _, img in test]), threshold)
        row["acc"] = score([(label, g) for (label, _), g in zip(test, got)])
    return row


def main(argv):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("models", nargs="+")
    p.add_argument("--set", dest="vset")
    p.add_argument("--runs", type=int, default=30)
    p.add_argument("--threshold", type=float, default=0.5)
    p.add_argument("--sample", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "brain", "fixtures", "desk.jpg"))
    a = p.parse_args(argv)
    sample = _read(a.sample)
    teach, test = (load_set(a.vset, "teach"), load_set(a.vset, "test")) if a.vset else ([], [])
    if a.vset and not (teach and test):
        print(f"{a.vset}: needs teach/<label>/*.jpg and test/<label>/*.jpg, measuring speed only", file=sys.stderr)
    print("| model | file MB | load s | ms/crop | p90 ms | RAM +MB | dim |\n|---|---|---|---|---|---|---|")
    rows = []
    for m in a.models:
        r = bench(m, sample, teach, test, a.runs, a.threshold)
        rows.append(r)
        ram = f"{r['ram_mb']:.0f}" if r["ram_mb"] is not None else "n/a"
        print(f"| {r['model']} | {r['size_mb']:.1f} | {r['load_s']:.2f} | {r['ms']:.1f} | {r['p90_ms']:.1f} | {ram} | {r['dim']} |")
    ok = True
    for r in rows:
        if r["acc"]:
            print(f"\n{r['model']} (threshold {a.threshold})\n| object | photos | found | false | met |\n|---|---|---|---|---|")
            for s in r["acc"]:
                print(f"| {s[0]} | {s[1]} | {s[2]:.0%} | {s[3]:.0%} | {'yes' if met(s) else 'no'} |")
            ok = ok and all(met(s) for s in r["acc"])
    return 0 if ok else 1


def _read(path):
    import cv2

    bgr = cv2.imdecode(np.fromfile(path, np.uint8), cv2.IMREAD_COLOR)
    if bgr is None:
        sys.exit(f"cannot read {path}")
    return cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
