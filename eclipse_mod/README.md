# Decky Proton FSR · Eclipse

**English** · [한국어](README.ko.md)

[Install Decky Proton FSR](../README.md) · [Supported games and releases](docs/SUPPORTED_GAMES.md) · [Install rules](recipes.json)

Open **Decky Proton FSR → Eclipse** to download, install, or remove optimization mods for individual games. If you have the standalone Decky Eclipse plugin installed, the Eclipse tab stays locked. To switch to the built-in tab, remove the standalone plugin, keep its settings and `backups` folder, then reopen the tab.

## Features

- Find games in your Steam libraries, including games on microSD cards and non-Steam shortcuts. Eclipse hides tools such as Proton, Steam Linux Runtime, Steamworks Common Redistributables, and ProtonPlus.
- Choose from 62 mod releases for 60 games in v0.1.14. You can restore the original files after installing a mod.
- Track overall progress and see which files Eclipse is downloading, backing up, or copying for each game.
- Apply any required launch options and Proton DLL settings, then restore the previous settings when you remove a mod.
- Select **Refresh games and releases** to get the latest catalog and verified installation rules. Once a mod is verified, you can install it without reinstalling the plugin.
- Resume interrupted downloads and retry individual parts of large files. Eclipse verifies each file’s SHA-256 checksum and blocks installation while the game is running.

| Status | Meaning |
|---|---|
| 🟢 Supported | A mod is available and Eclipse found no build mismatch. |
| 🟠 Build mismatch | Your Steam build differs from the one the mod targets. |
| 🟠 Waiting for download link | The publisher hasn’t provided a download link yet. |
| 🟠 Waiting for install rules | The release doesn’t match a verified installation rule yet. |
| 🔴 Install on hold | A security warning or an unreadable installation record prevents installation. |
| 🔴 Unsupported | The game is missing from the catalog. |

Eclipse can’t flag a mismatch if a release has no Steam build ID or a non-Steam shortcut prevents the comparison. In either case, compare the versions manually before installing.

## Install a mod or restore the game

1. Select **Refresh games and releases**, then choose a game. If **Choose release** appears, match the mod to your version of the game. Cyberpunk 2077 has separate releases for 2.3 and 2.51. The Blood of Dawnwalker has releases for 1.1.0 and 1.2.0.
2. Select **Download mod** to save the files for later. To install right away, close the game and select **Download and install mod**. If you’ve already downloaded the files, close the game and select **Install mod**.
3. Eclipse checks and extracts the files, backs up the originals, and installs the mod. It merges any required launch options with existing settings from Combo and Opti.
4. To remove a mod, close the game and select **Restore original**. Check the game and mod names, then select **Restore**. The dialog defaults to **Cancel**.

If Eclipse is slow to confirm an installation or restore, select **Check job status**. Eclipse checks progress and the installation record without repeating the operation.

If you disconnect a game drive, **Launch setup pending** lists each missing game with an unfinished launch option change or restore. Reconnect the drive and refresh the game list.

### Pause or resume downloads

You can download mods for up to three games at once. To start another download, return to the list and choose a different game. Expand **Downloads** to see each game’s progress.

The clock icon shows **Awaiting verification** while a downloaded file is in the queue and **Verifying** while Eclipse checks it. Eclipse finishes the current file first, then gives priority to the release you have open.

Select **Delete downloads only** in the game's details to check the release and file size before deleting verified downloads. Eclipse keeps installed mods, backups, shared files and partial downloads.

Reconnect external storage and open **Clean up old downloads** in the game list to review older releases and downloads for games that are no longer detected. Select one file at a time. Eclipse records game names and mod versions locally and tries to identify existing downloads before replacing its installation rules. Files that can't be identified still appear by their `.ready` filename.

- Select **Pause** to keep what you’ve downloaded and **Resume** to continue. Paused downloads count toward the three-game limit.
- After a restart, Eclipse tries to resume downloads that were running. To continue one you paused, select **Download mod** on the same release. Look for **Downloaded** before selecting **Install mod**.
- Confirming **Cancel download** deletes the parts you’ve downloaded for the current file.

### If the mod targets a different game build

You can still select the install button if the builds differ. The confirmation dialog shows your Steam build and the version the mod supports.

> This mod targets another game build. Install anyway?

