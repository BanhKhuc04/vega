"""pc-agent: "Hey Vegas" on this PC (brief 0009).

    python pc-agent/main.py                 # listen to the microphone (settings: pc-agent/.env)
    python pc-agent/main.py --wav file.wav  # feed a 16 kHz mono WAV instead of the mic, stop after one answer (tests)

Ctrl+Alt+M (HOTKEY) closes the microphone and opens it again; Ctrl+Alt+V opens the app's window (appwindow.py), Ctrl+Alt+N talks or stops. The VEGAS orb floats over the screen (orb.py); a tap opens
a line to type a question (ask.py); a blue light waves round the screen while you talk (glow.py). Offline speech to text, the owner's voice
check and sound events (brief 0023) switch on by themselves when their models are in models/ (README).
"""

import argparse
import io
import json
import logging.handlers
import os
import queue
import random
import re
import socket
import subprocess
import sys
import threading
import time
import uuid
import wave
from datetime import datetime, timezone
from urllib.parse import urlsplit

import numpy as np

import control
import desktop
import duck
import ear
import echo
import enrol
import game
import glow
import opener
import overlay
import panel
import power
import query
import remind
import stt_server
from agent import FRAME, RATE, Agent, Config, Robot, SttError, get_tts, lang_of, load_env_file

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.append(os.path.join(HERE, "..", "voice"))
import words  # noqa: E402
from spoken import spoken  # noqa: E402 - one way of saying things, on the PC and on the Pi

COMMAND = "vega/system/command"
RESULT = "vega/system/events/command_result"
HUMS = "Để em xem.", "Chờ em chút ạ.", "Em xem ngay đây."  # one of them is said when an answer takes long (agent.ask_aloud)
CORE = "vega/desk/core/state"
SOUND = "vega/system/sound"  # M13: the sound events heard (to the brain)
EAR = "vega/system/ear"  # M13: the brain's switch for listening to them (retained)
PC_STATE = "vega/system/pc_state"  # v24: this PC's agent is up (retained); its Last Will says it went away


