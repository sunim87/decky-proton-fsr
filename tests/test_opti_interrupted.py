"""A power loss or Decky restart in the middle of an OptiScaler operation."""
import asyncio
import logging
import os
from pathlib import Path
import shutil
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1] / "opti"
sys.path.insert(0, str(ROOT / "py_modules"))
from optiscaler import installer, recovery, service, steam, sysinfo, wiki
sys.path.pop(0)

GAME = {"dxgi.dll": b"game's own dxgi", "OptiScaler.ini": b"[User]\nx=1\n", "Licenses/game.txt": b"game",
        "game.exe": b"MZ"}


def tree(folder):
    return {p.relative_to(folder).as_posix(): p.read_bytes() if p.is_file() else None
            for p in folder.rglob("*")}


@unittest.skipUnless(hasattr(os, "fork"), "ends a real process")
class InterruptedOperation(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)
        small = patch.object(installer, "MIN_OPTISCALER_SIZE", 4)
        small.start()
        self.addCleanup(small.stop)
        self.game = self.home / "game/bin"
        for name, data in GAME.items():
            (self.game / name).parent.mkdir(parents=True, exist_ok=True)
            (self.game / name).write_bytes(data)
        for version in (b"1", b"2"):
            payload = self.home / ("payload" + version.decode())
            payload.mkdir()
            (payload / "OptiScaler.dll").write_bytes(b"OptiScaler managed " + version)
            (payload / "OptiScaler.ini").write_bytes(b"[FSR]\nUpscalerIndex=0\n")
            (payload / "libxess.dll").write_bytes(b"xess " + version)
            (payload / "Licenses").mkdir()
            (payload / "Licenses/x.txt").write_bytes(version)

    def install(self, version="1", name="dxgi.dll"):
        return installer.install(self.game, self.home / ("payload" + version), name)

    def cut_off(self, operation, step):
        """Run it in a process that vanishes at the given file replacement or removal."""
        pid = os.fork()
        if not pid:
            left = step
            def dying(call):
                def run(*args, **kwargs):
                    nonlocal left
                    left -= 1
                    if not left:
                        os._exit(9)
                    return call(*args, **kwargs)
                return run
            os.replace = dying(os.replace)
            Path.unlink = dying(Path.unlink)
            shutil.move = dying(shutil.move)
            try:
                operation()
            finally:
                os._exit(0)
        return os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1]) == 9

    def each_step(self, operation, prepare=lambda: None):
        original = self.home / "original"
        prepare()
        shutil.copytree(self.game, original)
        before = tree(self.game)
        step, results = 1, []
        while self.cut_off(operation, step):
            recovery.recover(self.game)
            results.append(tree(self.game) == before)
            self.assertFalse(recovery.pending(self.game), step)
            shutil.rmtree(self.game)
            shutil.copytree(original, self.game)
            step += 1
        # Only after the journal is gone does the finished operation count.
        self.assertGreater(len(results), 8)
        self.assertEqual(results.count(False), results[::-1].index(True), results)

    def test_first_install_rolls_back_from_every_step(self):
        self.each_step(self.install)

    def test_reinstall_with_another_proxy_rolls_back_from_every_step(self):
        self.each_step(lambda: self.install("2", "winmm.dll"), self.install)

    def test_removal_rolls_back_from_every_step(self):
        self.each_step(lambda: installer.uninstall(self.game), self.install)

    def test_recovery_cut_short_can_be_repeated(self):
        before = tree(self.game)
        step = 1
        while True:
            self.assertTrue(self.cut_off(self.install, 12))
            self.assertNotEqual(tree(self.game), before)
            finished = not self.cut_off(lambda: recovery.recover(self.game), step)
            recovery.recover(self.game)
            self.assertEqual(tree(self.game), before, step)
            if finished:
                break
            step += 1
        self.assertGreater(step, 4)

    def test_rollback_cut_short_keeps_files_added_by_another_mod(self):
        self.install()
        original = self.home / "original"
        shutil.copytree(self.game, original)
        before = tree(self.game)

        def fail(stage):
            (self.game / "Licenses/other.txt").write_bytes(b"other mod")
            raise OSError(28, "disk full")

        def failing():
            with patch.object(recovery, "finished", fail):
                self.install("2")

        step = 1
        while self.cut_off(failing, step):
            recovery.recover(self.game)
            added = tree(self.game)
            other = added.pop("Licenses/other.txt", None)
            self.assertIn(other, (None, b"other mod"))
            seen = other is not None
            self.assertEqual(added, before, step)
            if step > 1:
                self.assertGreaterEqual(seen, last_seen, step)  # Once written, never lost.
            last_seen = seen
            shutil.rmtree(self.game)
            shutil.copytree(original, self.game)
            step += 1
        self.assertTrue(last_seen)

    def test_later_game_update_is_kept_and_the_older_original_stays_available(self):
        self.assertTrue(self.cut_off(self.install, 12))
        (self.game / "dxgi.dll").write_bytes(b"updated by the game")
        (self.game / "user.dll").write_bytes(b"added later")
        recovery.recover(self.game)
        self.assertEqual((self.game / "dxgi.dll").read_bytes(), b"updated by the game")
        self.assertEqual((self.game / "user.dll").read_bytes(), b"added later")
        self.assertEqual((self.game / recovery.KEPT / "dxgi.dll").read_bytes(), GAME["dxgi.dll"])
        self.install()
        installer.uninstall(self.game)
        self.assertEqual((self.game / "dxgi.dll").read_bytes(), b"updated by the game")

    def test_running_operation_and_damaged_journal_are_left_alone(self):
        with installer._recoverable_changes(self.game, {"dxgi.dll"}) as stage:
            (self.game / "dxgi.dll").unlink()
            self.assertFalse(recovery.recover(self.game))
            self.assertFalse((self.game / "dxgi.dll").exists())
            self.assertTrue(stage.is_dir())
        self.assertFalse(recovery.pending(self.game))

        self.assertTrue(self.cut_off(self.install, 12))
        stage, = recovery.pending(self.game)
        for damaged in ("{", "[]", '{"format": 2}',
                        '{"format": 1, "paths": ["../x"], "missing": [], "files": [], "parents": [], "known": []}'):
            (stage / recovery.JOURNAL).write_text(damaged)
            before = tree(self.game)
            with self.assertRaises(ValueError):
                recovery.recover(self.game)
            self.assertEqual(tree(self.game), before)

    def test_opening_the_game_finishes_the_rollback(self):
        api = service.OptiScalerService(ROOT, self.home / "settings/opti", self.home / "runtime",
                                        self.home, logging.getLogger("test.opti"))
        api.log = unittest.mock.Mock()
        before = tree(self.game)
        self.assertTrue(self.cut_off(self.install, 12))
        # Never while the game is running: its DLLs are mapped.
        with patch.object(installer, "require_game_stopped", side_effect=RuntimeError("running")):
            asyncio.run(api.get_game(str(self.game.parent)))
        self.assertNotEqual(tree(self.game), before)
        info = asyncio.run(api.get_game(str(self.game.parent)))
        self.assertFalse(info["install"]["installed"])
        self.assertEqual(tree(self.game), before)
        self.assertTrue(self.install()["files"])


