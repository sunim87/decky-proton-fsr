# Decky Proton FSR · 이클립스 유지보수

[English](MAINTAINING.md) · **한국어**

## 통합판 빌드와 검사

[저장소 루트](../../README.ko.md)에서 Node.js 22 이상, npm, Python 3.11 이상으로 실행하세요. `npm run verify`에는 로컬 Chromium 기반 브라우저도 필요합니다. 미리 보기 스크립트(`scripts/preview.mjs`)는 Chrome, Chromium, Microsoft Edge의 일반적인 설치 경로를 확인합니다. 브라우저 실행 파일 경로는 `CHROME_PATH`로 지정할 수 있습니다.

```sh
npm ci
npm run verify
```

빌드와 자동 테스트를 거쳐 `dist/`에 Decky Proton FSR 설치 ZIP과 SHA-256 파일을 만듭니다. 브라우저 검사 없이 패키지만 만들 때는 `npm run package`를 사용하세요. 이클립스 백엔드만 다시 검사할 때는 저장소 루트에서 다음 명령을 실행합니다.

```sh
python -m unittest discover -s eclipse_mod/tests -v
```

설치 ZIP에는 Linux x86-64용 7-Zip과 라이선스가 포함됩니다. 원본 모드 압축 파일과 검사용 게임 폴더는 배포하지 않습니다.

## 배포 목록과 설치 규칙 갱신

**게임 및 배포 목록 새로고침**은 [Steam Deck Base](https://steamdeckbase.org/optimization)의 공개 목록과 [이 저장소의 main 브랜치에 있는 설치 규칙](https://github.com/sunim87/decky-proton-fsr/blob/main/eclipse_mod/recipes.json)을 각각 읽습니다. 새 모드가 목록에 보여도 검증된 설치 규칙이 필요합니다. 갱신에 실패하면 저장해 둔 자료나 동봉 자료를 사용합니다.

1. 공개 목록을 [catalog.json](../catalog.json)과 비교합니다. 게임 식별자, 배포 유형, 지원 버전, 다운로드 주소와 파일 크기를 확인합니다.
2. 새 배포본이나 변경된 파일은 압축 구조와 제작자 안내를 검토합니다. 압축 파일의 SHA-256, Steam 앱 ID와 지원 빌드, 대상 경로, 프리셋, 추가 파일, 시작 옵션을 확인합니다. Starfield처럼 별도 파일이 필요한 경우 각 파일을 검사합니다.
3. [recipes.json](../recipes.json)에 검증한 규칙을 반영합니다. 보안 경고로 보류한 항목과 새 서드파티 배포본은 별도로 검토합니다. 주소나 크기만 맞추기 위해 기존 규칙을 덮어쓰지 마세요.
4. 격리된 게임 폴더에 설치한 뒤 원상 복구하고 기존 파일과 시작 옵션이 보존되는지 확인합니다. 모의 검사와 실제 배포본 검사를 구분해 기록합니다. [이전 검사 기록](archive-validation.json)은 독립형 v0.2.8 당시의 결과입니다.
5. 동봉 목록과 [지원 게임 목록](SUPPORTED_GAMES.ko.md)의 한국어판과 영어판을 함께 갱신하고 자동 테스트를 실행합니다. 같은 게임에 배포본이 여러 개 있으면 게임 수와 배포본 수를 구분하세요. 배포본별 파일 수에는 필수 추가 압축 파일에 포함된 설치 대상도 합산합니다.

## 배포 범위

- 호환되는 규칙을 `main`에 반영하면 사용자가 목록을 새로고침해 받을 수 있습니다. 이클립스는 배포 유형과 다운로드 주소, 파일 크기(제공된 경우)가 규칙과 일치하는지 확인하고 내장 안전 검사도 수행합니다. 새로고침해도 설치된 모드 파일은 바뀌지 않습니다.
- 새 설치 방식이나 압축 해제 도구 변경처럼 플러그인 코드 또는 동봉 파일이 달라지면 통합판을 다시 빌드합니다. [Decky Proton FSR 릴리스](https://github.com/sunim87/decky-proton-fsr/releases)에 게시할 설치 ZIP과 체크섬이 같은 버전인지 확인하세요.
- 외부 실행 파일이나 CA 인증서 묶음을 바꾸면 [출처와 라이선스](../THIRD_PARTY_NOTICES.md)도 갱신합니다.
