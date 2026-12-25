"""python -m unittest discover pc-agent  — thousands of broken or random orders on pc_query and pc_open: nothing raises, nothing
runs that should not, and only an order with a valid id is ever answered (invalid / stale for a bad one)."""

import json
import os
import random
import shutil
import tempfile
import unittest
from datetime import datetime, timedelta, timezone

import control
import opener
import query

ROUNDS = 3000
OK_DATA = {
    "disks": [], "apps": [], "window": {"app": "", "title": ""},
    "screen": {"app": "", "title": "", "text": ""}, "system": {"cpu_pct": 1.0, "mem_pct": 1.0, "uptime_h": 1.0},
    "space": {"drive": "C:", "items": [], "partial": False},
    "look": {"app": "", "title": "", "lines": []},
}


def junk(rng, depth=0):
    """A random JSON value: odd types, odd strings, deep nesting now and then."""
    pick = rng.randrange(12 if depth < 3 else 8)
    return [
        lambda: None, lambda: rng.choice([True, False]), lambda: rng.randint(-2**63, 2**63), lambda: rng.choice([0, 1, 1.0, -1, 1e308, -0.0]),
        lambda: "".join(chr(rng.choice([rng.randrange(32, 127), rng.randrange(0, 0x110000)])) for _ in range(rng.randrange(0, 80))),
        lambda: rng.choice(["", " ", "zalo", "chrome", "disks", "screen", "..", "C:\\Windows\\System32\\cmd.exe", "calc & whoami", "😀" * 40, "x" * 70]),
        lambda: rng.choice(["2026-12-23T09:30:00Z", "2026-13-40T99:99:99Z", "yesterday", datetime.now(timezone.utc).isoformat()]),
        lambda: rng.choice(["UI-1.1", "a b", "x" * 65, "ok_id-9", "\u00e9", ""]),
        lambda: [junk(rng, depth + 1) for _ in range(rng.randrange(4))],
        lambda: {str(junk(rng, depth + 1))[:10]: junk(rng, depth + 1) for _ in range(rng.randrange(4))},
        lambda: {"v": 1, "ts": junk(rng, depth + 1), "id": junk(rng, depth + 1)},
        lambda: [[[[[]]]]],
    ][pick]()


def mutate(rng, good):
    msg = dict(good)
    for _ in range(rng.randrange(1, 4)):
        op = rng.randrange(5)
        keys = list(msg)
        if op == 0 and keys:
            del msg[rng.choice(keys)]
        elif op == 1 and keys:
            msg[rng.choice(keys)] = junk(rng)
        elif op == 2:
            msg[rng.choice(["x", "what", "app", "url", "key", "start", "id", "v", "ts", "\u0000"])] = junk(rng)
        elif op == 3:
            msg["ts"] = (datetime.now(timezone.utc) - timedelta(seconds=rng.choice([-120, -31, 0, 29, 31, 10**6]))).isoformat()
        else:
            msg["id"] = rng.choice(["Q-1", "a b", "x" * 64, "x" * 65, 7, None])
    return msg


def payloads(rng, goods):
    for i in range(ROUNDS):
        kind = i % 4
        if kind == 0:
            yield bytes(rng.randrange(256) for _ in range(rng.randrange(0, 60))), rng.random() < 0.1
        elif kind == 1:
            yield json.dumps(junk(rng)).encode(), rng.random() < 0.1
        elif kind == 2:
            yield json.dumps(mutate(rng, rng.choice(goods))).encode(), rng.random() < 0.1
        else:
            yield ("[" * rng.choice([10, 5000, 100000])).encode(), False  # nesting deeper than json's recursion limit


def valid_id(payload):
    try:
        msg = json.loads(payload)
    except (ValueError, RecursionError):
        return None
    oid = msg.get("id") if isinstance(msg, dict) else None
    return oid if isinstance(oid, str) and opener.ORDER_ID.fullmatch(oid) else None


