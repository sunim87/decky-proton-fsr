# Decky Proton FSR · Opti

**English** · [한국어](README.ko.md)

[Install Decky Proton FSR](../README.md) · [Wiki review](docs/wiki-audit.md) · [OptiPatcher source and checksum](docs/optipatcher-provenance.json)

## Choose a version and check compatibility

Close the game, then select it under **Opti → Games**. Both the automatic and manual installers show **Installed** and **To install** so you can compare versions before making changes.

- **0.9.5 · Bundled** is the default for a new installation. To switch back from v10, open **Install → Switch · Reinstall**, select **0.9.5 · Bundled**, and reinstall.
- **v10 · Latest nightly → Check for updates** shows the build and download size from the [official nightly releases](https://github.com/optiscaler/OptiScaler-nightly/releases). The plugin downloads the build when you start installation and checks its size and SHA-256 checksum. These checks do not verify a digital signature. For games that require a signed build, read the compatibility notes first.
- **Full settings → Settings → Compatibility list → Download again** refreshes game compatibility information. You can look up games you haven't installed. Refreshing the list leaves installed DLLs unchanged.

## Manage games and compare settings

- Select the star at the top of a game's settings to pin it. In the Quick Access panel, use **Games → View** to sort games or filter for pinned games, missing installations, or games that need review. The full view shows installation records and storage locations together.
- Close the game and open **Basic → Settings** or **Advanced → Image quality** to save A/B profiles for image quality and FPS limits. Compare the settings before applying a profile. Reinstalling OptiScaler for that game starts a fresh set of profiles.
- In advanced settings, use **Search settings → All tabs** to search by label, INI key, or option value. Before you reset a section, you can preview which values will change.
- Open **Install → Logs** to check initialization, upscaler changes, errors, and warnings. **Details · Values** distinguishes values reported in the log from those saved in the INI file.
- [Usage notes and comparison with eight GitHub projects](docs/related-projects-0.0.27.md)

## Find games and review their settings

- Search by game title, Korean alias, or Steam App ID. **Installed** means the plugin detected an OptiScaler DLL in the game folder, including installations made with other tools. If you see **Needs review**, open the game's settings and check the INI file and any duplicate DLLs.
- Basic settings show the upscaler first. In advanced settings, search the current tab by label or INI key. **Changes only** shows values you've set explicitly.
- When a wiki recommendation is available, **Install → Reapply** updates only the recommended values in `OptiScaler.ini`. **Reset settings** restores the defaults and discards manual edits. To replace DLLs or patch files, close the game and reinstall from the manual installer or update OptiPatcher.
- The plugin bundles OptiPatcher 0.45, build `d92deb3`, which handles the Reflex changes in Phantom Blade Zero. Existing game installations keep their current files until you update them.
- The [wiki review](docs/wiki-audit.md) lists game-specific cautions and describes what we checked.

## Installation and launch options

- **Set Steam launch options** merges `SteamDeck=0` and any required DLL overrides into the selected game's launch options. This also applies to Dragon's Dogma 2. Review any existing MAKO or LSFG-VK commands and other options in the preview. If you skip this step, set the required launch options in Steam yourself.
- Updating the plugin leaves game files and settings unchanged. During manual installation, **Keep OptiScaler.ini** transfers compatible settings to the new version's format.
- When switching between 0.9.5 and v10 installations managed by the plugin, it saves the existing files in a ZIP in the game folder. Updating from one v10 build to another skips this backup.
- The plugin includes the official OptiScaler 0.9.5 release and FidelityFX SDK 2.4 with FSR 4.1.2 and FSR-FG 4.0.2.
- Onimusha: Way of the Sword uses REFramework and loads FSR 4.1.2 Lite libraries from a separate folder to preserve the game's original FidelityFX DLLs.
- For Cyberpunk 2077, the Steam Deck defaults keep DLSS frame generation input enabled and turn off output to reduce repeated frame count warnings.
- The log summary counts warnings and errors separately. **Errors & warnings** shows up to 25 recent issues.
- The [wiki snapshot](defaults/wiki-snapshot.json) bundled with v0.1.10 covers 809 games and 206 detail pages. Some games have restrictions on automatic installation or require extra steps.
- Installing REFramework sets its menu key to **Home** and keeps the menu closed on startup. OptiScaler uses **Insert**.
- Live settings changes are disabled. Save your changes and restart the game.

## Download and installation status

- Reopen the game's installation screen with the same Steam account and installation folder. In **Manual install**, use **Select saved folder** if prompted.
- Select **v10 · Latest nightly**. Choose **Resume and install** for a partial download or **Install saved file** for a complete one. The plugin checks the saved download against the latest release. If a newer build is available, it downloads that build from the beginning. A successful installation clears the temporary files.
- If the installer is slow to respond, select **Check job status**. If you closed and reopened the installer, check Steam's launch options once the files are in place.
- If the installation changes in another window, the older window stops its operation. Refresh, check the installed version and path, then select the action again.
- Manual installation saves the selected folder and keeps your existing automatic wiki settings. If you select a different folder while installation is in progress, the plugin keeps your newer selection.

## Previous versions and credits

- [Standalone Korean edition changelog](CHANGELOG.md) · [v0.0.27 verification notes](docs/verification-0.0.27.md)
- [Upstream project](README.upstream.md) · [License](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)
