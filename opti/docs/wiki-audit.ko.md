# Decky Proton FSR · OptiScaler 위키 대조 결과

[English](wiki-audit.md) · **한국어**

2027년 1월 1일에 12월 31일자 [호환성 목록](https://github.com/optiscaler/OptiScaler/wiki/Compatibility-List) 리비전 `ab9fbe4`를 대조했습니다. [내장 위키 자료](../defaults/wiki-snapshot.json)에는 게임 809개와 상세 문서 207개가 있습니다.

새로 추가된 [토멘티드 소울즈 2 안내](https://github.com/optiscaler/OptiScaler/wiki/Tormented-Souls-2)는 Windows 10과 Radeon RX 9060 XT에서 OptiScaler v10을 사용한 결과입니다. 자동 설치는 게임 기본값인 DX11을 유지합니다. DX12를 강제로 실행하고 FSR 3.1 입력을 사용할 때는 `Engine.ini`를 수정하지 않으면 게임이 종료될 수 있습니다. DLSSG를 사용하려면 같은 파일에 별도 설정이 필요합니다. 두 설정은 위키 안내를 따르고 게임을 실행할 때마다 설정 화면을 한 번 열어 업스케일러를 활성화하세요.

[1월 1일 개발판의 게임별 변경 내역](github-game-audit.json) · [게임 809개 설치 계획](wiki-audit.json)

## 2026년 12월 28일

위키 리비전 `6c68c7f`에서 다음 게임의 상세 안내를 갱신했습니다.

- [패스 오브 엑자일 2](https://github.com/optiscaler/OptiScaler/wiki/Path-of-Exile-2)에서는 `dxgi.dll`을 권장합니다. 다른 파일명이 부정행위로 감지될 수 있다는 경고가 추가됐습니다.
- [디아블로 IV](https://github.com/optiscaler/OptiScaler/wiki/Diablo-4)와 [디아블로 II 레저렉션](https://github.com/optiscaler/OptiScaler/wiki/Diablo-II-Resurrected)은 게임 업데이트 뒤 0.9.5 호환 문제가 보고됐습니다. 위키는 서명된 v10을 권장하며, 개발판의 서명 여부와 현재 게임 버전에서의 작동 여부는 확인되지 않았습니다.
- [이환](https://github.com/optiscaler/OptiScaler/wiki/Neverness-to-Everness)의 테스트 기준이 v10으로 바뀌었습니다. 이전 버전에 대한 FSR 3.1 입력 관련 `Engine.ini` 변경 안내를 제거했습니다.

## Fix4 당시 검사 기록

[공식 위키](https://github.com/optiscaler/OptiScaler/wiki/Compatibility-List) 2026-12-25 기준으로 원본 817행에서 중복 한 행과 두 가지 설치 경로가 있는 게임 일곱 개를 정리했습니다. 게임 809개 중 723개에 자동 설치 계획을 제공하고, Unity Upscaler Bridge가 필요한 82개와 기존 자동 설치 제외 게임 4개는 구분해 표시합니다. 상세 문서 206개와 게임별 INI 키·값을 대조했습니다. 이 수치는 실제 실행 성공률을 나타내지 않습니다.

[OptiScaler 안정판](https://github.com/optiscaler/OptiScaler/releases/tag/v0.9.5) 파일은 기존 내장본과 동일합니다. 개발 브랜치 전용 동작은 0.9.5에 강제하지 않습니다. [OptiPatcher 0.45](https://github.com/optiscaler/OptiPatcher/releases/tag/v0.45)는 공식 파일을 사용합니다. 위키에서 권장하지 않고 패처 지원 목록에만 있는 동일 제목 9개는 선택 사항으로 안내합니다.

[내장된 게임 809개 권장 설정](wiki-audit.json) · [소스 대조 내역의 `fix4_comparison` 항목](github-game-audit.json) · [OptiPatcher 0.45 버전 및 해시](optipatcher-provenance.json)

---

## 독립형 Decky OptiScaler 한국어판 v0.0.27 검증 결과

2026년 12월 20일에 PC에 저장된 12월 14일자 v0.0.26의 소스와 ZIP 259개 파일을 먼저 대조했습니다. 이 소스에서 변경한 플러그인을 Windows와 모의 Steam 환경에서 검사했습니다. SteamOS 기기 설치, 물리 버튼 조작, 게임별 실행과 FPS 측정은 이번 검사 범위에 포함되지 않습니다.

### 위키 대조

- [공식 호환성 목록](https://github.com/optiscaler/OptiScaler/wiki/Compatibility-List)의 12월 16일 리비전 f4099e1에서 727행을 읽었습니다. 중복된 한 행을 제외하면 게임 726개입니다. 원본 표기는 작동 721개, 미작동 3개, 환경별 차이 2개입니다.
- [Silver Palace](https://github.com/optiscaler/OptiScaler/wiki/Silver-Palace)를 추가하고 [Infinity Nikki](https://github.com/optiscaler/OptiScaler/wiki/Infinity-Nikki)의 전체 URL을 읽도록 수정해 상세 문서 206개를 포함했습니다. FSR 4 호환성 목록과 Unreal Engine 문서도 원본과 대조했습니다.
- 게임별 자동 매칭 결과와 수동 지정 결과를 비교하고 INI 키와 값이 0.9.5 설정 정의에 맞는지 확인했습니다. 12개 특수 설치 경로를 유지했습니다.
- 자동 설정을 제공하는 게임은 722개입니다. Atlas Fallen, EA Sports WRC, Gears of War Reloaded는 위키상 미작동이며 Minecraft RTX는 Linux 미지원이므로 자동 설치를 제한했습니다. 105개 게임에는 외부 파일, 조건부 옵션 등 직접 확인할 단계를 남겼습니다.
- Need for Speed Unbound는 Linux에서 d3d12.dll, Wild Hearts는 winmm.dll을 우선하도록 수정했습니다. 주의사항이 있는 게임은 위키에 적힌 조건과 현재 환경을 확인한 뒤 설정을 바꿔 주세요.

### GitHub 검토와 적용 범위

- [안정판 v0.9.5](https://github.com/optiscaler/OptiScaler/releases/tag/v0.9.5) 배포 파일과 실행 파일별 예외 처리 241개의 출처를 다시 확인했습니다. SDK 2.4와 FSR 4.1.2 INT8 Lite 기본값을 유지합니다.
- [커밋 `4acc9a6`](https://github.com/optiscaler/OptiPatcher/commit/4acc9a65a67d71c36c54a738682b0fcab8b73340)의 공식 OptiPatcher 0.42 빌드를 SHA-256으로 검증한 후 동봉했습니다. 팬텀 블레이드 제로의 변경된 Reflex 구조에 대응한 [수정 사항](https://github.com/optiscaler/OptiPatcher/pull/69)을 포함합니다. 이전에 적용한 게임은 게임을 종료하고 OptiPatcher 화면에서 내장 빌드로 업데이트하세요.
- [패치 지원 목록](https://github.com/optiscaler/OptiPatcher/blob/4acc9a65a67d71c36c54a738682b0fcab8b73340/GameSupport.md)의 222개 항목과 위키의 패치 표시 216개를 확인했습니다. 패치 지원 목록은 이전과 같습니다. 레드 데드 리뎀션 2의 DX12 경로에는 패치를 자동 적용하지 않습니다.
- [개발 브랜치의 32개 커밋](https://github.com/optiscaler/OptiScaler/compare/c8603e5...badcda7)도 검토했습니다. Path of Exile 2의 Vulkan 처리, [와일즈의 오버레이·프레임 생성 수정](https://github.com/optiscaler/OptiScaler/pull/1398), FSR 4 전환 시 메모리 누수 개선 등은 개발판에 속합니다. 0.9.5 DLL에는 포함되지 않으며 실시간 제어 ASI도 비활성화되어 있습니다.
- [NTE의 NativeAA 문제](https://github.com/optiscaler/OptiScaler/issues/1397)는 사용자 환경에 따라 달라질 수 있어 게임별 안내로만 반영했습니다.

### 검사 결과

- Python 자동 테스트 139개와 임시 Steam 라이브러리를 사용하는 통합 검사 470개가 통과했습니다. 지원하지 않는 실시간 제어 ASI의 바이너리 검사는 제외했습니다.
- UI 테스트 9종, TypeScript 검사와 배포 빌드가 통과했습니다. 34개 섹션의 289개 설정에 접근할 수 있고 자동값과 명시적 설정값을 모두 렌더링했습니다.
- 310px 폭의 게임 목록과 고급 설정을 모의 UI로 렌더링해 가로 넘침을 확인했습니다. 미리보기에는 예시 게임과 설정값이 표시됩니다.
- 수동으로 넣은 INI와 REFramework 파일을 보호하고, 백업 누락과 충돌을 검사합니다. 드라이버와 REFramework 변경 중 일부 실패를 복구하는 검사를 포함했습니다. 모든 설치 중단에서 전체 게임 폴더를 복원하는 기능은 제공하지 않습니다.

[v0.0.27 점검 범위](verification-0.0.27.ko.md) · [12월 20일 소스 대조 내역과 OptiPatcher 지원 목록](github-game-audit.json)
