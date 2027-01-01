"""vega-mini without a Pi: python3 -m unittest discover infra/pi/mini-screen (the drawing tests need Pillow)."""

import json
import os
import time
import unittest

import mini_model as m

try:
    import vega_mini as v
except ImportError:  # no Pillow: the pure part is still tested
    v = None


def msg(**d) -> bytes:
    return json.dumps({"v": 1, **d}).encode()


def run(keys, s=None):
    s, sent = s or m.Nav(), []
    for k in keys:
        s, cmd = m.step(s, k)
        if cmd:
            sent.append(cmd)
    return s, sent


CONFIRM = m.scene_of({"scene": "alert", "data": {"title": "Tắt PC?", "confirm": True}})


class Nav(unittest.TestCase):
    def test_turning_cycles_pages_and_long_press_goes_home(self):
        self.assertEqual(run(["down"])[0].page, 1)
        self.assertEqual(run(["up"])[0].page, len(m.PAGES) - 1)
        self.assertEqual(run(["down", "down", "back"])[0].page, 0)

    def test_quick_command_picked_and_sent(self):
        s, sent = run(["up", "enter", "down", "enter"])
        self.assertEqual(sent, [m.ACTIONS[1][1]])
        self.assertFalse(s.in_list)
        self.assertEqual(run(["up", "enter", "up", "back"])[1], [])
        self.assertEqual(run(["enter"]), (m.Nav(), []))

    def test_confirmation_defaults_to_cancel(self):
        q = m.prompt_of(CONFIRM)
        self.assertEqual([c for _, c in q[1]], ["no", "yes"])
        start = m.Nav(prompt=q)
        self.assertEqual(run(["enter"], start)[1], ["no"])
        self.assertEqual(run(["down", "enter"], start)[1], ["yes"])
        s, sent = run(["back"], start)
        self.assertEqual((s.prompt, sent), (None, []))

    def test_tap(self):
        actions = m.Nav(page=m.PAGES.index("actions"))
        self.assertEqual(m.tap(actions, index=2)[1], m.ACTIONS[2][1])
        self.assertEqual(m.tap(m.Nav(), side=1)[0].page, 1)
        self.assertEqual(m.tap(m.Nav(), side=-1)[0].page, len(m.PAGES) - 1)
        self.assertEqual(m.tap(m.Nav(), index=0), (m.Nav(), None))
        asked = m.Nav(prompt=m.prompt_of(CONFIRM))
        self.assertEqual(m.tap(asked, index=1), (m.Nav(), "yes"))
        self.assertEqual(m.tap(asked, side=1), (asked, None))  # a stray tap never answers

    def test_pc_buttons_by_knob_and_tap(self):
        pc = m.Nav(page=m.PAGES.index("pc"))
        self.assertEqual(run(["enter", "down", "enter"], pc)[1], ["tắt tiếng máy tính"])
        self.assertEqual(run(["enter", "up", "enter"], pc)[1], ["bật tiếng máy tính"])
        self.assertEqual(m.tap(pc, index=0)[1], "khoá máy tính")
        self.assertEqual(m.tap(m.Nav(page=m.PAGES.index("system")), index=0)[1], None)  # readings are not buttons

    def test_prompts_and_scene_text(self):
        snooze = m.scene_of({"scene": "alert", "data": {"title": "Uống nước", "snooze": True}})
        self.assertEqual(m.prompt_of(snooze)[1][1][1], "snooze")
        # the brain's Confirm card: a label for title, the question in error
        card = m.scene_of({"scene": "alert", "data": {"title": "confirm action", "error": "Lock the PC?", "confirm": True}})
        self.assertEqual(m.prompt_of(card)[0], "Lock the PC?")
        self.assertIsNone(m.prompt_of(m.scene_of({"scene": "alert", "data": {"title": "CI failed"}})))
        self.assertEqual(m.scene_text(m.scene_of({"scene": "listen", "data": {"transcript": "bật đèn"}})), ("Đang nghe", "bật đèn"))
        self.assertEqual(m.scene_text(m.scene_of({"scene": "think"}))[1], "")


