"""python -m unittest discover pc-agent  — no microphone, no model: frames carry a marker the fake wake/VAD read."""

import io
import json
import re
import threading
import time
import unittest
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest import mock

import numpy as np

from agent import FRAME, PROBLEM, Agent, Config, Robot, SttError, cards_of, get_tts, lang_of, load_env_file, post_stt, to_wav

QUIET, WAKE, SPEECH = 0, 1, 2


def frames(kind, seconds):
    return [np.full(FRAME, kind, dtype=np.int16) for _ in range(round(seconds / 0.08))]


class Rig:
    """An Agent wired to recorders; ask/stt answers can be swapped per test."""

    def __init__(self, **kw):
        self.events, self.states, self.sent, self.asked, self.spoken, self.beeps, self.resets = [], [], [], [], [], [], 0
        self.text = kw.pop("text", "phòng mấy độ")
        self.answer = kw.pop("answer", {"result": "Bedroom 25.0°C"})
        self.stt_error = kw.pop("stt_error", None)
        self.speakers, self.follows = [], []
        who, voice = kw.pop("who", None), kw.pop("voice", None)
        kw_agent = {k: kw.pop(k) for k in ("show", "read", "panels", "playing", "recorder", "echo", "vad_over", "wake_over", "drop", "again") if k in kw}

        def stt(audio):
            self.sent.append(audio)
            if self.stt_error:
                raise SttError(self.stt_error)
            return self.text

        def reset():
            self.resets += 1

        self.agent = Agent(
            Config(**kw),
            wake=lambda f: 1.0 if f[0] == WAKE else 0.0,
            wake_reset=reset,
            vad=lambda f: 1.0 if f[0] == SPEECH else 0.0,
            stt=stt,
            ask=lambda t, s, follow=False: (self.asked.append(t), self.speakers.append(s), self.follows.append(follow), self.answer)[3],
            speak=self.spoken.append,
            beep=self.beeps.append,
            state=self.states.append,
            log=lambda m: None,
            run=lambda fn: fn(),
            who=who,
            voice=voice,
            **kw_agent,
        )

    def feed(self, *chunks):
        for chunk in chunks:
            for f in chunk:
                self.agent.feed(f)


