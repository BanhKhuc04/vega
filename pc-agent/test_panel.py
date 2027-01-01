import json
import threading
import unittest
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest import mock

import desktop
import main
import panel
import remind
from test_agent import Rig

NOW = datetime.now(timezone.utc)
TS = NOW.isoformat()
WEATHER = {"now": 21, "min": 17.5, "max": 24, "code": 61, "rain": [{"at": "14:00", "pct": 70}]}
GOOD = [
    {"kind": "day", "title": "Hôm nay", "items": [{"what": "class", "text": "Toán", "at": "07:30"}, {"what": "task", "text": "Giặt đồ"}], "weather": WEATHER},
    {"kind": "weather", "title": "Hà Nội", "weather": WEATHER},
    {"kind": "timers", "items": [{"id": 3, "text": "mì", "start": TS, "end": TS}]},
    {"kind": "timers", "items": []},
    {"kind": "remind", "id": 3, "text": "uống nước", "at": "09:00"},
    {"kind": "gauges", "title": "Máy tính", "items": [{"label": "CPU", "value": 41, "unit": "%", "pct": 41, "level": "ok"}, {"label": "CO₂", "value": 800, "unit": "", "level": "warn"}]},
    {"kind": "list", "title": "Mua sắm", "items": [{"text": "sữa", "done": False}]},
    {"kind": "week", "title": "Tuần này", "days": [{"day": f"2027-01-0{d}", "items": []} for d in range(4, 10)] + [{"day": "2027-01-10", "items": [{"start": 420, "end": 570, "text": "Toán", "room": "D9", "off": True}]}]},
    {"kind": "due", "title": "Hạn nộp", "items": [{"text": "Báo cáo", "day": "2027-01-05"}]},
    {"kind": "spend", "title": "Tháng này", "items": [{"text": "Ăn uống", "vnd": 45000}]},
    {"kind": "rows", "title": "Lời nhắc", "items": [{"text": "Gọi mẹ", "at": "19:00", "note": "mỗi ngày"}, {"text": "x"}]},
    {"kind": "fact", "title": "12 nhân 8", "value": "96"},
]
REMIND = GOOD[4]


def order(body, ts=None, **more):
    return json.dumps({"v": 1, "ts": ts or datetime.now(timezone.utc).isoformat(), "id": "a.1", "panel": body, **more})


def timer(n, minutes=10, text="mì"):
    now = datetime.now(timezone.utc)
    return {"id": n, "text": text, "start": now.isoformat(), "end": (now + timedelta(minutes=minutes)).isoformat()}


