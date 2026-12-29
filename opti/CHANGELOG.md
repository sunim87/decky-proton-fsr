# Changelog

**English** · [한국어](CHANGELOG.ko.md)

This is the release history of the standalone Decky OptiScaler plugin. For the integrated version, see the [Opti guide](README.md) and [Decky Proton FSR releases](https://github.com/sunim87/decky-proton-fsr/releases).

## 0.0.27 · 2026-12-20

### Game list and controls

- Added search by game title, Korean alias, or Steam App ID. You can pin favorites, switch between cards and a list, filter by storage device, and sort by name, last played, or size.
- Returning from a game's settings preserves the search query, filters, and selection. Fixed D-pad navigation getting stuck or jumping to the end of the list.
- Running and installation status are now separate. Duplicate or missing DLLs and configuration file errors trigger **Needs review**.

### Settings and profiles

- Save, name, or delete A/B profiles for each game's image quality and FPS limit. Compare the two profiles with each other and with the current settings before restoring one.
- Search 289 advanced settings by Korean label, INI key, or option value. Added a **Changes only** filter, the ability to return individual settings to automatic values, and a preview of section resets.
- Fixed an issue where switching tabs, closing the panel, or starting or exiting a game could discard an FPS limit being edited or save it to the wrong game.
- Fixed edits affecting a setting with the same name in a different mod when multiple configuration files were combined. Preserved Korean comments, original encoding, and line endings.

### Compatibility and game-specific settings

- Expanded the bundled wiki from 725 to 726 games and from 204 to 206 linked detail pages. Added Silver Palace and recovered the Infinity Nikki details.
- The **Compatibility** tab now shows recommended DLLs, custom installation paths, prerequisites, and warnings for games you haven't installed. Added Korean search terms for 87 games.
- Distinguished original games, sequels, remasters, and demos. Automatic selection pauses when the edition or installation location is unclear. The plugin rechecks folders and required executables for the 12 special installation paths.
- Included the OptiPatcher 0.42 Reflex compatibility fix for Phantom Blade Zero. Adjusted Linux DLL choices for Need for Speed Unbound and Wild Hearts, and launch options for Palworld and several Unity games.
- Disabled automatic installation for Atlas Fallen: Reign of Sand, Gears of War: Reloaded, EA Sports WRC, and Minecraft RTX. Each entry explains why, and manual settings remain available.

### Installation, recovery, and Steam launch options

- Reapplying wiki settings leaves DLLs in place. When you choose to keep settings, reinstalling the same runtime preserves the INI and the selected FSR 4 build.
- Before reinstalling or uninstalling, the plugin checks whether you replaced any files it manages. It saves modified files separately in `decky-modified-files` and stops if the original backup and installation record disagree.
- Improved detection of the original installation folder and launch option backup after a game update moves the executable. Protected DLLs, scripts, and license files from other mods.
- Preserved game arguments, gamescope options, environment variables, and other DLL overrides. If Steam rejects a launch option restore, the plugin keeps the backup so you can compare and retry from the setup guide.

### FSR 4 and diagnostics

- The plugin checks the DLL and configured path before displaying FSR 4.1.2 INT8 Lite. Fixed an issue that cleared an existing Lite selection on RDNA 3 and 3.5.
- Added checks for all six SDK files managed by the plugin. You can confirm a repair if a file is damaged. For REFramework and OptiPatcher, the plugin shows separately whether the files are present and whether loading is enabled.
- Diagnostics distinguish saved settings from the latest session log and list upscaler loading, initialization, and failures separately. Errors and frame generation status from previous sessions no longer carry over.
- You can copy a diagnostic summary that omits game names, file paths, launch options, and raw logs.

## 0.0.26 · 2026-12-14

- Synced 725 games and 204 detail pages from the 726 rows of the official wiki at `7a0d3d5`, excluding one duplicate Smalland row. Automatic selection now distinguishes Horizon Zero Dawn from its remaster.
- Selected OptiPatcher for FSR 3 input in Slitterhead and configured DLSS spoofing for Dawn of War IV. Updated the official Guns of Eschaton title and the FSR 3.1 label for Darktide.
- Documented the three input methods and XeFG and HUDFix requirements for Path of Exile 2, plus when to back up and replace Nvngx FG files in Arknights: Endfield. Fixed how the plugin handles advice against using frame generation in DOOM: The Dark Ages.
- Kept DX12 as the default for Red Dead Redemption 2. Added a conditional workaround for startup errors reported on Windows.
- Bundled official OptiPatcher 0.42 build `f012ad9`. Installation, updates, and removal now check file ownership and backups. Preserved manually installed files and kept managed ASI loading enabled when resetting settings.
- Kept OptiScaler 0.9.5, SDK 2.4, and FSR 4.1.2 INT8 Lite as defaults. Strengthened checks on installed FSR DLLs and the extraction cache. Removal stops if the installation record is corrupt.
- Checked 289 settings across 34 sections and restored the display of 15 library paths. Aligned GPU vendor IDs and frame time inputs with the official code.
- Fixed failed wiki settings saves appearing as successful. Preserved INI comments and line endings, existing Steam launch arguments, and other DLL overrides during merges.
- Reviewed the upstream development branch at `c8603e5`. The stable package excludes v10-only features and the live control ASI.

## 0.0.24 · 2026-12-09

- Synced 724 compatibility entries and 203 detail pages from OptiScaler wiki revision `0014103`.
- Disabled FSR input and DXGI spoofing for Rayman Legends Retold and added the DX12 launch option for Satisfactory.
- Separated the Vulkan OptiPatcher steps from the default DX12 installation for Red Dead Redemption 2. Added installation notes about the external ASI for Where Winds Meet and the required mod for NieR: Automata.
- Reviewed changes in the upstream GitHub development branch at `a50c3d8`. The stable 0.9.5 DLL excludes the development changes.

## 0.0.23 final · 2026-11-28

- Restored focus to the selected game when returning to the list and improved D-pad navigation in the settings tab.
- Added 12 installation paths specified by the wiki. Automatic reinstallation after removal prefers the wiki path. If another installation remains in a different folder, the plugin points you to the correct location.
- Compared 723 official wiki entries and 201 detail pages against the OptiScaler 0.9.5 Quirks and development branch GameConfigs.
- Preserved the wiki's nested lists so conditional settings no longer affect unrelated entries. Avowed and Banishers keep conflicting inputs disabled unless the required `Engine.ini` edits are in place.
- Mapped legacy input options for Frostpunk 2 and Liminalcore to current keys. Flagged GTX-only options for Final Fantasy VII Rebirth for manual review.
- Restored missing settings for 007 First Light, Space Engineers 2, and other games. Fixed parsing of a malformed table in Black Myth: Wukong to recover frame generation inputs.
- Kept **Insert** for OptiScaler and **Home** for REFramework in games that use both.
- Fixed the display of known issues, frame generation inputs, and installation instructions from the wiki. Added settings requiring manual review to the main installation screen.

## 0.0.22 · 2026-11-28

- Synced 723 games and 201 detail pages from official wiki revision `12eac118`. Updated guidance for NieR: Automata, Onimusha: Way of the Sword, Monster Hunter Wilds, Pragmata, and other games.
- Prioritized the wiki's installation folder when it contains the game executable for Phantom Blade Zero, The Witcher 3, DCS World, Bus Simulator 21, Empire of the Ants, Marvel’s Midnight Suns, and Zenless Zone Zero.
- Folders with existing installations remain visible for removal and recovery. You can check the wiki notes for conditional settings and external mods.

## 0.0.21 · 2026-11-23

- Rechecked 722 entries and 200 detail pages from the November 18 official wiki snapshot. All INI keys and values used for automatic configuration passed schema validation. Flagged conditional settings and external steps in 93 entries for manual review.
- Changed installation and reset defaults for Cyberpunk 2077 to keep DLSS frame generation input enabled and disable output. On Steam Deck, FSR 4.1.2 initialized and repeated frame count warnings dropped to zero. Seven startup error lines remained in the log.
- The log summary shows separate warning and error counts from the latest log. The detail view shows the latest 25 entries.

## 0.0.20 · 2026-11-23

- Preserved the original FidelityFX DLLs for Onimusha: Way of the Sword and installed the official SDK 2.4 in a separate folder. Configured REFramework together with FSR 4.1.2 INT8 Lite.
- Verified the original DLL hashes and FSR 4.1.2 Lite upscaling after two uninstall and reinstall cycles on Steam Deck.

## 0.0.19

- Bundled the official OptiScaler 0.9.5 release and FidelityFX SDK 2.4. FSR 4.1.2 INT8 Lite is the default. The official SDK includes frame generation version 4.0.2.

## Archived notes for 0.0.13–0.0.17

- [0.0.17 · Dragon’s Dogma 2 defaults](docs/release-0.0.17.md)
- [0.0.16 · Menu shortcuts](docs/release-0.0.16.md)
- [0.0.15 · OptiScaler 0.9.4 and the experimental Lite DLL](docs/release-0.0.15.md)
- [0.0.14 · FSR 4 wiki update](docs/wiki-update-0.0.14.md)
- [0.0.13 · SDK 2.4 defaults and the Dragon’s Dogma 2 profile](docs/sdk24-default-0.0.13.md)

## [0.0.12] - 2026-10-30

[Wiki review and test results for 0.0.12](docs/wiki-update-0.0.12.md)

- Refresh the official compatibility snapshot to 717 rows and 198 linked pages; add Rivage and recover six rows missing their final Markdown pipe.
- Update 18 existing rows and bundle verified OptiPatcher v0.42 (c128807) for newly documented games.
- Keep untested, platform-specific and optional-mod settings out of the automatic Linux plan; surface external file steps for manual setup.
- Prefer newer bundled detail pages over old runtime caches. Protect active SDK 2.4 trial files from partial replacement.

## [Unreleased]

### Fixed

- **Live control never attached on v10.** v10 moved the OptiScaler libraries
  into `<game>/OptiScaler/`, so the bundled ASI — which sits in
  `OptiScaler/plugins/` — was deriving its folder by stepping up one level and
  landing in `OptiScaler/`, while the panel reads and writes the control files
  in the game folder where `OptiScaler.ini` lives. The ASI now reads the ini's
  absolute path from OptiScaler's own `Config` and writes there, removing the
  provisional status file it had already left in the wrong folder.

## [0.0.9] - 2026-10-21

FSR 4 Lite on the Steam Deck, on OptiScaler v10.

### Changed

- Bundled runtime upgraded to **OptiScaler 10.0.0-pre1** (324 settings across
  37 sections). v10 renamed the DX12 FidelityFX backend from `fsr31` to `ffx`
  (`ffx_12` for the DX11/Vulkan interop variants), moved the libraries into
  `<game>/OptiScaler/`, and dropped `fakenvapi` and `amd_fidelityfx_dx12.dll`.
- **FSR 4 — Steam Deck** is now **FSR 4 Lite — Steam Deck**, and needs no
  download. The payload ships AMD's driver FSR libraries `amdxcffx64.dll` and
  `amdvkffx64.dll`, and install writes `Fsr4GpuSupport=4` (INT8) and
  `Fsr4Model=3` (INT8 Lite, the model meant for APUs), with
  `Dx12Upscaler=ffx`, `Dx11Upscaler=ffx_12`, `VulkanUpscaler=ffx_12`,
  `UpscalerIndex=0`. The original v10 notes are in the source tree under `docs/steam-deck-fsr4.md`.
- `Fsr4Update` and `Fsr4ForceEnableInt8` are gone from v10; the Basic panel and
  the compatibility-list planner now speak `Fsr4GpuSupport` / `Fsr4Model`.
- **Live control is back.** The bundled ASI was rebuilt from `asi/` against the
  v10 headers, so the Quick Access panel can again change frame generation, the
  FidelityFX FG version, the upscaler and the FSR 4 model while the game runs.
  The ASI mirrors v10's `Config` and `State` — including the two per-API FFX
  upscaler lists and the FSR 4 enums — and validates every offset before writing.

### Fixed

- **Upgrading from 0.9.4 left the old layout behind.** Install now removes the
  stale root-level upscalers, `fakenvapi.*`, `D3D12_Optiscaler/` and the old
  live ASI, restoring any displaced game file instead of deleting it. The game's
  `OptiScaler.ini`, REFramework, PDPerfPlugin and launch record are kept.
- A folder the installer had just created for the new layout was being stashed
  as if it were the game's own, which made uninstall leave it behind.
- **The live-option map filed four settings under the wrong member.** The
  generator that builds it read the key-to-member pairing out of `Reload()`,
  where an option read into a local sits next to an unrelated member; it now
  takes the pairing from `Save()`, which states it outright, so
  `Fsr4GpuSupport`, `OutputScaling.Downscaler` and the two `fakenvapi` latency
  options address the fields they name.

## [0.0.7] - 2026-09-18

FSR 4 on the Steam Deck, and the compatibility list is whole again.

### Added

- **FSR 4.1.1b — Steam Deck**, in the Basic upscaler dropdown. One choice
  downloads the community RDNA 2 build of the FidelityFX upscaler, checks it
  against a hash pinned in the plugin, puts it next to the game and switches on
  the INT8 override that reaches FSR 4 on RDNA 2. Close the game first; it
  applies on the next launch. Frame generation is left exactly as it was.
  Thanks to [@drewboardman](https://github.com/drewboardman), who built this and
  tested it on a Deck.
- Setup names which upscaler build is in the game folder, identified by its bytes
  rather than its version — the community build reports the same 4.1.1 the
  released SDK does — and will put the bundled one back.

### Fixed

- **297 of the 695 games on the compatibility list were answering "no wiki entry
  matched".** One row on the wiki was saved without its leading `|`, which the
  parser read as the end of the table, so everything after Metro Exodus was
  invisible: Monster Hunter Wilds, the Resident Evil entries, Stalker 2, The
  Witcher 3 and 293 others. A row that lost its first character is now read as
  the row it is. Bundled list regenerated — 698 entries.
- Games listed under *Upscaler mods support* and *Luma Unreal Engine* no longer
  claim OptiPatcher support they do not have, and their notes are their notes
  rather than the images column. Those two tables have one column fewer than the
  main one, and were being read as though they did not.
- The refreshed list adds Onimusha: Way of the Sword to the games that need
  REFramework in place before OptiScaler can do anything.
- All six FSR 4 quality presets are offered. The reference INI writes them as one
  comma-separated line, of which two were being read, so Quality, Performance,
  DRS and Ultra Performance were rejected by the settings writer and never
  reached the file.
- Choosing an FSR version on RDNA 2 no longer turns on the FSR 4 upgrade path.
  That path forces the FP8 model, which such a GPU does not have, and OptiScaler
  answers with a silent FSR 3 fallback.
- Verification recognises a community upscaler by hash, and reinstalling keeps it
  instead of overwriting it with the bundled build.
- Replacing the upscaler is atomic and rolls back the DLL, the INI and the
  manifest together if any part of it fails. It refuses while the game is
  running, and on an install this plugin did not make.

[0.0.7]: https://github.com/danielcamilo1/decky-optiscaler/releases/tag/v0.0.7

## [0.0.6] - 2026-08-28

Everything from the `0.0.5.x-testing` prereleases, as one release.

### Added

- Non-Steam games can be set up. Their folder is taken from the shortcut's
  target, since Steam reports no install folder for them.
- Games whose wiki entry requires
  [REFramework](https://github.com/praydog/REFramework) say so on the setup
  checklist and link the right build. Installing it for you is disabled for
  now, until I can gather more information to get it fully working.

### Fixed

- A non-Steam game's launch options are read from `shortcuts.vdf`, so removing
  OptiScaler no longer wipes them.
- Settings are read only from the install method this plugin actually performs.
  Monster Hunter Wilds would not boot because of this.
- Settings hedged by an "if", a "try", an "e.g." or a "desired" are reported
  rather than applied. Resident Evil 2 was getting 2× output scaling it never
  asked for.
- Setup names the OptiScaler overlay's new shortcut key when an entry moves it
  off Insert.
- Wiki pages with brackets in the name download again — Resident Evil, Dead
  Space (2023) and Elden Ring were affected. Bundled list regenerated.

[0.0.6]: https://github.com/danielcamilo1/decky-optiscaler/releases/tag/v0.0.6

## [0.0.5.3-testing] - 2026-08-27

Prerelease on the `testing` branch.

### Added

- Non-Steam games can be set up. Their folder is taken from the shortcut's
  target, since Steam reports no install folder for them.

### Changed

- Automatic REFramework setup is disabled for now, until I can gather more
  information to get it fully working. The games that need it still say so and
  link the right build, and REFramework installed by 0.0.5.1/0.0.5.2-testing can
  still be removed.

### Fixed

- A non-Steam game's launch options are read from `shortcuts.vdf`, so removing
  OptiScaler no longer wipes them.

## [0.0.5.2-testing] - 2026-08-24

Prerelease.

### Fixed

- Monster Hunter Wilds would not boot: settings were being read from install
  methods other than the one performed.
- Resident Evil 2 got 2× output scaling it never asked for. Settings hedged by
  an "if", a "try", an "e.g." or a "desired" are reported, not applied.
- Setup names the OptiScaler overlay's new shortcut key when an entry moves it
  off Insert.

## [0.0.5.1-testing] - 2026-08-24

Prerelease. REFramework auto-install — **disabled in 0.0.5.3-testing**.

### Added

- The nine compatibility-list games that need REFramework are detected, and the
  build, the `dinput8` override and `PDPerfPlugin.dll` are stated on the
  checklist.

### Fixed

- Wiki pages with brackets in the name download again — Resident Evil, Dead
  Space (2023) and Elden Ring were affected. Bundled list regenerated.

## [0.0.5] - 2026-08-23

### Added

- Removing OptiScaler asks what to do with the Steam launch options: restore
  what was there, remove only the OptiScaler override, or change nothing. The
  answer can be remembered.
- A Settings tab on the main page: remembered answers, the switch that stops
  answers being kept, and the state of the compatibility list.
- A copy of the compatibility list ships with the plugin, so an offline Deck
  still matches games.

### Changed

- The compatibility list is read from cache and refreshed in the background,
  instead of a network timeout in front of every question.

### Fixed

- Launch options are read from three sources, not just
  `SteamClient.Apps.GetAppLaunchOptions`, which some client builds do not have.
- A wiki that will not download is no longer reported as "your game is not on
  the list", and there is a **Try again** button.
- A stalled connection is retried over IPv4.
- The last-resort unverified TLS context no longer reads the system trust store.

[0.0.5]: https://github.com/danielcamilo1/decky-optiscaler/releases/tag/v0.0.5

## [0.0.4] - 2026-08-21

### Added

- The exact FSR version the running game built, rather than just the backend id.
- A second dropdown for which FSR version to run. Applies without a restart.
- Both frame rates while frame generation is on: what the game renders and what
  reaches the screen.
- A live-control readout that says why a number is missing, and a warning when a
  game's in-game plugin is out of date.

### Fixed

- A dropdown could keep a name its option list no longer used.
- Asking for FSR 4 could silently give you FSR 3.
- A game on the SD card reported itself as "writing to a different folder".
- The newest FSR version was named after the reference INI's build, not the
  bundled one.

[0.0.4]: https://github.com/danielcamilo1/decky-optiscaler/releases/tag/v0.0.4

## [0.0.3] - 2026-08-20

### Fixed

- The upscaler dropdown lagged one change behind after reopening the panel.
- The FidelityFX FG version control disappeared on games reporting one
  generator.

[0.0.3]: https://github.com/danielcamilo1/decky-optiscaler/releases/tag/v0.0.3

## [0.0.2] - 2026-08-20

### Fixed

- A control could display a value it was not set to.
- Picking the third FidelityFX frame generator did nothing.
- Settings the config writer refused are reported instead of left on screen.
- Re-reading the config could undo an edit or blank the panel.
- The live upscaler switch works for DX11 games.

[0.0.2]: https://github.com/danielcamilo1/decky-optiscaler/releases/tag/v0.0.2

## [0.0.1] - 2026-08-20

First public release.

### Added

- Per-game install, into a folder scored automatically and overridable by hand.
  Steam libraries including the SD card, plus any folder as a custom library.
- Automatic setup from the OptiScaler
  [Compatibility List](https://github.com/optiscaler/OptiScaler/wiki/Compatibility-List),
  as a checklist that names the wiki field behind every line before writing it.
- Basic settings (four controls) and Advanced (all 288 options across 34
  sections), generated from the shipped `OptiScaler.ini` and preserving its
  comments.
- Live in-game control of frame generation, the FidelityFX FG version and the
  upscaler, with a frame rate readout, via a bundled ASI plugin.
- Quick Access panel: the running game's live controls and a filtered game list.
- Files an install would overwrite are backed up and restored on uninstall.
- `OptiScaler.log` parsing, bundled
  [OptiPatcher](https://github.com/optiscaler/OptiPatcher), and an **OptiScaler
  Settings** entry in the Steam library context menu.

[0.0.1]: https://github.com/danielcamilo1/decky-optiscaler/releases/tag/v0.0.1
