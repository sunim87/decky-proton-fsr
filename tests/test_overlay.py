import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from test_backend import main


class OverlayTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.path = self.root / "mangohud.config"
        self.folder = self.root / "homebrew/plugins/Decky Proton FSR"
        self.folder.mkdir(parents=True)
        for key, value in [("_home", self.root), ("_plugin_dir", self.folder), ("_overlay_path", self.path)]:
            p = patch.object(main, key, return_value=value)
            p.start()
            self.addCleanup(p.stop)
        self.p = main.Plugin()
        await self.p._main()
        self.addAsyncCleanup(self.p._unload)

    async def test_manager_never_adopts_unimported_profiles(self):
        legacy = self.p.hud.folder.parent / "mangopeel_neo/config.json"
        legacy.parent.mkdir(parents=True)
        values = {"perAppSetting":{"123":{"index":2,"overwrite":True}},"paramSettings":{"1":{}}}
        legacy.write_text(json.dumps({"settings":values}))
        self.p.hud.load()
        self.assertFalse(await self.p.overlay_clear_game("123",2))
        self.assertFalse(self.p.hud.file.exists())
        self.assertEqual(await self.p.overlay_game_profiles(),{})
        self.assertTrue(await self.p.overlay_enable(False))
        self.assertEqual(await self.p.overlay_game_profiles(),values["perAppSetting"])
        self.assertTrue(await self.p.overlay_clear_game("123",2))
        self.assertEqual(await self.p.overlay_game_profiles(),{})
        self.assertEqual(json.loads(legacy.read_text())["settings"],values)

    async def test_manager_recovers_array_profile_without_renumbering(self):
        profiles=[{"index":1,"overwrite":False},None,{"index":2,"overwrite":True},{"index":3,"overwrite":True}]
        self.assertTrue(self.p.hud.persist(False,{"perAppSetting":profiles}))
        self.assertTrue(await self.p.overlay_clear_game("2",2))
        result=(await self.p.get_settings())["perAppSetting"]
        self.assertEqual(result,[profiles[0],None,None,profiles[3]])
        self.assertFalse(await self.p.overlay_clear_game("2",2))

    async def test_levels(self):
        self.assertFalse((await self.p.overlay_status())["enabled"])
        await self.p.overlay_enable(True)
        self.assertTrue(await self.p.SetOverwriteConfigs(["fps"] * 5))
        for i in range(5):
            raw = main.STEAM_CONFIG[i][-1]
            self.path.write_text(raw)
            self.p.hud.update()
            self.assertTrue(self.path.read_text().startswith(f"# decky_proton_fsr={i}"))
        await self.p.overlay_enable(False)
        self.assertEqual(self.path.read_text(), raw)

    async def test_editor_checks_missing_replies_and_fences_late_deliveries(self):
        await self.p.overlay_enable(True)
        editor, _ = await self.p.get_settings(True)
        value = {"currentTabRoute": "GPU"}
        self.assertTrue(await self.p.set_settings(value, [editor, 1]))
        self.assertTrue(await self.p.overlay_verify("settings", [editor, 1], value))
        self.assertFalse(await self.p.overlay_verify("settings", [editor, 3], {"currentTabRoute":"CPU"}))
        self.assertFalse(await self.p.set_settings({"currentTabRoute":"CPU"}, [editor, 3]))
        self.assertEqual(await self.p.get_settings(), value)
        self.assertTrue(await self.p.SetOverwriteConfigs(["fps"] * 5, [editor, 2]))
        self.assertTrue(await self.p.overlay_verify("all", [editor, 2], ["fps"] * 5))
        self.assertTrue(await self.p.SetOverwriteConfig(1, "gpu_stats", [editor, 5]))
        self.assertTrue(await self.p.SetOverwriteConfig(2, "cpu_stats", [editor, 4]))
        self.assertFalse(await self.p.SetOverwriteConfigs(["fps"] * 5, [editor, 4]))
        self.assertTrue(await self.p.overlay_verify(1, [editor, 5], "gpu_stats"))
        self.assertFalse(await self.p.overlay_verify(7, [editor, 6], "fps"))
        self.assertFalse(await self.p.overlay_verify("settings", None, value))
        other, loaded = await self.p.get_settings(True)
        self.assertEqual(loaded, value)
        self.assertFalse(await self.p.SetOverwriteConfig(1, "fps", [editor, 6]))
        self.assertFalse(await self.p.set_settings({}, [editor, 6]))
        self.assertTrue(await self.p.set_settings(value, [other, 1]))
        self.p.hud.file.write_text("{}")
        self.assertFalse(await self.p.overlay_verify("settings", [other, 1], value))

    async def test_missing_reply_cannot_confirm_a_numeric_override_as_enabled(self):
        self.assertTrue(await self.p.overlay_enable(True))
        editor, _ = await self.p.get_settings(True)
        old = {"perAppSetting": {"123": {"index": 2, "overwrite": 1}}}
        self.assertTrue(await self.p.set_settings(old, [editor, 1]))
        self.assertFalse((await self.p.overlay_game_profiles())["123"]["overwrite"])
        proposed = {"perAppSetting": {"123": {"overwrite": True, "index": 2}}}
        self.assertFalse(await self.p.overlay_verify("settings", [editor, 2], proposed))
        self.assertTrue(await self.p.set_settings(proposed, [editor, 3]))
        reordered = {"perAppSetting": {"123": {"index": 2, "overwrite": True}}}
        self.assertTrue(await self.p.overlay_verify("settings", [editor, 3], reordered))

    async def test_unknown(self):
        await self.p.overlay_enable(True)
        self.path.write_text("custom")
        self.p.hud.update()
        self.assertEqual(self.path.read_text(), "custom")
        for v in ("exec=bad", "include=bad", "output_folder=bad"):
            self.assertFalse(await self.p.SetOverwriteConfig(1, v))

    async def test_steam_metadata_variations(self):
        for index, pair in enumerate(main.STEAM_CONFIG):
            for raw in pair:
                lines = raw.splitlines()
                for header in (lines[:4], lines[1:2], lines[:1]+lines[2:4], [lines[0], "mangoapp_steam=1"]):
                    body = "\r\n".join(reversed(header + lines[4:]))
                    body = body.replace("=", " = ").replace("sharpness = 5", "sharpness = 9")
                    text = "\ufeff# Steam\n\n" + body + "\t# end\n"
                    self.assertEqual(main._overlay_level(text), index, text)

    async def test_steam_stable_and_beta_samples_from_steamos_issue_2474(self):
        raw = b"control=mangohud\nmangoapp_steam\nfsr_steam_sharpness=5\nnis_steam_sharpness=10\npreset=4\n"
        self.path.write_bytes(b"no_display")
        await self.p.overlay_enable(True)
        await self.p.SetOverwriteConfig(4, "custom_text=Test\nfps\n")
        self.p.hud.update()
        self.assertFalse((await self.p.overlay_status())["ready"])
        self.assertEqual(self.path.read_bytes(), b"no_display")
        self.path.write_bytes(raw)
        self.p.hud.update()
        self.assertEqual(await self.p.get_steamIndex(), 4)
        self.assertIn(b"custom_text=Test\n", self.path.read_bytes())
        await self.p.overlay_enable(False)
        self.assertEqual(self.path.read_bytes(), raw)

    async def test_reject_partial_conflicting_and_custom_presets(self):
        for raw in ("no_display", "preset=2", "control=mangohud\npreset=2", "mangoapp_steam\npreset=5",
                    "mangoapp_steam\npreset=3\ncustom_text=handwritten", "mangoapp_steam\npreset=4\npreset=4",
                    "mangoapp_steam\npreset=1\nno_display", "mangoapp_steam\npreset=1\npreset=3",
                    "mangoapp_steam\npreset=2\nfsr_steam_sharpness=3x", "mangoapp_steam\npreset=1\0",
                    "mangoapp_steam\ncontrol=other\npreset=3", "mangoapp_steam\nfps_only"):
            self.assertEqual(main._overlay_level(raw), -1, raw)

    async def test_stock_and_unchanged_custom_files_are_opened_read_only(self):
        await self.p.overlay_enable(True)
        await self.p.SetOverwriteConfig(3, "preset=3\n")
        raw = main.STEAM_CONFIG[3][0].replace("sharpness=5", "sharpness=2")
        self.path.write_bytes(raw.encode())
        original = Path.open
        modes = []
        def logged(path, mode="r", *args, **kwargs):
            if path == self.path:
                modes.append(mode)
            return original(path, mode, *args, **kwargs)
        with patch.object(Path, "open", logged):
            self.p.hud.update()
            self.p.hud.update()
            self.assertEqual(modes, ["r", "r"])
            self.assertEqual(self.path.read_bytes(), raw.encode())
            await self.p.SetOverwriteConfig(3, "fps\n")
            self.p.hud.update()
            self.assertEqual(modes.count("r+"), 1)
            self.p.hud.update()
            self.assertEqual(modes.count("r+"), 1)
            self.assertIn("control=mangohud\nmangoapp_steam\nfsr_steam_sharpness=2\nnis_steam_sharpness=10\nfps",
                          self.path.read_text())
            await self.p.SetOverwriteConfig(3, "preset=3\n")
            self.p.hud.update()
            self.assertEqual(self.path.read_bytes(), raw.encode())
            self.assertEqual(modes.count("r+"), 2)
            await self.p.overlay_enable(False)
            self.assertEqual(modes.count("r+"), 2)

    async def test_legacy_remapping_preserves_expanded_layout_and_metadata(self):
        await self.p.overlay_enable(True)
        raw = main.STEAM_CONFIG[2][0].replace("mangoapp_steam\n", "").replace("sharpness=10", "sharpness=1")
        self.path.write_bytes(raw.encode())
        for target in (1, 4, 0, 3, 2):
            await self.p.SetOverwriteConfig(2, f"preset={target}\n")
            self.p.hud.update()
            body = self.path.read_text()
            self.assertNotIn("mangoapp_steam", body)
            self.assertNotIn("preset=", body)
            self.assertTrue(body.strip().endswith(main.STEAM_CONFIG[target][0].split("\n",4)[4]))
            self.assertEqual(body.count("nis_steam_sharpness=1\n"), 1)
            self.assertEqual(await self.p.get_steamIndex(), 2)
        self.assertEqual(self.path.read_bytes(), raw.encode())

    async def test_keep_new_steam_preset_if_replaced_during_write(self):
        await self.p.overlay_enable(True)
        await self.p.SetOverwriteConfigs(["fps"] * 5)
        self.path.write_text(main.STEAM_CONFIG[1][1])
        changed = main.STEAM_CONFIG[4][1]
        original = Path.open
        def race(path, mode="r", *args, **kwargs):
            if mode == "r+" and path == self.path:
                with original(path, "w") as f:
                    f.write(changed)
            return original(path, mode, *args, **kwargs)
        with patch.object(Path, "open", race):
            self.p.hud.update()
        self.assertEqual(self.path.read_text(), changed)
        self.p.hud.update()
        self.assertEqual(await self.p.get_steamIndex(), 4)
        await self.p.overlay_enable(False)
        self.assertEqual(self.path.read_text(), changed)

    async def test_restore_rechecks_replaced_runtime_without_overwriting_steam(self):
        stock = main.STEAM_CONFIG[2][0].replace("sharpness=5", "sharpness=7").encode()
        changed = main.STEAM_CONFIG[4][1].encode()
        original_open = Path.open
        for replacement in ("same", "steam", "busy"):
            with self.subTest(replacement=replacement):
                self.path.write_bytes(stock)
                await self.p.overlay_enable(True)
                await self.p.SetOverwriteConfig(2, "fps")
                self.p.hud.update()
                applied = self.path.read_bytes()
                attempts = []

                def replace_before_open(path, mode="r", *args, **kwargs):
                    if path == self.path and mode == "r+":
                        if not attempts or replacement == "busy":
                            temp = self.root / "replacement"
                            temp.write_bytes(changed if replacement == "steam" else applied)
                            temp.replace(path)
                        attempts.append(mode)
                    return original_open(path, mode, *args, **kwargs)

                with patch.object(Path, "open", replace_before_open):
                    await self.p.overlay_enable(False)
                status = await self.p.overlay_status()
                if replacement == "busy":
                    self.assertIn("복원", status["error"])
                    self.assertEqual(self.path.read_bytes(), applied)
                else:
                    self.assertFalse(status["error"])
                    self.assertEqual(self.path.read_bytes(), changed if replacement == "steam" else stock)

    async def test_initial_hidden_requires_opt_in_and_restores_exact_bytes(self):
        for raw in (b"no_display", b"no_display\0", b"no_display\r\n", b"no_display\n"):
            self.path.write_bytes(raw)
            await self.p.overlay_enable(True)
            await self.p.SetOverwriteConfigs([f"preset={i}\n" for i in range(5)])
            self.p.hud.update()
            self.assertEqual((await self.p.overlay_status())["waiting"], "initial")
            for level in (0, False, -1, 5, "2"):
                self.assertFalse(await self.p.overlay_follow(level, True))
            self.assertFalse(await self.p.overlay_follow(3, False))
            self.assertEqual(self.path.read_bytes(), raw)
            self.assertTrue(await self.p.overlay_follow(2, True))
            for index in (4, 0, 3, 1):
                self.assertTrue(await self.p.overlay_follow(index, False))
                self.p.hud.update()
                self.assertTrue((await self.p.overlay_status())["compat"])
                self.assertTrue(self.path.read_text().endswith(f"preset={index}\n"))
                self.assertEqual(await self.p.get_steamIndex(), index)
            await self.p.overlay_enable(False)
            self.assertFalse(await self.p.overlay_follow(2, False))
            self.assertEqual(self.path.read_bytes(), raw)

    async def test_steam_resumes_control_while_compatibility_mode_is_active(self):
        self.path.write_bytes(b"no_display")
        await self.p.overlay_enable(True)
        await self.p.SetOverwriteConfigs(["fps"] * 5)
        self.p.hud.update()
        self.assertTrue(await self.p.overlay_follow(2, True))
        raw = main.STEAM_CONFIG[4][1].replace("sharpness=5", "sharpness=1")
        self.path.write_bytes(raw.encode())
        self.assertFalse(await self.p.overlay_follow(1, False))
        self.assertFalse((await self.p.overlay_status())["compat"])
        self.assertEqual(await self.p.get_steamIndex(), 4)
        await self.p.overlay_enable(False)
        self.assertEqual(self.path.read_bytes(), raw.encode())

    async def test_never_force_a_custom_file_or_follow_when_another_plugin_takes_over(self):
        await self.p.overlay_enable(True)
        await self.p.SetOverwriteConfigs(["fps"] * 5)
        self.path.write_bytes(b"no_display")
        self.p.hud.update()
        changed = b"no_display\ncustom_text=other"
        self.path.write_bytes(changed)
        self.assertFalse(await self.p.overlay_follow(2, True))
        self.assertEqual(self.path.read_bytes(), changed)
        self.assertEqual((await self.p.overlay_status())["waiting"], "unknown")
        self.path.write_bytes(b"no_display")
        self.p.hud.update()
        for detected in (None, True):
            with patch.object(main, "_overlay_conflict", return_value=detected):
                self.assertFalse(await self.p.overlay_follow(2, True))
        self.assertEqual(self.path.read_bytes(), b"no_display")

    async def test_compatibility_does_not_carry_over_to_the_next_session(self):
        await self.p.overlay_enable(True)
        await self.p.SetOverwriteConfigs(["fps"] * 5)
        self.path.write_bytes(b"no_display\0")
        self.p.hud.update()
        self.assertTrue(await self.p.overlay_follow(2, True))
        other = self.root / "other.config"
        other.write_bytes(b"no_display")
        with patch.object(main, "_overlay_path", return_value=other):
            await self.p.ReloadConfigPath()
            self.p.hud.update()
            self.assertFalse(await self.p.overlay_follow(3, False))
            self.assertFalse((await self.p.overlay_status())["compat"])
            self.assertEqual(other.read_bytes(), b"no_display")
            self.assertEqual(self.path.read_bytes(), b"no_display\0")

    async def test_previous_uncommented_markers_are_read_and_migrated(self):
        await self.p.overlay_enable(True)
        await self.p.SetOverwriteConfigs(["gpu_stats"] * 5)
        for prefix in ("decky_proton_fsr", "mangopeel_flag", "mangopeel_neo_flag"):
            self.path.write_bytes((prefix+"=2\nmangoapp_steam\nfps").encode())
            self.p.hud.last_written = None
            self.p.hud.update()
            self.assertEqual(await self.p.get_steamIndex(), 2)
            self.assertTrue(self.path.read_text().startswith("# decky_proton_fsr=2\n"))
            self.assertTrue(self.path.read_text().endswith("gpu_stats"))

    async def test_abrupt_loader_restart_recovers_exact_steam_layout_without_memory(self):
        for original in (main.STEAM_CONFIG[2][0], main.STEAM_CONFIG[2][1].replace("mangoapp_steam\n",""),
                         "\ufeff# Steam\n"+main.STEAM_CONFIG[2][1].replace("\n","\r\n")+"\n",
                         "no_display\0", "no_display\r\n"):
            self.path.write_bytes(original.encode())
            before = main.Overlay()
            before.enabled = True
            before.configs[2] = "fps\n"
            before.probe()
            if original.startswith("no_display"):
                before.compat_level = 2
                before.update(connect=True)
            else:
                before.update()
            self.assertTrue(self.path.read_text().startswith("# decky_proton_fsr=2"))
            # No unload hook ran. The new watcher has no in-memory backup.
            after = main.Overlay()
            after.enabled = True
            after.configs[2] = "cpu_stats\n"
            after.update()
            await after.stop()
            self.assertEqual(self.path.read_bytes(), original.encode())

    async def test_restart_does_not_clobber_changes_to_a_marked_file(self):
        self.path.write_bytes(main.STEAM_CONFIG[2][1].encode())
        before = main.Overlay()
        before.enabled = True
        before.configs[2] = "fps\n"
        before.update()
        applied = self.path.read_bytes()
        for raw in (applied + b"cpu_stats\n", applied.replace(b"=2\n", b"=1\n", 1),
                    applied.replace(b"# decky_restore=", b"# decky_restore=x", 1)):
            self.path.write_bytes(raw)
            after = main.Overlay()
            after.enabled = True
            after.configs = ["gpu_temp\n"] * 5
            after.update()
            self.assertEqual(after.level, -1)
            await after.stop()
            self.assertEqual(self.path.read_bytes(), raw)

    async def test_stalled_session_replaced_before_user_connects(self):
        self.path.write_bytes(b"no_display")
        await self.p.overlay_enable(True)
        await self.p.SetOverwriteConfigs(["fps"] * 5)
        self.p.hud.update()
        other = self.root / "new"
        other.write_bytes(b"no_display")
        with patch.object(main, "_overlay_path", return_value=other):
            self.assertFalse(await self.p.overlay_follow(2,True))
            self.assertEqual(self.path.read_bytes(),b"no_display")
            self.assertEqual(other.read_bytes(),b"no_display")

    async def test_session_replaced_between_compatibility_updates(self):
        self.path.write_bytes(b"no_display\0")
        await self.p.overlay_enable(True)
        await self.p.SetOverwriteConfigs(["fps"] * 5)
        self.p.hud.update()
        self.assertTrue(await self.p.overlay_follow(1, True))
        replacement = self.root / "next"
        replacement.write_bytes(b"no_display\n")
        with patch.object(main, "_overlay_path", return_value=replacement):
            # The next Gamescope probe has not run yet.
            self.assertFalse(await self.p.overlay_follow(4, False))
            self.assertFalse((await self.p.overlay_status())["compat"])
            self.assertEqual(self.path.read_bytes(), b"no_display\0")
            self.assertEqual(replacement.read_bytes(), b"no_display\n")

    async def test_displaced_recovery_comments_cannot_become_stock_or_legacy_presets(self):
        stock = main.STEAM_CONFIG[2][1]
        applied = main._render_hud(2, "preset=4\n", stock)
        marker, record, rest = applied.split("\n", 2)
        cases = (
            marker + "\n\n" + record + "\n" + rest,
            marker + "\n# manual edit\n" + record + "\n" + rest,
            marker + "\n" + record.replace("decky_restore=", "decky_restore =") + "\n" + rest,
            marker + "\n" + record[1:] + "\n" + rest,
            marker + "\n" + record[2:] + "\n" + rest,
            "mangopeel_neo_flag=2\n" + record + "\n" + rest,
            marker + "\n",
            "# manual edit\n" + applied,
            "\ufeff" + applied,
            record + "\n" + rest,
        )
        for raw in cases:
            with self.subTest(first=raw[:48]):
                self.path.write_bytes(raw.encode())
                h = main.Overlay()
                h.enabled = True
                h.configs = ["cpu_stats\n"] * 5
                h.update()
                self.assertEqual(h.level, -1)
                await h.stop()
                self.assertEqual(self.path.read_bytes(), raw.encode())

    async def test_disabling_immediately_after_loader_restart_restores_own_hud(self):
        original = main.STEAM_CONFIG[1][0].replace("sharpness=5","sharpness=7").encode()
        self.path.write_bytes(original)
        await self.p.overlay_enable(True)
        await self.p.SetOverwriteConfig(1, "fps\n")
        self.p.hud.update()
        self.assertNotEqual(self.path.read_bytes(), original)
        # Simulate a loader failure before unload, then disable before the
        # replacement frontend gets to register a watcher.
        self.p.hud.task.cancel()
        await self.p._main()
        self.assertTrue((await self.p.overlay_status())["enabled"])
        self.assertTrue(await self.p.overlay_enable(False))
        self.assertEqual(self.path.read_bytes(), original)

    async def test_unencodable_input_is_rejected_before_the_watcher_runs(self):
        await self.p.overlay_enable(True)
        await self.p.SetOverwriteConfig(1, "fps")
        self.assertFalse(await self.p.SetOverwriteConfig(1, "custom_text=\ud800"))
        self.assertEqual((await self.p.overlay_status())["invalidLevels"],[1])
        self.assertEqual(self.p.hud.configs[1],"fps")

    async def test_restarted_backend_ignores_late_editor_updates_before_activation(self):
        await self.p.overlay_enable(True)
        latest = {"currentTabRoute":"GPU"}
        self.assertTrue(await self.p.set_settings(latest))
        await self.p._unload()
        await self.p._main()
        h = self.p.hud
        original = h.file.read_bytes()
        self.assertTrue(h.enabled)
        self.assertFalse((await self.p.overlay_status())["running"])
        self.assertFalse(await self.p.set_settings({"currentTabRoute":"FPS"}))
        self.assertFalse(await self.p.SetOverwriteConfig(2,"fps"))
        self.assertFalse(await self.p.SetOverwriteConfigs(["gpu_stats"] * 5))
        self.assertFalse(await self.p.ReloadConfigPath())
        self.assertEqual(h.file.read_bytes(),original)
        self.assertEqual(await self.p.get_settings(),latest)
        self.assertEqual(h.configs, [""] * 5)
        self.assertTrue(await self.p.overlay_enable(True))
        self.assertTrue(await self.p.set_settings({"currentTabRoute":"RAM"}))
        self.assertTrue(await self.p.SetOverwriteConfig(2,"gpu_stats"))

    async def test_restart_rejects_a_checksummed_unknown_restore_payload(self):
        header = "# decky_proton_fsr=2\n"
        body = "mangoapp_steam\nfps"
        for invalid in ("custom_text=other", main.STEAM_CONFIG[4][-1], "mangoapp_steam\npreset=2\nfps"):
            raw = (header + main._recovery_line(header,body,invalid) + body).encode()
            self.path.write_bytes(raw)
            h = main.Overlay()
            h.enabled = True
            h.configs[2] = "cpu_stats"
            h.update()
            self.assertEqual(h.level, -1)
            await h.stop()
            self.assertEqual(self.path.read_bytes(), raw)

    async def test_import(self):
        other = self.folder.parent / "mangopeel_neo"
        other.mkdir()
        (other / "main.py").touch()
        legacy = self.p.hud.folder.parent / "mangopeel_neo/config.json"
        legacy.parent.mkdir(parents=True)
        data = {"paramSettings": {"1": {}}}
        raw = json.dumps({"settings": data})
        legacy.write_text(raw)
        await self.p._main()
        self.assertTrue((await self.p.overlay_status())["imported"])
        self.assertFalse(await self.p.overlay_enable(True))
        await self.p.overlay_enable(False)
        self.assertEqual(legacy.read_text(), raw)
        legacy.unlink()
        await self.p._main()
        self.assertEqual(await self.p.get_settings(), data)

    async def test_corrupt(self):
        f = self.p.hud.file
        f.parent.mkdir(parents=True)
        f.write_text("{")
        await self.p._main()
        self.assertFalse(await self.p.overlay_enable(True))
        self.assertEqual(f.read_text(), "{")

    async def test_write_failure(self):
        with patch.object(self.p.hud, "save", side_effect=PermissionError()):
            self.assertFalse(await self.p.overlay_enable(True))
            self.assertFalse(self.p.hud.enabled)
            self.assertIsNone(self.p.hud.task)
        self.assertTrue(await self.p.overlay_enable(True))
        with patch.object(self.p.hud, "save", side_effect=OSError()):
            self.assertFalse(await self.p.set_settings({"broken": 1}))
            self.assertEqual(await self.p.get_settings(), {})
            self.assertTrue((await self.p.overlay_status())["error"])
        self.assertTrue(await self.p.set_settings({"ok": 1}))
        self.assertFalse((await self.p.overlay_status())["error"])

    async def test_missing_runtime_is_not_level_zero(self):
        self.assertEqual(await self.p.get_steamIndex(), -1)
        self.path.write_text(main.STEAM_CONFIG[3][-1])
        await self.p.overlay_enable(True)
        self.p.hud.update()
        self.assertTrue((await self.p.overlay_status())["ready"])
        await self.p.overlay_enable(False)
        self.assertFalse((await self.p.overlay_status())["ready"])

    async def test_custom_sharpness(self):
        raw = main.STEAM_CONFIG[2][-1].replace("sharpness=5", "sharpness=8")
        self.path.write_text(raw)
        await self.p.overlay_enable(True)
        await self.p.SetOverwriteConfig(2, "fps")
        self.p.hud.update()
        self.assertEqual(await self.p.get_steamIndex(), 2)
        with patch.object(self.p.hud, "save", side_effect=PermissionError()):
            self.assertFalse(await self.p.overlay_enable(False))
        self.assertIsNone(self.p.hud.task)
        self.assertEqual(self.path.read_text(), raw)

    async def test_manifest_changes(self):
        other = self.folder.parent / "renamed"
        other.mkdir()
        f = other / "plugin.json"
        f.write_text('{"name":"Example"}')
        self.assertFalse(main._overlay_conflict())
        f.write_text('{"name":"MangoPeel Neo"}')
        self.assertTrue(main._overlay_conflict())

    async def test_profile_search_continues_after_bad_entry(self):
        cfg = {"profile": [{"active_in": None}, {"active_in": 123}]}
        self.assertTrue(main._profile(cfg, 123))
        self.assertIsNone(main._profile(cfg, 789))
        self.assertTrue(main._profile({"profile":[{"active_in": -2}]}, 4294967294))

    async def test_import_uses_latest_legacy_settings(self):
        legacy = self.p.hud.folder.parent / "mangopeel_neo/config.json"
        legacy.parent.mkdir(parents=True)
        legacy.write_text('{"settings":{"paramSettings":{"1":{}}}}')
        await self.p._main()
        latest = {"settings": {"paramSettings": {"4": {}}}}
        legacy.write_text(json.dumps(latest))
        await self.p.overlay_enable(False)
        self.assertEqual(await self.p.get_settings(), latest["settings"])
        self.assertEqual(json.loads(legacy.read_text()), latest)

    async def test_corrupt_optional_legacy_does_not_disable_the_editor(self):
        legacy = self.p.hud.folder.parent / "mangopeel_neo/config.json"
        legacy.parent.mkdir(parents=True)
        legacy.write_text("not json")
        await self.p._main()
        self.assertFalse((await self.p.overlay_status())["imported"])
        self.assertTrue(await self.p.overlay_enable(True))
        self.assertEqual(legacy.read_text(), "not json")

    async def test_delayed_updates_after_disable_cannot_override_next_session(self):
        await self.p.overlay_enable(True)
        await self.p.overlay_enable(False)
        self.assertFalse(await self.p.SetOverwriteConfig(2, "fps"))
        self.assertFalse(await self.p.SetOverwriteConfigs(["fps"] * 5))
        self.assertEqual(self.p.hud.configs, [""] * 5)

    async def test_disabling_restores_only_our_own_file_even_when_neo_arrives(self):
        raw = main.STEAM_CONFIG[1][-1]
        self.path.write_text(raw)
        await self.p.overlay_enable(True)
        await self.p.SetOverwriteConfig(1, "fps")
        self.p.hud.update()
        self.assertTrue(self.path.read_text().startswith("# decky_proton_fsr="))
        other = self.folder.parent / "mangopeel_neo"
        other.mkdir()
        (other / "main.py").touch()
        await self.p.overlay_enable(False)
        self.assertEqual(self.path.read_text(), raw)

    async def test_leave_other_plugins_live_config_alone(self):
        self.path.write_text(main.STEAM_CONFIG[2][-1])
        await self.p.overlay_enable(True)
        await self.p.SetOverwriteConfig(2, "fps")
        self.p.hud.update()
        external = "mangopeel_neo_flag=2\nfps\ncpu_stats"
        self.path.write_text(external)
        await self.p.overlay_enable(False)
        self.assertEqual(self.path.read_text(), external)

    async def test_runtime_changes_restore_previous_live_file(self):
        original = main.STEAM_CONFIG[2][-1].replace("sharpness=5", "sharpness=6")
        self.path.write_text(original)
        await self.p.overlay_enable(True)
        await self.p.SetOverwriteConfigs(["fps"] * 5)
        self.p.hud.update()
        self.assertTrue(self.path.read_text().startswith("# decky_proton_fsr=2"))
        second = self.root / "next" / "mangohud.config"
        second.parent.mkdir()
        second.write_text(main.STEAM_CONFIG[3][-1])
        with patch.object(main, "_overlay_path", return_value=second):
            await self.p.ReloadConfigPath()
            self.p.hud.update()
            self.assertTrue(second.read_text().startswith("# decky_proton_fsr=3"))
            self.assertEqual(self.path.read_text(), original)
            await self.p.overlay_enable(False)
            self.assertEqual(second.read_text(), main.STEAM_CONFIG[3][-1])

    async def test_conflict_manifest_replaced_with_same_timestamp(self):
        import os
        folder = self.folder.parent / "renamed"
        folder.mkdir()
        f = folder / "plugin.json"
        f.write_text('{"name":"Example Plugin"}')
        stamp = f.stat().st_mtime_ns
        self.assertFalse(main._overlay_conflict())
        temp = folder / "new"
        temp.write_text('{"name":"MangoPeel Neo"}')
        os.utime(temp, ns=(stamp, stamp))
        temp.replace(f)
        self.assertTrue(main._overlay_conflict())

    async def test_missing_legacy_source_after_preview_does_not_create_empty_copy(self):
        legacy = self.p.hud.folder.parent / "mangopeel_neo/config.json"
        legacy.parent.mkdir(parents=True)
        legacy.write_text('{"settings":{"paramSettings":{"1":{}}}}')
        await self.p._main()
        self.assertTrue((await self.p.overlay_status())["imported"])
        legacy.unlink()
        self.assertFalse(await self.p.overlay_enable(False))
        self.assertFalse(self.p.hud.file.exists())

    async def test_repair_corrupt_file_and_enable_without_loader_restart(self):
        f = self.p.hud.file
        f.parent.mkdir(parents=True)
        f.write_text("{")
        await self.p._main()
        self.assertFalse(await self.p.overlay_enable(True))
        f.write_text('{"enabled":false,"settings":{"currentTabRoute":"CPU"}}')
        self.assertTrue(await self.p.overlay_enable(True))
        self.assertEqual((await self.p.get_settings())["currentTabRoute"], "CPU")
        self.assertEqual((await self.p.overlay_status())["error"], "")

    async def test_runtime_failure_does_not_leave_an_enabled_but_idle_overlay(self):
        self.path.write_text(main.STEAM_CONFIG[2][-1])
        await self.p.overlay_enable(True)
        await self.p.SetOverwriteConfig(2, "fps")
        self.p.hud.update()
        with patch.object(self.p.hud, "save", side_effect=PermissionError()):
            self.assertFalse(await self.p.overlay_enable(False))
        self.assertFalse(self.p.hud.enabled)
        self.assertIn("저장", (await self.p.overlay_status())["error"])
        self.assertTrue(await self.p.overlay_enable(True))
        self.assertFalse((await self.p.overlay_status())["error"])

    async def test_legacy_settings_created_after_startup_and_removed(self):
        legacy = self.p.hud.folder.parent / "mangopeel_neo/config.json"
        self.assertFalse((await self.p.overlay_status())["imported"])
        legacy.parent.mkdir(parents=True)
        legacy.write_text('{"settings":{"paramSettings":{"1":{}}}}')
        self.assertTrue((await self.p.overlay_status())["imported"])
        legacy.unlink()
        self.assertFalse((await self.p.overlay_status())["imported"])
        self.assertFalse(self.p.hud.file.exists())

    async def test_unreadable_old_gamescope_does_not_block_reattachment(self):
        self.path.write_text(main.STEAM_CONFIG[1][-1])
        await self.p.overlay_enable(True)
        await self.p.SetOverwriteConfigs(["fps"] * 5)
        self.p.hud.update()
        self.path.write_bytes(b"\xff")
        second = self.root / "new.config"
        second.write_text(main.STEAM_CONFIG[3][-1])
        with patch.object(main, "_overlay_path", return_value=second):
            self.assertTrue(await self.p.ReloadConfigPath())
            self.p.hud.update()
            self.assertTrue(second.read_text().startswith("# decky_proton_fsr=3"))
            self.assertEqual(self.path.read_bytes(), b"\xff")
            await self.p.overlay_enable(False)
            self.assertEqual(second.read_text(), main.STEAM_CONFIG[3][-1])

    async def test_keep_external_changes_which_retain_our_header(self):
        self.path.write_text(main.STEAM_CONFIG[2][-1])
        await self.p.overlay_enable(True)
        await self.p.SetOverwriteConfig(2, "fps")
        self.p.hud.update()
        changed = self.path.read_text() + "\ncpu_stats"
        self.path.write_text(changed)
        self.p.hud.update()
        self.assertEqual(self.path.read_text(), changed)
        self.assertFalse((await self.p.overlay_status())["ready"])
        await self.p.overlay_enable(False)
        self.assertEqual(self.path.read_text(), changed)

    async def test_invalid_batch_and_individual_level_errors(self):
        await self.p.overlay_enable(True)
        self.assertTrue(await self.p.SetOverwriteConfigs(["fps"] * 5))
        self.assertFalse(await self.p.SetOverwriteConfigs(["fps"] * 4 + [""]))
        self.assertEqual(self.p.hud.configs, ["fps"] * 5)
        self.assertTrue((await self.p.overlay_status())["error"])
        self.assertEqual((await self.p.overlay_status())["invalidLevels"], [4])
        self.assertTrue(await self.p.SetOverwriteConfigs(["fps"] * 5))
        self.assertFalse((await self.p.overlay_status())["error"])
        self.assertFalse(await self.p.SetOverwriteConfig(2, "exec=bad"))
        self.assertFalse(await self.p.SetOverwriteConfig(3, "custom_text=ok\u2028gpu_stats"))
        self.assertTrue(await self.p.SetOverwriteConfig(2, "gpu_stats"))
        self.assertTrue((await self.p.overlay_status())["error"])
        self.assertEqual((await self.p.overlay_status())["invalidLevels"], [3])
        self.assertTrue(await self.p.SetOverwriteConfig(3, "cpu_stats"))
        self.assertFalse((await self.p.overlay_status())["error"])
        self.assertEqual((await self.p.overlay_status())["invalidLevels"], [])

    async def test_external_settings_survive_edits_and_disable_until_reopened(self):
        await self.p.overlay_enable(True)
        await self.p.set_settings({"currentTabRoute": "CPU"})
        f = self.p.hud.file
        original = f.read_bytes()
        replacement = original.replace(b'"CPU"', b'"GPU"')
        self.assertNotEqual(original, replacement)
        f.write_bytes(replacement)
        self.assertFalse(await self.p.set_settings({"currentTabRoute": "FPS"}))
        self.assertIn("변경", (await self.p.overlay_status())["error"])
        self.assertFalse(await self.p.overlay_enable(False))
        self.assertFalse(self.p.hud.enabled)
        self.assertEqual(f.read_bytes(), replacement)
        self.assertTrue(await self.p.overlay_enable(True))
        self.assertEqual((await self.p.get_settings())["currentTabRoute"], "GPU")
        self.assertFalse((await self.p.overlay_status())["error"])

    async def test_settings_updated_while_off_are_reloaded(self):
        await self.p.overlay_enable(True)
        await self.p.overlay_enable(False)
        f = self.p.hud.file
        f.write_text('{"enabled":false,"settings":{"currentTabRoute":"RAM"}}')
        self.assertTrue(await self.p.overlay_enable(True))
        self.assertEqual((await self.p.get_settings()).get("currentTabRoute"), "RAM")
        self.assertEqual(json.loads(f.read_text())["settings"], {"currentTabRoute":"RAM"})

    async def test_activation_after_restart_honors_settings_changed_before_attachment(self):
        f = self.p.hud.file
        f.parent.mkdir(parents=True)
        for enabled in (True, False):
            with self.subTest(enabled=enabled):
                f.write_text('{"enabled":true,"settings":{"currentTabRoute":"CPU"}}')
                await self.p._main()
                replacement = json.dumps({"enabled": enabled, "settings": {"currentTabRoute": "GPU"}})
                f.write_text(replacement)
                self.assertEqual(await self.p.overlay_enable(True), enabled)
                self.assertEqual((await self.p.overlay_status())["running"], enabled)
                self.assertEqual(await self.p.get_settings(), {"currentTabRoute": "GPU"})
                self.assertEqual(f.read_text(), replacement)
                await self.p._unload()

    async def test_damaged_settings_before_activation_leave_no_stale_running_hud(self):
        f = self.p.hud.file
        f.parent.mkdir(parents=True)
        f.write_text('{"enabled":true,"settings":{}}')
        original = main.STEAM_CONFIG[2][-1]
        self.path.write_bytes(main._render_hud(2, "fps", original).encode())
        await self.p._main()
        f.write_text("{")
        self.assertFalse(await self.p.overlay_enable(True))
        status = await self.p.overlay_status()
        self.assertFalse(status["enabled"] or status["running"])
        self.assertIn("overlay.json", status["error"])
        self.assertEqual(f.read_text(), "{")
        self.assertEqual(self.path.read_bytes(), original.encode())
        f.write_text('{"enabled":false,"settings":{}}')
        self.assertTrue(await self.p.overlay_enable(True))

    async def test_removed_settings_are_not_recreated_by_old_editor(self):
        await self.p.overlay_enable(True)
        f = self.p.hud.file
        f.unlink()
        self.assertFalse(await self.p.set_settings({"currentTabRoute":"RAM"}))
        self.assertFalse(await self.p.overlay_enable(False))
        self.assertFalse(f.exists())
        self.assertTrue(await self.p.overlay_enable(True))
        self.assertEqual(await self.p.get_settings(), {})

    async def test_invalid_numeric_settings_are_not_returned_to_javascript(self):
        f = self.p.hud.file
        f.parent.mkdir(parents=True)
        for bad in ("NaN", "Infinity", "1e999"):
            raw = '{"enabled":true,"settings":{"bad":'+bad+'}}'
            f.write_text(raw)
            await self.p._main()
            self.assertFalse(self.p.hud.enabled)
            self.assertFalse(await self.p.overlay_enable(True))
            self.assertEqual(f.read_text(), raw)
        f.write_text('{"enabled":false,"settings":{}}')
        self.assertTrue(await self.p.overlay_enable(True))
        body = f.read_bytes()
        self.assertFalse(await self.p.set_settings({"bad":float("nan")}))
        self.assertEqual(f.read_bytes(), body)

    async def test_crlf_overlay_presets_can_be_updated_and_restored(self):
        raw = main.STEAM_CONFIG[2][-1]
        self.path.write_text(raw)
        await self.p.overlay_enable(True)
        await self.p.SetOverwriteConfig(2, "fps\r\ncpu_stats\r\n")
        self.p.hud.update()
        await self.p.SetOverwriteConfig(2, "gpu_stats")
        self.p.hud.update()
        self.assertTrue(self.path.read_text().endswith("gpu_stats"))
        await self.p.overlay_enable(False)
        self.assertEqual(self.path.read_text(), raw)

    async def test_runtime_file_with_indented_external_header_is_preserved(self):
        self.path.write_text(main.STEAM_CONFIG[2][-1])
        await self.p.overlay_enable(True)
        await self.p.SetOverwriteConfig(2, "fps")
        self.p.hud.update()
        external = "  " + self.path.read_text() + "\ngpu_stats"
        self.path.write_text(external)
        self.p.hud.update()
        self.assertEqual(self.path.read_text(), external)
        await self.p.overlay_enable(False)
        self.assertEqual(self.path.read_text(), external)

    async def test_concurrent_disable_and_reenable_keep_the_new_watcher_alive(self):
        import asyncio
        await self.p.overlay_enable(True)
        await asyncio.sleep(0)
        stopped, started = await asyncio.gather(self.p.overlay_enable(False), self.p.overlay_enable(True))
        self.assertTrue(stopped and started)
        status = await self.p.overlay_status()
        self.assertTrue(status["enabled"])
        self.assertTrue(status["running"])
        self.assertTrue(await self.p.SetOverwriteConfig(2, "fps"))

    async def test_old_instance_ignores_delayed_events_after_unload(self):
        await self.p.overlay_enable(True)
        f = self.p.hud.file
        original = f.read_bytes()
        await self.p._unload()
        self.assertFalse(await self.p.set_settings({"currentTabRoute":"CPU"}))
        self.assertFalse(await self.p.overlay_enable(True))
        self.assertFalse(await self.p.SetOverwriteConfig(1,"fps"))
        self.assertEqual(f.read_bytes(), original)
        await self.p._main()
        self.assertTrue((await self.p.overlay_status())["enabled"])

    async def test_import_does_not_disable_an_overlay_created_after_the_preview(self):
        legacy = self.p.hud.folder.parent / "mangopeel_neo/config.json"
        legacy.parent.mkdir(parents=True)
        legacy.write_text('{"settings":{"paramSettings":{"1":{}}}}')
        self.assertTrue((await self.p.overlay_status())["imported"])
        own = self.p.hud.file
        own.parent.mkdir(parents=True)
        raw = '{"enabled":true,"settings":{"currentTabRoute":"GPU"}}'
        own.write_text(raw)
        self.assertFalse(await self.p.overlay_enable(False))
        self.assertEqual(own.read_text(), raw)
        self.assertFalse((await self.p.overlay_status())["imported"])

    async def test_malformed_settings_containers_are_not_replaced_with_defaults(self):
        f = self.p.hud.file
        f.parent.mkdir(parents=True)
        for broken in ({"paramSettings":"broken"}, {"perAppSetting":123},
                       {"paramSettings":{"2":{"paramMap":"bad"}}}):
            raw = json.dumps({"enabled":False,"settings":broken})
            f.write_text(raw)
            await self.p._main()
            self.assertFalse(await self.p.overlay_enable(True))
            self.assertIn("overlay.json", (await self.p.overlay_status())["error"])
            self.assertEqual(f.read_text(),raw)

    async def test_unusable_legacy_structure_does_not_offer_a_false_import(self):
        legacy = self.p.hud.folder.parent / "mangopeel_neo/config.json"
        legacy.parent.mkdir(parents=True)
        raw = '{"settings":{"paramSettings":{"invalid":{}}}}'
        legacy.write_text(raw)
        status = await self.p.overlay_status()
        self.assertFalse(status["imported"])
        self.assertIn("MangoPeel",status["error"])
        self.assertTrue(await self.p.overlay_enable(True))
        self.assertEqual(legacy.read_text(),raw)
        self.assertEqual(await self.p.get_settings(),{})

    async def test_neo_takeover_retries_a_temporary_restore_failure(self):
        import asyncio
        original = main.STEAM_CONFIG[2][-1]
        self.path.write_text(original)
        h = self.p.hud
        h.enabled = True
        h.configs[2] = "fps"
        h.update()
        self.assertTrue(self.path.read_text().startswith("# decky_proton_fsr="))
        real_update = h.update
        attempts = []
        def restore(value):
            attempts.append(value)
            if len(attempts)==1:
                raise PermissionError()
            real_update(value)
        with patch.object(main, "_overlay_conflict", return_value=True), \
                patch.object(h, "update", side_effect=restore), \
                patch.object(main.asyncio, "sleep", side_effect=[None, asyncio.CancelledError()]):
            with self.assertRaises(asyncio.CancelledError):
                await h.watch()
        self.assertEqual(self.path.read_text(), original)
        self.assertEqual(attempts,[True,True])

    async def test_renamed_mango_plugin_detected_from_normalized_manifest(self):
        other = self.folder.parent / "custom-folder"
        other.mkdir()
        (other / "plugin.json").write_text('{"name":"MangoPeel-NEO"}')
        self.assertTrue((await self.p.overlay_status())["conflict"])
        self.assertFalse(await self.p.overlay_enable(True))

    async def test_bad_branch_metadata_uses_the_default_config(self):
        with patch.object(Path, "read_text", side_effect=UnicodeDecodeError("utf8",b"\xff",0,1,"bad")):
            self.assertEqual(await self.p.get_steamChannel(), "main")

    async def test_restores_original_steam_bytes_including_mixed_newlines(self):
        raw = main.STEAM_CONFIG[2][-1].replace("\n","\r\n").replace("sharpness=5","sharpness=8")
        original = (raw + "\n").encode()
        self.path.write_bytes(original)
        await self.p.overlay_enable(True)
        await self.p.SetOverwriteConfig(2, "fps")
        self.p.hud.update()
        self.assertTrue(self.path.read_bytes().startswith(b"# decky_proton_fsr=2"))
        await self.p.SetOverwriteConfig(2, "fps\ncpu_stats")
        self.p.hud.update()
        await self.p.overlay_enable(False)
        self.assertEqual(self.path.read_bytes(), original)

    async def test_disabled_overlay_retry_keeps_the_previously_captured_steam_sharpness(self):
        raw = main.STEAM_CONFIG[3][0].replace("sharpness=5","sharpness=8")
        self.path.write_text(raw)
        await self.p.overlay_enable(True)
        await self.p.SetOverwriteConfig(3, "fps")
        self.p.hud.update()
        with patch.object(self.p.hud, "update", side_effect=PermissionError()):
            await self.p.overlay_enable(False)
        self.assertIn("복원", (await self.p.overlay_status())["error"])
        self.assertTrue(self.path.read_text().startswith("# decky_proton_fsr="))
        self.assertTrue(await self.p.overlay_enable(True))
        await self.p.SetOverwriteConfig(3, "cpu_stats")
        self.p.hud.update()
        await self.p.overlay_enable(False)
        self.assertEqual(self.path.read_text(),raw)

    async def test_unload_retries_failed_disable_only_for_unchanged_own_hud(self):
        original = main.STEAM_CONFIG[2][-1].encode()
        for edited in (False, True):
            with self.subTest(edited=edited):
                self.path.write_bytes(original)
                await self.p._main()
                await self.p.overlay_enable(True)
                await self.p.SetOverwriteConfig(2, "fps")
                self.p.hud.update()
                with patch.object(self.p.hud, "update", side_effect=PermissionError()):
                    await self.p.overlay_enable(False)
                self.assertTrue(self.path.read_bytes().startswith(b"# decky_proton_fsr="))
                expected = original
                if edited:
                    expected = self.path.read_bytes() + b"\ncpu_stats"
                    self.path.write_bytes(expected)
                await self.p._unload()
                self.assertEqual(self.path.read_bytes(), expected)

    async def test_unknown_plugin_permissions_are_distinct_from_a_known_conflict(self):
        with patch.object(Path,"iterdir",side_effect=PermissionError()):
            status = await self.p.overlay_status()
            self.assertTrue(status["conflict"])
            self.assertTrue(status.get("conflictUnknown"))
            self.assertFalse(await self.p.overlay_enable(True))
        other = self.folder.parent / "MangoPeel Neo"
        other.mkdir()
        (other / "main.py").touch()
        status = await self.p.overlay_status()
        self.assertTrue(status["conflict"])
        self.assertFalse(status["conflictUnknown"])

    async def test_missing_source_copy_error_survives_the_immediate_status_read(self):
        legacy = self.p.hud.folder.parent / "MangoPeel Neo/config.json"
        legacy.parent.mkdir(parents=True)
        legacy.write_text('{"settings":{"paramSettings":{"2":{}}}}')
        self.assertTrue((await self.p.overlay_status())["imported"])
        legacy.unlink()
        self.assertFalse(await self.p.overlay_enable(False))
        self.assertIn("복사할 MangoPeel 설정", (await self.p.overlay_status())["error"])
        legacy.write_text('{"settings":{"paramSettings":{"2":{}}}}')
        status = await self.p.overlay_status()
        self.assertTrue(status["imported"])
        self.assertFalse(status["error"])