class AgentTest(unittest.TestCase):
    def test_wake_record_until_silence_send_ask_speak(self):
        r = Rig()
        r.feed(frames(QUIET, 1), frames(WAKE, 0.08), frames(QUIET, 0.3), frames(SPEECH, 1.2), frames(QUIET, 0.8))
        self.assertEqual(r.beeps, ["wake"])
        self.assertEqual(len(r.sent), 1)
        self.assertEqual(r.sent[0].dtype, np.int16)
        self.assertAlmostEqual(len(r.sent[0]) / 16000, 0.3 + 1.2 + 0.72, delta=0.1)  # wake word itself is not sent
        self.assertEqual(r.asked, ["phòng mấy độ"])
        self.assertEqual(r.spoken, ["Bedroom 25.0°C"])
        self.assertEqual(r.states, ["listening", "thinking", "speaking", "follow"])
        self.assertEqual(r.agent.mode, "follow")

    def test_the_times_of_a_turn_are_logged(self):
        r, lines, clock = Rig(), [], [100.0]
        r.agent.log = lines.append

        def takes(seconds, then):
            clock[0] += seconds
            return then

        def speak(text):
            r.agent.sounds(takes(0.3, 0.1))  # made in 0.3 s, heard 0.1 s later
            r.agent.sounds(takes(5, 0.1))  # the rest of the answer

        r.agent.stt = lambda a: takes(0.5, r.text)
        r.agent.ask = lambda t, s, follow=False: takes(2, r.answer)
        r.agent.speak = speak
        times = lambda: [x for x in lines if "times" in x]  # noqa: E731
        with mock.patch("agent.time.monotonic", lambda: clock[0]):
            self.command(r)
            line = "[agent] times: silence 0.72 s, hearing 0.50 s, brain 2.00 s, voice 0.40 s, in all 3.62 s"
            self.assertEqual(times(), [line])
            r.agent.stop()
            r.agent.type("phòng mấy độ")  # typed: nobody waited for the hearing
            self.assertEqual(times(), [line])
            r.agent.stop()
            r.answer = {"result": "", "ignored": True}  # said to someone else: no voice
            self.command(r)
        self.assertEqual(times()[1:], ["[agent] times: silence 0.72 s, hearing 0.50 s, brain 2.00 s, in all 3.22 s"])

    def test_the_lab_joins_a_pause_as_the_microphone_does(self):
        from lab import end_of

        sound = frames(SPEECH, 1) + frames(QUIET, 0.96) + frames(SPEECH, 1) + frames(QUIET, 2)
        levels = [float(f[0] == SPEECH) for f in sound]
        whole = len(frames(SPEECH, 1)) * 2 + 12  # its last word
        self.assertGreater(end_of(Config(), sound, levels, 0.9), whole)  # the owner goes on while the words are made out
        self.assertLess(end_of(Config(), sound, levels, 0.1), whole)  # too late: the first half went to the brain
        self.assertIsNone(end_of(Config(), frames(QUIET, 6), [0.0] * 75, 0.5))

    def command(self, r):
        r.feed(frames(WAKE, 0.1), frames(SPEECH, 1), frames(QUIET, 0.8))

    def test_a_stop_in_the_follow_window_ends_it(self):
        r = Rig()
        self.command(r)
        self.assertTrue(r.agent.stop())
        self.assertEqual((r.agent.mode, r.states[-1]), ("idle", "idle"))
        r.feed(frames(SPEECH, 1), frames(QUIET, 0.8))
        self.assertEqual(len(r.asked), 1)  # the next sentence needs the wake word again
        self.assertFalse(r.agent.stop())  # nothing left to stop

    def test_a_stop_while_speaking_hushes_and_ends_in_idle(self):
        r = Rig()
        hushed = []
        r.agent.hush = lambda: hushed.append(1)
        r.agent.speak = lambda t: r.agent.stop()  # the owner taps the orb while VEGAS speaks
        self.command(r)
        self.assertEqual(hushed, [1])
        self.assertEqual((r.agent.mode, r.states[-1]), ("idle", "idle"))

    def test_a_stop_just_after_the_voice_still_ends_in_idle(self):
        r = Rig()
        r.agent.wake_reset = lambda: r.agent.mode == "busy" and r.agent.answered and r.agent.stop()  # lands in handle's finally
        self.command(r)
        self.assertEqual(r.agent.mode, "idle")

    def test_a_stop_while_thinking_reads_nothing(self):
        r = Rig()
        r.agent.ask = lambda t, s: (r.agent.stop(), r.answer)[1]
        self.command(r)
        self.assertEqual(r.spoken, [])
        self.assertEqual(r.agent.mode, "idle")

    def test_stop_phrases_send_nothing(self):
        from agent import STOP

        for said in ("Thôi.", "thôi dừng lại", "Thôi, dừng lại!", "Dừng.", "dừng lại", "Ok thôi", "Thôi được rồi.", "Im đi",
                     "Stop.", "Thôi nhé", "Đủ rồi."):
            self.assertTrue(STOP.match(said), said)
            r = Rig(text=said)
            self.command(r)
            self.assertEqual((r.asked, r.agent.mode), ([], "idle"), said)
        for said in ("tắt đèn thôi", "dừng nhạc", "thôi tắt đèn đi", "ngừng phát nhạc", "phòng mấy độ"):
            self.assertFalse(STOP.match(said), said)

    def test_the_wake_word_said_again_is_not_a_question(self):
        r = Rig(text="hây")  # all that Zipformer made of it
        self.command(r)
        self.assertEqual((r.asked, r.agent.mode), ([], "listening"))
        r = Rig(text="Hoi Vegas!")
        self.command(r)
        self.assertEqual(r.asked, [])
        self.assertEqual(r.agent.mode, "listening")  # it listens for the question that comes next
        self.assertEqual(r.beeps[-1], "wake")
        for said, sent in (("Hai Vegas. Mấy giờ rồi?", "Mấy giờ rồi?"), ("Vegas, phòng mấy độ", "phòng mấy độ"),
                           ("Ê Vê-ga bật đèn", "bật đèn"), ("Mở Vegas trên máy tính", "Mở Vegas trên máy tính"),
                           ("Mấy giờ rồi? Để em xem.", "Mấy giờ rồi")):  # its own voice under the end
            r = Rig(text=said)
            self.command(r)
            self.assertEqual(r.asked, [sent], said)

    def test_the_wake_word_while_speaking_stops_it_and_listens(self):
        r = Rig()
        hushed = []
        r.agent.hush = lambda: hushed.append(1)
        r.agent.speak = lambda t: [r.agent.feed(f) for f in frames(WAKE, 0.1)]  # the mic hears "Hey VEGAS" mid-answer
        self.command(r)
        self.assertEqual(hushed, [1])
        self.assertEqual(r.agent.mode, "listening")
        r = Rig(barge_in=False)
        r.agent.hush = lambda: hushed.append(2)
        r.agent.speak = lambda t: [r.agent.feed(f) for f in frames(WAKE, 0.1)]
        self.command(r)
        self.assertEqual((hushed, r.agent.mode), ([1], "follow"))

    def test_a_pause_for_breath_does_not_cut_the_sentence(self):
        r = Rig()
        texts = iter(["mở bài", "mở bài Chạy ngay đi"])

        def stt(audio):
            r.sent.append(audio)
            if len(r.sent) == 1:
                r.feed(frames(SPEECH, 0.8))  # goes on while the first half is being heard
            return next(texts)

        r.agent.stt = stt
        self.command(r)
        self.assertEqual((r.agent.mode, r.asked), ("listening", []))
        r.feed(frames(QUIET, 0.8))
        self.assertEqual(r.asked, ["mở bài Chạy ngay đi"])
        self.assertGreater(len(r.sent[1]) / 16000, 2.4)  # both halves and the pause
        self.assertEqual(r.spoken, ["Bedroom 25.0°C"])

    def test_a_reminder_is_read_only_when_nothing_goes_on(self):
        r = Rig(panels=lambda text, who: self.fail("not a question"))
        self.assertTrue(r.agent.say("Nhắc sếp: tắt bếp"))
        self.assertEqual((r.spoken, r.asked, r.states, r.agent.mode), (["Nhắc sếp: tắt bếp"], [], ["speaking", "idle"], "idle"))
        r.feed(frames(WAKE, 0.1))
        self.assertFalse(r.agent.say("Nhắc sếp: tắt bếp"))
        self.assertEqual((len(r.spoken), r.agent.mode), (1, "listening"))

    def test_a_far_voice_does_not_replace_the_question(self):
        for loud, asked in ((200, 1), (600, 2)):
            r = Rig()
            ask, r.agent.vad = r.agent.ask, lambda f: float(np.abs(f).max() > 100)

            def thinking(t, s, r=r, ask=ask, loud=loud):
                if not r.asked:
                    r.feed(frames(loud, 0.8))
                return ask(t, s)

            r.agent.ask = thinking
            r.feed(frames(WAKE, 0.1), frames(1000, 1), frames(QUIET, 1), frames(QUIET, 1))
            self.assertEqual(len(r.asked), asked, loud)

    def test_someone_who_never_stops_talking_is_still_answered(self):
        r = Rig()
        r.agent.stt = lambda audio: (r.sent.append(audio), len(r.sent) < 9 and r.feed(frames(SPEECH, 0.4)))[1] or "phòng mấy độ"
        r.feed(frames(WAKE, 0.1), frames(SPEECH, 22))
        self.assertEqual((len(r.sent), len(r.asked)), (1, 1))

    def changes_its_mind(self, *texts):
        """The owner goes on while VEGAS thinks: the wait ends there (main.py Bus). `texts`: what is heard, one after the other."""
        drops, r = [], None

        def ask(t, s, follow=False):
            r.asked.append(t)
            if len(r.asked) > 1:
                return {"result": "Ngày kia nắng ạ."}
            r.feed(frames(QUIET, 0.4), frames(SPEECH, 1), frames(QUIET, 0.5))
            self.assertEqual(drops, [])  # may still be talking
            r.feed(frames(QUIET, 0.4))
            return {"later": True} if drops else {"result": "never"}

        r = Rig(drop=lambda: drops.append(1), again=lambda: {"result": "Mai mưa ạ."})
        r.agent.ask, r.agent.hum = ask, lambda: False
        texts = list(texts)
        r.agent.stt = lambda audio: texts.pop(0)
        self.command(r)
        r.feed(frames(QUIET, 0.4))
        return r

    def test_a_new_sentence_ends_the_wait_for_the_old_answer(self):
        r = self.changes_its_mind("mai có mưa không", "à ngày kia cơ")
        self.assertEqual((r.asked, r.spoken), (["mai có mưa không", "à ngày kia cơ"], ["Ngày kia nắng ạ."]))

    def test_noise_while_it_thinks_loses_no_answer(self):
        r = self.changes_its_mind("mai có mưa không", "")
        self.assertEqual((r.asked, r.spoken, r.agent.mode), (["mai có mưa không"], ["Mai mưa ạ."], "follow"))

    def test_a_click_while_it_thinks_ends_the_wait(self):
        drops = []
        r = Rig(drop=lambda: drops.append(1))
        r.agent.hum = lambda: False
        r.agent.ask = lambda t, s: (r.agent.stop(), {"later": True})[1]
        self.command(r)
        self.assertEqual((drops, r.spoken, r.agent.mode), ([1], [], "idle"))

    def test_what_is_said_while_vegas_thinks_is_answered_instead(self):
        r = Rig()
        ask = r.agent.ask

        def thinking(t, s):
            if not r.asked:
                r.feed(frames(QUIET, 0.4), frames(SPEECH, 1), frames(QUIET, 0.4))
            return ask(t, s)

        r.agent.ask = thinking
        self.command(r)
        self.assertEqual((r.agent.mode, r.spoken), ("listening", []))
        r.text, r.answer = "à tắt đèn đi", {"result": "Đã tắt đèn."}
        r.feed(frames(QUIET, 0.4))
        self.assertEqual((r.asked, r.spoken), (["phòng mấy độ", "à tắt đèn đi"], ["Đã tắt đèn."]))
        self.assertLess(len(r.sent[1]) / 16000, 2.4)  # the first sentence is not in it

    def test_who_changes_their_mind_sees_at_once_that_vegas_listens(self):
        r = Rig()
        ask, seen = r.agent.ask, []

        def thinking(t, s):
            if not r.asked:
                r.feed(frames(QUIET, 0.4), frames(SPEECH, 0.4))
                seen.append(list(r.states))  # the first answer is still on its way
                r.feed(frames(SPEECH, 0.6), frames(QUIET, 1))
                seen.append(list(r.states))
            return ask(t, s)

        r.agent.ask = thinking
        self.command(r)
        self.assertEqual(seen, [["listening", "thinking", "listening"], ["listening", "thinking", "listening", "thinking"]])

    def test_the_tail_of_the_wake_word_is_not_the_command(self):
        r = Rig()
        r.feed(frames(WAKE, 0.1), frames(SPEECH, 0.24), frames(QUIET, 1.5))  # "...gas", then the owner thinks
        self.assertEqual((r.agent.mode, r.states, r.sent), ("listening", ["listening"], []))
        r.feed(frames(SPEECH, 1), frames(QUIET, 0.8))
        self.assertEqual(r.asked, ["phòng mấy độ"])
        self.assertLess(len(r.sent[0]) / 16000, 3)  # without the tail
        r = Rig()
        r.feed(frames(WAKE, 0.1), frames(SPEECH, 0.24), frames(QUIET, 4))  # nobody speaks: it ends as before
        self.assertEqual((r.agent.mode, r.sent), ("idle", []))

    def test_a_noise_while_vegas_thinks_does_not_lose_the_answer(self):
        r = Rig()
        ask = r.agent.ask
        r.agent.ask = lambda t, s: (r.feed(frames(SPEECH, 0.4)), ask(t, s))[1]
        self.command(r)
        r.text = ""
        r.feed(frames(QUIET, 0.8))
        self.assertEqual((r.asked, r.spoken, r.agent.mode), (["phòng mấy độ"], ["Bedroom 25.0°C"], "follow"))

    def test_a_singer_is_not_the_owner(self):
        r = Rig(playing=lambda: True)
        ask = r.agent.ask
        r.agent.ask = lambda t, s: (r.feed(frames(SPEECH, 1)), ask(t, s))[1]
        self.command(r)
        self.assertEqual((r.spoken, r.agent.mode), (["Bedroom 25.0°C"], "follow"))
        r.feed(frames(SPEECH, 2), frames(QUIET, 1))
        self.assertEqual((len(r.sent), r.agent.mode), (1, "idle"))
        r.feed(frames(WAKE, 0.1), frames(SPEECH, 1), frames(QUIET, 0.8))  # "Hey VEGAS" works all the same
        self.assertEqual(len(r.sent), 2)

    def over_rig(self, talk, **kw):
        """The owner talks over the first answer; the raw mic's frames come without VEGAS's voice."""
        class Clean:
            start = staticmethod(lambda: None)
            clean = staticmethod(lambda f: f * 1000)

        r = Rig(echo=Clean, vad_over=lambda f: f[0] / 2000, **kw)
        r.hushed = []
        r.agent.hush = lambda: r.hushed.append(1)

        def speak(t):
            r.spoken.append(t)
            if len(r.spoken) == 1:
                for f in talk:
                    r.agent.over(f)

        r.agent.speak = speak
        self.command(r)
        return r

    def test_the_owner_talking_over_vegas_stops_it_and_is_heard(self):
        r = self.over_rig(frames(QUIET, 1) + frames(SPEECH, 1.6))
        self.assertEqual((r.hushed, r.agent.mode, r.beeps), ([1], "listening", ["wake"]))
        r.text = "thôi mở bài khác"
        r.feed(frames(QUIET, 0.8))
        self.assertEqual(r.asked, ["phòng mấy độ", "thôi mở bài khác"])
        self.assertGreater(len(r.sent[1]) / 16000, 2.3)  # from the first word on

    def test_half_sure_speech_counts_when_it_is_louder_than_what_is_left_of_vegas(self):
        half = [np.full(FRAME, 1, dtype=np.int16)] * 20  # speech 0.3, left 1000
        for raw, stopped in ((2000, [1]), (4000, [])):
            class Clean:
                start = staticmethod(lambda: None)
                clean = staticmethod(lambda f: np.full(FRAME, 1000, dtype=np.int16))

            r = Rig(echo=Clean, vad_over=lambda f: 0.3)
            hushed = []
            r.agent.hush = lambda: hushed.append(1)
            r.agent.speak = lambda t: [r.agent.over(f * raw) for f in half]
            self.command(r)
            self.assertEqual(hushed, stopped, raw)

    def test_the_raw_microphone_hears_the_wake_word_too_and_one_call_counts_once(self):
        resets = []
        r = Rig(wake_over=(lambda f: float(f[0] == WAKE), lambda: resets.append(1)))
        for f in frames(QUIET, 0.5) + frames(WAKE, 0.16):
            r.agent.over(f)
        self.assertEqual((r.agent.mode, r.beeps, len(resets), r.resets), ("listening", ["wake"], 1, 1))
        r.feed(frames(WAKE, 0.08))
        self.assertEqual(r.beeps, ["wake"])

    def test_vegas_is_not_stopped_by_itself_a_cough_or_music(self):
        self.assertEqual(self.over_rig(frames(QUIET, 3)).hushed, [])
        self.assertEqual(self.over_rig(frames(SPEECH, 0.4) + frames(QUIET, 1) + frames(SPEECH, 0.4)).hushed, [])
        self.assertEqual(self.over_rig(frames(SPEECH, 2), playing=lambda: True).hushed, [])
        self.assertEqual(self.over_rig(frames(SPEECH, 2), barge_in=False).hushed, [])
        r = self.over_rig(frames(SPEECH, 1.6))  # its own voice got through after all
        r.text = "bedroom 25 0"
        r.feed(frames(QUIET, 0.8))
        self.assertEqual((r.asked, r.agent.mode), (["phòng mấy độ"], "idle"))

    def test_nothing_leaves_without_the_wake_word(self):
        r = Rig()
        r.feed(frames(SPEECH, 5), frames(QUIET, 2))
        self.assertEqual((r.sent, r.states), ([], []))

    def test_wake_word_but_no_speech_sends_nothing(self):
        r = Rig()
        r.feed(frames(WAKE, 0.2), frames(QUIET, 3.5))
        self.assertEqual(r.states, ["listening"])  # still waiting: the owner may pause after the wake word
        r.feed(frames(QUIET, 1))
        self.assertEqual(r.sent, [])
        self.assertEqual(r.states, ["listening", "idle"])

    def test_long_command_is_cut_at_20_seconds(self):
        r = Rig()
        r.feed(frames(WAKE, 0.1), frames(SPEECH, 22))
        self.assertLessEqual(len(r.sent[0]) / 16000, 20.1)

    def test_a_tv_after_the_owner_does_not_keep_the_sentence_open(self):
        r = Rig()
        r.agent.vad = lambda f: 1.0 if f[0] else 0.0
        r.agent.wake = lambda f: 1.0 if f[0] == WAKE else 0.0
        r.feed(frames(WAKE, 0.1), frames(4000, 1.5), frames(1500, 0.5), frames(4000, 0.5))  # a word said softly is still the owner
        self.assertEqual(r.sent, [])
        r.feed(frames(800, 1.2))  # and the TV talks on
        self.assertEqual(len(r.sent), 1)
        self.assertAlmostEqual(len(r.sent[0]) / 16000, 1.5 + 0.5 + 0.5 + 0.32, delta=0.1)  # the TV's words are not taken for the owner's
        r.feed(frames(4000, 1), frames(1200, 0.4), frames(0, 2))  # the owner's voice falls away, then silence: nothing is cut
        self.assertAlmostEqual(len(r.sent[1]) / 16000, 1 + 0.4 + 0.6, delta=0.2)

    def test_follow_up_without_wake_word_then_back_to_idle(self):
        r = Rig()
        r.feed(frames(WAKE, 0.1), frames(SPEECH, 1), frames(QUIET, 0.8))
        r.text = "bật đèn phòng khách"
        r.feed(frames(QUIET, 2), frames(SPEECH, 1), frames(QUIET, 0.8))
        self.assertEqual(r.asked, ["phòng mấy độ", "bật đèn phòng khách"])
        self.assertGreater(len(r.sent[1]) / 16000, 1.0 + 0.2)  # the frames just before the speech are kept
        r.feed(frames(QUIET, 6.5))
        self.assertEqual(r.agent.mode, "idle")
        r.feed(frames(SPEECH, 2), frames(QUIET, 1))
        self.assertEqual(len(r.sent), 2)  # back to needing the wake word

    def test_no_follow_up_while_another_program_has_the_microphone(self):
        call, lines = [""], []
        r = Rig(recorder=lambda: call[0])
        r.agent.log = lines.append
        self.command(r)
        self.assertEqual(r.agent.mode, "follow")
        call[0] = "zalocall"  # the phone rings while VEGAS still waits for the next sentence
        r.feed(frames(SPEECH, 1), frames(QUIET, 1))
        self.assertEqual((len(r.sent), r.agent.mode, r.states[-1]), (1, "idle", "idle"))
        self.command(r)  # the wake word is heard all the same, and answered
        self.assertEqual((len(r.asked), len(r.spoken), r.agent.mode, r.states[-1]), (2, 2, "idle", "idle"))
        r.feed(frames(SPEECH, 1), frames(QUIET, 1))
        self.assertEqual(len(r.sent), 2)
        self.assertEqual([x for x in lines if "zalocall" in x], ["[agent] zalocall uses the microphone: it takes the wake word"] * 2)
        call[0] = ""
        self.command(r)
        self.assertEqual(r.agent.mode, "follow")

    def test_said_to_someone_else_after_an_answer_is_not_answered(self):
        r = Rig()
        r.feed(frames(WAKE, 0.1), frames(SPEECH, 1), frames(QUIET, 1))
        r.text, r.answer = "mày ăn cơm chưa", {"result": "", "ignored": True}
        r.feed(frames(SPEECH, 1), frames(QUIET, 1))
        self.assertEqual((r.follows, len(r.spoken), r.beeps, r.agent.mode), ([False, True], 1, ["wake"], "idle"))
        r.text, r.answer = "mấy giờ rồi", {"result": "8 giờ ạ."}
        r.feed(frames(WAKE, 0.1), frames(SPEECH, 1), frames(QUIET, 1))
        r.text = "Hey VEGAS, mai có mưa không"  # the wake word in the follow window: said to VEGAS
        r.feed(frames(SPEECH, 1), frames(QUIET, 1))
        self.assertEqual((r.asked[-1], r.follows[2:], len(r.spoken)), ("mai có mưa không", [False, False], 3))

    def test_noise_in_the_follow_window_is_not_a_command(self):
        r = Rig()
        r.feed(frames(WAKE, 0.1), frames(SPEECH, 1), frames(QUIET, 0.8))
        blips = [f for _ in range(10) for f in frames(SPEECH, 0.16) + frames(QUIET, 0.24)]  # a door, a cough, a TV
        r.feed(blips)
        self.assertEqual(len(r.sent), 1)

    def test_follow_up_counts_the_speech_that_started_it(self):
        r = Rig()
        r.feed(frames(WAKE, 0.1), frames(SPEECH, 1), frames(QUIET, 0.8))
        r.feed(frames(SPEECH, 0.48), frames(QUIET, 0.8))  # 0.48 s >= min_speech_s 0.4: a command, not noise
        self.assertEqual(len(r.sent), 2)

    def hum_rig(self, answer_after, hum_after_s=0.2, **kw):
        """A turn whose brain answers after `answer_after` s; `order` is what the speaker did, in order."""
        r = Rig(hum_after_s=hum_after_s, **kw)
        r.order, r.agent.hum = [], lambda: r.order.append("hum") or True
        r.agent.hush = lambda: r.order.append("hush")
        r.agent.speak = lambda t: r.order.append(t)
        answer = r.answer
        r.agent.ask = lambda t, s: (time.sleep(answer_after), answer)[1]
        return r

    def test_let_me_see_when_the_answer_takes_long(self):
        r = self.hum_rig(0.5)
        self.command(r)
        # once, and what is left of it is cut before the answer, which is said whole
        self.assertEqual(r.order, ["hum", "hush", "Bedroom 25.0°C"])
        self.assertEqual(r.states, ["listening", "thinking", "speaking", "follow"])

    def test_a_quick_answer_a_typed_question_or_a_stop_word_gets_no_let_me_see(self):
        r = self.hum_rig(0)
        self.command(r)
        time.sleep(0.3)  # nor late, over the answer or the owner's next sentence
        self.assertEqual(r.order, ["Bedroom 25.0°C"])
        r = self.hum_rig(0.4)
        r.agent.type("phòng mấy độ")
        self.assertEqual(r.order, ["Bedroom 25.0°C"])
        r = self.hum_rig(0.4, text="Thôi.")
        self.command(r)
        self.assertEqual(r.order, [])

    def test_no_let_me_see_after_an_error_or_a_stop(self):
        r = self.hum_rig(0)

        def fail(_t, _s):
            raise SttError("not_sent")

        r.agent.ask = fail
        self.command(r)
        time.sleep(0.3)
        self.assertEqual(r.order, [PROBLEM["not_sent"]])
        r = self.hum_rig(0)
        r.agent.ask = lambda t, s: (r.agent.stop(), time.sleep(0.4), r.answer)[2]  # the owner taps the orb while VEGAS thinks
        self.command(r)
        self.assertEqual(r.order, ["hush"])

    def test_let_me_see_waits_for_the_owner_to_be_quiet(self):
        r = self.hum_rig(0)

        def talk(_t, _s):
            for _ in range(5):  # someone else in the room talks a little while VEGAS thinks
                r.feed(frames(SPEECH, 0.08))
                time.sleep(0.1)
                r.feed(frames(QUIET, 0.08))
            self.assertEqual(r.order, [])
            r.feed(frames(QUIET, 0.8))
            time.sleep(0.3)
            return r.answer

        r.agent.ask = talk
        self.command(r)
        self.assertEqual(r.order, ["hum", "hush", "Bedroom 25.0°C"])
        self.assertEqual(len(r.sent), 1)  # none of it, nor VEGAS's own voice, became a command

    def test_a_slow_hearing_does_not_say_it_right_before_a_quick_answer(self):
        r = self.hum_rig(0)
        hear = r.agent.stt
        r.agent.stt = lambda a: (time.sleep(0.3), hear(a))[1]
        self.command(r)
        self.assertEqual(r.order, ["Bedroom 25.0°C"])

    def test_a_failing_let_me_see_does_not_harm_the_answer(self):
        r = self.hum_rig(0.4)

        def broken():
            raise OSError("no speaker")

        r.agent.hum = broken
        self.command(r)
        self.assertEqual(r.order, ["Bedroom 25.0°C"])

    def test_goodbye_ends_the_conversation(self):
        r = Rig(text="Tạm biệt.", answer={"result": "Tạm biệt nhé!"})
        r.feed(frames(WAKE, 0.1), frames(SPEECH, 1), frames(QUIET, 0.8))
        self.assertEqual(r.spoken, ["Tạm biệt nhé!"])
        self.assertEqual(r.agent.mode, "idle")
        r.feed(frames(SPEECH, 1), frames(QUIET, 1))
        self.assertEqual(len(r.sent), 1)  # the wake word is needed again

    def test_follow_up_window_is_configurable(self):
        r = Rig(follow_up_s=1)
        r.feed(frames(WAKE, 0.1), frames(SPEECH, 1), frames(QUIET, 0.8), frames(QUIET, 1.2))
        self.assertEqual(r.agent.mode, "idle")

    def test_not_listening_while_busy(self):
        r = Rig()
        r.agent.mode = "busy"
        r.feed(frames(WAKE, 1), frames(SPEECH, 2), frames(QUIET, 1))
        self.assertEqual((r.sent, r.states), ([], []))

    def test_wake_score_reset_after_trigger_and_after_answer(self):
        r = Rig()
        r.feed(frames(WAKE, 0.1), frames(SPEECH, 1), frames(QUIET, 0.8))
        self.assertEqual(r.resets, 2)

    def test_problems_are_said_aloud_never_silent(self):
        for code in ["off", "budget", "minutes", "offline", "provider", "unreachable"]:
            r = Rig(stt_error=code)
            r.feed(frames(WAKE, 0.1), frames(SPEECH, 1), frames(QUIET, 0.8))
            self.assertEqual(r.spoken, [PROBLEM[code]], code)
            self.assertEqual(r.beeps, ["wake", "error"])
            self.assertEqual(r.agent.mode, "idle")
        r = Rig(answer=None)
        r.feed(frames(WAKE, 0.1), frames(SPEECH, 1), frames(QUIET, 0.8))
        self.assertEqual(r.spoken, [PROBLEM["no_answer"]])
        r = Rig()
        r.agent.ask = lambda t, s: (_ for _ in ()).throw(SttError("not_sent"))  # finding 107: the publish failed
        r.feed(frames(WAKE, 0.1), frames(SPEECH, 1), frames(QUIET, 0.8))
        self.assertEqual(r.spoken, [PROBLEM["not_sent"]])
        self.assertNotIn("Đừng nhắc lại", PROBLEM["not_sent"])
        # the brain may still act after the wait (finding 100): never "not answering", always "do not repeat"
        self.assertNotIn("không trả lời", PROBLEM["no_answer"])
        self.assertIn("Đừng nhắc lại", PROBLEM["no_answer"])

    def test_empty_transcript_goes_back_to_idle(self):
        r = Rig(text="")
        r.feed(frames(WAKE, 0.1), frames(SPEECH, 1), frames(QUIET, 0.8))
        self.assertEqual((r.asked, r.spoken, r.agent.mode), ([], [], "idle"))

    def test_speak_reads_the_short_version(self):
        r = Rig(answer={"result": "Long answer [1]", "speak": "Short"})
        r.feed(frames(WAKE, 0.1), frames(SPEECH, 1), frames(QUIET, 0.8))
        self.assertEqual(r.spoken, ["Short"])

    def test_a_typed_question_is_answered_shown_and_read_aloud(self):
        r, shown = Rig(answer={"result": "Long answer", "speak": "Short"}), []
        self.assertTrue(r.agent.type("  mấy giờ rồi  ", shown.append))
        self.assertEqual((r.asked, r.speakers, r.sent), (["mấy giờ rồi"], [None], []))  # no hearing, no voice claim
        self.assertEqual((shown, r.spoken), (["Short"], ["Short"]))
        self.assertEqual(r.states, ["thinking", "speaking", "idle"])
        self.assertEqual(r.agent.mode, "idle")  # no follow-up listening after a typed question

    def test_a_typed_question_shows_the_problem_too(self):
        r, shown = Rig(answer=None), []
        r.agent.type("bật đèn", shown.append)
        self.assertEqual(shown, [PROBLEM["no_answer"]])
        self.assertEqual(r.spoken, [PROBLEM["no_answer"]])

    def test_nothing_typed_or_busy_is_refused(self):
        r = Rig()
        self.assertFalse(r.agent.type("   "))
        r.agent.mode = "busy"
        self.assertFalse(r.agent.type("hello"))
        self.assertEqual(r.asked, [])


