"""An answer as it is said, not as it is written: "07:00–09:30" is "7 giờ đến 9 giờ rưỡi sáng", "(#5)" is not said at all,
a list is a sentence for each thing on it.

Used by vega-voice (server.py) and by the voice on the owner's PC (pc-agent/main.py), so both read alike. Only the sound
changes: the screens keep the answer as it was written.
"""

import re
import time

HM = r"([01]?\d|2[0-3]):([0-5]\d)"
CLOCK = re.compile(rf"(?<![\d:/]){HM}(?![\d:])")
SPAN = re.compile(rf"(?<![\d:/]){HM}\s?[–-]\s?{HM}(?![\d:])")
DATE = re.compile(r"(?<![\d/.,])(?:(ngày) )?(0?[1-9]|[12]\d|3[01])/(0?[1-9]|1[0-2])(?:/(\d{4}))?(?![\d/]|[.,]\d)", re.I)
# "1/2" alone may be a half and "15/20" a score: a date comes with a year, or beside one of these
BEFORE_DATE = re.compile(r"(?:\d/\d{1,2}(?: và|,)|ngày|hôm|nay|mai|kia|thứ (?:hai|ba|tư|năm|sáu|bảy)|chủ nhật|hạn|từ|đến|tới|trước|sau|lúc|số \d+)[ ,(]*$", re.I)
AFTER_DATE = re.compile(r"^ (?:\d{1,2}(?::\d\d| giờ)|\(còn|đến)")


def _date(m):
    if not (m[1] or m[4] or BEFORE_DATE.search(m.string[: m.start()]) or AFTER_DATE.search(m.string[m.end() :])):
        return m[0]
    return f"ngày {'mùng ' if int(m[2]) <= 10 else ''}{int(m[2])} tháng {int(m[3])}" + (f" năm {m[4]}" if m[4] and int(m[4]) != time.localtime().tm_year else "")  # this year goes without saying


def _part(h):
    return "đêm" if h < 1 or h > 21 else "sáng" if h < 11 else "trưa" if h < 13 else "chiều" if h < 18 else "tối"


def _hour(h, m, part=True):
    """16:05 is "4 giờ 5 phút chiều": nobody says "16 giờ 5"."""
    late = "" if not m else " rưỡi" if m == 30 else f" {m} phút" if m < 10 else f" {m}"
    return f"{(h - 1) % 12 + 1} giờ{late}" + (f" {_part(h)}" if part else "")


def _comma(m):
    return "," if re.match(r" [A-ZĐ]", m.string[m.end() :]) else ""  # "9 giờ sáng, Giải tích"


def _clock(m):
    return _hour(int(m[1]), int(m[2])) + _comma(m)


def _span(m):
    a, b = (int(m[1]), int(m[2])), (int(m[3]), int(m[4]))
    return f"{_hour(*a, _part(a[0]) != _part(b[0]))} đến {_hour(*b)}{_comma(m)}"


LETTERS = dict(zip("ABCDEFGHIJKLMNOPQRSTUVWXYZ", "a,bê,xê,đê,e,ép,giê,hát,i,gi,ca,lờ,mờ,nờ,o,pê,quy,rờ,ét,tê,u,vê,đắp liu,ích,i,dét".split(",")))
DIGITS = "không một hai ba bốn năm sáu bảy tám chín".split()
# a subject ("ABC301", "WXY203c") or a room ("DB-512", "DB-C207", "D9-301"): the voice makes a word of the letters, and a hundred of "301"
CODE = re.compile(r"(?<![\w-])(?:([A-Z]{2,4})(\d{3}[a-zA-Z]?)|([A-Z]{1,3})(\d?)-([A-Z]?)(\d{3}))(?![\w-])")


def _spell(s):
    return " ".join(LETTERS.get(c.upper()) or DIGITS[int(c)] for c in s).replace("pê rờ", "pê, rờ")  # heard as "bây giờ"


def _letters(m):
    """The letters, a breath, then digit by digit: run together the voice swallows the one between."""
    return f"{_spell(m[1])}, {_spell(m[2])}" if m[1] else f"{_spell(m[3] + m[5])}, {_spell(m[4] + m[6])}"


