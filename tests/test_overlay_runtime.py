"""SteamOS Game Mode session discovery using temporary procfs and runtime trees."""

import os
from pathlib import Path
import stat
import tempfile
import unittest
from unittest.mock import patch

from test_backend import deny_path, main, put


class OverlayRuntimeTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        home = Path(temp.name).resolve()
        self.proc = home / "proc"
        self.proc.mkdir()
        self.users = home / "run/user"
        self.uid = home.stat().st_uid
        self.runtime = self.users / str(self.uid)
        self.path = self.config("a")
        for name, value in (("_OVERLAY_PROC", self.proc), ("_OVERLAY_USERS", self.users), ("_home", lambda: home)):
            mocked = patch.object(main, name, value)
            mocked.start()
            self.addCleanup(mocked.stop)

    def config(self, session):
        return put(self.runtime / f"gamescope.{session}/mangohud.config", b"no_display\n")

    def process(self, pid, name, path, flag=None):
        proc = self.proc / str(pid)
        put(proc / "comm", name.encode() + b"\n")
        env = b"MANGOHUD_CONFIGFILE=" + os.fsencode(path) + b"\0"
        if flag is not None:
            env += b"STEAM_USE_MANGOAPP=" + str(flag).encode() + b"\0"
        return put(proc / "environ", env)

    def file_info(self, target, field, value):
        original = Path.stat

        def check(path, *args, **kwargs):
            info = original(path, *args, **kwargs)
            if path != target:
                return info
            fields = list(info)
            fields[field] = value
            return os.stat_result(fields)

        # Python 3.14 delegates Path.lstat directly to os.lstat.
        def check_link(path):
            return check(path, follow_symlinks=False)

        return patch.multiple(Path, stat=check, lstat=check_link)

    def test_hidden_mangoapp_uses_game_mode_steam(self):
        self.process(10, "steam", self.path, 1)
        self.assertEqual(main._overlay_path(), self.path)

    def test_gamescope_builtin_temp_file_with_or_without_visible_mangoapp(self):
        path = put(self.runtime / "gamescope-mangoapp-XX23Ab9z", b"no_display\0")
        self.assertIsNone(main._overlay_path())
        self.process(10, "steam", path, 1)
        self.assertEqual(main._overlay_path(), path)
        self.process(11, "mangoapp", path)
        self.assertEqual(main._overlay_path(), path)
        hud = main.Overlay()
        hud.enabled = True
        hud.configs[4] = "fps\n"
        hud.update()
        self.assertEqual(hud.waiting, "initial")
        self.assertEqual(path.read_bytes(), b"no_display\0")
        raw = main.STEAM_CONFIG[4][-1].encode()
        path.write_bytes(raw)
        hud.update()
        self.assertEqual(hud.level, 4)
        self.assertNotEqual(path.read_bytes(), raw)
        hud.update(restore=True)
        self.assertEqual(path.read_bytes(), raw)

    def test_reject_other_gamescope_temp_files_and_suffixes(self):
        for name in ("gamescope-limiter-XX23Ab9z", "gamescope-mangoapp-XX23Ab9z.bak",
                     "gamescope-mangoapp-x", "gamescope-mangoapp-XX23.b9z", "gamescope-temp-XX23Ab9z"):
            self.process(10, "mangoapp", put(self.runtime / name, b"no_display"))
            self.assertIsNone(main._overlay_path())
        path = put(self.users / str(self.uid + 1) / "gamescope-mangoapp-XX23Ab9z", b"no_display")
        self.process(10, "mangoapp", path)
        self.assertIsNone(main._overlay_path())

    def test_unreadable_mangoapp_environment_can_recover_via_steam(self):
        env = self.process(10, "mangoapp", self.path)
        self.process(11, "steam", self.path, 1)
        with deny_path("read_bytes", env):
            self.assertEqual(main._overlay_path(), self.path)

    def test_multiple_connectors_share_one_path(self):
        self.process(10, "mangoapp", self.path)
        self.process(11, "mangoapp", self.path)
        self.assertEqual(main._overlay_path(), self.path)

    def test_active_config_survives_hidden_connector_then_restores_on_switch(self):
        original = main.STEAM_CONFIG[2][-1].encode()
        self.path.write_bytes(original)
        self.process(10, "steam", self.path, 1)
        connector = self.process(11, "mangoapp", self.path)
        hud = main.Overlay()
        hud.enabled = True
        hud.configs[2] = "fps"
        hud.update()
        applied = self.path.read_bytes()
        self.assertNotEqual(applied, original)
        connector.with_name("comm").unlink()
        hud.probe()
        self.assertEqual(hud.path, self.path)
        self.assertEqual(self.path.read_bytes(), applied)
        second = self.config("next")
        self.process(10, "steam", second, 1)
        hud.probe()
        self.assertEqual(hud.path, second)
        self.assertEqual(self.path.read_bytes(), original)
        self.assertEqual(second.read_bytes(), b"no_display\n")

    def test_switch_waits_for_a_unique_steam_session(self):
        second = self.config("b")
        self.process(10, "mangoapp", self.path)
        self.process(11, "mangoapp", second)
        self.assertIsNone(main._overlay_path())
        self.process(12, "steam", second, 1)
        self.assertEqual(main._overlay_path(), second)
        self.process(13, "steam", self.path, 1)
        self.assertIsNone(main._overlay_path())

    def test_edit_between_periodic_probes_does_not_write_to_departed_session(self):
        original = main.STEAM_CONFIG[2][-1].encode()
        self.path.write_bytes(original)
        self.process(10, "steam", self.path, 1)
        hud = main.Overlay()
        hud.enabled = True
        hud.configs[2] = "fps"
        hud.update()
        self.assertNotEqual(self.path.read_bytes(), original)
        second = self.config("b")
        self.process(10, "steam", second, 1)
        hud.configs[2] = "cpu_stats"
        hud.update()
        self.assertEqual(self.path.read_bytes(), original)
        self.assertEqual(second.read_bytes(), b"no_display\n")
        self.assertEqual(hud.level, -1)
        self.assertEqual(hud.path, second)

    def test_conflicting_steam_and_mangoapp_paths_are_ignored(self):
        self.process(10, "mangoapp", self.path)
        self.process(11, "steam", self.config("other"), 1)
        self.assertIsNone(main._overlay_path())

    def test_no_guess_from_stale_files_desktop_or_game_processes(self):
        self.process(10, "steam", self.path)
        self.process(11, "steam", self.path, 0)
        self.process(12, "game", self.path, 1)
        self.process("self", "mangoapp", self.path)
        self.assertIsNone(main._overlay_path())

    def test_proc_unavailable_then_reconnected(self):
        self.process(10, "mangoapp", self.path)
        with deny_path("iterdir", self.proc):
            self.assertIsNone(main._overlay_path())
        self.assertEqual(main._overlay_path(), self.path)

    def test_steam_fallback_never_selects_an_unrelated_file(self):
        for path in [self.users / str(self.uid + 1) / "gamescope.a/mangohud.config",
                     self.runtime / "unrelated/mangohud.config",
                     self.runtime / "gamescope.a/custom.conf",
                     self.runtime / "gamescope.a/nested/mangohud.config"]:
            with self.subTest(path=path):
                put(path, b"no_display")
                self.process(10, "steam", path, 1)
                self.assertIsNone(main._overlay_path())

    def test_no_linked_config_for_either_source(self):
        for name in ("steam", "mangoapp"):
            with self.subTest(name=name):
                self.process(10, name, self.path, 1)
                self.assertEqual(main._overlay_path(), self.path)
                with self.file_info(self.path, stat.ST_NLINK, 2):
                    self.assertIsNone(main._overlay_path())
                with patch.object(Path, "resolve", return_value=self.runtime / "alias"):
                    self.assertIsNone(main._overlay_path())

    def test_rejects_foreign_process_directory_or_config(self):
        proc = self.process(10, "steam", self.path, 1).parent
        for foreign in (proc, self.path.parent, self.path):
            with self.subTest(foreign=foreign), self.file_info(foreign, stat.ST_UID, self.uid + 1):
                self.assertIsNone(main._overlay_path())