PAGES = [{"n": 1, "title": "SCD40", "url": "https://a.example/1", "image": "/show/Zk3v0c9QeT1a"}, {"n": 2, "title": "MH-Z19B", "url": "https://b.example/2", "image": "https://evil.example/x.jpg"}]
SHOWN = {"id": "VOICE-1", "result": "A [1]. B [2].", "speak": "A. B.", "sources": PAGES, "show": [{"n": 2, "say": "A."}, {"n": 1, "say": "B."}]}


class ShowTest(unittest.TestCase):
    """An answer shown while it is read (brief 0050): the cards follow the voice, and go with it."""

    def rig(self, speak=None, can=True, **kw):
        self.log = []
        show = lambda cid, cards: (self.log.append((cid, [c["n"] for c in cards])), self.log.append if can else None)[1]  # noqa: E731
        r = Rig(answer=SHOWN, show=show, read=lambda stopped: self.log.append(("read", stopped)), **kw)

        def says(text, parts=None, at=None):
            r.spoken.append(parts or text)
            for i, _ in enumerate(parts or []):
                at(i)
                if speak:
                    speak(r, i)

        r.agent.speak = says
        return r

    def test_cards_in_the_order_they_are_read_with_a_picture_of_the_pi_only(self):
        cards = cards_of(SHOWN)
        self.assertEqual(cards[0], {"n": 2, "title": "MH-Z19B", "url": "https://b.example/2", "say": "A."})
        self.assertEqual(cards[1], {"n": 1, "title": "SCD40", "url": "https://a.example/1", "say": "B.", "image": "/show/Zk3v0c9QeT1a"})

    def test_what_does_not_fit_is_only_read(self):
        page = PAGES[0]
        for bad in ({"show": None}, {"show": []}, {"sources": None}, {"show": [{"n": 9, "say": "A."}]}, {"show": [{"n": 1, "say": "A."}] * 2}, {"show": [{"n": 1, "say": "x" * 301}]}, {"show": [{"n": 1, "say": ""}]},
                    {"show": [{"n": 1, "say": 5}]}, {"show": "x"}, {"show": [{"n": [1], "say": "A."}]}, {"show": 3}, {"sources": [{**page, "url": "javascript:1"}], "show": [{"n": 1, "say": "A."}]},
                    {"sources": [{**page, "n": n} for n in range(1, 6)], "show": [{"n": n, "say": "x"} for n in range(1, 6)]}):
            self.assertIsNone(cards_of({**SHOWN, **bad}), bad)

    def test_the_card_follows_the_voice_and_all_stand_at_the_end(self):
        r = self.rig()
        said = []
        self.assertTrue(r.agent.type("tìm cảm biến", said.append))
        self.assertEqual(self.log, [("VOICE-1", [2, 1]), 0, 1, 2, ("read", False)])
        self.assertEqual((r.spoken, said), ([["A.", "B."]], []))  # the words are in the window, not beside the orb too

    def test_read_as_before_when_it_may_not_be_shown(self):
        r = self.rig(can=False)
        said = []
        r.agent.type("tìm cảm biến", said.append)
        self.assertEqual((r.spoken, said, self.log[1:]), (["A. B."], ["A. B."], [("read", False)]))

    def test_a_stop_or_hey_vegas_closes_it(self):
        def hey(r, i):
            r.agent.feed(np.full(FRAME, WAKE, dtype=np.int16))

        for cut in (lambda r, i: r.agent.stop(), hey):
            r = self.rig(speak=lambda r, i, cut=cut: i or cut(r, i), barge_in=True)
            r.agent.type("tìm cảm biến")
            self.assertEqual(self.log[-2:], [None, ("read", True)])
            self.assertNotIn(2, self.log)


