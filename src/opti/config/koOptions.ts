/** Korean display metadata for upstream v0.0.9. INI keys and values stay unchanged.
 * Kept separate so scripts/generate_schema.py can regenerate the upstream schema. */
import type { OptionMeta } from "../types";
import { t } from "../../locale";
import { V10_LABELS } from "./v10Labels";

export const KO_OPTIONS: Record<string, Pick<OptionMeta, "label" | "description">> = {
  "FSRFG.DisableFlipMetering": {
    "label": "하드웨어 플립 미터링 끄기",
    "description": "FSR 프레임 생성 스왑체인이 요청하는 AMD 하드웨어 플립 미터링과 드라이버 지원 프레임 페이싱을 끕니다."
  },
  "Upscalers.Dx11Upscaler": {
    "label": "DX11 업스케일러",
    "description": "DX11 게임에서 사용할 업스케일러를 선택합니다."
  },
  "Upscalers.Dx12Upscaler": {
    "label": "DX12 업스케일러",
    "description": "DX12 게임에서 사용할 업스케일러를 선택합니다."
  },
  "Upscalers.VulkanUpscaler": {
    "label": "Vulkan 업스케일러",
    "description": "Vulkan 게임에서 사용할 업스케일러를 선택합니다."
  },
  "FrameGen.Enabled": {
    "label": "프레임 생성 활성화",
    "description": "true/false로 프레임 생성을 켜거나 끕니다. 기본 자동값은 꺼짐입니다. dlssg 입력에서는 게임의 DLSS 프레임 생성 설정과 배율을 따릅니다."
  },
  "FrameGen.FGInput": {
    "label": "프레임 생성 입력",
    "description": "프레임 공급 경로입니다. dlssg는 Streamline/DLSSG 게임, nvngxfg는 게임의 DLSSG가 필요합니다. fsrfg, fsrfg30, xefg는 HUD 없는 이미지를 기본 제공합니다. upscaler는 업스케일러와 HUD 보정이 필요합니다. 입력별 출력 호환성을 확인하세요."
  },
  "FrameGen.FGOutput": {
    "label": "프레임 생성 출력",
    "description": "사용할 생성기입니다. fsrfg는 FidelityFX DLL, xefg는 libxess_fg.dll과 libxell.dll, dlssg는 OptiScaler/streamline 폴더의 Streamline DLL 및 nvngx_dlssg.dll이 필요합니다."
  },
  "FrameGen.FTInput": {
    "label": "프레임 시간 입력",
    "description": "DLSSG, FSRFG 또는 OptiFG의 입력값과 Present 호출 간격 중에서 선택하세요. XeFG 출력에서는 0으로 고정할 수도 있습니다."
  },
  "FrameGen.DebugView": {
    "label": "디버그 화면",
    "description": "프레임 생성 디버그 화면을 표시합니다."
  },
  "FrameGen.DrawUIOverFG": {
    "label": "생성 프레임 위에 UI 표시",
    "description": "HUD 없는 이미지와 UI 텍스처가 필요합니다. 주로 FSR 프레임 생성에 사용합니다."
  },
  "FrameGen.UIPremultipliedAlpha": {
    "label": "UI 사전 곱셈 알파",
    "description": "전달된 UI 텍스처의 형식을 지정합니다. DrawUIOverFG와 FSR FG 사용 시 UI 표시 방식에 영향을 줍니다."
  },
  "FrameGen.DisableHudless": {
    "label": "HUD 없는 이미지 사용 안 함",
    "description": "입력에서 제공하더라도 HUD 없는 이미지를 사용하지 않도록 제어합니다."
  },
  "FrameGen.DisableUI": {
    "label": "UI 텍스처 사용 안 함",
    "description": "입력에서 제공하더라도 UI 텍스처를 사용하지 않도록 제어합니다."
  },
  "FrameGen.SkipReset": {
    "label": "초기화 신호 무시",
    "description": "프레임 생성 입력에서 전달하는 Reset 신호를 무시합니다."
  },
  "FrameGen.RectLeft": {
    "label": "프레임 생성 영역 왼쪽",
    "description": "프레임 생성 영역의 왼쪽 좌표입니다."
  },
  "FrameGen.RectTop": {
    "label": "프레임 생성 영역 위쪽",
    "description": "프레임 생성 영역의 위쪽 좌표입니다."
  },
  "FrameGen.RectWidth": {
    "label": "프레임 생성 영역 너비",
    "description": "프레임 생성 영역의 너비입니다."
  },
  "FrameGen.RectHeight": {
    "label": "프레임 생성 영역 높이",
    "description": "프레임 생성 영역의 높이입니다."
  },
  "FrameGen.AllowedFrameAhead": {
    "label": "선행 프레임 허용 수",
    "description": "게임보다 앞서갈 수 있는 프레임 생성 수입니다. 켜짐/꺼짐 전환을 막을 수 있지만 문제를 일으킬 수도 있습니다."
  },
  "FrameGen.DepthValidNow": {
    "label": "깊이를 항상 ValidNow로 지정",
    "description": "VRAM 사용량이 늘어나지만 Uniscaler에 필요합니다."
  },
  "FrameGen.VelocityValidNow": {
    "label": "속도를 항상 ValidNow로 지정",
    "description": "VRAM 사용량이 늘어나지만 Uniscaler에 필요합니다."
  },
  "FrameGen.HudlessValidNow": {
    "label": "HUD 없는 이미지를 항상 ValidNow로 지정",
    "description": "VRAM 사용량이 늘어나지만 Uniscaler에 필요합니다."
  },
  "FrameGen.OnlyAcceptFirstHudless": {
    "label": "첫 HUD 없는 이미지만 사용",
    "description": "입력이 여러 이미지를 지정하면 첫 이미지만 사용합니다."
  },
  "FrameGen.PreserveSwapChain": {
    "label": "스왑체인 보존",
    "description": "프레임 생성 스왑체인의 해제를 막습니다. 해제 시 발생하는 충돌을 방지할 수 있습니다."
  },
  "FrameGen.SkipResizeBuffers": {
    "label": "버퍼 크기 변경 생략",
    "description": "이전/새 설명이 같으면 ResizeBuffers 호출을 건너뛰어 충돌을 방지합니다."
  },
  "FrameGen.ModifyBufferState": {
    "label": "버퍼 상태 조정",
    "description": "ResizeBuffers 생략 시 버퍼 상태를 설정합니다. 충돌을 해결하거나 일으킬 수 있습니다."
  },
  "FrameGen.ModifySCIndex": {
    "label": "스왑체인 인덱스 조정",
    "description": "ResizeBuffers 후 인덱스가 0이 되도록 Present를 호출합니다. 충돌을 해결하거나 일으킬 수 있습니다."
  },
  "FSRFG.DebugTearLines": {
    "label": "티어링 진단선",
    "description": "FSR 3.1 프레임 생성 티어링 진단선을 표시합니다."
  },
  "FSRFG.DebugResetLines": {
    "label": "보간 생략 진단선",
    "description": "FSR 3.1 프레임 생성의 보간 생략 진단선을 표시합니다."
  },
  "FSRFG.DebugPacingLines": {
    "label": "페이싱 진단선",
    "description": "FSR 3.1 프레임 생성 페이싱 진단선을 표시합니다."
  },
  "FSRFG.AllowAsync": {
    "label": "비동기 처리 허용",
    "description": "FSR 3.1 비동기 프레임 생성을 활성화합니다."
  },
  "FSRFG.UseMutexForSwapchain": {
    "label": "스왑체인 뮤텍스 사용",
    "description": "프레임 생성 Present 호출에 뮤텍스를 사용합니다. 끄면 성능이 좋아질 수 있지만 안정성이 낮아질 수 있습니다."
  },
  "FSRFG.FramePacingTuning": {
    "label": "프레임 페이싱 조정",
    "description": "사용자 지정 프레임 페이싱 매개변수를 활성화합니다."
  },
  "FSRFG.FPTSafetyMarginInMs": {
    "label": "페이싱 안전 여유 (ms)",
    "description": "안전 여유 시간입니다. 기본 조합 A는 0.75ms/분산 0.1, B는 0.01ms/분산 0.3입니다. OptiScaler는 B를 기본 사용합니다. 복잡한 장면에서 단순한 장면으로 전환 후 FPS가 낮게 유지되면 B로 개선될 수 있으나 변동이 증가할 수 있습니다."
  },
  "FSRFG.FPTVarianceFactor": {
    "label": "페이싱 분산 계수",
    "description": "프레임 페이싱 조정의 분산 계수입니다."
  },
  "FSRFG.FPTHybridSpin": {
    "label": "혼합 스핀 대기",
    "description": "스핀락 대기 중 절전 대기를 허용해 CPU 사용량을 줄입니다. FPS 회복이 느려질 수 있습니다."
  },
  "FSRFG.FPTHybridSpinTime": {
    "label": "혼합 스핀 시간",
    "description": "FPTHybridSpin 사용 시 스핀 시간입니다. 타이머 해상도 단위이며, 2 미만은 대기 초과를 자주 유발해 권장하지 않습니다."
  },
  "FSRFG.FPTWaitForSingleObjectOnFence": {
    "label": "펜스에 WaitForSingleObject 사용",
    "description": "펜스 값을 스핀 대기하는 대신 WaitForSingleObject를 허용합니다."
  },
  "FSRFG.EnableWatermark": {
    "label": "FSR FG 워터마크",
    "description": "FSR FG Redstone 워터마크를 표시합니다."
  },
  "XeFG.IgnoreInitChecks": {
    "label": "초기화 검사 무시",
    "description": "XeFG 사전 초기화 검사를 생략합니다. 화질 저하나 충돌이 발생할 수 있습니다."
  },
  "XeFG.InterpolationCount": {
    "label": "보간 프레임 수",
    "description": "다중 프레임 생성(MFG)의 보간 프레임 수입니다."
  },
  "XeFG.DepthInverted": {
    "label": "깊이 반전",
    "description": "XeFG의 DepthInverted 플래그입니다."
  },
  "XeFG.UIComposition": {
    "label": "UI 합성",
    "description": "UI 보간을 비활성화합니다. HUD 없는 이미지가 제공될 때만 작동합니다."
  },
  "XeFG.JitteredMV": {
    "label": "지터 적용 모션 벡터",
    "description": "XeFG의 JitteredMV 플래그입니다."
  },
  "XeFG.HighResMV": {
    "label": "고해상도 모션 벡터",
    "description": "XeFG의 HighResMV 플래그입니다."
  },
  "XeFG.DebugView": {
    "label": "디버그 화면",
    "description": "XeFG 디버그 사각형을 표시합니다."
  },
  "XeFG.ForceBorderless": {
    "label": "테두리 없는 창 강제",
    "description": "독점 전체 화면 대신 테두리 없는 창 모드를 사용합니다. 모드 변경 시 불안정해지거나 전체 화면 해상도가 화면보다 작으면 화질 문제가 생길 수 있습니다."
  },
  "OptiFG.DisableHUDFix": {
    "label": "HUD 보정 사용 안 함",
    "description": "HUD를 처리하는 ML 프레임 생성기에서 HUD 리소스 추적을 끄고 CPU 부하를 줄입니다."
  },
  "OptiFG.HUDFix": {
    "label": "HUD 보정",
    "description": "프레임 생성용 HUD 없는 이미지 추적을 켭니다. 특히 비동기 처리와 함께 사용하면 충돌할 수 있습니다."
  },
  "OptiFG.HUDLimit": {
    "label": "HUD 캡처 지연",
    "description": "HUD 없는 이미지 캡처를 지연합니다. 특히 값이 너무 크면 충돌할 수 있습니다."
  },
  "OptiFG.HUDFixExtended": {
    "label": "확장 HUD 보정",
    "description": "더 많은 이미지 형식을 검사합니다. 충돌이나 성능 저하가 발생할 수 있습니다."
  },
  "OptiFG.HudfixDisableRTV": {
    "label": "RTV 추적 사용 안 함",
    "description": "리소스 추적에 CreateRenderTargetView를 사용하지 않습니다."
  },
  "OptiFG.HudfixDisableSRV": {
    "label": "SRV 추적 사용 안 함",
    "description": "리소스 추적에 CreateShaderResourceView를 사용하지 않습니다."
  },
  "OptiFG.HudfixDisableUAV": {
    "label": "UAV 추적 사용 안 함",
    "description": "리소스 추적에 CreateUnorderedAccessView를 사용하지 않습니다."
  },
  "OptiFG.HudfixDisableOM": {
    "label": "OM 추적 사용 안 함",
    "description": "리소스 추적에 OMSetRenderTargets를 사용하지 않습니다."
  },
  "OptiFG.HudfixDisableSCR": {
    "label": "SCR 추적 사용 안 함",
    "description": "리소스 추적에 SetComputeRootDescriptorTable을 사용하지 않습니다."
  },
  "OptiFG.HudfixDisableSGR": {
    "label": "SGR 추적 사용 안 함",
    "description": "리소스 추적에 SetGraphicsRootDescriptorTable을 사용하지 않습니다."
  },
  "OptiFG.HudfixDisableDI": {
    "label": "DI 추적 사용 안 함",
    "description": "리소스 추적에 DrawInstanced를 사용하지 않습니다."
  },
  "OptiFG.HudfixDisableDII": {
    "label": "DII 추적 사용 안 함",
    "description": "리소스 추적에 DrawIndexedInstanced를 사용하지 않습니다."
  },
  "OptiFG.HudfixDisableDispatch": {
    "label": "Dispatch 추적 사용 안 함",
    "description": "리소스 추적에 Dispatch를 사용하지 않습니다."
  },
  "OptiFG.HUDFixDontUseSwapchainBuffers": {
    "label": "HUD에 스왑체인 버퍼 사용 안 함",
    "description": "스왑체인 버퍼를 HUD 없는 이미지로 사용하지 않습니다. 오버레이 문제를 해결할 수 있지만 호환성이 낮아질 수 있습니다."
  },
  "OptiFG.HUDFixRelaxedResolutionCheck": {
    "label": "HUD 해상도 검사 완화",
    "description": "각 축 최대 5%까지 해상도 차이를 허용합니다. Witcher 3처럼 특정 화면비/해상도에서 검은 여백을 사용하는 게임에 도움이 됩니다."
  },
  "OptiFG.HUDFixImmediate": {
    "label": "즉시 HUD 캡처",
    "description": "셰이더 실행 전에 리소스를 캡처합니다. 성공률이 높아지지만 불필요한 리소스도 캡처할 수 있습니다."
  },
  "OptiFG.AlwaysTrackHeaps": {
    "label": "항상 힙 추적",
    "description": "HUD 보정 설정에 관계없이 리소스를 추적합니다. 성능에 영향을 줄 수 있으며 끄면 안정성 문제가 생길 수 있습니다."
  },
  "OptiFG.UseShards": {
    "label": "분할 잠금 사용",
    "description": "단일 뮤텍스 대신 분할 잠금을 사용합니다. 멀티스레드 사용이 많은 게임에서 성능이 개선될 수 있습니다."
  },
  "OptiFG.ResourceBlocking": {
    "label": "리소스 차단",
    "description": "드물게 쓰이는 리소스를 HUD 없는 이미지로 사용하지 않도록 해 깜빡임 등을 방지합니다."
  },
  "OptiFG.MakeDepthCopy": {
    "label": "깊이 복사",
    "description": "HUD 보정 프레임 생성용 깊이 버퍼를 복사합니다. 끄면 간헐적인 화면 깨짐이 발생할 수 있습니다."
  },
  "OptiFG.EnableDepthScale": {
    "label": "깊이 배율 활성화",
    "description": "DepthScaleMax로 깊이 버퍼를 조정합니다. DLSS-D와 UE의 잘못된 깊이 정보를 보정합니다."
  },
  "OptiFG.DepthScaleMax": {
    "label": "깊이 배율 기준값",
    "description": "EnableDepthScale 사용 시 깊이 값을 이 값으로 나눕니다."
  },
  "OptiFG.MakeMVCopy": {
    "label": "모션 벡터 복사",
    "description": "HUD 보정 프레임 생성용 모션 벡터를 복사합니다. 끄면 간헐적인 화면 깨짐이 발생할 수 있습니다."
  },
  "OptiFG.ResourceFlip": {
    "label": "리소스 뒤집기",
    "description": "깊이 및 속도 텍스처를 뒤집습니다. Unity 게임의 OptiFG 문제를 해결할 수 있습니다."
  },
  "OptiFG.ResourceFlipOffset": {
    "label": "뒤집기 영역 보정",
    "description": "보간 영역에 맞춰 깊이 및 속도 텍스처를 뒤집습니다. Unity 게임의 OptiFG 문제를 해결할 수 있습니다."
  },
  "OptiFG.AlwaysCaptureFSRFGSwapchain": {
    "label": "항상 FSR FG 스왑체인 캡처",
    "description": "FSR FG 3.1 스왑체인을 항상 캡처하고 선택한 출력으로 교체합니다. 스왑체인을 만들고 사용하지 않는 게임(Silent Hill f)의 중복 Present 호출을 해결할 수 있습니다."
  },
  "Inputs.EnableDlssInputs": {
    "label": "DLSS 입력 활성화",
    "description": "nvngx.dll을 후킹하여 DLSS 입력을 사용합니다."
  },
  "Inputs.EnableXeSSInputs": {
    "label": "XeSS 입력 활성화",
    "description": "libxess.dll을 후킹하여 XeSS 입력을 사용합니다."
  },
  "Inputs.EnableFsr2Inputs": {
    "label": "FSR 2 입력 활성화",
    "description": "FSR 2 입력을 후킹합니다."
  },
  "Inputs.UseFsr2Dx11Inputs": {
    "label": "FSR 2 DX11 입력 사용",
    "description": "DX12 대신 FSR 2 DX11 입력을 후킹합니다."
  },
  "Inputs.UseFsr2VulkanInputs": {
    "label": "FSR 2 Vulkan 입력 사용",
    "description": "DX11/DX12 대신 FSR 2 Vulkan 입력을 후킹합니다."
  },
  "Inputs.UseFsr2Inputs": {
    "label": "FSR 2 입력 사용",
    "description": "FSR 2 입력을 사용합니다."
  },
  "Inputs.Fsr2Pattern": {
    "label": "FSR 2 패턴 검색",
    "description": "패턴 일치로 FSR 2 함수를 찾습니다. 게임 로딩이 느려집니다."
  },
  "Inputs.EnableFsr3Inputs": {
    "label": "FSR 3 입력 활성화",
    "description": "FSR 3 입력을 후킹합니다."
  },
  "Inputs.UseFsr3Inputs": {
    "label": "FSR 3 입력 사용",
    "description": "FSR 3 입력을 사용합니다."
  },
  "Inputs.Fsr3Pattern": {
    "label": "FSR 3 패턴 검색",
    "description": "패턴 일치로 FSR 3 함수를 찾습니다. 게임 로딩이 느려집니다."
  },
  "Inputs.EnableFfxInputs": {
    "label": "FidelityFX 입력 활성화",
    "description": "FidelityFX(amd_fidelityfx_dx12.dll) API 입력을 후킹합니다."
  },
  "Inputs.UseFfxInputs": {
    "label": "FidelityFX 입력 사용",
    "description": "FidelityFX API 입력을 사용합니다."
  },
  "Inputs.EnableHotSwapping": {
    "label": "실시간 업스케일러 교체",
    "description": "게임의 FSR 3.1 업스케일러와 OptiScaler의 선택 업스케일러 사이에서 실시간 교체를 허용합니다."
  },
  "FSRFGInputs.SkipConfigForHudless": {
    "label": "HUD 설정 호출 무시",
    "description": "ffxConfig에서 지정한 HUD 없는 이미지를 사용하지 않습니다."
  },
  "FSRFGInputs.SkipDispatchForHudless": {
    "label": "HUD Dispatch 호출 무시",
    "description": "ffxDispatch에서 지정한 HUD 없는 이미지를 사용하지 않습니다."
  },
  "Framerate.FramerateLimit": {
    "label": "프레임 제한",
    "description": "가능하면 Reflex를 이용합니다. XeLL, AntiLag 2 등 Reflex 대체 기술도 포함됩니다."
  },
  "XeSS.BuildPipelines": {
    "label": "파이프라인 사전 생성",
    "description": "XeSS 초기화 전에 파이프라인을 생성합니다."
  },
  "XeSS.CreateHeaps": {
    "label": "힙 사전 생성",
    "description": "XeSS 초기화 전에 힙 객체를 생성합니다."
  },
  "XeSS.NetworkModel": {
    "label": "네트워크 모델",
    "description": "XeSS 네트워크 모델을 선택합니다. 현재는 효과가 없는 것으로 보입니다."
  },
  "FSR.VerticalFov": {
    "label": "수직 시야각",
    "description": "FSR 및 FSR FG용 카메라 수직 시야각입니다."
  },
  "FSR.HorizontalFov": {
    "label": "수평 시야각",
    "description": "수직 시야각이 없으면 이 값으로 계산합니다."
  },
  "FSR.CameraNear": {
    "label": "카메라 근평면",
    "description": "FSR 및 FSR FG용 카메라 근평면입니다."
  },
  "FSR.CameraFar": {
    "label": "카메라 원평면",
    "description": "FSR 및 FSR FG용 카메라 원평면입니다."
  },
  "FSR.UseFsrInputValues": {
    "label": "FSR 입력값 사용",
    "description": "FSR 2/3 또는 FFX에서 받은 카메라 근평면, 원평면, 시야각을 사용합니다."
  },
  "FSR.DebugView": {
    "label": "디버그 화면",
    "description": "FSR 3.X 업스케일러의 디버그 화면을 표시합니다."
  },
  "FSR.UpscalerIndex": {
    "label": "FSR 업스케일러 버전",
    "description": "FSR 3.X/4의 업스케일러 백엔드를 선택합니다."
  },
  "FSR.FGIndex": {
    "label": "FFX 프레임 생성 버전",
    "description": "FFX 프레임 생성 백엔드를 선택합니다."
  },
  "FSR.VelocityFactor": {
    "label": "속도 계수",
    "description": "FSR 3.1.1 이상에서 사용합니다. 0.0은 밝은 픽셀의 시간적 안정성을 개선할 수 있습니다."
  },
  "FSR.ReactiveScale": {
    "label": "반응성 배율",
    "description": "FSR 3.1.4 이상에서 반응성 마스크 값을 늘려 잔상을 줄이는지 확인하는 개발용 설정입니다."
  },
  "FSR.ShadingScale": {
    "label": "음영 변화 배율",
    "description": "FSR 3.1.4 이상에서 계산된 음영 변화값을 키워 반응성을 높입니다."
  },
  "FSR.AccAddPerFrame": {
    "label": "프레임당 누적량",
    "description": "FSR 3.1.4 이상에서 가림 해제 영역이나 반응성 마스크가 0보다 큰 픽셀의 누적량입니다. 값을 줄이고 잔상 물체의 마스크를 1에 가깝게 하면 잔상이 줄 수 있지만 가는 물체의 깜빡임이 늘 수 있습니다."
  },
  "FSR.MinDisOccAcc": {
    "label": "가림 해제 최소 누적량",
    "description": "FSR 3.1.4 이상에서 값을 높이면 가는 물체 주변 흰 픽셀 깜빡임을 줄일 수 있으나 잔상이 늘 수 있습니다. 충분히 음수이면 가림 해제 후 N+2 프레임부터 누적합니다."
  },
  "FSR.UseReactiveMaskForTransparency": {
    "label": "반응성 마스크를 투명도에 사용",
    "description": "원본 DLSS 반응성 마스크를 투명도 마스크로 사용합니다."
  },
  "FSR.DlssReactiveMaskBias": {
    "label": "DLSS 반응성 마스크 바이어스",
    "description": "FSR에서 DLSS 반응성 마스크를 사용할 때 적용합니다. 값이 클수록 새 프레임에 가중치를 둡니다."
  },
  "FSR.Fsr4Update": {
    "label": "드라이버 FSR 4 업그레이드",
    "description": "드라이버의 FSR 4 업그레이드 경로입니다. 기본 INT8 Lite 설정에서는 끈 상태를 유지하세요."
  },
  "FSR.Fsr4ForceEnableInt8": {
    "label": "FSR 4 INT8 모델 강제 적용",
    "description": "0은 끄기, 1은 INT8, 2는 RDNA2 INT8, 3은 INT8 Lite입니다."
  },
  "FSR.Fsr4Preset": {
    "label": "FSR 4 프리셋",
    "description": "사용할 내부 FSR 4 프리셋입니다."
  },
  "FSR.Fsr4EnableDebugView": {
    "label": "FSR 4 디버그 화면",
    "description": "FSR 4 디버그 시각화를 켭니다. VRAM 사용량이 증가할 수 있습니다."
  },
  "FSR.Fsr4EnableWatermark": {
    "label": "FSR 4 워터마크",
    "description": "FSR 4 워터마크를 표시합니다."
  },
  "FSR.Fsr4DoNotLoadAmdxc64": {
    "label": "amdxc64 로드 방지",
    "description": "OptiScaler가 amdxc64.dll을 불러오지 않도록 합니다."
  },
  "FSR.FsrNonLinearColorSpace": {
    "label": "비선형 색 공간",
    "description": "입력 색 리소스가 비선형 색 공간임을 표시합니다. FSR 4 화질이 개선될 수 있습니다."
  },
  "FSR.FsrNonLinearSRGB": {
    "label": "비선형 sRGB",
    "description": "입력이 지각적 sRGB 색상임을 표시합니다. FSR 4 화질이 개선될 수 있습니다."
  },
  "FSR.FsrNonLinearPQ": {
    "label": "비선형 PQ",
    "description": "입력이 지각적 PQ 색상임을 표시합니다. FSR 4 화질이 개선될 수 있습니다."
  },
  "FSR.FsrAgilitySDKUpgrade": {
    "label": "Agility SDK 업그레이드",
    "description": "DirectX 12 Agility SDK를 갱신해 Cyberpunk 2077 같은 구형 게임의 Windows 10 FSR 4 사용을 돕습니다. D3D12_OptiScaler 폴더를 OptiScaler 폴더에 복사해야 합니다."
  },
  "DLSS.Enabled": {
    "label": "DLSS 활성화",
    "description": "원본 NVNGX 호출을 활성화합니다."
  },
  "DLSS.RenderPresetOverride": {
    "label": "렌더 프리셋 재정의",
    "description": "true로 설정하면 사용자 지정 렌더 프리셋을 사용합니다."
  },
  "DLSS.RenderPresetForAll": {
    "label": "전체 품질 렌더 프리셋",
    "description": "품질 모드의 렌더 프리셋입니다. 사용 가능한 프리셋 순서는 DLSS 버전에 따라 다릅니다."
  },
  "DLSS.RenderPresetDLAA": {
    "label": "DLAA 렌더 프리셋",
    "description": "DLAA 모드의 렌더 프리셋입니다."
  },
  "DLSS.RenderPresetUltraQuality": {
    "label": "최고 품질 렌더 프리셋",
    "description": "최고 품질 모드의 렌더 프리셋입니다."
  },
  "DLSS.RenderPresetQuality": {
    "label": "품질 렌더 프리셋",
    "description": "품질 모드의 렌더 프리셋입니다."
  },
  "DLSS.RenderPresetBalanced": {
    "label": "균형 렌더 프리셋",
    "description": "균형 모드의 렌더 프리셋입니다."
  },
  "DLSS.RenderPresetPerformance": {
    "label": "성능 렌더 프리셋",
    "description": "성능 모드의 렌더 프리셋입니다."
  },
  "DLSS.RenderPresetUltraPerformance": {
    "label": "최고 성능 렌더 프리셋",
    "description": "최고 성능 모드의 렌더 프리셋입니다."
  },
  "DLSS.UseGenericAppIdWithDlss": {
    "label": "범용 NGX 앱 ID 사용",
    "description": "일부 게임에서 OptiScaler 프리셋 재정의가 적용되지 않는 문제를 해결합니다."
  },
  "DLSSD.RenderPresetOverride": {
    "label": "렌더 프리셋 재정의",
    "description": "true로 설정하면 사용자 지정 렌더 프리셋을 사용합니다."
  },
  "DLSSD.RenderPresetForAll": {
    "label": "전체 품질 렌더 프리셋",
    "description": "품질 모드의 렌더 프리셋입니다. 사용 가능한 프리셋 순서는 DLSSD 버전에 따라 다릅니다."
  },
  "DLSSD.RenderPresetDLAA": {
    "label": "DLAA 렌더 프리셋",
    "description": "DLAA 모드의 렌더 프리셋입니다."
  },
  "DLSSD.RenderPresetUltraQuality": {
    "label": "최고 품질 렌더 프리셋",
    "description": "최고 품질 모드의 렌더 프리셋입니다."
  },
  "DLSSD.RenderPresetQuality": {
    "label": "품질 렌더 프리셋",
    "description": "품질 모드의 렌더 프리셋입니다."
  },
  "DLSSD.RenderPresetBalanced": {
    "label": "균형 렌더 프리셋",
    "description": "균형 모드의 렌더 프리셋입니다."
  },
  "DLSSD.RenderPresetPerformance": {
    "label": "성능 렌더 프리셋",
    "description": "성능 모드의 렌더 프리셋입니다."
  },
  "DLSSD.RenderPresetUltraPerformance": {
    "label": "최고 성능 렌더 프리셋",
    "description": "최고 성능 모드의 렌더 프리셋입니다."
  },
  "Nukems.MakeDepthCopy": {
    "label": "Nukem 깊이 복사",
    "description": "일부 게임의 화면 오류를 보정합니다. 끊김이 생길 수 있어 필요한 경우에만 사용하세요."
  },
  "Libraries.OptiDllPath": {
    "label": "OptiScaler DLL 경로",
    "description": "아래 DLL을 검색할 기본 폴더입니다."
  },
  "Libraries.NvngxPath": {
    "label": "NVNGX 경로",
    "description": "nvngx.dll 또는 _nvngx.dll의 경로입니다."
  },
  "Libraries.NvngxDlssPath": {
    "label": "DLSS DLL 경로",
    "description": "nvngx_dlss.dll의 경로입니다."
  },
  "Libraries.NvapiPath": {
    "label": "NvAPI 경로",
    "description": "nvapi64.dll 또는 fakenvapi.dll의 경로입니다."
  },
  "Libraries.FfxDx12Path": {
    "label": "FFX DX12 경로",
    "description": "amd_fidelityfx_dx12.dll 또는 amd_fidelityfx_loader_dx12.dll의 경로입니다."
  },
  "Libraries.FfxDx12SRPath": {
    "label": "FFX DX12 업스케일러 경로",
    "description": "amd_fidelityfx_upscaler_dx12.dll의 경로입니다."
  },
  "Libraries.FfxDx12FGPath": {
    "label": "FFX DX12 프레임 생성 경로",
    "description": "amd_fidelityfx_framegeneration_dx12.dll의 경로입니다."
  },
  "Libraries.FfxDx12RRPath": {
    "label": "FFX DX12 노이즈 제거 경로",
    "description": "amd_fidelityfx_denoiser_dx12.dll의 경로입니다."
  },
  "Libraries.FfxDx12RCPath": {
    "label": "FFX DX12 Radiance Cache 경로",
    "description": "amd_fidelityfx_radiancecache_dx12.dll의 경로입니다."
  },
  "Libraries.FfxVkPath": {
    "label": "FFX Vulkan 경로",
    "description": "amd_fidelityfx_vk.dll의 경로입니다."
  },
  "Libraries.XeSSPath": {
    "label": "XeSS 경로",
    "description": "libxess.dll의 경로입니다."
  },
  "Libraries.XeFGPath": {
    "label": "XeFG 경로",
    "description": "libxess_fg.dll의 경로입니다."
  },
  "Libraries.XeLLPath": {
    "label": "XeLL 경로",
    "description": "libxell.dll의 경로입니다."
  },
  "Libraries.XeSSDx11Path": {
    "label": "XeSS DX11 경로",
    "description": "libxess_dx11.dll의 경로입니다."
  },
  "Libraries.NvngxFeaturePath": {
    "label": "NVNGX 기능 경로",
    "description": "초기화 시 NVNGX 검색 경로에 추가합니다."
  },
  "Menu.OverlayMenu": {
    "label": "오버레이 메뉴",
    "description": "ImGui 오버레이 메뉴를 활성화합니다. 끄면 OptiScaler의 모든 프레임 생성 기능도 비활성화됩니다."
  },
  "Menu.Scale": {
    "label": "메뉴 배율",
    "description": "게임 내 ImGui 메뉴 크기 배율입니다."
  },
  "Menu.ShortcutKey": {
    "label": "메뉴 단축키",
    "description": "메뉴 열기 키의 Windows 가상 키 코드입니다. 기본값은 Insert(0x2D), 이전 기본값은 Home(0x24)입니다. 예: Backspace는 0x08입니다."
  },
  "Menu.ExtendedLimits": {
    "label": "범위 제한 확장",
    "description": "스케일링 비율 범위를 0.1~6.0으로 확장합니다."
  },
  "Menu.UseHQFont": {
    "label": "고품질 글꼴",
    "description": "VRAM을 더 사용할 수 있습니다. Vulkan에서 검은 오버레이나 메뉴 충돌이 발생하면 꺼 보세요."
  },
  "Menu.FontSize": {
    "label": "글꼴 크기",
    "description": "다른 스타일 요소는 유지하고 글꼴만 조정합니다. TTFFontPath 사용자 지정 글꼴과 함께 쓰기 좋습니다."
  },
  "Menu.TTFFontPath": {
    "label": "TTF 글꼴 경로",
    "description": "고품질 글꼴 경로입니다. UseHQFont=true가 필요하며 고정폭 글꼴을 권장합니다. 예: C:\\Windows\\Fonts\\comic.ttf"
  },
  "Menu.DisableSplash": {
    "label": "시작 안내 숨기기",
    "description": "실행 시 시작 안내 메시지를 숨깁니다."
  },
  "Menu.ShowFps": {
    "label": "FPS 표시",
    "description": "FPS 오버레이를 활성화합니다."
  },
  "Menu.FpsScale": {
    "label": "FPS 배율",
    "description": "게임 내 FPS 오버레이의 크기 배율입니다."
  },
  "Menu.FpsOverlayPos": {
    "label": "FPS 표시 위치",
    "description": "FPS 오버레이의 위치입니다."
  },
  "Menu.FpsOverlayType": {
    "label": "FPS 표시 형식",
    "description": "FPS 오버레이의 표시 형식입니다."
  },
  "Menu.FpsShortcutKey": {
    "label": "FPS 단축키",
    "description": "FPS 오버레이 단축키입니다. 기본값은 Page Up(0x21)입니다."
  },
  "Menu.FpsCycleShortcutKey": {
    "label": "FPS 형식 전환 단축키",
    "description": "FPS 표시 형식 전환 단축키입니다. 기본값은 Page Down(0x22)입니다."
  },
  "Menu.FpsOverlayHorizontal": {
    "label": "FPS 가로 배치",
    "description": "FPS 오버레이를 가로로 배치합니다."
  },
  "Menu.FpsOverlayAlpha": {
    "label": "FPS 배경 불투명도",
    "description": "FPS 오버레이 배경의 알파값입니다."
  },
  "Menu.FGShortcutKey": {
    "label": "프레임 생성 단축키",
    "description": "프레임 생성 켜기/끄기 단축키입니다. 기본값은 End(0x23)입니다."
  },
  "Menu.LightTheme": {
    "label": "밝은 테마",
    "description": "메뉴에 밝은 테마를 적용합니다."
  },
  "Menu.AccentColorR": {
    "label": "강조색 빨강",
    "description": "0.0~1.0 범위입니다. 기본 강조색 RGB는 0.0, 0.4, 0.77(파랑)입니다."
  },
  "Menu.AccentColorG": {
    "label": "강조색 초록",
    "description": "강조색의 초록 성분입니다. 범위: 0.0~1.0."
  },
  "Menu.AccentColorB": {
    "label": "강조색 파랑",
    "description": "강조색의 파랑 성분입니다. 범위: 0.0~1.0."
  },
  "Menu.BGColorR": {
    "label": "배경색 빨강",
    "description": "0.0~1.0 범위입니다. 기본 배경색 RGB는 0.0, 0.0, 0.0(검정)입니다."
  },
  "Menu.BGColorG": {
    "label": "배경색 초록",
    "description": "배경색의 초록 성분입니다. 범위: 0.0~1.0."
  },
  "Menu.BGColorB": {
    "label": "배경색 파랑",
    "description": "배경색의 파랑 성분입니다. 범위: 0.0~1.0."
  },
  "Menu.BGColorA": {
    "label": "배경 불투명도",
    "description": "0은 투명, 1은 불투명입니다. 기본값은 0.93입니다."
  },
  "Spoofing.SpoofedVendorId": {
    "label": "위장 공급업체 ID",
    "description": "위장할 VendorID입니다."
  },
  "Spoofing.SpoofedDeviceId": {
    "label": "위장 장치 ID",
    "description": "위장할 DeviceID입니다. 예: 0x2684=RTX 4090, 0xE20B=Arc B580, 0x7550=RX 9070 XT."
  },
  "Spoofing.TargetVendorId": {
    "label": "대상 공급업체 ID",
    "description": "위장 적용 대상의 VendorID입니다."
  },
  "Spoofing.TargetDeviceId": {
    "label": "대상 장치 ID",
    "description": "위장 적용 대상의 DeviceID입니다."
  },
  "Spoofing.SpoofedGPUName": {
    "label": "위장 GPU 이름",
    "description": "예: NVIDIA GeForce RTX 4090, Intel Arc B580 Graphics, AMD Radeon RX 9070 XT."
  },
  "Spoofing.StreamlineSpoofing": {
    "label": "Streamline GPU 위장",
    "description": "게임 전체의 DXGI 위장을 꺼도 Streamline에서 GPU를 위장합니다. 전체 위장 없이 Fakenvapi 또는 일부 DLSS/DLSSG 기능을 사용할 수 있습니다."
  },
  "Spoofing.Dxgi": {
    "label": "DXGI GPU 위장",
    "description": "DXGI에서 NVIDIA GPU로 위장합니다. 위의 공급업체 설정으로 다른 제조사도 지정할 수 있습니다."
  },
  "Spoofing.DxgiFactoryWrapping": {
    "label": "DXGI 팩터리 래핑",
    "description": "후킹 대신 DxgiFactory 래핑을 사용합니다. 다른 모드와 함께 쓰는 NVIDIA GPU에 도움이 되거나 문제를 일으킬 수 있습니다."
  },
  "Spoofing.DxgiBlacklist": {
    "label": "DXGI 제외 목록",
    "description": "목록의 호출 함수에서는 GPU 위장을 생략합니다. 이후 호출 전체에 영향을 줄 수 있으며 Linux에서는 작동하지 않습니다. 구분자는 파이프입니다."
  },
  "Spoofing.DxgiVRAM": {
    "label": "DXGI VRAM 위장",
    "description": "DXGI에 보고할 VRAM 용량입니다."
  },
  "Spoofing.Vulkan": {
    "label": "Vulkan GPU 위장",
    "description": "Vulkan에서 NVIDIA GPU로 위장합니다. 위의 공급업체 설정으로 다른 제조사도 지정할 수 있습니다."
  },
  "Spoofing.VulkanExtensionSpoofing": {
    "label": "Vulkan 확장 위장",
    "description": "Vulkan에서 NVIDIA 확장을 위장합니다."
  },
  "Spoofing.VulkanVRAM": {
    "label": "Vulkan VRAM 위장",
    "description": "Vulkan에 보고할 VRAM 용량입니다."
  },
  "Spoofing.SpoofHAGS": {
    "label": "HAGS 위장",
    "description": "하드웨어 가속 GPU 스케줄링을 위장합니다. Nukem 모드에 필요하며 RTX 40 시리즈에서 HAGS를 끄고 DLSSG를 사용할 수 있게 합니다."
  },
  "Spoofing.D3DFeatureLevel": {
    "label": "D3D 기능 수준",
    "description": "요청된 D3D 기능 수준을 덮어씁니다."
  },
  "Spoofing.UEIntelAtomics": {
    "label": "UE Intel 원자 연산",
    "description": "Intel GPU에서 위장 시 UE 게임의 DirectX 12 미지원 오류를 방지합니다."
  },
  "Spoofing.Registry": {
    "label": "레지스트리 GPU 위장",
    "description": "레지스트리 수준에서 VendorID, DeviceID, 드라이버 버전을 위장합니다."
  },
  "Spoofing.RegistryDriver": {
    "label": "레지스트리 드라이버 버전",
    "description": "레지스트리에 표시할 드라이버 버전입니다."
  },
  "Spoofing.User32": {
    "label": "User32 GPU 위장",
    "description": "User32 수준에서 VendorID 및 DeviceID를 위장합니다."
  },
  "Plugins.Path": {
    "label": "플러그인 경로",
    "description": "dxgi.dll, winmm.dll 등 같은 파일명의 플러그인을 검색할 경로입니다."
  },
  "Plugins.LoadAsiPlugins": {
    "label": "ASI 플러그인 로드",
    "description": "plugins 폴더의 *.asi 파일을 OptiScaler가 불러오도록 합니다."
  },
  "Plugins.LateAsiPluginsDelay": {
    "label": "지연 ASI 로드 대기 시간",
    "description": "지연 로드 ASI를 주입하기 전 대기 시간입니다. 확장자 앞에 -loadlate를 붙이면 지연 로드합니다. 예: myplugin-loadlate.asi"
  },
  "Plugins.LoadSpecialK": {
    "label": "Special K 로드",
    "description": "실행 파일 폴더의 SpecialK64.dll을 불러옵니다. 옆에 빈 SpecialK.dxgi 파일이 필요합니다. 안정성 때문에 OptiFG, Streamline DLSSG 또는 FSR FG 입력 사용 중에는 불러오지 않습니다."
  },
  "Plugins.LoadReshade": {
    "label": "ReShade 로드",
    "description": "실행 파일 폴더의 ReShade64.dll을 불러옵니다. DLL 이름을 바꿔 OptiScaler 옆에 넣고 true로 설정하세요. d3d12-ReShade64.dll도 허용합니다. INI에서는 LoadReshade 또는 LoadReShade로 표기됩니다."
  },
  "NvApi.OverrideNvapiDll": {
    "label": "NvAPI 로딩 재정의",
    "description": "nvapi64.dll을 불러오는 동작을 재정의합니다."
  },
  "NvApi.DisableFlipMetering": {
    "label": "Flip Metering 사용 안 함",
    "description": "NukemFG 사용 시 NVIDIA Flip Metering으로 인한 두꺼운 프레임 시간 그래프를 수정합니다. Fakenvapi가 필요합니다."
  },
  "NvApi.DontUseFakenvapiForXeLLOnNvidia": {
    "label": "NVIDIA XeLL 변환 제외",
    "description": "NVIDIA GPU에서 fakenvapi로 Reflex를 XeLL로 변환하지 않습니다."
  },
  "Dx11withDx12.UseDelayedInit": {
    "label": "초기화 지연",
    "description": "DX11/DX12 연동 기능 생성 중 일부 작업을 지연해 호환성을 높입니다."
  },
  "Dx11withDx12.DontUseNTShared": {
    "label": "NT 공유 리소스 사용 안 함",
    "description": "더 낮은 수준의 D3D11_RESOURCE_MISC_SHARED를 우선 사용합니다. 성능이 나아질 수 있지만 호환성이 낮아질 수 있습니다."
  },
  "Hooks.EarlyHooking": {
    "label": "조기 후킹",
    "description": "커널 함수를 일찍 후킹합니다. 호환성 문제가 발생할 수 있습니다."
  },
  "Hooks.HookOriginalNvngxOnly": {
    "label": "원본 NVNGX만 후킹",
    "description": "로컬 nvngx 대신 레지스트리에 등록된 nvngx만 후킹합니다. Uniscaler와 FG 조합에 필요합니다."
  },
  "Hooks.UseNtdllHooks": {
    "label": "ntdll만 후킹",
    "description": "kernel32.dll 및 kernelbase.dll 대신 ntdll.dll 함수만 후킹합니다."
  },
  "Sharpness.OverrideSharpness": {
    "label": "선명도 재정의",
    "description": "DLSS 선명도 매개변수를 고정 Sharpness 값으로 덮어씁니다."
  },
  "Sharpness.Sharpness": {
    "label": "선명도",
    "description": "선명화 강도입니다."
  },
  "OutputScaling.Enabled": {
    "label": "출력 크기 조정 활성화",
    "description": "DX12 및 DX12 기반 DX11 백엔드에서 출력 크기 조정을 사용합니다."
  },
  "OutputScaling.Multiplier": {
    "label": "출력 배율",
    "description": "출력 크기 조정 비율입니다."
  },
  "OutputScaling.Downscaler": {
    "label": "다운스케일러",
    "description": "출력 크기 조정에 사용할 다운스케일러입니다."
  },
  "CAS.Enabled": {
    "label": "CAS 활성화",
    "description": "RCAS 선명화를 활성화합니다."
  },
  "CAS.MotionSharpnessEnabled": {
    "label": "움직임 기반 선명화",
    "description": "움직임 기반 선명화를 활성화합니다."
  },
  "CAS.MotionSharpness": {
    "label": "움직임 선명도",
    "description": "움직임 길이에 따라 선명도를 더하거나 줄입니다."
  },
  "CAS.MotionThreshold": {
    "label": "움직임 임계값",
    "description": "움직임 기반 선명화를 적용하기 시작할 픽셀 이동량입니다."
  },
  "CAS.MotionScaleLimit": {
    "label": "최대 선명도 이동량",
    "description": "최대 MotionSharpness에 도달하는 이동량입니다. MotionThreshold와 이 값 사이에서는 선명도를 비례 조정합니다."
  },
  "CAS.ContrastEnabled": {
    "label": "대비 기반 선명화",
    "description": "대비가 높은 영역의 선명도를 높입니다."
  },
  "CAS.Contrast": {
    "label": "대비 선명도",
    "description": "값이 클수록 고대비 영역을 더 선명하게 합니다. 높은 선명도와 함께 큰 값을 쓰면 화면 깨짐이 발생할 수 있습니다."
  },
  "CAS.SharpenerDebug": {
    "label": "선명화 디버그",
    "description": "붉은색은 선명도 증가, 초록색은 감소, 파란색은 깊이 기반 감지 경계입니다."
  },
  "CAS.UseDepthAwareSharpen": {
    "label": "깊이 기반 RCAS 선명화",
    "description": "깊이 정보를 사용해 물체 경계의 과도한 선명화와 테두리 현상을 줄입니다."
  },
  "CAS.UseDASDepthAwareSharpen": {
    "label": "깊이 기반 DAS 선명화",
    "description": "방향성 선명화에 깊이 정보를 사용해 물체 경계의 왜곡을 줄입니다."
  },
  "CAS.DADepthIsLinear": {
    "label": "선형 깊이 입력",
    "description": "입력 깊이가 실제 거리에 비례하는 선형 값일 때 켭니다. 잘못 지정하면 경계 감지가 깨질 수 있습니다."
  },
  "CAS.DADepthScale": {
    "label": "깊이 경계 배율",
    "description": "값이 크면 물체 경계 선명화를 더 강하게 억제해 후광을 줄입니다. 작으면 더 선명하지만 부작용이 생길 수 있습니다."
  },
  "CAS.DADepthBias": {
    "label": "깊이 경계 바이어스",
    "description": "경계 감지 전 무시할 작은 깊이 차이입니다. 크면 잡음/깜빡임이 줄고, 작으면 미세한 디테일을 보존하지만 깊이 잡음에 민감합니다."
  },
  "CAS.DAClampOutput": {
    "label": "출력 범위 제한",
    "description": "최종 영상을 [0, 1]로 제한해 밝은 후광이나 음수 색상 등의 부작용을 방지합니다. LDR에 권장하며 HDR은 톤 매핑에 따라 선택합니다."
  },
  "Log.LogToFile": {
    "label": "파일에 로그 기록",
    "description": "로그 파일을 생성합니다."
  },
  "Log.LogLevel": {
    "label": "로그 수준",
    "description": "파일에 기록할 로그 상세 수준입니다."
  },
  "Log.LogToConsole": {
    "label": "콘솔에 로그 기록",
    "description": "성능 때문에 콘솔 로그 수준은 항상 2(정보)입니다."
  },
  "Log.LogToNGX": {
    "label": "NGX 로그 기록",
    "description": "NVNGX API에 로그를 기록합니다."
  },
  "Log.LogToDebug": {
    "label": "디버그 출력에 로그 기록",
    "description": "디버그 출력에 로그를 기록합니다."
  },
  "Log.OpenConsole": {
    "label": "로그 콘솔 열기",
    "description": "로그용 콘솔 창을 엽니다."
  },
  "Log.SingleFile": {
    "label": "단일 로그 파일",
    "description": "false이면 OptiScaler 실행 세션마다 새 로그 파일을 만듭니다."
  },
  "Log.LogFileName": {
    "label": "로그 파일명",
    "description": "로그 파일명이나 전체 경로를 지정할 수 있습니다."
  },
  "Log.LogAsync": {
    "label": "비동기 로그",
    "description": "비동기 로그 기록을 활성화합니다."
  },
  "Log.LogAsyncThreads": {
    "label": "비동기 로그 스레드",
    "description": "비동기 로그 기록에 사용할 스레드 수입니다."
  },
  "InitFlags.AutoExposure": {
    "label": "자동 노출",
    "description": "초기화 플래그에 ENABLE_AUTOEXPOSURE를 추가합니다. 일부 Unreal Engine 게임의 어두운 영역 색상을 수정합니다."
  },
  "InitFlags.HDR": {
    "label": "HDR 입력",
    "description": "초기화 플래그에 HDR_INPUT_COLOR를 추가합니다."
  },
  "InitFlags.DepthInverted": {
    "label": "깊이 반전",
    "description": "초기화 플래그에 INVERTED_DEPTH를 추가합니다."
  },
  "InitFlags.JitterCancellation": {
    "label": "지터 모션 벡터",
    "description": "초기화 플래그에 JITTERED_MV를 추가합니다."
  },
  "InitFlags.DisplayResolution": {
    "label": "표시 해상도 모션 벡터",
    "description": "초기화 플래그에 HIGH_RES_MV를 추가합니다."
  },
  "InitFlags.DisableReactiveMask": {
    "label": "반응성 마스크 사용 안 함",
    "description": "초기화 플래그에서 RESPONSIVE_PIXEL_MASK를 제거합니다."
  },
  "UpscaleRatio.UpscaleRatioOverrideEnabled": {
    "label": "업스케일 비율 재정의 활성화",
    "description": "내부 렌더링 해상도 재정의를 활성화합니다."
  },
  "UpscaleRatio.UpscaleRatioOverrideValue": {
    "label": "업스케일 비율",
    "description": "강제로 사용할 업스케일 비율입니다."
  },
  "QualityOverrides.QualityRatioOverrideEnabled": {
    "label": "품질별 비율 재정의 활성화",
    "description": "품질 모드별 사용자 지정 업스케일 비율을 사용합니다."
  },
  "QualityOverrides.QualityRatioDLAA": {
    "label": "DLAA 비율",
    "description": "기본값: 1.0."
  },
  "QualityOverrides.QualityRatioUltraQuality": {
    "label": "최고 품질 비율",
    "description": "기본값: 1.3."
  },
  "QualityOverrides.QualityRatioQuality": {
    "label": "품질 비율",
    "description": "기본값: 1.5."
  },
  "QualityOverrides.QualityRatioBalanced": {
    "label": "균형 비율",
    "description": "기본값: 1.7."
  },
  "QualityOverrides.QualityRatioPerformance": {
    "label": "성능 비율",
    "description": "기본값: 2.0."
  },
  "QualityOverrides.QualityRatioUltraPerformance": {
    "label": "최고 성능 비율",
    "description": "기본값: 3.0."
  },
  "DRS.DrsMinOverrideEnabled": {
    "label": "동적 해상도 최솟값 재정의",
    "description": "DRS 최소 해상도를 렌더링 해상도로 제한합니다."
  },
  "DRS.DrsMaxOverrideEnabled": {
    "label": "동적 해상도 최댓값 재정의",
    "description": "DRS 최대 해상도를 렌더링 해상도로 제한합니다."
  },
  "HDR.ForceHDR": {
    "label": "HDR 강제",
    "description": "HDR 색 공간을 강제로 사용합니다."
  },
  "HDR.UseHDR10": {
    "label": "HDR10 사용",
    "description": "DXGI_FORMAT_R16G16B16A16_FLOAT 대신 DXGI_FORMAT_R10G10B10A2_UNORM을 사용합니다."
  },
  "HDR.SkipColorSpace": {
    "label": "HDR 색 공간 설정 생략",
    "description": "HDR 색 공간 설정을 건너뜁니다."
  },
  "V-Sync.OverrideVsync": {
    "label": "수직 동기화 재정의",
    "description": "수직 동기화 제어를 활성화합니다."
  },
  "V-Sync.ForceVsync": {
    "label": "수직 동기화 강제",
    "description": "수직 동기화 값을 강제로 지정합니다."
  },
  "V-Sync.SyncInterval": {
    "label": "동기화 간격",
    "description": "수직 동기화의 동기화 간격입니다."
  },
  "Anisotropy.AnisotropyOverride": {
    "label": "이방성 필터링 재정의",
    "description": "텍스처의 최대 이방성 필터링 수준을 덮어씁니다."
  },
  "Anisotropy.ModifyComparison": {
    "label": "비교 필터 변경",
    "description": "비교 필터를 이방성 필터로 바꿉니다."
  },
  "Anisotropy.ModifyMinMax": {
    "label": "최소/최대 필터 변경",
    "description": "최소/최대 필터를 이방성 필터로 바꿉니다."
  },
  "Anisotropy.SkipPointFilter": {
    "label": "포인트 필터 제외",
    "description": "포인트 필터에는 재정의를 적용하지 않습니다."
  },
  "Mipmap.MipmapBiasOverride": {
    "label": "밉맵 바이어스 재정의",
    "description": "밉맵 LOD 바이어스 값을 덮어씁니다."
  },
  "Mipmap.MipmapBiasFixedOverride": {
    "label": "밉맵 고정 바이어스",
    "description": "LOD 바이어스를 고정값으로 사용합니다."
  },
  "Mipmap.MipmapBiasScaleOverride": {
    "label": "밉맵 배율 바이어스",
    "description": "재정의 값을 배율로 사용합니다."
  },
  "Mipmap.MipmapBiasOverrideAll": {
    "label": "모든 텍스처에 밉맵 재정의",
    "description": "일반적으로 음수 값에만 적용하는 재정의를 모든 텍스처에 적용합니다."
  },
  "ProcessFilter.TargetProcessName": {
    "label": "대상 프로세스명",
    "description": "이 프로세스에만 주입합니다. 대소문자를 구분하지 않습니다. 예: endfield.exe."
  },
  "ProcessFilter.ProcessExclusionList": {
    "label": "제외 프로세스 목록",
    "description": "이 프로세스에는 주입하지 않습니다. 대소문자를 구분하지 않으며 파이프(|)로 구분합니다. 기본 제외 목록은 Config.h의 ProcessFilter를 따릅니다."
  },
  "Hotfix.CheckForUpdate": {
    "label": "업데이트 확인",
    "description": "GitHub에서 최신 버전을 확인합니다."
  },
  "Hotfix.DisableOverlays": {
    "label": "게임 오버레이 차단",
    "description": "Steam 및 Epic 오버레이를 차단합니다. Steam Input도 차단됩니다."
  },
  "Hotfix.ManualInputPolling": {
    "label": "수동 입력 폴링",
    "description": "WndProc 후킹 대신 수동으로 입력을 확인합니다. 입력 인식 문제를 개선할 수 있지만 메뉴가 열렸을 때 게임 입력을 차단할 수 없습니다."
  },
  "Hotfix.SimulateWaitableObject": {
    "label": "대기 가능 객체 모사",
    "description": "프레임 생성 스왑체인용 대기 가능 객체의 이벤트 신호를 모사합니다."
  },
  "Hotfix.CreateD3D12DeviceForLuma": {
    "label": "Luma용 D3D12 장치 생성",
    "description": "ReShade 로드를 지연하고 D3D12 장치를 먼저 만듭니다. Luma 및 일부 ReShade 모드의 경고/충돌을 방지합니다."
  },
  "Hotfix.PreferDedicatedGpu": {
    "label": "고성능 GPU 우선",
    "description": "고성능 GPU를 강제로 사용하도록 시도합니다."
  },
  "Hotfix.PreferFirstDedicatedGpu": {
    "label": "첫 고성능 GPU 우선",
    "description": "첫 번째 고성능 GPU만 보고합니다."
  },
  "Hotfix.RoundInternalResolution": {
    "label": "내부 해상도 반올림",
    "description": "내부 렌더링 너비와 높이를 이 값의 배수로 맞춥니다."
  },
  "Hotfix.SkipFirstFrames": {
    "label": "초기 프레임 생략",
    "description": "처음 n개 프레임의 업스케일링을 건너뜁니다."
  },
  "Hotfix.RestoreComputeSignature": {
    "label": "컴퓨트 시그니처 복원",
    "description": "업스케일링 후 마지막 컴퓨트 시그니처를 복원합니다."
  },
  "Hotfix.RestoreGraphicSignature": {
    "label": "그래픽 시그니처 복원",
    "description": "업스케일링 후 마지막 그래픽 시그니처를 복원합니다."
  },
  "Hotfix.ExtendedStateRestore": {
    "label": "확장 상태 복원",
    "description": "시그니처 변경을 추적해 완전히 복원합니다. 바인드리스 게임에 유용합니다."
  },
  "Hotfix.UsePrecompiledShaders": {
    "label": "사전 컴파일 셰이더",
    "description": "RCAS, 출력 크기 조정, 마스크 바이어스에 사전 컴파일한 셰이더를 사용합니다."
  },
  "Hotfix.ColorResourceBarrier": {
    "label": "색상 리소스 상태",
    "description": "AMD GPU의 주로 UE 게임에서 무지개색 화면을 수정합니다. UE 게임은 4(D3D12_RESOURCE_STATE_RENDER_TARGET)를 사용하세요."
  },
  "Hotfix.MotionVectorResourceBarrier": {
    "label": "모션 벡터 리소스 상태",
    "description": "AMD GPU의 UE 게임은 8(D3D12_RESOURCE_STATE_UNORDERED_ACCESS)을 사용하세요."
  },
  "Hotfix.DepthResourceBarrier": {
    "label": "깊이 리소스 상태",
    "description": "깊이 텍스처의 리소스 상태입니다."
  },
  "Hotfix.ColorMaskResourceBarrier": {
    "label": "색상 마스크 리소스 상태",
    "description": "색상 마스크 텍스처의 리소스 상태입니다."
  },
  "Hotfix.ExposureResourceBarrier": {
    "label": "노출 리소스 상태",
    "description": "노출 텍스처의 리소스 상태입니다."
  },
  "Hotfix.OutputResourceBarrier": {
    "label": "출력 리소스 상태",
    "description": "출력 텍스처의 리소스 상태입니다."
  }
};

export function localizeOption(option: OptionMeta): OptionMeta {
  const id = `${option.section}.${option.key}`;
  const display = KO_OPTIONS[id] ?? V10_LABELS[id];
  if (!display) return option;
  // These objects are cached by INI key. Resolve their display text lazily so
  // a language change also updates the search index and open setting panels.
  return {
    ...option,
    get label() { return t(display.label); },
    get description() { return t(display.description); },
  };
}
