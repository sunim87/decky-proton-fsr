/**
 * Basic mode: a handful of controls that each drive several INI keys.
 *
 * OptiScaler's real configuration is split across keys that only make sense
 * together — an upscaler choice is a backend id plus an FSR4 flag, frame
 * generation is an input plus an output. Basic mode presents the combination.
 */

import type { ConfigValues, Fsr4Sdk, GpuInfo, LiveStatus, OptionChange } from "../types";
import { UPSCALER_LABELS } from "./labels";
import { isNightlyConfig } from "./tabs";
import { AUTO, asBool, isAuto, providerIndex } from "./values";

export interface Preset {
  id: string;
  label: string;
  description?: string;
  /** Written when the preset is chosen. */
  changes: OptionChange[];
  /** Recognises the preset from the current INI values. */
  matches: (values: ConfigValues) => boolean;
}

const get = (values: ConfigValues, section: string, key: string) =>
  (values[section]?.[key] ?? AUTO).toLowerCase();

const change = (section: string, key: string, value: string): OptionChange => ({
  section,
  key,
  value,
});

// -- Upscaler ---------------------------------------------------------------

/** Sets the same backend for every graphics API so the game gets it whichever it uses. */
function upscalerPreset(
  id: string,
  label: string,
  description: string,
  dx12: string,
  dx11: string,
  vulkan: string,
  fsr4?: "off"
): Preset {
  const changes = [
    change("Upscalers", "Dx12Upscaler", dx12),
    change("Upscalers", "Dx11Upscaler", dx11),
    change("Upscalers", "VulkanUpscaler", vulkan),
  ];
  if (fsr4 === "off") {
    // "No override": leave the GPU checks alone, and run FSR 3.1.5 in the
    // backend where the FSR 4 index is not being asked for.
    changes.push(change("FSR", "Fsr4Update", "false"));
    changes.push(change("FSR", "UpscalerIndex", "1"));
  }
  return {
    id,
    label,
    description,
    changes,
    matches: (values) => {
      if (get(values, "Upscalers", "Dx12Upscaler") !== dx12) return false;
      if (fsr4 === undefined) return true;
      return providerIndex(get(values, "FSR", "UpscalerIndex")) === "1";

    },
  };
}

/** The faster Lite DLLs carry one INT8 model, which OptiScaler 0.9.5 selects with 1. */
export function isFastLite(build: string | null | undefined): boolean {
  return Boolean(build?.startsWith("cyboman-4.1.2l-"));
}

/** Which faster Lite DLL a build id names, or null for AMD's own. */
export function liteVariant(build: string | null | undefined): "exact" | "lossy" | null {
  const match = /^cyboman-4\.1\.2l-(exact|lossy)-/.exec(build ?? "");
  return match ? match[1] as "exact" | "lossy" : null;
}

/** The three Lite DLLs as the upscaler list names them. */
export const LITE_LABELS = {
  stock: "FSR 4.1.2 Lite 기본",
  exact: "FSR 4.1.2 Lite 화질 동일",
  lossy: "FSR 4.1.2 Lite 속도 우선",
} as const;
export type LiteMode = keyof typeof LITE_LABELS;

export function requestsLite(values: ConfigValues, model = "3"): boolean {
  if (get(values, "Upscalers", "Dx12Upscaler") === "ffx") {
    return providerIndex(get(values, "FSR", "UpscalerIndex")) === "0" &&
      get(values, "FSR", "Fsr4GpuSupport") === "4" && get(values, "FSR", "Fsr4Model") === "3" &&
      asBool(get(values, "FSR", "Fsr4DoNotLoadAmdxc64"));
  }
  return get(values, "Upscalers", "Dx12Upscaler") === "fsr31" &&
    providerIndex(get(values, "FSR", "UpscalerIndex")) === "0" &&
    ["false", "0"].includes(get(values, "FSR", "Fsr4Update")) &&
    get(values, "FSR", "Fsr4ForceEnableInt8") === model;
}