def commit():
    """`+` and the commit this agent was started from, or nothing outside git: the brain compares it with its own."""
    try:
        r = subprocess.run(["git", "-C", HERE, "rev-parse", "HEAD"], capture_output=True, text=True, timeout=5, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        return f"+{r.stdout[:7]}" if r.returncode == 0 else ""
    except (OSError, subprocess.SubprocessError):
        return ""


AGENT_VERSION = "26.1" + commit()  # at most 20 characters (contract v24); read once: a later git pull is not what runs
OFFLINE = json.dumps({"v": 1, "online": False})


def stamp():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def log(msg):
    print(f"{datetime.now():%H:%M:%S} {msg}", flush=True)


def wake_model(name):
    """openWakeWord with one model: a file (`models/hey_vega.onnx`) or a built-in name (downloaded once)."""
    import openwakeword
    from openwakeword.model import Model
    from openwakeword.utils import download_models

    path = name if name.endswith(".onnx") else None
    if path and not os.path.isabs(path):
        path = os.path.join(HERE, path)
    # the named model plus the shared melspectrogram / embedding / VAD models, once (an empty list would fetch every model)
    download_models([name] if not path else ["\x00"])  # "\x00" matches no built-in model
    m = Model(wakeword_models=[path or name], inference_framework="onnx")
    key = next(iter(m.models))
    log(f"[agent] wake word model: {key} (built-in names: {', '.join(openwakeword.MODELS)})")
    return (lambda f: float(m.predict(f)[key])), m.reset


class Bus:
    """MQTT: publish commands (via voice) and the mic state, wait for command_result of our own ids, obey power orders (M14), open apps and pages (brief 0031), answer questions about the PC (v23)."""

    unheard = None  # the command whose answer the owner did not wait for (drop)
    flags = frozenset()  # of pc_state (v31), only ever sent as true: "game", "ollamaUpdating"

    asked = ""  # the last question asked at this PC

    def __init__(self, cfg):
        import paho.mqtt.client as mqtt

        u = urlsplit(cfg.mqtt_url)
        ws = u.scheme in ("ws", "wss")
        self.c = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=f"vega-pc-agent-{uuid.uuid4().hex[:6]}", transport="websockets" if ws else "tcp")
        if ws:
            self.c.ws_set_options(path=u.path or "/mqtt")
        if u.scheme in ("wss", "mqtts"):
            self.c.tls_set()
        if cfg.mqtt_user:
            self.c.username_pw_set(cfg.mqtt_user, cfg.mqtt_pass)
        self.waiting = {}
        self.turn = None  # the question being answered: (id, set once the answer is read, [True] when the owner stopped it)
        self.lock = threading.Lock()
        self.mic = "on"
        self.state = "idle"
        self.wanted = False  # sound events, as the brain says on EAR
        self.remind = None  # set by serve() where there is a tray icon: shows the brain's reminders
        self.panel = None  # set by serve(): shows a panel (desktop.AppWindow.put)
        self.can_hear = False  # set by main() once the sound model is loaded
        self.connected = threading.Event()
        self.url, self.refused = cfg.mqtt_url, None
        self.c.on_connect = self.on_connect
        self.c.on_disconnect = self.on_disconnect
        self.c.on_message = self.on_message
        if sys.platform == "win32":  # the Pi 3 runs pc-agent too (M12): only the PC speaks for the PC
            self.c.will_set(PC_STATE, OFFLINE, qos=1, retain=True)
            self.will = True
        self.c.reconnect_delay_set(1, 10)
        self.c.connect_async(u.hostname, u.port or (443 if u.scheme == "wss" else 80 if ws else 1883), keepalive=20)  # asleep says no goodbye: the brain knows after 30 s, not 90
        self.c.loop_start()

    def on_connect(self, c, _u, _f, rc, _p=None):
        # paho calls this for every CONNACK, a refused login too, then drops the link and retries every 1-10 s
        if rc.is_failure:
            # mosquitto 2 refuses (Not authorized) a client whose Last Will topic its ACL does not let it write; a broker
            # restarting (Server unavailable) keeps the Will
            if getattr(self, "will", False) and getattr(rc, "value", None) == 135:
                self.will = False
                c.will_clear()  # the next retry goes without it: no pc_state then, but voice and orders still work
                log(f"[agent] MQTT refused the connection to {self.url}: {rc}; retrying without the pc_state Last Will "
                    "(the Pi's ACL may lack `topic write vega/system/pc_state` for this user)")
                return
            if str(rc) != self.refused:  # once per reason, not on every retry
                self.refused = str(rc)
                log(f"[agent] MQTT refused the connection to {self.url}: {rc} (check MQTT_USER and MQTT_PASS)")
            return
        self.refused = None
        c.subscribe([(RESULT, 0), (EAR, 0), (power.TOPIC, 0), (opener.TOPIC, 0), (query.TOPIC, 1), (control.CLOSE_TOPIC, 1), (control.VOLUME_TOPIC, 1), (overlay.TOPIC, 1), (panel.TOPIC, 1), (remind.TOPIC, 0)])  # QoS 1: not lost on a flaky link
        if sys.platform == "win32":
            query.health_now(wait=0)  # the disks' health is ready before the first question
            threading.Thread(target=opener.warm_store, daemon=True).start()  # and the Store apps (Get-StartApps takes ~2 s)
        self.publish_core()
        if sys.platform == "win32":
            c.publish(PC_STATE, json.dumps(self.pc_state()), qos=1, retain=True)
        self.connected.set()
        log(f"[agent] connected to {self.url}")

    def pc_state(self):
        return {"v": 1, "online": True, "ts": stamp(), "agent": AGENT_VERSION, "contract": 38, "host": query.clean(socket.gethostname(), 40) or "PC",
                **dict.fromkeys(self.flags, True)}  # only when true: a brain older than v31 drops a message with a field it does not know

    def tell(self, **now):
        """Tells the brain when a game starts or ends, or Ollama's own update does."""
        flags = frozenset(k for k, on in now.items() if on)
        if flags != self.flags:
            self.flags = flags
            if self.connected.is_set():  # else on_connect says it
                self.c.publish(PC_STATE, json.dumps(self.pc_state()), qos=1, retain=True)

    def close(self):
        """A clean stop says offline itself (a killed agent leaves it to the Last Will), then leaves MQTT. If the broker did
        not take the offline message, no DISCONNECT is sent: that would cancel the Last Will, which then says it instead."""
        said = sys.platform != "win32" or not self.connected.is_set()  # nothing to say: the Will is spent, or not ours
        if not said:
            try:
                info = self.c.publish(PC_STATE, OFFLINE, qos=1, retain=True)
                said = info.rc == 0 and (info.wait_for_publish(2) or info.is_published())
            except (RuntimeError, ValueError):  # paho: the link dropped meanwhile
                said = False
        if said:
            self.c.disconnect()
        self.c.loop_stop()

    def on_disconnect(self, *_):
        self.connected.clear()

    def on_message(self, _c, _u, msg):
        # an exception here would end paho's network thread: one bad message must not stop pc-agent hearing MQTT
        try:
            return self.dispatch(msg)
        except Exception as e:  # noqa: BLE001
            log(f"[agent] dropped a message on {msg.topic}: {type(e).__name__}: {e}")
            return None

    def dispatch(self, msg):
        if msg.topic == power.TOPIC:
            return power.handle(msg.payload, msg.retain, log)
        if msg.topic == opener.TOPIC:
            # off paho's thread too: Windows may take its time to open a program, and MQTT must keep flowing meanwhile
            return threading.Thread(target=opener.handle, args=(msg.payload, msg.retain, log), kwargs={"reply": self.open_result, "stopped": self.stopped}, daemon=True).start()
        if msg.topic in (control.CLOSE_TOPIC, control.VOLUME_TOPIC):  # off paho's thread as well
            close = msg.topic == control.CLOSE_TOPIC
            act, topic = (control.handle_close, control.CLOSE_RESULT) if close else (control.handle_volume, control.VOLUME_RESULT)
            reply = lambda oid, error: self.open_result(oid, error, topic=topic)  # noqa: E731
            return threading.Thread(target=act, args=(msg.payload, msg.retain, log, reply), daemon=True).start()
        if msg.topic == overlay.TOPIC:  # v26: shapes over the window a look read (the drawing runs in its own thread)
            return overlay.handle(msg.payload, msg.retain, log)
        if msg.topic == panel.TOPIC:  # v34: a panel over the programs (brief 0053)
            return self.panel and panel.handle(msg.payload, msg.retain, log, self.panel)
        if msg.topic == remind.TOPIC:
            return self.remind and self.remind(msg.payload, msg.retain)
        if msg.topic == query.TOPIC:
            # off paho's network thread: disk health and OCR take seconds, and MQTT must keep flowing meanwhile
            return threading.Thread(target=query.handle, args=(msg.payload, msg.retain, log, self.query_result), daemon=True).start()
        try:
            r = json.loads(msg.payload)
        except ValueError:
            return
        if msg.topic == EAR:
            if isinstance(r, dict) and r.get("v") == 1 and isinstance(r.get("events"), bool) and r["events"] != self.wanted:
                self.wanted = r["events"]
                log(f"[agent] sound events {'on' if self.wanted else 'off'} (brain)" + ("" if self.can_hear or not self.wanted else f": no model in {ear.CED_DIR}"))
                self.publish_core()
            return
        with self.lock:
            w = self.waiting.get(r.get("id"))
        if w:
            w[1].update(r)
            w[0].set()

    @property
    def events(self):
        return self.wanted and self.can_hear and self.mic == "on"

    def open_result(self, oid, error, data=None, topic=opener.RESULT_TOPIC):
        ts = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
        self.c.publish(topic, json.dumps({"v": 1, "ts": ts, "id": oid, "ok": error is None, **({"error": error} if error else {}), **(data or {})}))

    def query_result(self, oid, error, data):
        self.open_result(oid, error, data, query.RESULT_TOPIC)
        if data and "look" in data:
            overlay.mark(self.asked if self.waiting and not self.unheard else "", oid, data["look"])

    def sound(self, event, score):
        ts = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
        self.c.publish(SOUND, json.dumps({"v": 1, "ts": ts, "event": event, "score": round(min(1.0, float(score)), 3)}))

    def ask(self, text, speaker=None, timeout=30, follow=False):
        cid = f"VOICE-{uuid.uuid4().hex[:10]}"
        done, out = threading.Event(), {}
        with self.lock:
            old, self.unheard = self.unheard, None
            self.waiting.pop(old, None)
            self.waiting[cid] = (done, out)
        self.turn = (cid, threading.Event(), [])
        self.asked = text
        getattr(overlay, "begin", lambda text: None)(text)  # its light starts as the sentence is known (PR 363, as in read)
        ts = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
        info = self.c.publish(COMMAND, json.dumps({"v": 1, "id": cid, "text": text[:500], "ts": ts, "via": "voice", **({"speaker": speaker} if speaker else {}), **({"follow": True} if follow else {}), **({"replaces": old} if old else {})}, ensure_ascii=False))
        try:
            sent = info.rc == 0 and (info.wait_for_publish(2) or info.is_published())
        except (RuntimeError, ValueError):  # paho: the publish failed, or the link dropped while waiting
            sent = False
        if not sent:
            # not "the brain may still act" (finding 100): it never got the command, so the owner may say it again (finding 107)
            with self.lock:
                self.waiting.pop(cid, None)
            log(f"[agent] command not sent (MQTT rc {info.rc})")
            raise SttError("not_sent")  # the agent says PROBLEM["not_sent"], as for a failed hearing
        return self.answer_of(cid, timeout)

    def answer_of(self, cid, timeout):
        """The answer to `cid`, None when none came, or {"later": True} when drop() ended the wait: again() goes on with it."""
        with self.lock:
            w = self.waiting.get(cid)
        ok = w and w[0].wait(timeout)
        with self.lock:
            if ok and not w[1]:
                w[0].clear()
                self.unheard = cid
                return {"later": True}
            self.waiting.pop(cid, None)
        return w[1] if ok else None

    def drop(self):
        """The owner goes on, or stopped: nobody waits for the answer now. The next command replaces that one (v36)."""
        with self.lock:
            for done, _ in self.waiting.values():
                done.set()

    def again(self):
        """What came next was no words: the answer from before after all."""
        cid, self.unheard = self.unheard, None
        return self.answer_of(cid, 25) if cid else None

    def read(self, stopped):
        """The answer to the last question is read, or was stopped (agent.py): a page that waits for it goes on."""
        turn = self.turn
        if turn and not turn[1].is_set():
            turn[2].append(stopped)
            turn[1].set()
            # getattr: overlay.py gets it with the spotlight (PR 363), whichever is merged first
            getattr(overlay, "read_out", lambda cid: None)(turn[0])  # the light goes out with the last word

    def stopped(self, cid, timeout=15):
        """Waits until the answer to `cid` is read (v33 `after`), in the order's own thread; True when the owner stopped it.
        At once for a question that is not the one being answered here."""
        turn = self.turn
        if not turn or turn[0] != cid:
            return False
        turn[1].wait(timeout)
        return any(turn[2])

    def publish_core(self, state=None, mic=None):
        self.state, self.mic = state or self.state, mic or self.mic
        body = json.dumps({"v": 1, "state": self.state, "mic": self.mic, "events": self.events})
        info = self.c.publish(CORE, body, retain=True)
        if info.rc:
            log(f"[agent] core state not sent (rc {info.rc}): {body}")


