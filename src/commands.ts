export type Model = "auto" | "int8_lite" | "int8_rdna2" | "int8" | "fp8";
export type Renderer = "keep" | "mako" | "lsfg" | "manual";
export type Status = {
  ok: boolean;
  message: string;
  state: "installed" | "missing" | "foreign" | "changed" | "error";
  path: string;
  makopath: string;
  mako: boolean;
  lsfg: boolean;
  lsfgLayer: boolean;
  lsfgDll?: boolean | null;
  lsfgProfile: boolean | null;
  protons: string[];
  protonVersions?: Record<string, string | null>;
};
export type Settings = {
  fsr: boolean;
  builtin: boolean;
  model: Model;
  alias: boolean;
  hud: boolean;
  mlfg: boolean;
  renderer: Renderer;
  multiplier: number;
  scale: number;
  performance: boolean;
  noFP16: boolean;
  wsi: boolean;
};
export const defaults: Settings = {
  fsr: true,
  builtin: false,
  model: "int8_lite",
  alias: false,
  hud: false,
  mlfg: false,
  renderer: "keep",
  multiplier: 2,
  scale: 80,
  performance: true,
  noFP16: false,
  wsi: true,
};
export const models: Record<Model, string> = {
  int8_lite: "INT8 Lite",
  int8_rdna2: "INT8 RDNA2",
  int8: "INT8",
  fp8: "FP8",
  auto: "자동",
};
export const renderers: Record<Renderer, string> = {
  keep: "추가 안 함",
  mako: "MAKO",
  lsfg: "Decky LSFG",
  manual: "LSFG 직접 설정",
};

// LSFG-VK matches active_in before a launch wrapper is needed. Keep the
// user's preferences intact so removing the profile restores their choices.
export function forProfile(input: Settings, status?: Status): Settings {
  if (status?.lsfgProfile !== true) return input;
  return { ...input, renderer: "keep", mlfg: false };
}

// Manual mode can use a custom Vulkan installation without the Decky wrapper.
export function lsfgIssue(renderer: Renderer, status: Status) {
  const profile = renderer === "lsfg";
  if (!profile && renderer !== "manual") return;
  if (profile && !status.lsfg) return { block: true, message: "Decky LSFG-VK에서 실행 래퍼를 설치하세요." };
  if (!status.lsfgLayer)
    return {
      block: profile,
      message: "기본 경로에서 LSFG-VK 레이어를 확인하지 못했습니다. 설치 상태를 확인하세요.",
    };
  if (status.lsfgDll === false)
    return {
      block: profile,
      message: "LSFG-VK에 지정한 DLL을 읽을 수 없습니다. Lossless Scaling 설치 경로를 확인하세요.",
    };
  if (profile && status.lsfgProfile === false)
    return { block: true, message: "이 게임의 프로필을 Decky LSFG-VK에 등록하세요." };
  if (profile && status.lsfgProfile !== true)
    return {
      block: false,
      message: "게임 프로필을 확인할 수 없습니다. Decky LSFG-VK에서 등록 여부를 확인하세요.",
    };
  if (status.lsfgDll !== true)
    return {
      block: false,
      message: "LSFG-VK의 DLL 경로를 확인할 수 없습니다. Lossless Scaling 설정을 확인하세요.",
    };
}

