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


if __name__ == "__main__":
    unittest.main()
