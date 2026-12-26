# Decky Proton FSR

Steam Deck에서 게임마다 다른 그래픽 설정과 최적화 모드를 쓰고 싶을 때, 게임 모드의 빠른 설정 메뉴에서 네 가지 기능을 한곳에 모아 관리할 수 있는 한국어 Decky 플러그인입니다.

한 게임에 OptiScaler와 이클립스 모드를 함께 적용할 때는 Steam 시작 옵션을 병합합니다. 관리 화면에서 적용 내역을 확인하고 필요한 항목만 복구할 수 있습니다.

**[v0.1.3 설치 ZIP 다운로드](https://github.com/sunim87/decky-proton-fsr/releases/download/v0.1.3/Decky-Proton-FSR-v0.1.3.zip)** · [SHA-256 체크섬](https://github.com/sunim87/decky-proton-fsr/releases/download/v0.1.3/Decky-Proton-FSR-v0.1.3.zip.sha256) · [전체 변경 내역](https://github.com/sunim87/decky-proton-fsr/releases/tag/v0.1.3)

| 원하는 작업 | 시작 위치 |
| --- | --- |
| FSR 모델 선택, MAKO·LSFG-VK 설정 | [조합](#combo) |
| OptiScaler 설치, 젠레스 존 제로 DX12 실행 | [옵티](#opti) |
| 최적화 모드 다운로드 및 설치 | [이클립스](#eclipse) |
| FPS·전력·온도 표시와 게임별 단계 저장 | [오버레이](#overlay) |
| 공용 DLL 설치, 게임별 적용 내역 확인 및 복구 | [오른쪽 위 톱니바퀴](#manage) |

## 설치와 업데이트

1. [Decky Loader](https://decky.xyz/)가 설치된 기기에 위의 **Decky-Proton-FSR-v0.1.3.zip**을 저장하세요. ZIP은 압축을 풀지 않습니다. GitHub의 **Source code**는 개발용입니다.
2. Decky 설정에서 **일반 → 개발자 모드**를 켜고 **개발자 → Install Plugin from ZIP File**에서 ZIP을 선택하세요.
3. 빠른 접근 메뉴에서 **Decky Proton FSR**을 엽니다. 상단에는 네 개의 탭이 있고, 제목 오른쪽 **톱니바퀴**를 누르면 관리 화면이 열립니다.

> **v0.1.3 업데이트 안내** — 이클립스 이어받기, 캐시 공간 계산, 중복 다운로드 방지와 Steam 계정 변경 시 시작 옵션 보호를 개선했습니다. 진행 중인 다운로드를 완료하거나 일시정지한 뒤 설치하세요. 기존 설정과 복구 백업은 유지하세요.

<!-- screenshots:start -->
## 화면 미리보기

v0.1.2의 모의 Steam·Decky 환경에서 촬영한 예시입니다. 이미지를 누르면 원본 크기로 볼 수 있습니다.

| 조합 · FSR과 MAKO | 이클립스 · 다운로드 | 오버레이 · CPU 표시 |
| :---: | :---: | :---: |
| ![스텔라 블레이드에 INT8 Lite와 MAKO 적용](docs/screenshots/v0.1.2/mako.png) | ![모드 다운로드 진행률과 일시정지 및 취소](docs/screenshots/v0.1.2/eclipse-transfer.png) | ![오버레이 2단계의 CPU 세부 설정](docs/screenshots/v0.1.2/overlay-cpu.png) |

<details>
<summary><strong>옵티 설치 화면과 게임별 관리 화면 보기</strong></summary>

**옵티**에서 설치 전에 게임에 추가할 시작 옵션을 확인할 수 있습니다.

![OptiScaler 설치 단계에서 MAKO를 선택한 예시](docs/screenshots/v0.1.2/opti-detail.png)

| 모델 선택 | LSFG-VK 자동 적용 감지 | 관리 · 적용한 게임 |
| :---: | :---: | :---: |
| ![모델별 대상 GPU](docs/screenshots/v0.1.2/models.png) | ![자동 적용 게임의 프레임 생성 중복 방지](docs/screenshots/v0.1.2/managed.png) | ![게임별 적용 기록과 공용 DLL 관리](docs/screenshots/v0.1.2/manage.png) |

</details>

<!-- screenshots:end -->
<a id="combo"></a>
## 조합 · FSR과 프레임 생성

### Steam Deck에서 FSR 4.1.2 시작하기

1. **톱니바퀴 → 공용 DLL 설치**를 누르세요. 처음에는 인터넷 연결이 필요합니다. 이미 **설치됨**으로 표시되면 그대로 사용하세요.
2. Steam의 **게임 속성 → 호환**에서 외부 FSR DLL과 모델 선택을 지원하는 Proton을 지정하세요. 플러그인이 호환 도구를 자동으로 변경하지는 않습니다.
3. **조합** 상단에서 게임을 선택하고 **FSR 4.1.2**를 켭니다. Steam Deck에서는 **INT8 Lite**로 시작하세요. 설치한 공용 DLL을 쓰려면 **고급 옵션 → Proton 기본 DLL**을 꺼 두세요.
4. 적용 여부를 확인하려면 **버전 표시**를 켜세요. **게임에 적용**을 누르고 기존 옵션과 변경될 옵션을 비교한 뒤 승인합니다.
5. 게임을 다시 실행하고 그래픽 설정에서 FSR을 켜세요. 게임에 따라 메뉴에 FSR 3으로 표시될 수 있으니 실제 플레이 화면에서 버전 표시를 확인하세요.

지원 빌드의 예로 [Proton-CachyOS 11.0-20261203 SLR](https://github.com/CachyOS/proton-cachyos/releases/tag/cachyos-11.0-20261203-slr), [DWProton 11.0-19](https://github.com/dawn-winery/dwproton-mirror/releases/tag/dwproton-11.0-19), [GE-Proton11-19](https://github.com/GloriousEggroll/proton-ge-custom/releases/tag/GE-Proton11-19)가 있습니다. 실제 지원 여부는 게임과 Proton 빌드에 따라 다릅니다.

### 모델 선택

| 모델 | 선택 기준 | 실행 옵션 값 |
| --- | --- | --- |
| **INT8 Lite** | Steam Deck 권장 경량 모델 · 기본값 | `int8_lite` |
| INT8 RDNA2 | RDNA 2 GPU | `int8_rdna2` |
| INT8 | RDNA 3 GPU | `int8` |
| FP8 | RDNA 4 GPU | `fp8` |
| 자동 | Proton과 DLL에 선택을 맡김 | 모델 변수 생략 |

**자동**을 선택하면 플러그인이 GPU별 모델을 지정하지 않습니다. Lite를 사용하려면 **INT8 Lite**를 직접 선택하세요.

<details>
<summary><strong>고급 옵션과 Steam 시작 명령 예시</strong></summary>

| 설정 | 적용 내용 |
| --- | --- |
| 버전 표시 | `PROTON_FSR4_INDICATOR=1` 추가 |
| Proton 기본 DLL | 공용 DLL 경로 대신 `PROTON_FSR4_UPGRADE=1` 사용. 실제 버전은 Proton 빌드에 따라 다릅니다. |
| FSR4_MODEL 별칭 사용 | `PROTON_FSR4_MODEL` 대신 `FSR4_MODEL` 사용 |
| AMD MLFG 요청 | `PROTON_MLFG_UPGRADE=1` 추가. 지원 게임과 GPU가 필요하며 다른 프레임 생성 도구와 함께 선택할 수 없습니다. |

기본 사용자 계정이 `deck`인 기기에서 공용 DLL, INT8 Lite, 버전 표시를 선택한 예시입니다.

```sh
PROTON_FSR4_UPGRADE=/home/deck/.local/share/decky-fsr/4.1.2/amdxcffx64.dll PROTON_FSR4_MODEL=int8_lite PROTON_FSR4_INDICATOR=1 %command%
```

다른 계정에서는 플러그인 미리보기에 표시된 실제 경로를 사용하세요.

</details>

### 프레임 생성

| 선택 | 사전 준비 | 추가되는 실행기 |
| --- | --- | --- |
| 추가 안 함 | 게임 자체 설정이나 다른 플러그인의 자동 적용을 사용할 때 | 없음 |
| MAKO | [MAKO](https://github.com/eugeniosegala/MAKO/releases)에서 렌더러 설치 | `/home/deck/.local/bin/mako-run` |
| LSFG-VK | [Decky LSFG-VK](https://github.com/xXJSONDeruloXx/decky-lsfg-vk/releases)에서 실행기, Vulkan 레이어, Lossless Scaling DLL 설정 | `~/.lsfg` |

배율과 화질은 각 플러그인에서 설정하세요. MAKO만 사용하는 기기에서는 옵티에서도 MAKO를 선택할 수 있습니다.

**LSFG-VK 자동 적용**이 보이면 해당 게임이 Decky LSFG-VK에 등록돼 있습니다. 중복 실행을 막기 위해 MAKO·LSFG-VK 선택이 잠기고 AMD MLFG도 제외됩니다. 다른 도구를 쓰려면 Decky LSFG-VK에서 자동 적용을 해제하고 이 플러그인의 **시작 옵션 다시 읽기**를 누르세요. 등록 표시만으로 실제 프레임 생성 작동 여부를 판단할 수는 없습니다.

### 복사와 직접 적용의 차이

- **복사**는 미리보기의 문자열을 클립보드에 저장합니다. **조합만**은 선택한 항목만, **기존 포함**은 현재 시작 옵션과 합친 결과를 보여 줍니다. 직접 붙여 넣은 옵션은 Steam에서 직접 복원하세요.
- **게임에 적용**은 원본을 백업하고 Steam에 저장한 뒤 값을 다시 읽습니다. 조합, 옵티, 이클립스를 함께 사용하면 다른 탭의 설정을 유지하면서 선택한 항목을 병합합니다.
- 수동으로 편집한 값이나 복잡한 셸 명령을 안전하게 병합할 수 없으면 자동 변경을 중단합니다. 기존 시작 옵션을 따로 보관한 뒤 변경할 부분을 확인하세요.

<a id="opti"></a>
## 옵티 · OptiScaler

1. 게임을 완전히 종료하고 **옵티 → 게임 목록**에서 게임을 선택합니다. **호환성**에서 게임별 주의 사항을 먼저 읽으세요.
2. 게임 실행 파일이 있는 폴더와 설치할 DLL 이름을 확인합니다. 권장 위치가 실제 설치 위치와 다르면 **전체 설정**에서 수동으로 지정하세요.
3. **Steam 시작 옵션 설정**을 켜면 `SteamDeck=0`과 필요한 DLL 규칙을 기존 명령에 병합합니다. 필요하면 이 단계에서 MAKO 또는 LSFG-VK를 선택하세요.
4. **이 게임의 위키 권장 설정 사용** 여부를 정하고 미리보기를 확인한 다음 **OptiScaler 설치**를 누릅니다.
5. 게임을 실행하고 호환성 안내에 맞는 업스케일러를 켭니다. 실제 플레이 화면에서 기본 단축키 **Insert**로 OptiScaler를 열어 입력 방식, 활성 모델과 해상도를 확인하세요.

> 온라인 게임은 모드나 외부 DLL 사용에 따른 계정 제재 위험이 있습니다. 설치 전에 게임 운영 정책과 호환성 안내를 확인하세요.

### 젠레스 존 제로 · Steam판

먼저 HoYoPlay에서 게임 본체 설치와 업데이트를 완료하세요. 자동 설치는 `games/ZenlessZoneZero Game/ZenlessZoneZero.exe`를 확인한 뒤 본체 폴더에 `d3d12.dll`을 설치합니다.

**Steam 시작 옵션 설정**을 켜면 런처를 건너뛰고 게임 본체에 `-use-d3d12`를 전달합니다. DXVK 설정은 환경 변수로 전달하므로 기존 `dxvk.conf` 파일을 수정할 필요가 없습니다.

게임 안에서 **FSR**을 켠 뒤 필드에서 **Insert**를 누르세요. Steam Deck에서 확인한 조합은 `Input: FFX-DX12`, `FSR 4.1.2`, `Active: INT8 Lite`입니다. 메뉴만 열리고 입력이나 활성 모델이 나타나지 않으면 실제 플레이에 진입했는지 확인하세요. 게임 업데이트가 필요하면 런처를 다시 이용하세요.

<a id="eclipse"></a>
## 이클립스 · 최적화 모드

1. **게임 및 배포 목록 새로고침**을 누르고 **지원** 목록에서 게임을 선택하세요.
2. 현재 Steam 빌드와 모드 지원 버전을 비교하세요. **빌드 다름**이 표시되면 업데이트된 게임과 호환되는지 먼저 확인하세요.
3. **모드 다운로드**로 파일만 받아 두거나 **모드 다운로드 및 설치**로 바로 설치합니다. 이미 받은 파일은 검증한 뒤 **모드 설치**를 선택할 수 있습니다.
4. 게임을 완전히 종료한 상태에서 설치하고, 원래 상태로 돌아가려면 같은 게임에서 **원상 복구**를 누르세요.

**다른 게임도 함께 받으려면** 목록으로 돌아가 다음 게임을 선택하세요. 서로 다른 게임을 최대 3개까지 동시에 받을 수 있습니다. 같은 게임이나 같은 파일은 중복 다운로드할 수 없습니다.

- **일시정지**하면 받은 조각을 보존합니다. **취소**하면 해당 다운로드의 조각을 삭제합니다.
- 서버가 구간 요청을 지원하면 파일당 최대 6개 연결을 사용합니다. 완료 파일은 SHA-256을 검사합니다.
- 설치 규칙은 [Decky Proton FSR의 recipes.json](eclipse_mod/recipes.json)에서 갱신합니다. [SteamDeckBase](https://steamdeckbase.org/optimization)에서 모드 목록을 읽고 실제 파일은 배포처에서 받습니다.
- 독립형 Decky Eclipse가 설치돼 있으면 통합 탭이 잠깁니다. 전환할 때 기존 설정과 `backups` 폴더를 보존하세요.

<a id="overlay"></a>
## 오버레이 · 성능 표시

1. **오버레이 → 내장 오버레이 켜기**를 누르고 표시 단계 1~4를 선택하세요. 0단계는 기본적으로 숨김입니다.
2. **프리셋 → Steam 기본 프리셋 사용**을 끄면 세부 항목을 편집할 수 있습니다.
3. **L1·R1**으로 14개 편집 항목을 넘기거나 가운데 항목 이름을 눌러 바로 이동하세요. **세부 설정 열기**에서 표시 내용, 색상과 배치를 조정합니다.
4. 게임이 실행 중일 때 **이 게임에 단계 저장**을 켜고 원하는 단계를 고르세요.

게임별로 저장되는 값은 **단계 번호**입니다. 같은 단계를 쓰는 게임은 표시 항목과 배치를 공유합니다. 게임마다 다른 구성이 필요하면 서로 다른 단계를 할당하세요. [오버레이 상세 안내](OVERLAY.md#표시-단계와-게임별-저장)

<a id="manage"></a>
## 관리 · 게임별 복구와 공용 DLL

오른쪽 위 **톱니바퀴 → 적용한 게임**에서 게임을 선택하세요. 적용 기록이 있는 항목만 표시됩니다. 게임을 종료한 뒤 복구할 항목과 변경될 값을 확인하세요.

| 되돌릴 항목 | 선택할 메뉴 |
| --- | --- |
| 조합에서 추가한 실행 명령 | **시작 옵션 원상 복구** |
| OptiScaler 파일과 설정 | **제거 및 백업 복원 화면 열기** |
| 이클립스 파일과 관련 시작 옵션 | **이클립스 원상 복구** |
| 게임별 오버레이 단계 | **전역 설정으로 복구** |

**공용 DLL은 여러 게임이 함께 사용합니다.** 게임 한 개의 설정만 되돌리려면 위 표의 게임별 복구를 사용하세요. 공용 DLL 설치·삭제는 관리 첫 화면에만 있습니다.

### 플러그인을 제거하기 전에

1. **관리 → 이 DLL을 사용한 게임**에서 적용 기록을 확인하세요. 다른 계정에서 설정했거나 직접 붙여 넣은 명령은 별도로 확인하세요.
2. 게임별 시작 옵션과 설치 파일을 먼저 복구합니다. 오버레이는 **내장 오버레이 끄기**로 원래 표시 설정을 복원하세요.
3. 공용 DLL이 더 이상 필요하지 않으면 **관리 → 공용 DLL 삭제**를 선택하세요. 설치 기록과 해시가 일치하는 파일만 삭제합니다.
4. 마지막으로 Decky 설정에서 플러그인을 제거하세요.

> Steam 시작 옵션 백업은 기기의 Steam UI 로컬 저장소에 계정과 게임별로 보관됩니다. 복구를 마치기 전에 저장소나 모드 백업 폴더를 지우지 마세요. 실행 명령에 인증 정보가 있다면 백업이나 화면을 공유하지 마세요.

## 문제 해결

| 증상 | 확인할 내용 |
| --- | --- |
| 시작 옵션을 적용했는데 이전 값이 보임 | **시작 옵션 다시 읽기**를 누르세요. Steam의 실시간 값과 파일이 다를 때는 게임 속성에서 현재 옵션을 대조하세요. |
| FSR 버전이 보이지 않음 | 호환 도구와 공용 DLL 상태를 확인하고 **버전 표시**를 켠 뒤 다시 적용하세요. 게임을 재실행하고 게임 내 FSR을 켜세요. |
| MAKO·LSFG-VK를 선택할 수 없음 | 자동 적용 등록 여부와 각 도구의 설치 상태를 확인하세요. LSFG-VK의 DLL 경로나 프로필을 읽지 못하면 래퍼 적용이 중단됩니다. |
| 옵티와 이클립스가 같은 파일을 사용함 | 관리에서 기존 적용 내역을 확인하고 충돌하는 항목을 먼저 복구하세요. 파일을 직접 덮어쓰지 마세요. |
| 모드는 설치됐지만 시작 옵션이 복구 대기 중임 | 게임 저장 장치를 연결하고 적용한 Steam 계정으로 돌아가 해당 게임의 복구 재시도 버튼을 누르세요. |
| 오버레이 세부 설정이 보이지 않음 | Steam 기본 프리셋 사용을 끄세요. 0단계를 편집할 때는 **HUD 숨기기**도 확인하세요. |

<details>
<summary><strong>공용 DLL 출처와 무결성 검사</strong></summary>

공용 DLL 설치 시 [AMD 드라이버](https://www.amd.com/en/resources/support-articles/release-notes/RN-RAD-WIN-26-10-1.html)에서 필요한 구간만 다운로드합니다. 다운로드는 약 42.8 MiB, 설치 후 파일은 약 81.7 MiB입니다. 압축 데이터와 추출한 DLL의 SHA-256을 각각 확인합니다.

[AMD 소프트웨어 사용 조건](https://www.amd.com/en/legal/eula/amd-software-eula.html) · [구성 요소와 라이선스](THIRD_PARTY.md)

공용 DLL SHA-256 · `c33a287f3048bf02311cae430b6a977500b94ca7b315cd7bff751e6b03e483e3`

</details>

## 빌드와 검증

소스 폴더에서 Node.js 22 이상, npm, Python 3.11 이상으로 실행합니다.

```sh
npm ci
npm run verify
```

`npm run package`는 빌드와 자동 테스트를 실행하고 `dist/`에 설치 ZIP과 SHA-256 체크섬을 만듭니다. 기본 검사는 모의 다운로드를 사용합니다. 실제 다운로드와 임시 폴더에서의 설치·삭제까지 확인하려면 빌드 후 `python scripts/package_plugin.py --live`를 실행하세요.

`npm run verify`는 패키지를 만든 뒤 로컬 Chrome 또는 Chromium으로 모의 Steam 및 Decky 화면과 동작을 점검합니다. 화면에서 생성한 오버레이 설정을 설치 ZIP에 포함된 백엔드에 전달해 5단계 설정 저장과 복원도 확인합니다. 필요하면 브라우저 경로를 `CHROME_PATH`로 지정합니다. 게임별 성능, 모든 GPU에서의 모델 실행, 실제 기기에서의 플러그인 로딩은 이 테스트 범위에 포함되지 않습니다.