def player(level=None):
    """beep(kind) and speak(wav bytes) on the default output device; `level(samples, rate)` gets the voice played."""
    import sounddevice as sd

    def tone(hz, ms):
        t = np.arange(int(RATE * ms / 1000)) / RATE
        return (0.25 * np.sin(2 * np.pi * hz * t) * np.minimum(1, (len(t) - np.arange(len(t))) / 400)).astype(np.float32)

    beeps = {"wake": tone(880, 120), "error": np.concatenate([tone(440, 120), tone(330, 160)])}

    def beep(kind):
        sd.play(beeps[kind], RATE)
        sd.wait()

    def play_wav(data):
        with wave.open(io.BytesIO(data)) as w:
            a = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16)
            if level:
                level(a / 32768, w.getframerate())
            sd.play(a, w.getframerate())
            sd.wait()

    return beep, play_wav


def local_voice(cfg, level=None):
    """VieNeu-TTS on this PC (VOICE_LOCAL), loaded in the background (~40 s): {"say": say(text) -> bool} once ready.
    say() streams the voice to the speakers as it is generated; False when nothing could be played (then Piper speaks).
    `level(samples, rate, delay)` gets each chunk as it goes to the speakers (the orb's speaking ripples)."""
    ready = {}
    if not cfg.voice_local:
        return ready

    def load():
        try:
            import sounddevice as sd
            from vieneu import Vieneu

            t = time.time()
            tts = Vieneu(precision="int8")  # int8 needs AVX-VNNI (12th-gen Intel has it); fp32 is ~1.6x slower
            rate = tts.sample_rate

            def say(text, quiet=None, parts=None, at=None):
                # generated in its own thread, ahead of playback: out.write() returns once the chunk fits the sound card's
                # small buffer, so generating the next chunk between writes would leave the speaker empty (stutter)
                fx = Robot(rate, cfg.voice_robot)
                q, failed = queue.Queue(), []

                def produce():
                    try:
                        for i, part in enumerate(parts or [text]):
                            if i:  # each part is read alone and ends at once: a rest of about 0.55 s with the voice's own 0.25
                                q.put(fx(np.zeros(int(rate * 0.32), np.float32)))
                            if at:
                                q.put(i)  # goes with the sound, so the picture changes when this part is heard, not when it is made
                            for chunk in tts.infer_stream(re.sub(r"(?<=[^\d\W][.!?…]) +", "\n", part), voice=cfg.voice_local, temperature=0.65):  # a new line: a real rest after each sentence
                                if quiet and quiet.is_set():
                                    return
                                q.put(fx(chunk))
                    except Exception as e:  # noqa: BLE001
                        failed.append(e)
                    finally:
                        q.put(None)

                threading.Thread(target=produce, daemon=True).start()
                head, have, chunk = [], 0, None
                while have < rate * 0.4 and (chunk := q.get()) is not None:  # 0.4 s ahead before the speaker starts
                    head.append(chunk)
                    have += 0 if isinstance(chunk, int) else len(chunk)
                if not have:
                    if failed:
                        raise failed[0]
                    return False
                gaps = 0
                with sd.OutputStream(samplerate=rate, channels=1, dtype="float32", latency="high") as out:
                    def play(c):
                        if isinstance(c, int):  # the part it opens is heard once what the speaker still holds is out
                            threading.Timer(out.latency, at, (c,)).start()
                            return 0
                        if level:
                            level(c, rate, out.latency)
                        late, step = False, rate // 20
                        for i in range(0, len(c), step):  # a chunk is up to half a second, and a stop is not to wait for its end
                            if quiet and quiet.is_set():
                                break
                            late |= bool(out.write(c[i : i + step]))
                        return late

                    for c in head:
                        if quiet and quiet.is_set():
                            break
                        gaps += play(c)
                    while chunk is not None and not (quiet and quiet.is_set()) and (chunk := q.get()) is not None:
                        gaps += play(chunk)
                    if quiet and quiet.is_set():
                        out.abort()  # now, not after the buffered audio
                if gaps:
                    log(f"[agent] voice stuttered {gaps} times (CPU busy?)")
                return True

            fx = Robot(rate, cfg.voice_robot)
            ready["others"] = lambda: enrol.vieneu_voices(enrol.SENTENCES[:3], tts)
            ready["hum"] = [np.concatenate([fx(c) for c in tts.infer_stream(h, voice=cfg.voice_local)]) for h in HUMS], rate
            ready["say"] = say
            log(f"[agent] voice {cfg.voice_local} (VieNeu-TTS, robot {cfg.voice_robot:g}) ready in {time.time() - t:.0f} s")
        except Exception as e:  # noqa: BLE001 - not installed, no model download, bad voice name: Piper keeps speaking
            log(f"[agent] no local voice ({e}): answers are read by Piper on the Pi")

    threading.Thread(target=load, daemon=True).start()
    return ready


