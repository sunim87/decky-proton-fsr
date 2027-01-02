"""Original files and settings that must survive the removal of OptiScaler parts."""
import json
import logging
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[1] / "opti"
sys.path.insert(0, str(ROOT / "py_modules"))
from optiscaler import anticheat, installer, nightly, service
from optiscaler.inifile import IniFile
sys.path.pop(0)

VERSION = "10.0.1-pre1_20261228_43c528c9"
ASI = ROOT / "bin" / "OptiPatcher.asi"
USER = b"[Plugins]\nPath=customMods\nLoadAsiPlugins=false\n[User]\nvalue=123\n"


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)


class Base(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)
        self.game = self.home / "game"
        self.ini = self.game / installer.INI_NAME
        self.stable, self.nightly = self.home / "stable", self.home / "nightly"
        for folder in (self.stable, self.nightly):
            write(folder / "OptiScaler.dll", b"OptiScaler " + folder.name.encode())
            write(folder / installer.INI_NAME, b"[FSR]\nUpscalerIndex=auto\n[Plugins]\nPath=auto\nLoadAsiPlugins=auto\n")
        with (self.nightly / installer.INI_NAME).open("ab") as stream:
            stream.write(b"[FSR]\nFsr4Model=auto\nFsr4GpuSupport=auto\n"
                         b"[Upscalers]\nDx11Upscaler=auto\nDx12Upscaler=auto\nVulkanUpscaler=auto\n")
        for name in nightly.LIBRARIES:
            write(self.nightly / name, b"MZ " + name.encode())
        write(self.game / "dxgi.dll", b"MZ game proxy")

    def install(self, v10=False, **kwargs):
        return installer.install(self.game, self.nightly if v10 else self.stable, "dxgi.dll",
                                 **({"version": VERSION} if v10 else {}), **kwargs)

    def snapshot(self):
        return {p.relative_to(self.game): p.read_bytes() for p in self.game.rglob("*") if p.is_file()}

    def saved(self, name):
        return installer.backup_dir(self.game) / installer.read_manifest(self.game)["backups"][name]

    def forget_fingerprints(self):
        """Turn the record into one of an earlier version."""
        path = self.game / installer.MANIFEST_NAME
        record = json.loads(path.read_text(encoding="utf8"))
        del record["backup_files"]
        path.write_text(json.dumps(record), encoding="utf8")


class DamagedBackups(Base):
    def refused(self, change):
        before = self.snapshot()
        with self.assertRaisesRegex(ValueError, "백업이 손상"):
            change()
        self.assertEqual(before, self.snapshot())

    def test_a_damaged_proxy_is_not_restored(self):
        for legacy in (False, True):
            for data in (b"", b"M", *(() if legacy else (b"MZ game prox?",))):
                with self.subTest(legacy=legacy, data=data):
                    self.install()
                    original = self.saved("dxgi.dll").read_bytes()
                    if legacy:
                        self.forget_fingerprints()
                    self.saved("dxgi.dll").write_bytes(data)
                    self.refused(lambda: installer.uninstall(self.game))
                    self.refused(lambda: installer.install(self.game, self.stable, "winmm.dll"))
                    # A repaired backup lets the same removal go through.
                    self.saved("dxgi.dll").write_bytes(original)
                    self.assertIn("dxgi.dll", installer.uninstall(self.game)["restored"])
                    self.assertEqual((self.game / "dxgi.dll").read_bytes(), b"MZ game proxy")

    def test_a_damaged_patcher_is_not_restored(self):
        for v10 in (False, True):
            with self.subTest(v10=v10):
                self.install(v10)
                rel = installer.patcher_rel(installer.read_manifest(self.game))
                write(self.game / rel, b"MZ manual patcher")
                installer.set_optipatcher(self.game, ASI)
                self.saved(rel).write_bytes(b"")
                self.refused(lambda: installer.set_optipatcher(self.game, None))
                self.refused(lambda: installer.uninstall(self.game))
                self.saved(rel).write_bytes(b"MZ manual patcher")
                self.assertTrue(installer.set_optipatcher(self.game, None)["restored"])
                self.assertEqual((self.game / rel).read_bytes(), b"MZ manual patcher")
                installer.uninstall(self.game)
                (self.game / rel).unlink()

    def test_originally_empty_files_return_as_they_were(self):
        write(self.game / "dxgi.dll", b"")
        write(self.ini, b"")
        self.install()
        installer.uninstall(self.game)
        self.assertEqual((self.game / "dxgi.dll").read_bytes(), b"")
        self.assertEqual(self.ini.read_bytes(), b"")

    def test_an_empty_ini_from_an_earlier_version_still_returns(self):
        write(self.ini, b"")
        self.install()
        self.forget_fingerprints()
        installer.uninstall(self.game)
        self.assertEqual(self.ini.read_bytes(), b"")


