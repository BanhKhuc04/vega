"""echo.py on a made-up room, and duck.py on a made-up mixer: no speakers, no microphone."""

import json
import os
import tempfile
import unittest
from unittest import mock

import numpy as np

import duck
import echo


def voice(seconds, seed):
    """Syllables of band noise: loud and soft like speech."""
    rng = np.random.default_rng(seed)
    n = int(seconds * echo.RATE)
    f = np.fft.rfft(rng.normal(size=n))
    hz = np.fft.rfftfreq(n, 1 / echo.RATE)
    a = np.fft.irfft(f * (hz > 200) / (1 + (hz / 900) ** 2), n)
    a *= np.repeat(rng.uniform(0.05, 1, n // 2400 + 1), 2400)[:n]
    return a / np.abs(a).max()


class EchoTest(unittest.TestCase):
    def answer(self, e, owner=None, rate=22050):
        """One answer of 6 s, 0.4 s late in the mic with the room's own echoes; the owner from second 4 on."""
        said = voice(6, 1)
        room = np.zeros(2000)
        room[[0, 90, 600, 1700]] = 0.3, -0.12, 0.08, 0.04
        mic = np.concatenate([np.zeros(6400), np.convolve(said, room)])[: len(said)] * 32768
        mic += np.random.default_rng(3).normal(0, 20, len(mic))
        if owner is not None:
            mic[4 * echo.RATE :] += owner[: len(mic) - 4 * echo.RATE]
        played = np.interp(np.arange(6 * rate) * echo.RATE / rate, np.arange(len(said)), said)
        e.start()
        out, step = [], rate // 20 + 1  # chunks whose length at 16 kHz is no whole number
        chunks = iter([played[i : i + step] for i in range(0, len(played), step)])
        fed = 0
        for i in range(0, len(mic) - 1280 + 1, 1280):
            while fed * echo.RATE / rate < i + 1280 and (c := next(chunks, None)) is not None:
                e.played(c, rate)
                fed += len(c)
            c = e.clean(mic[i : i + 1280].astype(np.int16))
            out.append(np.zeros(1280) if c is None else c)
        return mic, np.concatenate(out).astype(float)

    def test_vegas_goes_and_the_owner_stays(self):
        e = echo.Echo()
        self.answer(e)
        mic, left = self.answer(e)
        end = slice(4 * echo.RATE, 6 * echo.RATE - 1280)
        self.assertLess(np.mean(left[end] ** 2), np.mean(mic[end] ** 2) / 100)  # 20 dB
        owner = voice(2, 7) * 8000
        _, left = self.answer(e, owner)
        got, want = left[end], owner[: end.stop - end.start]
        self.assertGreater(np.mean(got**2), np.mean(want**2) / 8)

    def test_nothing_before_the_delay_is_known(self):
        e = echo.Echo()
        self.assertIsNone(e.clean(np.zeros(1280, np.int16)))
        e.played(np.zeros(8000), 16000)
        for _ in range(30):  # it plays silence: there is nothing to find
            self.assertIsNone(e.clean(np.zeros(1280, np.int16)))


class DuckTest(unittest.TestCase):
    def setUp(self):
        self.path = os.path.join(tempfile.mkdtemp(), "ducked.json")
        self.mixer = {"youtube": [0.5, 0.8], "quiet": [0.0, 1.0]}  # program: [peak, volume]

    def others(self, act):
        for name, (peak, volume) in self.mixer.items():
            new = act(name, peak, volume)
            if new is not None:
                self.mixer[name][1] = new

    def duck(self):
        with mock.patch.object(duck.threading, "Thread"):  # `set` is called here, not in the thread
            return duck.Duck(print, self.others, self.path)

    def test_down_while_talking_and_back(self):
        d = self.duck()
        d.set(True)
        d.set(True)  # listening, thinking: once
        self.assertAlmostEqual(self.mixer["youtube"][1], 0.16)
        self.assertEqual(self.mixer["quiet"][1], 1.0)
        d.set(False)
        self.assertEqual(self.mixer["youtube"][1], 0.8)
        self.assertFalse(os.path.exists(self.path))

    def test_the_owners_own_change_stays_and_a_crash_is_put_right(self):
        d = self.duck()
        d.set(True)
        self.mixer["youtube"][1] = 0.4
        d.set(False)
        self.assertEqual(self.mixer["youtube"][1], 0.4)
        d.set(True)
        with open(self.path, encoding="utf-8") as f:
            self.assertIn("youtube", json.load(f))
        self.duck().set(False)  # VEGAS was killed, and starts again
        self.assertAlmostEqual(self.mixer["youtube"][1], 0.4)

    def test_playing(self):
        self.assertTrue(duck.playing(self.others))
        self.mixer["youtube"][0] = 0.0
        self.assertFalse(duck.playing(self.others))

        def none(_):
            raise OSError("no speakers")

        self.assertFalse(duck.playing(none))

    def test_who_records(self):
        def recording(*pids):
            return lambda act, mics: [act(p) for p in pids]

        def none(*_, **__):
            raise OSError("no microphone")

        names = lambda: {7: "zalocall", 9: "steam"}  # noqa: E731
        self.assertEqual(duck.recorder(recording(0, 7, 9), names), "zalocall")
        self.assertEqual(duck.recorder(recording(8), names), "?")  # closed meanwhile
        self.assertEqual(duck.recorder(recording(0), names), "")
        self.assertEqual(duck.recorder(recording(), none), "")
        self.assertEqual(duck.recorder(none, names), "")
        self.assertEqual(duck.recorder(recording(7), none), "")