def make_hum(local, slow=None):
    """hum() starts "Để em xem", made once by the voice on this PC, and returns at once; speak.hush() cuts it. False without
    that voice: /voice/tts may send text to a cloud voice, so it is not asked. `slow()` is called too: the answer takes long."""

    def hum():
        if slow:
            threading.Thread(target=slow, daemon=True).start()
        if "hum" not in local:
            return False
        import sounddevice as sd

        clips, rate = local["hum"]
        clip = random.choice(clips)
        sd.play(clip, rate)
        return len(clip) / rate  # seconds

    return hum


def make_speak(cfg, play_wav, local=None):
    """speak(text) reads an answer aloud; speak.hush() (any thread) cuts it short. `speak.words`: words.Words, set later: they
    stand beside the orb as they are said, unless the answer is already there to read (`at`, or the orb's own box)."""
    told = []
    local = {} if local is None else local
    quiet = threading.Event()

    def speak(text, parts=None, at=None):
        """`parts`: the text in pieces, `at(i)` is called when piece i is heard (brief 0050)."""
        quiet.clear()
        if not text.strip():
            return
        log(f"[agent] VEGAS: answered, {len(text)} chars")  # never the words (finding 77)
        lang = lang_of(text)
        if not play_wav:
            return
        shown = speak.words if lang == "vi" and not at and speak.words and speak.words.free() else None
        if shown:
            parts, at = shown.follow(text)
        try:
            read(text, parts, at, lang)
        finally:
            if shown:
                shown.end()

    def read(text, parts, at, lang):
        text, parts = spoken(text, lang), parts and [spoken(p, lang) for p in parts]
        if "say" in local:
            try:
                if local["say"](text, quiet, parts, at) or quiet.is_set():
                    return
            except Exception as e:  # noqa: BLE001
                log(f"[agent] local voice failed ({e}): Piper reads it")
        if not cfg.tts_url:
            return
        for i, part in enumerate(parts or [text]):
            data = get_tts(cfg.tts_url, part, lang)
            if quiet.is_set():
                return
            if data:
                if at:
                    at(i)
                play_wav(data)
            elif not told:
                told.append(1)
                log(f"[agent] no vega-voice at {cfg.tts_url}: answers are shown, not read aloud (docker start vega-voice)")
            if quiet.is_set():
                return

    def hush():
        quiet.set()
        if play_wav:
            import sounddevice as sd

            sd.stop()  # Piper's sd.play(), and a beep

    speak.hush, speak.words = hush, None
    return speak


