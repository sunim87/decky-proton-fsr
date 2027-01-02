# Decky Proton FSR · Maintaining Eclipse

**English** · [한국어](MAINTAINING.ko.md)

## Build and test the integrated plugin

Run these commands from the [repository root](../../README.md) with Node.js 22.8 or later, npm, and Python 3.11 or later. `npm run verify` also uses a local Chromium-based browser. The preview script (`scripts/preview.mjs`) checks common paths for Chrome, Chromium, and Microsoft Edge. Set `CHROME_PATH` to specify the browser executable.

```sh
npm ci
npm run verify
```

The build and automated tests produce the Decky Proton FSR installation ZIP and its SHA-256 checksum in `dist/`. Use `npm run package` to build the package without the browser checks. To rerun just the Eclipse backend tests, run this command from the repository root.

```sh
python -m unittest discover -s eclipse_mod/tests -v
```

The installation ZIP includes 7-Zip for Linux x86-64 and its license. Keep the original mod archives and test game folders out of the distribution.

## Refresh the catalog and install rules

**Refresh games and releases** reads the public catalog from [Steam Deck Base](https://steamdeckbase.org/optimization) and the [install rules on this repository’s main branch](https://github.com/sunim87/decky-proton-fsr/blob/main/eclipse_mod/recipes.json). A newly listed mod still needs a verified install rule. If a refresh fails, Eclipse uses cached or bundled data.

1. Compare the public catalog with [catalog.json](../catalog.json). Check each game’s identifier, release type, supported version, download URL, and file size.
2. For new or changed releases, inspect the archive structure and the author’s instructions. Verify the archive’s SHA-256 hash, Steam App ID, supported builds, target paths, preset, extra files, and launch options. Check each additional file separately for games such as Starfield.
3. Update [recipes.json](../recipes.json) with verified rules. Review releases on hold for security warnings and new third-party releases separately. Never overwrite an existing rule just to match a new URL or file size.
4. Install the mod in an isolated game folder, restore the game, and check that the original files and launch options are intact. Record tests with real archives separately from simulated checks. The [historical test report](archive-validation.json) covers standalone Decky Eclipse v0.2.8.
5. Update the bundled catalog and both language versions of the [supported games list](SUPPORTED_GAMES.md) together, then run the automated tests. Count distinct games and releases separately. Include files from required extra archives in each release’s file count.

## Publish changes

- After merging rules into `main`, users can refresh to get compatible changes. Eclipse checks the catalog’s release type, download URL, and file size (when provided) against the rule. It also enforces the plugin’s built-in safety checks. Refreshing leaves installed mod files unchanged.
- What a refresh trusts: it downloads the rules from `main` over HTTPS, without a signature. Each rule pins the SHA-256 checksum of its archive, so a changed download server or release list can’t make Eclipse install another file. Anyone who can write to `main` can. Protect the repository account with two-factor authentication and review every change to `recipes.json` before merging. The plugin accepts only permitted variables and arguments for launch options, and refuses paths that leave the game folder.
- Set `unpacked_size` to the exact total size of the files listed in `files`. Extraction stops at that size, so a smaller value makes the release impossible to install.
- Rules and release list are replaced together, and only if both were received and are valid. Otherwise Eclipse keeps the data it has. The plugin ignores rules with fields it doesn’t know, so release a version that supports a new field before adding it.
- **Clean up old downloads** covers the whole device. It lists only archives that no Steam account uses anymore, so it doesn’t separate them by account.
- Rebuild Decky Proton FSR when code or bundled files change, such as when introducing a new installation method or replacing the extraction tool. Check that the ZIP and checksum on the [releases page](https://github.com/sunim87/decky-proton-fsr/releases) refer to the same version.
- When replacing an external executable or CA certificate bundle, also update the [third-party notices](../THIRD_PARTY_NOTICES.md) with its source and license.
