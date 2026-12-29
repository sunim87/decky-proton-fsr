# Performance overlay

**English** · [한국어](OVERLAY.ko.md)

Decky Proton FSR uses MangoApp in Steam Gaming Mode. The overlay works with FSR on or off. It starts disabled on a fresh installation.

## If you already use MangoPeel Neo

Skip to [overlay levels](#overlay-levels-and-per-game-settings) if you don't use MangoPeel Neo.

1. Back up `~/homebrew/settings/mangopeel_neo/config.json`.
2. With MangoPeel Neo still installed, select **Overlay → Copy existing settings** in Decky Proton FSR. This button appears if the plugin can read your old settings and hasn't saved its own yet. If you already removed MangoPeel Neo but kept its settings, Decky Proton FSR can import them the first time you enable the overlay.
3. Once the copy finishes, uninstall MangoPeel Neo and keep its settings file. Decky Proton FSR keeps the built-in overlay locked while the other plugin is installed to prevent both from applying settings at once.

## Overlay levels and per-game settings

1. Select **Overlay → Enable built-in overlay**. Choose level 1–4 in Steam's Performance menu or in the plugin. Level 0 hides the overlay by default.
2. Turn off **Presets → Use Steam presets**. If **Hide HUD** is on, turn it off. To show other metrics alongside FPS, turn off **Show FPS Only** too.
3. Use **L1** and **R1** to cycle through the available categories, or select the category name in the middle to open the list. Up to 14 categories appear depending on your settings. The number next to each category counts enabled options. Select **Show details** where available to adjust an option.
4. While a game is running, enable **Save level for this game** and choose a level. Each game stores its **level number**. Games assigned to the same level share the metrics and layout.

For example, you can show only FPS at level 1 and add CPU and GPU temperatures at level 2. Assign each game to the level you want. The overlay switches levels when you switch games.

To reorder items, turn off **Layout → Legacy Layout** and select **Show details** under it. Press **A** to pick up an item and move it up or down with the D-pad. Press **A** again to save or **B** to cancel.

## Text and colors

- Enable **Font → Text Outline Thickness** to adjust **Colors → Text Outline Color**.
- At 0% lightness, every hue looks black. At 100%, every hue looks white. If you can't see the color change, set lightness near 50%, increase saturation, then move the hue slider. Check the swatch and color code above it.
- **Reset current level** restores the selected level's defaults. This affects all games that share that level.

## Disable the overlay and restore Steam settings

Turn off the **Performance overlay** switch or select **Disable built-in overlay** when that button appears. This restores Steam's settings for the current level. Your edits remain in `~/homebrew/settings/Decky Proton FSR/overlay.json`. The plugin leaves settings changed by another tool and damaged recovery records untouched.

## Connection and saving

| Status or action | What to check |
| --- | --- |
| Waiting | Start a game in Gaming Mode and choose level 1–4 in Steam's Performance menu. The plugin reconnects when Steam loads the settings. |
| Connect in compatibility mode | This appears if Steam has selected level 1–4 but MangoApp still reports the initial hidden state. Select it to follow Steam's level for this session. The status changes to **Compatibility**. Normal operation resumes when the plugin detects the usual settings. |
| Check required | The plugin paused the overlay because it couldn't check for another overlay plugin. Check read permissions on the Decky plugins folder. |
| External | Check whether MangoPeel is installed. Finish copying any settings you want to keep, then leave only one overlay plugin installed. |
| Active | The configuration file is connected. The sensors available in a game depend on the device and operating system. |

You can edit a level before the connection is ready if the plugin can read the level Steam recorded. Wait for the connection to finish before switching levels in the plugin or saving a level for a game.

- If **Reconnect overlay** appears, select it. If Steam rejects a level change, the plugin keeps the last confirmed level. Select the desired level again after reconnecting.
- If saving takes longer than expected, the plugin checks the saved values. Select **Retry save** if the error persists.

## Verification

After installing v0.1.10, we confirmed that level 2 worked on a Steam Deck OLED and a Legion Go 2 running SteamOS 3.10.3. Earlier checks on a Steam Deck OLED running SteamOS 3.9.10 also covered the color editor. The SteamOS 3.8 checks used a simulated environment to test the settings format and reconnection. Sensor availability varies by device and operating system.