/** Match both DX12 paths and the companion API choices written by the installer. */
export function liteLayout(values: ConfigValues): Fsr4Sdk | null {
  const vulkan = get(values, "Upscalers", "VulkanUpscaler");
  if (get(values, "Upscalers", "Dx11Upscaler") === "ffx_12") {
    return (vulkan === "ffx" || vulkan === "ffx_12") &&
      get(values, "Libraries", "FfxDx12Path") === ".\\optiscaler\\amd_fidelityfx_loader_dx12.dll" &&
      get(values, "Libraries", "FfxDx12SRPath") === ".\\optiscaler\\amd_fidelityfx_upscaler_dx12.dll"
      ? "nightly" : null;
  }
  if (get(values, "Upscalers", "Dx11Upscaler") !== "fsr31_12") return null;
  if (vulkan !== "fsr31" && vulkan !== "fsr31_12") return null;
  const privateSdk = vulkan === "fsr31";
  const dir = privateSdk ? ".\\deckyoptiffx24\\" : ".\\";
  if (get(values, "Libraries", "FfxDx12Path") !== dir + "amd_fidelityfx_dx12.dll" ||
      get(values, "Libraries", "FfxDx12SRPath") !== dir + "amd_fidelityfx_upscaler_dx12.dll") {
    return null;
  }
  return privateSdk ? "onimusha" : "standard";
}

export const UPSCALER_PRESETS: Preset[] = [
  {id: "auto", label: "자동", description: "게임과 OptiScaler의 자동 선택을 사용합니다.",
   changes: [change("Upscalers","Dx12Upscaler",AUTO),change("Upscalers","Dx11Upscaler",AUTO),change("Upscalers","VulkanUpscaler",AUTO)],
   matches: (values) => isAuto(get(values,"Upscalers","Dx12Upscaler"))},
  {id: "fsr4-int8", label: "FSR 4.1.2 INT8 Lite", description: "OptiScaler 0.9.5에 포함된 공식 SDK 2.4의 INT8 Lite 모델을 선택합니다. 변경 후 게임을 재실행하세요.",
   changes: [
    change("Upscalers","Dx12Upscaler","fsr31"),change("Upscalers","Dx11Upscaler","fsr31_12"),change("Upscalers","VulkanUpscaler","fsr31_12"),
    change("FSR","Fsr4Update","false"),change("FSR","Fsr4ForceEnableInt8","3"),change("FSR","UpscalerIndex","0"),
    change("Libraries","FfxDx12Path",".\\amd_fidelityfx_dx12.dll"),change("Libraries","FfxDx12SRPath",".\\amd_fidelityfx_upscaler_dx12.dll")],
   matches: (values) => requestsLite(values) && get(values, "Upscalers", "Dx12Upscaler") === "fsr31" &&
     ["standard", "onimusha"].includes(liteLayout(values) ?? "") },
  upscalerPreset("fsr31","FSR 3.X","FSR 3 계열로 실행합니다.","fsr31","fsr31","fsr31","off"),
  upscalerPreset("fsr22","FSR 2.2.1","기존 FSR 2.2 업스케일러입니다.","fsr22","fsr22","fsr22"),
  upscalerPreset("xess","XeSS","Intel XeSS 업스케일러입니다.","xess","xess_12","xess"),
  upscalerPreset("dlss","DLSS","실제 DLSS 지원 GPU에서 사용합니다.","dlss","dlss","dlss"),
];

