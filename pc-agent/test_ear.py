"""python -m unittest discover pc-agent  — the offline-hearing logic of ear.py with fake models: no sherpa-onnx needed."""

import io
import json
import os
import tempfile
import threading
import time
import unittest
from types import SimpleNamespace
from unittest import mock

import numpy as np

import ear
from agent import FRAME, RATE, SttError


def secs(s):
    return np.zeros(int(s * RATE), dtype=np.int16)


class TranscribeTest(unittest.TestCase):
    def test_first_engine_that_answers_and_never_the_cloud(self):
        def broken(a):
            raise RuntimeError("CUDA out of memory")

        lines = []
        self.assertEqual(ear.transcribe(secs(2), [("whisper", broken), ("zipformer", lambda a: "mấy giờ rồi")], lines.append), "mấy giờ rồi")
        self.assertIn("whisper speech to text failed", lines[0])
        self.assertIn("zipformer speech to text (on this PC)", lines[1])
        self.assertNotIn("mấy giờ", " ".join(lines))  # the words never reach the log (finding 77)
        self.assertIn("for 2.0 s: 11 chars, peak 0, 0.0% clipped", lines[1])

    def test_two_recognisers_agree_on_the_words(self):
        for w, dropped, z, want in (
            ("Phụ đố của nước Úc là thân phố nào?", "", "thủ đô của nước úc là thành phố nào", "thủ đô của nước úc là thành phố nào"),
            ("Mấy giờ rồi?", "", "mấy giờ rồi", "Mấy giờ rồi?"),  # the same words: with their capitals and question mark
            ("Có mail mới không?", "", "có mèo mới không", "Có mail mới không?"),
            ("Độ ẩm và CO2 trong phòng.", "", "độ ẩm và có hai trong phòng", "Độ ẩm và CO2 trong phòng."),
            ("Đắm cửa sổ Chrome.", "", "đóng cửa sổ krom", "đóng cửa sổ Chrome."),  # the foreign word is Whisper's, the rest Zipformer's
            ("Tập TV phòng khách lên.", "", "bật tivi phòng khách lên", "bật TV phòng khách lên."),
            ("Vegas ơi, mấy dờ rồi?", "", "vê ga ơi mấy giờ rồi", "Vegas ơi, mấy giờ rồi?"),
            ("Mở Spotify", "", "mở", "Mở Spotify"),  # Zipformer heard nothing there
            ("", "Mấy giờ rồi.", "bấy giờ rồi", "Mấy giờ rồi."),  # said, not the hint read back
            ("", "Tập trung 25 phút.", "đóng cửa sổ chôm", ""),
            ("", "", "ờ", ""),  # noise: Zipformer makes words of it
            ("Tắt đèn.", "", "", "Tắt đèn."),
        ):
            def whisper(audio):
                whisper.dropped = dropped
                return w

            self.assertEqual(ear.transcribe(secs(2), [("whisper", whisper), ("zipformer", lambda a: z)], lambda m: None), want)
        for t in ("nghiêng nghiêng khuỷu tay", "hoà thuận nguyễn quyết", "tắt quạt phòng ngủ 25 phút", "giặt giũ gì đó", "yêu quý uống rượu"):
            self.assertFalse(ear.foreign(t), t)

    def test_a_hint_phrase_whisper_is_unsure_of_is_dropped(self):
        # from the bench (docs/stt-local.md): mangled clips that came back as a hint command, and real ones
        self.assertTrue(ear.echoes_prompt("Tập trung 25 phút.", -0.457))
        self.assertTrue(ear.echoes_prompt("Phòng ngay, tập trung 25 phút.", -0.984))
        self.assertFalse(ear.echoes_prompt("Tập trung 25 phút.", -0.005))  # said clearly
        self.assertFalse(ear.echoes_prompt("Phòng ngủ mấy độ.", -0.26))
        self.assertFalse(ear.echoes_prompt("Bật này có lịch hình không?", -0.53))  # unsure, but no hint phrase in it
        self.assertFalse(ear.echoes_prompt("Đun nước đi", -0.5, prompt="Đun"))  # one-word pieces of a hint do not count

    def test_level_shows_a_mic_set_too_high(self):
        a = np.array([0, 1000, -32768, 32767, 500, 0, 0, 0], dtype=np.int16)
        self.assertEqual(ear.level(a), "peak 32768, 25.0% clipped")

    def test_every_engine_failing_or_none_installed_is_said_not_sent(self):
        def broken(a):
            raise RuntimeError("no GPU")

        with self.assertRaises(SttError) as e:
            ear.transcribe(secs(2), [("whisper", broken)], lambda m: None)
        self.assertEqual(e.exception.code, "unheard")
        with self.assertRaises(SttError) as e:
            ear.transcribe(secs(2), [], lambda m: None)
        self.assertEqual(e.exception.code, "no_stt")

    def test_invented_sentences_are_dropped_as_the_brain_does(self):
        # what Whisper wrote for commands played through the laptop speaker into the Intel array mic (docs/stt-local.md)
        for made_up in ["Hãy subscribe cho kênh La La School Để không bỏ lỡ những video hấp dẫn", "Cảm ơn bạn đã theo dõi.", "Hãy đăng ký kênh để ủng hộ kênh của mình nhé.", "Độ ẩm, CO2. Nhắc tôi 3 giờ chiều.", "nguồn, nguồn, nguồn, nguồn."]:
            self.assertEqual(ear.clean(made_up), "", made_up)
        self.assertEqual(ear.clean("Bật đèn phòng khách. Cảm ơn các bạn đã theo dõi."), "Bật đèn phòng khách.")
        for real in ["Mấy giờ rồi?", "Lịch hôm nay.", "Phòng ngủ mấy độ, bật đèn giúp.", "Tắt máy tính sau 10 phút."]:
            self.assertEqual(ear.clean(real), real)

    def test_whisper_words_made_up_from_noise_are_dropped(self):
        self.assertTrue(ear.heard(SimpleNamespace(no_speech_prob=0.1, avg_logprob=-0.3)))
        self.assertTrue(ear.heard(SimpleNamespace(no_speech_prob=0.9, avg_logprob=-0.2)))  # sure of the words: kept
        self.assertFalse(ear.heard(SimpleNamespace(no_speech_prob=0.9, avg_logprob=-1.5)))


