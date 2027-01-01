# Decky Proton FSR · Opti

**English** · [한국어](README.ko.md)

[Install Decky Proton FSR](../README.md) · [Wiki review](docs/wiki-audit.md) · [OptiPatcher source and checksum](docs/optipatcher-provenance.json)

## Choose a version and check compatibility

Close the game and select it under **Opti → Games**. Both installers show the current version under **Installed** and the proposed version under **To install**.

- **0.9.5 · Bundled** is the default for new installations. To switch back from v10, open **Install → Switch · Reinstall**, select **0.9.5 · Bundled**, and reinstall.
- **v10 · Latest nightly → Check for updates** shows the latest build and download size from [OptiScaler’s nightly releases on GitHub](https://github.com/optiscaler/OptiScaler-nightly/releases). When you start installation, the plugin downloads the build and checks its size and SHA-256 checksum. It doesn’t verify digital signatures. Read the compatibility notes first if your game requires a signed build.
- To refresh the compatibility notes, select **Full settings → Settings → Compatibility list → Download again**. You can look up games before installing them. Refreshing the list leaves installed DLLs untouched.

## Organize games and compare profiles

- Select the star at the top of a game’s settings to pin it. In Quick Access, open **Games → View** to sort the list or show only pinned games, games without OptiScaler, or games that need review. **Full settings** shows installation records alongside storage locations.
- With the game closed, open **Basic → Settings** or **Advanced → Image quality** to save two profiles (A and B) for image quality and FPS limits. Compare them before applying one. Reinstalling OptiScaler resets the profiles for that game.
- In advanced settings, select **Search settings → All tabs** to find an option by its label, INI key, or value. Before resetting a section, you can preview which values will change.
- Open **Install → Logs** to review startup messages, upscaler changes, errors, and warnings. Use **Details · Values** to compare values from the log with those saved in the INI file.
- [Usage notes and comparison with eight GitHub projects](docs/related-projects-0.0.27.md)

## Find games and check their settings

- Search by game title, Korean alias, or Steam App ID. **Installed** means the plugin found an OptiScaler DLL in the game folder, even if you installed it with another tool. If you see **Needs review**, check the game’s INI file and look for duplicate DLLs.
- Basic settings list the upscaler first. In advanced settings, you can search the current tab by label or INI key. **Changes only** shows the values you’ve set explicitly.
- If the wiki recommends settings for the game, **Install → Reapply** updates only those entries in `OptiScaler.ini`. **Reset settings** restores defaults and discards your edits. To replace DLLs or patch files, close the game, then use **Manual install** to reinstall OptiScaler or update OptiPatcher.
- The plugin includes OptiPatcher 0.45 (build `d92deb3`), which supports the changes to Reflex in Phantom Blade Zero. Games keep their existing files until you update them.
- The [wiki review](docs/wiki-audit.md) lists game-specific cautions and describes what we checked.

## Installation and launch options

- Turn on **Set Steam launch options** to merge `SteamDeck=0` and the required DLL overrides into the selected game’s launch options. This applies to Dragon’s Dogma 2 as well. Check that the preview includes any MAKO or LSFG-VK commands and other options you already use. If you skip this step, enter the required options in Steam manually.
- Updating the plugin leaves your game files and settings untouched. During a manual installation, select **Keep OptiScaler.ini** to convert compatible settings to the new version’s format.
- When you switch between 0.9.5 and v10, the plugin backs up the files it manages in a ZIP archive in the game folder. For v10 updates, enable **Keep the previous v10 build** to save one build per game. Close the game and select **Restore build** to go back while keeping your current INI settings and Steam launch options.
- Before downloading an update with that option enabled, the plugin checks any existing `decky-previous-v10.zip`. If the file is damaged or doesn’t match the installation record, the plugin leaves it untouched. You can still update without saving the previous build.
- If restoring a build, deleting a backup, or clearing a saved download gets no reply within 15 seconds, the plugin checks the current status without repeating the operation. Select **Recheck status** if the result is still unclear.
- The plugin includes the official OptiScaler 0.9.5 release and FidelityFX SDK 2.4 with FSR 4.1.2 and FSR-FG 4.0.2.
- For Onimusha: Way of the Sword, the plugin uses REFramework to load the FSR 4.1.2 Lite libraries from a separate folder. This preserves the game’s original FidelityFX DLLs.
- On Steam Deck, the default settings for Cyberpunk 2077 keep DLSS frame generation input enabled and disable frame generation output. This helps reduce repeated warnings about frame counts.
- The log summary shows separate counts for errors and warnings. Open **Errors & warnings** to see up to 25 recent issues.
- The [bundled wiki snapshot](defaults/wiki-snapshot.json) covers 809 games and includes 207 detailed guides. Some games require extra steps or a manual installation.
- The plugin sets **Home** as the menu key for REFramework and **Insert** for OptiScaler. The REFramework menu stays closed when the game starts.
- Save your settings and restart the game for changes to take effect. Live editing is disabled.

## Download and installation status

- Use the same Steam account and installation folder when you reopen the installer. In **Manual install**, choose **Select saved folder** if prompted.
- Select **v10 · Latest nightly**. Choose **Resume and install** for a partial download or **Install saved file** if the download finished. The plugin checks the saved file against the latest release. If a newer build is available, it downloads that build from scratch. It clears temporary files after a successful installation.
- If the installer is slow to respond, select **Check job status**. If you closed the installer, check the game’s Steam launch options after installation.
- If you change the installation in another window, the plugin stops the operation in the first window. Refresh that window, check the installed version and folder, then try again.
- The manual installer remembers the folder you selected and keeps your preference for applying wiki recommendations automatically. If you select a different folder while installation is in progress, the plugin remembers your last choice.

## Previous versions and credits

- [Standalone Korean edition changelog](CHANGELOG.md) · [v0.0.27 verification notes](docs/verification-0.0.27.md)
- [Upstream project](README.upstream.md) · [License](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)