class ConfigTest(unittest.TestCase):
    def test_speaker_tag_only_when_enrolled(self):
        r = Rig()
        r.feed(frames(WAKE, 0.1), frames(SPEECH, 1), frames(QUIET, 0.8))
        self.assertEqual(r.speakers, [None])  # no voiceprint: untagged, the brain treats it as before
        heard = []
        r = Rig(who=lambda a: (heard.append(len(a)), ("unknown", 0.21))[1])
        r.feed(frames(WAKE, 0.1), frames(SPEECH, 1), frames(QUIET, 0.8))
        self.assertEqual((r.speakers, heard), (["unknown"], [len(r.sent[0])]))  # the same audio as speech to text

    def test_a_failing_voice_check_is_a_stranger(self):
        def broken(_a):
            raise RuntimeError("model")

        r = Rig(who=broken)
        r.feed(frames(WAKE, 0.1), frames(SPEECH, 1), frames(QUIET, 0.8))
        self.assertEqual((r.asked, r.speakers), (["phòng mấy độ"], ["unknown"]))

    def test_no_key_anywhere(self):
        # speech to text goes through the brain: the agent never holds an API key
        self.assertFalse([f for f in Config.__dataclass_fields__ if re.search(r"api|secret|token|(^|_)key$", f)])
        c = Config.from_env({"STT_API_KEY": "gsk_secret", "WAKE_THRESHOLD": "0.7", "VEGA_TTS_URL": ""})
        self.assertNotIn("gsk_secret", repr(c))
        self.assertEqual((c.wake_threshold, c.tts_url), (0.7, ""))

    def test_env_file_never_overrides(self):
        import os
        import tempfile

        with tempfile.NamedTemporaryFile("w", suffix=".env", delete=False, encoding="utf-8") as f:
            f.write("# comment\nWAKE_MODEL=models/hey_vega.onnx\nFOLLOW_UP_S=4\n")
        env = {"FOLLOW_UP_S": "8"}
        load_env_file(f.name, env)
        os.unlink(f.name)
        self.assertEqual(env, {"FOLLOW_UP_S": "8", "WAKE_MODEL": "models/hey_vega.onnx"})

    def test_robot_streamed_equals_whole(self):
        x = np.random.default_rng(1).uniform(-0.5, 0.5, 48000).astype(np.float32)
        whole = Robot(48000)(x)
        r = Robot(48000)
        parts = np.concatenate([r(c) for c in np.split(x, [100, 2000, 2100, 30000])])  # chunks shorter than the delays too
        np.testing.assert_allclose(parts, whole, atol=1e-6)
        self.assertLessEqual(np.abs(whole).max(), 1.0)

    def test_local_voice_env(self):
        c = Config.from_env({"VOICE_LOCAL": " Hải Đăng ", "VOICE_ROBOT": "0.3"})
        self.assertEqual((c.voice_local, c.voice_robot), ("Hải Đăng", 0.3))
        self.assertEqual((Config.from_env({}).voice_local, Config.from_env({}).voice_robot), ("", 0.6))

    def test_robot_zero_is_the_plain_voice(self):
        x = np.linspace(-0.5, 0.5, 1000, dtype=np.float32)
        np.testing.assert_array_equal(Robot(48000, 0)(x), x)

    def test_lang(self):
        self.assertEqual((lang_of("Phòng ngủ 25 độ"), lang_of("Bedroom 25.0°C")), ("vi", "en"))

    def test_wav(self):
        with wave.open(io.BytesIO(to_wav(frames(QUIET, 0.16)))) as w:
            self.assertEqual(w.getnframes(), 2 * FRAME)


