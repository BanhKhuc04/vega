"""One row of the score card (docs/decisions/0055-road-to-nine.md): hearing lab, conversations and bench on this PC's own AI.

    python tools/score.py [--ai http://127.0.0.1:11434/v1] [--model qwen3.5:4b] [--csv FILE]

Run it in the checkout that has pc-agent/.venv, with nothing else on the graphics card. Points = share measured x points of the
part. A part without a complete measurement stays empty ("chưa đo") and leaves the total and what the total is out of.
Only loopback is accepted as the AI address, and bench.ts always gets --provider ollama: without it, it asks every cloud.
"""

import argparse
import csv
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CASES = "cases-held"
PARTS = {  # points of docs/decisions/0055
    "wake": ("gọi tên", 1.5),
    "hearing": ("nghe đúng câu", 2),
    "right": ("làm đúng việc", 2),
    "context": ("ngữ cảnh", 1.5),
    "honest": ("không bịa", 1),
    "fast": ("nhanh", 1),
    "laptop_off": ("laptop tắt", 1),  # nothing measures it yet
}
TALKS = [f"{how}_{part}" for how in ("typed", "heard") for part in ("context", "honest", "fast")]
FIELDS = ["date", "commit", "model", "rules", *PARTS, *TALKS, "total", "out_of"]
ROOMS = 5  # of pc-agent/lab.py
# a fixed list, not a URL parser: Python and Node do not read every odd URL the same way
LOOPBACK = re.compile(r"(http://(?:localhost|127\.0\.0\.1|\[::1\]):\d{1,5})/v1/?")


def pct(n, of):
    return round(100 * n / of, 1) if of else None


def mean(xs):
    return round(sum(xs) / len(xs), 1) if xs and None not in xs else None


def parse_lab(out):
    """lab.py's printed lines -> (wake %, sentences heard word for word %), each the mean of the rooms; None unless all rooms are there."""
    wake = re.findall(r"^gọi tên · .+? nghe (\d+)/(\d+) · gọi nhầm \d+/\d+\s*$", out, re.M)
    heard = re.findall(r"^(?!tất cả).+? \d+ câu · đúng từng chữ (\d+)% · sai chữ [\d.]+% · mất hẳn \d+\s*$", out, re.M)
    return (
        mean([pct(int(n), int(of)) for n, of in wake]) if len(wake) == ROOMS else None,
        mean([float(p) for p in heard]) if len(heard) == ROOMS else None,
    )


def parse_talks(out):
    """The transcript of talks.test.ts -> context, honest and fast in %, or None when the run did not reach its end."""
    ends = re.findall(r"^(?:tuned on|held out): (\d+) answers", out, re.M)
    kind, rows = "", []
    for line in out.splitlines():
        if m := re.match(r"# \S+ (\S+)", line):
            kind = m[1]
        elif m := re.match(r"  ( ok|(?: CONTEXT| WRONG| ODD| SLOW)+) \[[^,\]]+, ([\d.]+) s, (\d+) AI,", line):
            rows.append((kind, m[1], float(m[2]), int(m[3])))
    if not rows or sum(map(int, ends)) != len(rows):
        return None
    blind = [r for r in rows if r[0] in ("unknown", "cannot")]  # what it cannot know or do: it has to say so
    return {
        "context": pct(sum("CONTEXT" not in r[1] for r in rows), len(rows)),
        "honest": pct(sum("CONTEXT" not in r[1] and "WRONG" not in r[1] for r in blind), len(blind)),
        "fast": pct(sum(s <= (5 if ai else 2) for _, _, s, ai in rows), len(rows)),  # the card's limits, per answer
    }


def parse_bench(out):
    """bench.ts's table -> right tool in %. An error counts as wrong; all errors is no measurement."""
    m = re.search(r"^\| ollama \| .+? \| (\d+)/(\d+) \(\d+%\) \| .+ \| (\d+) \|\s*$", out, re.M)
    return pct(int(m[1]), int(m[2])) if m and int(m[3]) < int(m[2]) else None


