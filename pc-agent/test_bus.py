"""python -m unittest discover pc-agent  — the MQTT callback survives a bad message (paho would end its thread otherwise)."""

import threading
import unittest
from types import SimpleNamespace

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
        client = SimpleNamespace(subscribe=subs.append)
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
            self.assertEqual(len(subs), 1)
            self.assertIn((main.query.TOPIC, 1), subs[0])  # questions at QoS 1, as the brain sends them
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
