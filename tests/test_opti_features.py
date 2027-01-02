"""v10 options, anti-cheat detection and the faster FSR 4.1.2 Lite builds."""
import hashlib
import json
import logging
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[1] / "opti"
sys.path.insert(0, str(ROOT / "py_modules"))
from optiscaler import anticheat, constants, fsr4build, installer, nightly, schema, sdk_runtime, service, wiki
from optiscaler.inifile import IniFile
sys.path.pop(0)

DECK = dict(vendor="amd", generation="RDNA2", gfx="gfx1033", names=["Steam Deck"])


class V10Options(unittest.TestCase):
    def test_every_entry_has_a_usable_type(self):
        rows = json.loads((ROOT / "py_modules/optiscaler/v10_options.json").read_text(encoding="utf8"))
        ids = [(row["section"], row["key"]) for row in rows]
        self.assertEqual(len(ids), len(set(ids)))
        for row in rows:
            meta = schema.V10_OVERRIDES[row["section"], row["key"]]
            with self.subTest(row=row):
                self.assertIn(meta["type"], {"list", *(item["type"] for item in schema.SCHEMA.values())})
                self.assertTrue(schema.valid(meta, "auto"))
                for value in row.get("options") or []:
                    self.assertTrue(schema.valid(meta, value))

    def test_names_survive_a_round_trip_between_versions(self):
        stable = {"FrameGen": {"FGInput": "nukems", "FGOutput": "nukems"}, "Nukems": {"MakeDepthCopy": "true"}}
        v10 = nightly.switch_names(stable, True)
        self.assertEqual(v10["NvngxFG"]["MakeDepthCopy"], "true")
        for key, wanted in [("FGInput", "nvngxfg"), ("FGOutput", "auto")]:
            meta, value = nightly.setting("FrameGen", key, v10["FrameGen"][key], schema.SCHEMA["FrameGen", key])
            self.assertEqual(value, wanted)
            self.assertTrue(schema.valid(meta, value))
            v10["FrameGen"][key] = value
        self.assertEqual(nightly.switch_names(v10, False)["FrameGen"], stable["FrameGen"])
        self.assertEqual(stable["FrameGen"]["FGInput"], "nukems")

    def test_template_adds_only_missing_options(self):
        manifest = {"v10_ini": "[FlipMeter]\nA=true\nB=auto\n[Menu]\nScale=1\n"}
        values = {"flipmeter": {"a": "false"}}
        merged = nightly.with_template(values, manifest)
        self.assertEqual(merged, {"FlipMeter": {"A": "false", "B": "auto"}, "Menu": {"Scale": "auto"}})
        self.assertEqual(values, {"flipmeter": {"a": "false"}})
        self.assertIs(nightly.with_template(values, {}), values)