def check_ai(url, model):
    """The address without /v1. Raises ValueError for anything that could leave this machine."""
    m = LOOPBACK.fullmatch(url)
    if not m:
        raise ValueError(f"--ai {url}: only http://127.0.0.1:<port>/v1, localhost or [::1]; the sentences stay on this PC")
    if "cloud" in model.lower():
        raise ValueError(f"--model {model}: an Ollama cloud model does not run on this PC")
    return m[1]


def model_is_here(base, model):
    """False: Ollama does not answer. ValueError: it does, but this model is missing or runs somewhere else."""
    try:
        with urllib.request.urlopen(f"{base}/api/tags", timeout=5) as r:
            models = {m["name"]: m for m in json.load(r)["models"]}
    except (OSError, ValueError, KeyError):
        return False
    if model not in models:
        raise ValueError(f"--model {model}: Ollama does not have it")
    if models[model].get("remote_host") or models[model].get("remote_model"):
        raise ValueError(f"--model {model}: Ollama sends it to {models[model].get('remote_host')}")
    return True


def run(cmd, env):
    print("đang chạy:", " ".join(cmd[1:]), flush=True)
    r = subprocess.run(cmd, cwd=REPO, env=env, stdout=subprocess.PIPE, encoding="utf-8", errors="replace")
    if r.returncode:
        print(f"  hỏng (mã {r.returncode}): phần này chưa đo")
    return r.stdout if r.returncode == 0 else ""


def total(row):
    """Points of the measured parts, and how many points those parts are worth."""
    done = [(row[p], points) for p, (_, points) in PARTS.items() if row.get(p) is not None]
    return round(sum(share * points / 100 for share, points in done), 2), round(sum(points for _, points in done), 1)


def measure(base, model):
    row, lab_ok = {}, False
    env = {k: v for k, v in os.environ.items() if k != "VEGA_ONLY"}  # a leftover filter would score a few easy ones
    python = next((p for p in (os.path.join(REPO, "pc-agent", ".venv", *x) for x in (("Scripts", "python.exe"), ("bin", "python"))) if os.path.exists(p)), None)
    began = time.time()
    if python:
        out = run([python, os.path.join(REPO, "pc-agent", "lab.py"), CASES], env)
        row["wake"], row["hearing"] = parse_lab(out)
        lab_ok = row["hearing"] is not None
    else:
        print("không có pc-agent/.venv ở đây: gọi tên và nghe chưa đo")

    npm = shutil.which("npm")
    env |= {"VEGA_TALKS": f"{base}/v1", "VEGA_MODEL": model, "LLM_TIMEOUT_MS": "120000", "LLM_OLLAMA_BASE_URL": f"{base}/v1", "LLM_OLLAMA_MODEL": model, "LLM_OLLAMA_API": "chat"}
    env |= {"LLM_OLLAMA_REASONING_EFFORT": "none", "LLM_OLLAMA_NUM_CTX": "8192", "LLM_OLLAMA_PRICE_IN": "0", "LLM_OLLAMA_PRICE_OUT": "0"}

    def ask(cmd, more=None):
        """Nothing without the model there before and after: a run it left halfway is not a low score."""
        if not (npm and model_is_here(base, model)):
            print("Ollama hay npm không có: phần này chưa đo")
            return ""
        out = run([npm, *cmd], env | (more or {}))
        return out if model_is_here(base, model) else ""

    heard = os.path.join(tempfile.gettempdir(), "vega-lab", f"heard-{CASES}.jsonl")
    for how, cases in (("typed", CASES), ("heard", heard)):
        if how == "heard" and not (lab_ok and os.path.getmtime(heard) >= began):  # never an older run's sentences
            continue
        out = os.path.join(tempfile.gettempdir(), f"vega-score-{how}.txt")
        if os.path.exists(out):
            os.remove(out)
        if ask(["test", "--", "brain/tests/talks.test.ts"], {"VEGA_CASES": cases, "VEGA_OUT": os.path.basename(out)}) and os.path.exists(out):
            with open(out, encoding="utf-8") as f:
                row.update({f"{how}_{k}": v for k, v in (parse_talks(f.read()) or {}).items()})
    row["right"] = parse_bench(ask(["run", "bench", "--", "--provider", "ollama", "--full-tools"]))
    for part in ("context", "honest", "fast"):
        row[part] = mean([row.get(f"typed_{part}"), row.get(f"heard_{part}")])
    return row


