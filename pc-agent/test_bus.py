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


if __name__ == "__main__":
    unittest.main()
