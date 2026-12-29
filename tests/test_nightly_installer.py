"""Local-only tests of v10 layouts, version switches and crash rollback."""
import errno
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1] / "opti"
sys.path.insert(0, str(ROOT / "py_modules"))
from optiscaler import installer, nightly, sdk_runtime
from optiscaler.inifile import IniFile
sys.path.pop(0)


VERSION = "10.0.1-pre1_20261228_43c528c9"
ASI = ROOT / "bin" / "OptiPatcher.asi"
NESTED = "OptiScaler/" + installer.FFX_UPSCALER_DLL
NESTED_ASI = "OptiScaler/plugins/OptiPatcher.asi"


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)


class NightlyInstaller(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.game = root / "game"
        self.game.mkdir()
        self.stable = root / "stable"
        self.nightly = root / "nightly"
        self.ini = self.game / installer.INI_NAME
        for folder, label in [(self.stable, b"095"), (self.nightly, b"v10")]:
            write(folder / "OptiScaler.dll", b"OptiScaler " + label)
            text = b"[Menu]\nOverlayMenu=auto\n[FSR]\nUpscalerIndex=auto\n"
            if folder == self.nightly:
                text += b"Fsr4Model=auto\nFsr4GpuSupport=auto\n"
            write(folder / installer.INI_NAME, text)
        write(self.stable / installer.FFX_UPSCALER_DLL, b"095-sdk")
        for name in nightly.LIBRARIES:
            write(self.nightly / name, b"MZ " + name.encode())
        write(self.nightly / "setup_linux.sh", b"not deployed")

    def install(self, version=VERSION, **kwargs):
        return installer.install(self.game, self.nightly, "dxgi.dll", version=version, **kwargs)

    def snapshot(self):
        return {p.relative_to(self.game): p.read_bytes() for p in self.game.rglob("*") if p.is_file()}

    def test_nested_files_patcher_and_offline_verification(self):
        result = self.install(optipatcher=ASI)
        self.assertTrue(result["optipatcher"]["installed"])
        self.assertEqual(VERSION, result["version"])
        self.assertEqual(VERSION, installer.detect(self.game)["version"])
        self.assertEqual(self.game / NESTED, installer.installed_upscaler(self.game))
        self.assertEqual(set(result["files"]), {"dxgi.dll", "OptiScaler.ini", NESTED_ASI, *nightly.LIBRARIES})
        self.assertFalse((self.game / "setup_linux.sh").exists())
        self.assertEqual(installer.read_manifest(self.game)["v10_ini"],
                         (self.nightly / installer.INI_NAME).read_bytes().decode())
        status = installer.verify_install(self.game, None)
        self.assertTrue(status["complete"], status["problems"])
        self.assertFalse(status["can_restore_sdk"])
        self.assertTrue(installer.set_optipatcher(self.game, None)["ok"])
        self.assertFalse((self.game / NESTED_ASI).exists())
        self.assertTrue(installer.set_optipatcher(self.game, ASI)["installed"])
        installer.uninstall(self.game)
        self.assertEqual([], list(self.game.iterdir()))

    def test_switch_channels_preserves_originals_and_compatible_settings(self):
        originals = {
            "dxgi.dll": b"game's proxy",
            "OptiScaler.ini": b"[Menu]\nOverlayMenu=true\n",
            installer.FFX_UPSCALER_DLL: b"game's own SDK",
            NESTED: b"pre-existing nested DLL",
            NESTED_ASI: b"manual v10 patcher",
            installer.PATCHER_REL: b"manual 0.9.5 patcher",
            "OptiScaler/plugins/Foo.asi": b"unmanaged plugin",
        }
        for name, data in originals.items():
            write(self.game / name, data)
        installer.install(self.game, self.stable, "dxgi.dll", optipatcher=ASI)
        self.install(optipatcher=ASI)
        self.assertEqual(originals[installer.FFX_UPSCALER_DLL], (self.game / installer.FFX_UPSCALER_DLL).read_bytes())
        self.assertEqual(originals[installer.PATCHER_REL], (self.game / installer.PATCHER_REL).read_bytes())
        ini = IniFile(self.ini)
        self.assertEqual("true", ini.get("Menu", "OverlayMenu"))
        self.assertEqual("ffx", ini.get("Upscalers", "Dx12Upscaler"))
        self.assertEqual("3", ini.get("FSR", "Fsr4Model"))
        self.assertIn("OptiScaler", ini.get("Libraries", "FfxDx12Path"))
        self.assertTrue(installer.verify_install(self.game, None)["complete"])
        stable = installer.install(self.game, self.stable, "dxgi.dll", optipatcher=ASI)
        self.assertEqual("0.9.5", stable["version"])
        self.assertTrue(stable["optipatcher"]["installed"])
        self.assertEqual(originals[NESTED], (self.game / NESTED).read_bytes())
        self.assertEqual(originals[NESTED_ASI], (self.game / NESTED_ASI).read_bytes())
        ini = IniFile(self.ini)
        self.assertEqual("true", ini.get("Menu", "OverlayMenu"))
        self.assertEqual("fsr31", ini.get("Upscalers", "Dx12Upscaler"))
        self.assertEqual("3", ini.get("FSR", "Fsr4ForceEnableInt8"))
        self.assertIsNone(ini.get("FSR", "Fsr4Model"))
        self.assertNotIn("OptiScaler", ini.get("Libraries", "FfxDx12Path"))
        installer.uninstall(self.game)
        for name, original in originals.items():
            self.assertEqual(original, (self.game / name).read_bytes(), name)

    def test_upgrade_and_repair_preserve_unrelated_files_and_modified_library(self):
        self.install()
        ini = IniFile(self.ini)
        ini.set("FSR", "Fsr4Model", "1")
        ini.save()
        write(self.game / "OptiScaler/plugins/my.asi", b"mine")
        modified = b"X" * (self.game / NESTED).stat().st_size
        write(self.game / NESTED, modified)
        self.assertEqual([NESTED], installer.verify_install(self.game, None)["problems"])
        result = self.install(version="10.0.2-pre1_20261230_abcdef01")
        self.assertEqual(modified, (self.game / result["preserved_folder"] / NESTED).read_bytes())
        self.assertEqual("1", IniFile(self.ini).get("FSR", "Fsr4Model"))
        self.assertTrue(installer.verify_install(self.game, None)["complete"])
        installer.uninstall(self.game)
        self.assertEqual(b"mine", (self.game / "OptiScaler/plugins/my.asi").read_bytes())

    def test_rollback_on_mid_switch_copy_failure(self):
        write(self.game / NESTED, b"unowned DLL")
        installer.install(self.game, self.stable, "dxgi.dll", optipatcher=ASI)
        before = self.snapshot()
        atomic_copy = installer.atomic_copy

        def fail(source, destination, **kwargs):
            if destination == self.game / nightly.LIBRARIES[-1]:
                raise OSError("disk full")
            atomic_copy(source, destination, **kwargs)

        with patch.object(installer, "atomic_copy", side_effect=fail), self.assertRaisesRegex(OSError, "disk full"):
            self.install(optipatcher=ASI)
        self.assertEqual(before, self.snapshot())

    def test_missing_runtime_or_eclipse_overlap_rejected_before_writes(self):
        blocked = self.nightly / nightly.LIBRARIES[0]
        blocked.unlink()
        with self.assertRaises(ValueError):
            self.install()
        write(blocked, b"MZ valid")

        def check_paths(target, names):
            self.assertIn(NESTED, names)
            self.assertIn(NESTED_ASI, names)
            raise ValueError("overlap")

        with self.assertRaisesRegex(ValueError, "overlap"):
            self.install(optipatcher=ASI, check_paths=check_paths)
        self.assertEqual([], list(self.game.iterdir()))

    def test_keep_ini_after_uninstall_then_reinstall_stable(self):
        self.install()
        installer.uninstall(self.game, remove_ini=False)
        self.assertEqual("3", IniFile(self.ini).get("FSR", "Fsr4Model"))
        installer.install(self.game, self.stable, "dxgi.dll")
        ini = IniFile(self.ini)
        self.assertIsNone(ini.get("FSR", "Fsr4Model"))
        self.assertEqual("3", ini.get("FSR", "Fsr4ForceEnableInt8"))
        self.assertEqual("fsr31", ini.get("Upscalers", "Dx12Upscaler"))

    def test_reinstall_nightly_retains_same_channel_ini_without_a_manifest(self):
        self.install()
        ini = IniFile(self.ini)
        ini.update({"FSR": {"Fsr4Model": "1", "Fsr4GpuSupport": "2"},
                    "Upscalers": {"Dx12Upscaler": "xess"}, "OtherPlugin": {"Mode": "mine"}})
        ini.save()
        before = self.ini.read_bytes()
        installer.uninstall(self.game, remove_ini=False)
        self.assertTrue(self.install(preserve_ini=True)["ini_preserved"])
        self.assertEqual(before, self.ini.read_bytes())
        self.assertTrue(installer.verify_install(self.game, None)["complete"])

    def test_repair_wrong_channel_ini_keeps_equivalent_settings_and_corrects_paths(self):
        self.install()
        write(self.ini, b"[FSR]\nFsr4ForceEnableInt8=2\n[Upscalers]\nDx12Upscaler=fsr31\n"
                        b"Dx11Upscaler=xess\n[Menu]\nOverlayMenu=true\n[Libraries]\nFfxDx12Path=old\n")
        self.assertEqual(["OptiScaler.ini"], installer.verify_install(self.game, None)["problems"])
        self.install()
        ini = IniFile(self.ini)
        self.assertEqual("2", ini.get("FSR", "Fsr4Model"))
        self.assertEqual("3", ini.get("FSR", "Fsr4GpuSupport"))
        self.assertEqual("xess", ini.get("Upscalers", "Dx11Upscaler"))
        self.assertEqual("ffx", ini.get("Upscalers", "Dx12Upscaler"))
        self.assertEqual("true", ini.get("Menu", "OverlayMenu"))
        self.assertIn("OptiScaler", ini.get("Libraries", "FfxDx12Path"))
        self.assertTrue(installer.verify_install(self.game, None)["complete"])
        nightly_ini = self.ini.read_bytes()
        installer.install(self.game, self.stable, "dxgi.dll")
        write(self.ini, nightly_ini)
        self.assertIn("OptiScaler.ini", installer.verify_install(self.game, self.stable)["problems"])
        installer.install(self.game, self.stable, "dxgi.dll")
        stable = IniFile(self.ini)
        self.assertEqual("2", stable.get("FSR", "Fsr4ForceEnableInt8"))
        self.assertEqual("xess", stable.get("Upscalers", "Dx11Upscaler"))
        self.assertNotIn("OptiScaler.ini", installer.verify_install(self.game, self.stable)["problems"])

    def test_suggest_only_validated_missing_proxy_record(self):
        self.install()
        (self.game / "dxgi.dll").unlink()
        info = installer.detect(self.game)
        self.assertFalse(info["installed"])
        self.assertTrue(info["incomplete_install"])
        self.assertEqual(VERSION, info["recorded_version"])
        self.assertEqual("dxgi.dll", info["recorded_filename"])
        manifest = installer.read_manifest(self.game)
        for invalid in [dict(manifest, payload_sha256={}), dict(manifest, filename="bogus.dll"),
                        dict(manifest, optiscaler_version="10.bad\nfile")]:
            installer._write_manifest(self.game, invalid)
            info = installer.detect(self.game)
            self.assertNotIn("recorded_version", info)
            self.assertNotIn("recorded_filename", info)

    def test_repair_conflicting_fp8_model_only(self):
        self.install()
        for support in ("2", "3", "4"):
            ini = IniFile(self.ini)
            ini.update({"FSR": {"Fsr4Model": "0", "Fsr4GpuSupport": support},
                        "Upscalers": {"Dx12Upscaler": "xess"}, "Extra": {"Mode": "custom"}})
            ini.save()
            before = self.ini.read_bytes()
            self.assertEqual(["OptiScaler.ini"], installer.verify_install(self.game, None)["problems"])
            self.install()
            self.assertEqual(before.replace(b"Fsr4Model=0", b"Fsr4Model=auto"), self.ini.read_bytes())
            self.assertTrue(installer.verify_install(self.game, None)["complete"])

    def test_disabled_int8_is_not_an_fp8_request(self):
        installer.install(self.game, self.stable, "dxgi.dll")
        ini = IniFile(self.ini)
        ini.set("FSR", "Fsr4ForceEnableInt8", "0")
        ini.save()
        self.install()
        self.assertEqual("0", IniFile(self.ini).get("FSR", "Fsr4GpuSupport"))
        self.assertEqual("auto", IniFile(self.ini).get("FSR", "Fsr4Model"))
        installer.install(self.game, self.stable, "dxgi.dll")
        self.assertEqual("0", IniFile(self.ini).get("FSR", "Fsr4ForceEnableInt8"))

    def test_automatic_model_survives_both_channel_switches(self):
        installer.install(self.game, self.stable, "dxgi.dll")
        ini = IniFile(self.ini)
        ini.set("FSR", "Fsr4ForceEnableInt8", "auto")
        ini.save()
        self.install()
        nightly_ini = IniFile(self.ini)
        self.assertEqual("auto", nightly_ini.get("FSR", "Fsr4GpuSupport"))
        self.assertEqual("auto", nightly_ini.get("FSR", "Fsr4Model"))
        installer.install(self.game, self.stable, "dxgi.dll")
        self.assertEqual("auto", IniFile(self.ini).get("FSR", "Fsr4ForceEnableInt8"))

    def test_explicit_auto_upscalers_survive_both_channel_switches(self):
        installer.install(self.game, self.stable, "dxgi.dll")
        auto = dict.fromkeys(("Dx11Upscaler", "Dx12Upscaler", "VulkanUpscaler"), "auto")
        ini = IniFile(self.ini)
        ini.update({"Upscalers": auto})
        ini.save()
        self.install()
        self.assertEqual(auto, IniFile(self.ini).to_dict()["Upscalers"])
        installer.install(self.game, self.stable, "dxgi.dll")
        self.assertEqual(auto, IniFile(self.ini).to_dict()["Upscalers"])

    def test_channel_switch_retains_only_external_ini_sections_when_requested(self):
        with (self.nightly / installer.INI_NAME).open("ab") as stream:
            stream.write(b"\n[NightlyOnly]\nInternalOption=auto\n")
        installer.install(self.game, self.stable, "dxgi.dll")
        extra = (b'[OtherMod]\n; custom settings\nPath = "a ; b"\n'
                 b'[OtherMod]\nMode=mine\n')
        with self.ini.open("ab") as stream:
            stream.write(b"\n" + extra)
        for _ in range(2):
            self.install()
            self.assertEqual(1, self.ini.read_bytes().count(extra))
            self.assertEqual("auto", IniFile(self.ini).get("NightlyOnly", "InternalOption"))
            installer.install(self.game, self.stable, "dxgi.dll")
            self.assertEqual(1, self.ini.read_bytes().count(extra))
            self.assertNotIn(b"[NightlyOnly]", self.ini.read_bytes())
            self.assertNotIn(b"Fsr4GpuSupport", self.ini.read_bytes())
        self.install(preserve_ini=False)
        self.assertNotIn(b"[OtherMod]", self.ini.read_bytes())

    def test_partial_repair_keeps_other_mod_settings_and_custom_paths(self):
        self.install()
        ini = IniFile(self.ini)
        ini.update({"OtherMod": {"Enabled": "true"}, "Libraries": {"FfxDx12Path": r".\custom\loader.dll"}})
        ini.save()
        for old, new in ((b"Fsr4Model=3", b"; missing"), (b"Fsr4GpuSupport=4", b"; missing"),
                         (b"Dx12Upscaler=ffx", b"Dx12Upscaler=fsr31")):
            before = self.ini.read_bytes()
            self.assertIn(old, before)
            self.ini.write_bytes(before.replace(old, new))
            self.assertEqual(["OptiScaler.ini"], installer.verify_install(self.game, None)["problems"])
            self.install()
            fixed = IniFile(self.ini)
            self.assertEqual("true", fixed.get("OtherMod", "Enabled"))
            self.assertEqual(r".\custom\loader.dll", fixed.get("Libraries", "FfxDx12Path"))
            self.assertEqual("ffx", fixed.get("Upscalers", "Dx12Upscaler"))
            self.assertTrue(installer.verify_install(self.game, None)["complete"])

    def test_onimusha_path_migration_also_repairs_invalid_model(self):
        installer.install(self.game, self.stable, "dxgi.dll")
        ini = IniFile(self.ini)
        ini.set("FSR", "Fsr4ForceEnableInt8", "9")
        ini.save()
        write(self.game / "OnimushaWotS.exe", b"game")
        installer.install(self.game, self.stable, "dxgi.dll")
        fixed = IniFile(self.ini)
        self.assertEqual("auto", fixed.get("FSR", "Fsr4ForceEnableInt8"))
        self.assertEqual("false", fixed.get("Menu", "OverlayMenu"))
        self.assertEqual("fsr31", fixed.get("Upscalers", "VulkanUpscaler"))
        for key, path in sdk_runtime.compatibility_defaults(self.game)["Libraries"].items():
            self.assertEqual(path, fixed.get("Libraries", key))
        self.assertTrue((self.game / sdk_runtime.ONIMUSHA_SDK_DIR / installer.FFX_UPSCALER_DLL).exists())

    def test_repair_invalid_model_setting_leaves_other_settings_alone(self):
        self.install()
        for key, invalid in (("Fsr4Model", "4"), ("Fsr4GpuSupport", "-9")):
            ini = IniFile(self.ini)
            ini.update({"FSR": {key: invalid}, "OtherPlugin": {"Mode": "mine"},
                        "Libraries": {"FfxDx12Path": r".\custom\amd_fidelityfx_dx12.dll"}})
            ini.save()
            before = self.ini.read_bytes()
            self.assertEqual(["OptiScaler.ini"], installer.verify_install(self.game, None)["problems"])
            self.install()
            self.assertEqual(before.replace(f"{key}={invalid}".encode(), f"{key}=auto".encode()),
                             self.ini.read_bytes())
            self.assertTrue(installer.verify_install(self.game, None)["complete"])

    def test_stable_model_out_of_range_requires_repair(self):
        installer.install(self.game, self.stable, "dxgi.dll")
        ini = IniFile(self.ini)
        ini.update({"FSR": {"Fsr4ForceEnableInt8": "9"}, "OtherPlugin": {"Mode": "mine"}})
        ini.save()
        self.assertIn("OptiScaler.ini", installer.verify_install(self.game, self.stable)["problems"])
        installer.install(self.game, self.stable, "dxgi.dll")
        self.assertEqual("auto", IniFile(self.ini).get("FSR", "Fsr4ForceEnableInt8"))
        self.assertEqual("mine", IniFile(self.ini).get("OtherPlugin", "Mode"))
        self.assertNotIn("OptiScaler.ini", installer.verify_install(self.game, self.stable)["problems"])

    def test_repair_stale_loader_paths_in_both_directions(self):
        self.install()
        for v10 in (True, False):
            if not v10:
                installer.install(self.game, self.stable, "dxgi.dll")
            root = sdk_runtime.defaults_for(self.game)["Libraries"]
            nested = sdk_runtime.v10_defaults(self.game)["Libraries"]
            old, expected = (root, nested) if v10 else (nested, root)
            ini = IniFile(self.ini)
            ini.update({"OtherPlugin": {"Mode": "mine"}, "Libraries": {
                "FfxDx12Path": old["FfxDx12Path"].upper().replace("\\", "/"),
                "FfxDx12SRPath": old["FfxDx12SRPath"],
                "FfxVkPath": r".\custom\amd_fidelityfx_vk.dll"}})
            ini.save()
            payload = None if v10 else self.stable
            self.assertIn("OptiScaler.ini", installer.verify_install(self.game, payload)["problems"])
            if v10:
                self.install()
            else:
                installer.install(self.game, self.stable, "dxgi.dll")
            fixed = IniFile(self.ini)
            self.assertNotIn("OptiScaler.ini", installer.verify_install(self.game, payload)["problems"])
            self.assertEqual("mine", fixed.get("OtherPlugin", "Mode"))
            for key in ("FfxDx12Path", "FfxDx12SRPath"):
                self.assertEqual(expected[key], fixed.get("Libraries", key))
            self.assertEqual(r".\custom\amd_fidelityfx_vk.dll", fixed.get("Libraries", "FfxVkPath"))

    def test_low_space_includes_rollback_and_migration_before_staging(self):
        write(self.stable / "OptiScaler.dll", b"OptiScaler" + b"X" * 1024**2)
        installer.install(self.game, self.stable, "dxgi.dll")
        before = self.snapshot()
        with patch.object(installer.shutil, "disk_usage") as usage, \
                patch.object(installer.tempfile, "mkdtemp") as stage:
            usage.return_value.free = 3 * 1024**2
            with self.assertRaisesRegex(ValueError, "MiB"):
                self.install()
            usage.assert_called_once_with(self.game.resolve())
            stage.assert_not_called()
        self.assertEqual(before, self.snapshot())
        self.assertFalse(list(self.game.glob("decky-before-*.zip")))

    def test_switch_failure_does_not_roll_back_a_new_unrelated_mod(self):
        self.install(optipatcher=ASI)
        before = self.snapshot()
        added = self.game / "OptiScaler/other/mod.ini"

        def fail(*args):
            write(added, b"new setting")
            raise OSError("commit failed")

        with patch.object(installer, "_write_manifest", side_effect=fail), self.assertRaisesRegex(OSError, "commit failed"):
            installer.install(self.game, self.stable, "dxgi.dll")
        self.assertEqual({**before, added.relative_to(self.game): b"new setting"}, self.snapshot())
        self.assertTrue(installer.verify_install(self.game, None)["complete"])

    def test_rollback_from_stable_keeps_concurrent_files_in_shared_folder(self):
        member = "Licenses/XeSS_LICENSE.txt"
        write(self.stable / member, b"original license")
        installer.install(self.game, self.stable, "dxgi.dll")
        # Exercise the earlier 0.9.5 layout that recorded only the directory.
        manifest = installer.read_manifest(self.game)
        manifest["files"].remove(member)
        installer._write_manifest(self.game, manifest)
        for method in ("_write_manifest", "restore_backups"):
            before = self.snapshot()
            added = self.game / "Licenses" / method / "settings.ini"

            def fail(*args, **kwargs):
                write(added, b"unrelated settings")
                raise OSError("transaction interrupted")

            with patch.object(installer, method, side_effect=fail), self.assertRaisesRegex(OSError, "interrupted"):
                if method == "_write_manifest":
                    self.install()
                else:
                    installer.uninstall(self.game)
            self.assertEqual({**before, added.relative_to(self.game): b"unrelated settings"}, self.snapshot())

    def test_rollback_busy_path_retries_only_if_destination_still_free(self):
        original = self.game / "Licenses"
        parked = self.game / "parked"
        write(original / "mod/game.txt", b"original")
        replace = installer.os.replace
        for collision in (True, False):
            def busy_once(src, dst):
                if move.call_count == 1:
                    if collision:
                        write(parked, b"other")
                    raise OSError(errno.EBUSY, "busy")
                replace(src, dst)
            with patch.object(installer.os, "replace", side_effect=busy_once) as move:
                if collision:
                    with self.assertRaises(FileExistsError):
                        installer._rollback_move(original, parked)
                    self.assertEqual(parked.read_bytes(), b"other")
                    self.assertEqual(move.call_count, 1)
                    parked.unlink()
                else:
                    installer._rollback_move(original, parked)
                    self.assertEqual((parked / "mod/game.txt").read_bytes(), b"original")
                    self.assertEqual(move.call_count, 2)

    def test_rollback_preserves_additions_when_original_folder_was_stashed(self):
        write(self.stable / "Licenses/XeSS_LICENSE.txt", b"managed")
        for case in ("first", "repair", "switch", "uninstall"):
            with self.subTest(case=case):
                target = self.game / case
                write(target / "Licenses/mod/game.txt", b"original")
                if case != "first":
                    installer.install(target, self.stable, "dxgi.dll")
                before = self.snapshot()
                added = target / "Licenses/mod/new.ini"
                restore = installer.restore_backups

                def fail(*args, **kwargs):
                    if case == "uninstall":
                        restore(*args, **kwargs)
                    write(added, b"new")
                    raise OSError("commit interrupted")

                method = "restore_backups" if case == "uninstall" else "_write_manifest"
                with patch.object(installer, method, side_effect=fail), self.assertRaisesRegex(OSError, "interrupted"):
                    if case == "uninstall":
                        installer.uninstall(target)
                    elif case == "switch":
                        installer.install(target, self.nightly, "dxgi.dll", version=VERSION)
                    else:
                        installer.install(target, self.stable, "dxgi.dll")
                self.assertEqual({**before, added.relative_to(self.game): b"new"}, self.snapshot())

    def test_rollback_to_stable_only_removes_the_files_it_installed(self):
        write(self.stable / "Licenses/XeSS_LICENSE.txt", b"managed")
        for case in ("fresh", "repair", "switch", "onimusha"):
            with self.subTest(case=case):
                target = self.game / case
                target.mkdir()
                folder = "Licenses"
                if case == "repair":
                    installer.install(target, self.stable, "dxgi.dll")
                elif case == "switch":
                    installer.install(target, self.nightly, "dxgi.dll", version=VERSION)
                elif case == "onimusha":
                    write(target / "OnimushaWotS.exe", b"game")
                    folder = sdk_runtime.ONIMUSHA_SDK_DIR
                before = self.snapshot()
                added = target / folder / "other-mod/settings.ini"

                def fail(*args):
                    write(added, b"other mod")
                    raise OSError("commit interrupted")

                with patch.object(installer, "_write_manifest", side_effect=fail), self.assertRaisesRegex(OSError, "interrupted"):
                    installer.install(target, self.stable, "dxgi.dll")
                self.assertEqual({**before, added.relative_to(self.game): b"other mod"}, self.snapshot())

    def test_invalid_record_wont_delete_unowned_files_or_forget_hashes(self):
        self.install()
        write(self.game / "native.dll", b"original")
        write(self.game / installer.REFRAMEWORK_DLL, b"manual mod")
        manifest = installer.read_manifest(self.game)
        for altered in (
            dict(manifest, files=[*manifest["files"], "native.dll"]),
            dict(manifest, files=[*manifest["files"], installer.REFRAMEWORK_DLL]),
            dict(manifest, files=[*manifest["files"], NESTED]),
            dict(manifest, live_asi=True),
            dict(manifest, files=[name for name in manifest["files"] if name != NESTED]),
            dict(manifest, payload_sha256={}),
            dict(manifest, payload_sha256={**manifest["payload_sha256"], NESTED: "Z" * 64}),
            dict(manifest, optiscaler_version="0.9.5"),
        ):
            installer._write_manifest(self.game, altered)
            before = self.snapshot()
            with self.assertRaises(ValueError):
                installer.verify_install(self.game, None)
            with self.assertRaises(ValueError):
                installer.uninstall(self.game)
            with self.assertRaises(ValueError):
                self.install()
            self.assertEqual(before, self.snapshot())

    def test_removal_preserves_modified_patcher_if_its_hash_is_missing(self):
        self.install(optipatcher=ASI)
        manifest = installer.read_manifest(self.game)
        manifest["payload_sha256"].pop(NESTED_ASI)
        installer._write_manifest(self.game, manifest)
        write(self.game / NESTED_ASI, b"user patcher")
        result = installer.uninstall(self.game)
        self.assertEqual(b"user patcher", (self.game / result["preserved_folder"] / NESTED_ASI).read_bytes())

    def test_corruption_during_copy_aborts_install_and_restores_originals(self):
        write(self.game / NESTED, b"game DLL")
        before = self.snapshot()
        copy = installer.atomic_copy

        def corrupt(source, destination, **kwargs):
            copy(source, destination, **kwargs)
            if destination == self.game / NESTED:
                destination.write_bytes(b"damaged")

        with patch.object(installer, "atomic_copy", side_effect=corrupt), self.assertRaises(ValueError):
            self.install()
        self.assertEqual(before, self.snapshot())

    def test_onimusha_uses_v10_subfolder_and_rejects_stable_sdk_restore(self):
        write(self.game / "OnimushaWotS.exe", b"game")
        self.install()
        self.assertFalse((self.game / sdk_runtime.ONIMUSHA_SDK_DIR).exists())
        self.assertEqual("ffx", IniFile(self.ini).get("Upscalers", "VulkanUpscaler"))
        with self.assertRaisesRegex(ValueError, "v10"):
            installer._replace_fsr4(self.game, self.stable / installer.FFX_UPSCALER_DLL, {})
        installer.uninstall(self.game)
        self.assertEqual([self.game / "OnimushaWotS.exe"], list(self.game.iterdir()))