def toggle_mic(muted):
    if muted.is_set():
        muted.clear()
        log("[agent] microphone on")
    else:
        muted.set()
        log("[agent] microphone OFF (closed)")


def talk(agent, orb):
    """The talk hotkey and the app's button: listens now, as if the wake word had been said. Not without a microphone, nor
    while VEGAS is already listening or answering."""
    if orb.mic_state == "on" and agent.mode in ("idle", "follow"):
        agent.wake_reset()
        agent.start(heard=False)
        agent.beep("wake")


def raw_mic(agent):
    """The same microphone once more, as it is: the driver's noise filter and level control change it all the time, and echo.py
    then takes out 6 dB of VEGAS's voice, not 12 to 20. Feeds agent.over. Returns what closes it, or None without WASAPI's raw mode."""
    import sounddevice as sd

    q = queue.Queue()
    try:
        wasapi = next(a for a in sd.query_hostapis() if a["name"] == "Windows WASAPI")
        how = sd.WasapiSettings(auto_convert=True)
        how._streaminfo.streamOption = 1  # eStreamOptionRaw: PortAudio has it, sounddevice does not name it
        s = sd.InputStream(device=wasapi["default_input_device"], samplerate=RATE, channels=1, dtype="int16", blocksize=FRAME, extra_settings=how,
                           callback=lambda d, *_: (agent.speaking or agent.mode == "idle") and q.put(d[:, 0].copy()))
        s.start()
    except (sd.PortAudioError, StopIteration, AttributeError, ValueError) as e:
        log(f"[agent] no raw microphone ({e}): only the wake word stops VEGAS while it speaks")
        return None

    def run():
        while (frame := q.get()) is not None:
            agent.over(frame)

    threading.Thread(target=run, daemon=True, name="over").start()

    def close():
        s.close()
        q.put(None)

    return close


