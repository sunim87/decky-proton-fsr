# v0.0.13 · Official SDK 2.4 by default

**English** · [한국어](sdk24-default-0.0.13.ko.md)

This release retains the 717 catalog rows, 198 detail pages, and OptiPatcher update from the v0.0.12 wiki refresh.

It bundles the AMD-signed SDK 2.4 loader 2.3.0.4555 and upscaler 4.1.2.4555 verified in the experimental release. Fresh installations and reinstalls use the INT8 Lite model (`Fsr4Model=3`), the INT8 path (`Fsr4GpuSupport=4`), and direct SDK loading by default. This removes the need for a separate button to apply the trial build. Frame generation stays off unless enabled separately.

The plugin bypasses the old DLL cache and checks the size and SHA-256 hash of both DLLs. Restoring the default build restores the loader, upscaler, and related settings together and rolls back if the operation fails. For games using the experimental release, the plugin first restores the verified backup from that release, then reinstalls with the new defaults. A damaged backup stops the operation. Reinstallation preserves a community build you selected separately.

The official support expansion covers RX 6000 GPUs and selected APUs. Steam Deck is absent from the explicit support list. Check the game log for FSR 4 activation and performance. This release cannot guarantee an FSR 3 fallback or reduced stuttering.

See the [FidelityFX SDK 2.4 release](https://github.com/GPUOpen-LibrariesAndSDKs/FidelityFX-SDK/releases/tag/v2.4.0). The `sdk24/manifest.json` file lists the original DLLs and their hashes. The license files are under `licenses/AMD-FSR-SDK-2.4-*`.

## Final fixes

- Standardized the forced upscaler name on `FSR 4.1.2 INT8 Lite`.
- Fixed a case-sensitive DLL path comparison that displayed the default Lite configuration as `FSR 3.X/4`.
- In Stellar Blade on Steam Deck, we confirmed that the official SDK’s `4.1.2` entry was selected. The driver’s `4.1.2 *` entry was listed separately and remained unselected. We also confirmed the forced INT8 Lite settings and successful context creation. These checks did not trace internal model execution or measure performance in other games.

## Dragon’s Dogma 2 profile

Only game folders containing `DD2.exe` use the FSR 4.1.2 INT8 model for RDNA 2 (`Fsr4Model=2`). Other games retain the default INT8 Lite model (`Fsr4Model=3`). The plugin turns off frame generation. During installation, if the existing game `config.ini` contains the key `FSR3_FrameGeneraion`, the plugin saves the original as `config.ini.before-decky-dd2-profile` and sets that key to `OFF`. Other graphics settings remain intact.

This profile also includes `RestoreComputeSignature=true` and `RestoreGraphicSignature=true`. These two settings alone did not resolve the flickering. With frame generation off, the user reported that switching to the RDNA 2 INT8 model stopped the flickering. The tests did not isolate each setting’s effect or establish performance throughout the game.

Installation, reinstallation, restoring the default build, resetting settings, and applying the wiki defaults all retain the game-specific model. The upscaler appears as **FSR 4.1.2 INT8 RDNA 2 — Dragon’s Dogma 2**. Keep the in-game FSR 3 frame generation setting turned off.

## Keep Dragon’s Dogma 2 graphics settings

The automatic installation plan for Dragon’s Dogma 2 adds `SteamDeck=0` to Steam launch options. On the test device, the user confirmed that the automatic optimization message stopped appearing, the preset stopped reverting to performance priority, and the graphics settings persisted. FSR 4.1.2 RDNA 2 INT8 (`model=2`) remains selected and frame generation remains off.

When merging launch options, the plugin puts `SteamDeck=0` before `%command%` and replaces only an existing `SteamDeck` value. It preserves custom launch wrappers, game arguments, and DLL overrides, and avoids duplicates on repeated applications. This release adds the option automatically only for Dragon’s Dogma 2. After updating the plugin, run the launch options step for Dragon’s Dogma 2 as well. The test Steam Deck already had the option saved.