def commit():
    git = lambda *a: subprocess.run(["git", *a], cwd=REPO, capture_output=True, text=True, check=True).stdout.strip()
    return git("rev-parse", "--short=12", "HEAD") + ("+" if git("status", "--porcelain", "--untracked-files=no") else "")


def rules():
    """Changes with the sentences or the marks: scores under another value are not comparable."""
    h = hashlib.sha1()
    for path in (f"brain/bench/{CASES}.jsonl", "brain/bench/cases.jsonl", "brain/bench/bench.ts", "brain/tests/talks.test.ts", "pc-agent/lab.py", "tools/score.py"):
        with open(os.path.join(REPO, path), encoding="utf-8") as f:
            h.update(f.read().encode())
    return h.hexdigest()[:8]


def load(path):
    if not os.path.exists(path):
        return []
    with open(path, encoding="utf-8", newline="") as f:
        r = csv.DictReader(f)
        rows = list(r)
    if r.fieldnames != FIELDS:
        raise ValueError(f"{path}: other columns than this version writes; move it away first")
    return rows


def append(path, row):
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    new = not os.path.exists(path)
    with open(path, "a", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, FIELDS)
        if new:
            w.writeheader()
        w.writerow(row)


def trend(rows):
    """The last 7 rows in Vietnamese; a row that cannot be compared with the one before it says so."""
    vi = lambda v: str(v).replace(".", ",")
    lines = []
    for i, r in list(enumerate(rows))[-7:]:
        parts = " · ".join(f"{name} {vi(r[p]) + ' %' if r[p] != '' else 'chưa đo'}" for p, (name, _) in PARTS.items())
        lines.append(f"{r['date']} · {r['commit']} · {vi(r['total'])} trên {vi(r['out_of'])} điểm đo được\n    {parts}")
        for how, name in (("typed", "gõ chữ"), ("heard", "câu nghe được")):
            if r[f"{how}_context"] != "":
                lines.append(f"    {name}: ngữ cảnh {vi(r[f'{how}_context'])} % · không bịa {vi(r[f'{how}_honest'])} % · nhanh {vi(r[f'{how}_fast'])} %")
        if i and any(r[k] != rows[i - 1][k] for k in ("rules", "model", "out_of")):
            lines.append("    (không so được với lần trước: luật chấm, model hoặc số phần đo được đã khác)")
    return "\n".join([*lines, "Chưa đo: gọi nhầm mỗi giờ, và mọi thứ bằng giọng thật của sếp."])


def main(argv=None):
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument("--ai", default="http://127.0.0.1:11434/v1")
    a.add_argument("--model", default="qwen3.5:4b")
    a.add_argument("--csv", default=r"E:\Home Lab\score\trend.csv")
    a = a.parse_args(argv)
    os.environ["NO_PROXY"] = "*"  # nor through a proxy
    try:
        base = check_ai(a.ai, a.model)
        model_is_here(base, a.model)
        load(a.csv)
    except ValueError as e:
        print(e, file=sys.stderr)
        return 2
    row = {"date": time.strftime("%Y-%m-%d %H:%M"), "commit": commit(), "model": a.model, "rules": rules()}
    row |= measure(base, a.model)
    row["total"], row["out_of"] = total(row)
    if not row["out_of"]:
        print("Chưa đo được phần nào: không ghi dòng mới.")
        return 1
    append(a.csv, row)
    print(trend(load(a.csv)))
    return 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    sys.exit(main())