def mic_loop(agent, bus, cfg, listener=None, muted=None, icon=None, edge=None, orb=None):
    """Opens the mic and feeds the agent (and the sound listener while the brain wants it). Closed for real while muted
    (sound events stop too); reopened every 5 s while missing. `icon`: the tray icon, whose mic tick follows the hotkey;
    `edge`: the edge glow, which follows the voice's level; `orb`: the floating orb, which shows the mic's state and level."""
    import sounddevice as sd

    muted = muted or threading.Event()
    if cfg.hotkey and sys.platform == "win32":  # a key Windows gives us, not a hook on the keyboard that a game's anti-cheat would see
        desktop.hotkeys({cfg.hotkey: lambda: (toggle_mic(muted), icon and icon.update_menu())}, log)
    while True:
        if muted.is_set():
            if agent.mode in ("listening", "follow"):
                agent.stop()  # closed while it listened: what was said so far is dropped, and nothing shows "Đang nghe"
            bus.publish_core("idle", "off")
            orb and orb.mic("off")
            while muted.is_set():
                time.sleep(0.2)
        q, raw = queue.Queue(), None
        try:
            with sd.InputStream(samplerate=RATE, channels=1, dtype="int16", blocksize=FRAME, callback=lambda d, *_: q.put(d[:, 0].copy())):
                bus.publish_core("idle", "on")
                orb and orb.mic("on")
                raw = raw_mic(agent) if agent.echo else None
                log("[agent] listening for the wake word" + (", and to who talks over VEGAS" if raw else ""))
                while not muted.is_set():
                    try:
                        frame = q.get(timeout=2)
                    except queue.Empty:
                        raise sd.PortAudioError("no audio for 2 s") from None
                    agent.feed(frame)
                    if edge:
                        edge.hear(frame)
                    if orb:
                        orb.hear(frame)
                    if listener and bus.events:
                        listener.feed(frame)
                    elif listener and listener.n:
                        listener.reset()  # switched off: forget the last 2 s
        except sd.PortAudioError as e:
            bus.publish_core("idle", "missing")
            orb and orb.mic("missing")
            log(f"[agent] microphone missing ({e}): trying again in 5 s")
            time.sleep(5)
        finally:
            if raw:
                raw()