class EnvironmentParsing(unittest.TestCase):
    def test_overlapping_ipv4_requests_restore_the_resolver(self):
        import socket
        seen = []

        def resolver(host, port, family=0, *args, **kwargs):
            seen.append(family)
            return []

        with patch.object(socket, "getaddrinfo", resolver):
            first, second = wiki._ipv4_only(), wiki._ipv4_only()
            first.__enter__()
            entered, leave = threading.Event(), threading.Event()

            def other():
                with second:
                    socket.getaddrinfo("b", 443)
                    entered.set()
                    leave.wait(5)

            thread = threading.Thread(target=other)
            thread.start()
            self.assertTrue(entered.wait(5))
            first.__exit__(None, None, None)
            socket.getaddrinfo("a", 443)  # This thread is no longer limited.
            leave.set()
            thread.join(5)
            self.assertIs(socket.getaddrinfo, resolver)
        self.assertEqual(seen, [socket.AF_INET, 0])

    def test_steam_escapes_are_decoded_like_steam_writes_them(self):
        text = r'"root" { "LaunchOptions" "A=\"x\"\t%command%\\n" }'
        self.assertEqual(steam.parse_vdf(text)["root"]["launchoptions"], 'A="x"\t%command%\\n')
        from eclipse_mod import steamdata
        self.assertEqual(steamdata.text_vdf(text), steam.parse_vdf(text))

    def test_current_handheld_chips_are_named_correctly(self):
        self.assertIn("890M", sysinfo.PCI_GENERATIONS["0x150e"][1])
        self.assertIn("8060S", sysinfo.PCI_GENERATIONS["0x1586"][1])
        self.assertIn("OLED", sysinfo.PCI_GENERATIONS["0x1435"][1])


if __name__ == "__main__":
    unittest.main()
