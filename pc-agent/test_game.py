"""python -m unittest discover pc-agent  — a game is noticed from outside, and the graphics card goes to it (game.py)."""

import json
import threading
import unittest
import urllib.error
from datetime import datetime, timezone
from types import SimpleNamespace
from unittest import mock

import ear
import game
import main
import orb
import overlay
import query


def quiet(_):
    pass


class SeeTest(unittest.TestCase):
    def see(self, procs, front=None, gpu=0, playing=None, env=None):
        return game.see(playing, env or {}, lambda: procs, lambda: front, lambda pid: gpu)

    def test_a_listed_game_counts_by_running_even_behind_another_window(self):
        self.assertEqual(self.see({7: "valorant-win64-shipping", 8: "chrome"}, front=8), "valorant-win64-shipping")
        self.assertIsNone(self.see({7: "riotclientservices", 9: "vgtray"}))  # its launcher and anti-cheat are not the game

    def test_an_unknown_one_needs_the_whole_screen_and_a_busy_card(self):
        self.assertEqual(self.see({7: "newgame"}, front=7, gpu=70), "newgame")
        self.assertIsNone(self.see({7: "newgame"}, front=7, gpu=3))
        self.assertIsNone(self.see({7: "newgame"}, gpu=70))  # in a window
        self.assertEqual(self.see({7: "newgame"}, front=7, gpu=0, playing="newgame"), "newgame")  # its menu

    def test_a_film_is_not_a_game(self):
        for name in ("chrome", "msedge", "vlc", "explorer"):
            self.assertIsNone(self.see({7: name}, front=7, gpu=90), name)

    def test_the_owner_changes_the_lists(self):
        env = {"PC_GAMES": "Factorio.exe, chess", "PC_NOT_GAMES": "newgame"}
        self.assertEqual(self.see({7: "factorio"}, env=env), "factorio")
        self.assertIsNone(self.see({7: "valorant-win64-shipping"}, env=env))
        self.assertIsNone(self.see({7: "newgame"}, front=7, gpu=90, env=env))

    @unittest.skipUnless(main.sys.platform == "win32", "Windows only")
    def test_windows_itself_answers(self):
        procs = game.running()
        self.assertIn(main.os.getpid(), procs)
        self.assertGreaterEqual(game.gpu_3d(main.os.getpid(), wait=0.05), 0)
        game.full_screen()  # whatever is in front, it must not raise


class WatchTest(unittest.TestCase):
    def setUp(self):
        self.addCleanup(game.ON.clear)

    def test_starts_when_seen_twice_and_ends_a_minute_after_the_last(self):
        now, seen, did = [0], [None], []
        w = game.Watch(did.append, quiet, lambda playing: seen[0], lambda: now[0])

        def step(name, t):
            seen[0], now[0] = name, t
            w.tick()
            return did[-1]

        self.assertEqual([step(None, 0), step("g", 5), step(None, 10), step("g", 15), step("g", 20)], [False, False, False, False, True])
        self.assertTrue(step(None, 25) and step(None, 79))  # alt-tab
        self.assertTrue(step("g", 80) and step(None, 139))
        self.assertFalse(step(None, 140))
        self.assertFalse(game.ON.is_set())


