# Decky Proton FSR · OptiScaler wiki review

**English** · [한국어](wiki-audit.ko.md)

On January 1, 2027, we checked the [compatibility list](https://github.com/optiscaler/OptiScaler/wiki/Compatibility-List) at revision `ab9fbe4` from December 31. The [bundled snapshot](../defaults/wiki-snapshot.json) covers 809 games and 207 detailed guides.

The new [Tormented Souls 2 guide](https://github.com/optiscaler/OptiScaler/wiki/Tormented-Souls-2) covers OptiScaler v10 on Windows 10 with a Radeon RX 9060 XT. The automatic plan keeps the game's default DX11 mode. Forcing DX12 with FSR 3.1 input can cause a crash unless you edit `Engine.ini`. DLSSG requires separate edits in the same file. Follow the guide for either option and open the game settings once after each launch to activate upscaling.

[January 1 nightly game changes](github-game-audit.json) · [Installation plans for all 809 games](wiki-audit.json)

## December 28, 2026

Wiki revision `6c68c7f` updated the following game notes.

- [Path of Exile 2](https://github.com/optiscaler/OptiScaler/wiki/Path-of-Exile-2) recommends `dxgi.dll`. The wiki warns that other filenames may trigger anti-cheat detection.
- [Diablo IV](https://github.com/optiscaler/OptiScaler/wiki/Diablo-4) and [Diablo II: Resurrected](https://github.com/optiscaler/OptiScaler/wiki/Diablo-II-Resurrected) had reported compatibility issues with 0.9.5 after game updates. The wiki recommends a signed v10 build. We have not confirmed whether the nightly is signed or works with the current game versions.
- [Neverness to Everness](https://github.com/optiscaler/OptiScaler/wiki/Neverness-to-Everness) now uses v10 as its test baseline. We removed the `Engine.ini` instructions for FSR 3.1 input that applied to older versions.

## Earlier review for Fix4

The [official wiki](https://github.com/optiscaler/OptiScaler/wiki/Compatibility-List) contained 817 rows on December 25, 2026. Removing one duplicate and combining two installation paths for each of seven games left 809 distinct titles. The plugin offered automatic installation plans for 723 games and listed the 82 games requiring Unity Upscaler Bridge separately from the four games excluded from automatic installation. We compared game-specific INI keys and values with 206 detail pages. These numbers measure installer coverage. They do not predict whether a game will run successfully.

The [stable OptiScaler 0.9.5 release](https://github.com/optiscaler/OptiScaler/releases/tag/v0.9.5) matched the bundled files. The plugin kept development-only features out of 0.9.5 and used the official [OptiPatcher 0.45](https://github.com/optiscaler/OptiPatcher/releases/tag/v0.45) build. For nine titles on the patcher's support list where the wiki did not recommend the patcher, the plugin offered it as an option.

[Bundled recommendations for 809 games](wiki-audit.json) · [Source review, see `fix4_comparison`](github-game-audit.json) · [OptiPatcher 0.45 version and checksum](optipatcher-provenance.json)

---

## Historical review of Decky OptiScaler Korean v0.0.27

On December 20, 2026, we compared the local v0.0.26 source with the 259 files in the December 14 ZIP. We tested the updated plugin on Windows with a simulated Steam environment. That review did not cover installation on SteamOS hardware, physical controller input, game launches, or FPS measurements.

### Wiki coverage

- The December 16 revision `f4099e1` of the [official compatibility list](https://github.com/optiscaler/OptiScaler/wiki/Compatibility-List) contained 727 rows. After removing one duplicate, the wiki marked 721 games as working, three as unsupported, and two as dependent on the environment, for a total of 726 games.
- Adding [Silver Palace](https://github.com/optiscaler/OptiScaler/wiki/Silver-Palace) and reading the full URL for [Infinity Nikki](https://github.com/optiscaler/OptiScaler/wiki/Infinity-Nikki) brought the total to 206 detail pages. We also checked the FSR 4 compatibility list and Unreal Engine documentation against their sources.
- We compared automatic matches with manual game selections and checked INI keys and values against the 0.9.5 settings definitions. We kept 12 game-specific installation paths.
- Automatic configuration covered 722 games. The installer excluded Atlas Fallen, EA Sports WRC, and Gears of War Reloaded because the wiki marked them as nonworking. Minecraft RTX lacked Linux support. We flagged 105 games for manual checks such as external files or conditional settings.
- On Linux, the installer prioritized `d3d12.dll` for Need for Speed Unbound and `winmm.dll` for Wild Hearts. For games with warnings, check the wiki requirements against your setup before changing settings.

### GitHub releases and source changes

- We rechecked the [stable v0.9.5 release](https://github.com/optiscaler/OptiScaler/releases/tag/v0.9.5) and the sources for 241 executable-specific exceptions. SDK 2.4 and FSR 4.1.2 INT8 Lite remained the defaults.
- We verified the SHA-256 checksum of the official OptiPatcher 0.42 build from [commit `4acc9a6`](https://github.com/optiscaler/OptiPatcher/commit/4acc9a65a67d71c36c54a738682b0fcab8b73340) before bundling it. It included an [OptiPatcher change](https://github.com/optiscaler/OptiPatcher/pull/69) for the updated Reflex layout in Phantom Blade Zero. To update an existing installation, close the game and select the bundled build in OptiPatcher.
- We checked the 222 entries on the [patch support list](https://github.com/optiscaler/OptiPatcher/blob/4acc9a65a67d71c36c54a738682b0fcab8b73340/GameSupport.md) and the 216 patch markers in the wiki. The list of supported patches was unchanged. The plugin skipped automatic patching for Red Dead Redemption 2 in DX12 mode.
- We reviewed [32 development branch commits](https://github.com/optiscaler/OptiScaler/compare/c8603e5...badcda7). Vulkan handling for Path of Exile 2, [overlay and frame generation fixes for Monster Hunter Wilds](https://github.com/optiscaler/OptiScaler/pull/1398), and a memory leak fix when switching to FSR 4 were exclusive to development builds. The 0.9.5 DLL did not include these changes. The live control ASI remained disabled.
- The [NativeAA issue in Neverness to Everness](https://github.com/optiscaler/OptiScaler/issues/1397) varied by setup, so we documented it in the game notes only.

### Test results for v0.0.27

- All 139 Python tests and 470 integration checks using a temporary Steam library passed. Binary checks for the unsupported live control ASI were excluded.
- Nine UI test suites, TypeScript checks, and the release build passed. We accessed all 289 settings across 34 sections and rendered both automatic and explicit values.
- We checked for horizontal overflow in a simulated 310-pixel-wide game list and advanced settings view using sample games and values.
- Checks covered preserving manually installed INI and REFramework files, detecting missing backups and conflicts, and recovering from some failures during driver and REFramework changes. Recovery cannot restore an entire game folder after every possible interruption.

[v0.0.27 verification notes](verification-0.0.27.md) · [December 20 source comparison and OptiPatcher support list](github-game-audit.json)
