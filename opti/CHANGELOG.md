# Changelog

## 0.0.27 · 2026-12-20

### 게임 목록과 조작
- 게임명, 한글 별칭, Steam 앱 ID 검색과 즐겨찾기 고정, 카드·목록 보기, 저장소별 필터, 이름·최근 플레이·용량 정렬을 추가했습니다.
- 게임 설정에서 돌아오면 검색어와 필터, 선택했던 게임을 유지합니다. D패드로 아래쪽 이동이 안 되거나 목록 끝으로 선택이 튀는 문제를 고쳤습니다.
- 실행 상태와 설치 상태를 구분합니다. DLL 중복이나 누락, 설정 파일 오류가 있으면 ‘점검 필요’로 표시합니다.

### 설정과 프로필
- 게임별 화질·FPS 프로필 A/B를 저장하고 이름을 지정하거나 삭제할 수 있습니다. 복원 전에 두 프로필과 현재 설정의 차이를 비교할 수 있습니다.
- 고급 설정 289개를 한글 이름·INI 키·선택지로 검색할 수 있습니다. ‘변경만 보기’, 항목별 자동값 복원, 섹션 초기화 미리보기도 추가했습니다.
- 탭 이동, 패널 닫기, 게임 시작·종료 때 입력하던 FPS 제한값이 사라지거나 다른 게임에 저장되는 문제를 수정했습니다.
- 여러 설정 파일을 합쳤을 때 다른 모드의 같은 이름 항목이 변경되는 문제를 고쳤습니다. 한글 주석과 원래 인코딩, 줄바꿈을 보존합니다.

### 호환성과 게임별 설정
- 내장 위키가 725개에서 726개 게임으로, 연결된 상세 문서가 204개에서 206개로 늘었습니다. Silver Palace를 추가하고 Infinity Nikki 상세 정보를 복구했습니다.
- 설치하지 않은 게임도 ‘호환성’ 탭에서 권장 DLL, 특수 설치 경로, 필수 구성과 주의사항을 확인할 수 있습니다. 한글 검색어를 등록한 게임은 87개입니다.
- 원작·후속작·리마스터·체험판을 구분하고, 판본이나 설치 위치가 불분명하면 자동 선택을 보류합니다. 특수 경로 12개의 폴더와 필요한 실행 파일을 다시 확인합니다.
- OptiPatcher 0.42의 팬텀 블레이드 제로 Reflex 호환 수정본을 반영했습니다. Need for Speed Unbound와 Wild Hearts의 Linux용 DLL, Palworld와 일부 Unity 게임의 시작 옵션을 조정했습니다.
- Atlas Fallen: Reign Of Sand, Gears of War: Reloaded, EA Sports WRC, Minecraft RTX는 자동 설치를 막고 이유를 표시합니다. 수동 설정은 열 수 있습니다.

### 설치·복원과 Steam 시작 옵션
- 위키 설정만 다시 적용할 때는 DLL을 재설치하지 않습니다. 기존 설정 유지 시 같은 런타임을 재설치해도 INI와 선택한 FSR 4 빌드를 보존합니다.
- 재설치·제거 전에 사용자가 교체한 관리 파일을 확인합니다. 변경이 확인된 파일은 decky-modified-files 폴더에 따로 보관하고, 원본 백업과 설치 기록이 맞지 않으면 변경을 중단합니다.
- 게임 업데이트로 실행 파일이 이동해도 기존 설치 위치와 시작 옵션 백업을 찾도록 개선했습니다. 다른 모드의 DLL, 스크립트, 라이선스 파일도 보호합니다.
- 게임 실행 인수, gamescope와 환경 변수, 다른 DLL 재정의 값을 보존합니다. Steam이 시작 옵션 복원을 거부하면 백업을 남겨 ‘설치 안내’에서 비교하고 다시 복원할 수 있습니다.

