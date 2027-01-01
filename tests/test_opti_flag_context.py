import json
import sys
import time
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "opti/py_modules"))
from optiscaler import autoplan, wiki
sys.path.pop(0)


class WikiLaunchFlags(unittest.TestCase):
    def test_incomplete_runtime_cache_keeps_bundled_games_and_pages(self):
        seed = Path(__file__).resolve().parents[1] / "opti/defaults/compat-list.json"
        with tempfile.TemporaryDirectory() as tmp:
            client = wiki.WikiClient(Path(tmp), seed)
            data = json.loads(seed.read_bytes())
            data["fetched_at"] = max(time.time(), data["fetched_at"]) + 1
            client.list_cache.write_text(json.dumps(data))
            self.assertEqual(client.cached()["source"], "cache")
            data["entries"] = data["entries"][:1]
            client.list_cache.write_text(json.dumps(data))
            self.assertEqual(client.cached()["source"], "bundled")
            self.assertTrue(client.cached_page("Skyrim-SE"))
            page = "|===\n|**Filename**\n|dxgi.dll\n|===\n|===\n|**Notes**\n|Launch with -dx12"
            self.assertFalse(client._usable_detail(page))
            self.assertTrue(client._usable_detail(page + "\n|==="))
            self.assertTrue(client._usable_detail("|**Filename**\n|dxgi.dll\n|==="))

    def flags(self, notes):
        return autoplan._mine_launch_flags(autoplan._texts({"notes": notes}))

    def test_warnings_and_conditions_are_not_instructions(self):
        for text in (
            "FSR3.1 inputs *crash* in *DX12* when forced by using the `-dx12` launch argument.",
            "The game may crash on startup with -force-d3d12.",
            "Launch with -DX12 only if FSR isn't detected.",
            "If you are using the optional third-party upscaler and need to enable the fallback, use -vulkan.",
            "Remove -dx11 from the launch options.",
            "Don’t use -forceReflexMarkers.",
            "-dx12 is not recommended.",
            "Forcing DX12 (-d3d12) doesn't work.",
            "The -dx12 launch option may cause the game to crash.",
            "Using -dx12 can cause a crash.",
            "You can use -dx12, but this crashes in some areas.",
            "Only use -dx12 when the fallback is needed.",
            "Launching with -vulkan triggers an error.",
            "No need to use -force-d3d12.",
            "Disable the -dx11 option.",
            "Avoid -dx12 crashes.",
            "Using -dx12, which crashes on startup.",
            "With -dx12, the game crashes.",
            "With -dx12, FSR3 inputs crash.",
            "Using -dx12 causes a black screen on startup.",
            "Forcing -dx12 can cause CTDs.",
            "The game hangs on startup with -dx12.",
            "Using -dx12 leads to instability.",
            "-dx12 is broken.",
            "Use -dx12, the game crashes immediately.",
            "-dx12 crashes unless the config is changed.",
            "The -dx12_beta option.",
            "No longer requires -dx12.",
            r"Copy C:\mods\-dx12\dxgi.dll or run -dx12.exe.",
            "Use -dx11 or -dx12.",
            "Use -dx12 / -vulkan.",
            "The non-DX11 device error concerns --dx12 and -dx12-debug.",
        ):
            with self.subTest(text=text):
                self.assertEqual(self.flags(text), [])

    def test_keep_recommendations_and_crash_workarounds(self):
        self.assertEqual(self.flags("Use -dx12 or -vulkan. Add -forceReflexMarkers."), ["-forceReflexMarkers"])
        self.assertEqual(self.flags("Use -dx11 and -forceReflexMarkers."), ["-dx11", "-forceReflexMarkers"])
        for text, flag in (
            ("Force DX11 with -dx11 launch command to avoid crashes.", "-dx11"),
            ("Use -dx12 to fix a black screen.", "-dx12"),
            ("In order to fix FSR3 inputs crashing - use -dx12 as launch command.", "-dx12"),
            ("Create a shortcut with -dx12 launch parameter to fix crashing when FSR is selected.", "-dx12"),
            ("Setting the launch command -dx12 may be required to *avoid crashes*.", "-dx12"),
            ("Create shortcut with -dx12 launch parameter, FSR2 input crashes when selected.", "-dx12"),
            ("Requires -forceReflexMarkers on AMD/Intel, otherwise SL won't load.", "-forceReflexMarkers"),
            ("Use -DX11 instead of -DX12.", "-dx11"),
            ("Use -dx11, not -dx12.", "-dx11"),
            ("Do not use -dx12. Use -vulkan.", "-vulkan"),
            ("Avoid -dx12, use -dx11 instead.", "-dx11"),
            ("Launch with -force-d3d12. FSR3 inputs don't work.", "-force-d3d12"),
        ):
            with self.subTest(text=text):
                self.assertEqual(self.flags(text), [flag])

    def test_tormented_souls_keeps_external_settings_manual(self):
        seed = Path(__file__).resolve().parents[1] / "opti/defaults/compat-list.json"
        with tempfile.TemporaryDirectory() as tmp:
            client = wiki.WikiClient(Path(tmp), seed)
            row = next(r for r in client.cached()["entries"] if r["name"] == "Tormented Souls 2")
            rec = client.recommend_entry(row)
        self.assertIn("UseNativeDX12", rec["detail"]["Known Issues"])
        for notes in (rec["notes"], "Launch with -dx12 and enable DLSSG."):
            plan = autoplan.build(dict(rec, notes=notes))
            self.assertTrue(plan["available"])
            self.assertEqual(plan["filename"], "dxgi.dll")
            self.assertFalse(plan["launch_flags"])
            self.assertTrue(plan["launch_options"].endswith("%command%"))
            self.assertIsNone(plan["framegen"])
            self.assertFalse(autoplan.framegen_changes(plan) + autoplan.setting_changes(plan))
            manual = "\n".join(item["text"] for item in plan["unresolved"])
            for text in ("Engine.ini", "[SystemSettings]", "r.FidelityFX.FSR3.UseNativeDX12=1",
                         "r.FidelityFX.FSR3.UseRHI=0", "DLSSG"):
                self.assertIn(text, manual)

    def test_external_conditions_never_add_graphics_options(self):
        for game, marker in (("Where Winds Meet", "yysls.exe"), ("FINAL FANTASY XVI", "XeLL")):
            plan = autoplan.build({"matched": True, "game": game})
            self.assertTrue(any(marker in u["text"] for u in plan["unresolved"]))
            self.assertFalse(plan["settings"] or plan["framegen"] or plan["launch_flags"])
