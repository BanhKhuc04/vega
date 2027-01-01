"""python -m unittest discover pc-agent  — the MQTT callback survives a bad message (paho would end its thread otherwise)."""

import json
import sys
import threading
import time
import unittest
from types import SimpleNamespace
from unittest import mock

import main


class BusTest(unittest.TestCase):
    def test_a_bad_message_is_logged_not_raised(self):
        bus = main.Bus.__new__(main.Bus)  # no MQTT client: only the callback is under test
        bus.lock, bus.waiting = threading.Lock(), {}
        logs = []
        old, main.log = main.log, logs.append
        try:
            # a command_result that is a JSON list: r.get("id") raises AttributeError
            self.assertIsNone(bus.on_message(None, None, SimpleNamespace(topic=main.RESULT, payload=b"[1]", retain=False)))
        finally:
            main.log = old
        self.assertEqual(len(logs), 1)
        self.assertIn("AttributeError", logs[0])

    def test_a_refused_login_is_not_connected(self):
        bus = main.Bus.__new__(main.Bus)
        bus.connected, bus.url, bus.refused = threading.Event(), "wss://vega-pi/mqtt", None
        bus.publish_core = lambda: None
        subs, logs = [], []
        client = SimpleNamespace(subscribe=subs.append, publish=lambda *a, **k: None)
        refused = SimpleNamespace(is_failure=True, __str__=lambda self: "Not authorized")  # paho ReasonCode 0x87
        old, main.log = main.log, logs.append
        try:
            for _ in range(3):  # paho retries
                bus.on_connect(client, None, None, refused, None)
            self.assertFalse(bus.connected.is_set())
            self.assertEqual(subs, [])
            self.assertEqual(len(logs), 1)
            self.assertIn("refused", logs[0])
            bus.on_connect(client, None, None, SimpleNamespace(is_failure=False), None)
            self.assertTrue(bus.connected.is_set())
            bus.connected.clear()
            bus.will, bus.refused, cleared = True, None, []
            client.will_clear = lambda: cleared.append(1)
            bus.on_connect(client, None, None, SimpleNamespace(is_failure=True, value=136), None)  # Server unavailable: keeps it
            self.assertEqual((cleared, bus.will), ([], True))
            refused.value = 135
            bus.on_connect(client, None, None, refused, None)  # v24: the Will topic may be what the ACL refuses
            self.assertEqual((cleared, bus.will), ([1], False))
            self.assertIn("vega/system/pc_state", logs[-1])
            bus.on_connect(client, None, None, refused, None)  # refused without it too: the login, then
            self.assertEqual(cleared, [1])
            self.assertIn("MQTT_PASS", logs[-1])
            bus.on_connect(client, None, None, SimpleNamespace(is_failure=False), None)
            self.assertEqual(len(subs), 2)
            subs.pop()
            self.assertEqual(len(subs), 1)
            self.assertIn((main.query.TOPIC, 1), subs[0])  # questions at QoS 1, as the brain sends them
            self.assertTrue({(main.control.CLOSE_TOPIC, 1), (main.control.VOLUME_TOPIC, 1)} <= set(subs[0]))
            bus.on_disconnect(client, None, None, None, None)
            self.assertFalse(bus.connected.is_set())  # a lost link is not connected either
        finally:
            main.log = old

    def test_a_command_that_never_left_says_not_sent_at_once(self):
        # finding 107: MQTT down, so the brain never got it; "may still be working" would be wrong
        for info in [
            SimpleNamespace(rc=4, wait_for_publish=lambda t: self.fail("no wait after a failed publish"), is_published=lambda: False),  # MQTT_ERR_NO_CONN
            SimpleNamespace(rc=0, wait_for_publish=lambda t: False, is_published=lambda: False),  # queued, never written
            SimpleNamespace(rc=0, wait_for_publish=lambda t: (_ for _ in ()).throw(RuntimeError("lost")), is_published=lambda: False),
        ]:
            bus = main.Bus.__new__(main.Bus)
            bus.lock, bus.waiting = threading.Lock(), {}
            bus.c = SimpleNamespace(publish=lambda *a, info=info, **k: info)
            old, main.log = main.log, lambda m: None
            try:
                with self.assertRaises(main.SttError) as e:
                    bus.ask("thêm trứng vào danh sách", timeout=0.05)
            finally:
                main.log = old
            self.assertEqual(e.exception.code, "not_sent")
            self.assertEqual(bus.waiting, {})

    def test_the_next_command_replaces_the_one_nobody_waited_for(self):
        bus, sent = main.Bus.__new__(main.Bus), []
        bus.lock, bus.waiting = threading.Lock(), {}

        def publish(topic, body, **k):
            sent.append(json.loads(body))
            return SimpleNamespace(rc=0, wait_for_publish=lambda t: True, is_published=lambda: True)

        def answer(cid):
            bus.on_message(None, None, SimpleNamespace(topic=main.RESULT, payload=json.dumps({"id": cid, "result": "Dạ."}).encode(), retain=False))

        bus.c = SimpleNamespace(publish=publish)
        with mock.patch.object(main, "log", lambda m: None):
            for _ in range(2):
                threading.Timer(0.1, bus.drop).start()
                self.assertEqual(bus.ask("mai có mưa không", timeout=5), {"later": True})
            first, second = (m["id"] for m in sent)
            self.assertEqual([m.get("replaces") for m in sent], [None, first])
            threading.Timer(0.1, answer, (second,)).start()
            self.assertEqual(bus.again()["result"], "Dạ.")  # no words after it: the answer after all
            self.assertEqual((bus.waiting, bus.again()), ({}, None))
            threading.Timer(0.1, lambda: answer(sent[-1]["id"])).start()
            self.assertEqual(bus.ask("mấy giờ rồi", timeout=5)["result"], "Dạ.")
        self.assertNotIn("replaces", sent[-1])

    def test_a_sent_command_waits_for_its_answer(self):
        bus = main.Bus.__new__(main.Bus)
        bus.lock, bus.waiting = threading.Lock(), {}
        bus.c = SimpleNamespace(publish=lambda *a, **k: SimpleNamespace(rc=0, wait_for_publish=lambda t: True, is_published=lambda: True))
        self.assertIsNone(bus.ask("phòng mấy độ", timeout=0.05))  # sent, no answer in time: the finding 100 line


    def test_an_open_order_never_holds_the_mqtt_thread(self):
        import time
        from unittest import mock

        import opener

        bus = main.Bus.__new__(main.Bus)
        bus.c, gate, done = SimpleNamespace(publish=lambda *a, **k: None), threading.Event(), threading.Event()
        slow = lambda *a, **k: gate.wait(5) and done.set()  # noqa: E731
        with mock.patch.object(opener, "handle", slow):
            start = time.monotonic()
            bus.on_message(None, None, SimpleNamespace(topic=opener.TOPIC, payload=b"{}", retain=False))
            self.assertLess(time.monotonic() - start, 0.1)
            gate.set()
            self.assertTrue(done.wait(2))

    def test_a_slow_question_never_holds_the_mqtt_thread(self):
        import json
        import sys
        import time
        from datetime import datetime, timezone
        from unittest import mock

        import query

        bus = main.Bus.__new__(main.Bus)
        out, gate = [], threading.Event()
        bus.c = SimpleNamespace(publish=lambda topic, body, **k: out.append((topic, json.loads(body))))
        slow = lambda env: gate.wait(5) and {"cpu_pct": 1.0, "mem_pct": 2.0, "uptime_h": 3.0}  # noqa: E731
        ts = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
        payload = json.dumps({"v": 1, "ts": ts, "id": "Q-1", "what": "system"}).encode()
        old, main.log = main.log, lambda m: None
        try:
            with mock.patch.dict(query.PROBES, {"system": slow}), mock.patch.object(sys, "platform", "win32"):
                start = time.monotonic()
                bus.on_message(None, None, SimpleNamespace(topic=query.TOPIC, payload=payload, retain=False))
                self.assertLess(time.monotonic() - start, 0.1)  # back to paho at once: power and open orders still flow
                self.assertEqual(out, [])
                gate.set()
                for _ in range(100):
                    if out:
                        break
                    time.sleep(0.02)
        finally:
            main.log = old
        self.assertEqual(out[0][0], query.RESULT_TOPIC)
        self.assertEqual({k: out[0][1][k] for k in ("id", "ok")}, {"id": "Q-1", "ok": True})