class WerTest(unittest.TestCase):
    def test_word_error_rate(self):
        from bench_stt import wer

        self.assertEqual(wer("Bật đèn phòng khách.", "bật đèn phòng khách"), 0)
        self.assertEqual(wer("phòng mấy độ", "phòng mỹ đụng"), 2 / 3)  # 0009's misheard example
        self.assertEqual(wer("bật đèn", "bật cái đèn lên"), 1.0)  # two insertions over two words
        self.assertEqual(wer("tắt quạt", ""), 1.0)


class VoiceTest(unittest.TestCase):
    def test_voiceprint_is_the_unit_mean(self):
        vp = ear.voiceprint([[2, 0], [0, 3]])
        np.testing.assert_allclose(vp, [2**-0.5, 2**-0.5], rtol=1e-6)

    def test_leave_one_out_scores(self):
        same = [[1, 0.1], [1, -0.1], [1, 0]]
        self.assertTrue(all(s > 0.98 for s in ear.own_scores(same)))
        self.assertLess(ear.own_scores([[1, 0], [1, 0], [0, 1]])[2], 0.01)  # the odd one out scores low

    def test_threshold_from_data_separates_or_errs_on_the_safe_side(self):
        owner, others = [0.62, 0.70, 0.75, 0.81], [0.12, 0.30, 0.41]
        t = ear.pick_threshold(owner, others)
        self.assertTrue(0.41 < t < 0.62)
        self.assertAlmostEqual(t, (0.41 + 0.62) / 2)
        # overlap: fewest mistakes; of equally good cuts the higher one (a stranger let in is worse than asking again)
        t = ear.pick_threshold([0.5, 0.6, 0.7], [0.55])
        self.assertAlmostEqual(t, 0.575)
        with self.assertRaises(ValueError):
            ear.pick_threshold([0.7], [])

    def test_threshold_never_lets_another_voice_in(self):
        # two quiet owner sentences below one other voice: refusing them is the price, never letting that voice in
        t = ear.pick_threshold([0.60, 0.61, 0.90, 0.92, 0.95], [0.615, 0.30])
        self.assertGreaterEqual(t, 0.615 + ear.MARGIN)
        self.assertAlmostEqual(t, (0.615 + 0.90) / 2)
        # an owner sentence just above another voice: the cut keeps the margin, not the midpoint
        t = ear.pick_threshold([0.64, 0.80, 0.85], [0.61])  # midpoint 0.625 would sit only 0.015 above it
        self.assertAlmostEqual(t, 0.61 + ear.MARGIN)
        # every other voice above every owner sentence: still above them all
        self.assertGreater(ear.pick_threshold([0.3, 0.4], [0.5, 0.9]), 0.9)


