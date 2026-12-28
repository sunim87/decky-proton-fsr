/** Translate display text only; never use the result as an INI value or identifier. */
import { t } from "../../locale";

const LABELS: Record<string, string> = {
  "game's default": "게임 기본값", "disabled": "꺼짐", "Disabled": "꺼짐",
  "true": "켜짐", "false": "꺼짐", "auto": "자동",
  "Balanced": "균형", "Performance": "성능", "Ultra Performance": "최고 성능",
  "Ultra Quality": "최고 품질", "Default": "기본값", "No override": "재정의 안 함",
  "Bottom Left": "왼쪽 아래", "Top Left": "왼쪽 위", "Top Right": "오른쪽 위",
  "Debug": "디버그", "Detailed": "상세", "Detailed + Graph": "상세 + 그래프",
  "Error": "오류", "Info": "정보", "Warning": "경고", "Trace": "추적",
  "Just FPS": "FPS만 표시", "Simple": "간단히", "For FSR Native AA": "FSR 네이티브 AA용",
  "around the target": "목표 근처", "at least the target": "목표 이상", "at most the target": "목표 이하",
  "Bicubic": "바이큐빅", "Model 3": "모델 3", "Model 4": "모델 4", "Model 5": "모델 5", "Model 6": "모델 6",
  "DLSS when capable gpu, FSR4 when capable gpu, XeSS otherwise": "지원 GPU에서는 DLSS 또는 FSR 4, 그 외에는 XeSS",
};
export function valueLabel(text: string): string {
  if (Object.prototype.hasOwnProperty.call(LABELS, text)) return t(LABELS[text]);
  return text.replace(/native DX11, Arc only|native DX11|native VK|native FSR|dx11on12|VKon12/g,
    part => t(BACKENDS[part]));
}

const BACKENDS: Record<string, string> = {
  "native DX11, Arc only": "네이티브 DX11, Arc 전용",
  "native DX11": "네이티브 DX11",
  "native VK": "네이티브 Vulkan",
  "native FSR": "네이티브 FSR",
  "dx11on12": "DX12 기반 DX11",
  "VKon12": "DX12 기반 Vulkan",
};

export function libraryLabel(name: string): string {
  return name.replace(/^Internal Storage$/, t("내부 저장소"))
    .replace(/^SD Card(?= \(|$)/, t("SD 카드"))
    .replace(/^External Drive(?= \(|$)/, t("외장 드라이브"))
    .replace(/^Non-Steam Games$/, t("비 Steam 게임"));
}