Select **Yes** to proceed. If you select **No** or close the dialog, Eclipse cancels the request before downloading or changing any files. The mod may still be incompatible with your build.

## Game requirements

- See [Supported games and releases](docs/SUPPORTED_GAMES.md) for target builds, selected presets, and setup notes.
- If a mod has several variants, Eclipse prioritizes the variant for the official game release and the Steam Deck performance preset. It skips variants for other devices and quality settings.
- Some mod authors haven’t confirmed compatibility with the official game release. Check the warnings on the game’s details page.
- **Starfield** requires an additional texture archive of about 8.9 GB. Allow extra space for extraction and backups.
- Eclipse blocks new installations for **Need for Speed Heat** because the download triggered a security warning. You can still restore the original files if Eclipse has the installation record.
- For a non-Steam game such as **Alan Wake 2**, we recommend adding the game’s executable to Steam under its English title.
- If a mod calls for changes to in-game graphics, a different Proton version, SDWEAK, or overclocking, you’ll need to handle those steps manually. Eclipse skips the prebuilt shader cache for Star Wars Outlaws because it depends on specific OS and Proton versions.

## Backups and recovery

For new installations, Eclipse saves backups in `Decky Proton FSR/eclipse/backups/<appid>/` under the Decky settings folder. Keep each game’s installation record (`journal.json`) together with its original files (`original/`).

If you switched from the standalone plugin, Eclipse can keep using `Decky Eclipse/backups`. If both backup folders exist, Eclipse stops. Keep both folders and check the installation records before proceeding.

Eclipse saves the installation record before changing game files. If an error occurs, it tries to undo the changes. Restoring a game removes files added by the mod and cleans up empty folders.

Eclipse also backs up the original launch options and Proton DLL settings. It checks the launch options in Steam before marking the operation complete. If it can’t read settings for the current account, open the game’s properties in Steam and try again.

If only the launch options are pending, reconnect the drive containing the game. Sign in to the Steam account you used to install the mod and refresh the list.

| Status | Action |
|---|---|
| **Launch setup pending** | **Retry launch setup** |
| **Launch restore pending** | **Retry launch restore** |

After a successful restore, Eclipse deletes the backups and temporary files for that operation. It stops and keeps the backups if restoring would undo a game update or overwrite changes made by another mod. If the original files are intact, Eclipse can remove just the files it added that remain unchanged.

You can’t force a restore if the game has been moved or deleted, or if the backup is damaged. A restore returns the game to its state just before installation, including any earlier mods. **Restore your games before uninstalling the plugin.**

Eclipse backs up files that a mod removes, so you may recover less disk space than the mod author estimates. It clears temporary downloads and extracted files after installation.

## Sources and verification

[Steam Deck Base](https://steamdeckbase.org/optimization) hosts the mod catalog and archives. Eclipse fetches [the latest install rules](https://github.com/sunim87/decky-proton-fsr/blob/main/eclipse_mod/recipes.json) from Decky Proton FSR and falls back to cached or bundled data if a refresh fails. The plugin ZIP contains no mod archives.

`recipes.json` lists the download URL, SHA-256 checksum, preset, file paths, and supported builds for each verified release. If the URL or file changes, the rule needs an update. A matching checksum confirms that the downloaded file is identical to the one reviewed. It can’t verify the author’s signature or rule out malware.

Eclipse checks HTTPS certificates and hostnames. To support Decky’s embedded Python environment, it uses both the SteamOS certificate store and the public CA certificates bundled with certifi.

## Development and test records

- The [maintenance guide](docs/MAINTAINING.md) covers building the integrated plugin and verifying install rules.
- The [standalone changelog](CHANGELOG.md) and [v0.2.8 test records](docs/archive-validation.json) predate the integration with Decky Proton FSR. The tests installed five mod releases in isolated game folders on Steam Deck, then restored the original files. Other path checks used sample files. The tests simulated Steam’s responses to launch option changes.

## License

The Eclipse module uses the [MIT license](LICENSE). The original authors retain the rights to their ECLIPSE mods. See [third-party notices](THIRD_PARTY_NOTICES.md), [7-Zip’s license](bin/License.txt), and [certifi’s license](certs/LICENSE.certifi) for sources and license terms.

This project is independent of ECLIPSE and Steam Deck Base.
