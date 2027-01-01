import hashlib
import json
import os
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import test_eclipse as fixtures
from eclipse_mod import eclipse


class ArchiveLabelTests(unittest.TestCase):
    def setUp(self):
        fixture = fixtures.ManagerTests()
        fixture.setUp()
        self.addCleanup(fixture.tearDown)
        self.manager = fixture.manager
        self.recipe = self.manager.recipes["test"]
        self.recipe.update(sha256=hashlib.sha256(b"archive").hexdigest(), size=7, version="1.2")
        self.ready = self.manager.runtime / (self.recipe["sha256"] + ".ready")
        self.info = self.ready.with_suffix(".ready.json")

    def download(self):
        pool = self.manager.downloads
        with patch("eclipse_mod.downloads.threading.Thread.start", lambda thread: thread.run()):
            self.assertTrue(pool.start("test", "123")["ok"])
        self.assertEqual(pool.jobs["123"]["worker"].status()["phase"], "done")

    def retire(self):
        self.manager.recipes = {"test":dict(self.recipe, version="2", sha256="0"*64, extras=[])}
        return self.manager.downloads.old_downloads()["items"]

    def test_new_download_labels_main_and_extra_survive_restart_and_delete_individually(self):
        extra = dict(url="https://file.steamdeckbase.org/textures.rar", size=4,
                     sha256=hashlib.sha256(b"more").hexdigest())
        self.recipe["extras"] = [extra]
        self.manager.download = lambda a,p: p.write_bytes(b"more" if a is extra else b"archive")
        self.download()
        m = self.manager
        self.manager = eclipse.EclipseManager(m.plugin, m.settings, m.runtime, m.home)
        main, textures = self.retire()
        self.assertEqual((main["name"], main["version"]), ("Test", "1.2"))
        self.assertEqual((textures["name"], textures["version"]), ("Test · textures.rar", "1.2"))
        self.assertTrue(self.manager.downloads.delete_old_download(main["revision"])["ok"])
        self.assertFalse(self.info.exists())
        self.assertEqual(self.manager.downloads.old_downloads()["items"], [textures])

    def test_backfill_prior_to_recipe_update_does_not_guess_shared_owners(self):
        self.ready.write_bytes(b"archive")
        new = dict(self.recipe, version="2", sha256="0"*64)
        catalog = [{"slug":"test", "modFileUrl":new["url"], "title":"New title"}]
        with patch.object(eclipse, "fetch_json", side_effect=[{"test":new}, catalog]):
            self.manager.catalog(True)
        item, = self.manager.downloads.old_downloads()["items"]
        self.assertEqual((item["name"], item["version"]), ("Test", "1.2"))
        self.info.unlink()
        self.manager.recipes = {"test":self.recipe, "second":self.recipe}
        self.manager.downloads.remember_before_refresh()
        self.assertFalse(self.info.exists())

    def test_broken_metadata_and_changed_confirmations(self):
        self.download()
        self.assertFalse(self.manager.downloads.old_downloads()["items"])
        item, = self.retire()
        record = json.loads(self.info.read_text(encoding="utf8"))
        for invalid in ["!", "[]", "X"*4097, json.dumps(dict(record, hash="other")),
                        json.dumps(dict(record, file=[])), json.dumps(dict(record, name=["../../file"]))]:
            self.info.write_text(invalid, encoding="utf8")
            fallback, = self.retire()
            self.assertEqual(fallback["name"], self.ready.name)
            self.assertFalse(self.manager.downloads.delete_old_download(item["revision"])["ok"])
        self.assertTrue(self.manager.downloads.delete_old_download(fallback["revision"])["ok"])
        self.assertTrue(self.info.exists())

    def test_optional_write_failure_does_not_fail_download(self):
        self.info.mkdir()
        self.download()
        item, = self.retire()
        self.assertEqual(item["name"], self.ready.name)
        self.assertTrue(self.manager.downloads.delete_old_download(item["revision"])["ok"])
        self.assertTrue(self.info.is_dir())

    def test_downloading_again_after_manual_removal_replaces_only_our_label(self):
        self.download()
        self.ready.unlink()
        def download(asset, path):
            path.write_bytes(b"archive")
            os.utime(path, (1451606400, 1451606400))
        self.manager.download = download
        self.recipe["version"] = "1.3"
        self.download()
        item, = self.retire()
        self.assertEqual((item["name"], item["version"]), ("Test", "1.3"))

    def test_uninstalled_game_shows_label_and_cleanup_keeps_linked_sidecar(self):
        self.download()
        (self.manager.home / ".local/share/Steam/steamapps/appmanifest_123.acf").unlink()
        item, = self.manager.downloads.old_downloads()["items"]
        self.assertEqual((item["name"], item["version"], item["reason"]), ("Test", "1.2", "uninstalled"))
        linked = SimpleNamespace(st_mode=self.info.stat().st_mode, st_nlink=2)
        lstat = Path.lstat
        with patch.object(Path, "lstat", lambda p: linked if p == self.info else lstat(p)):
            fallback, = self.retire()
            self.assertEqual(fallback["name"], self.ready.name)
            self.assertTrue(self.manager.downloads.delete_old_download(fallback["revision"])["ok"])
        self.assertTrue(self.info.exists())

    def test_failed_install_keeps_label_until_archive_consumed(self):
        m = self.manager
        with patch.object(m, "extract", side_effect=OSError("full")):
            self.assertFalse(m.apply("test", "123")["ok"])
        self.assertTrue(self.info.exists())
        m.download = eclipse.EclipseManager.download.__get__(m)
        self.assertTrue(m.apply("test", "123")["ok"])
        self.assertFalse(self.ready.exists())
        self.assertFalse(self.info.exists())