class EnrolTest(unittest.TestCase):
    """enrol.main() with a fake model: the owner's scores and the other voices' scores are given; a working file stays put."""

    def run_enrol(self, own, theirs, threshold=None):
        import sys
        from unittest import mock

        import enrol

        vecs = {100 + i: [s, max(0.0, 1 - s * s) ** 0.5] for i, s in enumerate(theirs)}  # cosine s against the voiceprint [1, 0]
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "owner_voice.json")
            with open(path, "w", encoding="utf-8") as f:
                f.write("working")
            patches = [
                mock.patch.object(sys, "argv", ["enrol.py", "--owner", "o", "--others", "x"]),
                mock.patch.object(ear, "speaker_model", return_value=lambda a: np.array(vecs.get(int(a[0]), [1.0, 0.0]), dtype=np.float32)),
                mock.patch.object(enrol, "wavs", side_effect=lambda folder: [np.array([k]) for k in (range(len(own)) if folder == "o" else vecs)]),
                mock.patch.object(ear, "voiceprint", return_value=np.array([1.0, 0.0], dtype=np.float32)),
                mock.patch.object(ear, "own_scores", return_value=own),
                mock.patch.object(ear, "VOICEPRINT", path),
                mock.patch("builtins.print"),
            ]
            if threshold is not None:
                patches.append(mock.patch.object(ear, "pick_threshold", return_value=threshold))
            for p in patches:
                p.start()
            try:
                enrol.main()
                exited = False
            except SystemExit:
                exited = True
            finally:
                for p in patches:
                    p.stop()
            with open(path, encoding="utf-8") as f:
                kept = f.read() == "working"
            return exited, kept, os.listdir(d)

    def test_nothing_saved_when_another_voice_would_pass(self):
        self.assertEqual(self.run_enrol([0.8, 0.82, 0.85, 0.9, 0.91], [0.3], threshold=0.2)[:2], (True, True))

    def test_nothing_saved_when_most_owner_sentences_are_refused(self):
        # owner 0.30-0.35 under other voices at 0.40/0.42: the cut lands above them and refuses every owner sentence
        self.assertEqual(self.run_enrol([0.30, 0.31, 0.32, 0.34, 0.35], [0.40, 0.42])[:2], (True, True))

    def test_nothing_saved_for_a_score_that_is_not_a_number(self):
        self.assertEqual(self.run_enrol([float("nan"), 0.8, 0.82, 0.85, 0.9], [0.3])[:2], (True, True))
        self.assertEqual(self.run_enrol([0.8, 0.82, 0.85, 0.9, 0.91], [0.3], threshold=float("nan"))[:2], (True, True))

    def test_no_other_voice_is_a_clean_exit(self):
        self.assertEqual(self.run_enrol([0.8, 0.82, 0.85, 0.9, 0.91], [])[:2], (True, True))

    def test_a_good_enrolment_replaces_the_file_whole(self):
        exited, kept, files = self.run_enrol([0.8, 0.82, 0.85, 0.9, 0.91], [0.3, 0.4])
        self.assertEqual((exited, kept, files), (False, False, ["owner_voice.json"]))  # no .tmp left behind

