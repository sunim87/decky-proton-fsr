"""Only verified OptiScaler version-switch archives may be individually deleted."""
import json
import os
import stat
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1] / "opti"
sys.path.insert(0, str(ROOT / "py_modules"))
from optiscaler import backups, installer, nightly
sys.path.pop(0)

VERSION = "10.0.1-pre1_20261228_43c528c9"


class BackupTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.game = self.root / "game"
        self.game.mkdir()
        self.stable, self.nightly = self.root / "stable", self.root / "nightly"
        for folder in (self.stable, self.nightly):
            folder.mkdir()
            (folder / "OptiScaler.dll").write_bytes(b"OptiScaler")
            (folder / installer.INI_NAME).write_bytes(b"[FSR]\nUpscalerIndex=auto\n")
        for filename in nightly.LIBRARIES:
            path = self.nightly / filename
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(b"MZ " + filename.encode())
        (self.game / "dxgi.dll").write_bytes(b"original")
        installer.install(self.game, self.stable, "dxgi.dll")
        installer.install(self.game, self.nightly, "dxgi.dll", version=VERSION)
        self.first = next(self.game.glob("decky-before-v10-*.zip"))

    def test_real_switches_keep_stash_and_all_other_files(self):
        installer.install(self.game, self.stable, "dxgi.dll")
        newer, older = backups.list_backups(str(self.game))
        self.assertEqual([VERSION, "0.9.5"], [newer["version"], older["version"]])
        self.assertEqual(self.first.name, older["name"])
        self.assertEqual(self.first.stat().st_size, older["size"])
        self.assertEqual(set(older), {"name", "size", "revision", "version"})
        before = {p: p.read_bytes() for p in self.game.rglob("*") if p.is_file() and p != self.first}
        backups.delete_backup(self.game, older["name"], older["revision"])
        self.assertEqual(before, {p: p.read_bytes() for p in self.game.rglob("*") if p.is_file()})
        self.assertEqual([newer], backups.list_backups(self.game))
        installer.uninstall(self.game)
        self.assertEqual(b"original", (self.game / "dxgi.dll").read_bytes())
        self.assertEqual([newer], backups.list_backups(self.game))

    def test_legacy_folder_inventory_and_unrelated_mod(self):
        member = "D3D12_Optiscaler/D3D12Core.dll"
        (self.stable / member).parent.mkdir()
        (self.stable / member).write_bytes(b"legacy")
        installer.install(self.game, self.stable, "dxgi.dll")
        # Earlier 0.9.5 tracking only listed the directory, not its members.
        manifest = installer.read_manifest(self.game)
        manifest["files"].remove(member)
        installer._write_manifest(self.game, manifest)
        other = self.game / "D3D12_Optiscaler/my-mod.ini"
        other.write_bytes(b"keep")
        installer.install(self.game, self.nightly, "dxgi.dll", version=VERSION)
        newest = backups.list_backups(self.game)[0]
        self.assertEqual("0.9.5", newest["version"])
        self.assertNotEqual(self.first.name, newest["name"])
        with zipfile.ZipFile(self.game / newest["name"]) as z:
            self.assertEqual(b"legacy", z.read(member))
            self.assertNotIn(other.relative_to(self.game).as_posix(), z.namelist())
        self.assertFalse((self.game / member).exists())
        self.assertEqual(b"keep", other.read_bytes())

    def test_switch_preserves_data_with_pre_zip_timestamps(self):
        dll = nightly.LIBRARIES[0]
        content = (self.game / dll).read_bytes()
        os.utime(self.game / dll, (0, 0))
        installer.install(self.game, self.stable, "dxgi.dll")
        newest = backups.list_backups(self.game)[0]
        self.assertEqual(VERSION, newest["version"])
        with zipfile.ZipFile(self.game / newest["name"]) as z:
            self.assertEqual(content, z.read(dll))
            self.assertEqual(1980, z.getinfo(dll).date_time[0])

    def test_switch_from_legacy_manifest_with_verified_omitted_proxy(self):
        installer.install(self.game, self.stable, "dxgi.dll")
        manifest = installer.read_manifest(self.game)
        manifest["files"].remove("dxgi.dll")
        installer._write_manifest(self.game, manifest)
        original = (self.game / installer.MANIFEST_NAME).read_bytes()
        installer.install(self.game, self.nightly, "dxgi.dll", version=VERSION)
        items = backups.list_backups(self.game)
        self.assertEqual(3, len(items))
        with zipfile.ZipFile(self.game / items[0]["name"]) as z:
            self.assertEqual(original, z.read(installer.MANIFEST_NAME))
            self.assertEqual(b"OptiScaler", z.read("dxgi.dll"))

    def test_reject_stale_copy_bad_names_running_and_traversal(self):
        item, = backups.list_backups(self.game)
        revision = item["revision"]
        for name in (None, "other.zip", "../" + self.first.name, ".\\" + self.first.name,
                     str(self.first), self.first.name + "\0", installer.MANIFEST_NAME):
            with self.subTest(name=name), self.assertRaises(ValueError):
                backups.delete_backup(self.game, name, revision)
        with self.assertRaises(ValueError):
            backups.delete_backup(self.game / ".." / "game", self.first.name, revision)
        with patch.object(installer.live, "status", return_value={"attached": True}):
            with self.assertRaisesRegex(RuntimeError, backups.RUNNING):
                backups.delete_backup(self.game, self.first.name, revision)
        replacement = self.root / "replacement"
        replacement.write_bytes(self.first.read_bytes())
        os.replace(replacement, self.first)
        with self.assertRaises(ValueError):
            backups.delete_backup(self.game, self.first.name, revision)
        self.assertTrue(self.first.exists())

    def test_ignore_unrelated_duplicate_and_unsafe_archives(self):
        valid, = backups.list_backups(self.game)
        with zipfile.ZipFile(self.first) as z:
            manifest = json.loads(z.read(installer.MANIFEST_NAME))
        for name in ("decky-before-v15-1720000000000000000.zip", "decky-before-v10-other.zip", "my.zip"):
            (self.game / name).write_bytes(self.first.read_bytes())
        (self.game / "decky-before-v10-1700000000000000000.zip").write_bytes(b"broken")
        for index, (entry, change) in enumerate([
            ("dxgi.dll", {"plugin": "other"}), ("dxgi.dll", {"optiscaler_version": ""}),
            ("extra.dll", {}), ("../dxgi.dll", {"files": ["dxgi.dll", "../dxgi.dll"]}),
            ("dxgi.dll", {"files": ["dxgi.dll", "dxgi.dll"]}),
            ("dxgi.dll", {"files": [[]]}), ("dxgi.dll", {"unused": "X" * 1100000}),
        ]):
            path = self.game / f"decky-before-v10-171000000000000000{index}.zip"
            with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
                z.writestr(entry, b"dll")
                z.writestr(installer.MANIFEST_NAME, json.dumps(dict(manifest, **change)))
            with self.assertRaises(ValueError):
                backups.delete_backup(self.game, path.name, valid["revision"])
            self.assertTrue(path.exists())
        self.assertEqual([valid], backups.list_backups(self.game))

    def test_links_rejected_at_list_and_delete(self):
        item, = backups.list_backups(self.game)
        if os.name == "nt":
            # The Windows test sandbox cannot create links. Emulate only
            # their lstat attributes, and verify that neither can be opened.
            original = os.lstat
            for mode, nlink in ((stat.S_IFREG, 2), (stat.S_IFLNK, 1)):
                def linked(path, **kw):
                    info = original(path, **kw)
                    if Path(path) != self.first:
                        return info
                    return os.stat_result((mode, info.st_ino, info.st_dev, nlink, *info[4:]))

                with patch.object(os, "lstat", side_effect=linked), patch.object(os, "open") as opened:
                    self.assertEqual([], backups.list_backups(self.game))
                    with self.assertRaises(ValueError):
                        backups.delete_backup(self.game, self.first.name, item["revision"])
                    opened.assert_not_called()
            return
        outside = self.root / "other"
        os.link(self.first, outside)
        for kind in ("hardlink", "symlink"):
            if kind == "symlink":
                self.first.unlink()
                self.first.symlink_to(outside)
            self.assertEqual([], backups.list_backups(self.game))
            with self.assertRaises(ValueError):
                backups.delete_backup(self.game, self.first.name, item["revision"])
            self.assertTrue(outside.exists())
        alias = self.root / "alias"
        alias.symlink_to(self.game, target_is_directory=True)
        with self.assertRaises(ValueError):
            backups.list_backups(alias)

    def test_swap_during_stopped_check(self):
        item, = backups.list_backups(self.game)

        def swap(*args):
            self.first.write_bytes(b"unrelated")

        with patch.object(installer, "require_game_stopped", side_effect=swap), self.assertRaises(ValueError):
            backups.delete_backup(self.game, self.first.name, item["revision"])
        self.assertEqual(b"unrelated", self.first.read_bytes())

    def test_rewritten_zip_with_same_size_and_mtime_requires_new_confirmation(self):
        item, = backups.list_backups(self.game)
        before = self.first.stat()
        with zipfile.ZipFile(self.first) as z:
            entries = [(entry, z.read(entry)) for entry in z.infolist()]
        with zipfile.ZipFile(self.first, "w", zipfile.ZIP_DEFLATED, compresslevel=1) as z:
            for entry, data in entries:
                if entry.filename == "dxgi.dll":
                    data = b"OptiScaLer"
                z.writestr(entry, data, compresslevel=1)
        os.utime(self.first, ns=(before.st_atime_ns, before.st_mtime_ns))
        latest, = backups.list_backups(self.game)
        self.assertEqual(item["size"], latest["size"])
        self.assertNotEqual(item["revision"], latest["revision"])
        with self.assertRaises(ValueError):
            backups.delete_backup(self.game, item["name"], item["revision"])
        self.assertTrue(self.first.exists())


if __name__ == "__main__":
    unittest.main()