### FSR 4와 진단
- FSR 4.1.2 INT8 Lite 표시 전에 실제 DLL과 설정 경로를 확인합니다. RDNA 3·3.5에서 기존 Lite 선택이 풀리는 문제를 수정했습니다.
- 플러그인이 관리하는 SDK 파일 6개를 검사하고 손상 시 확인을 거쳐 복원할 수 있습니다. REFramework와 OptiPatcher의 파일 설치 여부와 로딩 설정을 구분합니다.
- 진단 화면에서 설정과 마지막 실행 로그, 업스케일러 로드·초기화·실패 기록을 구분합니다. 이전 실행의 오류와 프레임 생성 상태가 새 실행에 섞이지 않도록 했습니다.
- 진단 요약은 게임 이름, 경로, 시작 옵션, 로그 원문을 제외하고 복사할 수 있습니다.

## 0.0.26 · 2026-12-14

- 공식 위키 7a0d3d5의 726행에서 내용이 같은 Smalland 행 하나를 제외하고 게임 725개와 상세 문서 204개를 반영했습니다. Horizon Zero Dawn 원작과 리마스터의 자동 선택을 구분했습니다.
- Slitterhead에 FSR3 입력용 OptiPatcher를 지정하고 Dawn of War IV의 DLSS 스푸핑을 설정했습니다. Guns of Eschaton 정식 명칭과 Darktide의 FSR3.1 표기를 반영했습니다.
- Path of Exile 2의 세 가지 입력과 XeFG·HUDFix 조건, 명일방주 엔드필드의 Nvngx FG 파일 백업·교체 조건을 안내합니다. Doom The Dark Ages의 프레임 생성 비권장 문구를 올바르게 처리합니다.
- 레드 데드 리뎀션 2는 DX12 기본 설정을 유지합니다. Windows에서 보고된 시작 오류의 조건부 해결책을 표시합니다.
- 공식 OptiPatcher 0.42 f012ad9를 동봉하고 설치·업데이트·해제 시 파일 소유권과 백업을 확인합니다. 기존 수동 설치 파일을 보존하고 설정 초기화 시 관리 중인 ASI 로딩을 유지합니다.
- OptiScaler 0.9.5와 SDK 2.4, FSR 4.1.2 INT8 Lite 기본값을 유지합니다. 게임에 설치한 FSR DLL 및 압축 해제 캐시 검증을 강화하고 손상된 설치 기록이 있을 때 제거를 중단합니다.
- 34개 섹션의 289개 설정을 대조해 라이브러리 경로 15개를 다시 표시합니다. GPU 제조사 ID와 프레임 시간 입력 값을 공식 코드에 맞췄습니다.
- 위키 설정 저장 실패가 성공으로 표시되는 문제를 수정했습니다. INI의 주석과 줄바꿈을 보존하고, Steam 실행 옵션을 병합할 때 기존 인자와 다른 DLL 설정을 유지합니다.
- GitHub 개발 브랜치 c8603e5의 변경사항을 검토했습니다. v10 전용 기능과 실시간 제어 ASI는 안정판 패키지에서 제외합니다.

## 0.0.24 · 2026-12-09

- OptiScaler 위키 0014103의 호환성 항목 724개와 상세 문서 203개를 반영했습니다.
- Rayman Legends Retold의 FSR 입력 비활성화와 DXGI 스푸핑 해제를 반영하고, Satisfactory에 DX12 시작 옵션을 연결했습니다.
- 레드 데드 리뎀션 2의 기본 DX12 설치에서 Vulkan의 OptiPatcher 절차를 분리했습니다. 연운의 외부 ASI 및 NieR Automata의 필수 모드는 설치 화면에 안내합니다.
- 공식 GitHub 개발 브랜치 a50c3d8의 변경사항을 대조했습니다. 개발판의 코드 수정은 안정판 0.9.5 DLL에 포함되지 않습니다.


## 0.0.23 최종판 · 2026-11-28