if __name__ == "__main__":
    unittest.main()


class SpokenTest(unittest.TestCase):
    def test_the_voice_on_this_pc_says_times_in_words_part_by_part(self):
        said = []
        with mock.patch.object(main, "log", lambda m: None):
            speak = main.make_speak(main.Config(), lambda data: None, {"say": lambda text, quiet, parts, at: said.append((text, parts)) or True})
            speak("Mai 7:00–9:30 Vật lý (#2).")
            speak("Lúc 15:00. Hết.", ["Lúc 15:00.", "Hết."], lambda i: None)
        self.assertEqual(said, [("Mai 7 giờ đến 9 giờ rưỡi sáng, Vật lý.", None), ("Lúc 3 giờ chiều. Hết.", ["Lúc 3 giờ chiều.", "Hết."])])


class HumTest(unittest.TestCase):
    def test_only_the_voice_on_this_pc_says_let_me_see(self):
        local, played = {}, []
        hum = main.make_hum(local)
        with mock.patch.dict(sys.modules, sounddevice=SimpleNamespace(play=lambda *a: played.append(a))):
            self.assertFalse(hum())  # no local voice, or still loading: silent, nothing asked of vega-voice
            local["hum"] = (["clip"], 48000)
            self.assertTrue(hum())
        self.assertEqual(played, [("clip", 48000)])


