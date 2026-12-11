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


if __name__ == "__main__":
    unittest.main()
