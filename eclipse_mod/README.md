# Decky Proton FSR · Eclipse

**English** · [한국어](README.ko.md)

[Install Decky Proton FSR](../README.md) · [Supported games and releases](docs/SUPPORTED_GAMES.md) · [Install rules](recipes.json)

Open **Decky Proton FSR → Eclipse** to download, install, or remove optimization mods for individual games. The Eclipse tab is locked while the standalone Decky Eclipse plugin is installed. To switch, keep your existing settings and `backups` folder, remove the standalone plugin, then reopen the tab.

## Features

- Find games in Steam libraries and on microSD cards, including non-Steam shortcuts. The list hides tools such as Proton, Steam Linux Runtime, Steamworks Common Redistributables, and ProtonPlus.
- Install and restore 62 mod releases for 60 games using the rules bundled with v0.1.10.
- Track overall progress as well as downloads, backups, and file copies for each game.
- Apply any required launch options and Proton DLL settings, then restore the previous settings when you remove a mod.
- Select **Refresh games and releases** to fetch the latest catalog and verified install rules. You can install newly verified mods without reinstalling the plugin.
- Resume and retry large downloads in chunks. Eclipse checks SHA-256 hashes and blocks installation while the game is running.

| Status | Meaning |
|---|---|
| 🟢 Supported | A mod is available and Eclipse has detected no build mismatch. |
| 🟠 Build mismatch | Your Steam build differs from the one the mod targets. |
| 🟠 Awaiting verification | The download link is missing or the release does not match a verified install rule. |
| 🔴 Install on hold | A security warning or an unreadable install record prevents installation. |
| 🔴 Unsupported | The game is missing from the catalog. |

If a release has no Steam build ID, or a non-Steam shortcut prevents comparison, Eclipse cannot flag a mismatch. Check the versions yourself before installing.

## Install a mod or restore the game

1. Select **Refresh games and releases**, then choose a game. If you see **Choose release**, pick the version that matches your game. Cyberpunk 2077 has separate releases for 2.3 and 2.51, and The Blood of Dawnwalker has releases for 1.1.0 and 1.2.0.
2. Select **Download mod** to save the files for later. To install immediately, exit the game completely and select **Download and install mod**. If the download is already verified, select **Install mod**.
3. Eclipse checks and extracts the files, backs up the originals, and installs the mod. It merges any required launch options with existing settings from Combo and Opti.
4. To undo the installation, exit the game and select **Restore original**. Check the game and mod names, then select **Restore**. The dialog defaults to **Cancel**.

If an installation or restore takes time to respond, select **Check job status**. This checks progress and the install record without starting the operation again.

### Pause or resume downloads

You can download mods for up to three different games at once. Return to the list and choose another game to add a download. Expand **Downloads** to see each transfer.

- **Pause** keeps the downloaded parts. Select **Resume** to continue. A paused transfer still occupies one of the three slots.
- After a restart, Eclipse tries to resume active downloads automatically. For a download you paused, choose the same release and select **Download mod** to reuse saved parts. Check for **Downloaded** before selecting **Install mod**.
- Confirming **Cancel download** deletes the partial files for the current file.

### When the game build differs

You can still select the install button. The confirmation dialog shows your installed Steam build and the version the mod supports.

> This mod targets another game build. Install anyway?

Only **Yes** proceeds. Selecting **No** or closing the dialog cancels the request without downloading or changing files. Allowing installation on a different build does not guarantee compatibility.

## Game requirements

- See [Supported games and releases](docs/SUPPORTED_GAMES.md) for target builds, selected presets, and setup notes.
- When a mod has several variants, Eclipse prioritizes the official game release and the Steam Deck performance preset. It skips variants for other devices and quality settings.
- Some authors have not verified compatibility with the official game release. The game details screen also shows these warnings.
- **Starfield** requires an additional texture archive of about 8.9 GB. Allow extra space for extraction and backups.
- **Need for Speed Heat** is on hold after a security warning on the download. You can still restore an existing installation if Eclipse has its install record.
- For non-Steam games such as **Alan Wake 2**, add the actual game executable to Steam and use the English game title.
- You handle in-game graphics settings, SDWEAK installation, Proton version changes, and overclocking yourself. Eclipse skips the prebuilt shader cache for Star Wars Outlaws because it depends on specific OS and Proton versions.

## Backups and recovery

For new installations, Eclipse uses `Decky Proton FSR/eclipse/backups/<appid>/` in the Decky settings directory. Each game’s folder holds the install record (`journal.json`) and original files (`original/`). Keep them together. If you switched from the standalone plugin, Eclipse can continue using `Decky Eclipse/backups`. If both backup folders exist, Eclipse stops. Keep both folders and check the installation records before proceeding.

Eclipse saves the installation record before changing game files. If an error occurs, it attempts to roll back the changes. Restoration removes files added by the mod and cleans up empty folders.

Eclipse also saves the original launch options and Proton DLL settings. It reads the launch options back from Steam to confirm the saved value before marking the operation complete. If it cannot check the active account’s settings, open the game’s properties in Steam and try again.

If only the launch options are pending, reconnect the drive containing the game. Switch to the Steam account that applied the mod, then refresh the list.

| Status | Action |
|---|---|
| **Launch setup pending** | **Retry launch setup** |
| **Launch restore pending** | **Retry launch restore** |

After restoring the game, Eclipse deletes the backups and temporary files for that operation. If a game update would require restoring older files, or another mod has changed an installed file, Eclipse stops and keeps the backups. If the originals are intact on the current build, Eclipse can remove just the unchanged files it added.

There is no forced restore for a moved or deleted game or a damaged backup. Restoring brings back the state immediately before installation, including any earlier mods. **Restore your games before uninstalling the plugin.**

Eclipse keeps backup copies of files a mod removes, so the free space you gain may be less than the mod author estimates. Eclipse clears temporary downloads and extracted files after installation.

## Sources and verification

[Steam Deck Base](https://steamdeckbase.org/optimization) hosts the mod catalog and archives. Eclipse fetches [the latest install rules](https://github.com/sunim87/decky-proton-fsr/blob/main/eclipse_mod/recipes.json) from Decky Proton FSR and falls back to cached or bundled data if a refresh fails. The plugin ZIP contains no mod archives.

`recipes.json` records the download URL, SHA-256 hash, preset, paths, and supported builds for each inspected release. If the URL or file changes, the rule needs an update. A matching hash confirms that the file matches the inspected copy. It cannot verify the author’s signature or rule out malware.

Eclipse verifies HTTPS certificates and hostnames. It uses the SteamOS certificate store and the bundled certifi collection of public CA certificates to accommodate Decky’s embedded Python environment.

## Development and test records

- The [maintenance guide](docs/MAINTAINING.md) covers building the integrated plugin and verifying install rules.
- The [standalone changelog](CHANGELOG.md) and [v0.2.8 test records](docs/archive-validation.json) predate integration. Those tests installed and restored five releases in isolated game folders on Steam Deck. The remaining path checks used sample files. The tests simulated Steam’s responses to launch option changes.

## License

The Eclipse module uses the [MIT license](LICENSE). The original authors retain the rights to their ECLIPSE mods. See [third-party notices](THIRD_PARTY_NOTICES.md), [7-Zip’s license](bin/License.txt), and [certifi’s license](certs/LICENSE.certifi) for sources and license terms.

This project is independent of ECLIPSE and Steam Deck Base.
