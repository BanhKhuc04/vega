"""python -m unittest discover pc-agent  — open and play orders (brief 0031): nothing is really opened or pressed here."""

import json
import os
import re
import unittest
from datetime import datetime, timedelta, timezone

from opener import APPS, KEYS, handle, order_of

HERE = os.path.dirname(os.path.abspath(__file__))
NOW = datetime(2026, 12, 7, 9, 30, tzinfo=timezone.utc)


def order(age_s=0, **what):
    ts = (datetime.now(timezone.utc) - timedelta(seconds=age_s)).isoformat().replace("+00:00", "Z")
    return json.dumps({"v": 1, "ts": ts, **what})


class OpenerTest(unittest.TestCase):
    def setUp(self):
        self.started, self.pressed, self.logs = [], [], []

    def go(self, payload, retained=False, platform="win32", env=None):
        return handle(payload, retained, self.logs.append, start=self.started.append, key=self.pressed.append, platform=platform, env=env or {})

    def test_an_app_a_page_and_a_key_run(self):
        self.assertEqual(self.go(order(app="spotify")), ("app", "spotify"))
        self.assertEqual(self.go(order(url="https://www.youtube.com/")), ("url", "https://www.youtube.com/"))
        self.assertEqual(self.go(order(key="next")), ("key", "next"))
        self.assertEqual(self.started, ["spotify:", "https://www.youtube.com/"])
        self.assertEqual(self.pressed, ["next"])

    def test_the_env_may_point_an_app_of_the_list_elsewhere(self):
        self.go(order(app="zalo"), env={"PC_APP_ZALO": r"C:\Apps\Zalo.exe"})
        self.assertEqual(self.started, [r"C:\Apps\Zalo.exe"])

    def test_replays_paths_and_bad_pages_never_run(self):
        bad = [
            (order(app="spotify"), True),
            (order(app="spotify", age_s=31), False),
            (order(app=r"C:\Windows\System32\cmd.exe"), False),
            (order(app="cmd"), False),
            (order(url="http://example.org/"), False),
            (order(url="file:///C:/x.bat"), False),
            (order(url="https://youtube.com@evil.example/"), False),
            (order(url="https://example.org/ & calc"), False),
            (order(url="https://localhost/"), False),
            (order(key="format"), False),
            (order(app="chrome", url="https://a.example/"), False),
            (json.dumps({"v": 2, "ts": NOW.isoformat(), "app": "chrome"}), False),
            ("not json", False),
        ]
        for payload, retained in bad:
            self.assertIsNone(self.go(payload, retained), payload)
        self.assertEqual((self.started, self.pressed), ([], []))
        self.assertEqual(len(self.logs), len(bad))

    def test_off_windows_nothing_runs(self):
        self.assertIsNone(self.go(order(app="chrome"), platform="linux"))
        self.assertEqual(self.started, [])

    def test_an_app_not_installed_is_logged(self):
        def missing(_):
            raise FileNotFoundError("not found")

        self.assertIsNone(handle(order(app="steam"), False, self.logs.append, start=missing, platform="win32", env={}))
        self.assertIn("could not open", self.logs[-1])

    def test_the_clock_both_ways(self):
        ts = lambda s: (NOW + timedelta(seconds=s)).isoformat()  # noqa: E731
        self.assertEqual(order_of(json.dumps({"v": 1, "ts": ts(-29), "key": "mute"}), False, NOW), ("key", "mute"))
        self.assertEqual(order_of(json.dumps({"v": 1, "ts": ts(31), "key": "mute"}), False, NOW), (None, "stale"))

    def test_same_lists_as_the_contract(self):
        with open(os.path.join(HERE, "..", "packages", "contract", "src", "system.ts"), encoding="utf-8") as f:
            src = f.read()
        names = lambda const: re.findall(r"'([a-z_]+)'", re.search(const + r" = \[([^\]]*)\]", src).group(1))  # noqa: E731
        self.assertEqual(list(APPS), names("PC_APPS"))
        self.assertEqual(list(KEYS), names("MEDIA_KEYS"))


if __name__ == "__main__":
    unittest.main()
