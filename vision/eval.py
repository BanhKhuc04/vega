"""python vision/eval.py <vision-set dir> [model.onnx]: how well the detector finds each object of the home's test photos (M27).

The test photos are the ones taken with "Photo to test" in the Console: <dir>/test/<label>/*.jpg, copied from the Pi. A folder's
name must be the detector's label ("Điện thoại", or a taught object's name). For each label:
  found = share of its own photos where the detector reports it
  false = share of the other labels' photos where the detector reports it
Brief 0028 M27 is met when every taught object has found >= 90 % and false <= 5 %. Exit code 1 when one misses.
"""

import os
import sys


def score(results):
    """[(true label, set of detected labels)] -> [(label, photos, found share, false share)], by label."""
    rows = []
    for label in sorted({t for t, _ in results}):
        own = [d for t, d in results if t == label]
        other = [d for t, d in results if t != label]
        rows.append((label, len(own), sum(label in d for d in own) / len(own), sum(label in d for d in other) / len(other) if other else 0.0))
    return rows


def met(row):
    return row[2] >= 0.9 and row[3] <= 0.05


def main(argv):
    if len(argv) < 2:
        print(__doc__)
        return 2
    import cv2  # here: the tests run score() without OpenCV
    import numpy as np

    from detector import Detector

    det = Detector(argv[2] if len(argv) > 2 else "/models/yolox_nano.onnx")
    root = os.path.join(argv[1], "test")
    results = []
    for label in sorted(os.listdir(root)):
        for f in sorted(os.listdir(os.path.join(root, label))):
            if f.endswith(".jpg"):
                img = cv2.imdecode(np.fromfile(os.path.join(root, label, f), np.uint8), cv2.IMREAD_REDUCED_COLOR_2)
                results.append((label, {o["label"] for o in det.detect(img)}))
    rows = score(results)
    print("| object | photos | found | false | met |\n|---|---|---|---|---|")
    for r in rows:
        print(f"| {r[0]} | {r[1]} | {r[2]:.0%} | {r[3]:.0%} | {'yes' if met(r) else 'no'} |")
    return 0 if rows and all(met(r) for r in rows) else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
