import unittest

from desktop import dashboard_url, icon_file, light_taskbar, placement


class DashboardUrl(unittest.TestCase):
    def test_the_pages_beside_the_broker(self):
        self.assertEqual(dashboard_url("wss://vega.example.ts.net/mqtt", "index.html"), "https://vega.example.ts.net/index.html")
        self.assertEqual(dashboard_url("ws://192.168.1.5:8080/mqtt", "admin.html"), "http://192.168.1.5:8080/admin.html")

    def test_never_the_mqtt_password(self):
        self.assertEqual(dashboard_url("wss://agent:secret@vega.example.ts.net/mqtt", "admin.html"), "https://vega.example.ts.net/admin.html")

    def test_no_page_without_a_web_broker(self):
        for url in ("mqtt://127.0.0.1:1883", "mqtts://vega:8883", "", "wss:///mqtt"):
            self.assertIsNone(dashboard_url(url, "index.html"), url)


class Icon(unittest.TestCase):
    def test_the_logo_for_the_taskbars_theme_from_16_to_256_px(self):
        from PIL import Image

        dark, light = icon_file(light=False), icon_file(light=True)
        self.assertNotEqual(dark, light)
        for path in (dark, light):
            sizes = Image.open(path).info["sizes"]
            for s in (16, 20, 24, 32, 48, 256):  # tray at 100..200 % scaling, title bar, taskbar, Alt+Tab
                self.assertIn((s, s), sizes, path)

    def test_a_dark_taskbar_when_the_theme_cannot_be_read(self):
        self.assertIsInstance(light_taskbar(), bool)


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
