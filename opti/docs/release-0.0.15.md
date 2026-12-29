# Decky OptiScaler Korean edition v0.0.15

**English** · [한국어](release-0.0.15.ko.md)

## Changes

- Switched from the OptiScaler v10 development build to the official stable 0.9.4 release.
- Bundled the SDK 2.4 loader and an experimental FSR 4.1.2 INT8 Lite–only upscaler by default. This configuration was checked in Cyberpunk 2077. Compatibility and performance can vary by game.
- Standardized the default upscaler name on **FSR 4.1.2 INT8 Lite**. The plugin uses the `fsr31` and `fsr31_12` backends and settings from 0.9.4, omitting v10-only model keys.
- Updated Korean labels and saved values for all 288 advanced options in 0.9.4.
- Bundled 720 wiki rows covering 718 distinct titles and 199 detail pages. Added Remothered: Red Nun’s Legacy, SCP: Project Pneuma Demo, and Persona 3 Reload. Updated supported filenames for Elden Ring ERSS-FG.
- Added manual installation instructions for Persona 3 Reload, which requires the external P3R Enhanced mod. Users must install the mod and change the FPS cap themselves.
- Included the FSR 4 compatibility and Unreal Engine wiki sources at commit `288adff191d3f849390c5980853ea73471ccc394`.
- When reinstalling over v10, the plugin saves managed files to `decky-before-v15-*.zip` in the game folder and switches library paths to the 0.9.4 layout. Original file backups and Steam launch option records are preserved.

## Installation

Select the installation ZIP in Decky’s developer menu. Updating the plugin alone leaves game folders unchanged. For most games, exit the game and reinstall through the plugin to apply the 0.9.4 and Lite configuration. If you use other DLL replacement tools, review each game’s installation for conflicts.

## Differences from earlier releases

- Some offsets used by the live control module did not match the internal state of 0.9.4. This release disables that module and in-game settings changes. Save your changes and restart the game to apply them. Game log diagnostics remain available.
- Dragon’s Dogma 2 retains its dedicated v10 configuration for RDNA 2. The plugin displays a notice and skips automatic reinstallation with 0.9.4 and Lite or a settings reset. Any existing `SteamDeck=0` launch option remains in place. Switching this game to 0.9.4 requires a separate compatibility check.

## DLL sources

The OptiScaler 0.9.4 hash matches the bundle from `danielcamilo1/decky-optiscaler` and the official 0.9.4 release.

The FSR 4.1.2 INT8 Lite upscaler is a locally modified experimental DLL that excludes other FSR 4 models. AMD’s original SDK 2.4 signature does not cover this modified file. The release records original and modified hashes and changes in `sdk24/manifest.json` and `sdk24/lite-patch-manifest.json`. The `licenses/` directory contains AMD’s notices and licenses.

This Korean edition is independent of the original plugin and OptiScaler development teams. See `README.upstream.md` for the original project and `LICENSE` and `THIRD_PARTY_NOTICES.md` for copyright and license information.