LIST = re.compile(r"^([^:\n]{2,60}?) \((\d+)\): (1\. .+)$", re.S)
COUNTED = re.compile(r"^([^:\n]*\d+ (?:lớp|hạn|việc|buổi|lời nhắc)): (.+)$", re.S)


def _apart(text):
    """What the eye takes in at once is said one by one, each in its own sentence."""
    if m := LIST.match(text):
        return f"{m[1]} có {m[2]} mục. " + ", ".join(re.sub(r"^\d+\. ", "", x) for x in m[3].split(" · ")) + "."
    if m := COUNTED.match(text):
        text = f"{m[1]}. " + re.sub(r"; |, (?=\d{1,2}:\d\d)", ". ", re.sub(r"#\d+ ", "", m[2]))
    return re.sub(r"\s*[·|;]\s*|, (?=\d{1,2}:\d\d\s?[–-])", ". ", text)


def _money(m):
    n = int(m[1].replace(".", ""))
    return " ".join(f"{v} {u}" for v, u in ((n // 10**9, "tỷ"), (n // 10**6 % 1000, "triệu"), (n // 1000 % 1000, "nghìn"), (n % 1000, "")) if v).strip() + (" đồng" if n % 1000 or n % 10**6 == 0 else "")


STEPS = (
    (re.compile(r"\s*\(#\d+\)"), ""),  # the number of a reminder is for the eye
    (re.compile(r"#(\d+)\b"), r"số \1"),
    (re.compile(r"\bP\.\s?(?=\d)"), "phòng "),
    (re.compile(r"\bM-TP\b"), "em ti pi"),
    (re.compile(r"\b([Ổổ]) (?=[A-Z]\b)"), r"\1 đĩa "),  # "Ổ C" is heard as "OC"
    (re.compile(r"\s*\((còn|tiết) ([^()]+)\)"), r", \1 \2"),
    (re.compile(r"(?<![\d.,])(\d{1,3}(?:\.\d{3})+)\s?(?:đồng|đ|VND|₫)(?!\w)"), _money),
    (re.compile(r"(?<=\d)\s?k\b"), " nghìn"),
    (re.compile(r"\bppm\b"), "phần triệu"),
    (re.compile(r"\bUSD\b"), "đô la"),
    (SPAN, _span),
    # "tiết 1-3", "tuần 1-8 và 10-16", "19–27 độ"; a plain hyphen elsewhere is a room ("D9-301") or a phone number
    (re.compile(r"(?<=\d)\s?–\s?(?=\d)"), " đến "),
    (re.compile(r"\b(tiết|tuần|trang|bài|chương)((?: (?:và )?\d+(?:-\d+)?,?)+)", re.I), lambda m: m[1] + m[2].replace("-", " đến ")),
    (CODE, _letters),
    (re.compile(r"(?i:\b(phòng|khu|nhà|tòa|toà)) ([A-Z]{1,2})(?![-.\w])"), lambda m: f"{m[1]} {' '.join(LETTERS[c] for c in m[2])}"),
    (DATE, _date),
    (CLOCK, _clock),
    # "em nhắc 20 giờ hôm trước": an hour of the day, not "13 giờ nữa"
    (re.compile(r"(?i:\b(lúc|nhắc|là)) (1[3-9]|2[0-3]) giờ(?! (?:nữa|đồng hồ|sáng|trưa|chiều|tối|đêm|\d))"), lambda m: f"{m[1]} {_hour(int(m[2]), 0)}"),
    # too short, the voice swallows them; and a question stands on its own
    (re.compile(r"^Có ạ\b"), "Dạ có ạ"),
    (re.compile(r"^Em ghi (?=rồi|\d)"), "Em đã ghi "),
    (re.compile(r", (sếp [^,.?]*(?:chưa|không)(?: ạ)?\?)$"), lambda m: f". {m[1][0].upper()}{m[1][1:]}"),
)


CITES = re.compile(r"\s*\[\d{1,2}(?:\s*[,–-]\s*\d{1,2})*\]")  # "[1]" points at a page in the app; nobody says it


def spoken(text, lang):
    text = CITES.sub("", text)
    if lang == "vi":
        text = _apart(text)
        for pattern, by in STEPS:
            text = pattern.sub(by, text)
    return text
