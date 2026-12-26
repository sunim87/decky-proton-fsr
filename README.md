# Decky Proton FSR

스팀덱의 빠른 접근 메뉴에서 **FSR 4.1.2**, **프레임 생성**, **OptiScaler**, **이클립스**, **성능 오버레이**를 설정하는 한국어 Decky 플러그인입니다. 기본 업스케일러 모델은 **INT8 Lite**입니다. MAKO나 LSFG-VK를 함께 선택해 시작 옵션을 복사하거나 게임에 바로 적용할 수 있습니다.

**[v0.1.2 설치 ZIP 다운로드](https://github.com/sunim87/decky-proton-fsr/releases/download/v0.1.2/Decky-Proton-FSR-v0.1.2.zip)** · [변경 사항과 체크섬](https://github.com/sunim87/decky-proton-fsr/releases/tag/v0.1.2) · [오버레이 사용법](OVERLAY.md)

## v0.1.2의 주요 변경 사항

[v0.1.1 이후 전체 변경 내역](https://github.com/sunim87/decky-proton-fsr/releases/tag/v0.1.2)

기존 v0.1.2에서 이클립스 다운로드를 진행 중이면 완료하거나 일시정지한 뒤 교체하세요. 게임별 복구 백업은 유지하세요.

- **조합**에서 FSR과 프레임 생성 옵션을 설정합니다. 옵티와 이클립스를 함께 사용하면 기존 시작 옵션과 병합하고, 복구할 때 다른 탭의 설정을 유지합니다.
- **옵티**에서 OptiScaler를 설치하고 게임별 위키 권장 설정을 적용합니다. Steam판 젠레스 존 제로는 게임 본체 설치 후 시작 옵션 설정을 켜면 런처를 건너뛰고 DX12로 실행됩니다. 게임 그래픽 설정에서 FSR을 켜고 플레이 화면에서 Insert를 눌러 활성 모델을 확인하세요. 업데이트가 필요하면 런처를 이용하세요. 온라인 게임에서는 모드 사용에 따른 제재 위험을 확인하세요.
- **이클립스**에서 여러 게임의 모드를 동시에 다운로드하고 설치·복구합니다. 새로고침하면 [이 저장소의 설치 규칙](eclipse_mod/recipes.json)과 [배포처의 모드 목록](https://steamdeckbase.org/optimization)을 읽습니다. 모드 파일은 배포처에서 내려받습니다.
- **오버레이**에서 Steam 성능 표시 단계를 게임별로 설정합니다. L1·R1으로 편집 항목을 전환합니다.
- **관리**는 오른쪽 위 톱니바퀴에서 엽니다. 적용한 게임을 선택하면 항목별 적용 내역과 복구 옵션을 확인할 수 있습니다. 공용 DLL은 관리 첫 화면에서 설치하거나 삭제합니다.

<!-- screenshots:start -->
## 주요 기능

텍스트 윤곽선 색상은 스팀덱 OLED에서 촬영했습니다. 나머지는 모의 Steam·Decky 환경의 예시입니다. 이전 버전 화면은 현재 탭 배치와 다를 수 있습니다. 이미지를 누르면 원본 크기로 볼 수 있습니다.

<table>
  <tr>
    <th width="33%">게임별 표시 단계</th>
    <th width="33%">L1·R1으로 항목 편집</th>
    <th width="33%">텍스트 윤곽선 색상</th>
  </tr>
  <tr>
    <td valign="top"><a href="docs/screenshots/overlay-profile.png?raw=true"><img src="docs/screenshots/overlay-profile.png" alt="실행 중인 게임의 성능 오버레이를 2단계로 저장하는 화면"></a></td>
    <td valign="top"><a href="docs/screenshots/overlay-cpu.png?raw=true"><img src="docs/screenshots/overlay-cpu.png" alt="14개 편집 항목 중 CPU 전력과 온도 표시를 설정하는 화면"></a></td>
    <td valign="top"><a href="docs/screenshots/overlay-color.png?raw=true"><img src="docs/screenshots/overlay-color.png" alt="SteamOS 3.9.10에서 텍스트 윤곽선 색상과 채도, 명도를 조절하는 화면"></a></td>
  </tr>
</table>

<table>
  <tr>
    <th width="33%">FSR 4.1.2와 MAKO 조합</th>
    <th width="33%">게임 검색과 선택</th>
  </tr>
  <tr>
    <td valign="top"><a href="docs/screenshots/fsr-mako.png?raw=true"><img src="docs/screenshots/fsr-mako.png" alt="스텔라 블레이드에서 INT8 Lite와 MAKO를 선택하고 시작 옵션을 복사하거나 게임에 적용하는 화면"></a></td>
    <td valign="top"><a href="docs/screenshots/games.png?raw=true"><img src="docs/screenshots/games.png" alt="게임 이름과 앱 ID 검색창, 백업 필터, 실행 중인 게임 표시"></a></td>
  </tr>
</table>

<details>
<summary><strong>업스케일러 모델과 FSR·LSFG-VK 설정 보기</strong></summary>

<table>
  <tr>
    <th width="33%">GPU별 모델 선택</th>
    <th width="33%">FSR 고급 옵션</th>
    <th width="33%">LSFG-VK 직접 설정</th>
  </tr>
  <tr>
    <td valign="top"><a href="docs/screenshots/fsr-models.png?raw=true"><img src="docs/screenshots/fsr-models.png" alt="INT8 Lite, INT8 RDNA2, INT8, FP8의 대상 GPU와 자동 선택 안내"></a></td>
    <td valign="top"><a href="docs/screenshots/fsr-advanced.png?raw=true"><img src="docs/screenshots/fsr-advanced.png" alt="버전 표시, Proton 기본 DLL, FSR4_MODEL 별칭과 AMD MLFG 설정"></a></td>
    <td valign="top"><a href="docs/screenshots/lsfg-settings.png?raw=true"><img src="docs/screenshots/lsfg-settings.png" alt="LSFG-VK 2.0의 프레임 배율, 플로 스케일, 성능 모드와 Gamescope WSI 설정"></a></td>
  </tr>
</table>

</details>

<details>
<summary><strong>LSFG-VK 자동 적용 감지와 시작 옵션 비교·복원 보기</strong></summary>

<table>
  <tr>
    <th width="33%">프레임 생성 중복 방지</th>
    <th width="33%">적용 전 시작 옵션 비교</th>
    <th width="33%">원래 시작 옵션 복원</th>
  </tr>
  <tr>
    <td valign="top"><a href="docs/screenshots/lsfg-auto.png?raw=true"><img src="docs/screenshots/lsfg-auto.png" alt="귀무자의 LSFG-VK 자동 적용을 감지해 MAKO와 LSFG 선택을 잠근 화면"></a></td>
    <td valign="top"><a href="docs/screenshots/compare-options.png?raw=true"><img src="docs/screenshots/compare-options.png" alt="기존 환경 변수와 게임 인자를 유지한 채 FSR과 MAKO를 추가할 때의 변경 내역"></a></td>
    <td valign="top"><a href="docs/screenshots/restore-options.png?raw=true"><img src="docs/screenshots/restore-options.png" alt="현재 시작 옵션과 백업한 원본을 비교하는 복원 확인 창"></a></td>
  </tr>
</table>

</details>
<!-- screenshots:end -->

## 설치와 첫 실행

1. [Decky Loader](https://decky.xyz/)를 설치한 스팀덱에 [Decky-Proton-FSR-v0.1.2.zip](https://github.com/sunim87/decky-proton-fsr/releases/download/v0.1.2/Decky-Proton-FSR-v0.1.2.zip)을 저장합니다. 압축은 그대로 두세요. GitHub의 `Source code` 파일은 개발용입니다.
2. Decky 설정 → 일반에서 개발자 모드를 켠 뒤 개발자 → **Install Plugin from ZIP File**에서 ZIP을 선택합니다.
3. 성능 표시만 사용하려면 **오버레이 → 내장 오버레이 켜기**를 누른 뒤 [표시 단계를 설정](OVERLAY.md)하면 됩니다. FSR 4.1.2도 사용하려면 **관리 → 공용 DLL 설치**를 누르세요. 인터넷 연결이 필요하며, 기존 DLL이 정상으로 표시되면 다시 설치할 필요가 없습니다.
4. Steam 게임 속성 → 호환에서 [Proton-CachyOS 11.0-20261203 SLR](https://github.com/CachyOS/proton-cachyos/releases/tag/cachyos-11.0-20261203-slr), [DWProton 11.0-19](https://github.com/dawn-winery/dwproton-mirror/releases/tag/dwproton-11.0-19), [GE-Proton11-19](https://github.com/GloriousEggroll/proton-ge-custom/releases/tag/GE-Proton11-19) 등 DLL 경로와 모델 선택을 지원하는 빌드를 선택합니다. 플러그인은 호환 도구를 자동 변경하지 않습니다.
5. **조합 → 게임 선택**에서 설치한 게임을 고릅니다. 실행 중인 게임이나 열어 둔 라이브러리 상세 화면을 인식하면 우선 선택합니다. **조합**에서 원하는 항목을 켜고 **게임에 적용**을 누릅니다. 현재 옵션과 바뀔 옵션을 비교한 뒤 승인합니다.
6. 게임에서 FSR을 켭니다. 시작 옵션은 다음 실행부터 반영됩니다. 검은 신화 오공은 화질에서 FSR4를 고르고 저장한 뒤 재실행해야 합니다. 스텔라 블레이드는 FSR 3으로 표시될 수 있습니다. 버전 표시를 켜고 실제 플레이 화면에서 `FSR4L-i8 Upscale 4.1.2`를 확인하세요.

### 공용 DLL과 기존 설정

Proton용 공용 DLL은 별도로 설치합니다. 공용 DLL 설치를 누르면 SteamOS의 `/usr/bin/python3`로 [AMD 드라이버](https://www.amd.com/en/resources/support-articles/release-notes/RN-RAD-WIN-26-10-1.html)에서 필요한 구간만 받습니다. 다운로드는 약 42.8 MiB, 설치 후 파일은 약 81.7 MiB입니다. 압축 데이터와 추출한 DLL의 SHA-256을 각각 확인합니다. 오류가 나면 임시 파일을 버립니다. 설치 전 [AMD 소프트웨어 사용 조건](https://www.amd.com/en/legal/eula/amd-software-eula.html)을 확인하세요.

기존 `Decky FSR`을 사용 중이면 Decky 설정에서 이전 플러그인만 제거하고 새 ZIP을 설치하세요. 기존 시작 옵션과 백업을 계속 사용할 수 있도록 공용 DLL 경로와 설정 저장 키를 유지합니다. 같은 기기에 정상 설치된 DLL은 다시 받을 필요가 없습니다.

## Proton 호환성

**GE-Proton에서 INT8 Lite 사용하기** · [11-16부터 모델 선택을 지원합니다](https://github.com/GloriousEggroll/proton-ge-custom/releases/tag/GE-Proton11-16). [11-18에는 빌드 오류가 있어](https://github.com/GloriousEggroll/proton-ge-custom/releases/tag/GE-Proton11-18) [11-19](https://github.com/GloriousEggroll/proton-ge-custom/releases/tag/GE-Proton11-19)를 권장합니다. Steam에서 게임별 호환 도구를 지정하고, **조합 → 고급 옵션 → Proton 기본 DLL**을 꺼 두면 플러그인이 설치한 [공용 DLL 경로와 모델](https://github.com/GloriousEggroll/proton-ge-custom/blob/GE-Proton11-19/README.md#enabling-fsr-4)이 시작 옵션에 들어갑니다.

특정 폴더에 접근할 수 없으면 해당 항목만 건너뛰고 다른 Proton과 MAKO·LSFG-VK의 감지를 계속합니다. 미감지 항목은 설치 경로와 읽기 권한을 확인하세요.

## 조합과 복사

- **복사**는 명령 미리보기에 보이는 문자열을 복사합니다. 기본은 선택한 항목만 포함한 조합입니다. 게임을 고르고 기존 명령이 추가될 경우 **기존 포함**으로 전환해 합친 전체 문자열을 복사할 수도 있습니다. 복사한 옵션은 게임 속성 → 일반 → 시작 옵션에 붙여 넣습니다.
- **게임에 적용**은 원래 환경 변수, MangoHud·Gamescope 등의 래퍼와 게임 인자를 유지하고 선택한 항목의 기존 값을 교체합니다. 예를 들어 `-dx12`만 있으면 `%command%` 뒤에 둡니다. LSFG-VK 자동 적용 프로필이 없는 게임에서 **추가 안 함**은 기존 래퍼를 유지합니다. FSR을 끄면 MAKO나 LSFG만 추가할 수 있습니다.
- 첫 적용 전 원본을 백업합니다. 재조합 시 같은 원본에서 다시 구성합니다. 저장 직전에 현재 옵션을 다시 읽고 저장 뒤에도 값을 확인합니다. Steam 설정 파일만 읽히면 최근 변경을 보호하기 위해 기존 옵션 병합, 적용과 복원을 중단합니다. **시작 옵션 다시 읽기**로 연결을 재확인하거나 조합만 복사해 Steam 속성에 보이는 현재 옵션과 직접 합치세요.
- 옵션이 따로 바뀌면 덮어쓰지 않습니다. **기존 백업 확인**에서 원본을 확인하세요. 새 상태를 기준으로 쓰려면 기존 백업만 삭제한 뒤 다시 적용합니다. 복잡한 셸 구문, 여러 개의 `%command%`, 별도 런처는 직접 검토 후 복사해 사용하세요.
- 백업에는 기존 시작 옵션 전체가 들어갑니다. 설정과 백업은 이 기기의 Steam UI 로컬 저장소에서 계정과 게임별로 관리됩니다. 계정을 확인할 수 없으면 현재 플러그인 세션으로 범위를 제한합니다. Steam UI 저장소를 지우면 백업도 사라질 수 있습니다. 인증정보가 포함된 옵션은 저장하거나 공유하지 마세요.

## FSR

기본 사용자 이름이 deck인 경우의 예시입니다. 실제 경로는 Decky가 알려 준 사용자 홈으로 만듭니다.

```sh
PROTON_FSR4_UPGRADE=/home/deck/.local/share/decky-fsr/4.1.2/amdxcffx64.dll PROTON_FSR4_MODEL=int8_lite PROTON_FSR4_INDICATOR=1 %command%
```

| 항목 | 동작 |
| --- | --- |
| INT8 Lite | 스팀덱에 권장하는 경량 모델입니다. |
| INT8 RDNA2 | RDNA 2 GPU용입니다. |
| INT8 | RDNA 3 GPU용입니다. |
| FP8 | RDNA 4 GPU용입니다. |
| 자동 | 모델 변수를 생략하고 Proton과 DLL에 선택을 맡깁니다. Lite가 선택된다는 보장은 없습니다. |
| 버전 표시 | FSR이 켜진 상태에서 `PROTON_FSR4_INDICATOR=1`을 추가합니다. 표시를 끄면 이 옵션을 생략합니다. 변경 후 게임에 다시 적용하고 재실행하세요. |
| 고급 → Proton 기본 DLL | `PROTON_FSR4_UPGRADE=1`로 Proton의 기본 DLL을 선택합니다. 4.1.2 내장 커스텀 빌드에 유용합니다. 일반 빌드에서 4.1.2를 확실히 지정하려면 끄고 공용 DLL을 설치하세요. |
| 고급 → 별칭 | `PROTON_FSR4_MODEL` 대신 `FSR4_MODEL`을 사용합니다. |
| 고급 → AMD MLFG | `PROTON_MLFG_UPGRADE=1`을 요청합니다. GPU와 게임 지원이 필요하며 MAKO·LSFG 선택 시 꺼집니다. |

스팀덱에서는 Lite 또는 RDNA2 모델을 권장합니다. 지원 게임에서만 업그레이드가 작동합니다. 기존 `PROTON_USE_OPTISCALER`나 `PROTONFIXES_DISABLE_UPSCALERS`가 켜져 있으면 잘못된 DLL 설치나 무효 설정을 피하기 위해 자동 병합하지 않습니다. 별도로 설치한 Decky OptiScaler 자체를 삭제하지 않습니다.

## 프레임 생성

**LSFG-VK 자동 적용** · Decky LSFG-VK에 현재 게임의 앱 ID가 등록되어 있으면 MAKO와 LSFG 버튼을 잠그고, 직접 설정과 AMD MLFG를 추가하지 않습니다. 이 안내는 프로필 등록을 뜻하며 실행 중인 게임의 프레임 생성 여부를 측정하지 않습니다. 다른 도구를 사용하려면 Decky LSFG-VK에서 해당 게임의 자동 적용을 해제한 뒤 **관리 → 새로고침**을 누르세요.

상단에는 **조합 · 옵티 · 이클립스 · 오버레이** 네 탭이 있습니다. **조합** 상단의 게임 이름이나 **게임 선택**을 눌러 목록과 백업 필터를 엽니다. **옵티**에서는 OptiScaler 설치 2단계에서 `SteamDeck=0`과 선택한 실행기를 기존 옵션에 병합합니다.

**이클립스**에서 지원 빌드를 확인하고 게임을 종료한 뒤 최적화 모드를 설치하거나 원상 복구할 수 있습니다. 독립형 Decky Eclipse가 설치되어 있으면 중복 작업을 막기 위해 통합 탭이 잠깁니다. 전환 전 기존 설정 폴더와 backups 폴더를 보존하세요. 독립형 설정 폴더가 남아 있으면 그 안의 복구 기록을 계속 사용합니다. 개별 모드는 설치할 때 다운로드합니다.

게임 선택만으로는 Steam 시작 옵션이 바뀌지 않습니다. 자동 적용 중에는 FSR과 함께 쓸 명령에서 기존 MAKO·LSFG 실행기와 LSFG 직접 설정을 제외합니다. **게임에 적용**의 확인 창에서 변경 항목을 검토하세요. 원본 백업 및 `DISABLE_LSFGVK=1` 같은 명시적 비활성화 옵션은 보존합니다.

- **MAKO**는 [MAKO Decky](https://github.com/eugeniosegala/MAKO/releases/tag/plugin-v5.5.0)의 렌더러를 설치한 뒤 사용합니다. `/home/deck/.local/bin/mako-run %command%`을 사용하며 배율과 품질은 [MAKO 프로필](https://github.com/eugeniosegala/MAKO/blob/plugin-v5.5.0/plugin/docs/CONFIGURATION.md)에서 설정합니다.
- **LSFG**는 [Decky LSFG-VK](https://github.com/xXJSONDeruloXx/decky-lsfg-vk/releases/tag/v0.15.0)에서 게임 프로필을 관리합니다. 해당 게임이 자동 적용 대상으로 등록되어 있으면 `~/.lsfg %command%`을 따로 추가할 필요가 없습니다. LSFG-VK와 필요한 Lossless Scaling 구성 요소를 먼저 설치하세요.
- **LSFG 설치 확인**은 실행 래퍼, Vulkan 레이어와 연결된 라이브러리, 설정 파일에서 지정한 DLL, 게임 프로필을 구분합니다. Decky LSFG 모드에서 래퍼·기본 레이어를 찾지 못하거나 지정한 DLL을 읽을 수 없거나 자동 적용 중이면 게임에 직접 적용하지 않습니다. DLL 경로나 자동 적용 상태를 확인할 수 없으면 LSFG-VK 래퍼 적용을 중단합니다. LSFG-VK가 없는 기기에서도 옵티에서 MAKO를 선택할 수 있습니다. 파일 확인만으로 실행 중 프레임 생성 여부까지 판단할 수는 없습니다.
- **MAKO ↔ LSFG 교체** 시 이전 기기의 `/home/사용자`와 `/var/home/사용자` 아래에서 사용한 표준 실행 경로도 인식합니다. 따옴표와 공백이 포함된 경로를 지원합니다. `%command%` 뒤 게임 인수는 유지하고 래퍼 인수인지 구별하기 어려운 명령은 자동 변경하지 않습니다.
- **LSFG-VK**를 선택하면 `~/.lsfg`만 추가합니다. 배율과 화질은 Decky LSFG-VK에서 설정하세요.
- [MAKO가 외부 LSFG를 비활성화](https://github.com/eugeniosegala/MAKO/blob/main/engine/docs/WSI-ISOLATION.md)하므로 MAKO와 LSFG 중 하나만 선택합니다. 두 플러그인의 자동 설정과 이 플러그인에서 같은 게임의 시작 옵션을 동시에 바꾸지 마세요.

## 복원과 제거

오버레이만 원래대로 돌리려면 **오버레이 → 내장 오버레이 끄기**를 누릅니다. 시작 옵션과 DLL을 정리하려면 다음 순서로 진행하세요.

**관리 → 이 DLL을 사용한 게임**에는 플러그인에 적용 기록이 남은 현재 계정의 설치 게임만 표시됩니다. 직접 붙여 넣은 명령, 다른 계정, 삭제한 게임의 설정도 따로 확인하세요.

1. 게임을 닫고 **조합 → 게임 선택 → 백업 있음**에서 적용했던 게임을 고릅니다. **원래 시작 옵션 복원**을 눌러 원본을 확인합니다. 복사 후 수동으로 붙여 넣은 옵션은 Steam 속성에서 직접 되돌립니다.
2. **관리 → 공용 DLL 삭제**를 누릅니다. 설치한 경로의 파일이 설치 기록과 해시까지 일치할 때만 삭제합니다. 다른 파일, 게임 디렉터리, Proton 설치본과 접두 환경 내 사본은 직접 수정하지 않습니다. 게임별 사본은 Proton이 다음 실행 때 해당 옵션에 따라 관리합니다.
3. 플러그인까지 제거하려면 마지막으로 Decky 설정에서 Decky Proton FSR을 제거합니다.

## 빌드와 검증

소스 폴더에서 Node.js 22 이상, npm, Python 3.11 이상으로 실행합니다.

```sh
npm ci
npm run verify
```

`npm run package`는 빌드와 자동 테스트를 실행하고 `dist/`에 설치 ZIP과 SHA-256 체크섬을 만듭니다. 기본 검사는 모의 다운로드를 사용합니다. 실제 다운로드와 임시 폴더에서의 설치·삭제까지 확인하려면 빌드 후 `python scripts/package_plugin.py --live`를 실행하세요.

`npm run verify`는 패키지를 만든 뒤 로컬 Chrome 또는 Chromium으로 모의 Steam 및 Decky 화면과 동작을 점검합니다. 화면에서 생성한 오버레이 설정을 설치 ZIP에 포함된 백엔드에 전달해 5단계 설정 저장과 복원도 확인합니다. 필요하면 브라우저 경로를 `CHROME_PATH`로 지정합니다. 게임별 성능, 모든 GPU에서의 모델 실행, 실제 기기에서의 플러그인 로딩은 이 테스트 범위에 포함되지 않습니다.

AMD DLL SHA-256 · `c33a287f3048bf02311cae430b6a977500b94ca7b315cd7bff751e6b03e483e3`
