# Components

Decky Proton FSR is an unofficial Steam Deck plugin. It is independent of AMD, Valve, Decky Loader, CachyOS, DWProton, MAKO and LSFG-VK.

- **AMD** — The shared Proton driver DLL is downloaded separately. When you select DLL installation, the plugin retrieves a section of [AMD Software Adrenalin Edition 26.10.1](https://www.amd.com/en/resources/support-articles/release-notes/RN-RAD-WIN-26-10-1.html) from AMD and verifies the unmodified `amdxcffx64.dll` (2.4.0.4370, FSR upscaler 4.1.2). Review the [AMD software terms](https://www.amd.com/en/legal/eula/amd-software-eula.html) before installing. Driver offsets are based on [FSR4Injector](https://github.com/Rayekkk/FSR4Injector/blob/main/fsr4_dll.py).
- **Decky** — UI and React globals are supplied by the loader. The frontend is built with [@decky/api 1.1.3](https://www.npmjs.com/package/@decky/api/v/1.1.3), [@decky/ui](https://www.npmjs.com/package/@decky/ui) and [@decky/rollup](https://www.npmjs.com/package/@decky/rollup). The Decky API license is included under licenses in the ZIP. The API source is available in the npm package. See the [plugin source and build instructions](https://github.com/sunim87/decky-proton-fsr).
- **References** — [MAKO](https://github.com/eugeniosegala/MAKO/tree/plugin-v5.5.0/plugin), [Decky LSFG-VK](https://github.com/xXJSONDeruloXx/decky-lsfg-vk/tree/v0.15.0) and Decky OptiScaler Korean v0.0.26. MAKO, LSFG-VK, games and Proton builds are not bundled. See the OptiScaler notices below for the included payload.

## Overlay

Adapted from [MangoPeel Neo 0.1.2](https://github.com/NeoSloth/MangoPeel/tree/bec19e746c1e227b6d426b654695842b68783a30) under the BSD 3-Clause license. See src/overlay/LICENSE or licenses/MangoPeel-BSD-3-Clause.txt. Changes include Decky integration, Korean navigation, Steam compatibility and an independent settings backend.
The installer includes license notices for color, color-string, color-name, color-convert, merge-anything, is-what and react-icons. The sorting arrows come from [Remix Icon 4.2.0](https://github.com/Remix-Design/RemixIcon/tree/v4.2.0) via react-icons. The Apache License 2.0 text is included in src/overlay/RemixIcon-Apache-2.0.txt and in licenses/RemixIcon-Apache-2.0.txt in the installer.

## Decky OptiScaler 한국어판 v0.0.27

Decky OptiScaler의 빠른 설정, 전체 관리 화면 및 게임별 설치 서비스를 통합했습니다.
원본 BSD 3-Clause 고지와 포함 구성요소 고지는 opti/LICENSE, opti/THIRD_PARTY_NOTICES.md 및 opti/licenses에 보존합니다.

## Decky Eclipse v0.2.8 UI-preview3

Decky Eclipse contributors의 MIT 라이선스와 배포물 고지는 eclipse_mod/LICENSE 및 eclipse_mod/THIRD_PARTY_NOTICES.md에 포함합니다. 압축 해제 도구와 인증서의 고지는 eclipse_mod/bin 및 eclipse_mod/certs에 있습니다.