class Guided(unittest.TestCase):
    """Recording the owner's voice in the running agent, sentence by sentence, with a fake microphone and model."""

    def setUp(self):
        import enrol
        from test_agent import QUIET, Rig, frames

        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.path = os.path.join(d.name, "owner_voice.json")
        p = mock.patch.object(ear, "VOICEPRINT", self.path)
        p.start()
        self.addCleanup(p.stop)
        self.enrol, self.steps, self.takes, self.saved_before = enrol, [], [], None
        # the owner's frames are loud 2s, a stranger's 3s: the fake model tells them apart by the loudest sample
        embed = lambda a: np.array([1.0, 0.1] if a.max() == 20000 else [0.1, 1.0], dtype=np.float32)  # noqa: E731
        self.voice = enrol.Voice(self.steps.append, lambda: [np.full(16000, 9000, dtype=np.int16)], lambda m: None, embed)
        self.rig = Rig(voice=self.voice)
        self.quiet = frames(QUIET, 0.8)
        self.rig.agent.vad = lambda f: 1.0 if f[0] >= 100 else 0.0
        self.rig.agent.beep = lambda kind: self.play()

    def play(self):
        """After each beep, what the microphone hears next: (loudness, seconds); by default a good sentence of the owner."""
        loud, secs_ = self.takes.pop(0) if self.takes else (20000, 2)
        chunk = [np.full(1280, loud, dtype=np.int16) for _ in range(round(secs_ / 0.08))] + (self.quiet if loud else [])

        def feed():
            while not self.rig.agent.tap:
                time.sleep(0.001)
            for f in chunk:
                self.rig.agent.feed(f)

        threading.Thread(target=feed, daemon=True).start()

    def test_reads_each_sentence_tries_it_and_knows_the_owner(self):
        self.assertTrue(self.rig.agent.enrol())
        self.assertEqual([s["read"] for s in self.steps if s.get("read")][::3], self.enrol.SENTENCES)
        self.assertEqual({k: self.steps[-1][k] for k in ("on", "ok")}, {"on": False, "ok": True})
        self.assertEqual(self.steps[-1]["at"], self.voice.at())
        self.assertEqual(self.rig.spoken[-1], "Em nhận ra giọng sếp rồi.")
        self.assertEqual(self.rig.agent.who(np.full(16000, 20000, dtype=np.int16))[0], "owner")  # at once, no restart
        self.assertEqual(self.rig.agent.who(np.full(16000, 9000, dtype=np.int16))[0], "unknown")
        self.assertEqual((self.rig.agent.mode, self.rig.asked), ("idle", []))  # nothing went to the brain
        with open(self.path, encoding="utf-8") as f:
            self.assertNotIn("audio", f.read())

    def test_says_at_once_what_was_wrong_with_a_sentence(self):
        self.takes = [(20000, 0.5), (900, 2), (0, 8)]
        self.takes.insert(2, (20000, 2))  # the third try of the first sentence is good
        self.rig.agent.enrol()
        said = [s["say"] for s in self.steps]
        again = [self.enrol.AGAIN[k] for k in ("short", "quiet", "nothing")]
        self.assertEqual([s for s in said if s in again], again)
        self.assertTrue(self.steps[-1]["ok"])

    def test_a_game_keeps_it_away_and_ends_it_without_a_word(self):
        import game

        self.addCleanup(game.ON.clear)
        game.ON.set()
        self.rig.agent.enrol()
        self.assertEqual(self.steps, [])  # no step, so no window over the game
        self.assertIn("đang chơi game", self.rig.spoken[-1])
        game.ON.clear()
        self.rig.agent.beep = lambda kind: (game.ON.set(), self.play())  # it starts during the first sentence
        self.rig.spoken.clear()
        self.rig.agent.enrol()
        self.assertEqual(len({s["read"] for s in self.steps if s.get("read")}), 1)
        self.assertFalse(self.steps[-1]["on"])
        self.assertNotIn(self.steps[-1]["say"], self.rig.spoken)
        self.assertIsNone(self.voice.at())
        self.assertEqual(self.rig.agent.mode, "idle")

    def test_three_bad_tries_end_it_and_the_old_voice_stays(self):
        with open(self.path, "w", encoding="utf-8") as f:
            f.write("old")
        self.takes = [(900, 2)] * 3
        self.rig.agent.enrol()
        self.assertFalse(self.steps[-1]["ok"])
        self.assertIn("chưa lưu gì", self.rig.spoken[-1])
        with open(self.path, encoding="utf-8") as f:
            self.assertEqual(f.read(), "old")

    def test_a_voice_it_does_not_know_in_the_try_out_is_not_saved(self):
        self.takes = [(20000, 2)] * len(self.enrol.SENTENCES) + [(9000, 2)] * 3
        self.rig.agent.enrol()
        self.assertFalse(self.steps[-1]["ok"])
        self.assertEqual(self.steps[-1]["say"], "Em chưa nhận ra giọng sếp. Sếp thu lại giúp em nhé.")
        self.assertFalse(os.path.exists(self.path))
        self.assertIsNone(self.rig.agent.who)

    def test_says_it_listens_only_while_the_microphone_is_open(self):
        show, listen, now, seen = self.voice.show, self.rig.agent.listen, [], []
        self.voice.show = lambda s: (show(s), now.append(s["say"]))
        self.rig.agent.listen = lambda *a: (seen.append(now[-1]), listen(*a))[1]
        self.voice.embed = lambda a, embed=self.voice.embed: (seen.append(now[-1]), embed(a))[1]
        self.rig.agent.enrol()
        sentences = len(self.enrol.SENTENCES)
        self.assertEqual(seen[: 2 * sentences], ["Em đang nghe…", "Em nghe xong, đang xem lại câu này…"] * sentences)

    def test_stop_ends_it_without_a_word(self):
        self.takes = []
        self.rig.agent.beep = lambda kind: self.rig.agent.stop()
        self.rig.agent.enrol()
        self.assertEqual((self.steps[-1]["ok"], self.steps[-1]["say"], self.rig.agent.mode), (False, "", "idle"))
        self.assertFalse(os.path.exists(self.path))

    def test_by_voice_and_never_for_a_stranger(self):
        from agent import VOICE_ACT

        for t in ("Thu giọng của tôi.", "đăng ký giọng nói của tôi nhé", "VEGAS, thu lại giọng của tôi", "ghi âm giọng tôi", "Học giọng của anh đi"):
            self.assertTrue(VOICE_ACT.match(t) and VOICE_ACT.match(t)["enrol"], t)
        for t in ("Xoá giọng của tôi", "xóa giọng nói của tôi đi", "quên giọng tôi đi"):
            self.assertTrue(VOICE_ACT.match(t) and VOICE_ACT.match(t)["forget"], t)
        for t in ("thu giọng", "đổi giọng của em", "nhớ giọng hát của mẹ tôi", "xoá ghi chú của tôi", "nhắc tôi thu giọng của tôi"):
            self.assertFalse(VOICE_ACT.match(t), t)
        a = self.rig.agent
        a.who = lambda audio: ("unknown", 0.1)
        for t in ("thu giọng của tôi", "xoá giọng của tôi"):
            self.rig.text = t
            a.mode = "busy"
            a.handle([np.full(1280, 9000, dtype=np.int16)])
            self.assertIn("chưa nhận ra giọng sếp", self.rig.spoken[-1])
        self.assertEqual((self.steps, self.rig.asked), ([], []))

    def test_forget_deletes_it_all(self):
        a = self.rig.agent
        a.enrol()
        self.rig.text = "xoá giọng của tôi"
        a.mode = "busy"
        a.handle([np.full(1280, 20000, dtype=np.int16)])
        self.assertEqual((os.path.exists(self.path), a.who, self.steps[-1]), (False, None, {"on": False, "at": None}))

    def test_the_speaker_model_must_be_the_right_file(self):
        with mock.patch.object(ear, "SPEAKER_MODEL", self.path + ".onnx"), mock.patch.object(ear, "urlopen", return_value=io.BytesIO(b"something else")):
            with self.assertRaises(OSError):
                ear.fetch_speaker_model(lambda m: None)
            self.assertFalse(os.path.exists(self.path + ".onnx"))