def wav_frames(path):
    with wave.open(path) as w:
        if (w.getframerate(), w.getnchannels(), w.getsampwidth()) != (RATE, 1, 2):
            sys.exit(f"{path}: need 16 kHz mono 16-bit")
        a = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16)
    for i in range(0, len(a) - FRAME + 1, FRAME):
        yield a[i : i + FRAME]


class RotatingLog:
    """stdout and stderr under pythonw: agent.log, kept to 1 MB x 3 (finding 77) instead of growing forever."""

    def __init__(self, path, max_bytes=1_000_000, backups=3):
        self.h = logging.handlers.RotatingFileHandler(path, maxBytes=max_bytes, backupCount=backups, encoding="utf-8")
        # its own error report goes to sys.stderr, which is this object: a failed rollover (another handle on agent.log on
        # Windows: a second agent, antivirus, the indexer) would recurse until RecursionError. A lost line is fine.
        self.h.handleError = lambda record: None

    def write(self, s):
        if s.strip():
            self.h.handle(logging.makeLogRecord({"msg": s.rstrip("\n")}))  # handle() takes the lock: several threads print
        return len(s)

    def flush(self):
        self.h.flush()


def main():
    if sys.stdout is None:  # pythonw (the sign-in task): no console, so the log goes to a file
        sys.stdout = sys.stderr = RotatingLog(os.path.join(HERE, "agent.log"))
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--wav", help="16 kHz mono WAV instead of the microphone; stops after one answer")
    args = ap.parse_args()
    load_env_file(os.path.join(HERE, ".env"), os.environ)
    # the speech and voice models are on disk (install-windows.ps1): load them from there, never ask huggingface.co, so
    # nothing leaves this PC at start. HF_HUB_OFFLINE=0 in .env lets a first download through.
    os.environ.setdefault("HF_HUB_OFFLINE", "1")
    cfg = Config.from_env()
    wake, wake_reset = wake_model(cfg.wake_model)
    from openwakeword.vad import VAD

    vad_model = VAD()
    try:
        local = ear.local_stt(log)
        who = ear.load_voice(ear.speaker_model(log), log)
        tag = ear.tagger(log)
    except ImportError:
        local = who = tag = None
        log("[agent] sherpa-onnx is not installed: no Zipformer speech to text, voice check or sound events (README)")
    engines = [(name, stt) for name, stt in (("whisper", ear.whisper_stt(log)), ("zipformer", local)) if stt]
    if not engines:
        log("[agent] no speech to text on this PC: VEGAS cannot hear commands, and never sends the voice to the cloud (README)")
    if not args.wav:
        stt_server.start(os.environ, engines, log)  # the dashboard's mic and Telegram voice notes, through the brain
    who = ear.require_voice(who, os.environ.get("VOICE_REQUIRED") == "1", log)
    bus = Bus(cfg)
    try:
        serve(args, cfg, bus, wake, wake_reset, vad_model, engines, who, tag)
    finally:
        bus.close()


