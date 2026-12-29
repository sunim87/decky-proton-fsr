# v0.0.12 · Wiki review and update

**English** · [한국어](wiki-update-0.0.12.ko.md)

We checked v0.0.11 against the official wiki again on 2026-10-30. This update excludes the experimental SDK 2.4 features.

## Catalog and settings

- Added Rivage from the official wiki.
- Recovered six games the old table parser skipped when rows had no closing `|` character. These were Dawn Break Demo, Directorate Novitiate Demo, Pacific Drive, Rune Factory Guardians of Azuma, The Elder Scrolls V: Skyrim Special Edition, and Zenless Zone Zero.
- Bundled 717 catalog entries covering 716 distinct titles and 198 detail pages. Smalland appears in both the standard and mod tables. We counted the table rows directly because the wiki totals at the top of the page were maintained manually.
- Updated 18 existing entries, including new OptiPatcher support indicators for 11 games. Other changes covered input methods, conflict warnings, and links.
- Bundled the OptiPatcher v0.42 rolling release at commit `c128807da994857e52721c5fc4fa8ff6fd02e708` (2026-10-27). We pinned the official file by SHA-256. It includes support for new games, FF14, MechWarrior 5, and Nixxes titles.
- Only the OptiPatcher binary changed. OptiScaler and the default FSR and REFramework binaries are the same as in v0.0.11.

## Prevent incorrect settings

- Rune Factory uses the required `EnableFsr3Inputs=false` from the catalog. The plugin skips the unverified `EnableFsr3Inputs=true` experiment.
- Zenless Zone Zero skips the Windows-only `Dxgi=true` setting on SteamOS. Its Linux `dxvk.conf` changes and launcher commands are marked as manual steps.
- The plugin keeps `FsrAgilitySDKUpgrade=true` as conditional guidance for a specific FF14 startup crash and `OverlayMenu=false` as conditional guidance for an optional Skyrim mod.
- Directorate keeps separate frame generation choices for each input. External DLL copies for SPRAWL, Skyrim, and similar games are left for manual completion.
- Fixed an issue where old cached detail pages took precedence over newer bundled pages. More recent online cache entries are still preferred.

## Use and limitations

After the update, the plugin uses the new catalog and installation plans. Existing game DLLs and INI files stay in place until you exit the game and either apply its wiki recommendations or reinstall. Check the report for any remaining manual steps, such as external mods, DXVK files, and launcher changes.

If you already applied the experimental SDK 2.4 build to a game, **use the experimental plugin’s Restore to before SDK 2.4 option first**, then install this version. This release blocks partial overwrites of the experimental SDK DLLs. The review involved no Steam Deck installation or changes to game settings.

The review covered the wiki text, file sources, static installation plans, and plugin logic. It did not establish Steam Deck performance or whether stuttering was resolved. For the 91 entries with manual or conditional steps, see the `unresolved` and `warnings` fields in the full report.

## Checks completed

- Passed 23 wiki regression checks and 144 related backend checks.
- Passed 14 Korean UI checks and eight installation and launch option UI checks.
- Passed TypeScript type checking and the Rollup build.
- Testing did not include launching games.