class LoadVoice(unittest.TestCase):
    def test_load_voice_owner_or_unknown(self):
        self.assertIsNone(ear.load_voice(lambda a: [1, 0], log=lambda m: None, path="nope.json"))
        with tempfile.TemporaryDirectory() as d:
            p = os.path.join(d, "owner_voice.json")
            with open(p, "w", encoding="utf-8") as f:
                json.dump({"embedding": [1, 0], "threshold": 0.5, "sentences": 10}, f)
            vec = {}
            who = ear.load_voice(lambda a: vec["v"], log=lambda m: None, path=p)
            vec["v"] = [3, 1]
            self.assertEqual(who(secs(1))[0], "owner")
            vec["v"] = [1, 3]
            self.assertEqual(who(secs(1))[0], "unknown")

    def test_voice_required_without_voiceprint_makes_everyone_a_stranger(self):
        quiet = lambda m: None  # noqa: E731
        self.assertIsNone(ear.require_voice(None, False, quiet))  # the PC: no voiceprint, no tag (brief 0023 E3)
        self.assertEqual(ear.require_voice(None, True, quiet)(secs(1)), ("unknown", 0.0))  # the Pi 3's ear
        enrolled = lambda a: ("owner", 0.9)  # noqa: E731
        self.assertIs(ear.require_voice(enrolled, True, quiet), enrolled)


