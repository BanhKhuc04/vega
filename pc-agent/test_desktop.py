import unittest

from desktop import ACCENT, dashboard_url, orb, placement


class DashboardUrl(unittest.TestCase):
    def test_the_pages_beside_the_broker(self):
        self.assertEqual(dashboard_url("wss://vega.example.ts.net/mqtt", "index.html"), "https://vega.example.ts.net/index.html")
        self.assertEqual(dashboard_url("ws://192.168.1.5:8080/mqtt", "admin.html"), "http://192.168.1.5:8080/admin.html")

    def test_never_the_mqtt_password(self):
        self.assertEqual(dashboard_url("wss://agent:secret@vega.example.ts.net/mqtt", "admin.html"), "https://vega.example.ts.net/admin.html")

    def test_no_page_without_a_web_broker(self):
        for url in ("mqtt://127.0.0.1:1883", "mqtts://vega:8883", "", "wss:///mqtt"):
            self.assertIsNone(dashboard_url(url, "index.html"), url)


class Orb(unittest.TestCase):
    def test_round_with_a_bright_core_and_an_accent_ring_at_every_size(self):
        for size in (16, 24, 32, 64):
            img = orb(size)
            self.assertEqual(img.size, (size, size))
            self.assertEqual(img.getpixel((0, 0))[3], 0, size)  # round: the corners stay clear
            core = img.getpixel((size // 2, size // 2))
            self.assertGreater(min(core[:3]), 150, size)  # the glowing core
            # the accent ring shows on the left side (no gap there): a strong blue well above red
            ring = [img.getpixel((x, size // 2)) for x in range(size // 4)]
            self.assertTrue(any(p[2] > ACCENT[2] * 0.8 and p[2] - p[0] > 100 for p in ring), (size, ring))


class Placement(unittest.TestCase):
    def test_above_the_tray_inside_the_work_area(self):
        # 2560x1440 at 150 %, taskbar 72 px at the bottom
        x, y, w, h = placement((0, 0, 2560, 1368), 1.5)
        self.assertEqual((w, h), (1228, 820))  # 72 % of 1706 logical px wide
        self.assertEqual((x + w + 12, y + h + 12), (1706, 912))  # bottom right, 12 px in

    def test_small_screen(self):
        x, y, w, h = placement((0, 0, 1366, 728), 1.0)
        self.assertEqual((w, h), (983, 655))
        self.assertGreaterEqual(min(x, y), 0)


if __name__ == "__main__":
    unittest.main()
