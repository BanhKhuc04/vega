import base64
import io
import sys
import unittest
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest import mock

from PIL import Image

import music


def png(size=(400, 200)):
    out = io.BytesIO()
    Image.new("RGBA", size, (200, 40, 40, 128)).save(out, "PNG")
    return out.getvalue()


def song(title="Lạc trôi", playing=True, pos=10.0, app="Spotify"):
    return {"title": title, "artist": "A", "app": app, "playing": playing, "pos_s": pos, "dur_s": 200.0, "ref": "ref"}


class Card(unittest.TestCase):
    def setUp(self):
        self.shown, self.on, self.may, self.logs = [], False, True, []
        self.m = music.Music(lambda c, why: self.shown.append((c, why)) or True, lambda: self.on, lambda: self.may, self.logs.append, art=lambda ref: png())

    def look(self, *songs):
        for s in songs:
            self.m.read = lambda s=s: s
            self.m.look()
        out, self.shown = [(c["title"], why) for c, why in self.shown], []
        return out

    def test_only_the_next_song_that_stays(self):
        a, b, c = song("a"), song("b"), song("c")
        self.assertEqual(self.look(a, a, a), [])  # it played before VEGAS started
        self.assertEqual(self.look(b, c, c, c), [("c", "next")])  # b was skipped over
        self.assertEqual(self.look(song("c", False), c, c), [])  # stopped and on again
        self.assertEqual(self.look(None, song("d", False), song("d", False)), [])
        self.assertEqual(self.look(song("d")), [("d", "next")])

    def test_not_in_a_game_and_not_later_either(self):
        self.look(None)
        self.may = False
        self.assertEqual(self.look(song(), song()), [])
        self.may = True
        self.assertEqual(self.look(song(), song()), [])

    def test_the_card_on_the_screen_follows_the_player(self):
        self.look(None, song(), song())
        self.on = True
        self.assertEqual(self.look(song(pos=10.5)), [])
        self.assertEqual(self.look(song(playing=False)), [("Lạc trôi", "changed")])
        self.assertEqual(self.look(song(playing=False)), [])
        self.assertEqual(self.look(song(playing=False, pos=90)), [("Lạc trôi", "changed")])

    def test_when_the_owner_asks(self):
        self.look(None)
        self.assertFalse(self.m.asked())
        self.look(song(playing=False))
        self.assertTrue(self.m.asked())
        self.assertEqual(self.shown[-1][1], "asked")
        self.assertTrue(self.shown[-1][0]["art"].startswith("data:image/jpeg;base64,"))
        self.assertNotIn("ref", self.shown[-1][0])

    def test_without_the_package_or_with_a_player_that_fails_nothing_breaks(self):
        with mock.patch.object(music, "reader", side_effect=ImportError("no")):
            self.m.run()
        self.assertEqual(self.logs, ["[music] no card: ImportError"])

        class Enough(BaseException):
            pass

        self.logs.clear()
        broken, works = mock.Mock(side_effect=OSError("Lạc trôi")), mock.Mock(return_value=song())
        with mock.patch.object(music, "reader", side_effect=[broken, broken, OSError("Lạc trôi"), works]) as made, \
                mock.patch.object(music.time, "sleep", side_effect=[None] * 5 + [Enough]), self.assertRaises(Enough):
            self.m.run()
        self.assertEqual(self.logs, ["[music] not read: OSError", "[music] read again"])  # once, and not the title
        self.assertEqual((made.call_count, works.call_count), (4, 3))  # a new reader after each failure, and only then
        self.assertTrue(self.m.asked())


class Read(unittest.TestCase):
    def session(self, **line):
        zero = timedelta(0)
        line = {"start_time": zero, "end_time": timedelta(seconds=200), "position": timedelta(seconds=10), "last_updated_time": datetime.now(timezone.utc) - timedelta(seconds=5), **line}
        what = SimpleNamespace(title="Lạc\u202e trôi", artist="A", thumbnail=None)
        return SimpleNamespace(try_get_media_properties_async=lambda: SimpleNamespace(get=lambda: what), get_timeline_properties=lambda: SimpleNamespace(**line),
                               get_playback_info=lambda: SimpleNamespace(playback_status=4), source_app_user_model_id="SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify")

    def test_what_windows_says(self):
        got = music.song(self.session())
        self.assertAlmostEqual(got.pop("pos_s"), 15, delta=0.5)
        self.assertEqual(got, {"title": "Lạc trôi", "artist": "A", "app": "Spotify", "playing": True, "dur_s": 200.0, "ref": None})
        old = datetime(1601, 1, 1, tzinfo=timezone.utc)  # a player that never says: never past the end
        self.assertEqual(music.song(self.session(last_updated_time=old))["pos_s"], 200)
        self.assertEqual(music.song(self.session(last_updated_time=old, end_time=timedelta(0)))["dur_s"], 0)  # a live stream

    def test_the_cover_is_made_again_small(self):
        uri = music.cover(png((1280, 640)))
        img = Image.open(io.BytesIO(base64.b64decode(uri.partition(",")[2])))
        self.assertEqual((img.format, img.size), ("JPEG", (512, 256)))
        for bad in (b"", b"<svg onload=x>", png()[:60], b"GIF89a"):
            self.assertIsNone(music.cover(bad))
        with mock.patch.object(music, "PIXELS_MAX", 1000):
            self.assertIsNone(music.cover(png()))

    @unittest.skipUnless(sys.platform == "win32", "Windows only")
    def test_a_real_windows_stream_is_read(self):
        from winrt.windows.storage.streams import Buffer, InMemoryRandomAccessStream, RandomAccessStreamReference

        data = png()
        buf = Buffer(len(data))
        buf.length = len(data)
        memoryview(buf)[:] = data
        stream = InMemoryRandomAccessStream()
        stream.write_async(buf).get()
        self.assertEqual(music.picture(RandomAccessStreamReference.create_from_stream(stream)), data)


if __name__ == "__main__":
    unittest.main()
