# 구성 요소와 라이선스

[English](THIRD_PARTY.md) · **한국어**

Decky Proton FSR에서 직접 개발한 코드에는 [MIT 라이선스](LICENSE)가 적용됩니다. 외부 구성 요소에는 각각의 기존 라이선스가 적용됩니다.

Decky Proton FSR은 Steam Deck용 비공식 플러그인입니다. AMD, Valve, Decky Loader, CachyOS, DWProton, MAKO 및 LSFG-VK와 독립적으로 개발했습니다.

- **AMD** — 공용 Proton 드라이버 DLL은 별도로 받습니다. DLL 설치를 선택하면 AMD에서 [AMD Software Adrenalin Edition 26.10.1](https://www.amd.com/en/resources/support-articles/release-notes/RN-RAD-WIN-26-10-1.html)의 필요한 구간을 받아 원본 `amdxcffx64.dll`(2.4.0.4370, FSR 업스케일러 4.1.2)을 검증합니다. 설치 전에 [AMD 소프트웨어 사용 조건](https://www.amd.com/en/legal/eula/amd-software-eula.html)을 확인하세요. 드라이버 내 파일 위치는 [FSR4Injector](https://github.com/Rayekkk/FSR4Injector/blob/2444e0643c51c973d404affea01d4730a2469839/fsr4_dll.py)를 참고했습니다.
- **Decky** — 로더가 UI 및 React 전역 객체를 제공합니다. 프런트엔드 빌드에는 [@decky/api 1.1.3](https://www.npmjs.com/package/@decky/api/v/1.1.3), [@decky/ui](https://www.npmjs.com/package/@decky/ui), [@decky/rollup](https://www.npmjs.com/package/@decky/rollup)을 사용합니다. Decky API 라이선스는 ZIP의 `licenses`에, API 소스는 npm 패키지에 있습니다. [플러그인 소스와 빌드 안내](README.ko.md#빌드와-검증)
- **참고 자료** — [MAKO](https://github.com/eugeniosegala/MAKO/tree/plugin-v5.5.0/plugin), [Decky LSFG-VK](https://github.com/xXJSONDeruloXx/decky-lsfg-vk/tree/v0.15.0), Decky OptiScaler 한국어판 v0.0.26을 참고했습니다. MAKO, LSFG-VK, 게임과 Proton 빌드는 포함하지 않습니다. 함께 배포하는 OptiScaler 구성 요소는 아래 고지를 참고하세요.

## 오버레이

BSD 3-Clause 라이선스의 [MangoPeel Neo 0.1.2](https://github.com/NeoSloth/MangoPeel/tree/bec19e746c1e227b6d426b654695842b68783a30)를 바탕으로 Decky 통합, 다국어 메뉴, Steam 호환성 및 독립 설정 백엔드를 적용했습니다. 라이선스는 소스의 `src/overlay/LICENSE` 또는 ZIP의 `licenses/MangoPeel-BSD-3-Clause.txt`에 있습니다.

설치 ZIP에는 color, color-string, color-name, color-convert, merge-anything, is-what, react-icons의 라이선스 고지가 포함됩니다. 정렬 화살표는 react-icons의 [Remix Icon 4.2.0](https://github.com/Remix-Design/RemixIcon/tree/v4.2.0)을 사용합니다. Apache License 2.0 전문은 소스의 `src/overlay/RemixIcon-Apache-2.0.txt`와 ZIP의 `licenses/RemixIcon-Apache-2.0.txt`에서 확인하세요.

## Decky OptiScaler 한국어판 v0.0.27

Decky OptiScaler의 빠른 설정, 전체 관리 화면과 게임별 설치 서비스를 통합했습니다. [원본 BSD 3-Clause 라이선스](opti/LICENSE), [구성 요소별 고지](opti/THIRD_PARTY_NOTICES.md)와 `opti/licenses`에 있는 자료를 보존합니다.

## Decky Eclipse v0.2.8 UI-preview3

Decky Eclipse 기여자의 [MIT 라이선스](eclipse_mod/LICENSE)와 [배포물 고지](eclipse_mod/THIRD_PARTY_NOTICES.md)를 포함합니다. 압축 해제 도구와 인증서의 고지는 `eclipse_mod/bin`과 `eclipse_mod/certs`에 있습니다.