- 게임 목록 복귀 시 선택한 게임 행의 포커스를 복원하고 설정 탭의 D패드 탐색을 개선했습니다.
- 위키 지정 설치 경로 12개를 적용했습니다. 기존 설치를 제거한 뒤 자동 재설치할 때 위키 경로를 우선하며, 다른 폴더에 설치가 남아 있으면 올바른 경로를 안내합니다.

- 공식 위키 723개 항목·201개 상세 페이지와 공식 OptiScaler 0.9.5 Quirks 및 최신 개발 브랜치 GameConfigs를 대조했습니다.
- 위키 목록 계층을 보존해 조건부 설정이 다른 항목에 영향을 주는 문제를 수정했습니다. Avowed·Banishers는 Engine.ini 작업 없이 충돌하는 입력을 다시 켜지 않습니다.
- Frostpunk 2·Liminalcore의 옛 입력 옵션을 현재 키로 적용합니다. GTX 전용 FF7 Rebirth 옵션은 수동 확인으로 안내합니다.
- 007 First Light·Space Engineers 2 등의 누락된 설정을 반영합니다. 검은 신화 오공의 표 형식 오류를 복구해 FG 입력을 읽습니다.
- REFramework 게임은 OptiScaler Insert·REFramework Home 배정을 유지합니다.
- 위키의 알려진 문제·FG 입력·설치 안내 필드 표시를 수정하고, 수동 확인할 설정을 기본 설치 화면에 표시합니다.


## 0.0.22 · 2026-11-28

- 공식 위키 12eac118의 게임 목록 723개와 상세 페이지 201개를 반영했습니다. NieR Automata 및 최신 귀무자·몬스터 헌터 와일즈·프라그마타 등의 안내를 갱신했습니다.
- 팬텀 블레이드 제로, 위쳐 3, DCS World, Bus Simulator 21, Empire of the Ants, Marvel’s Midnight Suns, Zenless Zone Zero의 위키 지정 설치 폴더에 실행 파일이 있으면 해당 경로를 우선합니다.
- 기존 설치가 있는 폴더는 삭제·복구를 위해 계속 표시합니다. 조건부 설정과 외부 모드는 위키 안내를 확인할 수 있습니다.


## 0.0.21 · 2026-11-23

- 공식 위키의 11월 18일 스냅샷에서 목록 항목 722개와 상세 페이지 200개를 다시 확인했습니다. 자동 설정에 사용되는 모든 INI 키와 값이 플러그인 스키마 검사를 통과했습니다. 93개 항목의 조건부 설정과 외부 작업은 수동 확인으로 분류됩니다.
- 사이버펑크 2077에서 DLSS 프레임 생성 입력은 유지하고 출력을 끄도록 설치 및 설정 초기화 기본값을 조정했습니다. 스팀덱 테스트에서 반복 프레임 카운트 경고는 0건이었고 FSR 4.1.2가 초기화됐습니다. 시작 시 기록되는 오류 7줄은 남았습니다.
- 로그 요약은 최근 로그에서 센 경고와 오류를 따로 표시합니다. 상세 목록은 최근 25건을 표시합니다.

## 0.0.20 · 2026-11-23

- 귀무자에서 게임 원본 FidelityFX DLL을 보존하고 공식 SDK 2.4를 별도 폴더에 설치합니다. REFramework와 FSR 4.1.2 INT8 Lite 조합을 적용했습니다.
- 스팀덱에서 삭제·재설치 두 차례 후 원본 DLL 해시와 FSR 4.1.2 Lite 업스케일링 동작을 확인했습니다.

## 0.0.19

- OptiScaler 0.9.5 공식 배포본과 FidelityFX SDK 2.4를 포함합니다. FSR 4.1.2 INT8 Lite를 기본값으로 사용하고, 공식 SDK의 프레임 생성 버전은 4.0.2입니다.

## [0.0.12] - 2026-10-30

- Refresh the official compatibility snapshot to 717 rows and 198 linked pages; add Rivage and recover six rows missing their final Markdown pipe.
- Update 18 existing rows and bundle verified OptiPatcher v0.42 (c128807) for newly documented games.
- Keep untested, platform-specific and optional-mod settings out of the automatic Linux plan; surface external file steps for manual setup.
- Prefer newer bundled detail pages over old runtime caches. Protect active SDK 2.4 trial files from partial replacement.