class Order(unittest.TestCase):
    """The same panels as packages/contract/tests/system.test.ts."""

    def take(self, payload, retained=False):
        got, logs = [], []
        panel.handle(payload, retained, logs.append, lambda i, p: got.append((i, p)) or True)
        return got, logs

    def test_every_kind_of_the_contract(self):
        for p in GOOD:
            self.assertEqual(self.take(order(p)), ([("a.1", p)], [f"[panel] {p['kind']}"]))

    def test_nothing_else(self):
        w = GOOD[1]
        for p in (
            None, [], "day", {}, {"kind": "html", "title": "x"}, {"kind": ["day"]}, {"kind": "music", "title": "x"}, {"kind": "weather", "title": "x"},
            {**REMIND, "at": "9:00"}, {**REMIND, "at": "09:00\n"}, {**REMIND, "url": "https://a.b"}, {**REMIND, "id": True}, {**REMIND, "id": 1.5}, {**REMIND, "text": ""},
            {**REMIND, "text": "x" * 201}, {**w, "weather": {**WEATHER, "now": 10**400}}, {**w, "weather": {**WEATHER, "code": 100}}, {**w, "weather": {**WEATHER, "rain": [{"at": "14:00", "pct": 101}]}},
            {"kind": "list", "title": "x", "items": [{"text": "x", "done": False}] * 13}, {"kind": "list", "title": "x", "items": [{"text": "x", "done": 0}]},
            {**GOOD[7], "days": GOOD[7]["days"][1:]}, {**GOOD[7], "days": GOOD[7]["days"][1:] + [{"day": "2027-01-10", "items": [{"start": 570, "end": 420, "text": "x"}]}]}, {"kind": "due", "title": "x", "items": [{"text": "x", "day": "5/1"}]},
            {"kind": "spend", "title": "x", "items": [{"text": "x", "vnd": 0.5}]}, {"kind": "rows", "title": "x", "items": []}, {"kind": "fact", "title": "x", "value": ""},
            {"kind": "gauges", "title": "x", "items": []}, {"kind": "timers", "items": [timer(1)] * 4}, {"kind": "timers", "items": [{**timer(1), "end": "2026-12-26T10:00:00"}]},
        ):
            self.assertEqual(self.take(order(p)), ([], ["[panel] ignored: invalid"]), p)
        nan = order(w).replace("21", "NaN")
        self.assertEqual(self.take(nan)[1], ["[panel] ignored: invalid"])

    def test_what_vegas_says_about_it(self):
        def take(body, parts):
            got = []
            panel.handle(order(body, parts=parts), False, lambda m: None, lambda i, p, parts=None: got.append(parts))
            return got

        good = [{"say": "Hôm nay có hai việc.", "lit": [0, 1]}, {"say": "Chiều mưa.", "lit": ["weather", "rain"]}]
        self.assertEqual(take(GOOD[0], good), [good])
        self.assertEqual(take(GOOD[0], [{"say": "x"}]), [[{"say": "x"}]])
        for bad in (None, [], [{"say": "x"}] * 3, [{"say": ""}], [{"say": " x"}], [{"say": "x\ny"}], [{"say": "x" * 301}], [{"say": "x", "lit": []}], [{"say": "x", "lit": [2]}], [{"say": "x", "lit": [-1]}],
                    [{"say": "x", "lit": [True]}], [{"say": "x", "lit": ["title"]}], [{"say": "x", "lit": [[0]]}], [{"say": "x", "html": "x"}], [{"lit": [0]}], "x"):
            self.assertEqual(take(GOOD[0], bad), [], bad)
        self.assertEqual(take(GOOD[5], [{"say": "x", "lit": ["weather"]}]), [])

    def test_never_a_replay_nor_a_word_of_it_in_the_log(self):
        self.assertEqual(self.take(order(REMIND), True), ([], ["[panel] ignored: retained"]))
        self.assertEqual(self.take(order(REMIND, (NOW - timedelta(minutes=2)).isoformat())), ([], ["[panel] ignored: stale"]))
        self.assertEqual(self.take(order(REMIND, extra=1)), ([], ["[panel] ignored: invalid"]))
        logs = []
        panel.handle(order(REMIND), False, logs.append, lambda i, p: False)
        self.assertEqual(logs, ["[panel] remind: not shown now"])

    def test_the_bus_listens_and_a_pc_without_an_orb_ignores_it(self):
        bus, got = main.Bus.__new__(main.Bus), []
        msg = SimpleNamespace(topic=panel.TOPIC, payload=order(REMIND), retain=False)
        bus.panel = None
        self.assertIsNone(bus.on_message(None, None, msg))
        bus.panel = lambda i, p: got.append(p["kind"]) or True
        with mock.patch.object(main, "log"):
            bus.on_message(None, None, msg)
        self.assertEqual(got, ["remind"])