def serve(args, cfg, bus, wake, wake_reset, vad_model, engines, who, tag):
    """The agent itself: the mic (or a WAV file) through to the brain."""
    listener = ear.EventListener(tag, ear.Events(), bus.sound, log) if tag else None
    bus.can_hear = listener is not None
    ours = None if args.wav or not cfg.barge_in else echo.Echo()

    def out(a, rate, *delay):  # what goes to the speakers: the orb moves with it, and the mic leaves it out
        ours and ours.played(a, rate)
        orb and orb.out(a, rate, *delay)
        agent.sounds(*delay)

    beep, play_wav = (lambda _k: None, None) if args.wav else player(out)
    on_pc = not args.wav and sys.platform == "win32"
    edge = glow.EdgeGlow(log) if on_pc else None  # the blue light round the screen
    muted = threading.Event()
    # the orb floating over the screen, its ask box and the tray icon; a typed question goes the voice's way (agent is
    # made below, before anyone can type)
    orb, icon, show = (None, None, None)
    bus.panel, by_panel = panel.unseen()
    if on_pc:
        orb, icon = desktop.start(cfg.mqtt_url, lambda: not muted.is_set(), lambda: toggle_mic(muted), lambda: quit_agent(bus),
                                  lambda text: agent.type(text, lambda answer: orb.panels.told_by_panel() or orb.answer(answer)), lambda: agent.stop(), lambda: talk(agent, orb), log,
                                  {"enrol": lambda: agent.enrol(), "forget": lambda: agent.voice.forget(agent, aloud=False)})
        if orb:
            bus.remind = orb.remind
            show, bus.panel, by_panel = orb.show, orb.panels.put, orb.panels.by_panel
            orb.follow_s = cfg.follow_up_s  # the ring that runs down while VEGAS waits for the next sentence
    vad_over = ours and type(vad_model)()  # it remembers what it heard: not the same one for two microphones
    local = None if args.wav else local_voice(cfg, out)
    speak = make_speak(cfg, play_wav, local)
    # only here on the PC: the Pi 3's ear hears guests too, and a guest must not become its owner by asking
    voice = enrol.Voice(orb.show_enrol, lambda: local.get("others", lambda: enrol.vieneu_voices(enrol.SENTENCES[:3]))(), log) if orb else None
    low = duck.Duck(log) if on_pc else None
    agent = Agent(
        cfg,
        playing=duck.playing if on_pc else None,
        recorder=duck.recorder if on_pc else None,
        echo=ours,
        # cut in 480s here on purpose: the less it hears the better, whole frames took what is left of VEGAS's voice for the owner's (6 of 9 answers)
        vad_over=vad_over and (lambda f: float(vad_over.predict(f))),
        wake_over=wake_model(cfg.wake_model) if ours else None,
        voice=voice,
        wake=wake,
        wake_reset=wake_reset,
        # the whole frame at once: by default it is cut in 480s, the last one short, and a third of the speech was seen, not 88 %
        vad=lambda f: float(vad_model.predict(f, FRAME)),
        stt=lambda audio: ear.transcribe(audio, engines, log),
        ask=bus.ask,
        drop=bus.drop,
        again=bus.again,
        show=show,
        read=bus.read,
        panels=orb and orb.panels.heard,
        by_panel=by_panel,
        who=who,
        speak=speak,
        hush=speak.hush,
        hum=None if local is None else make_hum(local, orb and orb.warm),  # a slow answer is a search, most often: its cards need the window
        beep=beep,
        # "follow" is the PC's own: the contract's core states have no such thing, the screens see idle
        state=lambda s: (bus.publish_core("idle" if s == "follow" else s), edge and edge.state("idle" if game.ON.is_set() else s), low and low.state(s), orb and orb.state(s)),
        log=log,
        run=(lambda fn: fn()) if args.wav else None,
    )
    if orb:
        orb.panels.aloud = agent.say
    if args.wav:
        if not bus.connected.wait(10):
            sys.exit(f"cannot reach MQTT at {cfg.mqtt_url}")
        silence = np.zeros(FRAME, dtype=np.int16)
        for f in wav_frames(args.wav):
            agent.feed(f)
        for _ in range(50):  # 4 s of quiet so a command at the end of the file finishes
            agent.feed(silence)
        sys.exit(0 if agent.answered else 1)
    if voice:
        orb.show_enrol({"on": False, "at": voice.at()})
    if on_pc:
        setattr(overlay, "on_esc", agent.stop)  # Esc while a spotlight or a translation stands there (PR 363, as in Bus.read)
        if orb:
            speak.words = words.Words(log, orb)
            setattr(overlay, "loud", orb.loudness_now)  # its edge follows the voice
            edge.loud, edge.orb = orb.loudness_now, lambda: orb.rect  # so does the light round the screen, which comes out of the orb
        game.Watch(make_room(bus, engines), log).start()
    mic_loop(agent, bus, cfg, listener, muted, icon, edge, orb)


def make_room(bus, engines):
    """do(playing), called every few seconds by game.Watch: the graphics card is the game's while it runs, and VEGAS's again
    after. The owner's own question may load a model meanwhile: it leaves the card within a minute."""
    unloaded = [-game.UNLOAD_S]

    def do(playing):
        bus.tell(game=playing, ollamaUpdating=not playing and game.ollama_updating())
        if not playing:
            return ear.come_back(engines, log)
        ear.make_room(engines, log)
        if time.monotonic() - unloaded[0] >= game.UNLOAD_S:
            unloaded[0] = time.monotonic()
            game.unload(log)

    return do


def quit_agent(bus):
    """Thoát (tray or orb menu): the same clean stop as the end of main(), from their thread."""
    log("[agent] stopped from the tray")
    bus.close()
    os._exit(0)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