## [Unreleased]

### Fixed

- **Live control never attached on v10.** v10 moved the OptiScaler libraries
  into `<game>/OptiScaler/`, so the bundled ASI — which sits in
  `OptiScaler/plugins/` — was deriving its folder by stepping up one level and
  landing in `OptiScaler/`, while the panel reads and writes the control files
  in the game folder where `OptiScaler.ini` lives. The ASI now reads the ini's
  absolute path from OptiScaler's own `Config` and writes there, removing the
  provisional status file it had already left in the wrong folder.

## [0.0.9] - 2026-10-21

FSR 4 Lite on the Steam Deck, on OptiScaler v10.

### Changed

- Bundled runtime upgraded to **OptiScaler 10.0.0-pre1** (324 settings across
  37 sections). v10 renamed the DX12 FidelityFX backend from `fsr31` to `ffx`
  (`ffx_12` for the DX11/Vulkan interop variants), moved the libraries into
  `<game>/OptiScaler/`, and dropped `fakenvapi` and `amd_fidelityfx_dx12.dll`.
- **FSR 4 — Steam Deck** is now **FSR 4 Lite — Steam Deck**, and needs no
  download. The payload ships AMD's driver FSR libraries `amdxcffx64.dll` and
  `amdvkffx64.dll`, and install writes `Fsr4GpuSupport=4` (INT8) and
  `Fsr4Model=3` (INT8 Lite, the model meant for APUs), with
  `Dx12Upscaler=ffx`, `Dx11Upscaler=ffx_12`, `VulkanUpscaler=ffx_12`,
  `UpscalerIndex=0`. The original v10 notes are in the source tree under `docs/steam-deck-fsr4.md`.
- `Fsr4Update` and `Fsr4ForceEnableInt8` are gone from v10; the Basic panel and
  the compatibility-list planner now speak `Fsr4GpuSupport` / `Fsr4Model`.
- **Live control is back.** The bundled ASI was rebuilt from `asi/` against the
  v10 headers, so the Quick Access panel can again change frame generation, the
  FidelityFX FG version, the upscaler and the FSR 4 model while the game runs.
  The ASI mirrors v10's `Config` and `State` — including the two per-API FFX
  upscaler lists and the FSR 4 enums — and validates every offset before writing.

### Fixed

- **Upgrading from 0.9.4 left the old layout behind.** Install now removes the
  stale root-level upscalers, `fakenvapi.*`, `D3D12_Optiscaler/` and the old
  live ASI, restoring any displaced game file instead of deleting it. The game's
  `OptiScaler.ini`, REFramework, PDPerfPlugin and launch record are kept.
- A folder the installer had just created for the new layout was being stashed
  as if it were the game's own, which made uninstall leave it behind.
- **The live-option map filed four settings under the wrong member.** The
  generator that builds it read the key-to-member pairing out of `Reload()`,
  where an option read into a local sits next to an unrelated member; it now
  takes the pairing from `Save()`, which states it outright, so
  `Fsr4GpuSupport`, `OutputScaling.Downscaler` and the two `fakenvapi` latency
  options address the fields they name.

## [0.0.7] - 2026-09-18

FSR 4 on the Steam Deck, and the compatibility list is whole again.

### Added