class AntiCheat(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.game = Path(tmp.name)

    def add(self, *names):
        for name in names:
            path = self.game / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.touch()

    def test_known_files_are_reported_once_with_their_location(self):
        self.add("Game/EasyAntiCheat/EasyAntiCheat_x64.dll", "start_protected_game.exe",
                 "Game/Binaries/BEClient_x64.dll", "EAAntiCheat.GameServiceLauncher.exe", "GameGuard.des",
                 "AntiCheatExpert/readme.txt")
        found = {row["name"]: row["path"] for row in anticheat.scan(self.game)}
        self.assertEqual(set(found), {"Easy Anti-Cheat", "BattlEye", "EA AntiCheat", "nProtect GameGuard", "Anti-Cheat Expert"})
        self.assertEqual(found["Easy Anti-Cheat"], "start_protected_game.exe")
        self.assertEqual(found["BattlEye"], "Game/Binaries/BEClient_x64.dll")

    def test_ordinary_names_and_our_backups_are_not_reported(self):
        self.add("Game.exe", "Battle.exe", "surface-setup.exe", "data/anticheat.txt", "gameguard.txt",
                 "decky_optiscaler_backup_files/EasyAntiCheat/EasyAntiCheat.exe")
        self.assertEqual(anticheat.scan(self.game), [])

    def test_hoyoverse_driver_is_reported_where_the_game_ships_it(self):
        # Zenless Zone Zero keeps the driver beside its executable.
        name = "games/ZenlessZoneZero Game/HoYoKProtect.sys"
        self.add(name, "games/ZenlessZoneZero Game/ZenlessZoneZero.exe")
        self.assertEqual(anticheat.scan(self.game), [{"name": "HoYoKProtect", "path": name}])
        other = self.game / "upper"
        self.add("upper/HOYOKPROTECT.SYS")
        self.assertEqual([row["name"] for row in anticheat.scan(other)], ["HoYoKProtect"])

    def test_names_close_to_the_hoyoverse_driver_are_not_reported(self):
        self.add("HoYoKProtect.sys.bak", "HoYoKProtect.txt", "MyHoYoKProtect.sys", "HoYoKProtect2.log",
                 "mhypbase.dll", "HoYoPlay.exe", "HoYoKProtect/readme.txt",
                 "decky_optiscaler_backup_files/HoYoKProtect.sys")
        self.assertEqual(anticheat.scan(self.game), [])

    def test_every_known_anti_cheat_is_still_found_together(self):
        self.add("a/EasyAntiCheat/x", "b/BEService.exe", "c/EAAntiCheat.Installer.exe", "d/GameMon64.des",
                 "e/ACE-Base64.dll", "f/HoYoKProtect.sys")
        self.assertEqual([row["name"] for row in anticheat.scan(self.game)],
                         ["Easy Anti-Cheat", "BattlEye", "EA AntiCheat", "nProtect GameGuard",
                          "Anti-Cheat Expert", "HoYoKProtect"])

    def test_directory_loop_is_ignored(self):
        try:
            os.symlink(self.game, self.game / "loop", target_is_directory=True)
        except OSError as exc:
            if getattr(exc, "winerror", None) == 1314:
                self.skipTest("Windows requires symlink privileges")
            raise
        self.assertEqual(anticheat.scan(self.game), [])

    def test_depth_entries_and_missing_folders_are_bounded(self):
        self.assertEqual(anticheat.scan(self.game / "missing"), [])
        self.add("1/2/3/4/5/6/7/BEClient.dll")
        self.assertEqual(anticheat.scan(self.game), [])
        self.add(*[f"many/{i}.bin" for i in range(30)], "many/z/BEClient.dll")
        with patch.object(anticheat, "MAX_ENTRIES", 20):
            self.assertEqual(anticheat.scan(self.game), [])
        self.assertEqual(anticheat.scan(self.game)[0]["path"], "many/z/BEClient.dll")


class FastLite(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        home = Path(tmp.name)
        self.game = home / "game"
        self.payload = home / "payload"
        for folder in (self.game, self.payload):
            folder.mkdir()
        (self.payload / "OptiScaler.dll").write_bytes(b"OptiScaler managed")
        (self.payload / installer.INI_NAME).write_bytes(b"[FSR]\nUpscalerIndex=0\n")
        for name in sdk_runtime.FILES:
            (self.payload / name).write_bytes(b"MZ " + name.encode())
        self.dll = home / "fast.dll"
        self.dll.write_bytes(b"MZ fast lite")
        self.build = next(b for b in constants.FSR4_BUILDS if b.get("variant") == "exact" and b["family"] == "igpu-rdna2")
        files = {name: (hashlib.sha256((self.payload / name).read_bytes()).hexdigest(),
                        (self.payload / name).stat().st_size) for name in sdk_runtime.FILES}
        for item in (patch.object(installer, "MIN_OPTISCALER_SIZE", 4),
                     patch.dict(sdk_runtime.FILES, files),
                     patch.dict(self.build, file_sha256=hashlib.sha256(self.dll.read_bytes()).hexdigest(),
                                file_bytes=self.dll.stat().st_size),
                     patch.object(service, "gpu_info", return_value=DECK),
                     patch.object(fsr4build, "fetch", return_value=self.dll)):
            item.start()
            self.addCleanup(item.stop)
        self.api = service.OptiScalerService(ROOT, home / "settings/opti", home / "runtime", home,
                                             logging.getLogger("test.opti"))
        self.api.log = Mock()
        ready = patch.object(self.api, "ensure_payload", return_value=self.payload)
        ready.start()
        self.addCleanup(ready.stop)
        installer.install(self.game, self.payload, "dxgi.dll")

    def fsr(self):
        return IniFile(self.game / installer.INI_NAME).to_dict()["FSR"]

    async def test_apply_reset_and_reinstall_keep_the_selected_build(self):
        target = str(self.game)
        report = await self.api.verify_install(target)
        self.assertEqual([c["variant"] for c in report["fsr4_choices"]], ["exact", "lossy"])
        result = await self.api.set_fsr4_build(target, self.build["id"], report["sdk_revision"])
        self.assertTrue(result["ok"], result)
        wanted = {"Fsr4Update": "false", "Fsr4ForceEnableInt8": "1"}
        self.assertLessEqual(wanted.items(), self.fsr().items())
        config = await self.api.read_config(target)
        self.assertEqual((config["fsr4_build"], config["fsr4_sdk"]), (self.build["id"], "standard"))
        # The stock preset's Lite model does not exist in these DLLs.
        saved = await self.api.write_config(target, [dict(section="FSR", key="Fsr4ForceEnableInt8", value="3")], False)
        self.assertEqual(saved["applied"][0]["value"], "1")
        self.assertTrue((await self.api.reset_config(target))["ok"])
        self.assertLessEqual(wanted.items(), self.fsr().items())
        installer.install(self.game, self.payload, "dxgi.dll")
        self.assertEqual((self.game / installer.FFX_UPSCALER_DLL).read_bytes(), self.dll.read_bytes())
        self.assertEqual((await self.api.verify_install(target))["fsr4_build"]["id"], self.build["id"])

    async def test_kept_settings_select_the_bundled_lite_model_again(self):
        target = str(self.game)
        nested = self.payload.parent / "v10"
        for name in ("OptiScaler.dll", *nightly.LIBRARIES):
            (nested / name).parent.mkdir(parents=True, exist_ok=True)
            (nested / name).write_bytes(b"OptiScaler v10" if name == "OptiScaler.dll" else b"MZ")
        (nested / installer.INI_NAME).write_text("[FSR]\nFsr4Model=auto\nFsr4GpuSupport=auto\n")
        self.assertTrue((await self.api.set_fsr4_build(target, self.build["id"]))["ok"])
        installer.uninstall(self.game, remove_ini=False)
        self.assertEqual(self.fsr()["Fsr4ForceEnableInt8"], "3")
        installer.install(self.game, self.payload, "dxgi.dll")
        self.assertTrue((await self.api.set_fsr4_build(target, self.build["id"]))["ok"])
        installer.install(self.game, nested, "dxgi.dll", version="10.0.1-pre1_20261228_43c528c9")
        self.assertEqual((self.fsr()["Fsr4Model"], self.fsr()["Fsr4GpuSupport"]), ("3", "4"))
        self.assertEqual((await self.api.verify_install(target))["fsr4_choices"], [])
        self.assertFalse((await self.api.set_fsr4_build(target, self.build["id"]))["ok"])

    async def test_an_ini_owned_by_another_module_is_kept_as_it_is(self):
        self.assertTrue((await self.api.set_fsr4_build(str(self.game), self.build["id"]))["ok"])
        before = (self.game / installer.INI_NAME).read_bytes()

        def check(_target, paths):
            if installer.INI_NAME in paths:
                raise ValueError("owned")
        installer.uninstall(self.game, remove_ini=False, check_paths=check)
        self.assertEqual((self.game / installer.INI_NAME).read_bytes(), before)

    async def test_a_read_only_ini_does_not_stop_the_removal(self):
        self.assertTrue((await self.api.set_fsr4_build(str(self.game), self.build["id"]))["ok"])
        with patch.object(IniFile, "save", side_effect=PermissionError("read-only")):
            installer.uninstall(self.game, remove_ini=False)
        self.assertFalse((self.game / "dxgi.dll").exists())
        self.assertEqual(self.fsr()["Fsr4ForceEnableInt8"], "1")

    async def test_stale_confirmation_and_wrong_gpu_leave_the_game_alone(self):
        target = str(self.game)
        revision = (await self.api.verify_install(target))["sdk_revision"]
        before = {p: p.read_bytes() for p in self.game.rglob("*") if p.is_file()}
        for gpu in [dict(DECK, vendor="nvidia"), dict(DECK, generation="RDNA4", gfx="gfx1201"),
                    dict(DECK, generation="RDNA3", gfx="gfx1100")]:
            with patch.object(service, "gpu_info", return_value=gpu):
                self.assertFalse((await self.api.set_fsr4_build(target, self.build["id"], revision))["ok"])
        self.assertEqual(before, {p: p.read_bytes() for p in self.game.rglob("*") if p.is_file()})
        (self.game / installer.FFX_UPSCALER_DLL).write_bytes(b"MZ replaced by hand")
        self.assertFalse((await self.api.set_fsr4_build(target, self.build["id"], revision))["ok"])
        self.assertEqual((self.game / installer.FFX_UPSCALER_DLL).read_bytes(), b"MZ replaced by hand")


class FastLiteDownload(unittest.TestCase):
    def test_gpu_families(self):
        rows = [(DECK, "igpu-rdna2"), (dict(DECK, gfx=None), "igpu-rdna2"),
                (dict(DECK, gfx="gfx1030"), "rx6000"), (dict(DECK, gfx=None, names=["AMD Radeon RX 6700 XT"]), "rx6000"),
                (dict(DECK, generation="RDNA3.5", gfx="gfx1150"), "igpu-rdna3"),
                (dict(DECK, generation="RDNA3", gfx="gfx1101"), "rx7000"),
                (dict(DECK, generation="RDNA3", gfx=None, names=["Radeon RX 7600"]), "rx7000"),
                (dict(DECK, generation="RDNA4", gfx="gfx1200"), None), (dict(DECK, gfx="gfx1201"), None), (dict(DECK, vendor="intel"), None),
                (dict(DECK, generation=None, gfx=None), None), ({}, None)]
        for gpu, family in rows:
            with self.subTest(gpu=gpu):
                self.assertEqual(fsr4build.gpu_family(gpu), family)
                self.assertEqual(len(fsr4build.choices(gpu)), 2 if family else 0)

    def test_only_the_pinned_member_is_kept(self):
        with tempfile.TemporaryDirectory() as tmp:
            archive, good = b"archive", b"MZ lossy"
            name = constants.FFX_UPSCALER_DLL
            build = dict(id="test", file=name, member="4.1.2l-lossy/" + name, file_bytes=len(good),
                         file_sha256=hashlib.sha256(good).hexdigest(),
                         sources=[dict(repo="o/r", tag="t", asset="a.7z", archive_sha256=hashlib.sha256(archive).hexdigest())])

            def download(url, path, **_):
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(archive)

            def extract(_archive, dest, _logger, member):
                for folder, data in [("4.1.2l-exact", b"MZ exact"), ("4.1.2l-lossy", content)]:
                    path = dest / folder / name
                    path.parent.mkdir(parents=True)
                    path.write_bytes(data)

            with patch.object(wiki, "download", side_effect=download) as fetch, \
                    patch.object(fsr4build.payload, "extract_archive", side_effect=extract):
                content = b"MZ other"
                with self.assertRaises(RuntimeError):
                    fsr4build.fetch(build, tmp)
                self.assertFalse(fsr4build.cached_path(tmp, build).exists())
                content = good
                self.assertEqual(fsr4build.fetch(build, tmp).read_bytes(), good)
                fsr4build.fetch(build, tmp)
                fetch.assert_called_once()


if __name__ == "__main__":
    unittest.main()
