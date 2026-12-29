# v0.0.12 위키 재검증 및 갱신

[English](wiki-update-0.0.12.md) · **한국어**

v0.0.11을 기반으로 2026-10-30에 공식 위키를 다시 대조했습니다. SDK 2.4 시험 기능은 포함하지 않습니다.

## 목록과 설정

- 공식 위키 신규 게임: Rivage.
- 기존 표 파서가 마지막 `|` 없는 행에서 빠뜨리던 6개 게임을 복구했습니다: Dawn Break Demo, Directorate Novitiate Demo, Pacific Drive, Rune Factory Guardians of Azuma, The Elder Scrolls V: Skyrim Special Edition, Zenless Zone Zero.
- 총 717개 목록 항목(서로 다른 제목 716개; Smalland는 일반/모드 표에 중복), 상세 페이지 198개를 내장했습니다. 위키 페이지 상단의 수동 합계 대신 실제 표 행을 직접 대조했습니다.
- 기존 18개 목록 항목 변경을 반영했습니다. 이 중 11개 게임의 OptiPatcher 지원 표시가 추가됐습니다. 입력 방식·충돌 안내·링크 변경도 반영했습니다.
- OptiPatcher v0.42 rolling, 커밋 c128807da994857e52721c5fc4fa8ff6fd02e708(2026-10-27)을 동봉했습니다. 새 게임과 FF14, MechWarrior 5 및 Nixxes 지원이 들어 있는 공식 배포 파일을 SHA-256으로 고정했습니다.
- OptiScaler 본체와 기본 FSR/REFramework 바이너리는 v0.0.11과 같습니다. OptiPatcher만 갱신했습니다.

## 적용 오류 방지

- Rune Factory의 미검증 `EnableFsr3Inputs=true` 실험을 자동 적용하지 않으며, 목록의 필수 `EnableFsr3Inputs=false`를 적용합니다.
- Zenless Zone Zero의 Windows 전용 `Dxgi=true`를 SteamOS에 적용하지 않습니다. Linux용 dxvk.conf와 런처 명령은 수동 작업으로 표시합니다.
- FF14의 특정 시작 충돌에 대한 `FsrAgilitySDKUpgrade=true`와 Skyrim의 선택적 모드용 `OverlayMenu=false`는 조건부 안내로 남깁니다.
- Directorate의 입력별 프레임 생성 선택지를 임의로 합치지 않습니다. SPRAWL/Skyrim 등의 외부 DLL 복사도 완료한 것처럼 표시하지 않습니다.
- 오래된 게임 상세 캐시가 새 내장 페이지보다 우선하던 문제를 수정했습니다. 더 최신인 온라인 캐시는 유지합니다.

## 사용과 제한

플러그인을 업데이트하면 새 목록과 설치 계획을 사용합니다. 기존 게임의 DLL과 INI를 일괄 수정하지 않습니다. 해당 게임의 위키 권장 설정 적용/재설치 동작을 실행해야 실제 게임 파일이 갱신됩니다. 실행 전 게임을 종료하세요. 외부 모드·DXVK 파일·런처 수정 등 보고서에 남은 수동 단계는 사용자가 확인해야 합니다.

현재 SDK 2.4 시험판을 게임에 적용해 두었다면, **시험판 플러그인의 ‘SDK 2.4 적용 전 상태로 복원’을 먼저 실행**한 뒤 이 버전을 설치하세요. 이 버전은 시험판 SDK의 일부 DLL만 덮어쓰지 않도록 차단합니다. 이번 작업에서 스팀덱 설치나 게임 설정 변경은 수행하지 않았습니다.

이번 검증은 위키 문구, 파일 출처와 정적 설치 계획·플러그인 로직에 대한 검사입니다. 실제 게임 실행, Steam Deck 성능, 끊김 해결을 검증한 것은 아닙니다. 조건부·수동 항목이 있는 91개 항목은 전체 보고서의 unresolved와 warnings를 확인하세요.

## 완료한 검사

- 위키 회귀 검사 23개, 관련 백엔드 검사 144개 통과
- 한국어 UI 14개, 설치·시작 옵션 UI 8개 통과
- TypeScript 타입 검사 및 Rollup 빌드 통과
- 실제 게임 실행 검증은 미포함
