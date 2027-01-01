# Components and licenses

**English** · [한국어](THIRD_PARTY.ko.md)

The [MIT License](LICENSE) covers the original code in Decky Proton FSR. Third-party components retain their own licenses.

Decky Proton FSR is an unofficial Steam Deck plugin. It is independent of AMD, Valve, Decky Loader, CachyOS, DWProton, MAKO and LSFG-VK.

- **AMD** — The shared Proton driver DLL is downloaded separately. When you select DLL installation, the plugin retrieves a section of [AMD Software Adrenalin Edition 26.10.1](https://www.amd.com/en/resources/support-articles/release-notes/RN-RAD-WIN-26-10-1.html) from AMD and verifies the unmodified `amdxcffx64.dll` (2.4.0.4370, FSR upscaler 4.1.2). Review the [AMD software terms](https://www.amd.com/en/legal/eula/amd-software-eula.html) before installing. Driver offsets are based on [FSR4Injector](https://github.com/Rayekkk/FSR4Injector/blob/2444e0643c51c973d404affea01d4730a2469839/fsr4_dll.py).
- **Decky** — UI and React globals are supplied by the loader. The frontend is built with [@decky/api 1.1.3](https://www.npmjs.com/package/@decky/api/v/1.1.3), [@decky/ui](https://www.npmjs.com/package/@decky/ui) and [@decky/rollup](https://www.npmjs.com/package/@decky/rollup). The Decky API license is included under `licenses` in the ZIP. The API source is available in the npm package. See the [plugin source and build instructions](README.md#build-and-verify).
- **References** — [MAKO](https://github.com/eugeniosegala/MAKO/tree/plugin-v5.5.0/plugin), [Decky LSFG-VK](https://github.com/xXJSONDeruloXx/decky-lsfg-vk/tree/v0.15.0) and Decky OptiScaler Korean v0.0.26. MAKO, LSFG-VK, games and Proton builds are not bundled. See the OptiScaler notices below for the included payload.

## Overlay

Adapted from [MangoPeel Neo 0.1.2](https://github.com/NeoSloth/MangoPeel/tree/bec19e746c1e227b6d426b654695842b68783a30) under the BSD 3-Clause license. See `src/overlay/LICENSE` in the source or `licenses/MangoPeel-BSD-3-Clause.txt` in the plugin ZIP. Changes include Decky integration, multilingual navigation, Steam compatibility and an independent settings backend.

The installer includes license notices for color, color-string, color-name, color-convert, merge-anything, is-what and react-icons. The sorting arrows come from [Remix Icon 4.2.0](https://github.com/Remix-Design/RemixIcon/tree/v4.2.0) via react-icons. The Apache License 2.0 text is included in `src/overlay/RemixIcon-Apache-2.0.txt` and in `licenses/RemixIcon-Apache-2.0.txt` in the installer.

## Decky OptiScaler, Korean edition v0.0.27

The integration includes Decky OptiScaler’s quick settings, full management screen, and per-game installation service. See the original [BSD 3-Clause license](opti/LICENSE), [third-party notices](opti/THIRD_PARTY_NOTICES.md), and the files under `opti/licenses`.

## Decky Eclipse v0.2.8 UI-preview3

See the Decky Eclipse contributors’ [MIT license](eclipse_mod/LICENSE) and [distribution notices](eclipse_mod/THIRD_PARTY_NOTICES.md). The archive extractor and certificate notices are under `eclipse_mod/bin` and `eclipse_mod/certs`.