/** v10 renamed its FidelityFX backends and split the former INT8 override. */
export function upscalerPresets(values: ConfigValues, nightly = isNightlyConfig(values), fastLite = false): Preset[] {
  if (!nightly) return !fastLite ? UPSCALER_PRESETS : UPSCALER_PRESETS.map(preset => preset.id !== "fsr4-int8" ? preset : {
    ...preset,
    description: "설치한 고속 빌드의 INT8 Lite 모델을 선택합니다. 변경 후 게임을 재실행하세요.",
    changes: preset.changes.map(item => item.key === "Fsr4ForceEnableInt8" ? { ...item, value: "1" } : item),
    matches: (ini) => requestsLite(ini, "1") && get(ini, "Upscalers", "Dx12Upscaler") === "fsr31" &&
      ["standard", "onimusha"].includes(liteLayout(ini) ?? ""),
  });
  const vulkan = get(values, "Upscalers", "VulkanUpscaler") === "ffx" ? "ffx" : "ffx_12";
  return UPSCALER_PRESETS.map(preset => {
    if (preset.id === "fsr4-int8") return {
      ...preset,
      description: "v10에 포함된 INT8 Lite 모델을 선택합니다. 변경 후 게임을 재실행하세요.",
      changes: [
        change("Upscalers", "Dx12Upscaler", "ffx"), change("Upscalers", "Dx11Upscaler", "ffx_12"),
        change("Upscalers", "VulkanUpscaler", vulkan), change("FSR", "UpscalerIndex", "0"),
        change("FSR", "Fsr4GpuSupport", "4"), change("FSR", "Fsr4Model", "3"),
        { ...change("FSR", "Fsr4DoNotLoadAmdxc64", "true"), automatic: true },
        change("Libraries", "FfxDx12Path", ".\\OptiScaler\\amd_fidelityfx_loader_dx12.dll"),
        change("Libraries", "FfxDx12SRPath", ".\\OptiScaler\\amd_fidelityfx_upscaler_dx12.dll"),
      ],
      matches: (ini: ConfigValues) => get(ini, "Upscalers", "Dx12Upscaler") === "ffx" &&
        requestsLite(ini) && liteLayout(ini) === "nightly",
    };
    if (preset.id === "fsr31") return {
      ...preset,
      changes: [
        change("Upscalers", "Dx12Upscaler", "ffx"), change("Upscalers", "Dx11Upscaler", "fsr31"),
        change("Upscalers", "VulkanUpscaler", vulkan), change("FSR", "UpscalerIndex", "1"),
      ],
      matches: (ini: ConfigValues) => get(ini, "Upscalers", "Dx12Upscaler") === "ffx" &&
        providerIndex(get(ini, "FSR", "UpscalerIndex")) === "1",
    };
    return preset;
  });
}

// -- Frame generation -------------------------------------------------------

function fgPreset(
  id: string,
  label: string,
  description: string,
  input: string,
  output: string
): Preset {
  return {
    id,
    label,
    description,
    changes: [
      change("FrameGen", "FGInput", input),
      change("FrameGen", "FGOutput", output),
    ],
    matches: (values) =>
      get(values, "FrameGen", "FGInput") === input &&
      get(values, "FrameGen", "FGOutput") === output,
  };
}

// Each preset is an FG Input and an FG Output together, and is named after the
// pair the way OptiScaler's own overlay names them, so that what is picked here
// is recognisable in the in-game FG Input / FG Output combos.
export const FG_PRESETS: Preset[] = [
  fgPreset(
    "fsrfg",
    "FSR FG",
    "‘FSR 3.1 FG’ 입력 → ‘FSR FG’ 출력. 가장 폭넓게 호환되는 조합입니다.",
    "fsrfg", "fsrfg"
  ),
  fgPreset(
    "xefg",
    "XeFG",
    "‘FSR 3.1 FG’ 입력 → ‘XeFG’ 출력. 2배뿐 아니라 3배, 4배도 지원합니다.",
    "fsrfg", "xefg"
  ),
  fgPreset(
    "nukems",
    "FSR3-FG via Nukem's",
    "‘Nukem's DLSSG’ 입력. 게임 자체의 DLSS-FG 경로를 사용하므로 해당 기능이 있는 게임에서만 작동합니다.",
    "nukems", "nukems"
  ),
  fgPreset(
    "dlssg",
    "DLSSG via Streamline",
    "‘DLSSG via Streamline’ 입력 → ‘FSR FG’ 출력. Streamline v2 기반 게임 전용입니다.",
    "dlssg", "fsrfg"
  ),
];

