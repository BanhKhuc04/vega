"""What else the PC plays, while the owner and VEGAS talk (brief 0054): turned down so the owner is heard, and known, so that
a singer is not taken for the owner. Windows' own volume per program (the mixer), by control.py's ctypes COM: no extra package."""
import ctypes
import json
import os
import queue
import threading
from ctypes import POINTER, byref, c_void_p

import control
import game

SESSIONS = "77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"  # IAudioSessionManager2
CONTROL = "BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"  # IAudioSessionControl2
VOLUME = "87CE5498-68D6-44E5-9215-6DA47EF883D8"  # ISimpleAudioVolume
METER = "C02216F6-8C67-4B5B-9D00-D008E73E0064"  # IAudioMeterInformation
DOWN = 0.2  # of the volume it had
SOUND = 0.003  # a peak below this is silence, or a program that only holds the speakers open
TALK = {"listening", "thinking", "speaking"}  # not "follow": a song just asked for is not kept low for half a minute
# Windows remembers a program's volume: if VEGAS dies with it turned down, the next start turns it up again
FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".ducked.json")


def others(act, me=None, mics=False):
    """act(id, peak, volume) for each program that plays or is ready to; what it returns, if anything, is its new volume.
    `mics`: act(pid) for each that records from a microphone instead."""
    me = me or os.getpid()

    def each(call, manager):
        def get(obj, index, kind):
            v = kind()
            call(obj, index, (POINTER(kind),), byref(v))
            return v

        def ask(obj, iid):
            out = c_void_p()
            g = call.guid(iid)
            call(obj, 0, (c_void_p, POINTER(c_void_p)), byref(g), byref(out))
            return out

        listed = get(manager, 5, c_void_p)  # GetSessionEnumerator
        try:
            for i in range(get(listed, 3, ctypes.c_int).value):
                held = []
                try:
                    one = c_void_p()
                    call(listed, 4, (ctypes.c_int, POINTER(c_void_p)), i, byref(one))
                    held.append(one)
                    if get(one, 3, ctypes.c_int).value != 1:  # AudioSessionStateActive
                        continue
                    held.append(ask(one, CONTROL))
                    pid = ctypes.c_ulong()
                    call(held[-1], 14, (POINTER(ctypes.c_ulong),), byref(pid))
                    if pid.value == me:
                        continue
                    if mics:
                        act(pid.value)
                        continue
                    name = get(held[-1], 13, ctypes.c_wchar_p)  # GetSessionInstanceIdentifier
                    held.append(ask(one, METER))
                    peak = get(held[-1], 3, ctypes.c_float).value
                    held.append(ask(one, VOLUME))
                    new = act(name.value, peak, get(held[-1], 4, ctypes.c_float).value)
                    if new is not None:
                        call(held[-1], 3, (ctypes.c_float, c_void_p), new, None)
                except OSError:
                    continue  # the program closed meanwhile
                finally:
                    for obj in held:
                        call.release(obj)
        finally:
            call.release(listed)

    control.endpoint(each, SESSIONS, mics)


def playing(others=others):
    """Does another program make a sound now? Not known (no speakers) counts as no."""
    peaks = [0.0]
    try:
        others(lambda name, peak, volume: peaks.append(peak))
    except OSError:
        pass
    return max(peaks) > SOUND


def recorder(others=others, running=game.running):
    """The name of another program that records from a microphone now (a call), or "". Not known counts as none: VEGAS must not
    go deaf for it. Not from the registry (CapabilityAccessManager): Windows 11 26H2 no longer writes there who uses the mic."""
    pids = []
    try:
        others(pids.append, mics=True)
        return next((running().get(pid, "?") for pid in pids if pid), "")  # 0: Windows itself
    except Exception:  # noqa: BLE001
        return ""


class Duck:
    """`state` gets the agent's states; the work is done in a thread of its own, the mic waits for nothing."""

    def __init__(self, log, others=others, path=FILE):
        self.log, self.others, self.path = log, others, path
        self.was = {}  # program: (its volume before, the one it was given)
        self.q = queue.Queue()
        try:
            with open(path, encoding="utf-8") as f:
                self.was = {k: tuple(v) for k, v in json.load(f).items()}
        except (OSError, ValueError, TypeError):
            pass
        threading.Thread(target=self.run, daemon=True, name="duck").start()
        self.q.put(False)  # what the last run left turned down

    def state(self, s):
        self.q.put(s in TALK)

    def run(self):
        while True:
            down = self.q.get()
            try:
                self.set(down)
            except Exception as e:  # noqa: BLE001 - no speakers, a hung driver: VEGAS hears a little worse, nothing more
                self.log(f"[duck] {type(e).__name__} {e}")

    def set(self, down):
        if not down and not self.was:
            return

        def lower(name, peak, volume):
            if name not in self.was and peak > SOUND:
                self.was[name] = (volume, volume * DOWN)
                return volume * DOWN

        def back(name, peak, volume):
            before, given = self.was.pop(name, (None, None))
            if before is not None and abs(volume - given) < 0.02:  # else the owner moved it meanwhile: theirs
                return before

        self.others(lower if down else back)
        if not down:
            self.was.clear()  # the others are closed
        self.save()

    def save(self):
        if self.was:
            with open(self.path, "w", encoding="utf-8") as f:
                json.dump(self.was, f)
        elif os.path.exists(self.path):
            os.remove(self.path)