class EventsTest(unittest.TestCase):
    def setUp(self):
        self.t = 0.0
        self.ev = ear.Events(clock=lambda: self.t)

    def feed(self, scores, n=1):
        out = []
        for _ in range(n):
            out += self.ev.feed(scores)
            self.t += 1
        return out

    def test_a_doorbell_counts_after_two_windows_once(self):
        self.assertEqual(self.feed({"Doorbell": 0.8}), [])
        self.assertEqual(self.feed({"Ding-dong": 0.7}), [("doorbell", 0.7)])
        self.assertEqual(self.feed({"Doorbell": 0.8}, 5), [])  # the same ring: once

    def test_a_single_window_or_a_weak_score_is_not_an_event(self):
        self.assertEqual(self.feed({"Knock": 0.9}) + self.feed({}) + self.feed({"Knock": 0.9}), [])
        self.assertEqual(self.feed({"Smoke detector, smoke alarm": 0.2}, 10), [])
        self.assertEqual(self.feed({"Speech": 0.99, "Music": 0.9}, 10), [])  # not watched

    def test_alarm_needs_three_water_a_minute(self):
        self.assertEqual(self.feed({"Fire alarm": 0.6}, 2), [])
        self.assertEqual(self.feed({"Fire alarm": 0.6}), [("smoke_alarm", 0.6)])
        self.assertEqual(self.feed({"Water tap, faucet": 0.5}, 59), [])
        self.assertEqual(self.feed({"Sink (filling or washing)": 0.5}), [("water_running", 0.5)])

    def test_an_alarm_that_keeps_ringing_alerts_again_only_after_the_cooldown(self):
        alarm = {"Smoke detector, smoke alarm": 0.9}
        self.assertEqual(len(self.feed(alarm, 3)), 1)
        self.feed({})  # a gap breaks the run
        self.assertEqual(self.feed(alarm, 3), [])  # within 120 s
        self.t += ear.COOLDOWN_S
        self.feed({})
        self.assertEqual(len(self.feed(alarm, 3)), 1)

    def test_an_alarm_that_never_stops_alerts_every_cooldown(self):
        fired = self.feed({"Fire alarm": 0.9}, 600)  # 10 minutes, one window a second
        self.assertEqual(len(fired), 5)  # at 2 s, then every 120 s

    def test_a_running_tap_alerts_every_30_minutes_not_every_2(self):
        water = {"Water tap, faucet": 0.6}
        self.assertEqual(len(self.feed(water, 30 * 60)), 1)  # at 59 s; the next is due at 30:59
        self.assertEqual(len(self.feed(water, 60)), 1)  # 31 minutes: the second, at 30:59
        self.assertEqual(ear.Events().cooldown["smoke_alarm"], ear.COOLDOWN_S)  # alarms keep the 2 minutes

    def test_a_beep_inside_the_cooldown_does_not_hide_the_real_alarm(self):
        alarm = {"Fire alarm": 0.9}
        self.assertEqual(len(self.feed(alarm, 5)), 1)  # a test press
        self.feed({}, 55)
        self.assertEqual(len(self.feed(alarm, 340)), 3)  # rings for good from 60 s: reported at 122 s, 242 s, 362 s

    def test_every_watched_label_maps_to_a_known_event(self):
        self.assertEqual(set(ear.LABELS.values()), set(ear.NEED))
        self.assertEqual(set(ear.NEED), {"smoke_alarm", "doorbell", "knock", "glass_break", "water_running", "car_horn"})  # contract SOUND_EVENTS