// Validate persisted preferences. No free text from storage goes into a command.
export function settings(input: Partial<Settings> = {}): Settings {
  const v = { ...defaults };
  for (const key of ["fsr", "builtin", "alias", "hud", "mlfg", "performance", "noFP16", "wsi"] as const)
    if (typeof input[key] === "boolean") v[key] = input[key];
  if (typeof input.model === "string" && Object.hasOwn(models, input.model)) v.model = input.model;
  if (typeof input.renderer === "string" && Object.hasOwn(renderers, input.renderer))
    v.renderer = input.renderer;
  if (typeof input.multiplier === "number" && [2, 3, 4, 5].includes(input.multiplier))
    v.multiplier = input.multiplier;
  if (typeof input.scale === "number" && [25, 50, 60, 70, 75, 80, 90, 100].includes(input.scale))
    v.scale = input.scale;
  if (v.renderer !== "keep") v.mlfg = false;
  return v;
}
function pathArg(path: string): string {
  if (!path.startsWith("/") || /[:%\x00-\x1f]/.test(path)) throw Error("설치 경로를 확인해 주세요.");
  return /^[a-zA-Z0-9._/+-]+$/.test(path) ? path : "'" + path.replace(/'/g, "'\\''") + "'";
}
const command = "%command%";
export function parts(input: Settings, status: Status) {
  const s = forProfile(input, status);
  const flags: string[] = [];
  let wrapper = "";
  if (s.fsr) {
    flags.push("PROTON_FSR4_UPGRADE=" + (s.builtin ? "1" : pathArg(status.path)));
    if (s.model !== "auto") flags.push((s.alias ? "FSR4_MODEL=" : "PROTON_FSR4_MODEL=") + s.model);
    if (s.hud) flags.push("PROTON_FSR4_INDICATOR=1");
    if (s.mlfg) {
      if (s.renderer !== "keep") throw Error("MLFG는 다른 프레임 생성 도구와 함께 켤 수 없습니다.");
      flags.push("PROTON_MLFG_UPGRADE=1");
    }
  }
  if (s.renderer === "mako") wrapper = pathArg(status.makopath);
  if (s.renderer === "lsfg") wrapper = "~/.lsfg";
  if (s.renderer === "manual") {
    flags.push("LSFGVK_ENV=1", "LSFGVK_MULTIPLIER=" + s.multiplier, "LSFGVK_FLOW_SCALE=" + s.scale / 100);
    if (s.performance) flags.push("LSFGVK_PERFORMANCE_MODE=1");
    if (s.noFP16) flags.push("LSFGVK_NO_FP16=1");
    if (s.wsi) flags.push("ENABLE_GAMESCOPE_WSI=0");
  }
  return { flags, wrapper, standalone: [...flags, wrapper, command].filter(Boolean).join(" ") };
}

type Word = { raw: string; value: string };
// Parse just enough shell syntax to identify assignments and wrappers. Retain
// quoted strings and escapes byte for byte. Never evaluate the option string.
function tokenize(source: string): Word[] {
  const words: Word[] = [];
  let raw = "",
    value = "",
    q = "";
  const fail = () => {
    throw Error("복잡한 셸 명령은 자동으로 변경하지 않습니다. 복사 후 직접 합쳐 주세요.");
  };
  const emit = () => {
    if (raw) words.push({ raw, value });
    raw = "";
    value = "";
  };
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (/[\r\n\0]/.test(c)) fail();
    if (!q && /\s/.test(c)) {
      emit();
      continue;
    }
    raw += c;
    if (c === "\\" && q !== "'") {
      if (++i === source.length || /[\n\r]/.test(source[i])) fail();
      raw += source[i];
      value += source[i];
      continue;
    }
    if (q === c) {
      q = "";
      continue;
    }
    if (!q && (c === "'" || c === '"')) {
      q = c;
      continue;
    }
    if (q !== "'" && (c.charCodeAt(0) === 96 || (c === "$" && /[({]/.test(source[i + 1] || "")))) fail();
    if (!q && /[;&|<>()#]/.test(c)) fail();
    value += c;
  }
  if (q) fail();
  emit();
  return words;
}
const fsrKeys = /^(?:(?:PROTON_)?FSR4_(?:UPGRADE|MODEL|INDICATOR)|FSR_(?:FG_)?WATERMARK)$/;
const fgKeys = /^(?:PROTON_)?MLFG_UPGRADE$/;
const lsKeys =
  /^(?:LSFGVK_(?:ENV|MULTIPLIER|FLOW_SCALE|PERFORMANCE_MODE|NO_FP16|PROFILE)|DISABLE_LSFGVK|DISABLE_LSFG|ENABLE_LSFG)$/;
const keyOf = (w: Word) => /^([A-Za-z_]\w*)=/.exec(w.value)?.[1] ?? "";
// A copied Steam option can point to a different user's home on the previous device.
const homePrefix = /^\/(?:var\/)?home\/(?!\.{1,2}\/)[^/]+(?=\/)/;
function rendererOf(value: string, status: Status, replace: boolean) {
  const home = status.makopath.replace(/\/\.local\/bin\/mako-run$/, "");
  const dirs = [home, "~", "$HOME"];
  const copied = replace && homePrefix.exec(value)?.[0];
  if (copied && copied !== home) dirs.push(copied);
  for (const dir of dirs) {
    if (
      ["/.lsfg", "/lsfg", "/.local/bin/lsfg", "/.local/bin/lsfg-vk-experimental"].some(
        (s) => value === dir + s,
      )
    )
      return "lsfg";
    if (["/.local/bin/mako-run", "/.local/bin/mako-launch"].some((s) => value === dir + s)) return "mako";
  }
  if (["mako-run", "mako-launch", status.makopath].includes(value)) return "mako";
  return "";
}
export interface Plan {
  text: string;
  changes: string[];
}
export function combine(base: string, input: Settings, status: Status): Plan {
  const s = forProfile(input, status);
  const { flags, wrapper } = parts(s, status);
  if (!s.fsr && s.renderer === "keep") return { text: base, changes: [] };
  const words = tokenize(base);
  const managed = status.lsfgProfile === true;
  const replaceRenderer = managed || s.renderer !== "keep";
  const renderer = (value: string) => rendererOf(value, status, replaceRenderer);
  const count = base.toLowerCase().split(command).length - 1;
  const at = words.findIndex((t) => t.raw === command);
  if (count > 1 || (count === 1 && at < 0))
    throw Error("%command%가 여러 개이거나 따옴표 안에 있습니다. 직접 정리한 뒤 다시 시도하세요.");
  if (
    at < 0 &&
    words.length &&
    (keyOf(words[0]) || renderer(words[0].value) || words.some((t) => /[$*?~]/.test(t.raw)))
  )
    throw Error("기존 명령어에서 %command% 위치를 확인할 수 없습니다. Steam에서 먼저 위치를 지정해 주세요.");
  const prefix = at < 0 ? [] : words.slice(0, at);
  const args = at < 0 ? words : words.slice(at + 1);
  const isEnv = (t?: Word) => !!t && /(^|\/)env$/.test(t.value);
  const tailEnv = (list: Word[]) => {
    let index = list.length - 1;
    while (index >= 0 && keyOf(list[index])) index--;
    return isEnv(list[index]) ? index : list.length;
  };
  // Old options may already end with both launchers. Only collapse a contiguous
  // run of known wrapper names, right before %command% or a trailing env block.
  let wrapperStart = tailEnv(prefix);
  while (wrapperStart > 0 && renderer(prefix[wrapperStart - 1].value)) wrapperStart--;
  const removed = new Set<string>();
  const kept: Word[] = [];
  for (const [i, w] of prefix.entries()) {
    const k = keyOf(w);
    // Proton treats strings such as "false" and "off" as true.
    const enabled = k && w.value.slice(k.length + 1) !== "0";
    if (s.fsr && enabled && (k === "PROTONFIXES_DISABLE_UPSCALERS" || k === "PROTON_USE_OPTISCALER"))
      throw Error(k + " 설정과 FSR 업그레이드가 충돌합니다. Steam에서 먼저 확인해 주세요.");
    const r = renderer(w.value);
    if (r && replaceRenderer) {
      const prev = prefix[i - 1]?.value;
      if (
        i < wrapperStart ||
        ["-u", "-e", "--env"].includes(prev) ||
        (homePrefix.test(w.value) && prev?.startsWith("-") && prev !== "--")
      )
        throw Error("기존 래퍼에 추가 인수가 있어 자동 교체가 어렵습니다.");
      removed.add(r === "mako" ? "MAKO" : "LSFG");
      continue;
    }
    if (
      (s.fsr && (fsrKeys.test(k) || fgKeys.test(k))) ||
      // Preserve explicit opt-outs such as DISABLE_LSFGVK=1.
      (managed && k.startsWith("LSFGVK_") && lsKeys.test(k)) ||
      (s.renderer !== "keep" && (fgKeys.test(k) || lsKeys.test(k))) ||
      (s.renderer === "manual" && s.wsi && k === "ENABLE_GAMESCOPE_WSI")
    ) {
      if (["-e", "--env", "--setenv"].includes(prefix[i - 1]?.value))
        throw Error("래퍼가 설정한 " + k + " 옵션이 있습니다. 직접 확인해 주세요.");
      removed.add(k);
      continue;
    }
    if (s.fsr && s.mlfg && (r || (enabled && lsKeys.test(k))))
      throw Error("기존 MAKO 또는 LSFG 옵션과 MLFG가 겹칩니다. MLFG를 꺼 주세요.");
    kept.push(w);
  }
  // Avoid injecting a command between env and its options, or into a nested shell.
  if (kept.some((w) => /^(?:.*\/)?(?:sh|bash|fish|zsh|dash|flatpak|lutris|heroic|eval|exec)$/.test(w.value)))
    throw Error("별도 런처나 셸을 사용하는 게임은 복사 후 런처에서 직접 설정해 주세요.");
  if (
    prefix.some((w) => /(^|\/)env$/.test(w.value)) &&
    prefix.some((w) => /^(?:-|-[iu].*|--ignore-environment|--unset(?:=.*)?)$/.test(w.value))
  )
    throw Error("기존 env 옵션을 자동으로 바꿀 수 없습니다.");
  const insert = s.renderer === "mako" ? tailEnv(kept) : kept.length;
  const wrappers = kept.map((w) => w.raw);
  if (wrapper) wrappers.splice(insert, 0, wrapper);
  const text = [...flags, ...wrappers, command, ...args.map((w) => w.raw)].join(" ");
  return { text, changes: [...removed] };
}
