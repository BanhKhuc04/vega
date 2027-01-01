"""An answer as it is said, not as it is written: "07:00–09:30" is "7 giờ đến 9 giờ 30", "(#5)" is not said at all.

Used by vega-voice (server.py) and by the voice on the owner's PC (pc-agent/main.py), so both read alike. Only the sound
changes: the screens keep the answer as it was written.
"""

import re

CLOCK = re.compile(r"(?<![\d:/])([01]?\d|2[0-3]):([0-5]\d)(?![\d:])")
DATE = re.compile(r"(?<![\d/.,])(?:(ngày) )?(0?[1-9]|[12]\d|3[01])/(0?[1-9]|1[0-2])(?:/(\d{4}))?(?![\d/]|[.,]\d)", re.I)
# "1/2" alone may be a half and "15/20" a score: a date comes with a year, or beside one of these
BEFORE_DATE = re.compile(r"(?:\d/\d{1,2}(?: và|,)|ngày|hôm|nay|mai|kia|thứ (?:hai|ba|tư|năm|sáu|bảy)|chủ nhật|hạn|từ|đến|tới|trước|sau|lúc|số \d+)[ ,(]*$", re.I)
AFTER_DATE = re.compile(r"^ (?:\d{1,2}(?::\d\d| giờ)|\(còn|đến)")


def _date(m):
    if not (m[1] or m[4] or BEFORE_DATE.search(m.string[: m.start()]) or AFTER_DATE.search(m.string[m.end() :])):
        return m[0]
    return f"ngày {'mùng ' if int(m[2]) <= 10 else ''}{int(m[2])} tháng {int(m[3])}" + (f" năm {m[4]}" if m[4] else "")


LETTERS = dict(zip("ABCDEFGHIJKLMNOPQRSTUVWXYZ", "a,bê,xê,đê,e,ép,giê,hát,i,gi,ca,lờ,mờ,nờ,o,pê,quy,rờ,ét,tê,u,vê,vê kép,ích,i,dét".split(",")))
DIGITS = "không một hai ba bốn năm sáu bảy tám chín".split()
# a subject ("ABC301", "WXY203c") or a room ("DB-512", "DB-C207", "D9-301"): the voice makes a word of the letters, and a hundred of "301"
CODE = re.compile(r"(?<![\w-])(?:[A-Z]{2,4}\d{3}[a-zA-Z]?|[A-Z]{1,3}\d?-[A-Z]?\d{3})(?![\w-])")


def _letters(m):
    return " ".join(LETTERS.get(c.upper()) or DIGITS[int(c)] for c in m[0] if c != "-")


STEPS = (
    (re.compile(r"\s*\(#\d+\)"), ""),  # the number of a reminder is for the eye
    (re.compile(r"#(\d+)\b"), r"số \1"),
    (re.compile(r"\bP\.\s?(?=\d)"), "phòng "),
    (re.compile(r"\bM-TP\b"), "em ti pi"),
    (re.compile(r"\s*[·|]\s*"), ", "),
    # "tiết 1-3", "tuần 1-8 và 10-16", "19–27 độ"; a plain hyphen elsewhere is a room ("D9-301") or a phone number
    (re.compile(r"(?<=\d)\s?–\s?(?=\d)"), " đến "),
    (re.compile(r"\b(tiết|tuần|trang|bài|chương)((?: (?:và )?\d+(?:-\d+)?,?)+)", re.I), lambda m: m[1] + m[2].replace("-", " đến ")),
    (re.compile(r"(?<=:\d\d)\s?-\s?(?=\d{1,2}:\d\d)"), " đến "),
    (CODE, _letters),
    (re.compile(r"(?i:\b(phòng|khu|nhà|tòa|toà)) ([A-Z]{1,2})(?![-.\w])"), lambda m: f"{m[1]} {' '.join(LETTERS[c] for c in m[2])}"),
    (DATE, _date),
    (CLOCK, lambda m: f"{int(m[1])} giờ" + (f" {int(m[2])}" if m[2] != "00" else "")),
)


def spoken(text, lang):
    if lang == "vi":
        for pattern, by in STEPS:
            text = pattern.sub(by, text)
    return text
