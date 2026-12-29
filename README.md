# Decky Proton FSR

**English** · [한국어](README.ko.md)

Set up **FSR 4.1.2, frame generation, OptiScaler, Eclipse mods, and the performance overlay** for each game from the Quick Access menu in SteamOS Gaming Mode. Decky Proton FSR merges launch options across features, shows what will change, and lets you undo individual changes.

**[Download v0.1.10 for Decky](https://github.com/sunim87/decky-proton-fsr/releases/download/v0.1.10/Decky-Proton-FSR-v0.1.10.zip)** · [SHA-256 checksum](https://github.com/sunim87/decky-proton-fsr/releases/download/v0.1.10/Decky-Proton-FSR-v0.1.10.zip.sha256) · [Release notes](https://github.com/sunim87/decky-proton-fsr/releases/tag/v0.1.10)

<!-- screenshots:start -->
| Combo · FSR and MAKO | Eclipse · Downloads | Overlay · CPU |
| :---: | :---: | :---: |
| ![Stellar Blade with INT8 Lite and MAKO selected](docs/screenshots/v0.1.10/en/mako.png) | ![One active download and one paused download](docs/screenshots/v0.1.10/en/transfer.png) | ![CPU metrics for overlay level 2](docs/screenshots/v0.1.10/en/overlay-cpu.png) |

Screenshots show v0.1.10 with sample games and settings in a simulated Steam and Decky environment.
<!-- screenshots:end -->

| What you want to do | Where to start |
| --- | --- |
| Change the plugin language | [Gear → Language](#language) |
| Check game updates, launch conflicts, or a running game | [Diagnostics](#diagnostics) |
| Pick an FSR model or set up MAKO or LSFG-VK | [Combo](#combo) |
| Install OptiScaler 0.9.5, update v10, or resume a download | [Opti](#opti) |
| Download and install optimization mods | [Eclipse](#eclipse) |
| Display FPS, power, and temperatures or save a level per game | [Overlay](#overlay) |
| Install the shared DLL, review changes, or restore a game | [Manage](#manage) |

## Install or update

1. Install [Decky Loader](https://decky.xyz/) on your SteamOS device. Download **Decky-Proton-FSR-v0.1.10.zip** above and leave it zipped. The GitHub **Source code** archives are for development.
2. Open Decky settings. Enable **General → Developer Mode**, then choose **Developer → Install Plugin from ZIP File** and select the downloaded ZIP.
3. In Gaming Mode, open **Quick Access → Decky Proton FSR**. The four tabs are at the top. The gear in the upper right opens **Manage**.

When updating, let active mod downloads finish or pause them first. Keep the plugin’s settings folder to retain game profiles and recovery backups.

## What changed in v0.1.10

- **[Combo](#combo)** shows whether your selection matches Steam. Before removing a combo, review the options that will be removed and kept. If restoring would combine MAKO with LSFG-VK or require a missing shared DLL, the plugin keeps your backup.
- **[Opti](#opti)** compares installed and selected versions, distinguishes missing or changed DLLs from pending launch option restores, and lets you check a delayed v10 installation without restarting it.
- **[Eclipse](#eclipse)** keeps per-game progress and controls visible during concurrent downloads. Reopening a game shows the release being downloaded and its supported game version.
- **[Overlay](#overlay)** shows how many options are active in each category and lets you reorder items. If Steam rejects a level change, the last confirmed level stays selected.
- **[Manage](#manage)** lists games that need attention first. Open **Show full command** to compare the saved and proposed commands. Scroll with the D-pad and press **B** to collapse.

[Browse all releases](https://github.com/sunim87/decky-proton-fsr/releases)

## Language

The interface supports **English, 한국어, 日本語, 简体中文, and 繁體中文**. The default, **Steam (Auto)**, follows Steam’s display language in Gaming Mode. Other languages fall back to English.

1. Open the **gear** and choose **Language**, below **Configured games** and above the shared DLL card.
2. Choose a language. The change takes effect immediately and is saved on this device. Steam’s own language stays the same.
3. Choose **Steam (Auto)** to follow Steam again. Press **B** or the gear to return to your previous tab.

The game picker preserves your search, filters, expanded lists, and selection when you return. Switching Steam accounts clears the search and filters. Game titles, custom text, paths, commands, and configuration keys keep their original spelling.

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

Open **Combo → Select game → Refresh** to read the build IDs of installed Steam games. The first check saves a baseline. If a later check detects a change, the game gets an **Update** label. Use **Updated games only** to filter the list.

Reopen the game picker or select a configured game in **Manage → Configured games** to compare the previous and current builds. Check the OptiScaler files and the build supported by your Eclipse mod. **Mark build as checked** updates only the baseline. It leaves game files and mods untouched.

### Check launch options before applying

Select a game to load its saved combo. If you set up a combo before picking a game, choose **Use on a game**. You will be asked before replacing a different saved combo.

Under **Combo → Launch options**, enable **Include existing** and choose **Show full command**. When the plugin detects MAKO or LSFG-VK, it shows **Merged options** automatically. **Apply to game** shows what will be added, changed, removed, or kept, along with both commands. If the button is unavailable, check the message above it.

Turning FSR off and setting frame generation to **None** leaves your saved Steam command in place. When the stored record still matches Steam, choose **Remove combo** to review the command to restore. Launchers added by other tools and options from Opti and Eclipse stay in place.

After you confirm **Apply**, you can close the panel. Steam usually takes 3–5 seconds to confirm the change. If **Verify save** appears, choose **Reload launch options** to read Steam’s current value without sending another write. The shared DLL cannot be removed while saving.

If an existing wrapper such as `gamescope -f` has no game placeholder, first edit the game’s Steam properties to specify where the game runs, for example `gamescope -f -- %command%`.

The plugin checks for missing or duplicate `%command%` placeholders, conflicting environment values, repeated DLL overrides, incompatible DX11/DX12/Vulkan flags, and multiple frame generators. Review any **Remaining conflicts** before proceeding. Check complex shell expressions yourself.

### Check a running game

While the game is running, select it in **Combo** and expand **Live status**. For games you’ve already configured, you can also open **Gear → Configured games**, select the game, and expand **Live status**. The panel refreshes about every five seconds until you collapse it or exit the game.

| Field | What it shows |
| --- | --- |
| Environment | FSR settings, selected models, and LSFG-VK settings read from the game process. If multiple models appear, review the launch options. |
| Modules loaded at runtime | Detected FSR SDK, OptiScaler, LSFG-VK, MangoHud, graphics API modules, and MAKO processes. |

Loading a module alone does not establish that upscaling or frame generation is active. Check the game’s graphics settings and version indicator. Process permissions can limit what the panel detects.

<!-- screenshots:start -->
<details>
<summary>See a model conflict in Configured games → Live status</summary>

<img src="docs/screenshots/v0.1.10/en/live-status.png" width="320" alt="Live status showing conflicting FSR models and loaded modules">

</details>
<!-- screenshots:end -->

<a id="combo"></a>
## Combo · FSR and frame generation

Search by Steam display name, original installed title, or App ID. Spaces, capitalization, trademark symbols, and full-width digits are ignored. For example, `StellarBlade` matches `Stellar Blade™` even when Steam shows a localized title.

### Set up FSR 4.1.2 on Steam Deck

1. Choose **Gear → Install shared DLL**. The first download requires internet access. If the status already says **Installed**, continue to the next step.
2. In Steam, open the game’s **Properties → Compatibility**. Choose a Proton build that supports external FSR DLLs and model selection. The plugin leaves the compatibility tool selection to you.
3. Select your game in **Combo** and enable **FSR 4.1.2**. Start with **INT8 Lite** on Steam Deck. Leave **Advanced → Proton's built-in DLL** off to use the shared DLL.
4. Enable **Show version** if you want the in-game indicator. Choose **Apply to game**, compare the changes, and confirm.
5. Restart the game and enable FSR in its graphics settings. Some games still call the option FSR 3. Check the version indicator during gameplay.

Examples of compatible builds include [Proton-CachyOS 11.0-20261203 SLR](https://github.com/CachyOS/proton-cachyos/releases/tag/cachyos-11.0-20261203-slr), [DWProton 11.0-19](https://github.com/dawn-winery/dwproton-mirror/releases/tag/dwproton-11.0-19), and [GE-Proton11-19](https://github.com/GloriousEggroll/proton-ge-custom/releases/tag/GE-Proton11-19). Support varies by game and build.

### Choose an upscaler model

| Model | Suggested use | Launch option value |
| --- | --- | --- |
| **INT8 Lite** | Lightweight default, recommended for Steam Deck | `int8_lite` |
| INT8 RDNA2 | RDNA 2 GPUs | `int8_rdna2` |
| INT8 | RDNA 3 GPUs | `int8` |
| FP8 | RDNA 4 GPUs | `fp8` |
| Auto | Leave selection to Proton and the DLL | Omit the model variable |

With **Auto**, the plugin leaves both `PROTON_FSR4_MODEL` and `FSR4_MODEL` out of the command it generates. Proton and the DLL choose the model. To use **INT8 Lite**, select it explicitly.

<details>
<summary>Advanced settings and a Steam launch command</summary>

| Setting | Effect |
| --- | --- |
| Show version | Adds `PROTON_FSR4_INDICATOR=1`. |
| Proton's built-in DLL | Uses `PROTON_FSR4_UPGRADE=1`. The actual version depends on the Proton build. |
| Use FSR4_MODEL alias | Uses `FSR4_MODEL` in place of `PROTON_FSR4_MODEL`. |
| Request AMD MLFG | Adds `PROTON_MLFG_UPGRADE=1`. Requires a compatible game and GPU and cannot be selected alongside another frame generator. |

This example uses the shared DLL, INT8 Lite, and the version indicator for the default `deck` account.

```sh
PROTON_FSR4_UPGRADE=/home/deck/.local/share/decky-fsr/4.1.2/amdxcffx64.dll PROTON_FSR4_MODEL=int8_lite PROTON_FSR4_INDICATOR=1 %command%
```

For other accounts, use the actual path shown in the plugin preview.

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
| None | Leave the existing launcher in place | None |
| MAKO | Install the renderer in [MAKO](https://github.com/eugeniosegala/MAKO/releases). | `/home/deck/.local/bin/mako-run` |
| LSFG-VK | Set up the wrapper, Vulkan layer, and Lossless Scaling DLL in [Decky LSFG-VK](https://github.com/xXJSONDeruloXx/decky-lsfg-vk/releases). | `~/.lsfg` |

Set the multiplier and quality in the corresponding plugin. Opti also offers MAKO on devices where it is the only available tool.

#### If another plugin already manages frame generation

| Combo status | Meaning |
| --- | --- |
| **MAKO command kept** or **LSFG-VK command kept** | Existing options contain a launcher such as `mako-run`, `mako-launch`, or `~/.lsfg`. Applying a combo keeps it. |
| **LSFG-VK auto profile** | The game is registered in Decky LSFG-VK. If a wrapper is present too, the status reads **LSFG-VK command + profile**. |
| **Frame gen conflict** | Multiple methods are configured. Disable the unused method in the plugin that set it up. |

In these states the plugin blocks adding another generator or AMD MLFG. These indicators describe the configuration. Check the game to confirm actual frame generation.

To switch tools, disable the previous one in its own plugin, then choose **Reload launch options**. If only the wrapper immediately before `%command%` has changed, the plugin updates its recovery record. Other changes that conflict with the saved record stop automatic replacement.

For example, if a game already uses `~/.lsfg %command%`, Combo inserts FSR settings before `~/.lsfg`. Removing the combo later preserves that wrapper. Combo, Opti, and Eclipse distinguish existing wrappers from ones they add themselves.

<!-- screenshots:start -->
<details>
<summary>See how applying and removing FSR preserves LSFG-VK</summary>

| Merged command | Before applying | Before restoring |
| :---: | :---: | :---: |
| ![Existing LSFG-VK command preserved](docs/screenshots/v0.1.10/en/merged.png) | ![FSR added while keeping DLL overrides, LSFG-VK and game arguments](docs/screenshots/v0.1.10/en/confirm.png) | ![Removing only the FSR settings and keeping the existing command](docs/screenshots/v0.1.10/en/remove-combo.png) |

</details>
<!-- screenshots:end -->

While **Frame generation** shows **Checking**, MAKO, LSFG-VK, and AMD MLFG are temporarily unavailable. If Steam stops responding after a wrapper was detected or only a cached value is available, **Check required** appears. Use **Reload launch options** before copying or applying.

If Decky LSFG-VK is installed but its profiles cannot be read, finish saving the profile and reload the launch options before adding another frame generator.

### Copy or apply

The copy and apply buttons stay visible as you scroll. If saving fails, choose **Retry save**.

- Open **Show full command** and use the D-pad to read long commands. Press **B** to collapse. The same game keeps its expanded sections across tabs. A changed command starts at the first line.
- **Copy combo** copies only your selections. Enable **Include existing** for **Copy merged**. The plugin remembers the choice across tabs and preserves detected MAKO or LSFG-VK wrappers in merged copies. Restore manually pasted commands in Steam yourself.
- Copying for a selected game checks Steam again. If the options changed after the preview, the clipboard stays untouched. Reload and review the changes first.
- **Apply to game** always merges existing options, regardless of the copy setting. Scroll the confirmation dialog with the D-pad. On approval, the plugin backs up the original, saves to Steam, and reads the value back. Settings from other tabs are preserved.
- A working directory set with `env -C` is retained. If the directory is missing or a recovery record changed after the preview, reload and review the new values.
- If a manual edit or a complex shell expression cannot be merged safely, automatic changes stop. Keep a separate copy of the original. Check the complete command before using an external launcher. If an external wrapper cannot be preserved, both copy and apply are blocked.

<a id="opti"></a>
## Opti · OptiScaler

[Opti settings and profile comparison](opti/README.md)

<!-- screenshots:start -->
<details>
<summary>Open the game selected in Combo from Opti</summary>

<img src="docs/screenshots/v0.1.10/en/opti.png" width="320" alt="Opti shortcut to the game selected in Combo">

</details>
<!-- screenshots:end -->

### Choose a version and check for updates

Exit the game and select it under **Opti → Games**. Both automatic and manual installation let you choose a version. Compare **Installed** and **To install** and review how files and settings will be backed up. If only the installation record remains, check **Last installed** and the missing DLL name before reinstalling.

The plugin bundles **OptiScaler 0.9.5** and **OptiPatcher 0.45**. Updating the plugin leaves existing game installations unchanged.

| Version | Source | When to use it |
| --- | --- | --- |
| **0.9.5 · Bundled** | Included in the plugin ZIP | Default for new installations. Select this to reinstall 0.9.5 or switch back from v10. |
| **v10 · Latest nightly** | Downloaded from [official GitHub Nightly releases](https://github.com/optiscaler/OptiScaler-nightly/releases) at installation time | Choose **Check for updates** to see the build and size. When a newer build is available, choose **Update** in the manual installer. |

Checking for updates leaves game files untouched. Switching between automatic and manual installation for the same game retains the checked build. If the release changes before installation, choose **Recheck** and select the new build.

To refresh game guidance, use **Opti → Full settings → Settings → Compatibility list → Download again**. The [wiki snapshot](opti/docs/wiki-audit.md) in v0.1.10 covers 809 games and 206 detailed pages. Some listed games require manual steps or have no automatic installation plan.

> v10 is a development build. The plugin checks the download size, SHA-256, and required files. These checks cannot guarantee a digital signature or compatibility with a specific game. Read the compatibility notes if your game requires a signed build.

### Resume a download

1. Reopen the same game’s installer with the same Steam account. You can check progress even after closing the panel. Cancellation may wait for an active read or extraction to finish. It becomes unavailable once game file replacement starts.
2. After an interruption, select **v10 · Latest nightly → Resume and install**. If the manual installer shows **Select saved folder**, select the previous folder first. A complete download offers **Install saved file**.
3. Checking the latest build requires internet access. A change in version, size, or SHA-256, or a server without range support, starts a new download. The plugin verifies the entire file before installation and clears temporary files after success.
4. If you closed the installer, check Steam launch options after installation. Reopening the screen does not overwrite them automatically.

When the game and temporary files are on separate drives, check both free space readings. **Clear download** removes only the selected temporary file. Installed files and version backups remain in place.

### Switch versions and preserve settings

- Switching a managed installation between 0.9.5 and v10 creates a ZIP backup in the game folder. Updating between v10 builds skips this ZIP. **Version backups** lists versions and sizes and lets you delete individual archives. Backups for restoring original DLLs are managed separately.
- In the manual installer, enable **Keep OptiScaler.ini** to migrate compatible settings while preserving comments and separate sections used by other mods. The installer remembers your folder after completion even if you closed the panel.
- In v10, FSR 4 GPU support and FSR 4 model selection are separate. Setting INT8-only support disables FP8. The INT8 Lite preset is hidden when the installed SDK’s 4.1.2 compatibility cannot be confirmed.
- If the executable, installation record, configuration, target folder, or wiki settings change during setup, the plugin stops replacing files. Once the game update finishes, select **Reload game** to review the folder and settings. If only the DLL disappeared, a valid installation record can identify its previous name and version.

### Install and set launch options

In **Full settings → Games**, press D-pad down to enter the game list. From a game’s details, press **B** to return to that game in the list. Press **B** again to return to Steam.

1. Exit the game, select it under **Opti → Games**, and read the warnings in **Compatibility**.
2. Check the game executable’s folder and the proposed DLL filename. If the suggested folder is incorrect, choose the actual location manually in **Full settings**.
3. Enable **Set Steam launch options** to merge `SteamDeck=0` and the required DLL overrides. Existing MAKO or LSFG-VK wrappers are preserved. Select a tool here only when adding it. After enabling this step or refreshing, wait for the current command and installation status. If another tool changed the options, review the new preview.
4. Choose whether to **Use wiki settings for this game**, review the preview, and select **Install OptiScaler**.
5. Launch the game and enable a supported upscaler as described in the compatibility notes. During gameplay, press **Insert** by default to check the input, active model, and resolution in OptiScaler.

**Full settings → Settings** lists the versions of Decky Proton FSR, the integrated Decky OptiScaler module, and the bundled OptiScaler separately.

> Online games may restrict mods or third-party DLLs and impose account penalties. Check the game’s rules and compatibility notes before installing.

<a id="eclipse"></a>
## Eclipse · Optimization mods

[Installation and backup guide](eclipse_mod/README.md)

The [automatic installation list](eclipse_mod/docs/SUPPORTED_GAMES.md) bundled with v0.1.10 covers 62 releases for 60 games, including Borderlands 4 v1.11. Cyberpunk 2077 and The Blood of Dawnwalker each have two releases. Pick the one that matches your game.

1. Choose **Refresh games and releases** and select a game in **Supported**.
2. Compare your Steam build with the supported build. Check compatibility before proceeding if **Build mismatch** appears.
3. Choose **Download mod** to save the file for later, or **Download and install mod** to install it directly. If the file is already available, select **Install mod** to verify it and install.
4. Keep the game closed while installing or restoring. To undo a mod, select **Restore original**, check the game and mod names, and choose **Restore**. The default selection is **Cancel**.

If installation or recovery has no confirmed status after eight seconds, select **Check job status**. This reads progress and installation records without repeating the file operation. If completion cannot be confirmed, refresh the game list and check the current launch options.

**To download another mod**, return to the list and select another game. You can have up to three download jobs for different games at once. Paused jobs still count toward this limit. The Eclipse tab displays the number of active jobs even when you switch tabs. Check the **Downloaded** label on each release separately.

- Returning to the same game and account restores your search, filters, game details, and expanded download list. The plugin rereads progress and installation status.
- On the detail page, focus advances to **Pause**, then **Install mod**, then the installed games list as the job progresses. If you moved focus yourself, it stays where you put it.
- Search by game name or App ID. The displayed counts follow your filter. Expand **Downloads** during concurrent transfers to access progress and pause or cancel controls. Mint indicates active, orange paused, green complete, and red an error.
- **Pause** keeps the downloaded parts. Choose **Resume** to continue. After a restart, the plugin tries to resume only jobs that were running. To continue a paused download after a restart, select **Download mod** on the same release.
- **Cancel** shows the game, release, and downloaded size when available. Confirming removes that job’s partial files.
- Servers with range support allow up to six connections per file and resuming from saved progress. After all parts arrive, the plugin checks free space before assembly and verifies the completed file’s SHA-256. Overlapping requests share the same verification. Cancellation is tracked separately from failure.
- Installation rules come from [this repository’s recipes.json](eclipse_mod/recipes.json). [Steam Deck Base](https://steamdeckbase.org/optimization) supplies the catalog and mod downloads.
- If standalone Decky Eclipse is installed, the integrated tab is locked. Keep the existing settings and `backups` directory when switching.

<!-- screenshots:start -->
<details>
<summary>See download details and pause and resume controls</summary>

<img src="docs/screenshots/v0.1.10/en/transfer-expanded.png" width="320" alt="Expanded download progress with pause and resume controls">

</details>
<!-- screenshots:end -->

<a id="overlay"></a>
## Overlay · Performance metrics

1. Choose **Overlay → Enable built-in overlay** and select a display level from 1 to 4. **Off** (level 0) hides the overlay by default.
2. Turn off **Presets → Use Steam presets**. If **Hide HUD** is on, turn it off. To see metrics besides FPS, turn off **Show FPS Only** as well.
3. Use **L1/R1** to cycle through the available categories (up to 14), or select the center title to jump directly to one. **B** closes the list and returns focus to the category title. The title stays visible as you scroll. Use **Show details** to adjust metrics, colors, and layout.
4. While a game is running, enable **Save level for this game** and choose the desired level.

The number next to a category counts enabled options. To reorder metrics, turn off **Layout → Legacy Layout** and select **Show details** below it. Press **A** to pick up an item, move it up or down with the D-pad, then press **A** to save or **B** to cancel.

For long custom text, the panel shows two lines and a character count. Open the editor to see the full text.

In **Game engine**, you can independently toggle **Display refresh rate**, **App frame statistics**, and **App architecture**. If enabling or disabling the overlay is slow, the plugin checks the current state. Choose **Reconnect overlay** if offered.

Each game saves a **level number**. Games using the same level share its metrics and layout. Pick different levels for different layouts. [More about levels and per-game settings](OVERLAY.md#overlay-levels-and-per-game-settings)

<!-- screenshots:start -->
<details>
<summary>See all 14 overlay categories and active option counts</summary>

<img src="docs/screenshots/v0.1.10/en/hud-menu.png" width="320" alt="Overlay editor categories and active option counts">

</details>
<!-- screenshots:end -->

<a id="manage"></a>
## Manage · Restore games and manage the shared DLL

Open **Gear → Configured games** and select a game. Pending saves and recovery tasks appear first. The list includes OptiScaler versions and reasons to review a game. Close the game before restoring. Review **Remove** or **Change** to see what will be undone and **Keep** to see what will stay.

Use **Show full command** to compare the current and proposed commands. Scroll with the D-pad and press **B** to collapse. The previous list stays visible while refreshing. Recovery is available once the check finishes. If a folder could not be read, inspect the game in Opti.

If recovery requires a missing shared DLL or would combine MAKO and an LSFG-VK auto profile, the plugin retains the backup. Install the DLL or resolve the conflict and check again. Eclipse waits for confirmation that the game has closed before restoring outstanding launch options.

| What to undo | Action |
| --- | --- |
| Options added by Combo | **Restore original launch options** |
| OptiScaler files and settings | **Uninstall and restore backups** |
| Pending OptiScaler launch option recovery | **Open launch backup recovery** |
| Eclipse files and associated options | **Undo Eclipse changes** |
| Per-game overlay level | **Use global settings** |

**Multiple games can share the same DLL.** To undo changes for one game, use the actions above. Install the shared DLL from the main Manage screen. Once installed, expand **Manage shared DLL** to see its path and removal button.

If a non-Steam game’s App ID is recorded in both positive and negative forms, overlay recovery is paused for that ID. Other games remain available for recovery.

<!-- screenshots:start -->
<details>
<summary>See configured games and a recovery preview</summary>

| Configured games | Restore launch options |
| :---: | :---: |
| ![Manage lists the changes made for each game](docs/screenshots/v0.1.10/en/configured.png) | ![Review the changes to remove and the options to keep](docs/screenshots/v0.1.10/en/recovery.png) |

</details>
<!-- screenshots:end -->

### Before uninstalling the plugin

1. Open **Manage → Manage shared DLL**. **Games using this DLL** appears when the current account has matching installed games. Check other accounts, uninstalled games, and manually pasted commands separately.
2. Restore the game files and launch options first. Switch off **Performance overlay** or choose **Disable built-in overlay** to restore the original display settings.
3. If no game needs the shared DLL, use **Manage → Manage shared DLL → Remove shared DLL**. Only a file matching the installation record and checksum can be removed.
4. Remove the plugin from Decky settings.

> Steam launch option backups are stored on this device in Steam UI local storage, keyed by account and game. Keep that storage and the mod backups until recovery finishes. Avoid sharing backups or screenshots containing sensitive launch arguments.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| Plugin language differs from Steam | Choose **Gear → Language → Steam (Auto)** and reopen the panel. Check available storage if the selection cannot be saved. |
| Steam still shows old launch options | After confirmation, reopen the game’s **Properties → General → Launch Options**. Use **Reload launch options** if they differ. Wait for verification before applying again. |
| Steam disconnects during recovery | Open the game in **Gear → Configured games** and refresh. Keep the backup until Steam confirms the restored value. |
| No FSR version indicator | Check the compatibility tool and shared DLL status. Turn on **Show version**, apply again, restart the game, and enable FSR in its graphics settings. |
| Cannot select MAKO or LSFG-VK | Check for a retained wrapper, an auto profile, or a conflict. Disable it in the original plugin and reload launch options. Otherwise check the launchers, the LSFG-VK Vulkan layer, and its DLL. |
| Interrupted v10 download | Reopen the [Opti installer](#opti) with the same Steam account, check the saved folder and free space, then choose **Resume and install** or **Install saved file**. |
| v10 stuck preparing a download | **Check job status** queries the installation without sending a second request. |
| Opti cannot read the running game or its configuration | In **Now playing**, choose **Retry** for game information or **Reload settings** for the configuration. Wait for the values before editing. |
| Opti reports a changed DLL | Keep a copy and check whether a game update or another mod replaced the file. |
| Shared DLL installation or removal is slow | Wait for the plugin to check the file state. Once the operation finishes, choose **Manage → Refresh**. |
| Overlay change unconfirmed | Reselect the level if Steam rejected it. After a delayed save, check the actual state and choose **Retry save** if needed. |
| Opti and Eclipse need the same file | Review the game in Manage and undo the conflicting change before proceeding. Avoid overwriting the file manually. |
| Eclipse launch setup or recovery pending | Reconnect the game drive and refresh under the original Steam account. Use **Retry launch setup** after installation or **Retry launch restore** after recovery. |
| Combo or overlay settings fail to save | Check available space and choose **Retry save**. |
| Overlay details are missing | In **Presets**, turn off **Use Steam presets** and **Hide HUD**. If you see only FPS, turn off **Show FPS Only**. |

<details>
<summary>Shared DLL source and verification</summary>

The installer fetches the required section of the [AMD driver](https://www.amd.com/en/resources/support-articles/release-notes/RN-RAD-WIN-26-10-1.html). The download is about 42.8 MiB and the extracted DLL about 81.7 MiB. The plugin checks separate SHA-256 digests for the compressed data and the extracted file.

[AMD software terms](https://www.amd.com/en/legal/eula/amd-software-eula.html) · [Components and licenses](THIRD_PARTY.md)

Shared DLL SHA-256 · `c33a287f3048bf02311cae430b6a977500b94ca7b315cd7bff751e6b03e483e3`

</details>

## Build and verify

From the repository root, use Node.js 22 or later, npm, and Python 3.11 or later.

```sh
npm ci
npm run verify
```

`npm run package` builds the plugin, runs automated tests, and writes the installation ZIP and SHA-256 checksum to `dist/`. Tests use simulated downloads by default. After building, run `python scripts/package_plugin.py --live` to test a real shared FSR DLL download, installation, and removal in a temporary folder.

`npm run verify` also launches a local Chrome, Chromium, or Microsoft Edge browser to exercise the UI with simulated Steam and Decky services. It passes the generated overlay data to the packaged backend to check saving and restoring all five levels. Set `CHROME_PATH` if needed. These checks cover the local test environment. GPU support and plugin loading on physical devices need separate verification.

`npm run preview:languages` tests automatic language detection, manual selection, reopening, command preservation, and text clipping in all five languages using the built plugin. The default panel width is 320 px. Set `DFSR_PREVIEW_WIDTH` to test another width.
