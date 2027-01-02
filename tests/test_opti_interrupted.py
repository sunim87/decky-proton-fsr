"""A power loss or Decky restart in the middle of an OptiScaler operation."""
import asyncio
import contextlib
import json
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
sys.path.insert(0, str(Path(__file__).parent))
from vanishing import FORK, vanish, vanishes
sys.path.pop(0)

GAME = {"dxgi.dll": b"game's own dxgi", "OptiScaler.ini": b"[User]\nx=1\n", "Licenses/game.txt": b"game",
        "game.exe": b"MZ"}

def _can_symlink():
    with tempfile.TemporaryDirectory() as folder:
        try:
            os.symlink(folder, Path(folder) / "link")
        except OSError:
            return False
    return True


SYMLINKS = _can_symlink()
needs_symlinks = unittest.skipUnless(SYMLINKS, "Windows needs a privilege to create symbolic links")


def tree(folder):
    return {p.relative_to(folder).as_posix(): p.read_bytes() if p.is_file() else None
            for p in folder.rglob("*")}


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
        def prepare():
            left = step

            def dying(call):
                def run(*args, **kwargs):
                    nonlocal left
                    left -= 1
                    if not left:
                        vanish()
                    return call(*args, **kwargs)
                return run
            os.replace = dying(os.replace)
            Path.unlink = dying(Path.unlink)
            shutil.move = dying(shutil.move)
        return vanishes(operation, prepare, recovery, installer)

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

    @unittest.skipUnless(recovery.fcntl, "needs the file locks of Linux")
    def test_running_operation_is_left_alone(self):
        with installer._recoverable_changes(self.game, {"dxgi.dll"}) as stage:
            (self.game / "dxgi.dll").unlink()
            self.assertFalse(recovery.recover(self.game))
            self.assertFalse((self.game / "dxgi.dll").exists())
            self.assertTrue(stage.is_dir())
        self.assertFalse(recovery.pending(self.game))

    def test_damaged_journal_is_left_alone(self):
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

    def cut_cleanup(self, operation, step):
        """End the process at the given deletion after the operation has been committed."""
        def prepare():
            left = None
            finished, unlink = recovery.finished, os.unlink

            def commit(stage):
                nonlocal left
                finished(stage)
                left = step

            def dying(*args, **kwargs):
                nonlocal left
                if left is not None:
                    left -= 1
                    if not left:
                        vanish()
                return unlink(*args, **kwargs)
            recovery.finished, os.unlink = commit, dying
            # Depending on the Python version, pathlib keeps its own reference.
            Path.unlink = lambda path, missing_ok=False: (
                None if missing_ok and not os.path.lexists(path) else dying(path))
        return vanishes(operation, prepare, recovery, installer)

    def snapshot(self):
        """Files of a running reinstall that share their content with the game."""
        names = {"dxgi.dll", "libxess.dll", "OptiScaler.ini", "Licenses", "OptiScaler.log", "game.exe",
                 installer.MANIFEST_NAME, "decky_optiscaler_backup_files"}
        with patch.object(installer, "_CAN_LINK", True), \
                installer._recoverable_changes(self.game, {n for n in names if (self.game / n).exists()}) as stage:
            old = stage / "old"
            self.assertEqual({p.relative_to(old) for p in old.rglob("*")},
                             {p.relative_to(self.game) for p in self.game.rglob("*") if not p.is_relative_to(stage)})
            return {p.relative_to(old).as_posix() for p in old.rglob("*")
                    if p.is_file() and p.samefile(self.game / p.relative_to(old))}

    def test_only_unchanged_release_files_are_linked_into_the_snapshot(self):
        self.assertEqual(self.snapshot(), set())  # These are all originals.
        self.install()
        (self.game / "OptiScaler.log").write_bytes(b"log")
        originals = [p for p in self.game.rglob("*") if p.is_file() and p.read_bytes() == GAME["dxgi.dll"]]
        self.assertEqual(len(originals), 1)
        linked = self.snapshot()
        self.assertEqual(linked, {"dxgi.dll", "libxess.dll", "Licenses/x.txt", "OptiScaler.log"})
        (self.game / "libxess.dll").write_bytes(b"replaced by the user")
        self.assertEqual(self.snapshot(), linked - {"libxess.dll"})
        (self.game / installer.MANIFEST_NAME).write_bytes(b"{")
        self.assertLessEqual(self.snapshot(), {"OptiScaler.log"})

    def test_writing_to_a_leftover_snapshot_does_not_damage_the_original(self):
        before = tree(self.game)
        for prepare in (lambda: None, self.install):
            with self.subTest(prepare=prepare), patch.object(installer, "_CAN_LINK", True):
                prepare()
                self.assertTrue(self.cut_cleanup(lambda: self.install("2"), 1))
                stage, = self.stages()
                saved = [p for p in (stage / "old").rglob("*") if p.is_file()]
                self.assertTrue(saved)
                for path in saved:
                    if path.read_bytes() in GAME.values():
                        path.write_bytes(b"damaged")
                recovery.recover(self.game)
                shutil.rmtree(self.game / recovery.KEPT, ignore_errors=True)
                installer.uninstall(self.game)
                after = tree(self.game)
                self.assertEqual({k: v for k, v in after.items() if not k.startswith(recovery.KEPT)}, before)

    def half_done(self, prepare, operation, step):
        """A fresh game with an operation cut off at ``step``, or None if it ended earlier."""
        shutil.rmtree(self.game)
        for name, data in GAME.items():
            (self.game / name).parent.mkdir(parents=True, exist_ok=True)
            (self.game / name).write_bytes(data)
        prepare()
        self.original = tree(self.game)
        if not self.cut_off(operation, step):
            return None
        return next((s for s in recovery.pending(self.game) if (s / recovery.JOURNAL).exists()), False)

    def test_a_damaged_snapshot_never_reaches_the_game(self):
        """At every step: nothing changes, and with the right content back the rollback succeeds."""
        remove = self.install, lambda: installer.uninstall(self.game)
        update = self.install, lambda: self.install("2")
        for linked in (False, True):
            for prepare, operation in ((lambda: None, self.install), remove, update):
                step = tried = 0
                with patch.object(installer, "_CAN_LINK", linked):
                    while (stage := self.half_done(prepare, operation, step := step + 1)) is not None:
                        if not stage or not (stage / "old").is_dir():
                            continue
                        for path in [p for p in (stage / "old").rglob("*") if p.is_file()]:
                            name = path.relative_to(stage / "old").as_posix()
                            if (self.game / name).exists() and path.samefile(self.game / name):
                                continue  # One file under two names. There is nothing else to put back.
                            data, times = path.read_bytes(), path.stat()
                            for damage in (b"damaged", bytes(len(data)), None):
                                with self.subTest(linked=linked, step=step, name=name, damage=damage):
                                    path.unlink() if damage is None else path.write_bytes(damage)
                                    if damage is not None:  # Not even its time gives it away.
                                        os.utime(path, ns=(times.st_atime_ns, times.st_mtime_ns))
                                    elif (self.game / name).exists() and (self.game / name).read_bytes() == data:
                                        path.write_bytes(data)
                                        os.utime(path, ns=(times.st_atime_ns, times.st_mtime_ns))
                                        continue  # The game has it.
                                    before = tree(self.game)
                                    for _ in range(2):
                                        with self.assertRaisesRegex(ValueError, "저장 파일이 변경되어"):
                                            recovery.recover(self.game)
                                        self.assertEqual(tree(self.game), before)
                                    self.assertEqual(recovery.unfinished(self.game), stage)
                                    path.write_bytes(data)
                                    os.utime(path, ns=(times.st_atime_ns, times.st_mtime_ns))
                                    tried += 1
                        self.assertTrue(recovery.recover(self.game))
                        self.assertEqual(tree(self.game), self.original)
                        self.assertFalse(recovery.pending(self.game))
                self.assertGreater(tried, 20)

    def test_a_damaged_snapshot_blocks_other_changes_and_is_reported(self):
        self.assertTrue(self.cut_off(self.install, 12))
        stage, = recovery.pending(self.game)
        (stage / "old/dxgi.dll").write_bytes(b"damaged")
        before, api = tree(self.game), self.service()
        info = asyncio.run(api.get_game(str(self.game.parent)))
        self.assertIn(str(stage), info["recovery_error"])
        for change in (self.install, lambda: self.install("2", "winmm.dll")):
            with self.assertRaisesRegex(ValueError, "이전 작업을 먼저 복구"):
                change()
        self.assertEqual(tree(self.game), before)
        self.assertEqual((self.game / "decky_optiscaler_backup_files/dxgi.dll").read_bytes(), GAME["dxgi.dll"])
        # The backup folder holds the right file. Putting it back is all it takes.
        shutil.copyfile(self.game / "decky_optiscaler_backup_files/dxgi.dll", stage / "old/dxgi.dll")
        self.assertIsNone(asyncio.run(api.get_game(str(self.game.parent)))["recovery_error"])
        self.assertEqual(tree(self.game), {k: None if v is None else v for k, v in
                                           {**GAME, "Licenses": None}.items()})
        self.install()

    def commit_fails(self, change):
        """``change(stage)`` runs when the operation is complete but cannot be committed."""
        commit, calls = recovery.finished, []

        def fail(stage):
            calls.append(stage)
            if len(calls) > 1:
                return commit(stage)
            change(stage)
            raise OSError(28, "disk full")
        return patch.object(recovery, "finished", fail)

    def test_an_immediate_rollback_refuses_a_damaged_snapshot_too(self):
        """Otherwise it also deletes the backup folder, which then holds the only good copy."""
        cases = ((lambda: None, self.install, "old/dxgi.dll"),
                 (self.install, lambda: self.install("2"), "old/decky_optiscaler_backup_files/dxgi.dll"),
                 (self.install, lambda: installer.uninstall(self.game), "old/decky_optiscaler_backup_files/dxgi.dll"))
        for linked in (False, True):
            for number, (prepare, operation, file) in enumerate(cases):
                for damage in (None, b"damaged", bytes(len(GAME["dxgi.dll"])), "missing"):
                    with self.subTest(linked=linked, case=number, damage=damage), \
                            patch.object(installer, "_CAN_LINK", linked):
                        self.half_done(prepare, lambda: None, 1)
                        seen = {}

                        def change(stage):
                            path = stage / file
                            self.assertEqual(path.read_bytes(), GAME["dxgi.dll"])
                            times = path.stat()
                            if damage == "missing":
                                path.unlink()
                            elif damage:
                                path.write_bytes(damage)
                                os.utime(path, ns=(times.st_atime_ns, times.st_mtime_ns))
                            seen.update(tree(self.game))
                        with self.commit_fails(change), self.assertRaises((OSError, RuntimeError)) as caught:
                            operation()
                        if not damage or damage == "missing" and number == 1:  # The game still has that one.
                            self.assertIn("disk full", str(caught.exception))
                            self.assertEqual(tree(self.game), self.original)
                            continue
                        self.assertIn("저장 파일이 변경되어", str(caught.exception))
                        self.assertIn("disk full", str(caught.exception.__cause__))
                        for _ in range(3):
                            self.assertEqual(tree(self.game), seen)
                            with self.assertRaisesRegex(ValueError, "저장 파일이 변경되어"):
                                recovery.recover(self.game)
                        good = [k for k, v in seen.items() if v == GAME["dxgi.dll"]]
                        self.assertTrue(good)  # Still there, and enough to finish the rollback.
                        stage = recovery.unfinished(self.game)
                        shutil.copyfile(self.game / good[0], stage / file)
                        self.assertTrue(recovery.recover(self.game))
                        self.assertEqual(tree(self.game), self.original)

    def test_a_lost_copy_of_a_rewritten_file_is_no_reason_to_lose_the_file(self):
        """The game holds the right content, but not in the same file as before."""
        for name in ("decky_optiscaler_backup_files/dxgi.dll", "Licenses/x.txt", "libxess.dll"):
            self.half_done(self.install, lambda: None, 1)

            def change(stage):
                (stage / "old" / name).unlink()
                data = (self.game / name).read_bytes()
                (self.game / name).unlink()
                (self.game / name).write_bytes(data)
            data = (self.game / name).read_bytes()
            with self.subTest(name), self.commit_fails(change), self.assertRaises((OSError, RuntimeError)):
                self.install("1", "dxgi.dll")
            for _ in range(2):
                with contextlib.suppress(ValueError):
                    recovery.recover(self.game)
                self.assertIn(data, tree(self.game).values())

    def test_a_refused_immediate_rollback_keeps_a_record_that_was_lost(self):
        def change(stage):
            (stage / "old/dxgi.dll").write_bytes(b"damaged")
            (stage / recovery.JOURNAL).unlink()
        with self.commit_fails(change), self.assertRaises(RuntimeError):
            self.install()
        self.assertTrue(recovery.unfinished(self.game))
        with self.assertRaisesRegex(ValueError, "이전 작업을 먼저 복구"):
            self.install()

    def damage_after_the_check(self, moment, name="dxgi.dll"):
        """Damage a saved file right after the check, or right after it was moved."""
        check, replace, done = recovery.check_snapshot, os.replace, []

        def checked(root, stage, entry):
            verified = check(root, stage, entry)
            if moment == "check":
                (stage / "old" / name).write_bytes(b"damaged")
            return verified

        def moved(source, destination):
            replace(source, destination)
            target = self.game / name
            if moment == "move" and not done and "old" in Path(source).parts \
                    and Path(destination) in (target, *target.parents):
                done.append(target.write_bytes(b"damaged"))
        stack = contextlib.ExitStack()
        stack.enter_context(patch.object(recovery, "check_snapshot", checked))
        stack.enter_context(patch.object(os, "replace", moved))
        return stack

    def test_damage_after_the_check_is_never_taken_for_a_recovery(self):
        """Every later look reports it until the right file is back. Backups stay in place."""
        cases = ((lambda: None, self.install, "dxgi.dll"),
                 (self.install, lambda: self.install("2"), "dxgi.dll"),
                 (self.install, lambda: self.install("2"), "Licenses/x.txt"),
                 (self.install, lambda: installer.uninstall(self.game), "dxgi.dll"))
        for linked in (False, True):
            for number, (prepare, operation, name) in enumerate(cases):
                for moment in (None, "check", "move"):
                    for immediate in (True, False):
                        if not immediate and moment is None:
                            continue
                        with self.subTest(linked=linked, case=number, moment=moment, immediate=immediate), \
                                patch.object(installer, "_CAN_LINK", linked):
                            self.refuse_late_damage(prepare, operation, name, moment, immediate)

    def refuse_late_damage(self, prepare, operation, name, moment, immediate):
        if immediate:
            self.half_done(prepare, lambda: None, 1)
            seen = {}
            with self.commit_fails(lambda stage: seen.update(tree(self.game))), \
                    self.damage_after_the_check(moment, name), \
                    self.assertRaises((OSError, RuntimeError)) as caught:
                operation()
            if moment is None:
                self.assertIn("disk full", str(caught.exception))
                self.assertEqual(tree(self.game), self.original)
                self.assertFalse(recovery.pending(self.game))
                return
            self.assertIn("저장 파일이 변경되어", str(caught.exception))
            after = tree(self.game)
            changed = {k for k in seen.keys() | after.keys() if seen.get(k) != after.get(k)}  # Files only.
            self.assertEqual({k.partition("/")[2] for k in changed}, {"old/" + name})
        else:
            # Right before the commit: everything of the operation is there.
            self.half_done(prepare, lambda: None, 1)
            self.assertTrue(vanishes(operation, lambda: setattr(recovery, "finished", lambda stage: vanish()),
                                     recovery, installer))
            seen = tree(self.game)
            with self.damage_after_the_check(moment, name), self.assertRaisesRegex(ValueError, "저장 파일이 변경되어"):
                recovery.recover(self.game)
        for path in (p for p in seen if p.startswith(installer.BACKUP_DIR)):
            self.assertEqual(tree(self.game).get(path, 0), seen[path])
        stage, = recovery.pending(self.game)
        before, api = tree(self.game), self.service()
        for _ in range(3):
            info = asyncio.run(api.get_game(str(self.game.parent)))
            self.assertIn(str(stage), info["recovery_error"])
            with self.assertRaisesRegex(ValueError, "저장 파일이 변경되어"):
                recovery.recover(self.game)
            self.assertEqual(tree(self.game), before)
            self.assertNotEqual(before.get(name), b"damaged")
        (stage / "old" / name).write_bytes(self.original[name])
        self.assertIsNone(asyncio.run(api.get_game(str(self.game.parent)))["recovery_error"])
        self.assertEqual(tree(self.game), self.original)
        self.assertFalse(recovery.pending(self.game))

    def test_a_lost_file_is_not_taken_for_one_that_was_returned(self):
        stage = self.half_done(lambda: None, self.install, 12)
        (stage / "old/dxgi.dll").unlink()
        (self.game / "dxgi.dll").write_bytes(b"other")
        before = tree(self.game)
        with self.assertRaisesRegex(ValueError, "저장 파일이 변경되어"):
            recovery.recover(self.game)
        self.assertEqual(tree(self.game), before)
        # After a rollback that had begun, the same is an update of the game.
        step = 1
        while True:
            self.half_done(lambda: None, self.install, 12)
            if not self.cut_off(lambda: recovery.recover(self.game), step):
                self.fail("The file was never returned")
            stage = recovery.unfinished(self.game)
            if stage and "dxgi.dll" in json.loads((stage / recovery.JOURNAL).read_text()).get("returned", ()):
                break
            step += 1
        (self.game / "dxgi.dll").write_bytes(b"updated")
        self.assertTrue(recovery.recover(self.game))
        self.assertEqual((self.game / "dxgi.dll").read_bytes(), b"updated")

    def old_record(self, *fields):
        stage = self.half_done(lambda: None, self.install, 12)
        entry = json.loads((stage / recovery.JOURNAL).read_text())
        for field in fields:
            del entry[field]
        (stage / recovery.JOURNAL).write_text(json.dumps(entry))
        return stage

    def test_records_without_hashes_are_only_used_as_far_as_they_can_be_checked(self):
        original = GAME["dxgi.dll"]
        for data in (b"damaged", b"x" * len(original), None, GAME["OptiScaler.ini"], b"OptiScaler managed 1"):
            with self.subTest(data=data):
                stage = self.old_record("content")
                # Other files prove nothing, wherever they are.
                self.assertIn(GAME["OptiScaler.ini"], [p.read_bytes() for p in (self.game / installer.BACKUP_DIR).iterdir()])
                self.assertEqual((self.game / "dxgi.dll").read_bytes(), b"OptiScaler managed 1")
                saved = stage / "old/dxgi.dll"
                saved.unlink() if data is None else saved.write_bytes(data)
                before = tree(self.game)
                for _ in range(3):
                    with self.assertRaisesRegex(ValueError, "저장 파일이 변경되어"):
                        recovery.recover(self.game)
                    self.assertEqual(tree(self.game), before)
                self.assertEqual((self.game / "decky_optiscaler_backup_files/dxgi.dll").read_bytes(), original)
                # Its own original is what the message asks for.
                shutil.copyfile(self.game / "decky_optiscaler_backup_files/dxgi.dll", saved)
                self.assertTrue(recovery.recover(self.game))
                self.assertEqual(tree(self.game), self.original)
        # Size and time are enough.
        self.old_record("content")
        recovery.recover(self.game)
        self.assertEqual(tree(self.game), self.original)

    def test_an_older_backup_does_not_vouch_for_a_managed_file(self):
        """During an update the game's own DLL was not what the operation replaced."""
        for name, source in (("dxgi.dll", "decky_optiscaler_backup_files/dxgi.dll"),
                             ("decky_optiscaler_backup_files/dxgi.dll", "dxgi.dll")):
            step, tried = 1, 0
            while (stage := self.half_done(self.install, lambda: self.install("2"), step)) is not None:
                step += 1
                if not stage or not (self.game / source).is_file() or (
                        (self.game / source).read_bytes() == self.original[name]):
                    continue
                entry = json.loads((stage / recovery.JOURNAL).read_text())
                del entry["content"]
                (stage / recovery.JOURNAL).write_text(json.dumps(entry))
                shutil.copyfile(self.game / source, stage / "old" / name)
                before = tree(self.game)
                with self.subTest(name=name, step=step), self.assertRaisesRegex(ValueError, "저장 파일이 변경되어"):
                    recovery.recover(self.game)
                self.assertEqual(tree(self.game), before)
                tried += 1
            self.assertGreater(tried, 3)

    def test_records_that_say_nothing_about_the_files_are_not_used(self):
        for copy in (True, False):
            stage = self.old_record("content", "saved")
            if copy:
                shutil.copyfile(self.game / "decky_optiscaler_backup_files/dxgi.dll", stage / "old/dxgi.dll")
            before = tree(self.game)
            for _ in range(2):
                with self.assertRaisesRegex(ValueError, "확인 정보가 없어"):
                    recovery.recover(self.game)
                self.assertEqual(tree(self.game), before)

    def test_folders_of_0_1_12_have_no_record_and_are_left_alone(self):
        """That release only left .decky-*/old. A name does not prove whose files they are."""
        self.install()
        stage = self.game / ".decky-aaaaaaaa"
        (stage / "old").mkdir(parents=True)
        (stage / "old/dxgi.dll").write_bytes(GAME["dxgi.dll"])
        before = tree(self.game)
        self.assertFalse(recovery.pending(self.game))
        self.assertFalse(recovery.recover(self.game))
        self.assertNotIn("recovery_error", asyncio.run(self.service().get_game(str(self.game.parent))))
        self.assertEqual(tree(self.game), before)

    def test_recovery_of_an_old_record_can_be_cut_short(self):
        step = 1
        while True:
            self.old_record("content")
            again = self.cut_off(lambda: recovery.recover(self.game), step)
            recovery.recover(self.game)
            self.assertEqual(tree(self.game), self.original, step)
            if not again:
                break
            step += 1
        self.assertGreater(step, 4)

    def test_a_linked_backup_does_not_vouch_for_the_snapshot(self):
        """0.1.13 linked originals, so that one write damaged both."""
        for fields in (("content",), ("content", "saved")):
            stage = self.old_record(*fields)
            os.utime(stage / "old/dxgi.dll", (1, 1))
            backup = self.game / "decky_optiscaler_backup_files/dxgi.dll"
            backup.unlink()
            os.link(stage / "old/dxgi.dll", backup)
            backup.write_bytes(b"damaged")
            before = tree(self.game)
            with self.subTest(fields=fields), self.assertRaisesRegex(ValueError, "복구하지 않았습니다"):
                recovery.recover(self.game)
            self.assertEqual(tree(self.game), before)

    def test_rollback_goes_on_without_a_readable_record(self):
        before = tree(self.game)
        with self.assertRaisesRegex(OSError, "disk full"):
            with installer._recoverable_changes(self.game, {"dxgi.dll"}) as stage:
                (self.game / "dxgi.dll").unlink()
                (stage / recovery.JOURNAL).unlink()
                raise OSError(28, "disk full")
        self.assertEqual(tree(self.game), before)

    def stages(self):
        return [p for p in self.game.glob(".decky-*") if p.is_dir()]

    def leave_finished_stage(self):
        self.assertTrue(self.cut_cleanup(self.install, 1))
        stage, = self.stages()
        return stage

    def service(self):
        api = service.OptiScalerService(ROOT, self.home / "settings/opti", self.home / "runtime",
                                        self.home, logging.getLogger("test.opti"))
        api.log = unittest.mock.Mock()
        return api

    def test_cleanup_cut_short_after_commit_leaves_nothing_behind(self):
        cases = [(self.install, lambda: None), (lambda: installer.uninstall(self.game), self.install),
                 (lambda: self.install("2", "winmm.dll"), self.install)]
        original = self.home / "original"
        shutil.copytree(self.game, original)
        for operation, prepare in cases:
            shutil.rmtree(self.game)
            shutil.copytree(original, self.game)
            prepare()
            base = self.home / "base"
            shutil.rmtree(base, ignore_errors=True)
            shutil.copytree(self.game, base)
            operation()
            self.assertEqual(self.stages(), [])
            done = {k: v for k, v in tree(self.game).items() if k != installer.MANIFEST_NAME}
            step = 1
            while True:
                shutil.rmtree(self.game)
                shutil.copytree(base, self.game)
                if not self.cut_cleanup(operation, step):
                    break
                self.assertEqual(len(self.stages()), 1, step)
                asyncio.run(self.service().get_game(str(self.game.parent)))
                self.assertEqual(self.stages(), [], step)
                after = {k: v for k, v in tree(self.game).items() if k != installer.MANIFEST_NAME}
                self.assertEqual(after, done, step)
                step += 1
            self.assertGreater(step, 4)

    def test_recovery_of_a_cut_cleanup_can_itself_be_cut_short(self):
        step = 1
        while True:
            self.leave_finished_stage()
            done = {k: v for k, v in tree(self.game).items() if not k.startswith(".decky-")}
            again = self.cut_off(lambda: recovery.recover(self.game), step)
            recovery.recover(self.game)
            self.assertEqual(self.stages(), [], step)
            self.assertEqual({k: v for k, v in tree(self.game).items() if not k.startswith(".decky-")}, done)
            installer.uninstall(self.game)
            if not again:
                break
            step += 1
        self.assertGreater(step, 3)

    @needs_symlinks
    def test_files_added_to_a_finished_stage_survive_its_removal(self):
        stage = self.leave_finished_stage()
        (stage / "my-note.txt").write_bytes(b"mine")
        (stage / "old").mkdir(exist_ok=True)
        (stage / "old/my.dll").write_bytes(b"my dll")
        outside = self.home / "outside"
        outside.mkdir()
        (outside / "keep.txt").write_bytes(b"keep")
        (stage / "old/linked").symlink_to(outside, target_is_directory=True)
        recovery.recover(self.game)
        self.assertEqual((stage / "my-note.txt").read_bytes(), b"mine")
        self.assertEqual((self.game / recovery.KEPT / "my.dll").read_bytes(), b"my dll")
        self.assertTrue((self.game / recovery.KEPT / "linked").is_symlink())
        self.assertEqual((outside / "keep.txt").read_bytes(), b"keep")
        # Nothing of ours is left there, so it is never looked at again.
        self.assertFalse(recovery.pending(self.game))
        before = tree(self.game)
        recovery.recover(self.game)
        self.assertEqual(tree(self.game), before)

    def test_folders_that_only_look_like_ours_are_never_touched(self):
        for name, files in {".decky-aaaaaaaa": {"old/game.dll": b"backup"},
                            ".decky-bbbbbbbb": {"lock": b"my own lock", "old/game.dll": b"x"},
                            ".decky-cccccccc": {"done.json": b"{}", "old/game.dll": b"x"},
                            ".decky-dddddddd": {"done.json": b"not json", "a.txt": b"x"},
                            ".decky-eeeeeeee": {},
                            ".decky-not-a-stage": {"lock": b"", "done.json": b"{}"}}.items():
            (self.game / name).mkdir()
            for file, data in files.items():
                (self.game / name / file).parent.mkdir(exist_ok=True)
                (self.game / name / file).write_bytes(data)
        before = tree(self.game)
        for path in self.game.glob(".decky-*"):
            with patch.object(recovery, "pending", return_value=[path]), contextlib.suppress(ValueError):
                recovery.recover(self.game)
        asyncio.run(self.service().get_game(str(self.game.parent)))
        self.assertEqual(tree(self.game), before)

    @needs_symlinks
    def test_links_in_place_of_a_stage_or_its_parts_are_not_followed(self):
        outside = self.home / "outside"
        self.leave_finished_stage().rename(outside)
        (outside / "old").mkdir(exist_ok=True)
        (outside / "old/dxgi.dll").write_bytes(b"do not delete")
        before = tree(outside)
        link = self.game / ".decky-aaaaaaaa"
        link.symlink_to(outside, target_is_directory=True)
        self.assertFalse(recovery.pending(self.game))
        recovery.recover(self.game)
        self.assertTrue(link.is_symlink())
        self.assertEqual(tree(outside), before)
        link.unlink()
        installer.uninstall(self.game)
        # A linked snapshot, and a linked folder inside a real snapshot.
        for part in ("old", "old/Licenses"):
            with self.subTest(part=part):
                stage = self.leave_finished_stage()
                secret = self.home / ("secret-" + part.replace("/", "-"))
                secret.mkdir()
                for name in ("dxgi.dll", "OptiScaler.ini", "game.txt", "x.txt"):
                    (secret / name).write_bytes(b"do not delete")
                shutil.rmtree(stage / part, ignore_errors=True)
                (stage / part).parent.mkdir(exist_ok=True)
                (stage / part).symlink_to(secret, target_is_directory=True)
                with contextlib.suppress(ValueError):
                    recovery.recover(self.game)
                self.assertEqual(set(tree(secret).values()), {b"do not delete"})
                self.assertEqual(len(tree(secret)), 4)
                shutil.rmtree(stage, ignore_errors=True)
                shutil.rmtree(self.game / recovery.KEPT, ignore_errors=True)
                installer.uninstall(self.game)

    @needs_symlinks
    def test_linked_markers_are_not_trusted_or_written_through(self):
        target = self.home / "precious.txt"
        target.write_bytes(b"")
        for marker in ("lock", "done.json", "transaction.json"):
            stage = self.game / ".decky-aaaaaaaa"
            stage.mkdir()
            (stage / marker).symlink_to(target)
            self.assertFalse(recovery.pending(self.game), marker)
            shutil.rmtree(stage)
        self.assertTrue(self.cut_off(self.install, 12))
        stage, = recovery.pending(self.game)
        (stage / "lock").unlink()
        (stage / "lock").symlink_to(target)
        before = tree(self.game)
        with self.assertRaises((OSError, ValueError)):
            recovery.recover(self.game)
        self.assertEqual(tree(self.game), before)
        self.assertEqual(target.read_bytes(), b"")

    @unittest.skipUnless(recovery.fcntl, "needs the file locks of Linux")
    def test_finished_stage_of_a_process_still_at_work_is_left_alone(self):
        stage = self.leave_finished_stage()
        before = tree(self.game)
        lock = recovery._lock(stage)
        try:
            self.assertFalse(recovery.recover(self.game))
            self.assertEqual({k: v for k, v in tree(self.game).items() if not k.endswith("/lock")},
                             {k: v for k, v in before.items() if not k.endswith("/lock")})
        finally:
            lock.close()
        self.assertTrue(recovery.recover(self.game))
        self.assertEqual(self.stages(), [])

    @unittest.skipUnless(FORK, "Windows does not delete the lock while it is open")
    def test_backup_handed_to_the_user_survives_a_cut_at_every_step(self):
        self.install()
        original = self.home / "original"
        shutil.copytree(self.game, original)
        move = installer._rollback_move

        def busy(source, destination):
            if Path(destination) == self.game / "dxgi.dll":
                raise PermissionError("in use")
            return move(source, destination)

        def failing():
            with patch.object(installer, "_rollback_move", busy), \
                    patch.object(recovery, "finished", side_effect=OSError(28, "disk full")):
                self.install("2")

        def saved():
            return any(b"OptiScaler managed 1" == data for data in tree(self.game).values())
        with self.assertRaisesRegex(RuntimeError, "복구 폴더"):
            failing()
        stage, = self.stages()
        self.assertEqual((stage / "old/dxgi.dll").read_bytes(), b"OptiScaler managed 1")
        before = tree(self.game)
        self.assertFalse(recovery.pending(self.game))
        asyncio.run(self.service().get_game(str(self.game.parent)))
        self.assertEqual(tree(self.game), before)
        step = 1
        while True:
            shutil.rmtree(self.game)
            shutil.copytree(original, self.game)
            if not self.cut_off(failing, step):
                break
            self.assertTrue(saved(), step)
            recovery.recover(self.game)
            self.assertTrue(saved(), step)
            step += 1
        self.assertGreater(step, 8)

    def test_preparation_and_folders_of_the_previous_version(self):
        token = recovery.LOCK_TEXT.format
        for text, data, kept in [(token(".decky-aaaaaaaa"), GAME["dxgi.dll"][:6], True),
                                 (token(".decky-aaaaaaaa"), GAME["dxgi.dll"], False),
                                 (token(".decky-aaaaaaaa"), b"not a copy of it", True),
                                 # An empty lock does not say whose files these are.
                                 ("", GAME["dxgi.dll"], None), ("", b"only copy", None),
                                 (token(".decky-zzzzzzzz"), b"foreign", None)]:
            with self.subTest(text=text, data=data):
                stage = self.game / ".decky-aaaaaaaa"
                (stage / "old").mkdir(parents=True)
                (stage / "lock").write_text(text, newline="")
                (stage / "old/dxgi.dll").write_bytes(data)
                recovery.recover(self.game)
                self.assertEqual((self.game / "dxgi.dll").read_bytes(), GAME["dxgi.dll"])
                if kept is None:
                    self.assertEqual((stage / "old/dxgi.dll").read_bytes(), data)
                    shutil.rmtree(stage)
                    continue
                self.assertFalse(stage.exists())
                copy = self.game / recovery.KEPT / "dxgi.dll"
                self.assertEqual(copy.read_bytes() if copy.exists() else None, data if kept else None)
                shutil.rmtree(self.game / recovery.KEPT, ignore_errors=True)

    def record(self, name, **changes):
        """A well-formed record that would delete the game's OptiScaler.ini if it were trusted."""
        return json.dumps({"format": 1, "stage": name, "token": "0" * 16, "paths": ["OptiScaler.ini"],
                           "missing": ["OptiScaler.ini"], "files": [], "parents": [], "known": [], **changes})

    def assertUntouched(self, message=None):
        def seen():  # Without the service's own folders.
            return {k: v for k, v in tree(self.home).items() if not k.startswith(("settings", "runtime"))}
        before = seen()
        for stage in self.stages():
            with patch.object(recovery, "pending", return_value=[stage]), contextlib.suppress(ValueError):
                recovery.recover(self.game)
        with contextlib.suppress(ValueError):
            recovery.recover(self.game)
        asyncio.run(self.service().get_game(str(self.game.parent)))
        self.assertEqual(seen(), before, message)

    def test_hard_linked_record_is_refused_whatever_other_markers_say(self):
        self.refuse_linked_records(os.link)

    @needs_symlinks
    def test_symbolically_linked_record_is_refused_whatever_other_markers_say(self):
        self.refuse_linked_records(os.symlink)
        stage = self.game / ".decky-aaaaaaaa"
        stage.mkdir()
        (stage / "lock").write_text("")
        (stage / recovery.JOURNAL).symlink_to(self.home / "missing.json")
        self.assertUntouched("dangling")

    def refuse_linked_records(self, link):
        name = ".decky-aaaaaaaa"
        stage, outside = self.game / name, self.home / "outside.json"
        token = recovery.LOCK_TEXT.format(name)
        for text in (self.record(name), self.record(name, stage=".decky-bbbbbbbb"), "{"):
            outside.write_text(text)
            for lock in ("", token, None):
                for marker, other in ((recovery.JOURNAL, None), (recovery.DONE, None),
                                      (recovery.JOURNAL, recovery.DONE), (recovery.DONE, recovery.JOURNAL)):
                    # A real record beside a linked one is not enough either.
                    stage.mkdir()
                    if lock is not None:
                        (stage / "lock").write_text(lock, newline="")
                    if other:
                        (stage / other).write_text(self.record(name))
                    (stage / "old").mkdir()
                    (stage / "old/dxgi.dll").write_bytes(GAME["dxgi.dll"])
                    link(outside, stage / marker)
                    self.assertUntouched((link.__name__, lock, marker, other, text))
                    shutil.rmtree(stage)

    def test_empty_lock_does_not_make_files_ours(self):
        for name in ("new.json", "payload", "transaction.json.bak", "journal-aaaaaaaa", "decky-previous-v10.zip",
                     "decky-before-v10-1700000000000000000.zip", "0", "0/user.txt", "old/dxgi.dll", "old/my.dll"):
            stage = self.game / ".decky-aaaaaaaa"
            (stage / name).parent.mkdir(parents=True)
            (stage / "lock").write_bytes(b"")
            (stage / name).write_bytes(GAME["dxgi.dll"])
            self.assertUntouched(name)
            shutil.rmtree(stage)

    USER = ("new.json", "payload", "journal-aaaaaaaa", "decky-previous-v10.zip", "0/user.txt", "1/deep/user.txt",
            "2", "my/notes.txt", "decky-before-v10-1700000000000000000.zip")

    def add_user_files(self, stage):
        for name in self.USER:
            (stage / name).parent.mkdir(parents=True, exist_ok=True)
            (stage / name).write_bytes(b"mine " + name.encode())
        (stage / "3").mkdir()  # Even an empty folder is not ours to judge by its name.

    def test_user_files_in_a_finished_stage_survive(self):
        stage = self.leave_finished_stage()
        self.add_user_files(stage)
        # Put in place of a saved file after the operation had ended.
        (stage / "old").mkdir(exist_ok=True)
        (stage / "old/dxgi.dll").unlink(missing_ok=True)
        (stage / "old/dxgi.dll").write_bytes(b"my replacement")
        self.assertTrue(recovery.recover(self.game))
        for name in self.USER:
            self.assertEqual((stage / name).read_bytes(), b"mine " + name.encode())
        self.assertTrue((stage / "3").is_dir())
        self.assertEqual((self.game / recovery.KEPT / "dxgi.dll").read_bytes(), b"my replacement")
        self.assertEqual({p.name for p in stage.iterdir()}, {Path(n).parts[0] for n in self.USER} | {"3"})
        self.assertUntouched()

    def test_user_files_in_an_interrupted_stage_survive_the_rollback(self):
        before = tree(self.game)
        for step in (3, 12):
            self.assertTrue(self.cut_off(self.install, step))
            stage, = recovery.pending(self.game)
            self.add_user_files(stage)
            (stage / "old").mkdir(exist_ok=True)
            (stage / "old/my.dll").write_bytes(b"my dll")
            recovery.recover(self.game)
            found = list(tree(self.game).values())
            for name in self.USER:
                self.assertIn(b"mine " + name.encode(), found, (step, name))
            self.assertIn(b"my dll", found)
            self.assertFalse((self.game / "my.dll").exists())
            self.assertFalse(recovery.pending(self.game))
            shutil.rmtree(stage)
            shutil.rmtree(self.game / recovery.KEPT)
            self.assertEqual(tree(self.game), before, step)

    def test_user_files_named_like_temporary_ones_survive_the_rollback(self):
        before = tree(self.game)
        self.assertTrue(self.cut_off(self.install, 12))
        (self.game / ".decky-fsr4-aaaaaaaa").write_bytes(b"mine")
        (self.game / ".decky-manifest-aaaaaaaa").mkdir()
        (self.game / ".decky-manifest-aaaaaaaa/user.txt").write_bytes(b"mine")
        recovery.recover(self.game)
        after = tree(self.game)
        self.assertEqual(after.pop(".decky-fsr4-aaaaaaaa"), b"mine")
        self.assertEqual(after.pop(".decky-manifest-aaaaaaaa/user.txt"), b"mine")
        del after[".decky-manifest-aaaaaaaa"]
        self.assertEqual(after, before)

    def test_temporary_and_work_files_of_an_operation_are_still_cleared(self):
        before = tree(self.game)

        def operation():
            with installer._recoverable_changes(self.game, {"dxgi.dll"}) as stage:
                recovery.work(stage, "new.json").write_bytes(b"{partial")
                with patch.object(shutil, "copyfile", lambda source, name: (
                        Path(name).write_bytes(b"partial"), vanish())):
                    with installer.tempfile.TemporaryDirectory(prefix=recovery.temporary("manifest"),
                                                               dir=self.game) as folder:
                        (Path(folder) / installer.MANIFEST_NAME).write_bytes(b"{}")
                        installer.atomic_copy(self.home / "payload1/OptiScaler.dll", self.game / "dxgi.dll")
        self.assertTrue(self.cut_off(operation, 1000))
        self.assertEqual(len([p for p in self.game.glob(".decky-*")]), 3)
        recovery.recover(self.game)
        self.assertEqual(tree(self.game), before)

    @needs_symlinks
    def test_parked_files_that_cannot_be_returned_stay_available(self):
        outside = self.home / "outside"
        outside.mkdir()
        self.assertTrue(self.cut_off(self.install, 12))
        stage, = recovery.pending(self.game)
        entry = json.loads((stage / recovery.JOURNAL).read_text())
        folder, file = (f"{entry['token']}-{entry['paths'].index(n)}" for n in ("Licenses", "libxess.dll"))
        (self.game / "Licenses/deep").symlink_to(outside, target_is_directory=True)
        (stage / folder / "deep").mkdir(parents=True)
        (stage / folder / "deep/mod.txt").write_bytes(b"other mod")
        (stage / "old/libxess.dll").mkdir()  # Neither place is free for this one.
        (self.game / "libxess.dll").unlink(missing_ok=True)
        (self.game / "libxess.dll").symlink_to(outside / "missing")
        (stage / file).write_bytes(b"also mine")
        recovery.recover(self.game)
        self.assertEqual(tree(outside), {})
        self.assertEqual((stage / folder / "deep/mod.txt").read_bytes(), b"other mod")
        self.assertEqual((stage / file).read_bytes(), b"also mine")
        self.assertFalse(recovery.pending(self.game))

    EDIT = b"[User]\nAfterCrash=98765\n"

    direct = False

    def edit(self, name="OptiScaler.ini"):
        """Replace the file in one step, like most editors, or write into it."""
        if self.direct:
            return (self.game / name).write_bytes(self.EDIT)
        (self.home / "edit").write_bytes(self.EDIT)
        os.replace(self.home / "edit", self.game / name)

    def recovered(self, name):
        return [p.read_bytes() for p in self.game.glob(recovery.KEPT + "*/" + name)]

    def assertEditKept(self, before, message):
        after = tree(self.game)
        recovery.recover(self.game)
        self.assertEqual(tree(self.game), after, message)
        self.assertFalse(recovery.pending(self.game), message)
        self.assertEqual(after.pop("OptiScaler.ini"), self.EDIT, message)
        original = before.get("OptiScaler.ini")
        if original is not None:
            self.assertIn(original, self.recovered("OptiScaler.ini"), message)
        self.assertEqual({k: v for k, v in after.items() if not k.startswith(recovery.KEPT)},
                         {k: v for k, v in before.items() if k != "OptiScaler.ini"}, message)

    def edited_after_every_step(self, operation, prepare=lambda: None):
        prepare()
        original, before, step, seen = self.home / "original", tree(self.game), 1, 0
        shutil.copytree(self.game, original)
        while self.cut_off(operation, step):
            if any((stage / recovery.JOURNAL).exists() for stage in recovery.pending(self.game)):
                seen += 1
                self.edit()
                recovery.recover(self.game)
                self.assertEditKept(before, step)
            shutil.rmtree(self.game)
            shutil.copytree(original, self.game)
            step += 1
        self.assertGreater(seen, 6)

    def test_settings_edited_after_a_cut_install_are_kept_with_the_original(self):
        before = tree(self.game)
        self.assertTrue(self.cut_off(self.install, 12))
        self.edit()
        recovery.recover(self.game)
        self.assertEqual((self.game / "OptiScaler.ini").read_bytes(), self.EDIT)
        self.assertEqual(self.recovered("OptiScaler.ini"), [GAME["OptiScaler.ini"]])
        self.assertEditKept(before, None)

    def test_settings_created_after_a_cut_install_are_kept(self):
        (self.game / "OptiScaler.ini").unlink()
        before = tree(self.game)
        self.assertTrue(self.cut_off(self.install, 12))
        self.edit()
        recovery.recover(self.game)
        self.assertEqual((self.game / "OptiScaler.ini").read_bytes(), self.EDIT)
        self.assertEditKept(before, None)

    def test_edited_settings_survive_a_first_install_cut_at_every_step(self):
        self.edited_after_every_step(self.install)

    def test_created_settings_survive_a_first_install_cut_at_every_step(self):
        self.edited_after_every_step(self.install, (self.game / "OptiScaler.ini").unlink)

    def test_edited_settings_survive_a_reinstall_cut_at_every_step(self):
        self.edited_after_every_step(lambda: self.install("2", "winmm.dll"), self.install)

    def test_edited_settings_survive_a_removal_cut_at_every_step(self):
        self.edited_after_every_step(lambda: installer.uninstall(self.game), self.install)

    def test_edited_settings_survive_a_recovery_cut_at_every_step(self):
        original, before = self.home / "original", tree(self.game)
        shutil.copytree(self.game, original)
        for existed in (True, False):
            step = 1
            while True:
                if not existed:
                    (self.game / "OptiScaler.ini").unlink()
                    before.pop("OptiScaler.ini", None)
                self.assertTrue(self.cut_off(self.install, 12))
                self.edit()
                again = self.cut_off(lambda: recovery.recover(self.game), step)
                recovery.recover(self.game)
                self.assertEditKept(before, (existed, step))
                shutil.rmtree(self.game)
                shutil.copytree(original, self.game)
                if not again:
                    break
                step += 1
            self.assertGreater(step, 4)

    def test_record_without_proof_of_the_settings_keeps_every_version(self):
        """Builds before 0.1.13 did not record which settings they had written."""
        original = self.home / "original"
        shutil.copytree(self.game, original)
        for prepared in (False, True):
            for edited in (True, False):
                for existed in (True, False):
                    shutil.rmtree(self.game)
                    shutil.copytree(original, self.game)
                    if not existed:
                        (self.game / "OptiScaler.ini").unlink()
                    if prepared:
                        self.install()
                    before, step = tree(self.game), 1
                    while True:  # Until just after the new installation record is in place.
                        copy = self.home / "copy"
                        shutil.rmtree(copy, ignore_errors=True)
                        shutil.copytree(self.game, copy)
                        self.assertTrue(self.cut_off(lambda: self.install("2"), step))
                        manifest = tree(self.game).get(installer.MANIFEST_NAME)
                        if manifest not in (None, before.get(installer.MANIFEST_NAME)):
                            break
                        shutil.rmtree(self.game)
                        shutil.copytree(copy, self.game)
                        step += 1
                    stage, = recovery.pending(self.game)
                    entry = json.loads((stage / recovery.JOURNAL).read_text())
                    for path in stage.glob(entry["token"] + "-*"):
                        path.unlink()
                    for key in ("stage", "token", "saved"):
                        del entry[key]
                    (stage / recovery.JOURNAL).write_text(json.dumps(entry))
                    (stage / "lock").write_bytes(b"")
                    if edited:
                        self.edit()
                    ini, manifest = ((self.game / n).read_bytes() for n in ("OptiScaler.ini", installer.MANIFEST_NAME))
                    message = (prepared, edited, existed)
                    self.assertTrue(recovery.recover(self.game))
                    after = tree(self.game)
                    self.assertEqual(after["OptiScaler.ini"], ini, message)
                    for name in ("OptiScaler.ini", installer.MANIFEST_NAME):
                        if name in before:
                            self.assertIn(before[name], [after.get(name), *self.recovered(name)], message)
                    # An installation record must match the files that are back.
                    self.assertEqual(after.get(installer.MANIFEST_NAME), before.get(installer.MANIFEST_NAME), message)
                    self.assertIn(manifest, self.recovered(installer.MANIFEST_NAME), message)
                    self.assertEqual(after["dxgi.dll"], before["dxgi.dll"])
                    recovery.recover(self.game)
                    self.assertEqual(tree(self.game), after, message)

    def test_settings_written_by_a_nested_operation_are_rolled_back(self):
        before = tree(self.game)

        def operation():
            with installer._recoverable_changes(self.game, {"OptiScaler.ini", "dxgi.dll"}):
                with installer._recoverable_changes(self.game, {"OptiScaler.ini"}):
                    ini = installer.IniFile(self.game / "OptiScaler.ini")
                    ini.set("User", "x", "2")
                    ini.save()
                vanish()
        for edited in (False, True):
            self.assertTrue(self.cut_off(operation, 1000))
            self.assertNotEqual((self.game / "OptiScaler.ini").read_bytes(), before["OptiScaler.ini"])
            if edited:
                self.edit()
            recovery.recover(self.game)
            if edited:
                self.assertEditKept(before, None)
            else:
                self.assertEqual(tree(self.game), before)

    def test_reframework_settings_edited_after_a_cut_are_kept(self):
        for name in ("re2_fw_config.txt", "re2_fw_config.txt.before-decky-menu"):
            (self.game / name).write_bytes(b"MenuOpen=true\n")

        def operation():
            with installer._recoverable_changes(self.game, {"re2_fw_config.txt", "re2_fw_config.txt.before-decky-menu",
                                                            "OptiScaler.ini", "OptiScaler.ini.before-decky-menu"}):
                installer.ref_menu.configure(self.game)
                vanish()
        before = tree(self.game)
        self.assertTrue(self.cut_off(operation, 1000))
        self.assertNotEqual((self.game / "re2_fw_config.txt").read_bytes(), before["re2_fw_config.txt"])
        recovery.recover(self.game)
        after = tree(self.game)
        self.assertEqual(after.pop("OptiScaler.ini.before-decky-menu"), before["OptiScaler.ini"])
        self.assertEqual(after, before)
        for name in ("re2_fw_config.txt", "re2_fw_config.txt.before-decky-menu"):
            with self.subTest(name=name):
                self.assertTrue(self.cut_off(operation, 1000))
                self.edit(name)
                recovery.recover(self.game)
                self.assertEqual((self.game / name).read_bytes(), self.EDIT)
                self.assertIn(b"MenuOpen=true\n", self.recovered(name))
                (self.game / name).write_bytes(before[name])

    def test_settings_edited_during_an_operation_that_fails_are_kept(self):
        before = tree(self.game)
        for edited in (False, True):
            with self.assertRaisesRegex(OSError, "disk full"):
                with installer._recoverable_changes(self.game, {"OptiScaler.ini", "dxgi.dll"}):
                    ini = installer.IniFile(self.game / "OptiScaler.ini")
                    ini.set("User", "x", "2")
                    ini.save()
                    if edited:
                        self.edit()
                    raise OSError(28, "disk full")
            after = tree(self.game)
            self.assertEqual(self.recovered("OptiScaler.ini"), [self.EDIT] if edited else [])
            self.assertEqual({k: v for k, v in after.items() if not k.startswith(recovery.KEPT)}, before)

    def test_settings_written_in_place_after_a_cut_are_kept_with_the_original(self):
        for existed in (True, False):
            with self.subTest(existed=existed):
                if not existed:
                    (self.game / "OptiScaler.ini").unlink()
                before = tree(self.game)
                self.assertTrue(self.cut_off(self.install, 12))
                stage, = recovery.pending(self.game)
                if existed:
                    self.assertFalse((stage / "old/OptiScaler.ini").samefile(self.game / "OptiScaler.ini"))
                (self.game / "OptiScaler.ini").write_bytes(self.EDIT)
                for _ in range(3):
                    recovery.recover(self.game)
                self.assertEqual(self.recovered("OptiScaler.ini"), [GAME["OptiScaler.ini"]] if existed else [])
                self.assertEditKept(before, existed)
                shutil.rmtree(self.game / recovery.KEPT, ignore_errors=True)

    def test_every_edited_settings_case_also_holds_for_writing_in_place(self):
        names = [n for n in dir(self) if n.startswith("test_") and "settings" in n
                 and ("edited" in n or "created" in n or "nested" in n or "proof" in n)]
        names.remove(self._testMethodName)
        self.assertGreater(len(names), 8)
        for name in names:
            case = type(self)(name)
            case.direct = True
            result = unittest.TestResult()
            case.run(result)
            with self.subTest(name=name):
                self.assertEqual([text for _, text in result.errors + result.failures], [])
                self.assertEqual(result.testsRun, 1)

    def test_settings_written_in_place_while_preparing_keep_the_original(self):
        """Cut before there is a record: nothing of the operation is in the game yet."""
        before, paths = tree(self.game), {"OptiScaler.ini", "Licenses"}
        for edit in (b"[User]\nx=1\nAfterCrash=98765\n", self.EDIT, b"[User]\n", None):
            with self.subTest(edit=edit):
                def operation():
                    with patch.object(recovery, "_save", lambda *a: vanish()), \
                            installer._recoverable_changes(self.game, paths):
                        pass
                self.assertTrue(self.cut_off(operation, 1000))
                if edit is not None:
                    (self.game / "OptiScaler.ini").write_bytes(edit)
                    (self.game / "Licenses/game.txt").write_bytes(edit)
                for _ in range(3):
                    recovery.recover(self.game)
                self.assertEqual(self.stages(), [])
                after = tree(self.game)
                if edit is None:
                    self.assertEqual(after, before)
                    continue
                self.assertEqual(after["OptiScaler.ini"], edit)
                self.assertEqual(self.recovered("OptiScaler.ini"), [before["OptiScaler.ini"]])
                self.assertEqual(self.recovered("Licenses/game.txt"), [before["Licenses/game.txt"]])
                shutil.rmtree(self.game / recovery.KEPT)
                for name in ("OptiScaler.ini", "Licenses/game.txt"):
                    (self.game / name).write_bytes(before[name])

    def test_copy_cut_or_failed_half_way_is_never_used_as_a_backup(self):
        before = tree(self.game)
        copy = shutil.copyfileobj

        def half(source, destination, *args):
            destination.write(source.read(5))
            destination.flush()
            if cut:
                vanish()
            raise OSError(28, "disk full")
        for paths in ({"OptiScaler.ini"}, {"Licenses"}):
            for cut in (True, False):
                with self.subTest(paths=paths, cut=cut):
                    def operation():
                        with patch.object(shutil, "copyfileobj", half), installer._recoverable_changes(self.game, paths):
                            raise AssertionError("must not start")
                    if cut:
                        self.assertTrue(self.cut_off(operation, 1000))
                        name = "OptiScaler.ini" if "OptiScaler.ini" in paths else "Licenses/game.txt"
                        stage, = self.stages()
                        self.assertFalse((stage / "old" / name).exists())
                        (self.game / name).write_bytes(self.EDIT)
                        recovery.recover(self.game)
                        self.assertEqual(tree(self.game), {**before, name: self.EDIT})
                        (self.game / name).write_bytes(before[name])
                    else:
                        with self.assertRaisesRegex(OSError, "disk full"):
                            operation()
                        self.assertEqual(tree(self.game), before)
        self.assertIs(shutil.copyfileobj, copy)

    def test_settings_saved_while_they_are_copied_stop_the_operation(self):
        path = self.game / "OptiScaler.ini"
        copy = shutil.copyfileobj

        def changing(source, destination, *args):
            copy(source, destination)
            path.write_bytes(self.EDIT)
        with patch.object(shutil, "copyfileobj", changing), self.assertRaises(ValueError):
            with installer._recoverable_changes(self.game, {"OptiScaler.ini"}):
                self.fail("must not start")
        self.assertEqual(path.read_bytes(), self.EDIT)
        self.assertEqual(self.stages(), [])
        self.assertEqual(self.recovered("OptiScaler.ini"), [])

    def test_settings_written_by_the_game_itself_keep_their_owner_and_mode(self):
        path = self.game / "OptiScaler.ini"
        path.chmod(0o664)
        os.utime(path, ns=(10**18, 10**18))
        info = path.stat()
        self.assertTrue(self.cut_off(self.install, 12))
        recovery.recover(self.game)
        now = path.stat()
        self.assertEqual([now.st_mode, now.st_uid, now.st_gid, now.st_mtime_ns],
                         [info.st_mode, info.st_uid, info.st_gid, info.st_mtime_ns])

    def test_undeletable_file_is_retried_later(self):
        stage = self.leave_finished_stage()
        unlink = Path.unlink

        def busy(path, *args, **kwargs):
            if path.name == "dxgi.dll":
                raise PermissionError("in use")
            return unlink(path, *args, **kwargs)
        before = (self.game / "dxgi.dll").read_bytes()
        with patch.object(Path, "unlink", busy):
            recovery.recover(self.game)
        self.assertEqual(recovery.pending(self.game), [stage])
        self.assertFalse((self.game / recovery.KEPT).exists())
        recovery.recover(self.game)
        self.assertEqual(self.stages(), [])
        self.assertEqual((self.game / "dxgi.dll").read_bytes(), before)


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
