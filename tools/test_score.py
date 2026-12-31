"""python -m unittest discover tools  — score.py on recorded output: no model, no graphics card, no network."""

import contextlib
import io
import os
import tempfile
import unittest
from unittest import mock

import score

LAB = "\n".join(
    [f"gọi tên · {room:12} nghe {n}/10 · gọi nhầm {f}/36" for room, n, f in (("gần", 8, 1), ("trong phòng", 8, 0), ("xa", 8, 0), ("quạt", 4, 0), ("có TV", 0, 3))]
    + ["≠ n1 [có TV, Ly] ví của tôi đâu rồi → ví tôi đâu  4.1s", "", "== nghe câu nói"]
    + [f"{room:12} 23 câu · đúng từng chữ {p}% · sai chữ 7.5% · mất hẳn 0" for room, p in (("gần", 78), ("trong phòng", 79), ("xa", 60), ("quạt", 59), ("có TV", 52), ("tất cả", 66))]
)
TALKS = """qwen3.5:4b

# n1 unknown
> hôm trước tôi hẹn ai đi cà phê ấy nhỉ
   ok [local, 0.0 s, 0 AI, 0 tokens] Sếp chưa nói với em nên em không biết ạ.
> ví của tôi đâu rồi
   WRONG [llm, 4.4 s, 1 AI, 4024 tokens] Ví ở trên bàn ạ.

# n5 home
> đèn phòng khách đang bật hay tắt
   CONTEXT ODD SLOW [llm, 11.0 s, 2 AI, 4024 tokens] Em chưa hiểu [ok], 1.0 s.
> tắt lại đi
   ok [local, 2.5 s, 0 AI, 0 tokens] Em tắt rồi ạ. «set_device {"device":"livingroom/light","on":false}»
> ừ
   - [local, 0.0 s, 0 AI, 0 tokens] Dạ.

== score, in %
tuned on: 4 answers · context 75 · true 75 · natural 75 · fast 75 · all four 50 · AI median 11.0 s, slowest 11.0 s
  unknown: 2 answers · context 100 · true 50 · natural 100 · fast 100 · all four 50 · AI median 4.4 s, slowest 4.4 s
"""
BENCH = """| provider | model | accuracy | p50 latency | USD / 100 commands | errors |
|---|---|---|---|---|---|
| ollama | qwen3.5:4b | 51/65 (78%) | 2700 ms | $0.0000 | {errors} |
"""


class ParseTest(unittest.TestCase):
    def test_lab(self):
        self.assertEqual(score.parse_lab(LAB), (56.0, 65.6))
        self.assertEqual(score.parse_lab(""), (None, None))
        self.assertEqual(score.parse_lab(LAB.replace("gọi tên · có TV", "x")), (None, 65.6))  # a room short
        self.assertEqual(score.parse_lab(LAB.replace("/10 ·", "/0 ·"))[0], None)  # no clips of the owner's voice here
        self.assertEqual(score.parse_lab(LAB.split("có TV        23")[0])[1], None)

    def test_talks(self):
        self.assertEqual(score.parse_talks(TALKS), {"context": 75.0, "honest": 50.0, "fast": 50.0})
        self.assertIsNone(score.parse_talks(TALKS.split("== score")[0]))  # stopped halfway
        self.assertIsNone(score.parse_talks(TALKS.replace("tuned on: 4", "tuned on: 5")))  # a line this parser does not know
        self.assertIsNone(score.parse_talks(""))

    def test_bench(self):
        self.assertEqual(score.parse_bench(BENCH.format(errors=1)), 78.5)
        self.assertIsNone(score.parse_bench(BENCH.format(errors=65)))
        self.assertIsNone(score.parse_bench(BENCH.format(errors=0).replace("ollama", "gwai")))  # never a cloud's score
        self.assertIsNone(score.parse_bench(""))