class AfterTest(unittest.TestCase):
    """v33 `after`: a page waits until the answer to that very question is read (brief 0050)."""

    def test_waits_for_this_question_only(self):
        bus = main.Bus.__new__(main.Bus)
        bus.turn = None
        self.assertFalse(bus.stopped("VOICE-1", 5))  # nothing is being answered here: at once
        bus.turn = ("VOICE-1", threading.Event(), [])
        self.assertFalse(bus.stopped("VOICE-2", 5))
        t = time.monotonic()
        self.assertFalse(bus.stopped("VOICE-1", 0.1))  # read for too long: opened anyway
        self.assertGreater(time.monotonic() - t, 0.09)
        threading.Timer(0.1, bus.read, (True,)).start()
        self.assertTrue(bus.stopped("VOICE-1", 5))
        bus.read(False)  # something later without a question of its own (the owner's voice recorded) changes nothing
        self.assertTrue(bus.stopped("VOICE-1", 5))


class ShowVoiceTest(unittest.TestCase):
    """Criterion 3 of brief 0050: a part's card comes within 0.3 s of its first sound."""

    def test_the_card_changes_when_its_part_is_heard(self):
        import numpy as np

        rate, heard, told = 8000, [], []

        class Speaker:
            """A sound card that plays in real time and holds `latency` seconds."""

            latency = 0.15

            def __init__(self, **_):
                self.end = None

            __enter__ = lambda self: self  # noqa: E731

            def abort(self):
                self.end = 0

            def __exit__(self, *_):
                time.sleep(max(0, self.end - time.monotonic()))

            def write(self, c):
                now = time.monotonic()
                start = max(self.end or 0, now)
                if c[0] != 0:  # a part's first chunk
                    heard.append(start)
                self.end = start + len(c) / rate
                time.sleep(max(0, self.end - now - self.latency))
                return False

        class Voice:
            sample_rate = rate

            def infer_stream(self, text, voice, temperature=1.0):
                if text == "dài":
                    yield np.zeros(rate * 2, np.float32)
                    return
                for i in range(3):
                    time.sleep(0.02 if text != "chậm" else 0.25)  # the last one is made slower than it is said
                    chunk = np.zeros(rate // 5, np.float32)
                    chunk[0] = i == 0
                    yield chunk

        mods = {"sounddevice": SimpleNamespace(OutputStream=Speaker), "vieneu": SimpleNamespace(Vieneu=lambda **_: Voice())}
        with mock.patch.dict(sys.modules, mods), mock.patch.object(main, "log", lambda m: None), mock.patch.object(main, "Robot", lambda *_: lambda c: c), mock.patch.object(main, "HUMS", ("một",)):
            local = main.local_voice(main.Config(voice_local="x"))
            for _ in range(200):
                if "say" in local:
                    break
                time.sleep(0.01)
            self.assertTrue(local["say"]("một hai chậm", threading.Event(), ["một", "hai", "chậm"], lambda i: told.append((i, time.monotonic()))))
            quiet = threading.Event()  # criterion 6: a stop in the middle of a long chunk is not to wait for its end
            threading.Timer(0.3, quiet.set).start()
            t = time.monotonic()
            local["say"]("dài", quiet)
            self.assertLess(time.monotonic() - t, 0.6)
        self.assertEqual([i for i, _ in told], [0, 1, 2])
        for (i, at), sound in zip(told, heard):
            self.assertLess(abs(at - sound), 0.3, i)
        self.assertEqual(len(heard), 3)
        for a, b in zip(heard, heard[1:]):  # 0.6 s of sound, then a rest: the sentences do not run into each other
            self.assertGreater(b - a, 0.85)

    def test_piper_reads_part_by_part_and_a_stop_ends_it(self):
        did = []
        with mock.patch.object(main, "get_tts", lambda url, text, lang: text.encode()), mock.patch.object(main, "log", lambda m: None), mock.patch.dict(sys.modules, sounddevice=SimpleNamespace(stop=lambda: None)):
            speak = main.make_speak(main.Config(), did.append)
            speak("A. B.", ["A.", "B."], did.append)
            self.assertEqual(did, [0, b"A.", 1, b"B."])
            did.clear()
            speak("A. B.")
            self.assertEqual(did, [b"A. B."])
            did.clear()
            speak = main.make_speak(main.Config(), lambda d: (did.append(d), speak.hush()))
            speak("A. B.", ["A.", "B."], did.append)
            self.assertEqual(did, [0, b"A."])


class PcStateTest(unittest.TestCase):
    """v24: the PC's agent says it is up (retained), its Last Will says it went away, and a clean stop says so itself."""

    def bus(self):
        from unittest import mock
        bus = main.Bus.__new__(main.Bus)
        bus.connected, bus.url, bus.refused = threading.Event(), "wss://vega-pi/mqtt", None
        bus.publish_core = lambda: None
        bus.sent = []
        bus.c = SimpleNamespace(subscribe=lambda subs: None, publish=lambda *a, **k: bus.sent.append((a, k)) or SimpleNamespace(rc=0, wait_for_publish=lambda t: None, is_published=lambda: True),
                                disconnect=lambda: bus.sent.append("disconnect"), loop_stop=lambda: None)
        for p in (mock.patch.object(main.query, "health_now", lambda wait=0: None), mock.patch.object(main.opener, "warm_store", lambda: None),
                  mock.patch.object(main, "log", lambda m: None)):
            p.start()
            self.addCleanup(p.stop)
        return bus

    def test_on_connect_says_online_retained_on_windows_only(self):
        import json
        from unittest import mock
        bus = self.bus()
        with mock.patch.object(main.sys, "platform", "linux"):
            bus.on_connect(bus.c, None, None, SimpleNamespace(is_failure=False), None)
        self.assertEqual(bus.sent, [])  # the Pi 3's agent never speaks for the PC
        with mock.patch.object(main.sys, "platform", "win32"):
            bus.on_connect(bus.c, None, None, SimpleNamespace(is_failure=False), None)
        (topic, body), k = bus.sent[0]
        self.assertEqual((topic, k), (main.PC_STATE, {"qos": 1, "retain": True}))
        state = json.loads(body)
        self.assertEqual(set(state), {"v", "online", "ts", "agent", "contract", "host"})
        self.assertEqual((state["v"], state["online"], state["contract"]), (1, True, 38))
        self.assertRegex(state["agent"], r"^[\d.]+(\+[0-9a-f]{7})?$")  # the brain reads the commit after the +
        self.assertTrue(1 <= len(state["agent"]) <= 20 and 1 <= len(state["host"]) <= 40)
        self.assertRegex(state["ts"], r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$")
        with mock.patch.object(main.socket, "gethostname", lambda: "x" * 80 + "\n"):
            self.assertEqual(bus.pc_state()["host"], "x" * 40)
        with mock.patch.object(main.socket, "gethostname", lambda: ""):
            self.assertEqual(bus.pc_state()["host"], "PC")

    def test_the_commit_is_left_out_outside_git_or_without_git(self):
        from unittest import mock
        with mock.patch.object(main.subprocess, "run", return_value=SimpleNamespace(returncode=128, stdout="")):
            self.assertEqual(main.commit(), "")
        with mock.patch.object(main.subprocess, "run", side_effect=FileNotFoundError):
            self.assertEqual(main.commit(), "")
        with mock.patch.object(main.subprocess, "run", return_value=SimpleNamespace(returncode=0, stdout="c0cce69f" + "0" * 32 + "\n")):
            self.assertEqual(main.commit(), "+c0cce69")

    def test_a_clean_stop_says_offline_and_the_will_says_it_otherwise(self):
        import json
        from unittest import mock
        bus = self.bus()
        bus.connected.set()
        with mock.patch.object(main.sys, "platform", "win32"):
            bus.close()
        self.assertEqual(bus.sent, [((main.PC_STATE, main.OFFLINE), {"qos": 1, "retain": True}), "disconnect"])
        self.assertEqual(json.loads(main.OFFLINE), {"v": 1, "online": False})
        bus.sent.clear()
        bus.connected.clear()
        with mock.patch.object(main.sys, "platform", "win32"):
            bus.close()  # not connected: nothing to say, the Last Will did
        self.assertEqual(bus.sent, ["disconnect"])
        bus.sent.clear()
        bus.connected.set()
        bus.c.publish = lambda *a, **k: bus.sent.append((a, k)) or SimpleNamespace(rc=0, wait_for_publish=lambda t: None, is_published=lambda: False)
        with mock.patch.object(main.sys, "platform", "win32"):
            bus.close()  # the broker never took "offline": no DISCONNECT, so the Last Will still says it
        self.assertEqual(bus.sent, [((main.PC_STATE, main.OFFLINE), {"qos": 1, "retain": True})])

    def test_the_last_will_is_set_before_connecting(self):
        from unittest import mock
        try:
            import paho.mqtt.client  # noqa: F401
        except ImportError:
            self.skipTest("paho-mqtt is not installed here")
        cfg = SimpleNamespace(mqtt_url="mqtt://127.0.0.1:9", mqtt_user="", mqtt_pass="")  # nobody listens there
        with mock.patch.object(main.sys, "platform", "win32"):
            real = main.Bus(cfg)
        self.addCleanup(real.close)
        self.assertEqual((real.c._will_topic, real.c._will_payload, real.c._will_qos, real.c._will_retain),
                         (main.PC_STATE.encode(), main.OFFLINE.encode(), 1, True))


class ControlDispatchTest(unittest.TestCase):
    def test_close_and_volume_are_answered_on_their_own_topics_off_the_mqtt_thread(self):
        import json
        from unittest import mock
        bus = main.Bus.__new__(main.Bus)
        sent, gate = [], threading.Event()
        bus.c = SimpleNamespace(publish=lambda topic, body, **k: sent.append((topic, json.loads(body))))

        def slow_close(payload, retained, log, reply):
            gate.wait(5)
            reply("C-1", "not_running")

        with mock.patch.object(main.control, "handle_close", slow_close), mock.patch.object(main.control, "handle_volume", lambda p, r, log, reply: reply("V-1", None)):
            bus.on_message(None, None, SimpleNamespace(topic=main.control.CLOSE_TOPIC, payload=b"{}", retain=False))  # returns at once
            bus.on_message(None, None, SimpleNamespace(topic=main.control.VOLUME_TOPIC, payload=b"{}", retain=False))
            for _ in range(100):
                if sent:
                    break
                threading.Event().wait(0.01)
            gate.set()
            for _ in range(100):
                if len(sent) == 2:
                    break
                threading.Event().wait(0.01)
        self.assertEqual([t for t, _ in sent], [main.control.VOLUME_RESULT, main.control.CLOSE_RESULT])
        self.assertEqual({k: sent[1][1][k] for k in ("v", "id", "ok", "error")}, {"v": 1, "id": "C-1", "ok": False, "error": "not_running"})
        self.assertEqual(set(sent[0][1]), {"v", "ts", "id", "ok"})
