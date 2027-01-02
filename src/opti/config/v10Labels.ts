/** Korean display text for options that only exist in OptiScaler v10. */
export const V10_LABELS: Record<string, { label: string; description: string }> = {
  "Upscalers.RRUpscaler": {
    label: "레이 재구성 업스케일러",
    description: "게임의 DLSS 레이 재구성을 처리할 업스케일러입니다. dlssd 외의 항목은 아래의 일반 업스케일러 허용을 켜야 하며 노이즈 제거를 하지 않습니다.",
  },
  "Upscalers.RRAllowRegularUpscalers": {
    label: "레이 재구성에 일반 업스케일러 허용",
    description: "레이 재구성에 일반 업스케일러를 쓸 수 있게 합니다. 대부분의 게임에서 화면에 노이즈가 생깁니다.",
  },
  "FrameGen.FGNvngxReplacement": {
    label: "Nvngx 프레임 생성기",
    description: "입력이 nvngxfg이거나 출력이 dlssg 또는 flipmeter일 때 사용할 생성기입니다. Nukems와 FFX는 v10에 포함되어 있고, Arturs는 dlss-enabler-headless.dll을 직접 넣어야 합니다.",
  },
  "FrameGen.HudCutoff": {
    label: "HUD 투명도 차단값",
    description: "이 값보다 투명한 UI를 잘라내 프레임 보간을 돕습니다. FSR FG 출력과 nvngxfg 입력에서만 작동합니다.",
  },
  "FrameGen.Overlap": {
    label: "프레임 겹쳐 처리 (실험 기능)",
    description: "생성 프레임을 만드는 동안 게임의 다음 프레임을 먼저 시작합니다. GPU가 한계일 때 프레임 속도가 오를 수 있습니다.",
  },
  "FrameGen.OverlapMaxFrames": {
    label: "겹쳐 처리할 최대 프레임",
    description: "5X 이상에서만 의미가 있습니다. 이보다 많이 겹치면 프레임 속도가 떨어지기 쉽습니다. 0은 제한 없음입니다.",
  },
  "XeFG.DynamicMFG": {
    label: "동적 배율",
    description: "목표 FPS에 맞춰 배율을 자동으로 바꿉니다. 보간 프레임 수 설정이 최대 배율이 됩니다.",
  },
  "XeFG.FramerateTargetDMFG": {
    label: "동적 배율 목표 FPS",
    description: "10 이상으로 입력하세요. 0이면 프레임 제한값이나 화면 주사율보다 조금 낮은 값을 사용합니다.",
  },
  "XeFG.RoundingDMFG": {
    label: "동적 배율 맞춤 방식",
    description: "배율은 단계로만 바뀌므로 FPS가 목표의 어느 쪽에 맞춰질지 정합니다.",
  },
  "XeFG.DynamicAllow1X": {
    label: "동적 배율에서 생성 끄기 허용",
    description: "게임 자체 FPS가 목표에 충분히 가까우면 프레임 생성을 잠시 끕니다.",
  },
  "XeFG.TargetAsCapDMFG": {
    label: "목표 FPS를 상한으로 사용",
    description: "목표 FPS를 넘지 않게 제한하고, 목표에 닿는 가장 낮은 배율을 사용합니다.",
  },
  "XeFG.OverrideInterpolationCount": {
    label: "게임의 XeFG 배율 재정의",
    description: "입력이 xefg일 때 게임이 정한 배율 대신 사용할 값입니다.",
  },
  "FlipMeter.InterpolationCount": {
    label: "플립 미터 배율",
    description: "flipmeter 출력의 배율입니다. 생성기와 드라이버가 지원하는 배율까지만 적용됩니다.",
  },
  "FlipMeter.TargetFps": {
    label: "플립 미터 목표 FPS",
    description: "이 FPS에 맞춰 필요한 만큼 프레임을 생성하며 배율 설정을 대신합니다. VRR 화면이 필요하고 주사율보다 조금 낮게 정하세요. 0은 꺼짐입니다.",
  },
  "DLSSG.InterpolationCount": {
    label: "DLSSG 배율",
    description: "OptiScaler의 dlssg 출력에 사용할 배율입니다.",
  },
  "DLSSG.UseGamesReflexMarkers": {
    label: "게임의 Reflex 신호 사용",
    description: "게임이 보내는 Reflex 시점 정보를 그대로 사용합니다.",
  },
  "DLSSG.OverrideInterpolationCount": {
    label: "게임의 DLSSG 배율 재정의",
    description: "게임이 Streamline에 보내는 배율 대신 사용할 값입니다.",
  },
  "DLSSG.OverrideForceDMFG": {
    label: "게임 DLSSG에 동적 배율 강제",
    description: "게임 자체 DLSSG에 동적 배율을 강제로 적용합니다. Streamline 2.11이 필요합니다.",
  },
  "DLSSG.ForceDMFG": {
    label: "DLSSG 출력에 동적 배율 강제",
    description: "OptiScaler의 dlssg 출력에 동적 배율을 강제로 적용합니다. Streamline 2.11이 필요합니다.",
  },
  "DLSSG.FramerateTargetDMFG": {
    label: "DLSSG 동적 배율 목표 FPS",
    description: "동적 배율이 켜져 있어야 합니다. 0이면 화면 주사율을 사용합니다.",
  },
  "DLSSG.FullscreenMenuDetection": {
    label: "전체 화면 메뉴에서 DLSSG 끄기",
    description: "전체 화면 메뉴가 감지되면 DLSSG를 잠시 끕니다. 실제 DLSSG에서만 작동하며 게임의 UI 텍스처가 필요합니다.",
  },
  "NvngxFG.MakeDepthCopy": {
    label: "깊이 복사본 사용",
    description: "일부 게임의 깨진 화면을 수정합니다. 끊김이 생길 수 있으므로 필요한 게임에서만 켜세요.",
  },
  "NvngxFG.UpgradeSwapchain": {
    label: "Streamline으로 스왑체인 생성",
    description: "nvngxfg 입력에서 DX12 스왑체인을 Streamline으로 만듭니다. 자동은 필요한 것으로 알려진 게임에서만 켭니다.",
  },
  "Reprojection.Source": {
    label: "재투영 기준",
    description: "완성된 화면을 표시 직전의 시점에 맞춰 옮겨 입력 지연을 줄입니다. 재투영 자체는 게임 안의 OptiScaler 메뉴에서 켭니다. 자동은 마우스를 따르고, 3인칭이 감지되면 게임 카메라를 따릅니다.",
  },
  "Reprojection.CameraTranslation": {
    label: "카메라 이동 반영",
    description: "게임 카메라를 기준으로 할 때 회전 외에 이동을 얼마나 따를지 정합니다.",
  },
  "Reprojection.ThirdPersonDetection": {
    label: "3인칭 감지",
    description: "3인칭에서는 마우스 대신 게임 카메라를 따릅니다.",
  },
  "Reprojection.LateLatch": {
    label: "표시 직전 입력 다시 읽기",
    description: "화면을 표시하기 직전에 마우스를 다시 읽어 지연을 조금 더 줄입니다.",
  },
  "Reprojection.CameraWaitMs": {
    label: "카메라 최대 대기 시간",
    description: "게임의 최신 카메라를 기다리는 최대 시간(ms)입니다. 0은 기다리지 않으며, 자동은 프레임 시간으로 정합니다.",
  },
  "Reprojection.FillMode": {
    label: "빈 영역 채우기",
    description: "화면을 옮긴 뒤 가장자리에 생기는 빈 곳을 채우는 방식입니다.",
  },
  "Reprojection.DepthCutoff": {
    label: "고정할 가까운 물체 깊이",
    description: "손이나 무기처럼 이 값보다 가까운 물체는 움직이지 않습니다. UE 게임은 보통 0.1, 사이버펑크는 0.02 정도입니다.",
  },
  "Reprojection.DirectionCache": {
    label: "이전 화면으로 빈 곳 채우기",
    description: "앞서 화면에 있던 내용을 기억해 빈 곳을 채웁니다.",
  },
  "OptiFG.HUDFixUITexture": {
    label: "UI 텍스처 사용 (Vulkan)",
    description: "게임이 마지막 컴퓨트 단계에서 합성하는 UI 텍스처를 사용합니다.",
  },
  "OptiFG.HUDFixUIUnblend": {
    label: "화면에서 UI 분리 (Vulkan)",
    description: "완성된 화면에서 UI를 빼 HUD 없는 이미지를 만듭니다. DLSSG에서는 사용하지 않습니다.",
  },
  "OptiFG.HUDFixPersistentBindings": {
    label: "새 바인딩 추적 방식",
    description: "HUD 없는 이미지를 더 정확히 찾습니다. 끄면 이전 HUD 보정 방식을 사용합니다.",
  },
  "OptiFG.HudlessFlip": {
    label: "HUD 없는 이미지 상하 반전",
    description: "생성된 프레임이 뒤집혀 보일 때 켜세요.",
  },
  "Menu.Theme": {
    label: "메뉴 테마",
    description: "게임 안에서 여는 OptiScaler 메뉴의 모양입니다. modern은 자체 색상과 글꼴을 사용합니다.",
  },
  "Menu.FpsOverlayUpdateInterval": {
    label: "FPS 표시 갱신 간격",
    description: "숫자가 바뀌는 간격(ms)입니다. 그사이 값은 평균으로 보여 줍니다. 0은 매 프레임 갱신합니다.",
  },
  "Menu.FpsOverlayCompactLabels": {
    label: "FPS 표시 짧은 이름",
    description: "항목 이름을 줄여 오버레이 폭을 좁힙니다.",
  },
  "Menu.FpsOverlayHideAverages": {
    label: "FPS 표시 평균값 숨기기",
    description: "현재 값만 표시하고 평균은 숨깁니다.",
  },
  "Menu.FpsOverlayShowRatio": {
    label: "업스케일 비율 표시",
    description: "현재 업스케일 비율과 렌더링 해상도를 FPS 표시에 함께 보여 줍니다.",
  },
  "Menu.FpsOverlayGraphHeight": {
    label: "FPS 그래프 높이",
    description: "FPS 표시에 나오는 그래프의 높이 배율입니다.",
  },
  "fakenvapi.UseFakenvapi": {
    label: "fakenvapi 사용",
    description: "nvapi64.dll이 없을 때 Reflex 요청을 AntiLag 2나 XeLL 등으로 바꿔 줍니다. 일부 게임에서는 DLSS 항목을 표시하는 데도 필요합니다.",
  },
  "fakenvapi.LatencyFlex1Mode": {
    label: "LatencyFleX 1 방식",
    description: "적극적은 지연을 더 줄이지만 FPS가 더 떨어질 수 있습니다. Reflex 프레임 ID는 일부 게임과 맞지 않습니다.",
  },
  "fakenvapi.ForceReflex": {
    label: "Reflex 강제 설정",
    description: "게임에 Reflex 항목이 따로 없을 때 켜거나 끌 수 있습니다.",
  },
  "fakenvapi.LowLatencyInput": {
    label: "저지연 입력",
    description: "게임이 보내는 저지연 기능 중 어떤 것을 바꿀지 정합니다. 자동은 가장 알맞은 것을 고릅니다.",
  },
  "fakenvapi.LowLatencyOutput": {
    label: "저지연 출력",
    description: "입력을 어떤 저지연 기술로 바꿀지 정합니다. XeFG 출력은 항상 XeLL을 사용합니다.",
  },
  "NvApi.DisableOTA": {
    label: "Streamline 자동 업데이트 끄기",
    description: "Streamline 플러그인의 OTA 업데이트 때문에 오류가 날 때 켜세요.",
  },
  "Sharpness.Shader": {
    label: "선명화 방식",
    description: "rcas는 AMD 기본 방식입니다. da와 das는 물체 경계를 보호하며, baba와 opti는 작은 신경망을 사용합니다.",
  },
  "CAS.BabaModel": {
    label: "BABA 모델",
    description: "선명화 방식이 baba일 때 사용할 모델입니다.",
  },
  "CAS.BabaEdgeResponse": {
    label: "BABA 윤곽 반응",
    description: "음수는 윤곽을 부드럽게, 양수는 더 선명하게 합니다.",
  },
  "CAS.OptiSharpenModel": {
    label: "OptiSharpen 모델",
    description: "선명화 방식이 opti일 때 사용할 모델입니다.",
  },
  "CAS.OptiSharpenTexture": {
    label: "OptiSharpen 질감 강조",
    description: "미세한 질감을 더 드러냅니다. 선명도가 0이어도 작동합니다.",
  },
  "Menu.CustomTabEnabled": {
    label: "사용자 탭 표시",
    description: "게임 내 OptiScaler 메뉴 맨 위에 고른 카드만 모은 Custom 탭을 표시합니다.",
  },
  "Menu.CustomTabCards": {
    label: "사용자 탭 카드",
    description: "Custom 탭에 모을 카드입니다. 표시 순서는 OptiScaler가 정하며, 관련 기능을 사용 중일 때만 나타나는 카드도 있습니다.",
  },
  "InitFlags.DynamicResolution": {
    label: "동적 해상도 플래그",
    description: "FSR에 동적 해상도를 사용한다고 알립니다. 자동은 게임의 FSR 설정을 따릅니다.",
  },
  "V-Sync.VulkanPresentMode": {
    label: "Vulkan 화면 표시 방식",
    description: "Vulkan 게임과 Proton에서 실행하는 DirectX 게임의 수직 동기화 방식입니다.",
  },
  "V-Sync.VsyncThroughVulkan": {
    label: "수직 동기화를 Vulkan에서 처리",
    description: "Proton의 DirectX 게임에서 위의 Vulkan 방식을 사용합니다. 끄면 강제 수직 동기화와 동기화 간격 설정을 사용합니다.",
  },
  "Log.CreateDumps": {
    label: "충돌 덤프 저장",
    description: "게임이 비정상 종료되면 로그 옆에 덤프 파일을 최대 3개 저장합니다.",
  },
  "Log.D3D12DRED": {
    label: "D3D12 장치 오류 추적",
    description: "그래픽 장치 제거 오류의 원인을 로그에 남깁니다. GPU 시간을 조금 사용하므로 문제를 찾을 때만 켜세요.",
  },
};