class HttpTest(unittest.TestCase):
    """post_stt / get_tts against a tiny stand-in of the brain and vega-voice."""

    reply = (200, "application/json", b'{"text": " ph\\u00f2ng m\\u1ea5y \\u0111\\u1ed9 "}')

    @classmethod
    def setUpClass(cls):
        test = cls

        class H(BaseHTTPRequestHandler):
            def do_POST(self):
                self.rfile.read(int(self.headers["content-length"]))
                self.respond()

            def do_GET(self):
                test.asked = self.path
                self.respond()

            def respond(self):
                status, ctype, body = test.reply
                self.send_response(status)
                self.send_header("content-type", ctype)
                self.send_header("content-length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *a):
                pass

        cls.srv = ThreadingHTTPServer(("127.0.0.1", 0), H)
        cls.url = f"http://127.0.0.1:{cls.srv.server_port}"
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()

    def set(self, status, ctype, body):
        type(self).reply = (status, ctype, body)

    def test_stt_text_and_errors(self):
        self.set(200, "application/json", json.dumps({"text": " phòng mấy độ "}).encode())
        self.assertEqual(post_stt(self.url, b"RIFF"), "phòng mấy độ")
        for status, body, code in [(429, b'{"error":"budget"}', "budget"), (503, b'{"error":"off"}', "off"), (502, b"Bad Gateway", "provider")]:
            self.set(status, "application/json", body)
            with self.assertRaises(SttError) as e:
                post_stt(self.url, b"RIFF")
            self.assertEqual(e.exception.code, code)
        with self.assertRaises(SttError) as e:
            post_stt("http://127.0.0.1:1/voice/stt", b"RIFF", timeout=2)
        self.assertEqual(e.exception.code, "unreachable")

    def test_tts_audio_or_none(self):
        self.set(200, "audio/wav", b"RIFF0000")
        self.assertEqual(get_tts(self.url, "Xin chào", "vi"), b"RIFF0000")
        self.assertIn("local=1", self.asked)  # an answer may be private: never the cloud's voice
        self.set(200, "text/html", b"<html>")
        self.assertIsNone(get_tts(self.url, "Xin chào", "vi"))
        self.assertIsNone(get_tts("http://127.0.0.1:1/voice/tts", "hi", "en", timeout=2))


class PrivacyLog(unittest.TestCase):
    """Finding 77: what was said and answered never reaches agent.log, which rotates instead of growing forever."""

    def test_no_words_in_the_log(self):
        import contextlib

        import main

        lines, out = [], io.StringIO()
        r = Rig(text="nhớ là mình bị tiểu đường type 2", answer={"result": "Mình nhớ 1 điều: #1 mình bị tiểu đường type 2 🔒"})
        r.agent.log = lines.append
        speak = main.make_speak(main.Config(), None)

        def speak_logged(t):
            with contextlib.redirect_stdout(out):
                speak(t)

        r.agent.speak = speak_logged
        r.feed(frames(QUIET, 1), frames(WAKE, 0.08), frames(QUIET, 0.3), frames(SPEECH, 1.2), frames(QUIET, 0.8))
        logged = "\n".join(lines) + "\n" + out.getvalue()
        self.assertIn("[agent] heard: 32 chars", logged)
        self.assertIn("[agent] VEGAS: answered", logged)
        self.assertNotIn("tiểu đường", logged)

    def test_the_log_rotates(self):
        import os
        import tempfile

        import main

        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "agent.log")
            w = main.RotatingLog(path, max_bytes=200, backups=2)
            for i in range(50):
                print(f"line {i:02d} " + "x" * 20, file=w)
            w.h.close()
            self.assertEqual(sorted(os.listdir(d)), ["agent.log", "agent.log.1", "agent.log.2"])
            self.assertLessEqual(os.path.getsize(path), 200)
            with open(path, encoding="utf-8") as f:
                self.assertIn("line 49", f.read())


class RotatingLogErrors(unittest.TestCase):
    def test_a_failed_rollover_never_raises(self):
        import os
        import tempfile
        from unittest import mock

        import main

        with tempfile.TemporaryDirectory() as d:
            w = main.RotatingLog(os.path.join(d, "agent.log"), max_bytes=50, backups=2)
            with mock.patch("os.rename", side_effect=PermissionError("in use")), mock.patch("sys.stderr", w):
                for i in range(20):
                    print(f"line {i:02d} " + "x" * 20, file=w)  # each one would roll over, and the rename fails
            w.h.close()


if __name__ == "__main__":
    unittest.main()