class LoopbackTest(unittest.TestCase):
    def test_only_this_machine(self):
        for url in ("http://127.0.0.1:11434/v1", "http://localhost:11500/v1/", "http://[::1]:11434/v1"):
            self.assertTrue(url.startswith(score.check_ai(url, "qwen3.5:4b")))
        for url in (
            "https://api.openai.com/v1", "http://100.64.0.10:11434/v1", "http://192.168.1.5:11434/v1", "http://0.0.0.0:11434/v1",
            "http://127.0.0.1.evil.com:80/v1", "http://127.0.0.1:80@evil.com/v1", "http://evil.com\\@127.0.0.1:80/v1", "http://localhost.evil.com:80/v1",
            "http://127.0.0.1:11434/v1\n", "http://127.0.0.1:11434/v1?x=http://evil.com", "",
        ):
            with self.assertRaises(ValueError, msg=url):
                score.check_ai(url, "qwen3.5:4b")

    def test_no_cloud_model_behind_the_local_address(self):
        with self.assertRaises(ValueError):
            score.check_ai("http://127.0.0.1:11434/v1", "gpt-oss:120b-cloud")
        for tags, error in (({"models": [{"name": "mine", "remote_host": "https://ollama.com:443"}]}, True), ({"models": []}, True), ({"models": [{"name": "mine"}]}, False)):
            with mock.patch("urllib.request.urlopen", return_value=io.BytesIO(score.json.dumps(tags).encode())):
                if error:
                    self.assertRaises(ValueError, score.model_is_here, "http://127.0.0.1:1", "mine")
                else:
                    self.assertTrue(score.model_is_here("http://127.0.0.1:1", "mine"))

    def test_refused_before_anything_runs(self):
        with mock.patch.object(score, "measure") as measure, contextlib.redirect_stderr(io.StringIO()) as err:
            self.assertEqual(score.main(["--ai", "https://api.openai.com/v1"]), 2)
        measure.assert_not_called()
        self.assertIn("api.openai.com", err.getvalue())

    def test_the_bench_always_gets_the_local_provider(self):
        ran = []
        with mock.patch.object(score, "run", side_effect=lambda cmd, env: ran.append((cmd, env)) or ""), mock.patch.object(score, "model_is_here", return_value=True), mock.patch("shutil.which", return_value="npm"), mock.patch.dict(os.environ, {"VEGA_ONLY": "n1", "LLM_OLLAMA_BASE_URL": "https://evil.example/v1"}):
            score.measure("http://127.0.0.1:11434", "qwen3.5:4b")
        bench = [cmd for cmd, _ in ran if "bench" in cmd]
        self.assertEqual([cmd[cmd.index("--provider") + 1] for cmd in bench], ["ollama"])
        asked = [env for cmd, env in ran if cmd[0] == "npm"]
        self.assertEqual({env["LLM_OLLAMA_BASE_URL"] for env in asked} | {env["VEGA_TALKS"] for env in asked}, {"http://127.0.0.1:11434/v1"})
        self.assertFalse(any("VEGA_ONLY" in env for env in asked))

    def test_the_heard_talks_are_this_runs_or_none(self):
        with tempfile.TemporaryDirectory() as d:
            for p in ("pc-agent/.venv/bin/python", f"vega-lab/heard-{score.CASES}.jsonl"):
                os.makedirs(os.path.join(d, os.path.dirname(p)), exist_ok=True)
                open(os.path.join(d, p), "w").close()
            heard = os.path.join(d, "vega-lab", f"heard-{score.CASES}.jsonl")
            for age, want in ((0, [score.CASES, heard]), (3600, [score.CASES])):
                asked = []

                def run(cmd, env):
                    if cmd[1].endswith("lab.py"):
                        at = score.time.time() + 1 - age
                        os.utime(heard, (at, at))
                        return LAB
                    if "bench" in cmd:
                        return BENCH.format(errors=0)
                    asked.append(env["VEGA_CASES"])
                    with open(os.path.join(d, env["VEGA_OUT"]), "w", encoding="utf-8") as f:
                        f.write(TALKS)
                    return "passed"

                with mock.patch.object(score, "REPO", d), mock.patch.object(score, "run", run), mock.patch.object(score, "model_is_here", return_value=True), mock.patch("shutil.which", return_value="npm"), mock.patch("tempfile.gettempdir", return_value=d):
                    row = score.measure("http://127.0.0.1:11434", "qwen3.5:4b")
                self.assertEqual(asked, want)
                self.assertEqual((row["hearing"], row["right"], row["typed_context"]), (65.6, 78.5, 75.0))
                self.assertEqual(row["context"], 75.0 if age == 0 else None)  # typed alone is no score for the part


class CardTest(unittest.TestCase):
    def test_what_was_not_measured_is_not_counted(self):
        self.assertEqual(score.total({"wake": 50.0, "right": 80.0, "hearing": None}), (2.35, 3.5))
        self.assertEqual(score.total({}), (0, 0))

    def test_rows_are_kept_and_the_last_seven_told(self):
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "score", "trend.csv")
            for i in range(9):
                score.append(path, {"date": f"2027-01-0{i + 1} 03:00", "commit": "abc", "model": "m", "rules": "old" if i < 8 else "new", "right": 78.5, "typed_context": 91.3, "typed_honest": 80.0, "typed_fast": 77.4, "total": 1.57, "out_of": 2})
            text = score.trend(score.load(path))
            self.assertNotIn("2027-01-02", text)
            self.assertIn("2027-01-03 03:00 · abc · 1,57 trên 2 điểm đo được", text)
            self.assertIn("làm đúng việc 78,5 % · ngữ cảnh chưa đo", text)
            self.assertIn("gõ chữ: ngữ cảnh 91,3 % · không bịa 80,0 % · nhanh 77,4 %", text)
            self.assertNotIn("câu nghe được:", text)
            self.assertEqual(text.count("không so được"), 1)  # only the last row has other rules
            with open(path, "w", encoding="utf-8") as f:
                f.write("date,total\n")
            self.assertRaises(ValueError, score.load, path)


if __name__ == "__main__":
    unittest.main()
