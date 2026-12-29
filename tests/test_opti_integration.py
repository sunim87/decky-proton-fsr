import json
import logging
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1] / "opti"
sys.path.insert(0, str(ROOT / "py_modules"))
from optiscaler import installer, service, wiki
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

    def test_bridge_search_only(self):
        for row in self.api.wiki.cached()["entries"]:
            if row.get("bridge"):
                aliases = wiki.SEARCH_ALIASES[row["name"]]
                self.assertRegex(" ".join(aliases), "[가-힣]")
                for alias in aliases:
                    key = wiki._title_key(alias)
                    self.assertEqual(service._SEARCH_NAMES[key][0], row["name"])
                    self.assertNotIn(key, service._PATH_TITLES)
