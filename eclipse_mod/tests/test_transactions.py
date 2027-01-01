from contextlib import contextmanager
import json
import unittest
from unittest.mock import patch

from eclipse_mod import operations
import test_eclipse as fixtures


class TransactionTests(unittest.TestCase):
    def setUp(self):
        fixture = fixtures.ManagerTests()
        fixture.setUp()
        self.addCleanup(fixture.tearDown)
        self.root, self.manager = fixture.root, fixture.manager
        self.recipe = self.manager.recipes['test']
        self.exe = self.root / 'game.exe'
        self.manifest = self.root.parents[1] / 'appmanifest_123.acf'
        self.journal = self.manager.journal('123')
        self.backup = self.journal.parent / 'original/game/game.exe'

    def test_failed_attempts_are_distinct_and_polling_does_not_change_the_event(self):
        for phase in ('error', 'cancelled'):
            self.manager.update(phase, 'same', 0, '123')
            first = self.manager.downloads.status()['failure_event']
            self.assertEqual(first, self.manager.status()['failure_event'])
            self.manager.update(phase, 'same', 0, '123')
            self.assertNotEqual(first, self.manager.downloads.status()['failure_event'])
            self.manager.update('prepare', 'retry', 0, '123')
            self.assertNotIn('failure_event', self.manager.status())

    def test_fix5_cancelled_foreground_has_no_error_or_rollback(self):
        from eclipse_mod.transfer import Cancelled
        with patch.object(self.manager, "download", side_effect=Cancelled("다운로드를 취소했습니다.")):
            result = self.manager.apply("test", "123")
        self.assertFalse(result["ok"])
        self.assertEqual(self.manager.status()["phase"], "cancelled")
        self.assertEqual(self.exe.read_bytes(), b"ORIGINAL")
        self.assertFalse(self.journal.exists())
        self.assertIsNone(self.manager.downloads.foreground)

    def test_opti_collision_checks_real_destination(self):
        (self.root / ".decky-optiscaler.json").write_text(json.dumps({"files":["bin/DXGI.dll"]}))
        plans={1:dict(scope="game",target=self.root / "bin/dxgi.dll")}
        with self.assertRaisesRegex(ValueError,"OptiScaler"):
            operations.check_opti_files(self.root,plans)
        plans[1]["target"]=self.root / "other/dxgi.dll"
        operations.check_opti_files(self.root,plans)

    def test_opti_manifest_added_during_download_blocks_commit(self):
        def download(recipe, target):
            target.write_bytes(b"archive")
            (self.root / ".decky-optiscaler.json").write_text(json.dumps({"files":["mods/new.pak"]}))
        self.manager.download = download
        result = self.manager.apply("test", "123")
        self.assertFalse(result["ok"])
        self.assertEqual(self.exe.read_bytes(), b"ORIGINAL")
        self.assertFalse(self.journal.exists())
        self.assertFalse(self.backup.exists())

    def test_opti_record_with_missing_file_list_cannot_establish_ownership(self):
        manifest = self.root / ".decky-optiscaler.json"
        for invalid in ({}, {"files": "game.exe"}, {"files":[None]}, []):
            with self.subTest(invalid=invalid):
                manifest.write_text(json.dumps(invalid))
                with self.assertRaisesRegex(ValueError, "OptiScaler"):
                    operations.check_opti_files(self.root, {1:dict(scope="game",target=self.exe)})

    def test_ready_archive_not_counted_twice_in_free_space(self):
        from types import SimpleNamespace
        from eclipse_mod.eclipse import EclipseManager
        import hashlib
        m=self.manager
        data=b"verified"*4096
        self.recipe.update(size=len(data),unpacked_size=1024,sha256=hashlib.sha256(data).hexdigest())
        ready=m.runtime/(self.recipe["sha256"]+".ready")
        ready.write_bytes(data)
        m.download=EclipseManager.download.__get__(m)
        with patch.object(operations.shutil,"disk_usage",return_value=SimpleNamespace(free=64*1024**2+4096)), \
             patch("eclipse_mod.eclipse.open_url",side_effect=AssertionError("unexpected download")):
            result=m.apply("test","123")
            self.assertTrue(result["ok"],result)
            self.assertTrue(m.restore("123")["ok"])

    def test_space_estimate_uses_peak_and_excludes_reserved_bytes_without_writing(self):
        from types import SimpleNamespace
        m = self.manager
        self.recipe.update(size=100, unpacked_size=250)
        m.downloads.jobs["99"] = dict(finished=False, budget=120)
        m.downloads.jobs["88"] = dict(finished=True, budget=990)
        m.downloads.install_budget = 30
        margin = 64 * 1024**2
        with patch("shutil.disk_usage", return_value=SimpleNamespace(free=margin+700)):
            result = operations.estimate_space(m, "test", "123", "456", str(self.root))
        self.assertEqual(result["prepare"], margin+450)
        self.assertEqual(result["backup"], len(b"ORIGINAL"))
        self.assertEqual(result["reserved"], 150)
        self.assertEqual(result["volumes"], [dict(scope="runtime", required=margin+608, free=margin+550)])
        self.assertEqual(m.downloads.install_budget, 30)
        self.assertEqual(self.exe.read_bytes(), b"ORIGINAL")
        self.assertFalse(self.journal.exists())
        self.assertFalse((m.runtime / "work").exists())

    def test_space_estimate_handles_complete_parts_ready_cache_and_separate_drive(self):
        import hashlib
        from pathlib import Path
        from types import SimpleNamespace
        m = self.manager
        data = b"large-archive" * 64
        self.recipe.update(size=len(data), sha256=hashlib.sha256(data).hexdigest(), unpacked_size=100)
        parts = m.runtime / "downloads" / self.recipe["sha256"]
        parts.mkdir(parents=True)
        (parts / "0.part").write_bytes(data)
        margin = 64 * 1024**2
        stat = Path.stat
        def separate(path, *args, **kwargs):
            st = stat(path, *args, **kwargs)
            return SimpleNamespace(st_dev=-1, st_mode=st.st_mode) if path == self.root else st
        with patch.object(Path, "stat", separate), patch("shutil.disk_usage",
                side_effect=lambda p: SimpleNamespace(free=margin+(50 if p == self.root else 5000))):
            result = operations.estimate_space(m, "test", "123", "456", str(self.root))
            self.assertEqual(result["prepare"], margin+100+len(data))
            self.assertEqual(result["volumes"][1], dict(scope="game", required=margin+100, free=margin+50))
            ready = m.runtime / (self.recipe["sha256"]+".ready")
            (parts / "0.part").rename(ready)
            cached = operations.estimate_space(m, "test", "123", "456", str(self.root))
            self.assertEqual(cached["prepare"], margin+100)
            self.assertEqual(cached["volumes"][0]["required"], margin+108)
            self.assertEqual(ready.read_bytes(), data)

    def test_space_estimate_ignores_stale_selection_or_installed_game(self):
        m = self.manager
        for slug, build, path in [("wrong","456",str(self.root)), ("test","789",str(self.root)),
                                  ("test","456",str(self.root.parent))]:
            self.assertIsNone(operations.estimate_space(m, slug, "123", build, path))
        self.assertTrue(m.apply("test","123")["ok"])
        self.assertIsNone(operations.estimate_space(m, "test", "123", "456", str(self.root)))

    def test_failed_extraction_keeps_verified_archive_for_retry(self):
        import hashlib
        from eclipse_mod.eclipse import EclipseManager
        m = self.manager
        data = b"verified archive"
        recipe = m.recipes["test"]
        recipe.update(size=len(data), sha256=hashlib.sha256(data).hexdigest())
        ready = m.runtime / (recipe["sha256"] + ".ready")
        ready.write_bytes(data)
        m.download = EclipseManager.download.__get__(m)
        with patch.object(m, "extract", side_effect=OSError("disk full")):
            self.assertFalse(m.apply("test","123")["ok"])
        self.assertEqual(ready.read_bytes(),data)
        self.assertEqual(m.downloads.download_files("test","123")["size"], len(data))
        self.assertEqual(self.exe.read_bytes(),b"ORIGINAL")
        with patch("eclipse_mod.eclipse.open_url",side_effect=AssertionError("unexpected download")):
            self.assertTrue(m.apply("test","123")["ok"])
        self.assertFalse(ready.exists())
        self.assertTrue(m.restore("123")["ok"])
        self.assertEqual(self.exe.read_bytes(),b"ORIGINAL")

    def cache_asset(self, asset, body):
        import hashlib
        asset.update(size=len(body), sha256=hashlib.sha256(body).hexdigest())
        path = self.manager.runtime / (asset["sha256"] + ".ready")
        path.write_bytes(body)
        return path

    def test_cleanup_only_verified_ready_files_keeps_install_parts_and_recovery(self):
        m = self.manager
        pool = m.downloads
        self.assertTrue(m.apply("test", "123")["ok"])
        before = {p: p.read_bytes() for p in [self.exe, self.journal, self.backup]}
        extra = {}
        self.recipe["extras"] = [extra]
        ready = self.cache_asset(self.recipe, b"main")
        second = self.cache_asset(extra, b"additional")
        part = m.runtime / "downloads" / self.recipe["sha256"] / "0.part"
        part.parent.mkdir(parents=True)
        part.write_bytes(b"unfinished")
        pool.jobs["123"] = dict(slug="test", finished=True, worker=m)
        self.assertEqual(pool.status()["cached"], ["test"])
        info = pool.download_files("test", "123")
        self.assertEqual((info["size"], info["count"], info["shared"], info["busy"]), (14,2,0,False))
        self.assertEqual(pool.delete_download("test", "123", info["revision"]), {"ok":True,"size":14})
        self.assertFalse(ready.exists() or second.exists())
        self.assertEqual(pool.status()["cached"], [])
        self.assertEqual(pool.status()["jobs"], [])
        self.assertEqual(part.read_bytes(), b"unfinished")
        self.assertEqual(before, {p:p.read_bytes() for p in before})
        self.assertTrue(m.restore("123")["ok"])

    def test_cleanup_after_partial_delete_offers_only_the_remaining_file(self):
        from pathlib import Path
        m = self.manager
        pool = m.downloads
        extra = {}
        self.recipe["extras"] = [extra]
        ready = self.cache_asset(self.recipe, b"main")
        other = self.cache_asset(extra, b"extra")
        pool.jobs["123"] = dict(slug="test", finished=True, worker=m)
        token = pool.download_files("test", "123")["revision"]
        unlink = Path.unlink
        def interrupted(p):
            if p == other:
                raise PermissionError()
            unlink(p)
        with patch.object(Path, "unlink", interrupted):
            self.assertFalse(pool.delete_download("test", "123", token)["ok"])
        self.assertFalse(ready.exists())
        self.assertFalse(pool.status()["jobs"])
        self.assertEqual(other.read_bytes(), b"extra")
        self.assertFalse(pool.delete_download("test", "123", token)["ok"])
        remaining = pool.download_files("test", "123")
        self.assertEqual(remaining["size"], 5)
        self.assertTrue(pool.delete_download("test", "123", remaining["revision"])["ok"])

    def test_cleanup_protects_shared_archives_and_other_shortcuts(self):
        m = self.manager
        pool = m.downloads
        extra = {}
        self.recipe["extras"] = [extra]
        ready = self.cache_asset(self.recipe,b"main")
        other = self.cache_asset(extra,b"shared")
        info = pool.download_files("test","123")
        m.recipes["other"] = dict(extra, appid="999")
        self.assertFalse(pool.delete_download("test","123",info["revision"])["ok"])
        info = pool.download_files("test","123")
        self.assertEqual((info["size"], info["shared"]), (4,6))
        with patch.object(m, "games", return_value=m.games()+[dict(appid="42", mod_slug="test")]):
            self.assertEqual(pool.download_files("test","123")["shared"], 10)
            self.assertFalse(pool.delete_download("test","123",info["revision"])["ok"])
        self.assertTrue(pool.delete_download("test","123",info["revision"])["ok"])
        self.assertFalse(ready.exists())
        self.assertEqual(other.read_bytes(),b"shared")
        self.assertEqual(pool.download_files("test","123")["size"],0)

    def test_cleanup_rejects_stale_or_invalid_targets_and_links(self):
        import stat
        from pathlib import Path
        from types import SimpleNamespace
        pool = self.manager.downloads
        ready = self.cache_asset(self.recipe,b"main")
        old = pool.download_files("test","123")["revision"]
        other = self.root / "backup"
        ready.rename(other)
        ready.write_bytes(b"main")
        self.assertFalse(pool.delete_download("test","123",old)["ok"])
        token = pool.download_files("test","123")["revision"]
        for args in [("test","999",token), ("../test","123",token), ("test","123",None)]:
            self.assertFalse(pool.delete_download(*args)["ok"])
        ready.write_bytes(b"bad!")
        self.assertIsNone(pool.download_files("test","123"))
        ready.write_bytes(b"main")
        token = pool.download_files("test","123")["revision"]
        lstat = Path.lstat
        for mode,nlink in [(stat.S_IFREG,2),(stat.S_IFLNK,1)]:
            info = SimpleNamespace(st_mode=mode, st_nlink=nlink)
            with patch.object(Path, "lstat", lambda p: info if p == ready else lstat(p)):
                self.assertIsNone(pool.download_files("test","123"))
                self.assertFalse(pool.delete_download("test","123",token)["ok"])
        self.assertEqual(ready.read_bytes(),b"main")
        self.assertEqual(other.read_bytes(),b"main")

    def test_cleanup_blocks_conflicting_jobs_and_invalidates_racing_space_check(self):
        m = self.manager
        pool = m.downloads
        ready = self.cache_asset(self.recipe,b"main")
        token = pool.download_files("test","123")["revision"]
        def delete():
            return pool.delete_download("test","123",token)["ok"]
        with m.lock:
            self.assertFalse(delete())
        self.assertTrue(pool.reserve("123","test"))
        self.assertFalse(delete())
        pool.release()
        pool.jobs["99"] = dict(appid="99", hashes={self.recipe["sha256"]}, finished=False, budget=10)
        self.assertTrue(pool.download_files("test","123")["busy"])
        self.assertFalse(delete())
        self.assertTrue(ready.exists())
        pool.jobs.clear()
        def estimate(items):
            self.assertTrue(delete())
            return 0
        with patch.object(pool,"required_space",estimate), patch("threading.Thread.start") as start:
            self.assertFalse(pool.start("test","123")["ok"])
            start.assert_not_called()

    def test_old_cleanup_scans_metadata_then_checks_only_the_chosen_archive(self):
        m = self.manager
        pool = m.downloads
        self.assertTrue(m.apply("test", "123")["ok"])
        old = self.cache_asset(self.recipe, b"old")
        current = self.cache_asset(self.recipe, b"current")
        another = self.cache_asset({}, b"another")
        unrelated = m.runtime / "other.ready"
        unrelated.write_bytes(b"keep")
        kept = [self.journal, self.backup, self.exe, current, another, unrelated]
        before = {p: p.read_bytes() for p in kept}
        with patch("eclipse_mod.downloads.digest") as verify:
            items = pool.old_downloads()["items"]
            verify.assert_not_called()
        self.assertEqual([(i["name"], i["size"], i["reason"]) for i in items],
                         [(another.name,7,"old"), (old.name,3,"old")])
        token = items[1]["revision"]
        pool.jobs["123"] = dict(finished=True, hashes={old.stem}, worker=m, slug="test")
        with patch("eclipse_mod.downloads.digest", return_value=old.stem) as verify:
            self.assertEqual(pool.delete_old_download(token), {"ok":True,"size":3})
            verify.assert_called_once_with(old)
        self.assertFalse(old.exists())
        self.assertFalse(pool.jobs)
        self.assertFalse(pool.delete_old_download(token)["ok"])
        self.assertEqual(before, {p:p.read_bytes() for p in kept})
        self.assertTrue(m.restore("123")["ok"])

    def test_old_cleanup_cannot_start_twice_after_reopening_the_panel(self):
        pool = self.manager.downloads
        ready = self.cache_asset({}, b"older")
        token = pool.old_downloads()["items"][0]["revision"]
        def checking(path):
            self.assertFalse(pool.delete_old_download(token)["ok"])
            self.assertTrue(path.exists())
            return path.stem
        with patch("eclipse_mod.downloads.digest", side_effect=checking) as verify:
            self.assertTrue(pool.delete_old_download(token)["ok"])
            verify.assert_called_once_with(ready)
        self.assertFalse(ready.exists())

    def test_old_cleanup_rechecks_reinstalled_game_shortcuts_and_shared_assets(self):
        m = self.manager
        pool = m.downloads
        ready = self.cache_asset(self.recipe, b"current")
        self.recipe["version"] = "1.2"
        self.assertFalse(pool.old_downloads()["items"])
        manifest = self.manifest.read_bytes()
        self.manifest.unlink()
        item, = pool.old_downloads()["items"]
        self.assertEqual((item["name"], item["version"], item["reason"]), ("test.rar","1.2","uninstalled"))
        token = item["revision"]
        self.manifest.write_bytes(manifest)
        self.assertFalse(pool.delete_old_download(token)["ok"])
        self.manifest.unlink()
        shortcut = dict(appid="42", mod_slug="other", variants=[dict(mod_slug="test")])
        with patch.object(m, "games", return_value=[shortcut]):
            self.assertFalse(pool.delete_old_download(token)["ok"])
        m.recipes["other"] = dict(self.recipe, appid="456")
        self.assertFalse(pool.old_downloads()["items"])
        self.assertFalse(pool.delete_old_download(token)["ok"])
        del m.recipes["other"]
        self.assertEqual(pool.delete_old_download(token), {"ok":True,"size":7})
        self.assertFalse(ready.exists())

    def test_old_cleanup_excludes_incomplete_paused_and_interrupted_downloads(self):
        m = self.manager
        pool = m.downloads
        ready = self.cache_asset(self.recipe, b"main")
        extra = {}
        self.recipe["extras"] = [extra]
        other = self.cache_asset(extra, b"more")
        self.manifest.unlink()
        token = pool.old_downloads()["items"][0]["revision"]
        with m.lock:
            self.assertTrue(pool.old_downloads()["busy"])
            self.assertFalse(pool.delete_old_download(token)["ok"])
        self.assertTrue(pool.reserve("123","test"))
        self.assertFalse(pool.delete_old_download(token)["ok"])
        pool.release()
        pool.jobs["123"] = dict(finished=False, paused=True)
        self.assertEqual(pool.old_downloads(), {"items":[], "busy":True})
        self.assertFalse(pool.delete_old_download(token)["ok"])
        pool.jobs.clear()
        for marker in [m.runtime / "active-download.json", m.runtime / ("job-"+ready.stem+".json")]:
            marker.write_text(json.dumps({"hash":ready.stem}))
            self.assertFalse(pool.old_downloads()["items"])
            self.assertFalse(pool.delete_old_download(token)["ok"])
            marker.unlink()
        part = m.runtime / "downloads" / other.stem / "0.part"
        part.parent.mkdir(parents=True)
        part.write_bytes(b"unfinished")
        self.assertFalse(pool.old_downloads()["items"])
        self.assertFalse(pool.delete_old_download(token)["ok"])
        self.assertEqual([p.read_bytes() for p in (ready,other,part)], [b"main",b"more",b"unfinished"])

    def test_old_cleanup_rejects_modified_archives_links_and_changes_during_hashing(self):
        import stat
        from pathlib import Path
        from types import SimpleNamespace
        m = self.manager
        pool = m.downloads
        ready = self.cache_asset({}, b"old")
        token = pool.old_downloads()["items"][0]["revision"]
        for invalid in [None, "../" + ready.name, ready.stem]:
            self.assertFalse(pool.delete_old_download(invalid)["ok"])
        lstat = Path.lstat
        for mode,nlink in [(stat.S_IFREG,2), (stat.S_IFLNK,1)]:
            info = SimpleNamespace(st_mode=mode, st_nlink=nlink)
            with patch.object(Path, "lstat", lambda p: info if p == ready else lstat(p)):
                self.assertFalse(pool.old_downloads()["items"])
                self.assertFalse(pool.delete_old_download(token)["ok"])
        def changed(path):
            self.assertFalse(m.lock.locked())
            self.recipe.update(sha256=path.stem, size=3)
            return path.stem
        with patch("eclipse_mod.downloads.digest", side_effect=changed):
            self.assertFalse(pool.delete_old_download(token)["ok"])
        self.assertEqual(ready.read_bytes(), b"old")
        self.recipe.update(sha256="test")
        ready.write_bytes(b"fake")
        self.assertFalse(pool.delete_old_download(token)["ok"])
        fresh = pool.old_downloads()["items"][0]["revision"]
        self.assertFalse(pool.delete_old_download(fresh)["ok"])
        self.assertFalse(pool.old_downloads()["items"])
        self.assertEqual(ready.read_bytes(), b"fake")

    def test_old_cleanup_requires_rules_and_does_not_follow_unsafe_cache_locations(self):
        from pathlib import Path
        m = self.manager
        pool = m.downloads
        ready = self.cache_asset({}, b"old")
        token = pool.old_downloads()["items"][0]["revision"]
        with patch.object(m, "recipes", {}):
            self.assertFalse(pool.delete_old_download(token)["ok"])
        for unsafe in [m.runtime, m.runtime / "downloads", m.runtime / "active-download.json"]:
            with patch.object(Path, "is_symlink", lambda p: p == unsafe):
                self.assertFalse(pool.old_downloads()["items"])
                self.assertFalse(pool.delete_old_download(token)["ok"])
        with patch.object(Path, "unlink", side_effect=PermissionError()):
            self.assertFalse(pool.delete_old_download(token)["ok"])
        self.assertFalse(m.lock.locked())
        self.assertEqual(ready.read_bytes(), b"old")

    def change_build(self):
        self.manifest.write_text(self.manifest.read_text(encoding='utf8').replace('456', '789'), encoding='utf8')

    def test_mismatch_confirmation_is_bound_to_the_displayed_build(self):
        self.recipe['builds'] = ['123']
        displayed = self.manager.games()[0]
        self.assertTrue(displayed['build_mismatch'])
        self.change_build()
        with patch.object(self.manager, 'download') as download:
            result = self.manager.apply('test', '123', allow_build_mismatch=True, expected_build=displayed['build'])
            self.assertFalse(result['ok'])
            download.assert_not_called()
        self.assertEqual(self.exe.read_bytes(), b'ORIGINAL')
        self.assertFalse(self.journal.exists())
        self.assertTrue(self.manager.apply('test', '123', allow_build_mismatch=True, expected_build='789')['ok'])

    def test_same_build_moved_before_install_needs_new_selection(self):
        displayed = self.manager.games()[0]
        next_root = self.root.with_name('Other Game')
        next_root.mkdir()
        (next_root/'game.exe').write_bytes(b'OTHER')
        self.manifest.write_text(self.manifest.read_text().replace('Test Game', 'Other Game'))
        with patch.object(self.manager, 'download') as download:
            result = self.manager.apply('test', '123', expected_build=displayed['build'], expected_path=displayed['path'])
            self.assertFalse(result['ok'])
            download.assert_not_called()
        self.assertEqual((next_root/'game.exe').read_bytes(), b'OTHER')
        self.assertFalse(self.journal.exists())
        self.assertTrue(self.manager.apply('test', '123', expected_path=self.manager.games()[0]['path'])['ok'])

    def test_game_update_during_download_aborts_before_backup_even_with_confirmation(self):
        def update(asset, target):
            self.change_build()
            self.exe.write_bytes(b'UPDATE')
        self.manager.download = update
        result = self.manager.apply('test', '123', allow_build_mismatch=True)
        self.assertFalse(result['ok'])
        self.assertEqual(self.exe.read_bytes(), b'UPDATE')
        self.assertFalse(self.backup.exists())
        self.assertFalse(self.journal.exists())

    def test_install_preserves_preexisting_backup_without_a_journal(self):
        self.backup.parent.mkdir(parents=True)
        self.backup.write_bytes(b'PREVIOUS BACKUP')
        result = self.manager.apply('test', '123')
        self.assertFalse(result['ok'])
        self.assertEqual(self.backup.read_bytes(), b'PREVIOUS BACKUP')
        self.assertEqual(self.exe.read_bytes(), b'ORIGINAL')
        self.assertFalse(self.journal.exists())

    def test_backup_cut_short_by_power_loss_does_not_block_later_installs(self):
        # Losing power before the journal exists leaves the originals already
        # copied, plus one partial copy. Neither restore nor install knew them.
        self.backup.parent.mkdir(parents=True)
        self.backup.write_bytes(b'ORIGINAL')
        self.backup.chmod(self.exe.stat().st_mode & 0o777)
        partial = self.backup.with_name('.decky-eclipse-' + 'a' * 32 + '.tmp')
        partial.write_bytes(b'ORIG')
        unrelated = self.backup.with_name('.decky-eclipse-note.tmp')
        unrelated.write_bytes(b'mine')
        result = self.manager.apply('test', '123')
        self.assertTrue(result['ok'], result)
        self.assertFalse(partial.exists())
        self.assertEqual(unrelated.read_bytes(), b'mine')
        self.assertTrue(self.manager.restore('123')['ok'])
        self.assertEqual(self.exe.read_bytes(), b'ORIGINAL')
        self.assertFalse(self.backup.exists())
        self.assertFalse(self.journal.exists())

    def test_error_after_publishing_backup_allows_retry(self):
        staging = operations.staging_file
        @contextmanager
        def fail(target, state, link=None):
            with staging(target, state, link) as tmp:
                yield tmp
            if target == self.backup:
                raise OSError('disk error')
        with patch.object(operations, 'staging_file', fail):
            self.assertFalse(self.manager.apply('test', '123')['ok'])
        self.assertEqual(self.exe.read_bytes(), b'ORIGINAL')
        self.assertTrue(self.manager.apply('test', '123')['ok'])
        self.assertTrue(self.manager.restore('123')['ok'])
        self.assertEqual(self.exe.read_bytes(), b'ORIGINAL')

    def test_backup_appearing_during_copy_survives_install_failure(self):
        copy = self.manager.copy_progress
        def change(src, dst, phase, *args):
            result = copy(src, dst, phase, *args)
            if phase == 'backup':
                self.backup.write_bytes(b'OTHER BACKUP')
            return result
        with patch.object(self.manager, 'copy_progress', side_effect=change):
            self.assertFalse(self.manager.apply('test', '123')['ok'])
        self.assertEqual(self.backup.read_bytes(), b'OTHER BACKUP')
        self.assertEqual(self.exe.read_bytes(), b'ORIGINAL')
        self.assertFalse(self.journal.exists())

    def test_journal_appearing_during_backup_is_not_overwritten(self):
        def change(appid, root):
            if self.backup.exists():
                self.journal.write_text('{"phase":"another install"}')
        self.manager.stopped = change
        self.assertFalse(self.manager.apply('test', '123')['ok'])
        self.assertEqual(self.journal.read_text(), '{"phase":"another install"}')
        self.assertEqual(self.exe.read_bytes(), b'ORIGINAL')

    def test_replaced_journal_is_not_used_for_install_rollback(self):
        update = self.manager.update
        def change(phase, *args):
            if phase == 'apply':
                raise OSError('copy interrupted')
            if phase == 'restore_check':
                state = json.loads(self.journal.read_text(encoding='utf8'))
                state.update(transaction_id='a' * 32, entries=[])
                self.journal.write_text(json.dumps(state))
            return update(phase, *args)
        with patch.object(self.manager, 'update', side_effect=change):
            self.assertFalse(self.manager.apply('test', '123')['ok'])
        self.assertEqual(json.loads(self.journal.read_text())['transaction_id'], 'a' * 32)
        self.assertEqual(self.exe.read_bytes(), b'ORIGINAL')
        self.assertEqual(self.backup.read_bytes(), b'ORIGINAL')

    def test_changed_backup_before_commit_aborts_without_deleting_it(self):
        def change(appid, root):
            if self.backup.exists():
                self.backup.write_bytes(b'REPLACEMENT')
        self.manager.stopped = change
        self.assertFalse(self.manager.apply('test', '123')['ok'])
        self.assertEqual(self.backup.read_bytes(), b'REPLACEMENT')
        self.assertEqual(self.exe.read_bytes(), b'ORIGINAL')
        self.assertFalse(self.journal.exists())

    def test_backup_lost_during_mod_copy_keeps_original(self):
        copy = self.manager.copy_progress
        def change(src, dst, phase, *args):
            copied = copy(src, dst, phase, *args)
            if phase == 'apply':
                self.backup.unlink(missing_ok=True)
            return copied
        with patch.object(self.manager, 'copy_progress', side_effect=change):
            result = self.manager.apply('test', '123')
        self.assertFalse(result['ok'])
        self.assertEqual(self.exe.read_bytes(), b'ORIGINAL')
        self.assertFalse((self.root/'mods/new.pak').exists())
        self.assertFalse(self.journal.exists())

    def test_changed_published_backup_prevents_removal(self):
        target = self.root/'old.pak'
        target.write_bytes(b'ORIGINAL')
        self.recipe['remove'] = [{'path': target.name}]
        backup = self.backup.with_name(target.name)
        update = self.manager.update
        def edit(phase, message, *args):
            if phase == 'apply' and message.endswith(target.name):
                backup.write_bytes(b'REPLACED BACKUP')
            update(phase, message, *args)
        with patch.object(self.manager, 'update', side_effect=edit):
            self.assertFalse(self.manager.apply('test', '123')['ok'])
        self.assertEqual(target.read_bytes(), b'ORIGINAL')
        self.assertEqual(backup.read_bytes(), b'REPLACED BACKUP')
        self.assertEqual(self.exe.read_bytes(), b'ORIGINAL')
        self.assertFalse(self.journal.exists())

    def test_existing_or_added_file_change_during_backup_cancels_install(self):
        copy = self.manager.copy_progress
        def change(src, dst, phase, *args):
            result = copy(src, dst, phase, *args)
            if phase == 'backup':
                (self.root/'mods').mkdir()
                (self.root/'mods/new.pak').write_bytes(b'USER MOD')
            return result
        self.manager.copy_progress = change
        self.assertFalse(self.manager.apply('test', '123')['ok'])
        self.assertEqual((self.root/'mods/new.pak').read_bytes(), b'USER MOD')
        self.assertEqual(self.exe.read_bytes(), b'ORIGINAL')
        self.assertFalse(self.journal.exists())
        self.assertFalse(self.backup.exists())

    def test_start_game_during_backup_aborts_commit(self):
        def running(appid, root):
            if self.backup.exists():
                raise ValueError('Game started')
        self.manager.stopped = running
        self.assertFalse(self.manager.apply('test', '123')['ok'])
        self.assertEqual(self.exe.read_bytes(), b'ORIGINAL')
        self.assertFalse(self.journal.exists())
        self.assertFalse(self.backup.exists())

    def test_update_before_first_atomic_replace_is_detected(self):
        copy = self.manager.copy_progress
        def change(src, dst, phase, *args):
            copied = copy(src, dst, phase, *args)
            if phase == 'apply':
                self.change_build()
            return copied
        self.manager.copy_progress = change
        self.assertFalse(self.manager.apply('test', '123')['ok'])
        self.assertEqual(self.exe.read_bytes(), b'ORIGINAL')
        self.assertFalse(self.journal.exists())

    def test_damaged_install_copy_does_not_replace_game_file(self):
        copy = self.manager.copy_progress
        def corrupt(src, dst, phase, *args):
            result = copy(src, dst, phase, *args)
            if phase == 'apply':
                dst.write_bytes(b'BROKEN')
            return result
        with patch.object(self.manager, 'copy_progress', side_effect=corrupt):
            self.assertFalse(self.manager.apply('test', '123')['ok'])
        self.assertEqual(self.exe.read_bytes(), b'ORIGINAL')
        self.assertFalse(self.journal.exists())

    def test_remove_preserves_file_changed_during_last_check(self):
        target = self.root/'old.pak'
        target.write_bytes(b'ORIGINAL')
        self.recipe['remove'] = [{'path': target.name}]
        update = self.manager.update
        def edit(phase, message, *args):
            if phase == 'apply' and message.endswith(target.name):
                target.write_bytes(b'MANUAL EDIT')
            update(phase, message, *args)
        with patch.object(self.manager, 'update', side_effect=edit):
            self.assertFalse(self.manager.apply('test', '123')['ok'])
        self.assertEqual(target.read_bytes(), b'MANUAL EDIT')
        self.assertEqual(self.backup.read_bytes(), b'ORIGINAL')
        self.assertTrue(self.journal.exists())

    def test_game_start_during_restore_prevents_first_deletion(self):
        self.assertTrue(self.manager.apply('test', '123')['ok'])
        update = self.manager.update
        running = False
        def started(phase, *args):
            nonlocal running
            running = running or phase == 'restore'
            update(phase, *args)
        def stopped(*args):
            if running:
                raise ValueError('game running')
        with patch.object(self.manager, 'update', side_effect=started), patch.object(self.manager, 'stopped', stopped):
            self.assertFalse(self.manager.restore('123')['ok'])
        self.assertEqual(self.exe.read_bytes(), b'MODDED')
        self.assertTrue((self.root/'mods/new.pak').exists())
        self.assertTrue(self.journal.exists())

    def test_journal_replaced_during_restore_copy_is_preserved(self):
        self.assertTrue(self.manager.apply('test', '123')['ok'])
        copy = self.manager.copy_progress
        def change(*args):
            result = copy(*args)
            self.journal.write_text('{"phase":"another restore"}')
            return result
        with patch.object(self.manager, 'copy_progress', side_effect=change):
            self.assertFalse(self.manager.restore('123')['ok'])
        self.assertEqual(self.journal.read_text(), '{"phase":"another restore"}')
        self.assertEqual(self.exe.read_bytes(), b'MODDED')
        self.assertEqual(self.backup.read_bytes(), b'ORIGINAL')

    def test_faulty_restore_copy_keeps_backup_and_can_retry(self):
        self.assertTrue(self.manager.apply('test', '123')['ok'])
        with patch.object(self.manager, 'copy_progress', return_value=8):
            self.assertFalse(self.manager.restore('123')['ok'])
        self.assertEqual(self.exe.read_bytes(), b'MODDED')
        self.assertEqual(self.backup.read_bytes(), b'ORIGINAL')
        self.assertTrue(self.manager.restore('123')['ok'])
        self.assertEqual(self.exe.read_bytes(), b'ORIGINAL')

    def test_changed_build_never_restores_old_exe_but_can_clean_unchanged_additions(self):
        self.assertTrue(self.manager.apply('test', '123')['ok'])
        self.change_build()
        self.exe.unlink()
        self.assertFalse(self.manager.restore('123')['ok'])
        self.assertFalse(self.exe.exists())
        self.assertTrue(self.backup.exists())
        self.assertTrue((self.root/'mods/new.pak').exists())
        self.exe.write_bytes(b'ORIGINAL')
        self.assertTrue(self.manager.restore('123')['ok'])
        self.assertFalse((self.root/'mods/new.pak').exists())
        self.assertFalse(self.backup.exists())

    def test_stale_names_and_interrupted_copy(self):
        stale = self.root/'game.exe.decky-eclipse-tmp'
        other = self.root/'game.exe.decky-eclipse-restore'
        for path in (stale, other):
            path.write_bytes(b'Unrelated')
        self.assertTrue(self.manager.apply('test', '123')['ok'])
        state = json.loads(self.journal.read_text(encoding='utf8'))
        interrupted = operations.temp_path(self.exe, state)
        interrupted.write_bytes(b'partial')
        def out_of_space(src, dst, *args):
            dst.write_bytes(b'partial')
            raise OSError('Out of space')
        with patch.object(self.manager, 'copy_progress', side_effect=out_of_space):
            self.assertFalse(self.manager.restore('123')['ok'])
        self.assertTrue(self.journal.exists())
        self.assertTrue(self.backup.exists())
        self.assertFalse(interrupted.exists())
        self.assertTrue(self.manager.restore('123')['ok'])
        self.assertTrue(self.manager.apply('test', '123')['ok'])
        self.assertTrue(self.manager.restore('123')['ok'])
        self.assertFalse(self.journal.exists())
        self.assertFalse(self.backup.exists())
        for path in (stale, other):
            self.assertEqual(path.read_bytes(), b'Unrelated')

    def test_launch_task_retains_original_game_type_without_exposing_shortcut_path(self):
        self.recipe['launch'] = {'env': {'SteamDeck': '0'}}
        self.assertTrue(self.manager.apply('test', '123', '')['launch_pending'])
        self.assertEqual(self.manager.launch_task('123')['source'], 'steam')
        current = self.manager.game('123')
        current.update(source='shortcut', shortcut_root=current['path'])
        with patch.object(self.manager, 'game', return_value=current):
            self.assertFalse(self.manager.restore('123')['ok'])
        self.assertTrue(self.backup.exists())
        state = json.loads(self.journal.read_text(encoding='utf8'))
        state['shortcut_root'] = str(self.root)
        operations.save(self.journal, state)
        task = self.manager.launch_task('123')
        self.assertEqual(task['source'], 'shortcut')
        self.assertNotIn('shortcut_root', task)
        del state['shortcut_root']
        operations.save(self.journal, state)
        self.assertIsNone(self.manager.launch_task('123')['source'])
        state['shortcut_root'] = []
        operations.save(self.journal, state)
        with self.assertRaises(ValueError):
            self.manager.launch_task('123')

    def test_retry_restore_keeps_task_and_does_not_touch_files(self):
        self.recipe['launch'] = {'env': {'SteamDeck': '0'}}
        self.assertTrue(self.manager.apply('test','123','')['launch_pending'])
        self.assertTrue(self.manager.restore('123')['launch_pending'])
        task = self.manager.launch_task('123')
        self.exe.write_bytes(b"game updated since restore")
        self.assertTrue(self.manager.restore('123')['launch_pending'])
        self.assertEqual(task, self.manager.launch_task('123'))
        self.assertEqual(self.exe.read_bytes(), b"game updated since restore")

    def test_restore_requires_matching_account_and_journal(self):
        self.recipe['launch'] = {'env': {'SteamDeck': '0'}}
        self.assertTrue(self.manager.apply('test','123','',owner=15)['ok'])
        self.assertEqual(self.manager.launch_task('123')['owner'],15)
        current=self.exe.read_bytes()
        self.assertFalse(self.manager.restore('123', owner=16)['ok'])
        self.assertFalse(self.manager.restore('123', owner=15, revision="stale")['ok'])
        self.assertEqual(self.exe.read_bytes(),current)
        self.assertTrue(self.manager.restore('123', owner=15)['ok'])
        self.assertEqual(self.manager.launch_task('123')['owner'],15)

    def test_restore_ack_does_not_delete_replaced_backup(self):
        self.recipe['launch'] = {'env': {'SteamDeck': '0'}}
        self.assertTrue(self.manager.apply('test', '123', '')['launch_pending'])
        self.assertTrue(self.manager.restore('123')['launch_pending'])
        task = self.manager.launch_task('123')
        self.backup.write_bytes(b'NEW BACKUP')
        self.manager.finish_launch('123', task['task_id'], task['phase'])
        self.assertEqual(self.backup.read_bytes(), b'NEW BACKUP')
        self.assertEqual(self.exe.read_bytes(), b'ORIGINAL')

    def test_restore_ack_preserves_a_journal_replaced_during_confirmation(self):
        self.recipe['launch'] = {'env': {'SteamDeck': '0'}}
        self.assertTrue(self.manager.apply('test', '123', '')['launch_pending'])
        self.assertTrue(self.manager.restore('123')['launch_pending'])
        task = self.manager.launch_task('123')

        def replace_record(state):
            self.journal.write_text('{"phase":"another task"}')
            return state['task_id']

        with patch.object(operations, 'task_identity', side_effect=replace_record):
            with self.assertRaises(ValueError):
                self.manager.finish_launch('123', task['task_id'], task['phase'])
        self.assertEqual(self.journal.read_text(), '{"phase":"another task"}')
        self.assertEqual(self.backup.read_bytes(), b'ORIGINAL')

    def test_late_install_ack_cannot_finish_restore(self):
        self.recipe['launch'] = {'env': {'SteamDeck': '0'}}
        self.assertTrue(self.manager.apply('test', '123', '')['launch_pending'])
        install = self.manager.launch_task('123')
        self.assertTrue(self.manager.restore('123')['launch_pending'])
        restore = self.manager.launch_task('123')
        self.assertNotEqual(install['task_id'], restore['task_id'])
        for stale in [(install['task_id'], install['phase']), (restore['task_id'], install['phase']),
                      (install['task_id'], restore['phase'])]:
            with self.assertRaises(ValueError):
                self.manager.finish_launch('123', *stale)
        self.assertTrue(self.backup.exists())
        self.manager.finish_launch('123', restore['task_id'], restore['phase'])
        self.assertFalse(self.backup.exists())
        self.assertFalse(self.journal.exists())

    def test_suspended_install_does_not_hide_another_pending_restore(self):
        suspended = {'appid': '1222680', 'slug': 'need-for-speed-heat',
                     'launch_before': '', 'launch_after': 'test', 'phase': 'install_launch_pending'}
        other = dict(suspended, appid='999', slug='test', phase='restore_launch_pending')
        for state in (suspended, other):
            path = self.manager.journal(state['appid'])
            path.parent.mkdir(parents=True)
            operations.save(path, state)
        self.assertIsNone(self.manager.launch_task('1222680'))
        self.assertEqual(self.manager.launch_task()['appid'], '999')
        self.assertEqual([g['appid'] for g in self.manager.pending_launch_games(15)], ['999'])
        suspended['phase'] = 'restore_launch_pending'
        operations.save(self.manager.journal('1222680'), suspended)
        self.assertEqual(self.manager.launch_task()['appid'], '1222680')
        self.assertEqual([g['appid'] for g in self.manager.pending_launch_games(15)], ['1222680', '999'])

    def test_disconnected_library_lists_every_pending_id_without_returning_commands(self):
        self.manifest.unlink()
        m = self.manager
        saved = {}
        for appid, owner in [('11111', 15), ('22222', 15), ('33333', 16), ('44444', None)]:
            path = m.journal(appid)
            path.parent.mkdir(parents=True)
            state = dict(appid=appid, launch_before='old', launch_after='new', slug='test' if appid!='22222' else 'removed',
                         phase='install_launch_pending' if appid == '22222' else 'restore_launch_pending')
            if owner is not None:
                state['launch_owner'] = owner
            operations.save(path, state)
            saved[path] = path.read_bytes()
        self.assertEqual(m.games(), [])
        for invalid in [None, 0, -1, 4294967296, '15', True, 15.0]:
            self.assertEqual(m.pending_launch_games(invalid), [])
        self.assertEqual(m.pending_launch_games(15), [
            dict(appid='11111', title='Test', restore=True),
            dict(appid='22222', title=None, restore=False),
            dict(appid='44444', title=None, restore=True),
        ])
        self.assertEqual([g['appid'] for g in m.pending_launch_games(16)], ['33333', '44444'])
        self.assertEqual(m.launch_task()['options'], 'old')
        self.assertEqual(m.launch_task('22222')['options'], 'new')
        self.assertEqual(saved, {p: p.read_bytes() for p in saved})

    def test_invalid_launch_journals_do_not_hide_other_pending_ids(self):
        m = self.manager
        for appid, changes in [
            ('0', {}), ('001', {}), ('4294967296', {}), ('11', {'appid': '12'}),
            ('12', {'launch_before': []}), ('13', {'phase': 'installed'}),
            ('14', {'launch_owner': True}), ('15', {'launch_owner': '1'}),
            ('16', {'launch_owner': 1.0}), ('4294967295', {}),
        ]:
            path = m.journal(appid)
            path.parent.mkdir(parents=True)
            state = dict(appid=appid, launch_before='', launch_after='new',
                         phase='restore_launch_pending', launch_owner=1)
            operations.save(path, {**state, **changes})
        self.journal.parent.mkdir(parents=True)
        self.journal.write_text('{', encoding='utf8')
        self.assertEqual([g['appid'] for g in m.pending_launch_games(1)], ['4294967295'])
        with self.assertRaises(ValueError):
            m.launch_task('11')

    def test_unrelated_pending_and_corrupt_record_do_not_block_install(self):
        for appid in ['001', '999']:
            path = self.manager.journal(appid)
            path.parent.mkdir(parents=True)
            path.write_text('bad' if appid == '001' else json.dumps({
                'appid': appid, 'launch_before': '', 'launch_after': 'test', 'phase': 'restore_launch_pending'
            }), encoding='utf8')
        task = self.manager.launch_task()
        self.assertEqual(task['appid'], '999')
        self.assertEqual(task['task_id'], self.manager.launch_task('999')['task_id'])
        self.assertTrue(self.manager.apply('test', '123')['ok'])
        self.assertTrue(self.manager.restore('123')['ok'])

    def test_launch_duplicates_spacing_and_user_arguments(self):
        spec = {'env': {'SteamDeck': '0'}}
        self.assertEqual(operations.merge_launch('SteamDeck=1', spec), 'SteamDeck="0" %command%')
        self.assertEqual(operations.merge_launch('SteamDeck=1 SteamDeck=2 GAME=1 %command% -user', spec),
                         'SteamDeck="0" GAME=1 %command% -user')
        current = 'WINEDLLOVERRIDES="a=n" WINEDLLOVERRIDES="dxgi=n,b;version=b" %command%'
        spec = {'env': {'WINEDLLOVERRIDES': 'version=n,b'}}
        self.assertEqual(operations.merge_launch(current, spec), 'WINEDLLOVERRIDES="dxgi=n,b;version=n,b" %command%')

    def test_install_accounts_for_concurrent_download_before_extract_and_backup(self):
        from types import SimpleNamespace
        m = self.manager
        m.downloads.jobs["99"] = dict(appid="99", hashes={"other"}, finished=False, budget=1024)
        # At each step the foreground operation by itself fits, but including
        # the download would consume the safety margin on the same filesystem.
        for unpacked, available in [(100, 1100), (1, 1030)]:
            self.recipe.update(size=1, unpacked_size=unpacked)
            with self.subTest(unpacked=unpacked), patch("shutil.disk_usage", return_value=SimpleNamespace(free=64*1024**2+available)):
                result = m.apply("test", "123")
                self.assertFalse(result["ok"], result)
                self.assertIn("공간", result["error"])
                self.assertFalse(self.journal.exists())
                self.assertEqual(self.exe.read_bytes(), b"ORIGINAL")
                self.assertIsNone(m.downloads.foreground)

    def test_background_download_respects_install_space_until_release(self):
        from types import SimpleNamespace
        m = self.manager
        self.recipe.update(size=50, unpacked_size=500)
        m.recipes["extra"] = dict(size=400, sha256="a"*64, appid="99")
        attempts = []
        def start_background():
            with patch.object(m, "game", return_value={"mod_slug": "extra", "can_install": True}):
                attempts.append(m.downloads.start("extra","99"))
        def during_download(recipe, target):
            start_background()
            target.write_bytes(b"archive")
        m.download = during_download
        with patch("threading.Thread.start"), patch("shutil.disk_usage", return_value=SimpleNamespace(free=64*1024**2+1000)):
            installed = m.apply("test","123")
            self.assertTrue(installed["ok"], installed)
            self.assertFalse(attempts[0]["ok"])
            self.assertIn("공간", attempts[0]["error"])
            start_background()
            self.assertTrue(attempts[1]["ok"])