class ListenerTest(unittest.TestCase):
    def frame(self, n):
        return np.full(FRAME, n, dtype=np.int16)

    def test_two_second_windows_about_once_a_second_and_events_emitted(self):
        windows, emitted = [], []
        tag = lambda a: (windows.append(a.copy()), {"Doorbell": 0.9})[1]  # noqa: E731
        lis = ear.EventListener(tag, ear.Events(), lambda e, p: emitted.append(e), log=lambda m: None, run=lambda fn: fn())
        for i in range(60):  # 4.8 s
            lis.feed(self.frame(i))
        self.assertEqual([len(w) for w in windows], [2 * RATE] * 3)  # every 12th frame once 25 are buffered: 36, 48, 60
        self.assertEqual([int(w[-1]) for w in windows], [35, 47, 59])  # each ends with the newest frame
        self.assertEqual(emitted, ["doorbell"])

    def test_a_busy_tagger_drops_windows_instead_of_queueing(self):
        pending = []
        lis = ear.EventListener(lambda a: {}, ear.Events(), lambda e, p: None, log=lambda m: None, run=pending.append)
        for i in range(100):
            lis.feed(self.frame(i))
        self.assertEqual(len(pending), 1)  # the first never finished: the rest were dropped
        pending[0]()
        for i in range(12):
            lis.feed(self.frame(i))
        self.assertEqual(len(pending), 2)

    def test_a_model_error_does_not_stop_listening(self):
        logs = []

        def boom(a):
            raise RuntimeError("onnx")

        lis = ear.EventListener(boom, ear.Events(), lambda e, p: None, log=logs.append, run=lambda fn: fn())
        for i in range(48):
            lis.feed(self.frame(i))
        self.assertEqual(len(logs), 2)
        self.assertFalse(lis.busy)

    def test_reset_forgets_the_audio(self):
        lis = ear.EventListener(lambda a: {}, ear.Events(), lambda e, p: None, log=lambda m: None, run=lambda fn: fn())
        for i in range(30):
            lis.feed(self.frame(i))
        lis.reset()
        self.assertEqual((len(lis.buf), lis.n), (0, 0))


if __name__ == "__main__":
    unittest.main()