class CardTest(unittest.TestCase):
    def test_ollama_unloads_what_is_loaded_and_is_never_started(self):
        calls = []

        def call(path, body=None):
            calls.append((path, body))
            return {"models": [{"name": "qwen3.5:4b"}]}

        game.unload(quiet, call)
        self.assertEqual(calls, [("/api/ps", None), ("/api/generate", {"model": "qwen3.5:4b", "keep_alive": 0})])

        def off(path, body=None):
            raise urllib.error.URLError("refused")

        game.unload(self.fail, off)  # off: not a word
        self.assertTrue(game.OLLAMA.startswith("http://127.0.0.1:"))

    def test_whisper_leaves_the_card_and_comes_back_first_in_line(self):
        self.addCleanup(ear.RESTING.clear)
        room = [False, True]
        did = []

        def load():
            if not room.pop(0):
                raise RuntimeError("CUDA out of memory")
            did.append("load")

        whisper, zipformer = (lambda a: "w"), (lambda a: "z")
        whisper.gpu = SimpleNamespace(unload_model=lambda: did.append("unload"), load_model=load)
        engines = [("whisper", whisper), ("zipformer", zipformer)]
        ear.make_room(engines, quiet)
        ear.make_room(engines, quiet)  # every few seconds
        self.assertEqual(ear.transcribe(main.np.zeros(1600, main.np.int16), engines, quiet), "z")
        ear.come_back(engines, quiet)  # the game still holds the card
        self.assertEqual([n for n, _ in engines], ["zipformer"])
        ear.come_back(engines, quiet)
        self.assertEqual([n for n, _ in engines], ["whisper", "zipformer"])
        self.assertEqual(did, ["unload", "load"])
        alone = [("whisper", whisper)]
        ear.make_room(alone, quiet)
        self.assertEqual(len(alone), 1)  # nothing else could hear: it stays

    def test_the_brain_is_told_once_and_the_model_leaves_once_a_minute(self):
        bus = main.Bus.__new__(main.Bus)
        bus.connected, sent = threading.Event(), []
        bus.connected.set()
        bus.c = SimpleNamespace(publish=lambda topic, body, **k: sent.append((topic, json.loads(body), k)))
        do = main.make_room(bus, [])
        with mock.patch.object(game, "unload") as unload, mock.patch.object(game, "ollama_updating", lambda: False):
            for playing in (False, True, True, False):
                do(playing)
        self.assertEqual(unload.call_count, 1)
        self.assertEqual([(t, b.get("game"), k["retain"]) for t, b, k in sent], [(main.PC_STATE, True, True), (main.PC_STATE, None, True)])


    def test_the_brain_hears_of_an_ollama_update_and_when_it_is_over(self):
        for procs, on in (({1: "ollama app"}, False), ({1: "ollamasetup"}, True), ({1: "ollamasetup.tmp"}, True)):
            self.assertEqual(game.ollama_updating(lambda: procs), on)
        bus = main.Bus.__new__(main.Bus)
        bus.connected, sent = threading.Event(), []
        bus.connected.set()
        bus.c = SimpleNamespace(publish=lambda topic, body, **k: sent.append(json.loads(body).get("ollamaUpdating")))
        do = main.make_room(bus, [])
        for on in (False, True, True, False):
            with mock.patch.object(game, "ollama_updating", lambda: on):
                do(False)
        self.assertEqual(sent, [True, None])


class HandsOffTest(unittest.TestCase):
    def setUp(self):
        game.ON.set()
        self.addCleanup(game.ON.clear)

    def test_nothing_looks_into_the_game_nor_draws_over_it(self):
        ts = datetime.now(timezone.utc).isoformat()
        got = []
        for what in ("window", "screen", "look", "apps", "system"):
            order = json.dumps({"v": 1, "ts": ts, "id": "a", "what": what})
            probes = {what: lambda env: got.append(what) or {}}
            query.handle(order, False, quiet, lambda oid, error, data: got.append(error), platform="win32", probes=probes)
        self.assertEqual(got, ["denied"] * 4 + ["system", None])
        order = json.dumps({"v": 1, "ts": ts, "id": "a", "shapes": [{"kind": "box", "b": [0, 0, 10, 10]}]})
        self.assertIsNone(overlay.handle(order, False, quiet, platform="win32", show=lambda *a: self.fail("drawn")))

    def test_the_red_orb_waits_too(self):
        o = SimpleNamespace(locked=False, screen_on=True, full=True)
        self.assertTrue(orb.FloatingOrb.unseen(o, "urgent"))
        game.ON.clear()  # a film, or the game is over: it shows
        self.assertFalse(orb.FloatingOrb.unseen(o, "urgent"))
        self.assertTrue(orb.FloatingOrb.unseen(o, "idle"))


if __name__ == "__main__":
    unittest.main()
