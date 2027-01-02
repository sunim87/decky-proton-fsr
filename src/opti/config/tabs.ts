import { GENERATED_OPTIONS } from "./generatedSchema";
import v10Options from "../../../opti/py_modules/optiscaler/v10_options.json";
import { localizeOption } from "./koOptions";
import { t } from "../../locale";
import type { ConfigValues, OptionMeta } from "../types";

export interface TabDefinition {
  id: string;
  title: string;
  /** INI sections shown on this tab, in display order. */
  sections: string[];
  blurb?: string;
}

/** Friendlier headings than the raw INI section names. */
export const SECTION_TITLES: Record<string, string> = {
  Upscalers: "업스케일러 선택",
  FrameGen: "프레임 생성",
  FSRFG: "FSR 프레임 생성",
  XeFG: "XeSS 프레임 생성",
  OptiFG: "OptiFG 및 HUD 보정",
  FlipMeter: "AMD 플립 미터 출력",
  DLSSG: "DLSSG 프레임 생성",
  NvngxFG: "Nvngx 프레임 생성",
  Reprojection: "재투영",
  fakenvapi: "Reflex 대체 (fakenvapi)",
  Nukems: "Nukem's dlssg-to-fsr3",
  FSRFGInputs: "FSR 프레임 생성 입력",
  Inputs: "업스케일러 입력",
  Framerate: "프레임 제한",
  XeSS: "XeSS",
  FSR: "FSR / FidelityFX",
  DLSS: "DLSS",
  DLSSD: "DLSS 레이 재구성",
  Libraries: "라이브러리 경로",
  Menu: "게임 내 오버레이",
  Spoofing: "GPU 위장",
  Plugins: "ASI 플러그인",
  NvApi: "NvAPI",
  Dx11withDx12: "DX12 기반 DX11",
  Hooks: "후킹",
  Sharpness: "선명도",
  OutputScaling: "출력 크기 조정",
  CAS: "대비 적응형 선명화",
  Log: "로그 기록",
  InitFlags: "초기화 플래그",
  UpscaleRatio: "업스케일 비율 재정의",
  QualityOverrides: "품질별 비율 재정의",
  DRS: "동적 해상도",
  HDR: "HDR",
  "V-Sync": "수직 동기화",
  Anisotropy: "이방성 필터링",
  Mipmap: "밉맵 바이어스",
  ProcessFilter: "프로세스 필터",
  Hotfix: "핫픽스 및 우회 설정",
};

export const TABS: TabDefinition[] = [
  {
    id: "framegen",
    title: "프레임 생성",
    sections: ["FrameGen", "FSRFG", "XeFG", "FlipMeter", "DLSSG", "NvngxFG", "Nukems", "FSRFGInputs", "Reprojection"],
    blurb:
      "프레임 생성 입력(프레임 공급 경로)과 출력(프레임 생성기)을 선택하세요.",
  },
  {
    id: "upscaling",
    title: "업스케일링",
    sections: [
      "Upscalers",
      "Inputs",
      "FSR",
      "XeSS",
      "DLSS",
      "DLSSD",
      "OutputScaling",
      "UpscaleRatio",
      "QualityOverrides",
      "DRS",
    ],
    blurb: "게임이 요청하는 업스케일러를 대체할 백엔드입니다.",
  },
  {
    id: "hudfix",
    title: "HUD 보정",
    sections: ["OptiFG"],
    blurb: "프레임 생성 사용 시 UI 잔상과 깜빡임을 보정합니다.",
  },
  {
    id: "image",
    title: "화질",
    sections: ["Sharpness", "CAS", "HDR", "InitFlags", "Anisotropy", "Mipmap", "V-Sync", "Framerate"],
  },
  {
    id: "compat",
    title: "호환성",
    sections: [
      "Spoofing",
      "Hotfix",
      "Hooks",
      "NvApi",
      "fakenvapi",
      "Dx11withDx12",
      "Plugins",
      "ProcessFilter",
      "Libraries",
    ],
    blurb: "게임별 호환성 우회 설정입니다. 위키에서 안내하는 경우에만 변경하세요.",
  },
  { id: "overlay", title: "오버레이", sections: ["Menu", "Log"] },
];

/** Options surfaced at the top of a tab and in the quick panel. */
export const FEATURED: Record<string, string[]> = {
  framegen: ["FrameGen.Enabled", "FrameGen.FGInput", "FrameGen.FGOutput", "FrameGen.FTInput"],
  upscaling: ["Upscalers.Dx12Upscaler", "Upscalers.Dx11Upscaler", "Upscalers.VulkanUpscaler"],
  hudfix: ["OptiFG.HUDFix", "OptiFG.HUDFixExtended", "OptiFG.HUDLimit"],
  image: ["Sharpness.OverrideSharpness", "Sharpness.Sharpness", "Framerate.FramerateLimit"],
  compat: ["Spoofing.Dxgi", "Spoofing.StreamlineSpoofing"],
  overlay: ["Menu.OverlayMenu", "Menu.ShowFps", "Log.LogToFile"],
};

