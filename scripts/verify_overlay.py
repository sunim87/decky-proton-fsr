"""Replay the isolated browser preview against the extracted Decky backend."""
import asyncio
import hashlib
import importlib.util
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import patch
from zipfile import ZipFile

from package_plugin import DIST, PROJECT, FOLDER, VERSION, check, without_source_map


async def replay(root):
    home = root / "deck"
    plugins = home / "homebrew/plugins"
    hud = home / "mangohud.config"
    package = DIST / f"{FOLDER.replace(' ', '-')}-v{VERSION}.zip"
    with ZipFile(package) as z:
        z.extractall(plugins)
    folder = plugins / FOLDER
    preview_js = without_source_map((DIST / "index.js").read_bytes())
    check(preview_js == (folder / "dist/index.js").read_bytes(), "Preview and ZIP differ")
    sample = json.loads((PROJECT / ".run/overlay-fixture.json").read_text(encoding="utf-8"))
    decky = SimpleNamespace(DECKY_PLUGIN_DIR=str(folder), DECKY_USER_HOME=str(home),
                            DECKY_PLUGIN_SETTINGS_DIR=str(home / "homebrew/settings" / FOLDER))
    spec = importlib.util.spec_from_file_location("packaged_overlay", folder / "main.py")
    backend = importlib.util.module_from_spec(spec)
    with patch.dict(sys.modules, decky=decky):
        spec.loader.exec_module(backend)
        backend._overlay_path = lambda: hud
        plugin = backend.Plugin()
        await plugin._main()
        # Installed ZIP must resolve Steam builds even without Eclipse settings.
        apps = home / ".local/share/Steam/steamapps"
        (apps / "common/Example").mkdir(parents=True)
        manifest = apps / "appmanifest_42.acf"
        for build in ("100", "101"):
            manifest.write_text('"AppState" { "appid" "42" "name" "Example" '
                                '"installdir" "Example" "buildid" "' + build +
                                '" "UserConfig" { "buildid" "1" } }', encoding="utf8")
            check(await plugin.game_builds() == {"42": build}, "Packaged build detection failed")
            check(await plugin.game_builds(True) == {"builds":{"42":build},"names":{"42":"Example"}}, "Manifest title missing")
        check(await plugin.overlay_enable(True), "Cannot enable overlay")
        check(await plugin.set_settings(sample["settings"]), "Saving the editor failed")
        await plugin._unload()
        plugin = backend.Plugin()
        await plugin._main()
        check((await plugin.overlay_status())["enabled"], "Missing enabled state")
        check(await plugin.get_settings() == sample["settings"], "Settings lost after restart")
        for index, body in enumerate(sample["configs"]):
            for default in backend.STEAM_CONFIG[index]:
                for steam in (True, False):
                    original = default.replace("sharpness=5", "sharpness=7")
                    if not steam:
                        original = original.replace("mangoapp_steam\n", "")
                    raw = (original.replace("\n", "\r\n") + "\n").encode()
                    hud.write_bytes(raw)
                    check(await plugin.overlay_enable(True), "Activation failed")
                    check(await plugin.SetOverwriteConfigs(sample["configs"]), "Rejected UI preset")
                    plugin.hud.update()
                    plugin.hud.update()
                    header = "control=mangohud\n" + ("mangoapp_steam\n" if steam else "")
                    header += "fsr_steam_sharpness=7\nnis_steam_sharpness=10\n"
                    marker = f"# decky_proton_fsr={index}\n"
                    digest = hashlib.sha256((marker + raw.hex() + "\n" + header + body).encode()).hexdigest()
                    expected = raw if body.strip() == f"preset={index}" else (
                        marker + f"# decky_restore={digest}:{raw.hex()}\n" + header + body).encode()
                    check(hud.read_bytes() == expected, f"Preset {index} differs")
                    check(await plugin.overlay_enable(False), "Cannot disable overlay")
                    check(hud.read_bytes() == raw, "Steam config not restored")
        hud.write_bytes(b"no_display\0")
        check(await plugin.overlay_enable(True), "Cannot reconnect")
        check(await plugin.SetOverwriteConfigs(sample["configs"]), "Invalid UI data")
        plugin.hud.update()
        check((await plugin.overlay_status())["waiting"] == "initial", "Incorrect initial state")
        for n in (2, 4, 0, 3, 1):
            check(await plugin.overlay_follow(n, n == 2), "Failed to follow Steam")
            check(hud.read_bytes().endswith(sample["configs"][n].encode()), "Incorrect compatibility level")
        await plugin._unload()
        check(hud.read_bytes() == b"no_display\0", "Initial config not restored on unload")
        for edited in (False, True):
            raw = (backend.STEAM_CONFIG[2][0].replace("\n","\r\n") + "\n").encode()
            hud.write_bytes(raw)
            plugin = backend.Plugin()
            await plugin._main()
            check(await plugin.overlay_enable(True), "Restart setup failed")
            check(await plugin.SetOverwriteConfigs(sample["configs"]), "UI config rejected")
            plugin.hud.update()
            check(hud.read_bytes().startswith(b"# decky_proton_fsr=2\n"), "Marker missing")
            # Simulate a loader exit without an unload hook.
            plugin.hud.task.cancel()
            await asyncio.gather(plugin.hud.task, return_exceptions=True)
            if edited:
                raw = b"# external edit\n" + hud.read_bytes()
                hud.write_bytes(raw)
            restarted = backend.Plugin()
            await restarted._main()
            check(not await restarted.set_settings({"currentTabRoute":"stale"}), "Old editor wrote before activation")
            check(await restarted.get_settings() == sample["settings"], "Restart lost the saved profile")
            check(await restarted.overlay_enable(False), "Could not stop before the first watcher tick")
            check(hud.read_bytes() == raw, "Restart did not preserve Steam or external contents")
            await restarted._unload()
        probe = backend.Plugin()
        await probe._main()
        profiles = {"0":{"overwrite":False,"index":1},"100":{"overwrite":True,"index":2},"200":{"overwrite":True,"index":3}}
        check(probe.hud.persist(False, {"perAppSetting": profiles}), "Cannot seed recovery test")
        check(not await probe.overlay_clear_game("0", 1), "Removed global profile")
        check(not await probe.overlay_clear_game("100", 3), "Removed edited profile")
        check(await probe.overlay_clear_game("100", 2), "Recovery failed")
        check((await probe.get_settings())["perAppSetting"] == {k:profiles[k] for k in ("0","200")}, "Wrong profile removed")
        signed = {**profiles, "-123": {"overwrite":True,"index":4}}
        check(probe.hud.persist(False, {"perAppSetting":signed}), "Cannot seed shortcut")
        check(await probe.overlay_clear_game(str(2**32-123),4), "Signed shortcut not removed")
        check((await probe.get_settings())["perAppSetting"] == profiles, "Shortcut reset affected other games")
        await probe._unload()
        print("ZIP verified with 20 Steam layouts, five compatibility levels and two abrupt restarts.")


if __name__ == "__main__":
    with TemporaryDirectory(dir=DIST) as temp:
        asyncio.run(replay(Path(temp).resolve()))
