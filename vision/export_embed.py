"""python vision/export_embed.py <out dir>: export the two candidate embedding models of brief 0029 to ONNX, once, on the PC.

Needs torch, torchvision, onnx and onnxruntime (for the int8 copy); none of them is used on the Pi. Writes:
  mobilenetv3_large.onnx    torchvision MobileNetV3-Large, ImageNet weights (BSD-3), pooled features, 960 numbers
  dinov2_vits14.onnx        DINOv2 ViT-S/14 (Apache-2.0, Meta), CLS token, 384 numbers
  dinov2_vits14_int8.onnx   the same with int8 weights (onnxruntime dynamic quantisation)
Input of all three: 1x3x224x224 float32, RGB, ImageNet normalisation (bench_embed.preprocess). Prints each file's SHA-256 for
the Dockerfile (L9 of brief 0011: fixed at build time and checked).
"""

import hashlib
import os
import sys


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def main(argv):
    if len(argv) != 2:
        print(__doc__)
        return 2
    import torch
    import torchvision
    from onnxruntime.quantization import QuantType, quantize_dynamic

    out = argv[1]
    os.makedirs(out, exist_ok=True)
    x = torch.randn(1, 3, 224, 224)

    m = torchvision.models.mobilenet_v3_large(weights=torchvision.models.MobileNet_V3_Large_Weights.IMAGENET1K_V2)
    mobilenet = torch.nn.Sequential(m.features, m.avgpool, torch.nn.Flatten()).eval()
    hub = torch.hub.load("facebookresearch/dinov2", "dinov2_vits14").eval()  # forward() returns the normalised CLS token

    class Dino(torch.nn.Module):  # one input: exporting hub's forward(*args, **kwargs) directly adds a `masks` input
        def __init__(self):
            super().__init__()
            self.m = hub

        def forward(self, image):
            return self.m(image)

    dino = Dino().eval()

    files = []
    for name, model in (("mobilenetv3_large", mobilenet), ("dinov2_vits14", dino)):
        path = os.path.join(out, f"{name}.onnx")
        with torch.no_grad():
            torch.onnx.export(model, x, path, input_names=["image"], output_names=["vector"], opset_version=17, dynamo=False)
        files.append(path)
    q = os.path.join(out, "dinov2_vits14_int8.onnx")
    quantize_dynamic(files[1], q, weight_type=QuantType.QInt8)
    files.append(q)
    for f in files:
        print(f"{sha256(f)}  {os.path.basename(f)}  {os.path.getsize(f) / 2**20:.1f} MB")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
