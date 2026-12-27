"""VEGAS's own voice taken out of the microphone, so the owner can be heard while VEGAS speaks (brief 0054).

The voice that goes to the speakers comes back into the mic, loud enough that the speech detector takes most of it for a person.
What is played is known, so an adaptive filter (partitioned block NLMS in the frequency domain, numpy only) learns how the room
changes it and subtracts that. It needs the microphone raw (main.raw_mic): 20 dB less of a voice it had 5 s to learn, against 12
with the driver's noise filter in between. Only VEGAS's own voice: music from another program is not known here and stays.
"""
import threading

import numpy as np

RATE = 16000
N, PARTS = 256, 16  # 16 ms blocks, a room of 256 ms
STEP = 0.4
LEARN = int(1.2 * RATE)  # this much of the voice, then the delay between the two is known
REACH = int(1.5 * RATE)  # sound card, HDMI and mic buffers together: 0.56 s measured
SURE = 6.0  # the best delay stands this far above the average of all of them
EARLY = 1024  # samples: the loudest path is not always the first, and the filter cannot look ahead


TAIL = 0.6  # of a block's power still in the room one block later
LOUDER, SOFTER = 1.06, 0.985  # what the filter leaves is followed upwards faster than downwards: it settles near the loudest tenth
OVER = 1.5  # and this many times that is taken for VEGAS; more hides a quiet owner, less lets VEGAS through (measured)
BAND = slice(5, 129)  # 300 to 8000 Hz: below it the room hums


class Echo:
    """`played` gets what goes to the speakers, `clean` each mic frame while VEGAS speaks; `start` before each answer. What it
    learned about the room stays for the next answer."""

    def __init__(self):
        self.lock = threading.Lock()  # the voice is played in another thread than the mic's
        self.window = np.sqrt(np.hanning(2 * N + 1)[:-1])
        self.w = np.zeros((PARTS, N + 1), complex)
        self.left = np.full(N + 1, 0.05)  # power the filter leaves, for each unit played
        self.start()

    def start(self):
        with self.lock:
            self.ref, self.mic = np.zeros(0), np.zeros(0)  # as played, as heard, both at 16 kHz from the first sound on
            self.fed, self.last = 0, 0.0  # samples played, at their own rate
            self.delay = None
            self.at = 0  # samples of the mic already cleaned
            self.x = np.zeros((PARTS, N + 1), complex)
            self.power = np.zeros(N + 1)
            self.tail = np.zeros(N + 1)
            self.before, self.rest, self.half = np.zeros(N), np.zeros(N), np.zeros(N)

    def played(self, chunk, rate):
        """float32 -1..1, in the order it is played."""
        chunk = np.asarray(chunk, dtype=np.float64).ravel()
        with self.lock:
            # sample positions run on over the chunks: a rounded length each time drifts 12 samples a second, and nothing cancels
            t = np.arange(np.ceil(self.fed * RATE / rate), np.ceil((self.fed + len(chunk)) * RATE / rate)) * rate / RATE - self.fed
            self.ref = np.append(self.ref, np.interp(t, np.arange(-1, len(chunk)), np.append(self.last, chunk)) * 32768)
            self.fed += len(chunk)
            self.last = chunk[-1] if len(chunk) else self.last

    def clean(self, frame):
        """The frame without VEGAS's voice (int16), or None until the delay is known: nobody can be told apart before."""
        with self.lock:
            if not len(self.ref):
                return None  # nothing played yet
            self.mic = np.append(self.mic, frame)
            if self.delay is None:
                self.find()
                if self.delay is None:
                    return None
            out = [np.zeros(0)]
            while self.at + N <= len(self.mic):
                out.append(self.block(self.mic[self.at : self.at + N], self.at - self.delay))
                self.at += N
        return np.clip(np.concatenate(out)[-len(frame) :], -32768, 32767).astype(np.int16)

    def find(self):
        if len(self.mic) < LEARN or len(self.ref) < LEARN // 2:
            return
        size = 2 ** int(np.ceil(np.log2(len(self.mic) + len(self.ref))))
        cross = np.fft.rfft(self.mic, size) * np.conj(np.fft.rfft(self.ref, size))
        c = np.abs(np.fft.irfft(cross / (np.abs(cross) + 1e-3 * np.abs(cross).max()), size)[:REACH])
        best = int(np.argmax(c))
        if c[best] >= SURE * c.mean():
            self.delay = best - EARLY

    def block(self, mic, i):
        """One block of the mic; `i`: where the voice that is in it starts."""
        part = self.ref[max(0, i) : max(0, i + N)]
        r = np.concatenate([np.zeros(N - len(part)), part] if i < 0 else [part, np.zeros(N - len(part))])
        self.x = np.roll(self.x, 1, axis=0)
        self.x[0] = np.fft.rfft(np.concatenate([self.before, r]))
        self.before = r
        e = mic - np.fft.irfft((self.w * self.x).sum(axis=0))[N:]
        if e @ e > 2 * (mic @ mic):  # it adds sound instead: the room changed, or the owner spoke while it learned
            self.w *= 0.5
            e = mic
        now = np.abs(self.x) ** 2
        self.power = np.maximum(now.sum(axis=0), 0.9 * self.power)
        g = np.fft.irfft(np.conj(self.x) * np.fft.rfft(np.concatenate([np.zeros(N), e])) / (self.power + 1e5), axis=1)
        g[:, N:] = 0
        self.w += STEP * np.fft.rfft(g, axis=1)
        return self.quiet(e, now)

    def quiet(self, e, now):
        """What the filter leaves of VEGAS (a small speaker distorts, no filter follows that) is turned down, band by band."""
        near = now[EARLY // N - 1 : EARLY // N + 3].max(axis=0)
        self.tail = np.maximum(near, TAIL * self.tail)
        wide = np.convolve(self.tail, np.ones(9) / 9, "same") + 0.02 * self.tail[BAND].mean()  # distortion lands beside the note that made it
        spec = np.fft.rfft(np.append(self.rest, e) * self.window)
        self.rest = e
        p = np.abs(spec) ** 2
        if self.tail[BAND].mean() > 1e6:
            self.left = np.clip(self.left * np.where(p > self.left * wide, LOUDER, SOFTER), 1e-6, 10)
        gain = np.maximum(0, 1 - OVER * self.left * wide / (p + 1))
        out = np.fft.irfft(spec * gain) * self.window
        done, self.half = self.half + out[:N], out[N:]
        return done