class Words(unittest.TestCase):
    def test_which_sentences_are_about_the_panels(self):
        for t in ("tắt bảng", "Tắt bảng.", "đóng bảng này đi", "ẩn thẻ nhạc giúp anh nhé", "close the panel"):
            self.assertTrue(panel.said(panel.OFF, t), t)
        for t in ("tắt bảng điện", "tắt đèn", "đóng cửa", "tắt bảng rồi mở đèn", "tắt nhạc"):
            self.assertFalse(panel.said(panel.OFF, t), t)
        for t in ("mở thẻ nhạc", "đang phát bài gì đó?", "bài này tên gì", "bài hát này là bài gì", "đang nghe bài nào"):
            self.assertTrue(panel.said(panel.MUSIC, t), t)
        for t in ("hiện lại bảng", "Hiện lại bảng đi em.", "bảng vừa nãy", "bảng lúc nãy đâu rồi?", "cho anh xem lại bảng vừa rồi", "mở bảng vừa nãy", "show the panel again"):
            self.assertTrue(panel.said(panel.AGAIN, t), t)
        for t in ("hiện bảng", "bảng", "tắt bảng", "nhắc lại", "hiện lại bảng điểm", "mở lại bảng tính", "bảng điện vừa nãy"):
            self.assertFalse(panel.said(panel.AGAIN, t), t)
        for t in ("mở nhạc", "bài này nói về gì", "mở bài hát lạc trôi", "phát nhạc đi"):
            self.assertFalse(panel.said(panel.MUSIC, t), t)

    def test_they_never_reach_the_brain(self):
        r, shown = Rig(panels=lambda text, who: {"tắt bảng": "", "đóng bảng": "Không có bảng nào."}.get(text)), []
        r.agent.type("tắt bảng", shown.append)
        r.agent.type("đóng bảng", shown.append)
        self.assertEqual((r.asked, r.spoken, shown, r.agent.mode), ([], ["", "Không có bảng nào."], ["Không có bảng nào."], "idle"))
        r.agent.type("mấy giờ rồi")
        self.assertEqual(r.asked, ["mấy giờ rồi"])


class Gist(unittest.TestCase):
    """How an answer that came with a panel is read (contract v34 `parts`)."""

    ANSWER = {"id": "V1", "result": "Dài, đủ ba việc.", "speak": "A. B."}

    def test_part_by_part_with_what_lights_up(self):
        said, at, shown = [], [], []
        r = Rig(answer=self.ANSWER, show=lambda *a: None)
        r.agent.by_panel = lambda cid, speak: (cid, speak) == ("V1", "A. B.") and (["A.", "B."], at.append)
        r.agent.speak = lambda *a: said.append(a)
        r.agent.type("hôm nay có gì", shown.append)
        self.assertEqual((said, at, shown), ([("A. B.", ["A.", "B."], at.append)], [2], ["A. B."]))

    def test_the_whole_answer_on_a_pc_without_the_orb(self):
        put, by_panel = panel.unseen()
        panel.handle(order(GOOD[0], id="V1", parts=[{"say": "A."}]), False, lambda m: None, put)
        self.assertEqual((by_panel("V1", "A."), by_panel("V0", "A."), by_panel(None, "A.")), (False, None, None))
        panel.handle(order(GOOD[0], id="V2"), False, lambda m: None, put)
        self.assertIsNone(by_panel("V2", "A."))

    def test_the_whole_answer_where_the_panel_is_not(self):
        r, shown = Rig(answer=self.ANSWER), []
        r.agent.by_panel = lambda cid, speak: False
        r.agent.type("hôm nay có gì", shown.append)
        r.agent.by_panel = lambda cid, speak: None
        r.agent.type("hôm nay có gì")
        self.assertEqual((r.spoken, shown), (["Dài, đủ ba việc.", "A. B."], ["Dài, đủ ba việc."]))