/**
 * v10 dropped the Nukem's input and output. Its nvngx input runs the same DLL,
 * and needs no output of its own.
 */
const NIGHTLY_FG_PRESETS = FG_PRESETS.map((preset) => preset.id === "nukems" ? fgPreset(
  "nukems", preset.label,
  "‘DLSSG via Nvngx’ 입력. 게임 자체의 DLSS-FG 경로를 사용하므로 해당 기능이 있는 게임에서만 작동합니다.",
  "nvngxfg", AUTO
) : preset);

export function fgPresets(values: ConfigValues, nightly = isNightlyConfig(values)): Preset[] {
  return nightly ? NIGHTLY_FG_PRESETS : FG_PRESETS;
}

// -- The FFX frame generator ------------------------------------------------

/**
 * Which FidelityFX frame generator the FSR FG output runs.
 *
 * OptiScaler's overlay calls this "FFX FG" and changes it with a button
 * labelled "Change FG": it writes the index into its config and raises two
 * flags that make the FG context rebuild, which is the one part of frame
 * generation that genuinely does change mid-game. The list is not fixed — the
 * FFX SDK reports what it can offer to each game — so a running game is a
 * better source for it than the shipped INI, and `LiveStatus.ffx_fg_versions`
 * is that answer when there is one.
 */
export const FFX_FG_SECTION = "FSR";
export const FFX_FG_KEY = "FGIndex";
export const FFX_FG_ID = `${FFX_FG_SECTION}.${FFX_FG_KEY}`;

/**
 * Whether the FFX generator is the one in use. Nukem's and XeFG are other
 * implementations entirely and take no notice of this index; "auto" is included
 * because OptiScaler resolves it to FSR FG in the common case, and a running
 * game settles the question by reporting a version list or not.
 */
export function usesFfxFrameGen(values: ConfigValues): boolean {
  const output = get(values, "FrameGen", "FGOutput");
  // v10's nvngx input runs its own generator and normally leaves the output on auto.
  if (isAuto(output) && get(values, "FrameGen", "FGInput") === "nvngxfg") return false;
  return output === "fsrfg" || isAuto(output);
}

export function ffxFgChanges(index: string): OptionChange[] {
  return [change(FFX_FG_SECTION, FFX_FG_KEY, index)];
}

// -- The FFX upscaler version -----------------------------------------------

/**
 * Which version of FSR the FidelityFX backend runs.
 *
 * A different question from which backend runs, and the overlay asks both:
 * "Upscalers" picks fsr31 / xess / dlss, and the "FFX Upscaler" combo under
 * "FFX Settings" picks 4.1.1 / 3.1.5 / 2.3.4 within it. Only the FidelityFX
 * backend has versions to choose between — every other upscaler ignores the
 * index — and, as with the frame generator, the list belongs to the running
 * game rather than to the shipped INI: the FidelityFX SDK reports what it can
 * offer and OptiScaler stores the answer, which is what
 * `LiveStatus.ffx_upscaler_versions` carries.
 *
 * OptiScaler changes it with the same rebuild the upscaler switch uses, so it
 * applies without a restart wherever an upscaler switch would.
 */
export const FFX_UPSCALER_SECTION = "FSR";
export const FFX_UPSCALER_KEY = "UpscalerIndex";
export const FFX_UPSCALER_ID = `${FFX_UPSCALER_SECTION}.${FFX_UPSCALER_KEY}`;

/** The backend ids that run FidelityFX upscaling, and so have a version. */
export const FFX_BACKENDS = ["fsr31", "fsr31_12", "ffx", "ffx_12"];