class Messages(unittest.TestCase):
    def test_room_readings_merge_and_go_stale(self):
        s = m.State(room="bedroom")
        m.apply(s, "vega/bedroom/env/meta", msg(kind="env", room_name="Phòng ngủ"), 0)
        m.apply(s, "vega/bedroom/env/state", msg(temp_c=26.44, co2_ppm=1200.5), 100)
        m.apply(s, "vega/bedroom/hum/state", msg(humidity=58), 100)
        m.apply(s, "vega/kitchen/env/state", msg(temp_c=40), 100)  # another room
        v_ = m.page_view("home", s, 100)
        self.assertEqual((v_.title, v_.big, v_.warn), ("Phòng ngủ", "26,4°C", True))
        self.assertEqual(v_.rows[:2], [("Độ ẩm", "58%"), ("CO₂", "1201 ppm")])
        old = m.page_view("home", s, 100 + 16 * 60)
        self.assertEqual((old.big, old.warn, old.rows[1]), ("—", False, ("CO₂", "—")))

    def test_outside_the_contract_is_dropped(self):
        s = m.State()
        for topic, raw in (("vega/system/pi", b"{not json"), ("vega/system/pi", json.dumps({"v": 2, "cpu_pct": 5}).encode()),
                           ("vega/system/pi", msg(cpu_pct="high")), ("vega/ui/scene", msg(scene="dance")), ("vega/ui/scene", b""),
                           ("vega/system/events", msg(type="ci", repo="x", failed="1")), ("vega/Bad/x/state", msg(temp_c=1))):
            self.assertIsNone(m.apply(s, topic, raw, 0))
        self.assertEqual(s.pi, {"cpu": None, "temp": None, "mem": None, "uptime": None})
        self.assertIsNone(s.ci)

    def test_events(self):
        s = m.State()
        self.assertEqual(m.apply(s, "vega/system/events/command_result", msg(type="command_result", id="MINI-1", result="Đã bật"), 0), ("result", "MINI-1", "Đã bật", "Đã bật"))
        self.assertEqual(m.apply(s, "vega/system/events", msg(type="announce", text="Uống nước"), 0), ("announce", "Uống nước"))
        m.apply(s, "vega/system/events/ci", msg(type="ci", repo="vega", failed=2), 0)
        m.apply(s, "vega/system/events/llm_usage", msg(type="llm_usage", spent_usd=0.5, budget_usd=2), 0)
        m.apply(s, "vega/system/events/next_event", msg(type="next_event", title="Họp", at="1970-01-01T02:05:00Z"), 0)
        rows = dict(m.page_view("system", s, 0).rows)
        self.assertEqual((rows["CI lỗi"], rows["AI hôm nay"]), ("2 · vega", "$0,50/2"))
        self.assertEqual([m.uptime_vi(x) for x in (3000, 3600 * 31, 3600 * 24 * 5 + 99)], ["50 phút", "31 giờ", "5 ngày"])
        self.assertEqual(m.page_view("next", s, 0).big, "2 giờ 05 phút nữa")
        label, title = m.page_view("next", s, 0).rows[0]
        self.assertEqual(title, "Họp")  # the bold line
        self.assertRegex(label, r"^lúc \d\d:05$")  # local time, no detail
        self.assertEqual(m.page_view("next", m.State(), 0).big, "Chưa có việc nào")
        self.assertEqual([m.page_view("home", m.State(conn=c), 0).rows[3][1] for c in ("offline", "live")], ["Chưa nối", "Sẵn sàng"])

    def test_without_sensors_the_first_page_and_the_clock_show_what_comes_next(self):
        now = time.mktime((2026, 12, 30, 11, 0, 0, 0, 0, -1))  # a Wednesday
        s = m.State(conn="live", pc={"online": False}, pi={"temp": 51.5}, net=18)
        bare = m.page_view("home", s, now)
        self.assertEqual((bare.title, bare.big, bare.what), ("Thứ Tư", "30", "tháng 12"))
        self.assertEqual([x for _, x in bare.rows], ["Đã tắt", "51,5°C", "18 ms", "Sẵn sàng"])
        self.assertEqual(m.next_line(s, now), "")
        s.next = {"title": "Giải tích", "detail": "D9-102", "at": now + 7200}
        v_ = m.page_view("home", s, now)
        self.assertEqual((v_.title, v_.big, v_.what), ("Tiếp theo", "13:00", "Giải tích, D9-102"))
        self.assertEqual(m.next_line(s, now), "13:00 · Giải tích · D9-102")
        self.assertEqual(m.next_line(s, now - 86_400), "Thứ Tư 13:00 · Giải tích · D9-102")
        self.assertEqual((m.next_line(s, now + 7200), m.page_view("home", s, now + 7200).big), ("", "30"))  # it has begun
        s.presence = True  # a sensor board: the room's readings, as before
        self.assertEqual(m.page_view("home", s, now).rows[2], ("Có người", "Có"))

    def test_health_chip_stays_until_the_brain_clears_it(self):
        s = m.State()
        self.assertIsNone(m.health_chip(s))
        m.apply(s, "vega/system/events/health", msg(type="health", problems=[{"key": "watch", "title": "Pi 3 watchdog silent"}], ts="2026-12-24T09:00:00Z"), 0)
        self.assertEqual(m.health_chip(s), "Pi 3 im lặng")
        m.apply(s, "vega/system/events/health", msg(type="health", problems=[{"key": "watch", "title": "x"}, {"key": "disk", "title": "y"}, {"key": "Bad Key", "title": "z"}]), 0)
        self.assertEqual(m.health_chip(s), "Pi 3 im lặng +1")  # a key outside the contract is dropped
        m.apply(s, "vega/system/events/health", msg(type="health", problems=[{"key": "disk", "title": "disk almost full"}]), 0)
        self.assertEqual(m.health_chip(s), "1 lỗi hệ thống")
        m.apply(s, "vega/system/events/health", msg(type="health", problems="nope"), 0)
        self.assertEqual(m.health_chip(s), "1 lỗi hệ thống")  # a bad message leaves what was shown
        m.apply(s, "vega/system/events/health", msg(type="health", problems=[]), 0)
        self.assertIsNone(m.health_chip(s))

    def test_pc_summary(self):
        s, pc = m.State(), "vega/system/pc_summary"
        self.assertEqual(m.page_view("pc", s, 0).big, "—")  # no topic yet
        m.apply(s, pc, msg(ts="2026-12-23T08:00:00Z", online=True, host="  DESKTOP-1  ", disk={"drive": "C:", "freeGb": 120.4, "usedPct": 40}, focus=False), 0)
        v_ = m.page_view("pc", s, 0)
        self.assertEqual((v_.title, v_.big, v_.warn, v_.rows), ("DESKTOP-1", "Đang bật", False, [("Ổ C: trống", "120 GB"), ("Tập trung", "Không")]))
        for bad in (b"{", json.dumps({"v": 2, "online": False}).encode(), msg(online="no"), msg(host="x"), b""):
            m.apply(s, pc, bad, 0)
        self.assertTrue(m.pc_on(s))  # every bad one left the PC as it was
        m.apply(s, pc, msg(online=False, host="<b>" * 30, disk={"drive": "C", "freeGb": 1, "usedPct": 99}, focus="yes"), 0)
        v_ = m.page_view("pc", s, 0)
        self.assertEqual((v_.big, v_.warn, v_.title, v_.rows), ("Đã tắt", False, ("<b>" * 30)[:40], [("Ổ đĩa trống", "—"), ("Tập trung", "Không")]))
        self.assertFalse(m.pc_on(s))
        m.apply(s, pc, msg(online=True, disk={"drive": "D:", "freeGb": 4.25, "usedPct": 90.5}, focus=True), 0)
        v_ = m.page_view("pc", s, 0)
        self.assertEqual((v_.warn, v_.title, v_.rows), (True, "Máy tính", [("Ổ D: trống", "4,2 GB"), ("Tập trung", "Đang bật")]))

    def test_scene_ttl(self):
        sc = m.scene_of({"scene": "listen", "ttl": 10, "ts": "1970-01-01T00:01:40Z"})
        self.assertEqual(m.scene_expires(sc, 0), 110)
        self.assertIsNone(m.scene_expires(m.scene_of({"scene": "listen"}), 0))


