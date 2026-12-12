"""The home's own objects (M27 b, brief 0029): compare what YOLOX found with the owner's teach photos, by image embedding.

Learn: for each <set>/teach/<label>/*.jpg the detector looks for the object; the kind it finds most (in at least half of the
photos) becomes the label's parent ("Cốc"). Each photo's box of that kind is cut out and turned into a vector. A label whose
photos show no known kind gets parent None: its vectors come from the whole photo, and at run time the frame is cut into 3x3
tiles, at most once every GRID_EVERY_S (brief 0029 risk 2: weaker and slower). Vectors live in memory only.
Match: a detected box of a parent kind (the largest MAX_CROPS of them) gets the taught label whose vectors are most similar,
when the similarity reaches the threshold; otherwise it keeps the detector's label.
"""

import os
import threading
import time
from collections import Counter

import numpy as np

MEAN = np.array([0.485, 0.456, 0.406], np.float32)
STD = np.array([0.229, 0.224, 0.225], np.float32)
MAX_CROPS = 3
GRID_EVERY_S = 1.0


def preprocess(rgb, size=224):
    """HxWx3 uint8 RGB -> 1x3xSxS float32: shorter side to `size`, centre crop, ImageNet normalisation."""
    import cv2

    h, w = rgb.shape[:2]
    r = size / min(h, w)
    img = cv2.resize(rgb, (max(size, round(w * r)), max(size, round(h * r))), interpolation=cv2.INTER_AREA)
    y, x = (img.shape[0] - size) // 2, (img.shape[1] - size) // 2
    img = (img[y : y + size, x : x + size].astype(np.float32) / 255 - MEAN) / STD
    return np.ascontiguousarray(img.transpose(2, 0, 1)[None])


def normalise(v):
    v = np.asarray(v, np.float32).reshape(len(v), -1)
    return v / np.maximum(np.linalg.norm(v, axis=1, keepdims=True), 1e-12)


def onnx_embedder(model_path):
    """bgr crop -> vector, with the ONNX model of brief 0029 (2 threads, L10)."""
    import cv2
    import onnxruntime as ort

    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 2
    sess = ort.InferenceSession(model_path, opts, providers=["CPUExecutionProvider"])
    name = sess.get_inputs()[0].name
    return lambda bgr: sess.run(None, {name: preprocess(cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB))})[0].reshape(-1)


def crop(bgr, box, pad=0.1):
    """box: [x, y, w, h] fractions -> the region, `pad` of its size wider on each side, or None when too small."""
    h, w = bgr.shape[:2]
    x, y, bw, bh = box
    x0, y0 = int(max(0, (x - bw * pad) * w)), int(max(0, (y - bh * pad) * h))
    x1, y1 = int(min(w, (x + bw * (1 + pad)) * w)), int(min(h, (y + bh * (1 + pad)) * h))
    return bgr[y0:y1, x0:x1] if x1 - x0 >= 16 and y1 - y0 >= 16 else None


def tiles(n=3):
    return [[i / n, j / n, 1 / n, 1 / n] for j in range(n) for i in range(n)]


# decision 0029 §5: people are never learned or told apart. A person is never a parent kind (teaching "Me" would rename
# every person on screen and in /seen), a teach set that shows mostly people is not learned, and a person box is never
# relabelled (finding 90)
PERSON = "Người"
PEOPLE_NOT_LEARNED = "people are not learned (decision 0029 §5)"


def largest(objects, label):
    boxes = [o for o in objects if o["label"] == label]
    return max(boxes, key=lambda o: o["box"][2] * o["box"][3]) if boxes else None


