# Generated from packages/brand/tokens.json by tokens.mjs: change the JSON, not this file.
DARK = {
    "bg": (4, 9, 20),
    "panel": (11, 20, 38),
    "raised": (19, 32, 58),
    "line": (26, 41, 69),
    "ink": (230, 238, 252),
    "dim": (147, 165, 198),
    "accent": (79, 195, 255),
    "on-accent": (3, 16, 31),
    "hi": (158, 222, 255),
    "ok": (94, 240, 160),
    "warn": (255, 194, 102),
    "bad": (255, 92, 119),
    "teal": (64, 232, 200),
    "violet": (183, 148, 255),
    "bright": (206, 160, 255),
    "grey": (142, 155, 179),
    "red": (255, 84, 84),
}
LIGHT = {
    "bg": (255, 255, 255),
    "panel": (241, 245, 252),
    "raised": (227, 235, 248),
    "line": (215, 225, 241),
    "ink": (11, 20, 51),
    "dim": (76, 91, 124),
    "accent": (11, 98, 168),
    "on-accent": (255, 255, 255),
    "hi": (8, 75, 130),
    "ok": (11, 107, 62),
    "warn": (126, 75, 0),
    "bad": (179, 32, 58),
    "teal": (8, 105, 90),
    "violet": (98, 52, 196),
    "bright": (123, 47, 208),
    "grey": (85, 98, 122),
    "red": (179, 32, 58),
}
# the orb's waves: their colours from the inner edge to the outer one
WAVES = {
    "dark": dict(blue=((20, 80, 224), (46, 155, 255), (127, 212, 255)), teal=((12, 143, 134), (64, 232, 200), (210, 255, 245)), violet=((91, 53, 214), (169, 124, 255), (234, 223, 255)), red=((194, 31, 63), (255, 92, 119), (255, 208, 216))),
    "light": dict(blue=((127, 196, 255), (31, 134, 240), (11, 79, 192)), teal=((111, 220, 200), (15, 160, 140), (8, 105, 90)), violet=((196, 166, 255), (130, 80, 230), (90, 43, 192)), red=((255, 154, 170), (224, 64, 92), (142, 18, 40))),
}
# the voice states (UI review, section 5)
VOICE = {
    "off": dict(shape="thin", motion="still", light=0.25, color="grey", caption="Giọng nói tắt"),
    "muted": dict(shape="struck", motion="still", light=0.35, color="grey", caption="Mic tắt"),
    "idle": dict(shape="small", motion="breathe", light=0.7, color="accent", caption="", wave=dict(hue="blue", swing=0.07, flow=0.3, strength=0.62)),
    "ready": dict(shape="arc", motion="drain", light=0.75, color="accent", caption="Sẵn sàng · {left}", wave=dict(hue="blue", swing=0.075, flow=0.5, strength=0.8)),
    "listening": dict(shape="rim ripples", motion="mic", light=1, color="teal", caption="Đang nghe", wave=dict(hue="teal", swing=0.016, flow=0.5, strength=1)),
    "thinking": dict(shape="comet", motion="spin", light=0.7, color="violet", caption="Đang nghĩ", wave=dict(hue="violet", swing=0.045, flow=0.15, strength=0.75)),
    "speaking": dict(shape="core ripples", motion="voice", light=1, color="bright", caption="Đang trả lời", wave=dict(hue="violet", swing=0.085, flow=1.1, strength=1)),
    "error": dict(shape="notched", motion="still", light=0.6, color="grey", caption="Có lỗi"),
    "urgent": dict(shape="ringed", motion="still", light=1, color="bad", caption="Có việc khẩn", wave=dict(hue="red", swing=0.1, flow=0, strength=1)),
}