- **FSR 4.1.1b — Steam Deck**, in the Basic upscaler dropdown. One choice
  downloads the community RDNA 2 build of the FidelityFX upscaler, checks it
  against a hash pinned in the plugin, puts it next to the game and switches on
  the INT8 override that reaches FSR 4 on RDNA 2. Close the game first; it
  applies on the next launch. Frame generation is left exactly as it was.
  Thanks to [@drewboardman](https://github.com/drewboardman), who built this and
  tested it on a Deck.
- Setup names which upscaler build is in the game folder, identified by its bytes
  rather than its version — the community build reports the same 4.1.1 the
  released SDK does — and will put the bundled one back.

### Fixed

- **297 of the 695 games on the compatibility list were answering "no wiki entry
  matched".** One row on the wiki was saved without its leading `|`, which the
  parser read as the end of the table, so everything after Metro Exodus was
  invisible: Monster Hunter Wilds, the Resident Evil entries, Stalker 2, The
  Witcher 3 and 293 others. A row that lost its first character is now read as
  the row it is. Bundled list regenerated — 698 entries.
- Games listed under *Upscaler mods support* and *Luma Unreal Engine* no longer
  claim OptiPatcher support they do not have, and their notes are their notes
  rather than the images column. Those two tables have one column fewer than the
  main one, and were being read as though they did not.
- The refreshed list adds Onimusha: Way of the Sword to the games that need
  REFramework in place before OptiScaler can do anything.
- All six FSR 4 quality presets are offered. The reference INI writes them as one
  comma-separated line, of which two were being read, so Quality, Performance,
  DRS and Ultra Performance were rejected by the settings writer and never
  reached the file.
- Choosing an FSR version on RDNA 2 no longer turns on the FSR 4 upgrade path.
  That path forces the FP8 model, which such a GPU does not have, and OptiScaler
  answers with a silent FSR 3 fallback.
- Verification recognises a community upscaler by hash, and reinstalling keeps it
  instead of overwriting it with the bundled build.
- Replacing the upscaler is atomic and rolls back the DLL, the INI and the
  manifest together if any part of it fails. It refuses while the game is
  running, and on an install this plugin did not make.

[0.0.7]: https://github.com/danielcamilo1/decky-optiscaler/releases/tag/v0.0.7

## [0.0.6] - 2026-08-28

Everything from the `0.0.5.x-testing` prereleases, as one release.

### Added

- Non-Steam games can be set up. Their folder is taken from the shortcut's
  target, since Steam reports no install folder for them.
- Games whose wiki entry requires
  [REFramework](https://github.com/praydog/REFramework) say so on the setup
  checklist and link the right build. Installing it for you is disabled for
  now, until I can gather more information to get it fully working.

### Fixed

- A non-Steam game's launch options are read from `shortcuts.vdf`, so removing
  OptiScaler no longer wipes them.
- Settings are read only from the install method this plugin actually performs.
  Monster Hunter Wilds would not boot because of this.
- Settings hedged by an "if", a "try", an "e.g." or a "desired" are reported
  rather than applied. Resident Evil 2 was getting 2× output scaling it never
  asked for.
- Setup names the OptiScaler overlay's new shortcut key when an entry moves it
  off Insert.
- Wiki pages with brackets in the name download again — Resident Evil, Dead
  Space (2023) and Elden Ring were affected. Bundled list regenerated.

[0.0.6]: https://github.com/danielcamilo1/decky-optiscaler/releases/tag/v0.0.6

## [0.0.5.3-testing] - 2026-08-27

Prerelease on the `testing` branch.

### Added

- Non-Steam games can be set up. Their folder is taken from the shortcut's
  target, since Steam reports no install folder for them.

### Changed

- Automatic REFramework setup is disabled for now, until I can gather more
  information to get it fully working. The games that need it still say so and
  link the right build, and REFramework installed by 0.0.5.1/0.0.5.2-testing can
  still be removed.

### Fixed

- A non-Steam game's launch options are read from `shortcuts.vdf`, so removing
  OptiScaler no longer wipes them.

## [0.0.5.2-testing] - 2026-08-24

Prerelease.

### Fixed

- Monster Hunter Wilds would not boot: settings were being read from install
  methods other than the one performed.
- Resident Evil 2 got 2× output scaling it never asked for. Settings hedged by
  an "if", a "try", an "e.g." or a "desired" are reported, not applied.
- Setup names the OptiScaler overlay's new shortcut key when an entry moves it
  off Insert.

## [0.0.5.1-testing] - 2026-08-24

Prerelease. REFramework auto-install — **disabled in 0.0.5.3-testing**.

### Added

- The nine compatibility-list games that need REFramework are detected, and the
  build, the `dinput8` override and `PDPerfPlugin.dll` are stated on the
  checklist.

### Fixed

- Wiki pages with brackets in the name download again — Resident Evil, Dead
  Space (2023) and Elden Ring were affected. Bundled list regenerated.

## [0.0.5] - 2026-08-23

### Added

- Removing OptiScaler asks what to do with the Steam launch options: restore
  what was there, remove only the OptiScaler override, or change nothing. The
  answer can be remembered.
- A Settings tab on the main page: remembered answers, the switch that stops
  answers being kept, and the state of the compatibility list.
- A copy of the compatibility list ships with the plugin, so an offline Deck
  still matches games.

### Changed

- The compatibility list is read from cache and refreshed in the background,
  instead of a network timeout in front of every question.

### Fixed

- Launch options are read from three sources, not just
  `SteamClient.Apps.GetAppLaunchOptions`, which some client builds do not have.
- A wiki that will not download is no longer reported as "your game is not on
  the list", and there is a **Try again** button.
- A stalled connection is retried over IPv4.
- The last-resort unverified TLS context no longer reads the system trust store.

[0.0.5]: https://github.com/danielcamilo1/decky-optiscaler/releases/tag/v0.0.5

## [0.0.4] - 2026-08-21

### Added

- The exact FSR version the running game built, rather than just the backend id.
- A second dropdown for which FSR version to run. Applies without a restart.
- Both frame rates while frame generation is on: what the game renders and what
  reaches the screen.
- A live-control readout that says why a number is missing, and a warning when a
  game's in-game plugin is out of date.

### Fixed

- A dropdown could keep a name its option list no longer used.
- Asking for FSR 4 could silently give you FSR 3.
- A game on the SD card reported itself as "writing to a different folder".
- The newest FSR version was named after the reference INI's build, not the
  bundled one.

[0.0.4]: https://github.com/danielcamilo1/decky-optiscaler/releases/tag/v0.0.4

## [0.0.3] - 2026-08-20

### Fixed

- The upscaler dropdown lagged one change behind after reopening the panel.
- The FidelityFX FG version control disappeared on games reporting one
  generator.

[0.0.3]: https://github.com/danielcamilo1/decky-optiscaler/releases/tag/v0.0.3

## [0.0.2] - 2026-08-20

### Fixed

- A control could display a value it was not set to.
- Picking the third FidelityFX frame generator did nothing.
- Settings the config writer refused are reported instead of left on screen.
- Re-reading the config could undo an edit or blank the panel.
- The live upscaler switch works for DX11 games.

[0.0.2]: https://github.com/danielcamilo1/decky-optiscaler/releases/tag/v0.0.2

## [0.0.1] - 2026-08-20

First public release.

### Added

- Per-game install, into a folder scored automatically and overridable by hand.
  Steam libraries including the SD card, plus any folder as a custom library.
- Automatic setup from the OptiScaler
  [Compatibility List](https://github.com/optiscaler/OptiScaler/wiki/Compatibility-List),
  as a checklist that names the wiki field behind every line before writing it.
- Basic settings (four controls) and Advanced (all 288 options across 34
  sections), generated from the shipped `OptiScaler.ini` and preserving its
  comments.
- Live in-game control of frame generation, the FidelityFX FG version and the
  upscaler, with a frame rate readout, via a bundled ASI plugin.
- Quick Access panel: the running game's live controls and a filtered game list.
- Files an install would overwrite are backed up and restored on uninstall.
- `OptiScaler.log` parsing, bundled
  [OptiPatcher](https://github.com/optiscaler/OptiPatcher), and an **OptiScaler
  Settings** entry in the Steam library context menu.

[0.0.1]: https://github.com/danielcamilo1/decky-optiscaler/releases/tag/v0.0.1
