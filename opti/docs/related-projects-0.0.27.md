# Decky OptiScaler Korean edition v0.0.27

**English** · [한국어](related-projects-0.0.27.ko.md)

On 2026-12-20, we compared the public features of eight related repositories. The work informed improvements to the game list, advanced settings, logs, and per-game image quality settings in v0.0.27. We did not import code, game data, or executables from those projects.

## Features to try first

- **Pin a favorite game.** Select the **Pin** star at the top of its settings screen. Games with the same name in different folders have separate entries. Steam’s UI stores the pinned list locally on each device. Pin the game again if you move its folder.
- **Filter the quick panel.** Open **Games → View** to show games without an installation, games that need review, or pinned games. **Default** puts installed games first. **Recently played** sorts by the last launch. Pinned games stay at the top within each filter. If play history or size data is unavailable, the corresponding sort button is hidden.
- **Review the full game list.** Each row shows the OptiScaler installation record, DLL, last play time, storage location, and game size. The recorded version reflects the original installation and can differ from a manually replaced DLL. **Needs review** checks for missing configuration files and duplicate OptiScaler proxy DLLs. Other conflicts and game compatibility require separate checks.
- **Search advanced settings.** In **Advanced → Search settings → All tabs**, search 289 settings by Korean label, INI key, or option. Try `INT8` or `[FSR] Fsr4ForceEnableInt8`. You can edit results directly, eight at a time. Use **Changes only** to narrow the list or preview which values a section reset will change.

## Compare two image quality profiles

1. Exit the game. For a game managed by this plugin, open **Basic → Settings** or **Advanced → Image quality**.
2. Expand **Quality/FPS profiles A/B** and choose **Save current** for A.
3. Adjust the frame limit, sharpness, or other settings. Wait for the changes to save, then save the current values in B.
4. Select **Compare** for A to check the saved values against the current settings, then choose **Apply A**. Apply B to return to your second configuration.

Profiles cover up to 22 values across frame limiting, sharpness, VSync, output scaling, CAS, anisotropic filtering, mipmaps, and FSR 4 presets. The exact count varies by game because the plugin excludes groups controlled by the wiki or runtime. Switching profiles in Phantom Blade Zero also preserves output scaling. Profiles exclude DLLs, the upscaler type, frame generation, launch options, and external mod settings.

Profiles live in `quality-profiles` under the plugin settings directory. The plugin distinguishes installations of the same game by path, installation time, version, and proxy DLL. **Reinstalling OptiScaler in a game starts a fresh set of profiles.** Updating only the plugin ZIP leaves game folders intact. The plugin stops if the settings change after the preview or if the game is running.

## Read the logs

Open **Install → Logs** for a game to check the last entry and initialization status. The log view distinguishes attempts to create an upscaler, successful switches, failures, and driver DLL loads. **Details · Values** compares the INI settings with the log. **Errors & warnings** shows up to 25 recent issues.

Changes to logging take effect on the next launch. The viewer reads up to 512 KB from the end of the file. If that omits the beginning, the version or initialization status may be unavailable. An older log or a driver DLL name alone cannot confirm that FSR 4.1.2 INT8 Lite is active.

## How the comparison informed v0.0.27

- [OptiScaler GUI](https://github.com/King4s/OptiScaler-GUI) informed list sorting, view options, and change previews. The full management screen shows details, while the quick panel uses collapsible filters. We compared the [troubleshooting guide](https://github.com/King4s/OptiScaler-GUI/blob/main/docs/TROUBLESHOOTING.md) with the [OptiScaler 0.9.5 initialization code](https://github.com/optiscaler/OptiScaler/blob/v0.9.5/OptiScaler/dllmain.cpp) to distinguish startup from completed initialization.
- The per-game install workflows in [DeckyScaler](https://github.com/arttttt/DeckyScaler) and [OptiTux](https://github.com/Spexxl/OptiTux) inspired the version and status display in the game list. This package omitted Proton switching and downloads of other versions.
- Backup and rollback in [OptiScaler Auto Manager](https://github.com/Ripplingsnake12/optiscaler-auto-manager) and [OptiScaler Installer](https://github.com/Wimukthi/OptiScalerInstaller) informed the A/B comparison and selective restoration of image quality settings. Backups of original files remain separate.
- We reviewed compatibility guidance and automatic setup in [OptiClick](https://github.com/onehoon/OptiClick). The Korean edition retained its official wiki settings and added reasons for review to the game list.
- We compared the launch options guide from [Decky Framegen](https://github.com/xXJSONDeruloXx/Decky-Framegen) with [decky-optiscaler’s Phantom Blade Zero notes](https://github.com/danielcamilo1/decky-optiscaler/blob/main/docs/phantom-blade-zero.md). We retained the launch option merging behavior, special install paths, and guidance for 100% output scaling. No remote script or separate launcher wrapper was added.

## Verification scope

We rechecked the 726 games and 206 detail pages from the [wiki audit](wiki-audit.md) using saved data. We retained OptiScaler 0.9.5, SDK 2.4, the FSR 4.1.2 INT8 Lite default for Steam Deck, and OptiPatcher build `4acc9a6`. Testing used a virtual Steam library and simulated UI on a PC. We did not test physical controls on Steam Deck or Legion Go 2 or measure in-game performance.