class PatcherSettings(Base):
    def plugins(self):
        return IniFile(self.ini).to_dict().get("Plugins")

    def enabled(self, v10, data=USER):
        self.install(v10)
        write(self.ini, data)
        result = installer.set_optipatcher(self.game, ASI)
        self.assertEqual(self.plugins()["LoadAsiPlugins"], "true")
        return result

    def test_removal_returns_the_earlier_settings(self):
        for v10 in (False, True):
            for data in (USER, b"[User]\nvalue=123\n"):
                with self.subTest(v10=v10, data=data):
                    self.enabled(v10, data)
                    self.assertNotIn("settings_kept", installer.set_optipatcher(self.game, None))
                    self.assertEqual(self.plugins() or {}, IniFile.parse(data.decode().splitlines()).get("Plugins", {}))
                    self.assertEqual(IniFile(self.ini).get("User", "value"), "123")
                    installer.uninstall(self.game)

    def test_later_edits_of_the_user_are_kept(self):
        self.enabled(True)
        ini = IniFile(self.ini)
        ini.set("Plugins", "Path", "newMods")
        ini.save()
        installer.set_optipatcher(self.game, None)
        self.assertEqual(self.plugins(), {"Path": "newMods", "LoadAsiPlugins": "false"})

    def test_another_plugin_keeps_loading(self):
        self.enabled(True)
        folder = (self.game / installer.patcher_rel(installer.read_manifest(self.game))).parent
        write(folder / "other.asi", b"MZ")
        self.assertTrue(installer.set_optipatcher(self.game, None)["settings_kept"])
        self.assertEqual(self.plugins(), {"Path": "auto", "LoadAsiPlugins": "true"})

    def test_an_unreadable_ini_does_not_keep_the_patcher(self):
        self.enabled(False)
        self.ini.unlink()
        result = installer.set_optipatcher(self.game, None)
        self.assertTrue(result["ok"] and result["settings_kept"])
        self.assertFalse((self.game / installer.PATCHER_REL).exists())

    def test_the_record_survives_an_update(self):
        self.enabled(False)
        self.install(optipatcher=ASI)
        installer.set_optipatcher(self.game, None)
        self.assertEqual(self.plugins(), {"Path": "customMods", "LoadAsiPlugins": "false"})


class Service(Base, unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        super().setUp()
        self.api = service.OptiScalerService(ROOT, self.home / "settings", self.home / "runtime",
                                             self.home, logging.getLogger("test.originals"))
        self.api.log = Mock()
        ready = patch.object(self.api, "ensure_payload", return_value=self.stable)
        ready.start()
        self.addCleanup(ready.stop)

    async def test_settings_from_before_a_reset_do_not_return(self):
        for v10 in (False, True):
            with self.subTest(v10=v10):
                self.install(v10)
                write(self.ini, USER)
                installer.set_optipatcher(self.game, ASI)
                result = await self.api.reset_config(str(self.game))
                self.assertTrue(result["ok"] and result["install_changed"], result)
                self.assertEqual(IniFile(self.ini).get("Plugins", "LoadAsiPlugins"), "true")
                installer.set_optipatcher(self.game, None)
                self.assertEqual(IniFile(self.ini).to_dict()["Plugins"], {"Path": "auto", "LoadAsiPlugins": "auto"})
                self.assertFalse((await self.api.reset_config(str(self.game)))["install_changed"])
                installer.uninstall(self.game)

    async def test_anti_cheat_beside_a_deep_target_is_found(self):
        for depth in (5, 6):
            with self.subTest(depth=depth):
                root = self.home / f"deep{depth}"
                target = root.joinpath(*"Game Client Win64 Shipping Binaries Bin".split()[:depth])
                write(target / "game.exe", b"MZ game")
                write(target / "BEClient_x64.dll", b"MZ")
                self.api.settings.set_target(str(root), str(target))
                with patch.object(service, "gpu_info", return_value=dict(vendor="amd", names=[])):
                    result = await self.api.get_game(str(root), "Game")
                self.assertEqual(result["target"], str(target))
                self.assertEqual([row["name"] for row in result["anticheat"]], ["BattlEye"])
                self.assertEqual(result["anticheat"][0]["path"],
                                 (target / "BEClient_x64.dll").relative_to(root).as_posix())

    async def test_v10_settings_in_any_spelling_are_read_and_saved_once(self):
        self.install(True)
        text = "[FSR]\nFsr4Model=3\nFsr4GpuSupport=4\n"
        other = "[OtherMod]\nValue=1\nvalue=2\n[fsr]\nUnknownKey=5\nunknownkey=6\n"
        for data in (text, text.lower(), text.replace("Fsr4Model", "fsr4model"), text.replace("[FSR]", "[fsr]")):
            with self.subTest(data=data):
                write(self.ini, (data + other).encode())
                config = await self.api.read_config(str(self.game))
                self.assertEqual(config["values"]["FSR"]["Fsr4Model"], "3")
                self.assertNotIn("fsr", config["values"])
                row = dict(section="FSR", key="Fsr4Model", value="2")
                saved = await self.api.write_config(str(self.game), [row], False)
                self.assertTrue(saved["ok"], saved)
                written = self.ini.read_text(encoding="utf8").replace("\r\n", "\n")
                self.assertEqual(written, (data + other).replace("odel=3", "odel=2"))


class IniNames(unittest.TestCase):
    def test_remove_takes_out_every_spelling_of_one_option(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "OptiScaler.ini"
            path.write_bytes(b"; LoadAsiPlugins=x\r\n[Plugins]\r\nLoadAsiPlugins=true\r\n[plugins]\r\n"
                             b"loadasiplugins=false\r\nOther=1\r\n[User]\r\nLoadAsiPlugins=mine\r\n")
            ini = IniFile(path)
            ini.remove("Plugins", "LoadAsiPlugins")
            ini.save()
            self.assertEqual(path.read_bytes(), b"; LoadAsiPlugins=x\r\n[Plugins]\r\n[plugins]\r\n"
                             b"Other=1\r\n[User]\r\nLoadAsiPlugins=mine\r\n")


if __name__ == "__main__":
    unittest.main()