export function isFfxBackend(code: string | null | undefined): boolean {
  return Boolean(code) && FFX_BACKENDS.includes(String(code).toLowerCase());
}

/**
 * Whether the FSR version is worth offering: the ini selects the FidelityFX
 * backend for some API, or "auto", which OptiScaler resolves to it on most of
 * the hardware this plugin runs on.
 */
export function usesFfxUpscaler(values: ConfigValues): boolean {
  const dx12 = get(values, "Upscalers", "Dx12Upscaler");
  return isFfxBackend(dx12) || isAuto(dx12);
}

/** Whether a FidelityFX version name — "4.1.1 *", "3.1.5" — is an FSR 4 one. */
export function isFsr4Version(name: string | null | undefined): boolean {
  const major = Number.parseInt(String(name ?? "").trim(), 10);
  return Number.isFinite(major) && major >= 4;
}

/** Devices that need the INT8 override for FSR 4. */
export function needsForcedInt8(gpu: GpuInfo | null | undefined): boolean {
  return gpu?.fsr4 === "int8" || gpu?.fsr4 === "experimental" || gpu?.fsr4 === "unsupported";
}

/** INT8 requires a 4.1.1 or newer upscaler. */
export function supportsInt8Override(ffx?: { version?: string | null } | null): boolean {
  const parts = String(ffx?.version ?? "").split(".");
  const major = Number.parseInt(parts[0] ?? "", 10);
  if (!Number.isFinite(major)) return true;
  const minor = Number.parseInt(parts[1] ?? "0", 10);
  const patch = Number.parseInt(parts[2] ?? "0", 10);
  return major > 4 || (major === 4 && (minor > 1 || (minor === 1 && patch >= 1)));
}

/** Select an SDK provider without enabling the driver upgrade path or losing the Deck override. */
export function ffxUpscalerChanges(
  index: string, version?: string | null, int8Route = false
): OptionChange[] {
  const changes = [change(FFX_UPSCALER_SECTION, FFX_UPSCALER_KEY, index)];
  if (isFsr4Version(version) && !int8Route) {
    changes.push(change("FSR", "Fsr4Update", "false"));
    changes.push(change("FSR", "Fsr4ForceEnableInt8", "0"));
  }
  return changes;
}

/**
 * The running game's two frame rates, when frame generation means there are two.
 *
 * `total` is what reaches the screen and `base` what the game renders. Both are
 * shown whenever frame generation is switched on, because "how much is frame
 * generation buying me" is the question it is turned on to answer and one
 * number can only ever be half of it.
 *
 * `base` is null when the rendered interval has not been read — an in-game
 * plugin older than this one does not report it, and a generator that was
 * created but has never presented leaves its slot at zero. The second tile
 * still appears, showing nothing: the pair is the feature, and a tile that
 * quietly fails to exist is indistinguishable from one that was never built.
 * `LivePanel` prints both intervals, which is where the difference is visible.
 *
 * `generating` is the separate question of whether the generator is actually
 * running. The setting being on does not mean it is: OptiScaler reports FSR-FG
 * as off until the game selects frame generation in its own options, and the
 * two rates then measure the same frames and come out equal. That is worth
 * saying rather than hiding — equal numbers with nothing to explain them read
 * as a broken readout.
 */
export function liveFrameRates(live: LiveStatus | null | undefined) {
  if (!live?.fg_enabled) return null;
  const number = (value: number | null | undefined) =>
    typeof value === "number" && value > 0 ? value : null;
  // The counter alone does not say which of the two rates it counted, so the
  // total comes from the derived pair when there is one and only falls back to
  // the raw count when there is not — where nothing has been generated and the
  // two are the same number anyway.
  const total = number(live.total_fps) ?? number(live.fps);
  const base = number(live.base_fps);
  if (total === null) return null;
  return { total, base, generating: base !== null && base < total * 0.95 };
}