class Shown(unittest.TestCase):
    """The agent's side, without a window."""

    def setUp(self):
        self.did, self.esc, self.missed, self.unseen = [], [], [], False
        self.w = w = desktop.AppWindow("https://pi.example/desk.html", {"stop": lambda: w.end_show(), "ask": lambda t: self.did.append(t) or True}, self.did.append)
        w.orb = SimpleNamespace(shown=lambda: "idle", follow_s=6, since=0, problem="", rect=(1, 2, 3), unseen=lambda cur: self.unseen, answer=lambda t: self.did.append(("orb", t)))
        w.proc = SimpleNamespace(stdout=[], poll=lambda: None)
        w.changed = lambda: None
        w.missed = lambda at, text: self.missed.append((at, text))

        def key(action, log):
            self.esc.append("taken")
            return lambda: self.esc.append("free")

        for p in (mock.patch.object(desktop, "esc_once", key), mock.patch.dict(desktop.os.environ, SHOW="1", PANELS="1")):
            p.start()
            self.addCleanup(p.stop)
        self.addCleanup(lambda: (w.end_show(), setattr(w, "timers", [])))

    def told(self):
        out = []
        while not self.w.out.empty():
            m = self.w.out.get_nowait()
            if "panel" in m:
                out.append((m["id"], m["panel"] and m["panel"]["kind"], m.get("stay")))
            elif "timers" in m:
                out.append((*(t["id"] for t in m["timers"]), "now" if not m["rung"] else "ring", m["orb"]))
        return out

    def until(self, f):
        for _ in range(300):
            if f():
                return
            desktop.time.sleep(0.01)
        self.fail("never")

    def hears(self, **msg):
        self.w.hear(SimpleNamespace(stdout=[json.dumps(msg)]))

    def test_one_at_a_time_and_esc_is_given_back(self):
        self.assertTrue(self.w.put("P1", GOOD[1]))
        self.assertTrue(self.w.put("P2", GOOD[5]))
        self.assertTrue(self.w.put("P2", GOOD[5]))  # delivered twice
        self.hears(shown="P1")  # said late: the next one is up
        self.assertEqual(self.w.panel["id"], "P2")
        self.hears(shown="P2")
        self.assertEqual((self.told(), self.w.panel), ([("P1", "weather", 10), ("P2", "gauges", 10)], None))
        self.assertEqual(self.esc, ["taken", "free"] * 2)

    def test_the_cards_of_an_answer_win(self):
        self.w.put("P1", REMIND)
        self.w.show("Q1", [1])
        self.assertEqual((self.w.panel, self.missed), (None, [("09:00", "uống nước")]))
        self.assertFalse(self.w.put("P2", GOOD[1]))
        self.assertEqual(self.esc, ["taken", "free", "taken"])

    def test_not_over_a_game_nor_with_panels_0(self):
        self.unseen = True
        self.assertFalse(self.w.put("P1", GOOD[1]))
        self.unseen = False
        with mock.patch.dict(desktop.os.environ, PANELS="0"):
            self.assertFalse(self.w.put("P1", GOOD[1]))
            self.assertFalse(self.w.put("P1", {"kind": "timers", "items": [timer(1)]}))
            desktop.time.sleep(0.05)
        self.assertEqual((self.told(), self.esc), ([], []))

    def test_a_game_sends_a_reminder_to_the_notification_and_the_ring_away_until_after_it(self):
        self.w.put("T", {"kind": "timers", "items": [timer(1)]})
        self.w.put("P1", REMIND)
        self.until(lambda: self.w.told)
        self.unseen = True
        self.until(lambda: self.w.told[1] == [])
        self.unseen = False
        self.until(lambda: self.w.told[1])
        self.w.orb.rect = (7, 8, 3)  # dragged
        self.until(lambda: self.w.told[2] == (7, 8, 3))
        self.assertEqual(self.missed, [("09:00", "uống nước")])
        self.assertEqual([m for m in self.told() if m[-1] is not None and m[0] != "P1"], [(1, "ring", (1, 2, 3)), ("now", (1, 2, 3)), (1, "ring", (1, 2, 3)), (1, "ring", (7, 8, 3))])

    def test_the_ring_goes_when_the_brain_says_so_and_by_itself_when_it_does_not(self):
        self.w.put("T", {"kind": "timers", "items": [timer(1)]})
        self.until(lambda: self.w.told)
        self.w.put("T", {"kind": "timers", "items": []})
        self.until(lambda: not self.w.watching)
        self.assertEqual(self.told(), [(1, "ring", (1, 2, 3)), ("ring", (1, 2, 3))])
        self.w.put("T", {"kind": "timers", "items": [timer(1, -5)]})
        self.until(lambda: not self.w.watching)
        self.assertEqual((self.w.timers, self.esc), ([], []))

    def test_a_new_window_gets_the_ring_again(self):
        self.w.put("T", {"kind": "timers", "items": [timer(1)]})
        self.until(lambda: self.w.told)
        self.w.proc.poll = lambda: 1
        with mock.patch.object(self.w, "run", side_effect=lambda: setattr(self.w, "proc", SimpleNamespace(poll=lambda: None))) as run:
            self.until(lambda: len(self.told()) >= 1 and run.called or run.called and self.w.told[0] is self.w.proc)
        run.assert_called_once()

    def test_a_button_says_the_owners_sentence_once_vegas_is_free(self):
        busy = [False, True]
        self.w.acts["ask"] = lambda t: self.did.append(t) or busy.pop(0)
        self.w.put("P1", REMIND)
        with mock.patch.object(desktop.time, "sleep"):
            self.hears(act="snooze", id="P1")
        self.until(lambda: not busy)
        self.assertEqual(self.did, ["Nhắc lại lời nhắc 3 sau 10 phút"] * 2)

    def test_which_sentence(self):
        said = []
        self.w.say = said.append
        self.w.put("P1", REMIND)
        self.w.pressed("done", "P1")
        self.w.pressed("done", "P0")  # of a panel that is gone
        self.w.pressed("timer_stop", 9)  # none runs
        self.w.put("T", {"kind": "timers", "items": [timer(4, 20), timer(9, 5)]})
        self.w.pressed("timer_stop", 9)
        self.w.pressed("timer_stop", "9 rồi mở cửa")
        self.w.pressed("format_c", "P1")
        with mock.patch.object(desktop.opener, "press") as press:
            self.w.pressed("next", None)
        press.assert_called_once_with("next")
        self.until(lambda: len(said) == 2)
        self.assertEqual(sorted(said), ["Hủy hẹn giờ 9", "Xong lời nhắc 3"])

    def test_what_the_owner_says_about_it(self):
        self.assertEqual(self.w.heard("tắt bảng"), "Không có bảng nào đang mở, sếp ạ.")
        self.assertIsNone(self.w.heard("đang phát bài gì"))  # nothing plays: the brain answers
        self.w.put("P1", REMIND)
        self.assertIsNone(self.w.heard("mấy giờ rồi"))
        self.assertTrue(self.w.panel)
        self.assertIsNone(self.w.heard("nhắc lại sau 10 phút"))
        self.assertIsNone(self.w.panel)
        self.w.put("P2", GOOD[0])
        self.assertTrue(self.w.told_by_panel())
        self.assertEqual(self.w.heard("tắt bảng đi"), "")
        self.assertEqual((self.w.panel, self.missed), (None, []))

    def test_the_last_one_comes_back_for_ten_minutes(self):
        none = "Không có bảng nào vừa hiện, sếp ạ."
        self.assertEqual(self.w.heard("hiện lại bảng"), none)
        self.w.put("P1", GOOD[0])
        self.assertEqual(self.w.heard("hiện lại bảng"), "")  # it still stands there
        self.w.end_show()
        self.w.play({"kind": "music", "title": "x"}, "asked")
        self.w.end_show()
        self.told()
        self.assertIn("giọng", self.w.heard("hiện lại bảng", "unknown"))
        self.assertIsNone(self.w.panel)
        self.assertEqual(self.w.heard("bảng vừa nãy đâu"), "")
        self.assertEqual((self.w.panel["panel"], [m[1:] for m in self.told()]), (GOOD[0], [("day", 12)]))
        self.w.end_show()
        self.unseen = True
        self.assertEqual(self.w.heard("hiện lại bảng"), "Giờ em chưa hiện bảng được, sếp ạ.")
        self.unseen = False
        self.w.last = self.w.last[0] - desktop.AGAIN_S - 1, self.w.last[1]
        self.assertEqual(self.w.heard("hiện lại bảng"), none)

    def test_not_a_reminder_that_was_answered(self):
        self.w.say = lambda s: None
        for answer in (lambda: (self.w.pressed("done", "P1"), self.hears(shown="P1")), lambda: self.w.heard("nhắc lại sau 5 phút"), lambda: (self.hears(shown="P1"), self.w.heard("xong rồi"))):
            self.w.put("P1", REMIND)
            answer()
            self.assertEqual((self.w.panel, self.w.last), (None, None))
        self.w.put("P1", REMIND)
        self.hears(shown="P1")  # it went by itself
        self.assertEqual(self.w.heard("hiện lại bảng"), "")

    def test_the_gist_is_read_only_where_the_panel_stands(self):
        parts = [{"say": "A.", "lit": [0]}, {"say": "B."}]
        self.assertIsNone(self.w.by_panel("V1", "A. B."))
        self.w.put("V1", GOOD[0], parts=parts)
        self.assertIsNone(self.w.by_panel("V0", "A. B."))
        self.w.end_show()
        self.w.put("V1", GOOD[0], parts=parts)
        says, at = self.w.by_panel("V1", "A. B.")
        while not self.w.out.empty():
            self.w.out.get_nowait()
        for i in (0, 1, 0, 2, 0):  # the last one: a sound that was still on its way
            at(i)
        self.assertEqual((says, [self.w.out.get_nowait() for _ in range(5)]), (["A.", "B."], [{"id": "V1", "lit": x} for x in ([0], None, [0], None, None)]))
        self.w.put("V2", GOOD[0], parts=parts)
        self.assertIsNone(self.w.by_panel("V2", "A. C."))
        self.unseen = True
        self.w.put("V3", GOOD[0], parts=parts)
        self.assertIs(self.w.by_panel("V3", "A. B."), False)

    def test_a_reminder_is_shown_once(self):
        toasts, done = [], threading.Event()
        r = remind.Reminders(lambda *a: (toasts.append(a), done.set()), lambda: False, lambda m: None, sleep=lambda s: None, panelled=self.w.reminded)
        self.w.missed = r.missed
        said = lambda t: json.dumps({"v": 1, "type": "announce", "text": f"Nhắc sếp: {t}", "ts": datetime.now(timezone.utc).isoformat()})  # noqa: E731
        r.handle(said("uống nước"), False)
        self.w.put("P1", REMIND)
        self.hears(up="P1")
        self.until(lambda: not self.w.seen)  # asked for: no notification
        self.assertEqual(toasts, [])
        r.handle(said("gọi mẹ"), False)
        self.w.put("P2", {**REMIND, "text": "gọi mẹ", "at": "09:01"})  # the first one had to go
        self.hears(up="P1")  # late
        self.hears(up="P2")
        self.assertTrue(done.wait(3))
        self.until(lambda: "gọi mẹ" not in self.w.seen)
        self.assertEqual(toasts, [("Nhắc sếp, chưa xem · 09:00", "uống nước")])
        self.w.end_show()
        done.clear()
        with mock.patch.dict(desktop.os.environ, PANELS="0"):
            r.handle(said("đổ rác"), False)
            self.assertTrue(done.wait(3))
        self.assertEqual(toasts[-1][1], "đổ rác")

    def test_two_due_together_each_once(self):
        """announce, panel, announce, panel, before the window answers: the panel of the second, a notification of the first."""
        toasts, quiet = [], []
        said = lambda t: json.dumps({"v": 1, "type": "announce", "text": t, "ts": datetime.now(timezone.utc).isoformat()})  # noqa: E731
        r = remind.Reminders(lambda *a: toasts.append(a[1]), lambda: False, lambda m: None, sleep=quiet.append, panelled=self.w.reminded)
        self.w.missed = r.missed
        r.handle(said("Lời nhắc bị lỡ lúc 08:00: uống nước"), False)
        self.w.put("P1", REMIND)
        r.handle(said("Nhắc sếp: gọi mẹ"), False)
        self.w.put("P2", {**REMIND, "text": "gọi mẹ"})
        self.hears(up="P2")
        self.until(lambda: toasts and not self.w.seen)
        desktop.time.sleep(0.05)
        self.assertEqual(toasts, ["uống nước"])

    def test_words_of_long_ago_hide_no_notification(self):
        self.w.seen = {"uống nước": desktop.time.monotonic() - desktop.SEEN_S - 1}
        with mock.patch.object(desktop.time, "sleep"):
            self.assertEqual(self.w.reminded(["uống nước"]), set())

    def test_the_music_card_takes_no_key_and_nobodys_place(self):
        song = {"kind": "music", "title": "x"}
        self.w.put("P1", REMIND)
        self.assertFalse(self.w.play(song, "next"))
        self.w.end_show()
        self.told()
        self.esc.clear()
        self.assertTrue(self.w.play(song, "next"))
        self.w.play({**song, "playing": False}, "changed")
        self.assertEqual(([m[1:] for m in self.told()], self.esc), ([("music", 6), ("music", None)], []))
        self.assertTrue(self.w.play(song, "asked"))
        self.assertEqual(self.told()[-1][1:], ("music", desktop.ASKED_S))


if __name__ == "__main__":
    unittest.main()
