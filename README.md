# Decky Proton FSR

**English** · [한국어](README.ko.md)

Configure **FSR 4.1.2, frame generation, OptiScaler, Eclipse mods, and the performance overlay** for each game from the SteamOS Quick Access menu. Decky Proton FSR shows how your selections fit into the game’s existing launch options before saving them to Steam. You can undo individual changes later.

**[Download v0.1.14 for Decky](https://github.com/sunim87/decky-proton-fsr/releases/download/v0.1.14/Decky-Proton-FSR-v0.1.14.zip)** · [SHA-256 checksum](https://github.com/sunim87/decky-proton-fsr/releases/download/v0.1.14/Decky-Proton-FSR-v0.1.14.zip.sha256) · [Release notes](https://github.com/sunim87/decky-proton-fsr/releases/tag/v0.1.14)

<!-- screenshots:start -->
| Combo · FSR and MAKO | Opti · OptiScaler | Eclipse · Downloads | Overlay · CPU |
| :---: | :---: | :---: | :---: |
| ![Stellar Blade with INT8 Lite and MAKO selected](docs/screenshots/v0.1.10/en/mako.png) | ![OptiScaler settings shortcut for the selected game](docs/screenshots/v0.1.10/en/opti.png) | ![One active download and one paused download](docs/screenshots/v0.1.10/en/transfer.png) | ![CPU metrics for overlay level 2](docs/screenshots/v0.1.10/en/overlay-cpu.png) |

These screenshots show v0.1.10 running with sample game data in a simulated Steam and Decky environment.
<!-- screenshots:end -->

| What you want to do | Where to start |
| --- | --- |
| Change the plugin language | [Gear → Language](#language) |
| Check for updates, review launch options, or see what a running game has loaded | [Diagnostics](#diagnostics) |
| Configure FSR, MAKO, or LSFG-VK | [Combo](#combo) |
| Install OptiScaler 0.9.5, update v10, or resume a download | [Opti](#opti) |
| Download and install optimization mods | [Eclipse](#eclipse) |
| Monitor FPS, power usage, and temperatures, or save a game’s overlay level | [Overlay](#overlay) |
| Install the shared DLL, review changes, or undo them for one game | [Manage](#manage) |

## Install or update

**[DeckyHub](https://github.com/mazillka/deckyhub-plugin)** · Open **Discover → Performance** or search for **Decky Proton FSR**. Select the plugin to install it. Check **Updates** for new versions.

**Manual ZIP installation**

1. Install [Decky Loader](https://decky.xyz/) on your SteamOS device. Download **Decky-Proton-FSR-v0.1.14.zip** from the link above. Leave the ZIP intact. GitHub’s **Source code** archives are for developers.
2. In Decky settings, turn on **General → Developer Mode**. Then go to **Developer → Install Plugin from ZIP File** and select the ZIP you downloaded.
3. In Gaming Mode, open the Quick Access menu and select **Decky → Decky Proton FSR**. The four tabs are at the top. Select the gear icon in the upper right to open **Manage**.

Before updating, pause any mod downloads or let them finish. Keep the plugin’s settings folder so you retain your game profiles and backups.

## What changed in v0.1.14

- OptiScaler checks recovery copies before restoring interrupted installs and leaves uncertain files in place.
- Switching from v10 back to 0.9.5 undoes automatic FSR changes and keeps explicit choices.
- Matching Steam launch options no longer trigger a repeat prompt. Anti-cheat warnings start on Cancel.
- Eclipse stops and rolls back an installation if its rules change during the operation.

[Browse all releases](https://github.com/sunim87/decky-proton-fsr/releases)

## Language

The plugin supports **English, 한국어, 日本語, 简体中文, and 繁體中文**. By default, **Steam (Auto)** follows Steam’s display language in Gaming Mode. If the plugin doesn’t support that language, it uses English.

1. Select the gear icon, then **Language**. You’ll find it between **Configured games** and the shared DLL section.
2. Choose a language. The plugin switches immediately and saves your choice on this device. Steam’s language stays the same.
3. To follow Steam’s language again, choose **Steam (Auto)**. Press **B** or select the gear icon to return to the previous tab.

If you were choosing a game, the plugin remembers your search, filters, expanded lists, and selection. Switching Steam accounts clears the search and filters. Changing languages leaves game titles, custom text, paths, commands, and configuration keys unchanged.

<!-- screenshots:start -->
<details>
<summary>See where to switch languages</summary>

| Manage · Language | Language picker |
| :---: | :---: |
| ![Language control above the shared DLL card](docs/screenshots/v0.1.10/en/manage.png) | ![Steam (Auto) and the five supported languages](docs/screenshots/v0.1.10/en/language.png) |

</details>
<!-- screenshots:end -->

## Diagnostics

### Detect game updates

Select **Combo → Select game → Refresh** to check the build ID of each installed Steam game. The plugin saves the first ID it sees for each game. If the ID changes, an **Update** label appears next to the game. Select **Updated games only** to see just those games.

To compare the old and new build IDs, reopen the game picker or select the game under **Manage → Configured games**. Check your OptiScaler files and confirm that your Eclipse mod supports the new build. **Mark build as checked** saves the current ID for future comparisons. Your game files and mods stay intact.

### Review launch options before applying a combo

Select a game to load its saved combo. If you chose your settings first, select **Use on a game**. The plugin asks before replacing a different combo saved for that game.

In **Combo → Launch options**, turn on **Include existing** and select **Show full command**. If the plugin detects MAKO or LSFG-VK, it automatically shows **Merged options**.

Select **Apply to game** to compare the current and proposed commands and see what will be added, changed, removed, or kept. If the button is disabled, check the message above it.

Turning off FSR and setting frame generation to **None** leaves the launch options in Steam unchanged. To undo a combo, select **Remove combo** and review the command you’ll restore. This option is available when Steam’s current command matches the one the plugin saved. Launchers added by other tools and options from Opti and Eclipse stay in place.

You can close the panel as soon as you select **Apply** in the confirmation dialog. Steam usually takes 3–5 seconds to confirm the change. If you see **Verify save**, select **Reload launch options** to check what Steam saved without applying the command again. The plugin blocks removal of the shared DLL while it saves.

If you use a wrapper such as `gamescope -f`, include `%command%` where the wrapper should start the game. For example, set the game’s launch options in Steam to `gamescope -f -- %command%` before applying a combo.

The plugin checks for missing or duplicate `%command%` placeholders, conflicting environment variables, duplicate DLL overrides, conflicting DX11, DX12, or Vulkan flags, and multiple frame generators. Review **Remaining conflicts** before you continue. Check complex shell commands manually.

### Check a running game

While the game is running, select it in **Combo** and expand **Live status**. If you’ve already configured the game, you can also find **Live status** on its page under **Gear → Configured games**. The panel refreshes about every five seconds until you collapse it or exit the game.

| Field | What it shows |
| --- | --- |
| Environment | The configured FSR 4 DLL source (shared, built into Proton, external, or unknown), model names, and LSFG-VK settings. If you see multiple sources or models, check the launch options. |
| Modules loaded at runtime | FSR SDK, OptiScaler, LSFG-VK, MangoHud, and graphics API modules the game has loaded, plus any MAKO processes the plugin detects. |

A game can load a module without using it. To confirm that upscaling or frame generation is active, check the game’s graphics settings and the version indicator. Process permissions can limit what the plugin detects.

<!-- screenshots:start -->
<details>
<summary>See a model conflict in Configured games → Live status</summary>

<img src="docs/screenshots/v0.1.10/en/live-status.png" width="320" alt="Live status showing conflicting FSR models and loaded modules">

</details>
<!-- screenshots:end -->

<a id="combo"></a>
## Combo · FSR and frame generation

Search by Steam display name, original game title, or App ID. Spaces, capitalization, and trademark symbols don’t affect the results. For example, `StellarBlade` matches `Stellar Blade™` even if Steam displays a localized title. Full-width digits such as `１` also match their standard equivalents, such as `1`.

The plugin remembers your selection separately for each Steam account. It checks both the App ID and whether the entry is a Steam game or a non-Steam shortcut. If the type changes, select the game again. When Steam reports both types for the same ID, the picker shows the shortcut with its own name and play history.

### Set up FSR 4.1.2 on Steam Deck

1. Select **Gear → Install shared DLL**. You’ll need an internet connection for the download. If the status already says **Installed**, skip this step.
2. In Steam, open the game’s **Properties → Compatibility** and choose a Proton build that supports external FSR DLLs and model selection. The plugin won’t change your Proton version.
3. Select your game in **Combo** and enable **FSR 4.1.2**. Start with **INT8 Lite** on Steam Deck. Leave **Advanced → Proton's built-in DLL** off to use the shared DLL.
4. Turn on **Show version** if you want to see the in-game indicator. Select **Apply to game**, review the changes, and confirm.
5. Restart the game and enable FSR in its graphics settings. Some games still label this option FSR 3. Check the version indicator during gameplay.

**Combo** shows the compatibility tool Steam reports for this game. If the plugin can’t verify FSR 4 support, check the Proton build in the game’s properties. With **Proton's built-in DLL** enabled, the FSR version depends on that build.

If you edited the launch options separately, select **Check previous backup** to compare the original options, the last saved changes, and the current Steam options. **Copy original** copies the original command. **Delete backup only** leaves the current options in place and removes the copy needed for automatic restoration.

Examples of compatible builds include [Proton-CachyOS 11.0-20261203 SLR](https://github.com/CachyOS/proton-cachyos/releases/tag/cachyos-11.0-20261203-slr), [DWProton 11.0-19](https://github.com/dawn-winery/dwproton-mirror/releases/tag/dwproton-11.0-19), and [GE-Proton11-19](https://github.com/GloriousEggroll/proton-ge-custom/releases/tag/GE-Proton11-19). Support varies by game and build.

### Choose an upscaler model

| Model | Suggested use | Launch option value |
| --- | --- | --- |
| **INT8 Lite** | Lightweight default, recommended for Steam Deck | `int8_lite` |
| INT8 RDNA2 | RDNA 2 GPUs | `int8_rdna2` |
| INT8 | RDNA 3 GPUs | `int8` |
| FP8 | RDNA 4 GPUs | `fp8` |
| Auto | Let Proton and the DLL choose the model | No model variable |

With **Auto**, the plugin leaves both `PROTON_FSR4_MODEL` and `FSR4_MODEL` out of the command it generates. Proton and the DLL choose the model. To use **INT8 Lite**, select it explicitly.

<details>
<summary>Advanced settings and a Steam launch command</summary>

| Setting | Effect |
| --- | --- |
| Show version | Adds `PROTON_FSR4_INDICATOR=1`. |
| Proton's built-in DLL | Uses `PROTON_FSR4_UPGRADE=1`. The actual version depends on the Proton build. |
| Use FSR4_MODEL alias | Uses `FSR4_MODEL` in place of `PROTON_FSR4_MODEL`. |
| Request AMD MLFG | Adds `PROTON_MLFG_UPGRADE=1`. This requires a compatible game and GPU. You can use only one frame generator at a time. |

This example enables INT8 Lite and the version indicator using the shared DLL for the default `deck` account.

```sh
PROTON_FSR4_UPGRADE=/home/deck/.local/share/decky-fsr/4.1.2/amdxcffx64.dll PROTON_FSR4_MODEL=int8_lite PROTON_FSR4_INDICATOR=1 %command%
```

If you use a different account, copy the DLL path from the plugin’s preview.

</details>

<!-- screenshots:start -->
<details>
<summary>See the model picker and an LSFG-VK auto profile</summary>

| Upscaler models | LSFG-VK auto profile |
| :---: | :---: |
| ![Model options with recommended hardware](docs/screenshots/v0.1.10/en/models.png) | ![LSFG-VK command and automatic profile detected together](docs/screenshots/v0.1.10/en/managed.png) |

</details>
<!-- screenshots:end -->

### Frame generation

| Choice | Setup | Wrapper added |
| --- | --- | --- |
| None | Keep any existing launcher. | None |
| MAKO | Install the renderer in [MAKO](https://github.com/eugeniosegala/MAKO/releases). | `/home/deck/.local/bin/mako-run` |
| LSFG-VK | Set up the wrapper, Vulkan layer, and Lossless Scaling DLL in [Decky LSFG-VK](https://github.com/xXJSONDeruloXx/decky-lsfg-vk/releases). | `~/.lsfg` |

Set the frame multiplier and quality in MAKO or Decky LSFG-VK. You can also select MAKO in Opti, even if LSFG-VK isn’t installed.

#### If another plugin already manages frame generation

| Combo status | Meaning |
| --- | --- |
| **MAKO command kept** or **LSFG-VK command kept** | Your launch options already include a wrapper such as `mako-run`, `mako-launch`, or `~/.lsfg`. Applying a combo keeps it in place. |
| **LSFG-VK auto profile** | Decky LSFG-VK applies a profile to this game automatically. If the launch options also include its wrapper, you’ll see **LSFG-VK command + profile**. |
| **Frame gen conflict** | More than one method is configured. Disable the one you don’t need in the plugin that enabled it. |

While any of these messages is visible, you can’t add another frame generator or enable AMD MLFG. The messages describe your settings. Check in the game to confirm that frame generation is working.

To switch tools, disable the current one in its own plugin and select **Reload launch options**. If the only change is the wrapper immediately before `%command%`, the plugin updates its backup to reflect that change. If other edits conflict with the saved command, the plugin stops before overwriting them.

Combo, Opti, and Eclipse keep track of which wrappers they added. For example, if a game already uses `~/.lsfg %command%`, Combo inserts the FSR settings before `~/.lsfg`. Removing the combo later leaves `~/.lsfg` in place.

<!-- screenshots:start -->
<details>
<summary>See how applying and removing FSR preserves LSFG-VK</summary>

| Merged command | Before applying | Before restoring |
| :---: | :---: | :---: |
| ![Existing LSFG-VK command preserved](docs/screenshots/v0.1.10/en/merged.png) | ![FSR added while keeping DLL overrides, LSFG-VK and game arguments](docs/screenshots/v0.1.10/en/confirm.png) | ![Removing only the FSR settings and keeping the existing command](docs/screenshots/v0.1.10/en/remove-combo.png) |

</details>
<!-- screenshots:end -->

While **Frame generation** shows **Checking**, MAKO, LSFG-VK, and AMD MLFG are unavailable. If Steam disconnects after the plugin detects a wrapper, or if only a cached command is available, you may see **Check required**. Select **Reload launch options** before copying or applying the command.

If the plugin can’t read your Decky LSFG-VK profiles, finish saving the profile in Decky LSFG-VK, then reload the launch options before adding another frame generator.

### Copy or apply

The copy and apply buttons stay visible as you scroll. If saving fails, choose **Retry save**.

- Select **Show full command** and scroll with the D-pad. Press **B** to collapse the command. If you switch tabs and return to the same game, the sections you expanded stay open. If the command changes, the preview scrolls back to the top.
- **Copy combo** copies only the options you selected. Turn on **Include existing** to use **Copy merged**. The plugin remembers this choice when you switch tabs. If it detects an existing MAKO or LSFG-VK wrapper, it automatically includes that wrapper in the merged command. If you paste launch options into Steam manually, you’ll also need to undo them manually.
- If you’ve selected a game, the plugin checks Steam again before copying. If the launch options have changed since the preview, the plugin leaves your clipboard untouched. Select **Reload launch options** and review the changes.
- **Apply to game** always merges your selections with the game’s existing options, regardless of what you chose to copy. Use the D-pad to scroll through the confirmation dialog. Once you confirm, the plugin backs up the original command, saves the merged command to Steam, and checks what Steam saved. Settings from other tabs stay in place.
- The plugin preserves the working directory specified by `env -C`. If the path is missing or another tab has updated the recovery record, reload the launch options and check the new preview.
- If the plugin can’t safely merge a manual edit or a complex shell command, it stops before changing anything. Keep a separate copy of the original command and review the full preview before using an external launcher. If the plugin can’t preserve an existing wrapper, it disables both copying and applying.

<a id="opti"></a>
## Opti · OptiScaler

[Opti settings and A/B profile comparisons](opti/README.md)

<!-- screenshots:start -->
<details>
<summary>See how to open the same game in Opti after selecting it in Combo</summary>

<img src="docs/screenshots/v0.1.10/en/opti.png" width="320" alt="Opti shortcut to the game selected in Combo">

</details>
<!-- screenshots:end -->

### Choose a version and check for updates

Close the game and select it under **Opti → Games**. In either installer, compare **Installed** with **To install** and check which files and settings the plugin will back up. If only the installation record remains, check **Last installed** and the name of the missing DLL before reinstalling.

The plugin includes **OptiScaler 0.9.5** and **OptiPatcher 0.45**. Updating the plugin won’t change the versions already installed in your games.

| Version | Source | When to use it |
| --- | --- | --- |
| **0.9.5 · Bundled** | Included in the plugin ZIP | The default for new installations. Choose it to reinstall 0.9.5 or switch back from v10. |
| **v10 · Latest nightly** | Downloaded from [OptiScaler’s nightly releases on GitHub](https://github.com/optiscaler/OptiScaler-nightly/releases) when you start installation | Select **Check for updates** to see the latest build and download size. If a newer build is available, select **Update** in the manual installer. |

Checking for updates leaves game files untouched. The build you checked stays selected when you switch between automatic and manual installation for the same game. If a newer build appears before installation, select **Recheck** and review it.

To update the game compatibility notes, go to **Opti → Full settings → Settings → Compatibility list → Download again**. The [bundled wiki snapshot](opti/docs/wiki-audit.md) covers 809 games and includes 207 detailed guides. Some games require extra steps or a manual installation.

> v10 is a development build. The plugin checks the file size, SHA-256 checksum, and contents of the download. It doesn’t verify a digital signature or test compatibility with your game. If your game requires a signed build, read the compatibility notes before installing.

### Resume a download

1. Sign in to the same Steam account and reopen the installer for the same game. You can check the download even if you closed the panel. If you cancel, the installer may need to finish reading or extracting a file first. You can’t cancel once it starts replacing game files.
2. Select **v10 · Latest nightly**. In the manual installer, choose **Select saved folder** first if prompted. Choose **Resume and install** for a partial download or **Install saved file** if the download finished.
3. Stay online so the plugin can check the latest build. It starts a fresh download if the version, size, or SHA-256 checksum has changed, or if the server doesn’t support resuming downloads. The plugin verifies the full file before installation and clears temporary files after a successful install.
4. If you closed the installer, check the game’s launch options in Steam after installation. Reopening the installer won’t overwrite them.

If the game and the temporary files are on different drives, check the free space on both. **Clear download** deletes only the selected temporary file. Installed files and backups stay in place.

### Switch versions and preserve settings

- When you switch a game between 0.9.5 and v10, the plugin backs up the files it manages in a ZIP archive in the game folder. Open **Version backups** to see the version and size of each archive or delete individual backups. The plugin stores backups of the original DLLs separately.
- When updating from one v10 build to another, enable **Keep the previous v10 build** to save one build per game. This option is off by default. Close the game and select **Restore build** to go back while keeping your current INI settings and Steam launch options.
- If `decky-previous-v10.zip` is damaged or doesn’t match the current installation record, the plugin won’t replace, restore, or delete it. You can still update without saving the previous build.
- If the plugin receives no reply for 15 seconds after you restore a build, delete a backup, or clear a saved download, it checks the current status without repeating the operation. Select **Recheck status** if the result is still unclear.
- In the manual installer, turn on **Keep OptiScaler.ini** to carry over compatible settings, comments, and sections used by other mods. The plugin remembers the folder you chose even if you close the panel before installation finishes.
- In v10, you can set **FSR 4 GPU support** and **FSR 4 model** separately. Choosing INT8-only support disables FP8. The plugin hides the INT8 Lite preset if it can’t confirm that the installed SDK supports FSR 4.1.2.
- Games running v10 also show the settings v10 added in **Full settings**. Switching between 0.9.5 and v10 carries over Nukem’s frame generation settings, which v10 renamed. Overlay fonts and colors, the magnifier, and developer options are not listed.
- If the game folder contains Easy Anti-Cheat, BattlEye, EA AntiCheat, nProtect GameGuard, Anti-Cheat Expert, or HoYoKProtect (Zenless Zone Zero) files, the plugin asks once more before installing. No warning doesn’t mean the game has no anti-cheat.
- With 0.9.5, a game’s **Settings → upscaler override** and **Manual install → Installed files & FSR 4** offer unofficial, faster FSR 4.1.2 Lite builds made for your GPU. Choose identical quality or speed first, and use **Restore default upscaler** to go back. Both modes share one download across your games. Don’t use them in online games.
- If you have downloaded a faster build, the plugin checks GitHub for a new version once a day when you open it. Otherwise it never checks or notifies you on its own. Turn notices off or check by hand in **Full settings → Settings**. A new version can be downloaded only after this plugin has verified it, and goes into a game only when you apply it there. Your download history stays on this device.
- If the game executable, installation record, configuration, target folder, or wiki settings change during setup, the plugin stops replacing files. Let any game update finish, then select **Reload game** to review the folder and settings. If only the DLL is missing, the plugin can still show its name and version from a valid installation record.

### Install and set launch options

In **Full settings → Games**, press down on the D-pad to move into the game list. From a game’s details, press **B** to return to its entry in the list. Press **B** again to return to Steam.

1. Close the game, select it under **Opti → Games**, and read any warnings under **Compatibility**.
2. Check the folder containing the game’s executable and the suggested DLL filename. If the folder is incorrect, select the right one in **Full settings**.
3. Turn on **Set Steam launch options** to add `SteamDeck=0` and the required DLL overrides to the existing command. Opti keeps existing MAKO and LSFG-VK wrappers, so select a tool here only if you want to add it. After enabling this option or refreshing, wait for the current command and installation status to load. If another tool changed the command, check the updated preview.
4. Decide whether to enable **Use wiki settings for this game**. Review the preview, then select **Install OptiScaler**.
5. Start the game and enable a supported upscaler as described in the compatibility notes. Press **Insert** (the default hotkey) to open OptiScaler and check the input, active model, and resolution.

Under **Full settings → Settings**, you’ll see separate version numbers for Decky Proton FSR, its Decky OptiScaler module, and the bundled version of OptiScaler.

> Online games may restrict mods or third-party DLLs and impose account penalties. Check the game’s rules and compatibility notes before installing.

<a id="eclipse"></a>
## Eclipse · Optimization mods

[Installation and backup guide](eclipse_mod/README.md)

The [automatic installation list](eclipse_mod/docs/SUPPORTED_GAMES.md) in v0.1.14 covers 62 mod releases for 60 games, including Borderlands 4 v1.11. Cyberpunk 2077 and The Blood of Dawnwalker each have two releases. Choose the one that matches your version of the game.

Eclipse lists non-Steam shortcuts from the current Steam account. If two accounts use the same App ID, switching accounts reloads the list and closes the previous game’s details. Completed downloads can still be shared on the device.

1. Select **Refresh games and releases**, then choose a game under **Supported**.
2. Compare your Steam build with the one the mod supports. If you see **Build mismatch**, check compatibility before continuing.
   Review the estimated space for preparing files and backing up originals. If the game is on a microSD card, check the free space on both the card and internal storage.
3. Choose **Download mod** to save the files for later or **Download and install mod** to install right away. If you’ve already downloaded the mod, select **Install mod** to verify and install it.
4. Keep the game closed while installing or restoring files. To remove a mod, select **Restore original**, check the game and mod names, then select **Restore**. The dialog defaults to **Cancel**.

If Eclipse hasn’t confirmed the status of an installation or restore after eight seconds, select **Check job status**. Eclipse checks progress and the installation record without repeating the operation. If the result is still unclear, refresh the game list and check the game’s launch options.

To download another mod, return to the list and choose a different game. You can download mods for up to three games at once. Paused downloads count toward this limit. The Eclipse tab shows the number of downloads even when you switch tabs. If a game has several releases, look for **Downloaded** next to the one you want.

Select **Delete downloads only** to review the game, release and space you can free before deleting verified downloads. You can also clear downloads left after a failed installation. Eclipse keeps installed mods, backups, partial downloads and files shared by other games or releases.

**Waiting for download link** means the publisher hasn’t provided a link. **Waiting for install rules** means the release doesn’t match a verified installation rule yet. Refresh the catalog when a link is available or update the plugin when new rules are released.

Eclipse verifies large downloads in the background. The clock icon shows **Awaiting verification** for queued files and **Verifying** for files being checked. Eclipse finishes the current file first, then gives priority to the release you have open. You can download other mods while you wait. Installation becomes available once verification succeeds. On other tabs, the download badge checks the job count without scanning downloaded files.

If Eclipse can't read your games or launch options history when you open the tab, it retries those checks automatically. Once it can confirm the game and job status, it resumes pending launch option changes or restores. A lost reply from Steam won't trigger a second save.

If a drive is disconnected, **Launch setup pending** lists each missing game with an unfinished setup or restore. It shows the Steam App ID and, when available, the game title. Reconnect the drive and refresh the list.

Use **Clean up old downloads** on the Eclipse game list to see the total size of older releases and downloads for games that Eclipse can no longer find. Reconnect external storage before checking. Select a file to review its size, game and mod version. Older files without those details appear by filename. Eclipse verifies the file and checks that it is still unused before deleting it.

- When you return to the same game on the same account, Eclipse remembers your search, filters, and which lists you expanded. It refreshes the game’s details, download progress, and installation status.
- On the game’s details page, focus moves to **Pause** when the download starts, **Install mod** when it finishes, and **Installed games** after installation. If you move focus yourself, it stays where you put it.
- Search by game name or App ID. The counts update as you filter the list. Expand **Downloads** to check progress, pause, or cancel a download. Mint means downloading, orange means paused, green means complete, and red indicates an error.
- Select **Pause** to keep what you’ve downloaded and **Resume** to continue. After a restart, Eclipse automatically tries to resume downloads that were running. For a download you paused, choose the same release and select **Download mod**.
- **Cancel** opens a dialog showing the game, release, and amount downloaded so far, if available. Confirming deletes the partial download for the current file.
- If the server supports HTTP range requests, Eclipse can resume downloads and use up to six connections per file. Before joining the parts, it checks for enough free space. It then verifies the complete file’s SHA-256 checksum. Simultaneous requests for the same file share one check. Eclipse reports cancellations separately from failures.
- Eclipse reads installation rules from [`recipes.json` in this repository](eclipse_mod/recipes.json). [Steam Deck Base](https://steamdeckbase.org/optimization) supplies the catalog and mod downloads.
- If you have the standalone Decky Eclipse plugin installed, the Eclipse tab is locked. To switch to the built-in tab, remove the standalone plugin and keep its settings and `backups` folder.

<!-- screenshots:start -->
<details>
<summary>See how to check progress, pause a download, and resume it</summary>

<img src="docs/screenshots/v0.1.10/en/transfer-expanded.png" width="320" alt="Expanded download progress with pause and resume controls">

</details>
<!-- screenshots:end -->

<a id="overlay"></a>
## Overlay · Performance metrics

Each level shows whether it’s the global default and how many games use it explicitly. Before resetting a level, review the list of games assigned to it. If some categories are hidden, use the shortcut in the notice to open the relevant preset or layout settings.

1. Choose **Overlay → Enable built-in overlay** and select a display level from 1 to 4. **Off** (level 0) hides the overlay by default.
2. Turn off **Presets → Use Steam presets**. If **Hide HUD** is on, turn it off. To see metrics besides FPS, turn off **Show FPS Only** as well.
3. Use **L1/R1** to cycle through up to 14 categories. To jump to one, select the category name between the buttons and choose from the list. Press **B** to return to the category name. It stays visible as you scroll. Select **Show details** to adjust metrics, colors, and layout.
4. While the game is running, turn on **Save level for this game** and choose a level.

The number next to each category shows how many options are on. To reorder metrics, turn off **Layout → Legacy Layout** and select **Show details** below it. Press **A** to pick up an item, move it up or down with the D-pad, then press **A** to save or **B** to cancel.

For long custom text, the panel shows two lines and a character count. Open the editor to see the full text.

Under **Game engine**, you can turn **Display refresh rate**, **App frame statistics**, and **App architecture** on or off independently. If the overlay is slow to turn on or off, the plugin checks whether the change took effect. Select **Reconnect overlay** if it appears.

The plugin saves only the **level number** for each game. Games that use the same level share its metrics and layout. Assign different levels to games that need different layouts. [Learn more about overlay levels](OVERLAY.md#overlay-levels-and-per-game-settings)

<!-- screenshots:start -->
<details>
<summary>See all 14 overlay categories and active option counts</summary>

<img src="docs/screenshots/v0.1.10/en/hud-menu.png" width="320" alt="Overlay editor categories and active option counts">

</details>
<!-- screenshots:end -->

<a id="manage"></a>
## Manage · Undo changes and manage the shared DLL

Games appear as each check finishes. You can see which checks are still running above the list. Restore controls become available once the scan finishes.

Search **Configured games** by name or Steam App ID. **Needs review** shows pending launch option changes, unfinished restores and OptiScaler installations that need attention. **Update detected** shows games whose Steam build has changed since you last checked it. Press **B** in a game's details to return to the same search and filter.

Under **Update detected**, expand **Build unavailable** or **History not saved** to review games that couldn't be compared. Open a game to see whether Steam's installation details or build ID are missing, or the device couldn't save the build history.

If a Steam game and a non-Steam shortcut share the same App ID, the plugin keeps separate launch option histories for each, including changes made by OptiScaler and Eclipse. You can restore the entry that matches the type Steam currently reports. If the plugin can't match an older record safely, it preserves the record and explains why copying and applying are paused. Check the game type and launch options in Steam, then select **Reload launch options**.

Open **Gear → Configured games** and select a game. Games with pending saves or restores appear first. The list shows the OptiScaler version and explains why a game needs attention. Close the game before restoring anything. Check **Remove** or **Change** to see what you’ll undo and **Keep** to see what will stay.

Select **Show full command** to compare the current command with the one you’d restore. Scroll with the D-pad and press **B** to collapse the preview.

The previous list stays visible during a refresh. You can restore settings once the check finishes. If the plugin can’t read a folder, open the game’s settings in Opti.

If restoring the command would require a missing shared DLL or enable both MAKO and an LSFG-VK auto profile, the plugin stops and keeps your backup. Install the DLL or resolve the conflict, then check again. Eclipse waits until it can confirm the game has closed before restoring any remaining launch options.

| What to undo | Action |
| --- | --- |
| Options added by Combo | **Restore original launch options** |
| OptiScaler files and settings | **Uninstall and restore backups** |
| OptiScaler launch options still in place after removal | **Open launch backup recovery** |
| Eclipse files and associated options | **Undo Eclipse changes** |
| Per-game overlay level | **Use global settings** |

**Several games can use the same DLL.** To undo changes for a single game, use the actions above. To install the shared DLL, open **Manage**. Once it’s installed, expand **Manage shared DLL** to see its path and the option to remove it.

If the same non-Steam game appears under both positive and negative versions of its App ID, the plugin pauses overlay recovery for that game. You can still restore settings for other games.

<!-- screenshots:start -->
<details>
<summary>See configured games and a recovery preview</summary>

| Configured games | Restore launch options |
| :---: | :---: |
| ![Manage lists the changes made for each game](docs/screenshots/v0.1.10/en/configured.png) | ![Review the changes to remove and the options to keep](docs/screenshots/v0.1.10/en/recovery.png) |

</details>
<!-- screenshots:end -->

### Before uninstalling the plugin

1. Open **Manage → Manage shared DLL**. If any installed games on this account have used the DLL, they appear under **Games using this DLL**. Check other accounts, uninstalled games, and any commands you pasted manually.
2. Restore the game files and launch options first. Switch off **Performance overlay** or choose **Disable built-in overlay** to restore the original display settings.
3. If no game needs the shared DLL, select **Manage → Manage shared DLL → Remove shared DLL**. The plugin removes the file only if it matches both the installation record and the expected checksum.
4. Remove the plugin from Decky settings.

> The plugin stores launch option backups locally in Steam’s user interface, with a separate backup for each account and game. Keep this data and your mod backups until recovery is complete. Avoid sharing backups or screenshots that reveal sensitive launch arguments.

## Troubleshooting

If a launch option backup or recovery record is damaged, keep it and check the current options in Steam’s game properties. If storage is full, free up space. If the plugin can’t access storage, restart Steam. Then reload the launch options before trying again.

| Symptom | What to check |
| --- | --- |
| Plugin language differs from Steam | Select **Gear → Language → Steam (Auto)** and reopen the panel. If the plugin can’t save your choice, check the free space on your device. |
| Steam still shows the old launch options | Wait for confirmation, then reopen **Properties → General → Launch Options** in Steam. If the command still looks wrong, select **Reload launch options** in the plugin. Wait for verification before applying again. |
| Steam disconnects during recovery | Open the game in **Gear → Configured games** and refresh. Keep the backup until Steam confirms the restored value. |
| No FSR version indicator | Check the compatibility tool and shared DLL status. Turn on **Show version**, apply again, restart the game, and enable FSR in its graphics settings. |
| Can’t select MAKO or LSFG-VK | Check for an existing wrapper, an automatic profile, or a conflict. Disable the unwanted method in the plugin that enabled it, then reload launch options. If none of these apply, check the launchers, the LSFG-VK Vulkan layer, and the Lossless Scaling DLL. |
| Interrupted v10 download | Reopen the [Opti installer](#opti) with the same Steam account, check the saved folder and free space, then choose **Resume and install** or **Install saved file**. |
| v10 stuck on **Preparing download…** | Select **Check job status** to see whether installation has started without sending a second request. |
| Opti can’t load game information or settings | In **Now playing**, select **Retry** for game information or **Reload settings** for the configuration. Wait for the settings to load before editing. |
| Opti reports a changed DLL | Keep a copy and check whether a game update or another mod replaced the file. |
| Opti says a saved file of an interrupted operation has changed or can’t be verified | The plugin can’t tell which file is the original, so it leaves the game files, backups, and recovery folder alone. If you have the original, put it in the same place under `old` in the `.decky-…` folder named in the message, then reopen the game information. v0.1.13 didn’t record file contents. An operation interrupted in v0.1.13 is undone only if each saved file still has its recorded size and modification time, or matches its own unchanged original in the game or backup folder. v0.1.12 and earlier left no record at all, so the plugin neither undoes those operations nor shows a message. If a `.decky-…` folder is still in the game folder, check the files under `old` yourself. Before recovering by hand, copy the `.decky-…` folder and `decky_optiscaler_backup_files` somewhere else. |
| Shared DLL installation or removal is slow | Let the plugin check whether the DLL is in place. Once the operation finishes, select **Manage → Refresh**. |
| Overlay change hasn’t taken effect | If Steam rejected the new level, select it again. If saving took longer than expected, check which settings are active and select **Retry save** if needed. |
| Opti and Eclipse need the same file | Review the game in Manage and undo the conflicting change before proceeding. Avoid overwriting the file manually. |
| Eclipse still needs to set or restore launch options | Reconnect the drive containing the game, sign in to the Steam account you used to install the mod, and refresh the list. Select **Retry launch setup** after installation or **Retry launch restore** after restoring the files. |
| Combo or overlay settings fail to save | Check available space and choose **Retry save**. |
| Overlay details are missing | In **Presets**, turn off **Use Steam presets** and **Hide HUD**. If you see only FPS, turn off **Show FPS Only**. |

<details>
<summary>Shared DLL source and verification</summary>

The installer downloads about 42.8 MiB of the [AMD driver](https://www.amd.com/en/resources/support-articles/release-notes/RN-RAD-WIN-26-10-1.html) and extracts an 81.7 MiB DLL. It verifies the SHA-256 checksums of the compressed data and the extracted file separately.

[AMD software terms](https://www.amd.com/en/legal/eula/amd-software-eula.html) · [Components and licenses](THIRD_PARTY.md)

Shared DLL SHA-256 · `c33a287f3048bf02311cae430b6a977500b94ca7b315cd7bff751e6b03e483e3`

</details>

## Build and verify

You’ll need Node.js 22.8 or later, npm, and Python 3.11 or later. Run these commands from the repository root.

```sh
npm ci
npm run verify
```

`npm run package` builds the plugin, runs automated tests, and writes the installation ZIP and SHA-256 checksum to `dist/`. Tests use simulated downloads by default. After building, run `python scripts/package_plugin.py --live` to test a real shared FSR DLL download, installation, and removal in a temporary folder.

For [DeckyHub](https://github.com/mazillka/deckyhub-registry/blob/main/PLUGIN_AUTHORS.md#check-a-release), tag the release with `v` followed by the version in `package.json`. Attach one installation ZIP and its checksum before publishing. GitHub Actions checks the published ZIP against the tag and repository.

Packaging stops if `opti/` or `eclipse_mod/` contains a file that is not on the list in `scripts/package_plugin.py`, a link, or something that looks like a secret. Add new modules and documents to that list on purpose. Wiki pages must match the names and hashes recorded in `opti/docs/wiki-audit.json`.

`npm test` checks the types of the tests and runs the TypeScript and Python tests at once. It lists every skipped test and fails if one should have run on your system. The tests of interrupted installs end a real process on Linux and simulate that on Windows, where a few that need Linux file locks or symbolic links are skipped. `npm run coverage` reports how much of the code the tests run. It fails if a test fails while being measured, or below the minimum set in `scripts/test.mjs` and `scripts/coverage.py`. The TypeScript figure only covers files that unit tests load. The browser checks cover the other screens.

`npm run verify` also opens Chrome, Chromium, or Microsoft Edge to test the interface with simulated Steam and Decky services. It runs every browser check, several at a time. Run one again with `npm run test:browser -- guards`, for example. Logs are in `.run/browser/`. The command also sends overlay settings from the UI to the packaged backend and checks that all five levels can be saved and restored. Set `CHROME_PATH` if the script can’t find your browser. GPU support and plugin loading on a physical device require separate checks.

After building the plugin, run `npm run preview:languages` to test automatic language detection, manual selection, and persistence when you reopen the panel. It also checks for clipped text and unintended changes to launch commands in all five languages. The default panel width is 320 px. Set `DFSR_PREVIEW_WIDTH` to test another width.