/** The backend the running game ended up with, in the order it reports them. */
export function runningBackend(live: LiveStatus | null | undefined): string | null {
  return live?.upscaler?.dx12 ?? live?.upscaler?.vulkan ?? live?.upscaler?.dx11 ?? null;
}

/**
 * What to call the upscaler the running game ended up with.
 *
 * The backend id alone cannot be specific — "fsr31" is FSR 2.3.4 through 4.1.1
 * and OptiScaler names it "FSR 3.X/4" for exactly that reason. The version the
 * game actually built is in its own reported list, at the index Config holds,
 * and OptiScaler's overlay prints it the same way: "FSR " and the SDK's own
 * name. Falls back to the backend's name when there is no list to read, which
 * is every non-FidelityFX upscaler and any game that has not queried the SDK.
 */
export function liveUpscalerLabel(live: LiveStatus | null | undefined): string | null {
  const backend = runningBackend(live);
  if (!backend) return null;
  const versions = live?.ffx_upscaler_versions ?? [];
  const index = live?.ffx_upscaler_index;
  if (isFfxBackend(backend) && typeof index === "number" && versions[index]) {
    return `FSR ${versions[index]}`;
  }
  return UPSCALER_LABELS[backend] ?? backend;
}

/** The multiplier control only does anything on the XeSS FG output. */
export const MULTIPLIER_SECTION = "XeFG";
export const MULTIPLIER_KEY = "InterpolationCount";

export function frameGenEnabled(values: ConfigValues): boolean {
  return asBool(get(values, "FrameGen", "Enabled"));
}

export function activeFgPreset(values: ConfigValues): Preset | undefined {
  return fgPresets(values).find((preset) => preset.matches(values));
}

export function activeUpscalerPreset(values: ConfigValues, presets = upscalerPresets(values)): Preset | undefined {
  return presets.find(preset => preset.matches(values));
}

export function supportsMultiplier(values: ConfigValues): boolean {
  return get(values, "FrameGen", "FGOutput") === "xefg";
}

/**
 * Turning frame generation on has to pick an input and an output too, or
 * OptiScaler comes up with FG "enabled" but doing nothing.
 */
export function enableFrameGenChanges(values: ConfigValues): OptionChange[] {
  const changes = [change("FrameGen", "Enabled", "true")];
  // A manual pairing can be valid even if Basic has no dedicated preset.
  // In particular, replacing XeFG would also reset its FTInput setting.
  const input = get(values, "FrameGen", "FGInput");
  const output = get(values, "FrameGen", "FGOutput");
  const nightly = isNightlyConfig(values);
  const custom = ["dlssg", "fsrfg", "fsrfg30", "upscaler", ...(nightly ? ["xefg"] : [])].includes(input)
      && ["fsrfg", "xefg", ...(nightly ? ["dlssg", "flipmeter"] : [])].includes(output)
    // The nvngx input generates on its own and ignores a missing output.
    || (nightly && input === "nvngxfg");
  if (!custom && !activeFgPreset(values)) changes.push(...FG_PRESETS[0].changes);
  return changes;
}

export function disableFrameGenChanges(): OptionChange[] {
  return [change("FrameGen", "Enabled", "false")];
}

/**
 * Turn frame generation on with a named input and output pair.
 *
 * Automatic mode uses this instead of the preset list: the wiki names the pair
 * the game can actually feed, which is a stronger statement than any default
 * this plugin could pick, and it can be a combination no preset covers.
 */
export function enableFrameGenWith(input: string, output: string, nightly = false): OptionChange[] {
  if (nightly && input === "nukems") input = "nvngxfg";
  if (nightly && output === "nukems") output = AUTO;
  return [
    change("FrameGen", "Enabled", "true"),
    change("FrameGen", "FGInput", input),
    change("FrameGen", "FGOutput", output),
  ];
}