export const V10_VALUE_LABELS: Record<string, Record<string, string>> = {
  "FrameGen.FGNvngxReplacement": { "None": "사용 안 함", "Nukems": "Nukem's (FSR 3 FG)", "Arturs": "Artur's (FSR 3 MFG)", "FFX": "FFX (FSR FG)" },
  "FrameGen.Overlap": { "off": "꺼짐", "afterfirstframe": "첫 생성 프레임 뒤부터 (3X 이상)", "aftercapture": "바로 시작 (공격적)" },
  "XeFG.RoundingDMFG": { "0": "목표 이하", "1": "목표 근처", "2": "목표 이상" },
  "XeFG.OverrideInterpolationCount": { "0": "프레임 생성 끄기", "1": "2X", "2": "3X", "3": "4X" },
  "FlipMeter.InterpolationCount": { "1": "2X", "2": "3X", "3": "4X", "4": "5X", "5": "6X" },
  "DLSSG.InterpolationCount": { "1": "2X", "2": "3X", "3": "4X", "4": "5X", "5": "6X" },
  "DLSSG.OverrideInterpolationCount": { "0": "프레임 생성 끄기", "1": "2X", "2": "3X", "3": "4X", "4": "5X", "5": "6X" },
  "Reprojection.Source": { "mouse": "마우스", "camera": "게임 카메라" },
  "Reprojection.CameraTranslation": { "full": "회전과 이동 모두", "orbit": "회전과 궤도 이동", "none": "회전만" },
  "Reprojection.FillMode": { "image": "원래 화면", "soft": "부드럽게 흐림", "strech": "가장자리 늘이기" },
  "Menu.CustomTabCards": {
    upscaler: "업스케일러 설정",
    sharpness: "선명도",
    upscale_ratio: "업스케일 비율 재정의",
    output_scaling: "출력 크기 조정",
    shader_times: "셰이더별 GPU 시간",
    magnifier: "돋보기",
    fg_selection: "프레임 생성 선택",
    fg_fsrfg: "FSR FG 설정",
    fg_xefg: "XeFG 설정",
    fg_dlssg: "DLSSG 설정",
    fg_flipmeter: "플립 미터 설정",
    fg_nvngx: "Nvngx 프레임 생성기 교체",
    fg_reprojection: "재투영 설정",
    fg_optifg: "OptiFG 설정",
    framerate: "프레임 속도",
    low_latency: "저지연",
    vsync: "수직 동기화",
    mipmap: "밉맵 바이어스",
    anisotropy: "이방성 필터링",
    init_flags: "초기화 플래그",
    fsr_common: "FSR 공통 설정",
    upscaler_inputs: "업스케일러 입력",
    spoofing: "GPU 위장",
    plugins: "시작 시 로드",
    shaders_limits: "셰이더",
    barriers: "리소스 배리어",
    root_signatures: "루트 시그니처",
    menu_scale: "메뉴 배율",
    theme: "테마와 색상",
    fps_overlay: "FPS 오버레이",
    keybinds: "단축키 지정",
    active_quirks: "적용 중인 게임별 보정",
    loaded_asi_plugins: "로드된 ASI 플러그인",
    status_system: "시스템 정보",
    status_detected: "감지된 기능",
    status_hooks: "후킹 상태",
    status_init: "초기화 플래그 (적용 중)",
    logging: "로그 기록",
  },
  "Menu.Theme": { "dark": "어둡게", "light": "밝게", "modern": "Modern" },
  "Menu.FpsOverlayPos": { "0": "왼쪽 위", "1": "오른쪽 위", "2": "왼쪽 아래", "3": "오른쪽 아래", "4": "위쪽 가운데", "5": "아래쪽 가운데", "6": "직접 지정" },
  "Menu.FpsOverlayType": { "4": "전체", "5": "전체 + 그래프", "6": "저지연 타이밍", "7": "직접 구성" },
  "fakenvapi.LatencyFlex1Mode": { "0": "보수적", "1": "적극적", "2": "Reflex 프레임 ID" },
  "fakenvapi.ForceReflex": { "0": "게임 설정 따름", "1": "강제로 끄기", "2": "강제로 켜기" },
  "fakenvapi.LowLatencyInput": { "2": "AntiLag 2", "3": "Reflex", "4": "XeLL", "5": "UE Low Latency" },
  "fakenvapi.LowLatencyOutput": { "2": "LatencyFleX 1", "3": "AntiLag 2", "4": "XeLL", "6": "Reflex (NVIDIA)", "7": "FPS 제한만", "8": "LatencyFleX 2" },
  "Sharpness.Shader": { "rcas": "RCAS", "da": "DA", "das": "DAS", "baba": "BABA", "opti": "OptiSharpen" },
  "CAS.BabaModel": { "0": "모델 A · 표준", "1": "모델 B · 윤곽 강조" },
  "CAS.OptiSharpenModel": { "0": "Natural D10", "1": "B50-E1", "2": "Crisp D10 p50" },
  "V-Sync.VulkanPresentMode": { "0": "Immediate (수직 동기화 끔)", "1": "Mailbox", "2": "FIFO (수직 동기화 켬)", "3": "FIFO Relaxed", "1000361000": "FIFO Latest Ready" },
};