/** Quick controls shown in the Quick Access panel while a game is running. */
export const QUICK_KEYS = [
  "FrameGen.Enabled",
  "FrameGen.FGInput",
  "FrameGen.FGOutput",
  "Upscalers.Dx12Upscaler",
  "Framerate.FramerateLimit",
];

const BY_ID = new Map<string, OptionMeta>();
const V10_BY_ID = new Map<string, OptionMeta>();
const BY_SECTION = new Map<string, OptionMeta[]>();

for (const source of GENERATED_OPTIONS) {
  const option = localizeOption(source);
  BY_ID.set(`${option.section}.${option.key}`, option);
  const list = BY_SECTION.get(option.section) ?? [];
  list.push(option);
  BY_SECTION.set(option.section, list);
}

export const optionById = (id: string): OptionMeta | undefined => BY_ID.get(id);
export const optionsInSection = (section: string): OptionMeta[] => BY_SECTION.get(section) ?? [];

/** Detect a v10 template even if a missing loader prevents SDK detection. */
export const isNightlyConfig = (values: ConfigValues) =>
  values.FSR?.Fsr4Model !== undefined && values.FSR?.Fsr4GpuSupport !== undefined;

export function fp8Conflict(values: ConfigValues, option: OptionMeta, value: string) {
  if (option.section !== "FSR" || !isNightlyConfig(values)) return false;
  const limited = (support: string) => ["2", "3", "4"].includes(support);
  return (option.key === "Fsr4Model" && value === "0" && limited(values.FSR.Fsr4GpuSupport)) ||
    (option.key === "Fsr4GpuSupport" && limited(value) && values.FSR.Fsr4Model === "0");
}

const nightlyFsr: OptionMeta[] = [
  {
    section: "FSR", key: "Fsr4GpuSupport", type: "enum", default: "0",
    get label() { return t("FSR 4 GPU 지원 설정"); },
    get description() { return t("GPU 자동 감지를 재정의합니다. INT8로 제한하면 FP8을 사용할 수 없습니다."); },
    options: ["0", "1", "2", "3", "4"],
  },
  {
    section: "FSR", key: "Fsr4Model", type: "enum", default: "auto",
    get label() { return t("FSR 4 모델"); },
    get description() { return t("자동은 GPU가 지원하는 모델을 선택합니다."); },
    options: ["0", "1", "2", "3"],
  },
];

// Keep v10's native DX11 fsr31. DX12, Vulkan and the interop variants use ffx.
const nightlyUpscalers = GENERATED_OPTIONS.filter(option => option.section === "Upscalers").map(option => localizeOption({
  ...option,
  // v10 picks DLSS, FSR 4 or XeSS by GPU instead of always starting with XeSS.
  default: option.key === "Dx12Upscaler" ? "auto" : option.default,
  options: option.options?.map(value => {
    if (value === "fsr31_12") return "ffx_12";
    return value === "fsr31" && option.key !== "Dx11Upscaler" ? "ffx" : value;
  }),
}));

/**
 * v10 definitions shared with the backend validator: options that are new there,
 * and 0.9.5 ones whose choices, limits or default changed.
 */
const V10_BY_SECTION = new Map<string, OptionMeta[]>();
for (const entry of v10Options as Omit<OptionMeta, "label" | "description">[]) {
  const id = `${entry.section}.${entry.key}`;
  const stable = GENERATED_OPTIONS.find(option => option.section === entry.section && option.key === entry.key);
  const option = localizeOption({
    label: stable?.label ?? entry.key, description: stable?.description ?? "",
    optionLabels: stable?.optionLabels, ...entry,
  });
  V10_BY_ID.set(id, option);
  V10_BY_SECTION.set(entry.section, [...(V10_BY_SECTION.get(entry.section) ?? []), option]);
}

/** The definition that applies to this installation. */
export const optionFor = (id: string, values: ConfigValues): OptionMeta | undefined =>
  (isNightlyConfig(values) ? V10_BY_ID.get(id) : undefined) ?? BY_ID.get(id);

export function configOptions(section: string, values: ConfigValues): OptionMeta[] {
  const stable = optionsInSection(section);
  if (!isNightlyConfig(values)) return stable;
  const base = section === "Upscalers" ? nightlyUpscalers : section === "FSR" ? [...stable, ...nightlyFsr] : stable;
  const changed = V10_BY_SECTION.get(section) ?? [];
  const candidates = [
    ...base.map(option => V10_BY_ID.get(`${section}.${option.key}`) ?? option),
    ...changed.filter(option => !base.some(item => item.key === option.key)),
  ];
  // The latest v10 INI can drop a 0.9.5 key. Keep it out of search and reset as well.
  return candidates.filter(option => values[section]?.[option.key] !== undefined &&
    !(section === "FSR" && ["Fsr4ForceEnableInt8", "Fsr4Update", "Fsr4EnableDebugView"].includes(option.key)));
}
export const sectionTitle = (section: string): string => t(SECTION_TITLES[section] ?? section);

/** Sections that exist in the INI but are not on any tab. */
export const UNGROUPED_SECTIONS = Array.from(BY_SECTION.keys()).filter(
  (section) => !TABS.some((tab) => tab.sections.includes(section))
);