class FuzzTest(unittest.TestCase):
    def test_pc_query(self):
        rng = random.Random(23)
        now = lambda: datetime.now(timezone.utc).isoformat()  # noqa: E731
        goods = [{"v": 1, "ts": now(), "id": "Q-1", "what": w} for w in query.WHATS]
        probes = {w: (lambda env, w=w: OK_DATA[w]) for w in query.WHATS}
        for payload, retained in payloads(rng, goods):
            replies = []
            query.handle(payload, retained, lambda m: None, lambda *r: replies.append(r), platform="win32", env={}, probes=probes)
            oid = valid_id(payload)
            if retained or oid is None:
                self.assertEqual(replies, [], payload)
                continue
            self.assertEqual(len(replies), 1, payload)
            rid, error, data = replies[0]
            self.assertEqual(rid, oid)
            self.assertIn(error, (None, "invalid", "stale"))
            if error is None:
                what = json.loads(payload)["what"]
                self.assertEqual(data, {what: OK_DATA[what]})
            json.dumps({"v": 1, "id": rid, "ok": error is None, **({"error": error} if error else {}), **(data or {})})

    def test_pc_open(self):
        rng = random.Random(17)
        tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, tmp)
        lnk = os.path.join(tmp, "Zalo.lnk")
        open(lnk, "wb").close()
        now = lambda: datetime.now(timezone.utc).isoformat()  # noqa: E731
        goods = [{"v": 1, "ts": now(), "id": "O-1", **w} for w in ({"app": "zalo"}, {"url": "https://www.youtube.com/"}, {"key": "mute"}, {"start": "Zalo"}, {"file": "bao cao"})]
        report = os.path.join(os.path.realpath(tmp), "bao cao.pdf")
        open(report, "wb").close()
        for payload, retained in payloads(rng, goods):
            started, pressed, replies = [], [], []
            opener.handle(payload, retained, lambda m: None, start=started.append, key=pressed.append, platform="win32", env={},
                          reply=lambda *r: replies.append(r), found=lambda t: True, menus=[tmp],
                          store=lambda: [("Notepad", "Microsoft.WindowsNotepad_8wekyb3d8bbwe!App"), ("Evil", "cmd.exe")], launch=started.append, where=lambda n: None, folders=[tmp])
            for target in started:  # only a fixed app, an https page, or a shortcut found in the Start Menu
                self.assertTrue(target in opener.APPS.values() or target in (lnk, report) or opener.safe_url(target) or target == "Microsoft.WindowsNotepad_8wekyb3d8bbwe!App", target)
            self.assertTrue(all(k in opener.KEYS for k in pressed))
            oid = valid_id(payload)
            if retained or oid is None:
                self.assertEqual(replies, [], payload)
            else:
                self.assertEqual(len(replies), 1, payload)
                self.assertEqual(replies[0][0], oid)
                self.assertIn(replies[0][1], (None, "invalid", "stale", "not_installed", "not_found"))


if __name__ == "__main__":
    unittest.main()


class ControlFuzzTest(unittest.TestCase):
    """pc_close and pc_volume (v24): whatever arrives, only a checked value reaches Windows, and one answer per valid id."""

    def fuzz(self, seed, goods, handle, allowed_errors):
        rng = random.Random(seed)
        for payload, retained in payloads(rng, goods):
            acted, replies = [], []
            handle(payload, retained, lambda m: None, lambda *r: replies.append(r), acted)
            oid = valid_id(payload)
            if retained or oid is None:
                self.assertEqual(replies, [], payload)
            else:
                self.assertEqual(len(replies), 1, payload)
                self.assertEqual(replies[0][0], oid)
                self.assertIn(replies[0][1], allowed_errors)
                self.assertEqual(replies[0][1] is None, bool(acted), payload)
            yield acted

    def test_pc_close(self):
        now = datetime.now(timezone.utc).isoformat()
        goods = [{"v": 1, "ts": now, "id": "C-1", "app": a} for a in ("Notepad", "Google Chrome", "Từ Điển")]

        def handle(payload, retained, log, reply, acted):
            control.handle_close(payload, retained, log, reply, platform="win32", close=acted.append)

        runs = 0
        for acted in self.fuzz(31, goods, handle, (None, "invalid", "stale")):
            self.assertTrue(all(opener.start_name(a) and len(a) >= 2 for a in acted), acted)
            runs += len(acted)
        self.assertGreater(runs, 50)  # the good orders among them do run

    def test_pc_volume(self):
        now = datetime.now(timezone.utc).isoformat()
        goods = [{"v": 1, "ts": now, "id": "V-1", "level": 40}, {"v": 1, "ts": now, "id": "V-1", "mute": False}]

        def handle(payload, retained, log, reply, acted):
            control.handle_volume(payload, retained, log, reply, platform="win32", set_volume=lambda **k: acted.append(k))

        runs = 0
        for acted in self.fuzz(37, goods, handle, (None, "invalid", "stale")):
            runs += len(acted)
            for k in acted:
                self.assertTrue(k in ({"mute": True}, {"mute": False}) or (set(k) == {"level"} and type(k["level"]) is int and 0 <= k["level"] <= 100), k)
        self.assertGreater(runs, 50)