@unittest.skipIf(v is None, "needs Pillow")
class Screen(unittest.TestCase):
    def test_rgb565_little_endian(self):
        from PIL import Image
        img = Image.new("RGB", (2, 1))
        img.putpixel((0, 0), (255, 0, 0))
        img.putpixel((1, 0), (0, 255, 255))
        self.assertEqual(v.rgb565(img), (0xF800).to_bytes(2, "little") + (0x07FF).to_bytes(2, "little"))
        # a shade between two 5-bit steps comes out as a mix of both, not one flat band
        grey = v.rgb565(Image.new("RGB", (4, 4), (4, 4, 4)))
        self.assertEqual(len(set(grey[i:i + 2] for i in range(0, len(grey), 2))), 2)

    def test_every_icon_named_is_drawn(self):
        used = {*v.ROW_ICON.values(), *v.ACTION_ICON.values(), *v.SCENE_ICON.values(), "db", "ring", "bell"}
        self.assertEqual(used - set(v.ICONS), set())
        self.assertEqual(v.PC_COMMANDS - set(v.ACTION_ICON), set())

    def test_calibration_round_trip(self):
        def raw_of(x, y):  # a panel with swapped and mirrored axes
            return 3900 - y * 14, 200 + x * 11
        pts = ((32, 32), (288, 32), (32, 208))
        a, b, c, d, e, f = v.calibration(pts, [raw_of(*p) for p in pts])
        rx, ry = raw_of(160, 120)
        self.assertAlmostEqual(a * rx + b * ry + c, 160)
        self.assertAlmostEqual(d * rx + e * ry + f, 120)

    def test_calibration_fits_a_bent_panel(self):
        # five real taps on the box's panel (19/12/2026): three crosses alone left the far corner 33 px off
        pts = ((32, 32), (288, 32), (288, 208), (32, 208), (160, 120))
        raws = ((624, 536), (753, 3295), (3098, 3611), (3344, 627), (1869, 2084))
        a, b, c, d, e, f = v.calibration(pts, raws)
        for (x, y), (rx, ry) in zip(pts, raws):
            self.assertLess(abs(a * rx + b * ry + c - x), 11)
            self.assertLess(abs(d * rx + e * ry + f - y), 11)

    def test_every_screen_draws_and_quick_commands_are_targets(self):
        st, now = v.sample()
        for page in range(len(m.PAGES)):
            img, hits = v.render(st, m.Nav(page=page), None, "", now)
            self.assertEqual(img.size, (v.W, v.H))
        self.assertEqual([i for _, i in hits], list(range(len(m.ACTIONS))))
        _, hits = v.render(st, m.Nav(prompt=m.prompt_of(CONFIRM)), CONFIRM, "Đã gửi: yes", now)
        self.assertEqual([i for _, i in hits], [0, 1])
        st.health = ["watch", "disk"]
        img, _ = v.render(st, m.Nav(), None, "", now)
        self.assertEqual(img.getpixel((246, 15)), v.P["alarm"][0])  # the red chip in the header, left of VEGAS

    def test_pc_page_locks_only_after_the_brains_confirm(self):
        sent = []
        app = v.App("bedroom", lambda text: sent.append(text) or f"MINI-{len(sent)}")
        app.nav = m.Nav(page=m.PAGES.index("pc"))
        _, hits = v.render(app.st, app.nav, None, "", 0)
        self.assertEqual([i for _, i in hits], [0, 1, 2])
        touch = type("T", (), {"to_screen": staticmethod(lambda x, y: (x, y))})()

        def tap(b):
            c = ((b[0] + b[2]) / 2, (b[1] + b[3]) / 2)
            app.gesture(touch, (c, c, c, 0.1), 1)

        app.frame(0)
        tap(app.hits[0][0])  # PC unknown: nothing sent, the page does not turn
        self.assertEqual((sent, app.toast, app.nav.page), ([], "Chưa biết máy tính có bật không", m.PAGES.index("pc")))
        app.message("vega/system/pc_summary", msg(online=False), 1)
        tap(app.hits[1][0])
        self.assertEqual((sent, app.toast), ([], "Máy tính đang tắt"))
        app.message("vega/system/pc_summary", msg(online=True, host="DESKTOP-1"), 1)
        tap(app.hits[0][0])
        self.assertEqual(sent, ["khoá máy tính"])  # the brain holds it and asks
        app.message("vega/ui/scene", msg(scene="alert", ttl=30, data={"title": "confirm action", "error": "Lock the PC?", "confirm": True}), 1)
        app.frame(1)
        self.assertEqual((app.nav.prompt[0], [i for _, i in app.hits]), ("Lock the PC?", [0, 1]))
        tap(app.hits[1][0])  # the second tap: Đồng ý
        self.assertEqual(sent, ["khoá máy tính", "yes"])

    def test_what_was_asked_aloud_is_answered_on_the_screen(self):
        app = v.App("bedroom", lambda text: "MINI-1")
        say = lambda topic, now, **d: app.message(topic, msg(**d), now)
        app.frame(0)
        say("vega/system/command", 1, id="UI-1", text="mật khẩu wifi")  # typed: not for this screen
        say("vega/system/events/command_result", 2, type="command_result", id="UI-1", result="abc")
        self.assertIsNone(app.answer)
        say("vega/system/command", 3, id="VOICE-1", text="mai học gì", via="voice")
        say("vega/system/events/command_result", 4, type="command_result", id="VOICE-1", result="Mai có [1].", speak="Mai sếp có 2 lớp.")
        self.assertEqual(app.answer, ("mai học gì", "Mai sếp có 2 lớp."))
        app.frame(4)
        self.assertEqual(app.next_wake(4), 4.08)  # its orb moves
        app.frame(12.1)
        self.assertIsNone(app.answer)
        say("vega/system/command", 20, id="VOICE-2", text="mấy giờ", via="voice")
        say("vega/system/events/command_result", 21, type="command_result", id="VOICE-2", result="Chín giờ.")
        page = app.nav.page
        app.key("down", 22)  # a press only puts it away
        self.assertEqual((app.answer, app.nav.page), (None, page))
        app.send("bản tin sáng", 30)
        self.assertEqual(app.toast, "Đã gửi: Bản tin sáng")
        say("vega/system/events/command_result", 31, type="command_result", id="MINI-1", result="Dài. " * 40)
        self.assertEqual((app.answer[0], app.toast), ("Bản tin sáng", ""))
        say("vega/ui/scene", 32, scene="listen", data={})
        self.assertIsNone(app.answer)  # the owner speaks again
        self.assertEqual((m.answer_s("Dạ."), m.answer_s("a" * 2000)), (8, 25))

    def test_app_answers_the_brain_and_shows_its_reply(self):
        sent = []
        app = v.App("bedroom", lambda text: sent.append(text) or f"MINI-{len(sent)}")
        app.message("vega/ui/scene", json.dumps({"v": 1, "scene": "alert", "data": {"title": "Tắt PC?", "confirm": True}}).encode(), 0)
        app.frame(0)
        x0, y0, x1, y1 = app.hits[1][0]
        touch = type("T", (), {"to_screen": staticmethod(lambda x, y: (x, y))})()
        app.gesture(touch, ((x0 + 5, y0 + 5), (x0 + 6, y0 + 5), ((x0 + x1) / 2, (y0 + y1) / 2), 0.1), 1)
        self.assertEqual((sent, app.nav.prompt, app.scene), (["yes"], None, None))
        app.message("vega/system/events", json.dumps({"v": 1, "type": "command_result", "id": "MINI-1", "result": "Đang tắt PC"}).encode(), 2)
        self.assertEqual(app.toast, "Đang tắt PC")
        app.press(touch, (200, 100), 3)  # the finger shows as soon as it is down
        self.assertEqual(app.frame(3).getpixel((200, 100)), v.render(app.st, app.nav, None, app.toast, 3, (200, 100))[0].getpixel((200, 100)))
        app.gesture(touch, ((200, 100), (100, 104), (150, 102), 0.2), 3)  # swipe left = next page
        self.assertEqual((app.nav.page, app.finger), (1, None))
        self.assertEqual(app.next_wake(3), 10)  # the reply's toast runs out before the clock's minute
        app.frame(3)
        self.assertEqual(app.motion, 1)  # the next page slides in from the right
        app.key("up", 3)
        app.frame(3)
        self.assertEqual(app.motion, -1)  # back a page: from the left
        app.message("vega/ui/scene", json.dumps({"v": 1, "scene": "listen", "data": {"transcript": "bật đèn"}}).encode(), 3)
        app.frame(3)
        self.assertEqual((app.motion, app.next_wake(3)), (0, 3.08))  # fades in, then its waves flow
        # a minute untouched: the intro, then the ambient clock; the knob or a touch only wakes it
        app.key("down", 4)
        app.frame(4)
        app.frame(64)
        self.assertEqual((app.motion, app.nav.page, app.next_wake(64)), (0, 0, 64.04))
        app.frame(70)
        self.assertAlmostEqual(app.next_wake(70), 70.2)
        app.key("down", 71)
        app.frame(71)
        self.assertEqual((app.nav.page, app.motion, app.ambient_from), (0, 0, None))
        app.frame(131)
        app.press(touch, (300, 120), 132)
        app.gesture(touch, ((300, 120), (300, 120), (300, 120), 0.1), 132)  # a tap on the right half would turn
        self.assertEqual((app.nav.page, app.finger, app.last_input), (0, None, 132))
        self.assertEqual(v.draw_intro(1.5).size, v.draw_ambient(0).size)
        # what it turns through meanwhile: the clock, the weather outside, the room, what comes next
        st, now = v.sample()
        st.next = {"title": "Giải tích", "detail": "D9-102", "at": now + 8100}
        faces = m.idle_faces(st, now)
        self.assertEqual([f.key for f in faces], ["clock", "weather", "room", "next"])
        self.assertEqual((faces[1].big, faces[1].under, faces[3].big), ("21°", "Có mây · mưa 30 %", "2 giờ 15"))
        st.weather["ts"] = now - 4 * 3600  # the Pi was offline: an old temperature is no news
        st.env = st.next = None
        self.assertEqual([f.key for f in m.idle_faces(st, now)], ["clock"])
        m.apply(st, "vega/system/events/weather", msg(type="weather", sky="green", temp_c=1, min_c=1, max_c=1, rain_pct=1), now)
        self.assertEqual(st.weather["temp"], 21.3)  # outside the contract: dropped
        self.assertEqual([m.idle_turn(3, t)[:2] for t in (0, 13.9, 14, 21, 28)], [(0, 0), (0, 0), (1, 0), (2, 1), (0, 2)])
        self.assertEqual((m.idle_turn(1, 500), m.idle_turn(3, 20)[2]), ((0, 0, 1.0), 1.0))
        shots = [v.draw_ambient(now, 1, faces, t).tobytes() for t in (5, 14.4, 20)]
        self.assertEqual(len(set(shots)), 3)
        listen = m.scene_of({"scene": "listen", "data": {"transcript": "bật đèn"}})
        self.assertNotEqual(*(v.render(app.st, app.nav, listen, "", t)[0].tobytes() for t in (3, 3.08)))  # the waves move
        with open(os.path.join(v.HERE, "../../../packages/brand/tokens.json"), encoding="utf-8") as f:  # one orb, one set of colours
            self.assertEqual({k: list(c) for k, c in v.WAVES.items()}, json.load(f)["waves"]["dark"])
        from PIL import Image
        black, white = Image.new("RGB", (v.W, v.H)), Image.new("RGB", (v.W, v.H), (255, 255, 255))
        start, half = v.tween(black, white, 1, 0), v.tween(black, white, 1, 0.5)
        self.assertEqual((start.getpixel((5, 100)), start.getpixel((5, 5))), ((0, 0, 0), (255, 255, 255)))  # header not slid
        self.assertEqual((half.getpixel((150, 100)), half.getpixel((170, 100))), ((0, 0, 0), (255, 255, 255)))


if __name__ == "__main__":
    unittest.main()
