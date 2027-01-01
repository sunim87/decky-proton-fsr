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
  externalFrame?: "mako" | "lsfg" | "multiple";
  lsfgAbsent?: boolean;
  protons: string[];
  protonVersions?: Record<string, string | null>;
  protonFsr?: Record<string, boolean>;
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
  if (!status?.externalFrame && status?.lsfgProfile !== true) return input;
  return { ...input, renderer: "keep", mlfg: false };
}

// An absent LSFG installation is different from an unreadable game profile.
// Only gate a selected game's extra frame generator, never the global draft.
export function profileWarning(s: Settings, d: Status) {
  if (d.lsfgProfile != null || d.lsfgAbsent) return "";
  return s.renderer !== "keep" || (s.fsr && s.mlfg)
    ? "LSFG-VK 게임 프로필을 확인할 수 없습니다. 중복 적용을 막기 위해 시작 옵션을 다시 읽어 주세요."
    : "";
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
  if (profile && status.lsfgProfile == null && status.lsfgDll === true)
    return {
      block: true,
      message: "게임 프로필을 확인할 수 없습니다. Decky LSFG-VK에서 등록 여부를 확인하세요.",
    };
  if (status.lsfgDll !== true)
    return {
      block: profile,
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

// Callers must not suggest copying a partial launch line over an existing wrapper.
export class ManualLaunchError extends Error {}

type Word = { raw: string; value: string; expandable: boolean };
// Parse just enough shell syntax to identify assignments and wrappers. Retain
// quoted strings and escapes byte for byte. Never evaluate the option string.
function tokenize(source: string): Word[] {
  const words: Word[] = [];
  let raw = "",
    value = "",
    expandable = false,
    q = "";
  const fail = () => {
    throw new ManualLaunchError("복잡한 셸 명령은 자동으로 변경하지 않습니다. 복사 후 직접 합쳐 주세요.");
  };
  const emit = () => {
    if (raw) words.push({ raw, value, expandable });
    raw = "";
    value = "";
    expandable = false;
  };
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (/[\r\n\0]/.test(c)) fail();
    if (!q && (c === " " || c === "\t")) {
      emit();
      continue;
    }
    raw += c;
    if (c === "\\" && q !== "'") {
      if (++i === source.length || /[\n\r\0]/.test(source[i])) fail();
      raw += source[i];
      if (q === '"' && !/[$\x60"\\]/.test(source[i])) value += "\\";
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
    // Normalize the braced HOME spelling for comparisons, never expand it.
    if (q !== "'" && c === "$" && source.startsWith("{HOME}", i + 1)) {
      raw += "{HOME}";
      value += "$HOME";
      expandable = true;
      i += "{HOME}".length;
      continue;
    }
    if (q !== "'" && (c.charCodeAt(0) === 96 || (c === "$" && /[({]/.test(source[i + 1] || "")))) fail();
    if (!q && /[;&|<>()#]/.test(c)) fail();
    if ((q !== "'" && c === "$") || (!q && /[*?~]/.test(c))) expandable = true;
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
const envWithOperand = /^(?:-v*[Ca]|--chdir|--argv0)$/;
const envProgram = /(?:^|\/)env$/;
const keyOf = (w: Word) => /^([A-Za-z_]\w*)=/.exec(w.value)?.[1] ?? "";

// With no %command%, only move clear game arguments behind a new placeholder.
// Inspect the decoded first word, but keep the original spelling for Steam.
export function plainGameArguments(text: string) {
  if (/%command%/i.test(text)) return false;
  try { return argumentWords(tokenize(text)); } catch { return false; }
}
function argumentWords(words: Word[]) {
  const first = words[0];
  if (!first || keyOf(first) || words.some(w => w.expandable)) return false;
  return /^[+-]/.test(first.value) || /^\d+(?:\.\d+)?$/.test(first.value) ||
    /\.(?:sav|dem|map|cfg)$/i.test(first.value);
}

// A copied Steam option can point to a different user's home on the previous device.
const homePrefix = /^\/(?:var\/)?home\/(?!\.{1,2}\/)[^/]+(?=\/)/;
const cleanPath = (value: string) => value.replace(/\/(?:\.?\/)+/g, "/");
function rendererOf(value: string, status: Pick<Status,"makopath">, replace: boolean): "mako" | "lsfg" | "" {
  // A redundant slash or /./ does not change a Linux path. Do not resolve
  // /../ through a directory that could be a symlink on the user's device.
  value = cleanPath(value);
  const home = status.makopath.replace(/\/\.local\/bin\/mako-run$/, "");
  const dirs = [home, "~", "$HOME"].filter(Boolean);
  // SteamOS may expose the same user home through /home and /var/home.
  if (/^\/(?:var\/)?home\/[^/]+$/.test(home))
    dirs.push(home.startsWith("/var/") ? home.slice(4) : "/var" + home);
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
  if (value && ["mako-run", "mako-launch", status.makopath].includes(value)) return "mako";
  if (value === "lsfg" || value === "lsfg-vk-experimental") return "lsfg";
  return "";
}
function normalizedPrefix(words: Word[], at: number): Word[] {
  const prefix: Word[] = [];
  for (let i = 0; i < at; i++) {
    const word = words[i];
    // Keep all three words together. The value may itself look like ~/.lsfg,
    // an assignment, or the "env" program. Write only the original spelling.
    if (word.value === "--setenv" && i + 2 < at && /^[A-Za-z_]\w*$/.test(words[i + 1].value)) {
      const key = words[++i], arg = words[++i];
      prefix.push({
        raw: [word.raw, key.raw, arg.raw].join(" "),
        value: "--setenv=" + key.value + "=" + arg.value,
        expandable: arg.expandable,
      });
    } else prefix.push(word);
  }
  return prefix;
}
export interface Plan {
  text: string;
  changes: string[];
}
import { wrapZenless, zenlessMode, unwrapZenless } from "./zenless";

// Opti and Eclipse also accept a separately quoted placeholder. Recognize it
// for inspection only, without relaxing Combo's rewrite checks.
const commandIndex = (words: Word[]) =>
  words.findIndex(w => w.raw === command || w.raw === '"%command%"' || w.raw === "'%command%'");

function frameTokens(text: string, status?: Pick<Status,"makopath">) {
  const words = tokenize(unwrapZenless(text));
  const at = commandIndex(words);
  if (at < 0) return [];
  const prefix = normalizedPrefix(words, at);
  const { operands } = inspectEnv(prefix);
  return prefix.flatMap(w => {
    const kind = !operands.has(w) && !keyOf(w) && rendererOf(w.value, status ?? {makopath:""}, !status);
    return kind ? [{ kind, raw: w.raw }] : [];
  });
}

// Only accept an exact, isolated change immediately before %command%.
// Never interpret changed flags, game arguments or a wrapper's options as an edit.
export function frameEdit(previous: string, current: string) {
  const inspect = (text: string) => {
    const plain = unwrapZenless(text);
    const words = tokenize(plain);
    const at = words.findIndex(w => w.raw === command);
    if (at < 0 || plain.split(/%command%/i).length !== 2) return;
    const frames = frameTokens(text);
    if (frames.length > 1 || (frames.length && words[at-1]?.raw !== frames[0].raw)) return;
    return { plain, raw: frames[0]?.raw };
  };
  const old = inspect(previous), live = inspect(current);
  if (!old || !live || old.raw === live.raw) return;
  const apply = (text: string) => {
    // Original Steam options can consist solely of game switches. Project
    // those after the placeholder without turning an env assignment into argv.
    const needsCommand = !!text && !/%command%/i.test(text);
    if (needsCommand && !plainGameArguments(text)) return;
    const v = inspect(needsCommand ? command + " " + text : text || command);
    if (!v || v.raw !== old.raw) return;
    // Preserve all original separators, quoting and trailing whitespace.
    // Removing a wrapper consumes only its own separator before %command%.
    const pivot = v.plain.indexOf(command);
    const prefix = v.plain.slice(0,pivot);
    const start = v.raw ? prefix.replace(/[ \t]+$/, "").length - v.raw.length : pivot;
    if (v.raw && v.plain.slice(start,start + v.raw.length) !== v.raw) return;
    const mode = zenlessMode(text);
    const result = prefix.slice(0,start) + (live.raw ? live.raw + " " : "") + v.plain.slice(pivot);
    return mode === undefined ? result : wrapZenless(result,mode);
  };
  if (apply(previous) === current) return apply;
}

// Without a per-tab record, a full historical command cannot prove
// ownership of any current or previously removed frame wrapper.
export function checkLegacyFrames(current: string, requested: string) {
  if (current === requested) return;
  if (JSON.stringify(frameTokens(current)) !== JSON.stringify(frameTokens(requested)))
    throw Error("복구 기록과 현재 프레임 생성 명령어가 다릅니다. 기존 시작 옵션을 유지합니다.");
}

export function protectFrame(base: string, status: Status): Status {
  const found = frameTokens(base, status);
  const externalFrame = found.length > 1 ? "multiple" : found[0]?.kind;
  return { ...status, externalFrame };
}

export function combine(base: string, input: Settings, status: Status, cleanAuto = false): Plan {
  const skipLauncher = zenlessMode(base);
  if (skipLauncher !== undefined) {
    const plan = combine(unwrapZenless(base), input, status, cleanAuto);
    return { ...plan, text: wrapZenless(plan.text, skipLauncher) };
  }
  const s = forProfile(input, status);
  const { flags, wrapper } = parts(s, status);
  if (!s.fsr && s.renderer === "keep" && !(cleanAuto && status.lsfgProfile)) return { text: base, changes: [] };
  const words = tokenize(base);
  const managed = status.lsfgProfile === true;
  const replaceRenderer = !status.externalFrame && (managed || s.renderer !== "keep");
  const checkRenderer = replaceRenderer || (s.fsr && s.mlfg);
  const renderer = (value: string) => rendererOf(value, status, checkRenderer);
  const conflictsWithFsr = (key: string) =>
    s.fsr && (key === "PROTONFIXES_DISABLE_UPSCALERS" || key === "PROTON_USE_OPTISCALER");
  const conflictsWithMlfg = (key: string) =>
    s.fsr && s.mlfg && lsKeys.test(key) && !key.startsWith("DISABLE_");
  // Switching to MAKO must not accidentally re-enable an explicitly disabled LSFG layer.
  const lsfgOptOut = (key: string, value?: string) =>
    (key === "ENABLE_LSFG" && value === "0") ||
    ((key === "DISABLE_LSFG" || key === "DISABLE_LSFGVK") && value === "1");
  const replacesKey = (key: string, value?: string) =>
    (s.fsr && (fsrKeys.test(key) || fgKeys.test(key))) ||
    // Preserve explicit opt-outs such as DISABLE_LSFGVK=1.
    (managed && !status.externalFrame && ((key.startsWith("LSFGVK_") && lsKeys.test(key)) ||
      (key === "ENABLE_LSFG" && value === "1") || (cleanAuto && fgKeys.test(key)))) ||
    (s.renderer !== "keep" && (fgKeys.test(key) || lsKeys.test(key)) &&
      !(s.renderer === "mako" && lsfgOptOut(key, value))) ||
    (s.renderer === "manual" && s.wsi && key === "ENABLE_GAMESCOPE_WSI");
  const count = base.toLowerCase().split(command).length - 1;
  const at = words.findIndex((t) => t.raw === command);
  if (count > 1 || (count === 1 && at < 0))
    throw Error("%command%가 여러 개이거나 따옴표 안에 있습니다. 직접 정리한 뒤 다시 시도하세요.");
  if (at < 0 && words.length && (!argumentWords(words) || renderer(words[0].value)))
    throw Error("기존 명령어에서 %command% 위치를 확인할 수 없습니다. Steam에서 먼저 위치를 지정해 주세요.");
  const prefix = normalizedPrefix(words, at);
  const args = at < 0 ? words : words.slice(at + 1);
  // A directory or argv[0] supplied to env may look like a command itself.
  const envOperands = new Set<Word>();
  const envSwitches = new Set<Word>();
  const executable = (t: Word) => !envOperands.has(t) && !keyOf(t) && !t.value.startsWith("-");
  const isEnv = (t?: Word) => !!t && executable(t) && /(^|\/)env$/.test(t.value);
  // Options such as gamescope -S belong to the nested command, not to env.
  const unsafeEnv = ["--ignore-environment", "--unset", "--split-string"];
  for (const [i, word] of prefix.entries()) {
    if (!isEnv(word)) continue;
    for (let j = i + 1; j < prefix.length; j++) {
      const option = prefix[j].value;
      if (!option.startsWith("-")) break;
      // GNU env accepts abbreviated long options and treats a lone '-' as
      // an environment reset even immediately after its '--' delimiter.
      const name = option.split("=", 1)[0];
      const reset = option === "-" || (option === "--" && prefix[j + 1]?.value === "-");
      if (reset || /^-v*[iuS]/.test(option) || (name.length > 2 && unsafeEnv.some(flag => flag.startsWith(name))))
        throw Error("기존 env 옵션을 자동으로 바꿀 수 없습니다.");
      if (option === "--") break;
      if (option === "--chdir=" || (envWithOperand.test(option) && j + 1 >= prefix.length))
        throw Error("env 옵션에 필요한 값이 없습니다.");
      if (envWithOperand.test(option))
        envOperands.add(prefix[++j]);
      else if (/^(?:-v+|--debug|--(?:ignore|default|block)-signal|--list-signal-handling|-v*[Ca].+)$/.test(option)) envSwitches.add(prefix[j]);
    }
  }
  const followsOption = (i: number) => {
    const prev = prefix[i - 1]?.value;
    if (!prev?.startsWith("-") || prev === "--" || /^--[^=]+=/.test(prev)) return false;
    // A wrapper inserted after an unambiguous switch must still be replaceable.
    // Keep rejecting possible path arguments of unknown tools.
    if (prev === "--dlsym" && /^(?:.*\/)?mangohud$/.test(prefix[i - 2]?.value)) return false;
    if (envOperands.has(prefix[i - 1]) || envSwitches.has(prefix[i - 1])) return false;
    if (/^(?:-[fbe]+|--(?:fullscreen|borderless|hdr-enabled|mangoapp|adaptive-sync|expose-wayland|force-grab-cursor|immediate-flips))$/.test(prev)) {
      for (let j = i - 2; j >= 0; j--) {
        const token = prefix[j].value;
        if (executable(prefix[j]) && /^(?:.*\/)?gamescope$/.test(token)) return false;
        if (j > 0 && /^(?:-S|-F|--scaler|--filter|--backend|--env)$/.test(prefix[j - 1].value)) {
          j--;
          continue;
        }
        if (token === "--" || !/^(?:-|[0-9]+(?:\.[0-9]+)?$)/.test(token)) break;
      }
    }
    return true;
  };
  const tailEnv = (list: Word[]) => {
    let index = list.length - 1;
    while (index >= 0 && keyOf(list[index])) index--;
    if (list[index]?.value === "--" && isEnv(list[index - 1])) index--;
    return isEnv(list[index]) ? index : list.length;
  };
  // Old options may already end with both launchers. Only collapse a contiguous
  // run of known wrapper names, right before %command% or a trailing env block.
  let wrapperStart = tailEnv(prefix);
  while (wrapperStart > 0 && renderer(prefix[wrapperStart - 1].value)) wrapperStart--;
  const removed = new Set<string>();
  const kept: Word[] = [];
  for (const [i, w] of prefix.entries()) {
    if (envOperands.has(w)) {
      kept.push(w);
      continue;
    }
    const k = keyOf(w);
    const prev = prefix[i - 1]?.value;
    // A wrapper can set the same key after Steam expands our prefix. Don't
    // silently remove its argument or assume the generated value will win.
    const option = /^(?:--(?:env|setenv)=|-e=?)([A-Za-z_]\w*)=(.*)$/.exec(w.value);
    const embedded = option?.[1] ?? (prev === "--setenv" && !k ? w.value : undefined);
    if (
      embedded &&
      (replacesKey(embedded, option?.[2]) ||
        (option?.[2] !== "0" && (conflictsWithFsr(embedded) || conflictsWithMlfg(embedded))))
    )
      throw Error("래퍼가 설정한 " + embedded + " 옵션이 있습니다. 직접 확인해 주세요.");
    // Proton treats strings such as "false" and "off" as true.
    const value = k ? w.value.slice(k.length + 1) : undefined;
    const enabled = k && value !== "0";
    if (enabled && conflictsWithFsr(k))
      throw Error(k + " 설정과 FSR 업그레이드가 충돌합니다. Steam에서 먼저 확인해 주세요.");
    const r = renderer(w.value);
    if (r && replaceRenderer) {
      if (i < wrapperStart || followsOption(i))
        throw Error("기존 래퍼에 추가 인수가 있어 자동 교체가 어렵습니다.");
      removed.add(r === "mako" ? "MAKO" : "LSFG");
      continue;
    }
    if (replacesKey(k, value)) {
      if (followsOption(i))
        throw Error("래퍼가 설정한 " + k + " 옵션이 있습니다. 직접 확인해 주세요.");
      removed.add(k);
      continue;
    }
    if ((s.fsr && s.mlfg && r) || (enabled && conflictsWithMlfg(k)))
      throw Error("기존 MAKO 또는 LSFG 옵션과 MLFG가 겹칩니다. MLFG를 꺼 주세요.");
    kept.push(w);
  }
  // Avoid injecting a command between env and its options, or into a nested shell.
  if (kept.some((w) => executable(w) && /^(?:.*\/)?(?:sh|bash|fish|zsh|dash|flatpak|lutris|heroic|eval|exec)$/.test(w.value)))
    throw new ManualLaunchError("별도 런처나 셸을 사용하는 게임은 복사 후 런처에서 직접 설정해 주세요.");
  const insert = s.renderer === "mako" ? tailEnv(kept) : kept.length;
  const wrappers = kept.map((w) => w.raw);
  if (wrapper) wrappers.splice(insert, 0, wrapper);
  const text = [...flags, ...wrappers, command, ...args.map((w) => w.raw)].join(" ");
  return { text, changes: [...removed] };
}

// In the prefix, env may take a directory or argv[0] that looks like a
// wrapper. Stop parsing its options at "--" or the first non-option.
function inspectEnv(prefix: Word[]) {
  const operands = new Set<Word>();
  let missing = false;
  for (let i = 0; i < prefix.length; i++) {
    const word = prefix[i];
    if (operands.has(word) || keyOf(word) || !envProgram.test(word.value)) continue;
    for (let j = i + 1; j < prefix.length; j++) {
      const option = prefix[j].value;
      if (!option.startsWith("-") || option === "--") break;
      if (option === "--chdir=") missing = true;
      if (envWithOperand.test(option)) {
        if (!prefix[j+1]) { missing = true; break; }
        operands.add(prefix[++j]);
      }
    }
  }
  return {operands, missing};
}

// Compare only the two commands shown to the user. Arguments, env operands
// and quoted values are data, never executable names or labels.
export function launchChanges(before: string, after: string) {
  function groups(text: string) {
    const words = tokenize(unwrapZenless(text));
    const at = commandIndex(words);
    const prefix = at < 0 ? [] : normalizedPrefix(words, at);
    const {operands} = inspectEnv(prefix);
    const map = new Map<string,string[]>();
    const add = (label: string, value: string) => {
      const values = map.get(label) ?? [];
      values.push(value);
      map.set(label, values);
    };
    for (const word of prefix) {
      const key = keyOf(word);
      const frame = !key && !operands.has(word) && rendererOf(word.value, {makopath:""}, true);
      const label = operands.has(word) ? "기타 옵션" :
        frame === "mako" ? "MAKO" : frame === "lsfg" ? "LSFG-VK" :
        /^(?:PROTON_)?FSR4_MODEL$/.test(key) ? "업스케일러 모델" :
        /^(?:PROTON_)?FSR4_UPGRADE$/.test(key) ? "FSR 4" :
        fsrKeys.test(key) ? "버전 표시" : fgKeys.test(key) ? "MLFG" :
        lsKeys.test(key) ? "LSFG-VK 환경 설정" :
        key === "WINEDLLOVERRIDES" ? "DLL 우선순위" :
        key === "SteamDeck" || key.startsWith("PROTON_") || key.startsWith("PROTONFIXES_") ? key : "기타 옵션";
      add(label,word.raw);
    }
    for (const arg of words.slice(at + 1)) add("게임 인수",arg.raw);
    return map;
  }
  try {
    const old = groups(before), next = groups(after);
    const result = {added: [] as string[], removed: [] as string[], modified: [] as string[], kept: [] as string[]};
    for (const label of new Set([...next.keys(), ...old.keys()])) {
      const a = old.get(label), b = next.get(label);
      if (!a) result.added.push(label);
      else if (!b) result.removed.push(label);
      else if (a.length === b.length && a.every((v,i) => v === b[i])) result.kept.push(label);
      else result.modified.push(label);
    }
    return result;
  } catch {
    // Unsupported syntax can still occur in an exact backup restoration.
    return null;
  }
}

// Report only newly added settings in the command prefix. Quoted paths,
// disabled flags and game arguments must not masquerade as enabled features.
export function launchLabels(before: string, after: string): string[] {
  const prefix = (text: string) => {
    const words = tokenize(unwrapZenless(text));
    const at = commandIndex(words);
    if (at < 0) return [];
    const list = normalizedPrefix(words, at);
    const {operands} = inspectEnv(list);
    return list.filter(w => !operands.has(w)).map(w => w.value);
  };
  try {
    const old = new Set(prefix(before));
    const added = prefix(after).filter(v => !old.has(v));
    const result: string[] = [];
    const model = added.map(v => /^(?:PROTON_)?FSR4_MODEL=(\w+)$/.exec(v)?.[1]).find(Boolean);
    const description = model === "int8_lite" ? "INT8 Lite" : model?.replaceAll("_", " ").toUpperCase();
    if (added.some(v => /^(?:PROTON_)?FSR4_(?:MODEL|UPGRADE|INDICATOR)=(?!0$).+/.test(v)))
      result.push("FSR 4" + (description ? " · " + description : ""));
    if (added.some(v => /^(?:PROTON_)?FSR4_INDICATOR=1$/.test(v))) result.push("버전 표시");
    const wrappers = added.filter(v => !v.includes("="));
    if (wrappers.some(v => /(?:^|\/)mako-(?:run|launch)$/.test(v))) result.push("MAKO");
    if (wrappers.some(v => /(?:^|\/)(?:\.lsfg|lsfg|lsfg-vk-experimental)$/.test(v)) ||
        added.some(v => /^(?:LSFGVK_ENV|ENABLE_LSFG)=1$/.test(v))) result.push("LSFG-VK");
    if (added.some(v => /^(?:PROTON_)?MLFG_UPGRADE=1$/.test(v))) result.push("MLFG");
    return result;
  } catch { return []; }
}

// Diagnostics, OptiScaler and Eclipse must agree on the complete switch.
export const rendererFlag = /^--?(?:(?:(?:force|use)-)?(?:dx|d3d|directx)(11|12)|(?:force-)?vulkan)$/i;

const dllAssignment = /^(?:--(?:env|setenv)=|-e=?)?(?:PROTON_)?FSR4_UPGRADE=(.*)$/;
function sharedDllIn(prefix: Word[], operands: Set<Word>, path: string) {
  if (!path) return false;
  const home = homePrefix.exec(path)?.[0];
  return prefix.some(word => {
    if (operands.has(word)) return false;
    const match = dllAssignment.exec(word.value);
    if (!match) return false;
    const value = cleanPath(match[1]);
    if (value === path) return true;
    if (!home) return false;
    if (word.expandable && /^(?:~|\$HOME)\//.test(value))
      return home + value.slice(value.indexOf("/")) === path;
    return value === (path.startsWith("/var/") ? path.slice(4) : "/var" + path);
  });
}

export function referencesDll(source: string, path: string) {
  try {
    const words = tokenize(unwrapZenless(source));
    const at = commandIndex(words);
    const prefix = normalizedPrefix(words, at < 0 ? words.length : at);
    const { operands } = inspectEnv(prefix);
    // A shell wrapper may carry the entire command inside a single argument.
    return sharedDllIn(prefix, operands, path) ||
      prefix.some((w,i) => /^-[a-z]*c$/.test(prefix[i-1]?.value) && w.value.includes(path));
  } catch {
    // Retain the conservative deletion warning for opaque shell commands.
    return source.includes(path) || source.includes(path.replace(/'/g, "'\\''"));
  }
}

export function optionWarnings(source: string, status: Status): string[] {
  return inspectOptions(source, status).warnings;
}

// Restoring a recorded command can re-enable a wrapper hidden by a later
// combination. Inspect the actual destination, never a new merge of the draft.
export function inspectOptions(source: string, status: Status) {
  const text = unwrapZenless(source);
  const issues = new Set<string>();
  const count = text.toLowerCase().split(command).length - 1;
  if (count > 1) issues.add("%command% 중복");
  let words: Word[];
  try { words = tokenize(text); }
  catch { return { warnings: [...issues, "복잡한 셸 구문은 직접 확인하세요."], restoreBlock: "", missingDll: false }; }
  const pivot = words.findIndex(w => w.raw === command);
  if (count && pivot < 0) issues.add("%command% 위치나 따옴표 확인 필요");
  // Steam also accepts plain game arguments without a command placeholder.
  const end = pivot < 0 ? words.findIndex(w => w.value === command) : pivot;
  const prefix = end >= 0 ? normalizedPrefix(words,end) :
    words.length && (keyOf(words[0]) || rendererOf(words[0].value,status,true) || envProgram.test(words[0].value)) ? words : [];
  const seen = new Map<string,string>();
  const dlls = new Map<string,string>();
  let mako = 0, lsfg = 0, mlfg = false;
  const env = inspectEnv(prefix);
  const missingDll = status.state !== "installed" && sharedDllIn(prefix, env.operands, status.path);
  for (const word of prefix) {
    if (env.operands.has(word)) continue;
    const embedded = /^(?:--(?:env|setenv)=|-e=?)([A-Za-z_]\w*)=(.*)$/.exec(word.value);
    const key = embedded?.[1] ?? keyOf(word);
    if (!key) {
      const wrapper = rendererOf(word.value, status, true);
      if (wrapper === "mako") mako++;
      if (wrapper === "lsfg") lsfg++;
      continue;
    }
    const value = embedded?.[2] ?? word.value.slice(key.length + 1);
    const canonical = fsrKeys.test(key) || fgKeys.test(key) ? key.replace(/^PROTON_/, "") : key;
    if (canonical === "MLFG_UPGRADE" && value === "1") mlfg = true;
    if (seen.has(canonical)) issues.add(canonical + (seen.get(canonical) === value ? " 중복" : " 값 충돌"));
    seen.set(canonical,value);
    if (key === "WINEDLLOVERRIDES") for (const group of value.split(";")) {
      const [names, mode] = group.toLowerCase().replace(/\s+/g,"").split("=");
      if (mode === undefined) continue;
      for (const name of names.split(",").map(n => n.trim()).filter(Boolean)) {
        if (dlls.has(name)) issues.add(dlls.get(name) === mode ? "DLL 재정의 중복" : "DLL 재정의 충돌");
        dlls.set(name, mode);
      }
    }
  }
  if (env.missing)
    issues.add("env 옵션에 필요한 값이 없습니다.");
  if (!count && prefix.length) issues.add("%command% 누락");
  if (mako > 1 || lsfg > 1) issues.add("프레임 생성 실행 명령 중복");
  const auto = !!status.lsfgProfile;
  const direct = lsfg || seen.get("LSFGVK_ENV") === "1" || seen.get("ENABLE_LSFG") === "1";
  const duplicateProfile = auto && (seen.get("LSFGVK_ENV") === "1" || seen.get("ENABLE_LSFG") === "1");
  if (duplicateProfile) issues.add("LSFG-VK 자동 적용과 직접 설정 중복");
  if ((auto || direct) && (seen.get("DISABLE_LSFGVK") === "1" || seen.get("DISABLE_LSFG") === "1" ||
      seen.get("ENABLE_LSFG") === "0"))
    issues.add("LSFG-VK 적용과 비활성 설정이 함께 있습니다.");
  const frameConflict = "MAKO와 LSFG-VK 동시 지정";
  if (mako && (auto || direct)) issues.add(frameConflict);
  if ((mako || direct || auto) && mlfg)
    issues.add("MLFG와 다른 프레임 생성 동시 지정");
  if (mako && !status.mako) issues.add("MAKO 실행 파일 확인 필요");
  if (lsfg && !status.lsfg) issues.add("LSFG-VK 실행 파일 확인 필요");
  const api = new Set<string>();
  const args = words.slice(end + 1);
  for (let i = 0; i < args.length; i++) {
    const value = args[i].value;
    if (value === "--") break;
    if (/^--?(?:title|note|name|window-title|windowtitle)$/i.test(value)) {
      i++;
      continue;
    }
    const flag = rendererFlag.exec(value);
    if (flag) api.add(flag[1] ? "DX" + flag[1] : "Vulkan");
  }
  if (api.size > 1) issues.add([...api].sort().join(" · ") + " 동시 지정");
  const restoreBlock = missingDll ? "백업에 필요한 공용 DLL을 설치한 뒤 다시 확인하세요."
    : mako && auto ? "복원하면 MAKO와 LSFG-VK가 겹칩니다. 자동 적용을 해제한 뒤 다시 확인하세요."
    : duplicateProfile || mako + lsfg > 1 || (mako && direct) || (mlfg && (auto || direct || mako))
      ? "복원하면 프레임 생성 설정이 겹칩니다. 먼저 중복 설정을 해제하세요."
    : (mako || mlfg) && status.lsfgProfile == null && !status.lsfgAbsent
      ? "LSFG-VK 게임 프로필을 확인할 수 없습니다. 중복 적용을 막기 위해 시작 옵션을 다시 읽어 주세요."
    : "";
  // Only the automatic-profile alert names both tools. Other blockers still need the diagnosis.
  const coveredWarning = !missingDll && mako && auto ? frameConflict : undefined;
  return { warnings: [...issues], restoreBlock, missingDll, coveredWarning };
}
