"""python -m unittest discover pc-agent  — the power orders (M14): nothing is ever really locked or shut down here."""

import json
import unittest
from datetime import datetime, timedelta, timezone

from power import COMMANDS, action_of, handle

NOW = datetime(2026, 11, 28, 9, 30, tzinfo=timezone.utc)


def order(action="lock", age_s=0, **extra):
    ts = (datetime.now(timezone.utc) - timedelta(seconds=age_s)).isoformat().replace("+00:00", "Z")
    return json.dumps({"v": 1, "ts": ts, "action": action, **extra})


class PowerTest(unittest.TestCase):
    def setUp(self):
        self.ran, self.logs = [], []

    def go(self, payload, retained=False, platform="win32"):
        return handle(payload, retained, self.logs.append, run=self.ran.append, platform=platform)

    def test_a_fresh_order_runs_its_windows_command(self):
        for action in ("lock", "sleep", "shutdown"):
            self.assertEqual(self.go(order(action)), action)
        self.assertEqual(self.ran, [COMMANDS["lock"], COMMANDS["sleep"], COMMANDS["shutdown"]])
        self.assertIn("/a", COMMANDS["shutdown"][-1])  # the owner is told how to cancel

    def test_replays_and_junk_never_run(self):
        self.assertIsNone(self.go(order("shutdown"), retained=True))
        self.assertIsNone(self.go(order("shutdown", age_s=31)))
        self.assertIsNone(self.go(order("format")))
        self.assertIsNone(self.go(order("shutdown", v=2)))
        self.assertIsNone(self.go("not json"))
        self.assertIsNone(self.go(json.dumps({"v": 1, "action": "lock"})))
        self.assertIsNone(self.go(order(["lock"])))  # unhashable: must be "invalid", not a TypeError
        self.assertIsNone(self.go(order({"x": 1})))
        self.assertEqual(self.ran, [])
        self.assertEqual(len(self.logs), 8)

    def test_off_windows_nothing_runs(self):
        # pc-agent also runs on the Pi 3 (M12): "shut down the PC" must not shut the Pi down
        self.assertIsNone(self.go(order("shutdown"), platform="linux"))
        self.assertEqual(self.ran, [])

    def test_action_of_checks_the_clock_both_ways(self):
        ts = lambda s: (NOW + timedelta(seconds=s)).isoformat()  # noqa: E731
        self.assertEqual(action_of(json.dumps({"v": 1, "ts": ts(-29), "action": "sleep"}), False, NOW), ("sleep", ""))
        self.assertEqual(action_of(json.dumps({"v": 1, "ts": ts(31), "action": "sleep"}), False, NOW), (None, "stale"))
        self.assertEqual(action_of(json.dumps({"v": 1, "ts": "2026-11-28T09:30:00", "action": "sleep"}), False, NOW), (None, "stale"))


if __name__ == "__main__":
    unittest.main()
