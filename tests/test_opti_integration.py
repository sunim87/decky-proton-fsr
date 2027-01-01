import asyncio
import json
import logging
from pathlib import Path
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1] / "opti"
sys.path.insert(0, str(ROOT / "py_modules"))
from optiscaler import backups, installer, nightly, service, wiki
sys.path.pop(0)


class OptiIntegration(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = home = Path(tmp.name)
        self.game = home / "game" / "bin"
        self.game.mkdir(parents=True)
        self.payload = home / "payload"
        self.payload.mkdir()
        (self.payload / "OptiScaler.dll").write_bytes(b"OptiScaler managed")
        (self.payload / installer.INI_NAME).write_bytes(b"[FSR]\nUpscalerIndex=0\n")
        small = patch.object(installer, "MIN_OPTISCALER_SIZE", 4)
        small.start()
        self.addCleanup(small.stop)
        self.api = service.OptiScalerService(ROOT, home / "settings/opti", home / "runtime",
                                              home, logging.getLogger("test.opti"))
        self.api.log = unittest.mock.Mock()
        self.journal = home / "settings/eclipse/backups/123/journal.json"
        self.journal.parent.mkdir(parents=True)
        installer.install(self.game, self.payload, "dxgi.dll")

    def overlap(self, name, scope="game"):
        self.journal.write_text(json.dumps(dict(root=str(self.game.parent),
            entries=[dict(path="bin/" + name, scope=scope)])), encoding="utf8")

    def snapshot(self):
        return {p: p.read_bytes() for p in self.game.rglob("*") if p.is_file()}

    def test_changed_proxy_not_installed_or_replaced(self):
        row = {"path": str(self.game), "name": "Test"}
        proxy = self.game / "dxgi.dll"
        # An update can install another mod, even one containing the marker.
        for contents in [b"X", b"OptiScaler changed"]:
            proxy.write_bytes(contents)
            original = self.snapshot()
            info = installer.detect(self.game, include_fsr4=False)
            self.assertFalse(info["installed"])
            self.assertTrue(info["proxy_changed"])
            self.assertEqual(info["recorded_version"], "0.9.5")
            if len(contents) == 1:
                self.api._annotate_install(row)
                self.assertTrue(row["proxy_changed"] and row["needs_attention"])
                self.assertFalse(row["installed"])
            with self.assertRaisesRegex(ValueError, "DLL"):
                installer.install(self.game, self.payload, "dxgi.dll")
            with self.assertRaisesRegex(ValueError, "DLL"):
                installer.uninstall(self.game)
            self.assertEqual(original, self.snapshot())

    def test_pending_launch_requires_attention_after_uninstall(self):
        installer.record_launch_options(self.game, "%command% -keep")
        installer.uninstall(self.game, keep_launch=True)
        row = {"path": str(self.game), "name": "Test"}
        self.api._annotate_install(row)
        self.assertTrue(row["needs_attention"])
        self.assertEqual(row["pending_launch_dir"], str(self.game))
        self.assertFalse(row["installed"])

    def test_management_list_distinguishes_installed_missing_and_invalid_records(self):
        row = {"path": str(self.game), "name": "Test"}
        self.api._annotate_install(row)
        self.assertEqual(row["installed_version"], "0.9.5")
        self.assertIsNone(row["recorded_version"])
        (self.game / "dxgi.dll").unlink()
        self.api._annotate_install(row)
        self.assertTrue(row["incomplete_install"])
        self.assertFalse(row["managed"])
        self.assertIsNone(row["installed_version"])
        self.assertEqual(row["recorded_version"], "0.9.5")
        manifest = installer.read_manifest(self.game)
        installer._write_manifest(self.game, dict(manifest, filename="bogus.dll"))
        self.api._annotate_install(row)
        self.assertTrue(row["incomplete_install"])
        self.assertIsNone(row["recorded_version"])

    async def test_stable_is_offline_and_bad_nightly_keeps_existing_install(self):
        with patch.object(self.api, "ensure_payload", return_value=self.payload) as bundled, \
                patch.object(nightly, "prepare", side_effect=ValueError(nightly.INVALID)) as fetch:
            result = await self.api.install(str(self.game))
            self.assertEqual(result["version"], "0.9.5")
            original = self.snapshot()
            self.assertFalse((await self.api.install(str(self.game), release="other"))["ok"])
            fetch.assert_not_called()
            result = await self.api.install(str(self.game), release="nightly")
            self.assertEqual(result, {"ok": False, "error": nightly.INVALID})
            bundled.assert_awaited_once()
            fetch.assert_called_once()
            self.assertEqual(self.snapshot(), original)
            self.assertFalse(list(self.api.runtime_dir.glob(".opti-v10-*")))

    async def test_settings_edited_during_nightly_fetch_stop_the_install(self):
        def edit(*_):
            (self.game / installer.INI_NAME).write_bytes(b"[FSR]\nUpscalerIndex=1\n")
            return self.payload, "10.0.1-pre1_20261228_43c528c9"

        with patch.object(nightly, "prepare", side_effect=edit), patch.object(installer, "install") as install:
            result = await self.api.install(str(self.game), release="nightly")
            self.assertFalse(result["ok"])
            install.assert_not_called()
            self.assertEqual((self.game / installer.INI_NAME).read_bytes(), b"[FSR]\nUpscalerIndex=1\n")

    async def test_onimusha_lite_restores_native_vulkan_on_nightly(self):
        (self.game / "OnimushaWotS.exe").touch()
        await self.install_nightly()
        key = dict(section="Upscalers", key="VulkanUpscaler")
        await self.api.write_config(str(self.game), [dict(key, value="xess")], False)
        changes = [dict(key, value="ffx_12"), dict(section="FSR", key="Fsr4Model", value="3")]
        saved = await self.api.write_config(str(self.game), changes, False)
        self.assertEqual(saved["applied"][0]["value"], "ffx")
        with patch.object(nightly, "prepare") as fetch:
            self.assertTrue((await self.api.reset_config(str(self.game)))["ok"])
            self.assertTrue((await self.api.verify_install(str(self.game)))["complete"])
            fetch.assert_not_called()

    async def install_nightly(self):
        for rel in nightly.LIBRARIES:
            path = self.payload / rel
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(b"MZ test")
        (self.payload / installer.INI_NAME).write_bytes(
            b"[FSR]\nFsr4GpuSupport=auto\nFsr4Model=auto\n"
            b"[Upscalers]\nDx11Upscaler=auto\nDx12Upscaler=auto\nVulkanUpscaler=auto\n")
        with patch.object(nightly, "prepare", return_value=(self.payload, "10.0.1-pre1_20261228_43c528c9")):
            result = await self.api.install(str(self.game), release="nightly")
        self.assertTrue(result["ok"], result)

    async def test_fp8_limit_is_checked_after_all_changes_without_partial_save(self):
        await self.install_nightly()
        def change(key, value):
            return dict(section="FSR", key=key, value=value)
        fp8 = change("Fsr4Model", "0")
        for limit in ("2", "3", "4"):
            original = self.snapshot()
            result = await self.api.write_config(str(self.game), [
                change("Fsr4EnableWatermark", "true"), change("Fsr4GpuSupport", limit), fp8], False)
            self.assertEqual(result["error"], nightly.CONFLICT)
            self.assertEqual(self.snapshot(), original)
        result = await self.api.write_config(str(self.game), [fp8, change("Fsr4GpuSupport", "auto")], False)
        self.assertTrue(result["ok"])
        self.assertFalse(result["rejected"])
        result = await self.api.write_config(str(self.game), [change("Fsr4GpuSupport", "4")], False)
        self.assertEqual(result["error"], nightly.CONFLICT)

    async def test_different_sdk_pair_must_match_both_install_hashes(self):
        await self.install_nightly()
        for dll in ("amd_fidelityfx_loader_dx12.dll", "amd_fidelityfx_upscaler_dx12.dll"):
            path = self.game / "OptiScaler" / dll
            self.assertEqual(self.api._configured_sdk(self.game), (None, "nightly_other"))
            previous = path.read_bytes()
            path.write_bytes(b"x" * len(previous))
            self.assertEqual(self.api._configured_sdk(self.game), (None, None))
            path.write_bytes(previous)

    async def test_check_is_explicit_and_backup_delete_needs_correct_game_and_revision(self):
        await self.install_nightly()
        target = str(self.game)
        async def info(check=False):
            return await self.api.release_status(target, target, check)
        with patch.object(nightly, "latest") as fetch:
            status = await info()
            fetch.assert_not_called()
            self.assertGreater(status["free_bytes"], 0)
            for day, upgrade in [(28, False), (29, True)]:
                fetch.return_value = (f"10.0.1-pre1_202612{day}_43c528c9", "url", 100, "digest")
                checked = await info(True)
                self.assertEqual(checked["update_available"], upgrade)
            fetch.return_value = ("10.0.1-pre1_20261227_43c528c9", "url", 100, "digest")
            self.assertEqual((await info(True))["error"], nightly.OLDER)
        backup, = status["backups"]
        async def remove(revision):
            return await self.api.delete_backup(target, target, backup["name"], revision)
        self.assertFalse((await remove(backup["revision"]))["ok"])
        await self.api.add_custom_library(str(self.game.parent), "Test library")
        self.assertFalse((await remove("changed"))["ok"])
        self.assertTrue((await remove(backup["revision"]))["ok"])
        self.assertFalse((await info())["backups"])
        self.assertTrue((await self.api.verify_install(target))["complete"])

    async def upgrade_v10(self, day, slot=None):
        target = str(self.game)
        (self.payload / "OptiScaler.dll").write_bytes(b"MZ OptiScaler " + str(day).encode())
        (self.payload / nightly.LIBRARIES[0]).write_bytes(b"MZ SDK " + str(day).encode())
        version = f"10.0.1-pre1_202612{day}_43c528c9"
        revision = (await self.api.release_status(target, target))["setup_revision"]
        with patch.object(nightly, "prepare", return_value=(self.payload, version)):
            return await self.api.install(target, release="nightly", game_path=target,
                                          expected_revision=revision, keep_previous=slot)

    async def test_v10_rollback_preserves_configuration_stash_and_launch_options(self):
        await self.install_nightly()
        target = str(self.game)
        await self.api.add_custom_library(str(self.game.parent), "Test library")
        first = installer.read_manifest(self.game)
        previous = {name: (self.game / name).read_bytes() for name in [first["filename"], *nightly.LIBRARIES]}
        self.assertTrue((await self.upgrade_v10(29, ""))["ok"])
        status = await self.api.release_status(target, target)
        slot, = [item for item in status["backups"] if item.get("previous")]
        self.assertTrue(status["previous_owned"])
        self.assertEqual(slot["version"], first["optiscaler_version"])
        self.assertEqual(slot["size"], (self.game / backups.PREVIOUS).stat().st_size)
        launch = self.game / installer.LAUNCH_RECORD_NAME
        launch.write_text("original launch options")
        ini = self.game / installer.INI_NAME
        ini.write_text("[Menu]\nOverlayMenu=true\n")
        before = self.snapshot()
        with patch.object(nightly, "prepare") as fetch:
            result = await self.api.restore_previous(target, target, slot["revision"], status["revision"])
            self.assertTrue(result["ok"], result)
            fetch.assert_not_called()
        for name, data in previous.items():
            before[self.game / name] = data
        manifest = self.game / installer.MANIFEST_NAME
        before[manifest] = manifest.read_bytes()
        self.assertEqual(before, self.snapshot())
        self.assertEqual(first["optiscaler_version"], installer.read_manifest(self.game)["optiscaler_version"])
        self.assertTrue((await self.api.delete_backup(target, target, slot["name"], slot["revision"]))["ok"])
        self.assertFalse((self.game / slot["name"]).exists())

    async def test_v10_rollback_rejects_stale_and_changed_files_and_unwinds_failed_restore(self):
        await self.install_nightly()
        target = str(self.game)
        await self.api.add_custom_library(str(self.game.parent), "Test library")
        self.assertTrue((await self.upgrade_v10(29, ""))["ok"])
        status = await self.api.release_status(target, target)
        slot, = [item for item in status["backups"] if item.get("previous")]
        async def restore(revision=status["revision"]):
            return await self.api.restore_previous(target, target, slot["revision"], revision)
        before = self.snapshot()
        self.assertFalse((await restore("stale"))["ok"])
        with patch.object(installer.live, "status", return_value={"attached": True}):
            self.assertFalse((await restore())["ok"])
        with patch.object(installer, "_write_manifest", side_effect=OSError("disk")):
            self.assertFalse((await restore())["ok"])
        self.assertEqual(before, self.snapshot())
        self.overlap(nightly.LIBRARIES[0])
        self.assertFalse((await restore())["ok"])
        self.journal.unlink()
        for name in [nightly.LIBRARIES[0], backups.PREVIOUS]:
            path = self.game / name
            path.write_bytes(b"changed")
            changed = self.snapshot()
            self.assertFalse((await restore())["ok"])
            self.assertEqual(changed, self.snapshot())
            path.write_bytes(before[path])

    async def test_v10_slot_is_optional_and_rotates_only_on_success(self):
        await self.install_nightly()
        target = str(self.game)
        self.assertTrue((await self.upgrade_v10(29))["ok"])
        self.assertFalse((self.game / backups.PREVIOUS).exists())
        self.assertTrue((await self.upgrade_v10(30, ""))["ok"])
        slot, = [i for i in backups.list_backups(target) if i.get("previous")]
        self.assertIn("20261229", slot["version"])
        original = self.snapshot()
        self.assertFalse((await self.upgrade_v10(31, ""))["ok"])
        with patch.object(installer, "_write_manifest", side_effect=OSError("disk")):
            self.assertFalse((await self.upgrade_v10(31, slot["revision"]))["ok"])
        self.assertEqual(original, self.snapshot())
        self.assertTrue((await self.upgrade_v10(31, slot["revision"]))["ok"])
        slot, = [i for i in backups.list_backups(target) if i.get("previous")]
        self.assertIn("20261230", slot["version"])

    async def test_v10_update_keeps_unrelated_file_and_declines_modified_payload(self):
        await self.install_nightly()
        path = self.game / backups.PREVIOUS
        path.write_bytes(b"unrelated")
        before = self.snapshot()
        self.assertFalse((await self.upgrade_v10(30, ""))["ok"])
        self.assertEqual(before, self.snapshot())
        path.unlink()
        (self.game / nightly.LIBRARIES[1]).write_bytes(b"MZ modified")
        before = self.snapshot()
        self.assertFalse((await self.upgrade_v10(30, ""))["ok"])
        self.assertEqual(before, self.snapshot())

    async def test_v10_backup_collision_stops_manual_and_auto_before_any_payload_download(self):
        await self.install_nightly()
        target = str(self.game)
        path = self.game / backups.PREVIOUS
        path.write_bytes(b"unrelated")
        original = self.snapshot()
        plan = {"available": True, "game": "Test", "filename": "dxgi.dll", "optipatcher": False,
                "reframework": {"automatic": True, "required": True}}
        status = await self.api.release_status(target, target)
        self.assertTrue(status["previous_blocked"])
        self.assertFalse(status.get("previous_owned"))
        self.assertFalse(any(b.get("previous") for b in status["backups"]))
        with patch.object(self.api, "get_auto_plan", return_value={"plan": plan}), \
                patch.object(self.api, "_prepare_reframework") as ref, patch.object(nightly, "prepare") as fetch:
            for install in (self.api.install, self.api.auto_install):
                result = await install(target, game_path=target, release="nightly", keep_previous="",
                                       expected_revision=status["setup_revision"])
                self.assertEqual(result.get("error"), backups.BLOCKED, result)
            fetch.assert_not_called()
            ref.assert_not_awaited()
        self.assertEqual(self.snapshot(), original)
        self.assertTrue((await self.upgrade_v10(29))["ok"])
        self.assertEqual(path.read_bytes(), b"unrelated")
        path.unlink()
        self.assertFalse((await self.api.release_status(target, target)).get("previous_blocked"))

    async def test_v10_damaged_zip_payload_is_not_a_backup_even_with_an_intact_directory(self):
        await self.install_nightly()
        target = str(self.game)
        await self.api.add_custom_library(str(self.game.parent), "Test library")
        self.assertTrue((await self.upgrade_v10(29, ""))["ok"])
        with patch.object(backups, "_digest", wraps=backups._digest) as digest:
            info = await self.api.release_status(target, target)
            slot, = [item for item in info["backups"] if item.get("previous")]
            self.assertTrue((await self.api.release_status(target, target))["previous_owned"])
            self.assertEqual(digest.call_count, 1)
        path = self.game / backups.PREVIOUS
        data = bytearray(path.read_bytes())
        data[30 + len(b"dxgi.dll")] ^= 1
        path.write_bytes(data)
        status = await self.api.release_status(target, target)
        self.assertTrue(status["previous_blocked"])
        self.assertFalse(status.get("previous_owned"))
        self.assertFalse(any(b.get("previous") for b in status["backups"]))
        # A caller cannot delete a modified file even with a fresh directory token.
        with backups._folder(self.game) as (root, fd):
            revision = backups._inspect(root, fd, backups.PREVIOUS)["revision"]
        self.assertFalse((await self.api.delete_backup(target, target, backups.PREVIOUS, revision))["ok"])
        with patch.object(nightly, "prepare") as fetch:
            for token in (revision, slot["revision"]):
                result = await self.api.install(target, game_path=target, release="nightly", keep_previous=token)
                self.assertFalse(result["ok"])
            fetch.assert_not_called()
        self.assertEqual(path.read_bytes(), data)

    async def test_v10_backup_collision_during_download_still_blocks_replacement(self):
        await self.install_nightly()
        target = str(self.game)
        path = self.game / backups.PREVIOUS
        original = self.snapshot()
        def collide(*_):
            path.write_bytes(b"created while downloading")
            return self.payload, "10.0.1-pre1_20261229_43c528c9"
        with patch.object(nightly, "prepare", side_effect=collide):
            result = await self.api.install(target, game_path=target, release="nightly", keep_previous="")
        self.assertEqual(result.get("error"), backups.BLOCKED)
        self.assertEqual(self.snapshot(), {**original, path: b"created while downloading"})

    async def test_v10_reinstall_cannot_claim_or_delete_an_earlier_install_backup(self):
        await self.install_nightly()
        target = str(self.game)
        await self.api.add_custom_library(str(self.game.parent), "Test library")
        self.assertTrue((await self.upgrade_v10(29, ""))["ok"])
        status = await self.api.release_status(target, target)
        slot, = [item for item in status["backups"] if item.get("previous")]
        archive = (self.game / backups.PREVIOUS).read_bytes()
        installer.uninstall(target)
        await self.install_nightly()
        status = await self.api.release_status(target, target)
        self.assertTrue(status["previous_blocked"])
        self.assertFalse((await self.api.delete_backup(target, target, backups.PREVIOUS, slot["revision"]))["ok"])
        self.assertEqual((self.game / backups.PREVIOUS).read_bytes(), archive)

    async def test_update_check_reads_install_after_slow_release_request(self):
        target = str(self.game)
        def check():
            installer.uninstall(target)
            return "10.0.1-pre1_20261228_43c528c9", "mock", 100, "a" * 64
        with patch.object(nightly, "latest", side_effect=check) as fetch:
            self.assertFalse((await self.api.release_status(str(self.home), target, True))["ok"])
            fetch.assert_not_called()
            status = await self.api.release_status(target, target, True)
        self.assertFalse(status["has_install"])
        self.assertIsNone(status["installed"])
        self.assertEqual(status["revision"], installer.install_revision(target))

    async def test_manual_proxy_without_a_recorded_version_is_not_an_empty_folder(self):
        target = str(self.game.parent)
        self.assertFalse((await self.api.release_status(target, target))["has_install"])
        (self.game.parent / "dxgi.dll").write_bytes(b"MZ" + installer.DLL_MARKER)
        with patch.object(self.api, "_saved_download", wraps=self.api._saved_download) as saved:
            status = await self.api.release_status(target, target, False, "42", [str(self.game)])
        self.assertTrue(status["has_install"])
        self.assertIsNone(status["installed"])
        self.assertIsNone(saved.call_args.args[1])

    async def test_only_separate_cache_drive_needs_its_own_space_readout(self):
        target = str(self.game)
        self.assertNotIn("cache_free_bytes", await self.api.release_status(target, target))
        runtime = self.api.runtime_dir
        runtime.mkdir(exist_ok=True)
        stat = Path.stat
        def separate(path, *args, **kwargs):
            info = stat(path, *args, **kwargs)
            if path == runtime:
                return unittest.mock.Mock(st_mode=info.st_mode, st_dev=info.st_dev + 1)
            return info
        def usage(path):
            return unittest.mock.Mock(free=0 if path == runtime else 1024)
        with patch.object(Path, "stat", separate), patch.object(service.shutil, "disk_usage", side_effect=usage):
            status = await self.api.release_status(target, target)
            self.assertEqual((status["free_bytes"], status["cache_free_bytes"]), (1024, 0))

    async def test_panel_revision_covers_unsaved_folder_and_ini_changes(self):
        target, game = str(self.game), str(self.game.parent)
        for change in ("ini", "folder", "wiki"):
            status = await self.api.release_status(target, game)
            if change == "ini":
                (self.game / installer.INI_NAME).write_bytes(b"[FSR]\nUpscalerIndex=1\n[MyMod]\nKeep=yes\n")
            elif change == "folder":
                await self.api.set_game_target(game, game)
            else:
                await self.api.set_auto_mode(game, True)
            before = self.snapshot()
            with patch.object(self.api, "ensure_payload") as prepare, patch.object(self.api, "get_auto_plan") as plan:
                for action, kwargs in ((self.api.install, {"preserve_ini": False}), (self.api.auto_install, {})):
                    result = await action(target, game_path=game, expected_revision=status["setup_revision"], **kwargs)
                    self.assertFalse(result["ok"])
                    self.assertIn("게임 정보를 다시", result["error"])
                prepare.assert_not_called()
                plan.assert_not_called()
            self.assertEqual(self.snapshot(), before)
        refreshed = await self.api.release_status(target, game)
        await self.api.set_auto_mode(str(self.home / "unrelated"), True)
        with patch.object(self.api, "ensure_payload", return_value=self.payload):
            result = await self.api.install(target, game_path=game, expected_revision=refreshed["setup_revision"])
            self.assertTrue(result["ok"], result)

    async def test_old_panel_cannot_downgrade_a_new_install_without_confirmation(self):
        target = str(self.game)
        opened = await self.api.release_status(target, target)
        self.assertEqual(opened["revision"], installer.install_revision(target))
        await self.install_nightly()
        original = self.snapshot()
        with patch.object(self.api, "get_auto_plan") as plan, patch.object(self.api, "ensure_payload") as payload:
            for install in (self.api.install, self.api.auto_install):
                result = await install(target, game_path=target, expected_revision=opened["revision"])
                self.assertFalse(result["ok"])
                self.assertIn("게임 정보를 다시", result["error"])
            plan.assert_not_called()
            payload.assert_not_called()
        self.assertEqual(self.snapshot(), original)

    async def test_first_install_requires_unchanged_target_when_revision_supplied(self):
        other = self.game.parent / "Other"
        other.mkdir()
        target = str(other)
        opened = await self.api.release_status(target, target)
        (other / "dxgi.dll").write_bytes(b"other mod")
        with patch.object(nightly, "prepare") as fetch:
            result = await self.api.install(target, release="nightly", expected_revision=opened["revision"])
            self.assertFalse(result["ok"])
            fetch.assert_not_called()
        self.assertEqual((other / "dxgi.dll").read_bytes(), b"other mod")
        fresh = await self.api.release_status(target, target)
        with patch.object(self.api, "ensure_payload", return_value=self.payload):
            self.assertTrue((await self.api.install(target, expected_revision=fresh["revision"]))["ok"])
        self.assertTrue((await self.api.uninstall(target))["ok"])
        self.assertEqual((other / "dxgi.dll").read_bytes(), b"other mod")

    async def test_download_cancel_is_scoped_and_does_not_block_stable(self):
        target, job = str(self.game), "test-download-01"
        original = self.snapshot()
        ready, finish = threading.Event(), threading.Event()
        def slow(folder, logger, transfer):
            transfer.report("downloading", received=1, total=3, speed=5)
            ready.set()
            finish.wait(5)
            return self.payload, "10.0.1-pre1_20261228_43c528c9"

        with patch.object(nightly, "prepare", side_effect=slow), \
                patch.object(self.api.payload, "ensure", return_value=self.payload):
            pending = asyncio.create_task(self.api.install(target, release="nightly", job_id=job))
            try:
                self.assertTrue(await asyncio.to_thread(ready.wait, 2))
                self.assertEqual(self.api.download_status(job)["received"], 1)
                self.assertFalse(self.api.download_status("wrong-id", True)["ok"])
                duplicate = await self.api.install(target, release="nightly", job_id=job)
                self.assertEqual(duplicate["error"], nightly.BUSY)
                self.assertEqual(await asyncio.wait_for(self.api.ensure_payload(), 2), str(self.payload))
                self.assertTrue(self.api.download_status(job, True)["ok"])
            finally:
                finish.set()
            self.assertEqual((await pending)["error"], nightly.CANCELLED)
        self.assertEqual(self.api.download_status(job)["stage"], "cancelled")
        self.assertEqual(self.snapshot(), original)
        self.assertFalse(list(self.api.runtime_dir.glob(".opti-v10-*")))

    async def test_reopen_job_before_framework_download_and_block_duplicate_target(self):
        game, target = str(self.game.parent), str(self.game)
        ready, done = asyncio.Event(), asyncio.Event()
        async def framework(plan):
            ready.set()
            await done.wait()
            return None, None
        with patch.object(self.api, "_prepare_reframework", side_effect=framework):
            task = asyncio.create_task(self.api.install(target, game_path=game, owner="42",
                                       release="nightly", job_id="first-job",
                                       reframework_plan={"automatic": True}))
            try:
                await asyncio.wait_for(ready.wait(), 2)
                reopened = await self.api.release_status(game, game, False, "42")
                self.assertEqual(reopened["active_job"], "first-job")
                self.assertEqual(Path(reopened["active_target"]), self.game.resolve())
                self.api.settings.path.parent.mkdir(parents=True, exist_ok=True)
                self.api.settings.path.write_bytes(b"{")
                self.assertEqual((await self.api.release_status(target, game, False, "42")).get("active_job"),
                                 "first-job")
                denied = await self.api.release_status(target, game, False, "43")
                self.assertTrue(denied["busy"])
                self.assertNotIn("active_job", denied)
                self.api.settings.path.unlink()
                self.assertFalse(self.api.download_status("first-job", True, "43")["ok"])
                for folder in [game, target]:
                    duplicate = await self.api.install(target, game_path=folder, owner="42",
                                                       release="nightly", job_id="second-job")
                    self.assertEqual(duplicate["error"], nightly.BUSY)
                self.assertFalse((await self.api.discard_partial(target, game, "bad", "42"))["ok"])
                self.assertTrue(self.api.download_status("first-job", True, "42")["ok"])
            finally:
                done.set()
            self.assertEqual((await task)["error"], nightly.CANCELLED)
        self.assertNotIn("active_job", await self.api.release_status(target, game, False, "42"))

    async def test_discard_only_same_saved_partial_after_reopening_service(self):
        game, target = str(self.game.parent), str(self.game)
        cache = self.api._partial(target, game, "42")
        partial, _ = cache.select("10.0.1-pre1_20261228_43c528c9", 123, "a" * 64)
        partial.write_bytes(b"first")
        api = service.OptiScalerService(ROOT, self.home / "settings/opti", self.api.runtime_dir,
                                        self.home, self.api.log)
        with patch.object(nightly, "latest") as check:
            saved = (await api.release_status(target, game, False, "42"))["partial"]
            self.assertEqual(saved["received"], 5)
            self.assertNotIn("partial", await api.release_status(target, game, False, "43"))
            self.assertFalse((await api.discard_partial(target, game, saved["revision"], "43"))["ok"])
            partial.write_bytes(b"changed")
            self.assertFalse((await api.discard_partial(target, game, saved["revision"], "42"))["ok"])
            self.assertTrue((await api.discard_partial(target, game, cache.info()["revision"], "42"))["ok"])
            self.assertFalse(partial.exists())
            check.assert_not_called()

    async def test_other_saved_folder_is_a_hint_only_for_the_same_account_and_game(self):
        game, folder = str(self.game.parent), str(self.game)
        cache = self.api._partial(folder, game, "42")
        file, _ = cache.select("10.0.1-pre1_20261228_43c528c9", 123, "a" * 64)
        file.write_bytes(b"partial")
        with patch.object(nightly, "latest") as fetch:
            status = await self.api.release_status(game, game, False, "42", [game, str(self.home), folder])
            self.assertEqual(status["other_partial"]["target"], folder)
            self.assertEqual(status["other_partial"]["received"], 7)
            self.assertNotIn("partial", status)
            for owner, choices in [("43", [folder]), ("42", [game, str(self.home)]), ("42", [])]:
                other = await self.api.release_status(game, game, False, owner, choices)
                self.assertNotIn("other_partial", other)
            self.assertIsNone(self.api.settings.get_target(game))
            self.assertTrue(file.exists())
            cache.discard(status["other_partial"]["revision"])
            fetch.assert_not_called()

    async def test_game_update_stops_switch_and_preserves_verified_download(self):
        target = str(self.game)
        exe = self.game / "Game.EXE"
        exe.write_bytes(b"old game")
        original = self.snapshot()
        def update_game(folder, logger, job):
            exe.write_bytes(b"updated by Steam")
            version = "10.0.1-pre1_20261228_43c528c9"
            path, _ = job.cache.select(version, 5, "b" * 64)
            path.write_bytes(b"saved")
            job.verified = job.cache.info()["revision"]
            return self.payload, version
        with patch.object(nightly, "prepare", side_effect=update_game), patch.object(installer, "install") as install:
            result = await self.api.install(target, release="nightly", game_path=target, owner="42")
            self.assertFalse(result["ok"])
            self.assertIn("게임 파일이 변경", result["error"])
            install.assert_not_called()
        original[exe] = b"updated by Steam"
        self.assertEqual(self.snapshot(), original)
        saved = (await self.api.release_status(target, target, False, "42"))["partial"]
        self.assertEqual(saved["received"], saved["total"])
        self.assertTrue((await self.api.discard_partial(target, target, saved["revision"], "42"))["ok"])

    async def test_manual_folder_survives_dropped_reply_without_changing_wiki_mode(self):
        game, target = str(self.game.parent), str(self.game)
        await self.api.set_auto_mode(game, True)
        ready, finish = threading.Event(), threading.Event()
        real_install = installer.install
        def pause_after_copy(*args, **kwargs):
            result = real_install(*args, **kwargs)
            ready.set()
            finish.wait(5)
            return result
        with patch.object(self.api, "ensure_payload", return_value=self.payload), \
                patch.object(installer, "install", side_effect=pause_after_copy):
            pending = asyncio.create_task(self.api.install(target, game_path=game))
            try:
                self.assertTrue(await asyncio.to_thread(ready.wait, 3))
                pending.cancel()
            finally:
                finish.set()
            with self.assertRaises(asyncio.CancelledError):
                await pending
        reopened = service.Settings(self.api.settings.path)
        self.assertEqual(reopened.get_target(game), target)
        self.assertTrue(reopened.get_pref(service._auto_key(game)))

    async def test_manual_install_does_not_replace_new_folder_choice(self):
        game, target = str(self.game.parent), str(self.game)
        async def change_target():
            await self.api.set_game_target(game, game)
            return self.payload
        with patch.object(self.api, "ensure_payload", side_effect=change_target), patch.object(installer, "install") as install:
            result = await self.api.install(target, game_path=game)
        self.assertFalse(result["ok"])
        install.assert_not_called()
        self.assertEqual(self.api.settings.get_target(game), game)

    async def test_folder_changed_during_file_commit_reports_partial_success(self):
        game, target = str(self.game.parent), str(self.game)
        real_install = installer.install
        def change_after_copy(*args, **kwargs):
            result = real_install(*args, **kwargs)
            service.Settings(self.api.settings.path).set_target(game, game)
            return result
        with patch.object(self.api, "ensure_payload", return_value=self.payload), \
                patch.object(installer, "install", side_effect=change_after_copy):
            result = await self.api.install(target, game_path=game)
        self.assertTrue(result["ok"])
        self.assertIn("target_error", result)
        self.assertEqual(self.api.settings.get_target(game), game)

    async def test_stable_install_locks_same_destination_under_a_shortcut_root(self):
        game, target = str(self.game.parent), str(self.game)
        ready, finish = asyncio.Event(), asyncio.Event()
        async def wait_for_payload():
            ready.set()
            await finish.wait()
            return self.payload
        with patch.object(self.api, "ensure_payload", side_effect=wait_for_payload):
            pending = asyncio.create_task(self.api.install(target, game_path=game))
            try:
                await asyncio.wait_for(ready.wait(), 2)
                other = await self.api.release_status(target, target)
                self.assertTrue(other["busy"])
                duplicate = await self.api.install(target, game_path=target, release="nightly")
                self.assertEqual(duplicate["error"], nightly.BUSY)
                self.assertFalse((await self.api.discard_partial(target, target, "stale"))["ok"])
            finally:
                finish.set()
            self.assertTrue((await pending)["ok"])
        self.assertNotIn("busy", await self.api.release_status(target, target))

    async def test_launch_backup_requires_the_previewed_install(self):
        async def record(expected):
            return await self.api.record_launch_options(str(self.game), "", "123", expected)

        stale = dict(filename="dxgi.dll", revision=installer.install_revision(self.game))
        self.assertTrue((await self.api.uninstall(str(self.game)))["ok"])
        self.assertFalse((await record(None))["ok"])
        installer.install(self.game, self.payload, "winmm.dll")
        self.assertFalse((await record(dict(filename="dxgi.dll")))["ok"])
        installer.install(self.game, self.payload, "dxgi.dll")
        self.assertFalse((await record(stale))["ok"])
        self.assertFalse(installer.read_launch_record(self.game)["recorded"])
        current = dict(filename="dxgi.dll", revision=installer.install_revision(self.game))
        self.assertTrue((await record(current))["written"])
        self.assertEqual((await record(dict(filename="dxgi.dll")))["value"], "")

    async def test_eclipse_member_of_displaced_directory_stays_visible(self):
        directory = self.game / "Licenses"
        directory.mkdir()
        external = directory / "other" / "Eclipse.txt"
        external.parent.mkdir()
        external.write_bytes(b"Eclipse")
        (self.payload / "Licenses").mkdir()
        (self.payload / "Licenses" / "Opti.txt").write_bytes(b"OptiScaler")
        self.overlap("licenses/other/Eclipse.txt")
        before = self.snapshot()
        with patch.object(self.api, "ensure_payload", return_value=self.payload):
            result = await self.api.install(str(self.game))
            self.assertIn("이클립스", result.get("error", ""))
            self.assertEqual(self.snapshot(), before)
            # If the folder is already managed, only OptiScaler's files are replaced.
            self.journal.unlink()
            directory.rename(self.home / "original")
            self.assertTrue((await self.api.install(str(self.game)))["ok"])
            external.parent.mkdir()
            external.write_bytes(b"Eclipse")
            self.overlap("Licenses/other/Eclipse.txt")
            self.assertTrue((await self.api.install(str(self.game)))["ok"])
            self.assertEqual(external.read_bytes(), b"Eclipse")

    async def test_remove_and_repair_protect_previous_proxy(self):
        self.overlap("DXGI.dll")
        before = self.snapshot()
        result = await self.api.uninstall(str(self.game))
        self.assertIn("이클립스", result["error"])
        with self.assertRaisesRegex(ValueError, "이클립스"):
            installer.install(self.game, self.payload, "winmm.dll", check_paths=self.api._check_eclipse_paths)
        self.assertEqual(before, self.snapshot())

    async def test_keep_ini(self):
        self.overlap(installer.INI_NAME)
        ini = self.game / installer.INI_NAME
        original = ini.read_bytes()
        self.assertIn("이클립스", (await self.api.uninstall(str(self.game)))["error"])
        self.assertTrue((await self.api.uninstall(str(self.game), False))["ok"])
        self.assertEqual(ini.read_bytes(), original)

    async def test_settings_collision(self):
        self.overlap(installer.INI_NAME)
        before = self.snapshot()
        result = await self.api.write_config(str(self.game), [
            dict(section="FrameGen", key="FGOutput", value="auto")])
        self.assertIn("이클립스", result["error"])
        self.assertEqual(before, self.snapshot())

    async def test_profile_restore_respects_eclipse_ownership(self):
        args = (str(self.game), str(self.game.parent), "Test")
        ini = self.game / installer.INI_NAME
        with patch.object(self.api, "get_auto_plan", return_value={"plan": {}}):
            initial = await self.api.config_profiles(*args)
            self.assertTrue(initial["ok"], initial)
            saved = await self.api.config_profiles(*args, "save", "A", initial["revision"])
            self.assertTrue(saved["ok"], saved)
            ini.write_bytes(ini.read_bytes() + b"\n[Framerate]\nFramerateLimit=45\n")
            preview = await self.api.config_profiles(*args)
            self.assertTrue(preview["slots"][0]["changes"])
            self.overlap(installer.INI_NAME)
            before = self.snapshot()
            result = await self.api.config_profiles(*args, "restore", "A", preview["revision"])
            self.assertFalse(result["ok"], result)
            self.assertIn("이클립스", result["error"])
            self.assertEqual(before, self.snapshot())
            # A second plugin can claim the INI after the initial check.
            self.overlap(installer.INI_NAME, "prefix")
            with patch.object(installer, "require_game_stopped",
                              side_effect=lambda *_: self.overlap(installer.INI_NAME)):
                late = await self.api.config_profiles(*args, "restore", "A", preview["revision"])
            self.assertFalse(late["ok"], late)
            self.assertIn("이클립스", late["error"])
            self.assertEqual(before, self.snapshot())
            self.overlap(installer.INI_NAME, "prefix")
            restored = await self.api.config_profiles(*args, "restore", "A", preview["revision"])
            self.assertTrue(restored["ok"], restored)
            self.assertEqual(restored["count"], 1)

    async def test_profile_rejects_replaced_proxy(self):
        (self.game / "dxgi.dll").write_bytes(b"OptiScaler replaced")
        with patch.object(self.api, "get_auto_plan", return_value={"plan": {}}):
            result = await self.api.config_profiles(str(self.game), str(self.game.parent), "Test")
        self.assertFalse(result["ok"], result)
        self.assertIn("DLL", result["error"])

    async def test_optional_removals(self):
        self.overlap("dinput8.dll")
        self.assertIn("이클립스", (await self.api.remove_reframework(str(self.game)))["error"])
        self.overlap(str(installer.PATCHER_REL))
        self.assertIn("이클립스", (await self.api.install_optipatcher(str(self.game), False))["error"])

    async def test_non_game_scope_does_not_block(self):
        self.overlap("dxgi.dll", "prefix")
        self.assertTrue((await self.api.uninstall(str(self.game)))["ok"])

    def test_zenless_launcher_is_not_the_game(self):
        root = self.home / "Zenless Zone Zero"
        folder = root / "games/ZenlessZoneZero Game"
        folder.mkdir(parents=True)
        (root / "HYP.exe").write_bytes(b"MZ")
        (folder / "helper.exe").write_bytes(b"MZ")
        def check():
            return self.api._auto_target_error(str(root), str(folder), root.name, installing=True)
        self.assertIn("ZenlessZoneZero.exe", check())
        (folder / "ZenlessZoneZero.exe").write_bytes(b"MZ")
        self.assertIsNone(check())

    def test_zenless_proton_plan(self):
        wiki = self.api.wiki
        snapshot = wiki.cached()
        entry = wiki.match("Zenless Zone Zero", snapshot["entries"])
        plan = service.autoplan.build(wiki.recommend_entry(entry, snapshot=snapshot))
        self.assertEqual(plan["filename"], "d3d12.dll")
        self.assertEqual(plan["launch_flags"], ["-use-d3d12"])
        self.assertNotIn("dxvk.conf", str(plan["unresolved"]))
        self.assertNotIn("dxvk.conf", str(plan["warnings"]))
        self.assertNotIn("Dxgi", [s["key"] for s in plan["settings"]])

    def test_wiki_online_game_warnings(self):
        client = self.api.wiki
        for title in ("디아블로 II: 레저렉션", "디아블로 4"):
            rec = client.recommend(title)
            self.assertIn("0.9.5", rec["detail"]["Known Issues"])
            warning = service.autoplan.build(rec)["warnings"][0]
            self.assertIn("0.9.5", warning)
            self.assertIn("서명된 v10", warning)
            self.assertIn("확인되지 않았습니다", warning)
        poe = service.autoplan.build(client.recommend("패스 오브 엑자일 2"))
        self.assertEqual(poe["filename"], "dxgi.dll")
        self.assertIn("부정행위", poe["warnings"][0])
        self.assertNotIn("winmm", poe["launch_options"])

    def test_nte_drops_old_engine_ini_workaround(self):
        rec = self.api.wiki.recommend("Neverness to Everness")
        self.assertEqual(rec["detail"]["Last Tested Version"], "v10")
        self.assertNotIn("UseNativeDX12", rec["detail"]["Known Issues"])
        plan = service.autoplan.build(rec)
        self.assertNotIn("Engine.ini", str(plan["unresolved"]))
        self.assertIn("dxvk.conf", str(plan["unresolved"]))

    def test_bridge_search_only(self):
        for row in self.api.wiki.cached()["entries"]:
            if row.get("bridge"):
                aliases = wiki.SEARCH_ALIASES[row["name"]]
                self.assertRegex(" ".join(aliases), "[가-힣]")
                for alias in aliases:
                    key = wiki._title_key(alias)
                    self.assertEqual(service._SEARCH_NAMES[key][0], row["name"])
                    self.assertNotIn(key, service._PATH_TITLES)
