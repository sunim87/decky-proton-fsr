# Decky Eclipse · Standalone changelog

**English** · [한국어](CHANGELOG.ko.md)

This history covers the standalone plugin. See the [Eclipse guide](README.md) for the version built into Decky Proton FSR.

## v0.2.8 — 2026-12-14

- Added automatic refresh of the release catalog and verified install rules on first open. Updated the bundled download URLs for five games.
- Put new installations of Need for Speed Heat on hold after a security warning. Existing installations can still be restored.
- Added a release selector for Cyberpunk 2077 and The Blood of Dawnwalker, with a warning when builds differ.
- Strengthened checks for Steam App IDs and required paths. Corrupt game data or cache entries no longer hide other games.
- Stopped file replacement during game updates and prevented older originals from overwriting files after a build change. Non-Steam games can be restored from the install record even if the release disappears from the catalog.
- Added verification of restored files and cleanup of the corresponding backups on completion. The plugin also identifies temporary files from interrupted copies.
- Added a second check after saving launch options. Prevented Steam account mix-ups, duplicate environment variables, and conflicts between restoration and automatic setup. Unfinished work for another game no longer blocks a new installation.

## v0.2.7 — 2026-11-10

- Recognized the distribution site’s new third-party category. The verified Cyberpunk 2077 2.5 port and The Witcher 3 remain eligible for automatic installation after a refresh.

## v0.2.6 — 2026-11-09

- Added verified install rules from GitHub to the catalog refresh.
- Added the **Awaiting verification** status for releases with missing or mismatched rules. If a refresh fails, the plugin uses the last verified rules.

## v0.2.5 — 2026-11-06

- Updated the Stellar Blade 1.4.1 ZIP with the water surface fix.
- Added the unofficial Cyberpunk 2077 2.5 port and The Witcher 3 for Steam DX12 version 5.0.16.
- Enabled automatic installation for verified releases in the other mods category. Existing backups remain available for restoration.
- Verified downloads, installation, and restoration for all three releases in test folders on Steam Deck. The Cyberpunk 2077 2.5 port also passed installation and restoration in the actual game folder. All seven target paths matched their original contents and file presence after restoration.

## v0.2.4 — 2026-10-25

- Enabled the install button when the game build differs from the target build.
- Added a confirmation dialog showing both versions and asking “This mod targets another game build. Install anyway?”
- Required **Yes** to proceed with that installation. Selecting **No** or closing the dialog cancels without downloading or changing files.
- Kept the orange **Build mismatch** indicator, original file backups, and restore option.

## v0.2.3 — 2026-10-25

- Added color-coded status indicators to the game list and settings screen. Green means **Supported**, orange means **Build mismatch**, and red means **Unsupported**.
- Counted games with a build mismatch separately from supported games.
- Avoided reporting a mismatch for non-Steam games or releases without build information.

## v0.2.2 — 2026-10-25

- Excluded tools such as Proton, Steam Linux Runtime, Steamworks Common Redistributables, and ProtonPlus from the game list.
- Excluded custom compatibility tools containing `compatibilitytool.vdf`.
- Kept games whose titles happen to contain the word “Proton.”

## v0.2.1 — 2026-10-25

- Fixed `CERTIFICATE_VERIFY_FAILED` in Decky’s embedded Python.
- Added explicit loading of the SteamOS system CA store and bundled certifi’s public CA certificates.
- Kept certificate and hostname verification enabled.

## v0.2.0 — 2026-10-25

- Added automatic download, extraction, backup, installation, and restore rules for all 58 games.
- Added handling for Steam Deck presets, required launch options, Proton DLLs, excluded files, and additional archives.
- Added support for Starfield’s required extra textures.
- Added chunked downloads and retries for large files, SHA-256 checks, rollback on failure, and recovery records that survive restarts.
- Tested installation and restoration in test folders using the actual archives for all 58 games.

## v0.1.1 — 2026-10-25

- Added the installed games list, per-game install and restore screens, color-coded status indicators, overall progress, and task details.

## v0.1.0 — 2026-10-25

- Released the first standalone Decky Eclipse plugin.
- Listed 58 releases and supported automatic installation and restoration for the specified build of Expedition 33.
