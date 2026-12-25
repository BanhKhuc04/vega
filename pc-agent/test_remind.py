import json
import sys
import threading
import time
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace

import desktop
import main
import remind

NOW = datetime(2026, 12, 28, 7, 0, tzinfo=timezone.utc)


def said(text, ts=NOW, **more):
    return json.dumps({"v": 1, "type": "announce", "text": text, "ts": ts.isoformat(), **more})


class WhichTest(unittest.TestCase):
    def show(self, text):
        r = remind.reminder_of(said(text), False, NOW)
        return r and (r[0].split(" · ")[0], r[1])

    def test_a_reminder_a_deadline_and_a_class(self):
        self.assertEqual(self.show("Nhắc sếp: gọi mẹ"), ("Nhắc sếp", "gọi mẹ"))
        self.assertEqual(self.show("Nhắc sếp: Mai là hạn: đồ án"), ("Nhắc sếp", "Mai là hạn: đồ án"))
        self.assertEqual(self.show("Lời nhắc bị lỡ lúc 07:00: gọi mẹ"), ("Lời nhắc bị lỡ", "gọi mẹ"))
        self.assertEqual(self.show("Reminder: call mum"), ("Nhắc sếp", "call mum"))
        self.assertEqual(self.show("15 phút nữa sếp học Giải tích, phòng D9."), ("Sắp tới giờ học", "15 phút nữa sếp học Giải tích, phòng D9."))

    def test_the_title_says_when(self):
        self.assertEqual(remind.reminder_of(said("Nhắc sếp: x"), False, NOW)[0], f"Nhắc sếp · {NOW.astimezone():%H:%M}")

    def test_nothing_else_the_brain_says(self):
        for text in ("Chào buổi sáng sếp. Hạn: đồ án 28/12.", "Xong phiên tập trung.", "Đèn bàn không phản hồi: vẫn đang bật.", "Sếp nhờ em: Nhắc sếp: x"):
            self.assertIsNone(self.show(text), text)

    def test_only_what_is_said_now_and_well_formed(self):
        self.assertIsNone(remind.reminder_of(said("Nhắc sếp: x"), True, NOW))
        self.assertIsNone(remind.reminder_of(said("Nhắc sếp: x", NOW - timedelta(minutes=2)), False, NOW))
        for bad in (b"{", b"[1]", b"{}", said("Nhắc sếp: x", type="mood"), said(5), json.dumps({"v": 1, "type": "announce", "text": "Nhắc sếp: x"})):
            self.assertIsNone(remind.reminder_of(bad, False, NOW), bad)

    def test_what_is_urgent_goes_to_the_orb_only(self):
        """`level` high (contract v30), said just now: no other announcement turns the orb red."""
        red, shown = [], []
        r = remind.Reminders(lambda *a: shown.append(a), lambda: False, lambda _m: None, urgent=lambda: red.append(1))
        now = datetime.now(timezone.utc)
        r.handle(said("Có tiếng kính vỡ.", now), False)
        r.handle(said("Có tiếng kính vỡ.", now, level="medium"), False)
        r.handle(said("Có tiếng kính vỡ.", now, level="high"), True)
        r.handle(said("Có tiếng kính vỡ.", now - timedelta(minutes=5), level="high"), False)
        self.assertEqual(red, [])
        r.handle(said("Có tiếng kính vỡ.", now, level="high"), False)
        self.assertEqual((red, shown), ([1], []))

    def test_it_fits_what_windows_takes(self):
        title, text = remind.reminder_of(said("Nhắc sếp: " + "🎓a\n" * 200), False, NOW)
        self.assertLess(len(text.encode("utf-16-le")) // 2, 256)
        self.assertLess(len(title), 64)
        self.assertNotIn("\n", text)

    def test_the_brain_still_says_it_in_these_words(self):
        src = Path(desktop.HERE, "..", "brain", "src")
        code = "".join((src / f).read_text(encoding="utf-8") for f in ("assistant.ts", "study.ts"))
        for words in ("`Nhắc sếp: ${r.text}`", "`Lời nhắc bị lỡ lúc ${hhmm(r.at)}: ${r.text}`", "`Reminder: ${r.text}`", "`Missed reminder from ${hhmm(r.at)}: ${r.text}`", " phút nữa sếp học ${c.subject}"):
            self.assertIn(words, code)


class ShowTest(unittest.TestCase):
    def run_one(self, full, sleep=lambda s: None):
        shown, log, done = [], [], threading.Event()
        r = remind.Reminders(lambda *a: shown.append(a), full, lambda m: (log.append(m), done.set()), sleep)
        r.handle(said("Nhắc sếp: bí mật", datetime.now(timezone.utc)), False)
        self.assertTrue(done.wait(5))
        self.assertNotIn("bí mật", " ".join(log))
        return shown

    def test_it_waits_for_the_full_screen_app(self):
        full = [True, True, False]
        self.assertEqual([t for _, t in self.run_one(lambda: full.pop(0))], ["bí mật"])
        self.assertEqual(full, [])

    def test_it_gives_up_when_that_app_stays(self):
        old, remind.WAIT_S = remind.WAIT_S, 0
        self.addCleanup(setattr, remind, "WAIT_S", old)
        self.assertEqual(self.run_one(lambda: True, lambda s: time.sleep(0.01)), [])

    def test_one_that_fails_does_not_end_the_next(self):
        shown, first, done = [], [True], threading.Event()

        def show(_title, text):
            if first.pop() if first else False:
                raise OSError("x")
            shown.append(text)
            done.set()

        r = remind.Reminders(show, lambda: False, lambda m: None, lambda s: None)
        for t in ("một", "hai"):
            r.handle(said(f"Nhắc sếp: {t}", datetime.now(timezone.utc)), False)
        self.assertTrue(done.wait(5))
        self.assertEqual(shown, ["hai"])

    def test_the_bus_passes_it_on_and_a_pc_without_a_tray_ignores_it(self):
        bus, got = main.Bus.__new__(main.Bus), []
        msg = SimpleNamespace(topic=remind.TOPIC, payload=b"{}", retain=False)
        bus.remind = None
        self.assertIsNone(bus.on_message(None, None, msg))
        bus.remind = lambda *a: got.append(a)
        bus.on_message(None, None, msg)
        self.assertEqual(got, [(b"{}", False)])


class NoticeTest(unittest.TestCase):
    def test_silent_and_a_click_opens_the_app(self):
        sent, clicks, others = [], [], []
        icon = SimpleNamespace(_message_handlers={0x40B: lambda w, l: others.append(l)}, _message=lambda *a, **k: sent.append((a, k)))
        desktop.notice(icon, lambda: clicks.append(1))("Nhắc sếp · 07:00", "gọi mẹ")
        self.assertEqual(sent, [((1, 0x10), {"szInfo": "gọi mẹ", "szInfoTitle": "Nhắc sếp · 07:00", "dwInfoFlags": 0x14})])
        icon._message_handlers[0x40B](0, 0x405)
        icon._message_handlers[0x40B](0, 0x202)  # a click on the icon itself still does what it did
        self.assertEqual((clicks, others), ([1], [0x202]))

    @unittest.skipUnless(sys.platform == "win32", "Windows only")
    def test_pystray_still_has_the_parts_it_uses(self):
        import pystray
        from pystray._util import win32

        icon = pystray.Icon("test")
        self.assertIn(0x40B, icon._message_handlers)
        self.assertEqual((win32.WM_NOTIFY, win32.NIM_MODIFY, win32.NIF_INFO), (0x40B, 1, 0x10))
        self.assertTrue(callable(icon._message))
        self.assertTrue({"szInfo", "szInfoTitle", "dwInfoFlags"} <= {f[0] for f in win32.NOTIFYICONDATAW._fields_})


if __name__ == "__main__":
    unittest.main()
