import unittest

from desktop import dashboard_url, v_icon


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
    def test_a_square_v(self):
        img = v_icon()
        self.assertEqual(img.size, (64, 64))
        self.assertEqual(img.getpixel((32, 46))[:3], (0, 229, 255))  # the V's stroke


if __name__ == "__main__":
    unittest.main()
