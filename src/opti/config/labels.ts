/**
 * Human-readable names for INI values.
 *
 * These follow OptiScaler's own overlay word for word, taken from the shipped
 * release's `menu/menu_common.cpp` (`GetBackendName` and the FG Input/Output
 * combos, vendored under `asi/optiscaler_ref/`). Inventing friendlier names
 * here would be actively harmful: the whole point of this plugin is that the
 * user can set something from the Deck UI and then recognise it when they open
 * the in-game overlay.
 */

import { V10_VALUE_LABELS } from "./v10Labels";

/** `GetBackendName` in menu_common.cpp. */
export const UPSCALER_LABELS: Record<string, string> = {
  xess: "XeSS",
  fsr21: "FSR 2.1.2",
  fsr22: "FSR 2.2.1",
  // OptiScaler shows "FSR 3.X/4" when the GPU and settings make FSR 4 possible
  // and plain "FSR 3.X" otherwise; it is one backend either way.
  fsr31: "FSR 3.X/4",
  // v10 renamed the DX12 FidelityFX backend to `ffx`; the interop variants kept
  // the `_12` suffix. Same effect, different ids.
  ffx: "FSR 3.X/4",
  dlss: "DLSS",
  dlssd: "DLSSD",
  // DX11 / Vulkan interop variants
  xess_12: "XeSS (DX12 경유)",
  fsr21_12: "FSR 2.1.2 (DX12 경유)",
  fsr22_12: "FSR 2.2.1 (DX12 경유)",
  fsr31_12: "FSR 3.X/4 (DX12 경유)",
  ffx_12: "FSR 3.X/4 (DX12 경유)",
};

/** The FG Input combo. */
export const FG_INPUT_LABELS: Record<string, string> = {
  nofg: "프레임 생성 사용 안 함",
  nukems: "Nukem's DLSSG",
  fsrfg: "FSR 3.1 FG",
  dlssg: "DLSSG via Streamline",
  xefg: "XeFG",
  upscaler: "OptiFG (업스케일러)",
  fsrfg30: "FSR 3.0 FG",
  nvngxfg: "DLSSG via Nvngx",
};

/** The FG Output combo. */
export const FG_OUTPUT_LABELS: Record<string, string> = {
  nofg: "프레임 생성 사용 안 함",
  nukems: "FSR3-FG via Nukem's",
  fsrfg: "FSR FG",
  dlssg: "DLSSG",
  xefg: "XeFG",
  flipmeter: "AMD Flip Meter",
};

// OptiScaler builds these at runtime from the FidelityFX SDK it loaded
// ("FSR " + the SDK's own version name), so these are the versions the
// bundled release reports rather than a fixed list.
export const FSR_BACKEND_LABELS: Record<string, string> = {
  "0": "FSR 4.x (설치된 SDK)",
  "1": "FSR 3.1.5",
  "2": "FSR 2.3.4",
};

/** The overlay's own "FSR4 Preset" combo, plus what its help marker says each
 * one is for (menu_common.cpp: "Preset 0 is meant for FSR Native AA", …).
 *
 * The numbers are kept because that is how OptiScaler's overlay names them, and
 * because preset 0 is the one entry that is not just a quality hint: OptiScaler
 * uses the model itself to pick the FSR 4 preset, and it corrects 0 to 1 when
 * the feature's ratio is 1.29 or more (FSR4ModelSelection.cpp). Setting 0 from
 * here discards that correction, which is why the help text on the panel calls
 * it out. */
export const FSR4_PRESET_LABELS: Record<string, string> = {
  "0": "프리셋 0 — 네이티브 AA",
  "1": "프리셋 1 — 품질 / 최고 품질",
  "2": "프리셋 2 — 균형",
  "3": "프리셋 3 — 성능",
  "4": "프리셋 4 — 동적 해상도",
  "5": "프리셋 5 — 최고 성능",
};

/** Curated labels keyed by "Section.Key". Applied on top of generated ones. */
export const VALUE_LABELS: Record<string, Record<string, string>> = {
  ...V10_VALUE_LABELS,
  "Upscalers.Dx11Upscaler": UPSCALER_LABELS,
  "Upscalers.Dx12Upscaler": UPSCALER_LABELS,
  "Upscalers.VulkanUpscaler": UPSCALER_LABELS,
  "Upscalers.RRUpscaler": UPSCALER_LABELS,
  "FrameGen.FGInput": FG_INPUT_LABELS,
  "FrameGen.FGOutput": FG_OUTPUT_LABELS,
  "FrameGen.FTInput": {
    "0": "입력된 프레임 시간", "1": "Present 호출 간격", "2": "0으로 고정 (XeFG 전용)",
  },
  "FSR.UpscalerIndex": FSR_BACKEND_LABELS,
  "FSR.Fsr4Preset": FSR4_PRESET_LABELS,
  "FSR.Fsr4GpuSupport": {
    "0": "재정의 안 함", "1": "FP8", "2": "INT8", "3": "INT8 RDNA 2", "4": "INT8 Lite",
  },
  "FSR.Fsr4Model": { "0": "FP8", "1": "INT8", "2": "INT8 RDNA 2", "3": "INT8 Lite" },
  "FSR.Fsr4ForceEnableInt8": {
    "0": "사용 안 함", "1": "INT8 강제 적용", "2": "RDNA 2 INT8 강제 적용", "3": "INT8 Lite 강제 적용",
  },
  "Spoofing.SpoofedVendorId": {
    "0x10de": "NVIDIA (0x10DE)", "0x8086": "Intel (0x8086)", "0x1002": "AMD (0x1002)",
  },
  "FSR.FGIndex": { "0": "FSR 4.0.0", "1": "FSR 3.1.6" },
  "XeFG.InterpolationCount": { "1": "2X", "2": "3X", "3": "4X" },
};

export function curatedLabel(optionId: string, value: string): string | undefined {
  const labels = VALUE_LABELS[optionId];
  return labels && Object.prototype.hasOwnProperty.call(labels, value) ? labels[value] : undefined;
}
