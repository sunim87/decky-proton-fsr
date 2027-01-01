# Third-party notices

## REFramework

- Project: https://github.com/praydog/REFramework
- Author: Copyright (c) 2019 praydog
- License: MIT; see `licenses/REFramework-LICENSE.txt`.
- Official build: `nightly-01433-d4611aef1d63effd3a736bdf9404ea702428017d`.
- Source revision: https://github.com/praydog/REFramework/tree/d4611aef1d63effd3a736bdf9404ea702428017d
- Release: https://github.com/praydog/REFramework-nightly/releases/tag/nightly-01433-d4611aef1d63effd3a736bdf9404ea702428017d

The plugin downloads the official archive when a compatible game requires it.
REFramework binaries are not bundled in this plugin ZIP. Only `dinput8.dll` is
installed into the game; the revision stamp stays in the plugin's cache.
The installed binary is unmodified and verified against a pinned SHA-256.

This notice covers REFramework. Other components remain subject to their own
licenses; the original OptiScaler payload includes its own `Licenses/` directory.

## OptiPatcher

Official v0.45 build, source commit d92deb348665312a481095d511e87a6e4cf0527c (2026-12-25). Copyright (c) 2025 OptiScaler. MIT license: licenses/OptiPatcher-LICENSE.txt. Source and releases: https://github.com/optiscaler/OptiPatcher/releases/tag/v0.45 . Asset SHA-256: 55ff83c1f9c22aa2f57ac55d140edbdab7ddd506fa46d988861077407034fc04.


## OptiScaler v0.9.5 and FidelityFX SDK 2.4

The unmodified release archive from https://github.com/optiscaler/OptiScaler/releases/tag/v0.9.5 includes FidelityFX for DX12 and Vulkan. Its licenses accompany the installed libraries.

## Optional OptiScaler v10 Nightly

The plugin downloads the selected v10 build directly from https://github.com/optiscaler/OptiScaler-nightly/releases at installation time. The upstream archive contains its license notices. No v10 binaries are bundled with this plugin.

## Optional faster FSR 4.1.2 Lite builds

The plugin can download modified AMD FidelityFX upscaler DLLs by cyboman from https://github.com/zgauthier2000/fsr4-shader-performance-overrides/releases/tag/dll-2026-11-22 when the user selects one. They are based on AMD's DLL under AMD's MIT-style license, and the shader changes are licensed GPL-2.0-or-later; see the source repository for both. The archive and DLL are verified against pinned SHA-256 values. None of these DLLs are bundled with this plugin.