class Matcher:
    def __init__(self, detect, embed, set_dir, threshold=0.6, clock=time.monotonic):
        """detect(bgr) -> objects as Detector.detect; embed(bgr) -> vector; set_dir holds teach/<label>/*.jpg."""
        self.detect, self.embed, self.set_dir, self.threshold, self.clock = detect, embed, set_dir, threshold, clock
        self.taught = {}  # parent kind (or None) -> (labels per vector, unit vectors)
        self.info, self.learning = [], False
        self.grid, self.grid_at = [], -1e9
        self.lock = threading.Lock()

    def learn(self):
        """Read the teach photos again. Returns [{label, parent, photos, used}]."""
        import cv2

        with self.lock:
            self.learning = True
        info, by_parent = [], {}
        root = os.path.join(self.set_dir, "teach")
        try:
            for label in sorted(os.listdir(root)) if os.path.isdir(root) else []:
                folder = os.path.join(root, label)
                try:
                    files = set(os.listdir(folder))
                except OSError:  # deleted while we read (the next reload sees it gone), or not a folder: the others still count
                    continue
                # <time>.unclear: the vision model found the object missing or unclear on that photo (brief 0029 T3)
                names = sorted(f for f in files if f.endswith(".jpg") and f[:-4] + ".unclear" not in files)
                imgs = [cv2.imdecode(np.fromfile(os.path.join(folder, f), np.uint8), cv2.IMREAD_REDUCED_COLOR_2) for f in names]
                imgs = [i for i in imgs if i is not None]
                found = [(img, self.detect(img)) for img in imgs]
                things = [[o for o in objs if o["label"] != PERSON] for _, objs in found]
                kinds = Counter(max(objs, key=lambda o: o["box"][2] * o["box"][3])["label"] for objs in things if objs)
                parent = kinds.most_common(1)[0][0] if kinds and kinds.most_common(1)[0][1] * 2 >= len(imgs) else None
                vecs, people = [], 0
                for img, objs in found:
                    # the whole frame is learned only from photos with no person in it: mixed with empty photos, person-only
                    # ones would still teach a person (review of #190)
                    if parent is None and any(o["label"] == PERSON for o in objs):
                        people += 1
                        continue
                    region = img if parent is None else (crop(img, largest(objs, parent)["box"]) if largest(objs, parent) else None)
                    if region is not None:
                        vecs.append(self.embed(region))
                row = {"label": label, "parent": parent, "photos": len(imgs), "used": len(vecs)}
                info.append({**row, "reason": PEOPLE_NOT_LEARNED} if people and not vecs else row)
                if vecs:
                    labels, old = by_parent.get(parent, ([], []))
                    by_parent[parent] = (labels + [label] * len(vecs), old + vecs)
        finally:
            with self.lock:
                self.taught = {p: (labels, normalise(np.stack(v))) for p, (labels, v) in by_parent.items()}
                self.info, self.learning, self.grid = info, False, []
        return info

    def best(self, parent, region):
        """(label, similarity) of the taught object of `parent` most like `region`, or None under the threshold."""
        labels, protos = self.taught[parent]
        sims = protos @ normalise([self.embed(region)])[0]
        i = int(sims.argmax())
        return (labels[i], float(sims[i])) if sims[i] >= self.threshold else None

    def relabel(self, bgr, objects):
        """The detector's objects, with taught labels where a box matches, plus taught objects found in the 3x3 tiles."""
        with self.lock:
            taught = self.taught
        if not taught:
            return objects
        out = [dict(o) for o in objects]
        for o in sorted((o for o in out if o["label"] in taught and o["label"] != PERSON), key=lambda o: -o["box"][2] * o["box"][3])[:MAX_CROPS]:
            region = crop(bgr, o["box"])
            hit = self.best(o["label"], region) if region is not None else None
            if hit:
                o["label"], o["conf"] = hit[0], round(hit[1], 2)
        if None in taught and self.clock() - self.grid_at >= GRID_EVERY_S:
            self.grid_at, hits = self.clock(), {}
            for box in tiles():
                region = crop(bgr, box, pad=0)
                hit = self.best(None, region) if region is not None else None
                if hit and hit[1] > hits.get(hit[0], (None, 0))[1]:
                    hits[hit[0]] = (box, hit[1])
            self.grid = [{"label": label, "box": [round(v, 3) for v in box], "conf": round(sim, 2)} for label, (box, sim) in hits.items()]
        return out + self.grid if None in taught else out

    def status(self):
        with self.lock:
            return {"learning": self.learning, "objects": self.info, "threshold": self.threshold}
