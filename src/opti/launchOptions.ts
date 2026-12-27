/**
 * The Steam launch options this plugin writes, and how to take them back out.
 *
 * Installing OptiScaler is two changes, not one: a folder full of files, and a
 * `WINEDLLOVERRIDES` entry in Steam. Removing it used to undo only the first,
 * so a game that had been "removed" still carried an override for a DLL that
 * was no longer there — harmless, but it is litter this plugin left behind and
 * nothing on screen admitted to it.
 *
 * Undoing the second half properly needs to know what was there first, which
 * only Steam can say and only while the plugin is running. `record_launch_options`
 * is therefore called at install time with whatever Steam currently passes, and
 * the answer is kept next to the install. Three things then become tellable
 * apart, which is the whole point:
 *
 * - **recorded and empty** — the game had no launch options at all, so removing
 *   OptiScaler can clear the field outright.
 * - **recorded and not empty** — there is something to put back, verbatim.
 * - **not recorded** — the install predates this, or Steam would not say. Only
 *   the override this plugin recognises is removed; anything else is left, on
 *   the grounds that it is not ours to guess about.
 */
import { recordLaunchOptions } from "./api";
import { canSet, optionGame, liveOptions, sendOptions } from "../steam";
import type { AutoPlan, LaunchRecord } from "./types";

/** What to do with the launch options when OptiScaler is removed. */
export type LaunchAction = "restore" | "clear" | "keep";

export interface LaunchState {
  layered?:string;
  preserveOnly?:boolean;
  /** Steam's current launch options, or null when the client will not say. */
  current: string | null;
  /** What was there before the install, or null when nothing was recorded. */
  recorded: string | null;
  /** The proxy filename OptiScaler is installed as, e.g. `dxgi.dll`. */
  filename: string;
}

export interface LaunchChoice {
  action: LaunchAction;
  manualOnly?: boolean;
  label: string;
  description: string;
  /** What Steam would be set to, or null to leave the field untouched. */
  value: string | null;
}

/** The `WINEDLLOVERRIDES` entry an install under this filename adds. */
export function overrideStem(filename: string): string {
  return filename.replace(/\.(dll|asi)$/i, "");
}

export function launchOptionFor(filename: string): string {
  if (filename.toLowerCase().endsWith(".asi")) return "SteamDeck=0 %command%";
  return `SteamDeck=0 WINEDLLOVERRIDES="${overrideStem(filename)}=n,b" %command%`;
}

/** Keep a manually chosen proxy when the wiki also requires flags or REFramework. */
import {wrapZenless, zenlessCommand} from "../zenless";

export function launchForInstalledProxy(filename: string, plan: AutoPlan | null) {
  const wanted = proxyOptions(filename, plan);
  return plan?.game === "Zenless Zone Zero" && plan.launch_flags?.includes("-use-d3d12")
    ? wrapZenless(wanted) : wanted;
}

function proxyOptions(filename: string, plan: AutoPlan | null) {
  if (!plan?.launch_options) return launchOptionFor(filename);
  if (plan.filename.toLowerCase() === filename.toLowerCase())
    return hasDeckOverride(plan.launch_options) ? plan.launch_options
      : mergeLaunchOptions(plan.launch_options, "SteamDeck=0 %command%");
  return mergeLaunchOptions(stripOverride(plan.launch_options, plan.filename), launchOptionFor(filename));
}

// Only environment assignments before the executable belong to Proton. Quoted
// notes, wrapper arguments and game arguments can contain the very same text.
const assignment = /^WINEDLLOVERRIDES=(?:"([^"]*)"|'([^']*)'|([^\s"']*))$/;
const envCommand = /^(?:\/(?:usr\/)?bin\/)?env$/;
function envWord(token: string) {
  // Quoting the executable or an option does not alter env's scope.
  return token.replace(/^(["'])([^"']*)\1$/, "$2");
}
const wholeAssignment = /^(["'])WINEDLLOVERRIDES=([^"']*)\1$/;
function overrideValue(token: string) {
  const parts = assignment.exec(token);
  return parts ? parts[1] ?? parts[2] ?? parts[3] : wholeAssignment.exec(token)?.[2];
}
const launchToken = /(?:[^\s"'\\]|\\.|"(?:[^"\\]|\\.)*"|'[^']*')+/g;

// Ignore examples embedded in wrapper arguments when the actual command
// follows. Preserve support for launchers with a single nested placeholder.
function commandBounds(text: string) {
  // Include both quotes around the placeholder. Leaving a single quote at
  // the head of the argument list reverses how titles and flags are parsed.
  let nested: { start: number; end: number; nested: boolean } | undefined;
  let shellOptions = false;
  let shellScript = false;
  for (const word of text.matchAll(launchToken)) {
    if (word[0] === "%command%" || word[0] === '"%command%"' || word[0] === "'%command%'") {
      // sh -c '%command%' consumes the placeholder as a script. Any
      // additional words belong to the shell, even with a bare placeholder.
      return { start: word.index, end: word.index + word[0].length, nested: shellScript };
    }
    const token = envWord(word[0]);
    shellScript = shellOptions && /^-[a-zA-Z]*c[a-zA-Z]*$/.test(token);
    shellOptions = /^(?:\/(?:usr\/)?bin\/)?(?:a|ba|da|k|z)?sh$/.test(token)
      || (shellOptions && !shellScript && /^-[a-zA-Z]+$/.test(token));
    if (!nested && word[0].includes("%command%")) {
      // Keep the whole launcher argument opaque. Splitting at a placeholder
      // inside quotes would expose part of the nested command to edits.
      nested = { start: word.index, end: word.index + word[0].length, nested: true };
    }
  }
  return nested ?? { start: -1, end: -1, nested: false };
}

// The token regex can skip an unmatched quote and resume inside its value.
// Only whitespace may fall between independently parsed tokens.
function completeTokens(text: string) {
  if (text.replace(launchToken, "").trim()) return false;
  // Never append a renderer switch to another command or a comment.
  // Remove quoted and escaped text before checking shell punctuation.
  const plain = text.replace(/\\.|"(?:[^"\\]|\\.)*"|'[^']*'/g, "x").replace(/[<>]&[0-9]+(?=\s|$)/g, "x");
  if (/[;|&\r\n]/.test(plain) || /(?:^|\s)#/.test(plain)) return false;
  if (!envOptionOffsets(environmentPrefix(text))) return false;
  const commands = [...text.matchAll(launchToken)].filter(
    word => ["%command%", '"%command%"', "'%command%'"].includes(word[0]));
  return commands.length <= 1;
}

function plainArguments(text: string) {
  const first = text.match(launchToken)?.[0];
  return !!first && /^[-+]/.test(envWord(first));
}

function environmentPrefix(text: string) {
  const { start } = commandBounds(text);
  // Steam appends a plain list of switches to the game's executable.
  if (start < 0) return plainArguments(text) ? "" : text;
  return text.slice(0, start);
}

// Track arguments consumed by env, so a directory named SteamDeck=1
// remains a directory. Unknown options can reset or split the environment.
function envOptionOffsets(prefix: string): Set<number> | null {
  const skip = new Set<number>();
  let options = false, directory = false, afterDelimiter = false;
  for (const word of prefix.matchAll(launchToken)) {
    const value = envWord(word[0]);
    if (directory) {
      if (!value || value.startsWith("-")) return null;
      skip.add(word.index);
      directory = false;
      continue;
    }
    if (afterDelimiter && value === "-") return null;
    afterDelimiter = false;
    if (options && value.startsWith("-")) {
      skip.add(word.index);
      if (value === "--") { options = false; afterDelimiter = true; }
      else if (/^-v*C$/.test(value) || value === "--chdir") directory = true;
      else if (!/^(?:-v+|--debug|-v*C.+|--chdir=.+)$/.test(value)) return null;
      continue;
    }
    options = envCommand.test(value);
  }
  return directory ? null : skip;
}

function mapEnvironment(text: string, edit: (token: string, at: number) => string) {
  const prefix = environmentPrefix(text);
  const skip = envOptionOffsets(prefix);
  if (!skip) return text;
  // A shell accepts assignments at the start, and env accepts them after
  // its name, including whole quoted arguments. Wrappers also take titles
  // and options whose values can look just like assignments.
  let scope: "shell" | "env" | "wrapper" = "shell";
  return prefix.replace(launchToken, (token: string, at: number) => {
    if (skip.has(at)) return token;
    const word = envWord(token);
    if (envCommand.test(word)) scope = "env";
    else if (scope === "env" && word === "--") return token;
    else if (scope !== "wrapper" && (/^[A-Za-z_]\w*=/.test(token)
      || (scope === "env" && /^['"][A-Za-z_]\w*=/.test(token)))) return edit(token, at);
    else scope = "wrapper";
    return token;
  }) + text.slice(prefix.length);
}

export function hasDeckOverride(text: string) {
  let matches = 0, valid = false;
  mapEnvironment(text, token => {
    if (/^['"]?SteamDeck=/.test(token)) {
      matches++;
      valid = /^(?:SteamDeck=(?:0|"0"|'0')|"SteamDeck=0"|'SteamDeck=0')$/.test(token);
    }
    return token;
  });
  return matches === 1 && valid;
}

function mapOverrides(text: string, edit: (raw: string, value: string) => string) {
  return mapEnvironment(text, token => {
    const value = overrideValue(token);
    return value !== undefined ? edit(token, value) : token;
  });
}

/** Only the last assignment sets the effective rules. An empty one still
 * deliberately shadows everything that came before it. */
function activeOverride(options: string) {
  if (!completeTokens(options)) return undefined;
  let active: { token: string; at: number; value: string; shadows: boolean } | undefined;
  let found = false;
  mapEnvironment(options, (token, at) => {
    if (!/^['"]?WINEDLLOVERRIDES=/.test(token)) return token;
    const value = overrideValue(token);
    active = value === undefined ? undefined : { token, at, value, shadows: found };
    found = true;
    return token;
  });
  return active;
}

/** An empty load order disables a DLL. Null means the DLL is not listed. */
function overrideOrder(options: string | null, filename: string): string | null {
  if (filename.toLowerCase().endsWith(".asi")) return null;
  const stem = overrideStem(filename).toLowerCase();
  const active = activeOverride(options ?? "");
  if (!active) return null;
  let order: string | null = null;
  for (const item of active.value.split(";")) {
    const at = item.indexOf("=");
    if (at < 1) continue;
    if (item.slice(0, at).split(",").some(name => name.trim().toLowerCase() === stem)) {
      order = item.slice(at + 1).trim().toLowerCase();
    }
  }
  return order;
}

export function hasOverride(options: string | null, filename: string): boolean {
  return overrideOrder(options, filename) === "n,b";
}

/** Only the game's own switches count, using the same token rules as merge. */
const gameArgument = new RegExp("(?:^|\\s+)" + launchToken.source, "g");
const renderer = /^-(?:dx|d3d|force-d3d|use-d3d)(?:11|12)$|^-(?:vulkan|force-vulkan)$/i;
// Interpret any standalone quoted game switch as a single argv element.
// Leave literal titles and notes untouched, even when they look like flags.
const literalOption = /^--?(?:title|note|name|window-title|windowtitle)$/i;
function argumentReader() {
  let literal = false;
  return (token: string) => {
    const raw = token.trim();
    // Fold only static fragments of simple switches. Do not expand variables
    // or strip backslashes inside quotes. Keep the original spelling on output.
    const word = /^(?:[\w.+-]|\\[\w.+-]|'[\w.+-]*'|"[\w.+-]*")+$/.test(raw)
      ? raw.replace(/['"\\]/g, "") : envWord(raw);
    const value = literal ? "" : word;
    literal = !literal && literalOption.test(word);
    return value.toLowerCase();
  };
}

// Stop at the game's end-of-options marker. A wrapper's separator is
// before %command%, and a quoted title can itself be the two dashes.
function switchRange(args: string) {
  const read = argumentReader();
  let needsValue = false;
  for (const item of args.matchAll(gameArgument)) {
    const word = read(item[0]);
    if (word === "--") return { startOfTail: item.index, needsValue: false };
    needsValue = literalOption.test(word);
  }
  return { startOfTail: args.length, needsValue };
}

export function hasLaunchFlags(options: string, flags: string[]) {
  if (!flags.length) return true;
  if (flags.includes("-use-d3d12") && !options.includes(zenlessCommand)) return false;
  const { start, end, nested } = commandBounds(options);
  if (start < 0 || nested || !completeTokens(options)) return false;
  const args = options.slice(end);
  const switches = args.slice(0, switchRange(args).startOfTail);
  const present = new Set((switches.match(gameArgument) ?? []).map(argumentReader()));
  const wanted = new Set(flags.map(flag => flag.toLowerCase()));
  if (flags.some(flag => renderer.test(flag)) &&
      [...present].some(flag => renderer.test(flag) && !wanted.has(flag))) return false;
  return [...wanted].every(flag => present.has(flag));
}

/** Eclipse recipes use either -switch=value or +command operand pairs.
 * Work on argv before the game separator, not a substring of a title or wrapper.
 * Never silently replace an explicitly conflicting game setting. */
export function mergeRecipeArgs(command:string, request:string){
  const {end,nested}=commandBounds(command);
  const manual=()=>new Error("이클립스 게임 인수를 안전하게 병합할 수 없습니다. 시작 옵션을 확인하세요.");
  if(end<0 || nested || !completeTokens(command))throw manual();
  const tail=command.slice(end);
  const {startOfTail,needsValue}=switchRange(tail);
  if(needsValue)throw manual();
  const existing=(tail.slice(0,startOfTail).match(gameArgument)??[]).map(argumentReader());
  const tokens=request.trim().split(/\s+/), add:string[]=[];
  for(let i=0;i<tokens.length;i++){
    const flag=tokens[i], pair=flag.startsWith("+");
    if(!/^(?:\+[\w.]+|-[\w.-]+(?:=[\w.+-]+)?)$/.test(flag))throw manual();
    const operand=pair?tokens[++i]:undefined;
    if(pair && (!operand || !/^-?[\w.]+$/.test(operand)))throw manual();
    const api = (arg:string) => arg.toLowerCase().endsWith("vulkan") ? "vulkan" : arg.slice(-2);
    if (renderer.test(flag) && existing.some(arg=>renderer.test(arg) && api(arg)!==api(flag)))
      throw Error("그래픽 API 설정이 이클립스와 충돌합니다. Steam 시작 옵션을 확인하세요.");
    const name=flag.split("=")[0].toLowerCase();
    let found=false;
    for(let j=0;j<existing.length;j++){
      if(existing[j].split("=")[0]!==name)continue;
      if(existing[j]!==flag.toLowerCase() || (pair && existing[j+1]!==operand?.toLowerCase()))
        throw Error(name+" 설정이 이클립스와 충돌합니다. Steam 시작 옵션을 확인하세요.");
      found=true;
    }
    if(!found){
      add.push(flag);
      existing.push(flag.toLowerCase());
      if(operand!==undefined){add.push(operand);existing.push(operand.toLowerCase())}
    }
  }
  if(!add.length)return command;
  return command.slice(0,end+startOfTail).trimEnd()+" "+add.join(" ")+tail.slice(startOfTail);
}

/** Add a wiki plan without discarding the user's wrappers, arguments or DLLs. */
export function mergeLaunchOptions(current: string | null, wanted: string): string {
  if (wanted.includes(zenlessCommand)) {
    const plain = (current ?? "").replace(zenlessCommand, "%command%");
    return wrapZenless(mergeLaunchOptions(plain, wanted.replace(zenlessCommand, "%command%")));
  }
  // Rewrite only the proxy names the plan actually requires. Preserve the
  // spelling, grouping, order and empty load rules of all unrelated entries.
  const rules = new Map<string, string>();
  let required = mapOverrides(wanted, (_raw, value) => {
    for (const item of value.split(";")) {
      const at = item.indexOf("=");
      if (at < 0) continue;
      for (const name of item.slice(0, at).split(",")) {
        rules.set(name.trim().toLowerCase(), item.slice(at + 1));
      }
    }
    return "";
  }).trim();
  const retained: string[] = [];
  let found = false;
  const manual = () => new Error("기존 시작 옵션을 안전하게 병합할 수 없습니다. Steam에서 직접 설정하세요.");
  const originalCommand = current ?? "";
  const bounds = commandBounds(originalCommand);
  if (!completeTokens(originalCommand)) throw manual();
  if (bounds.nested) {
    const nested = originalCommand.slice(bounds.start, bounds.end);
    // Flags appended after a shell's quoted script would become parameters
    // of the wrapper. A second DLL assignment could be shadowed inside it.
    if (required !== "%command%" || (rules.size && /WINEDLLOVERRIDES=/i.test(nested))) throw manual();
  }
  const mergedDlls = (quote?: string) => {
    const added = [...rules].map(([name, value]) => name + "=" + value);
    const value = [...retained, ...added].join(";");
    return quote ? quote + "WINEDLLOVERRIDES=" + value + quote : 'WINEDLLOVERRIDES="' + value + '"';
  };
  let command = mapEnvironment(originalCommand, token => {
    if (!rules.size || !/^['"]?WINEDLLOVERRIDES=/.test(token)) return token;
    const original = overrideValue(token);
    // Do not expand variables, change quoting of shell expressions, or
    // combine assignments that would shadow one another.
    if (original === undefined || found) throw manual();
    found = true;
    if (/[$`"\\]/.test(original)) throw manual();
    for (const item of original.split(";")) {
      if (!item.trim()) continue;
      const at = item.indexOf("=");
      if (at < 1) throw manual();
      const names = item.slice(0, at).split(",").filter(name => !rules.has(name.trim().toLowerCase()));
      if (names.length) retained.push(names.join(",") + item.slice(at));
    }
    // Keep env assignments in the user's chosen wrapper scope.
    return mergedDlls(wholeAssignment.exec(token)?.[1]);
  }).trim();
  const deckOverride = /(?:^|\s)SteamDeck=0(?=\s|$)/.test(required);
  let deckInPlace = false;
  if (deckOverride) {
    required = required.replace(/(?:^|\s)SteamDeck=0(?=\s|$)/g, " ").trim();
    command = mapEnvironment(command, token => {
      if (!/^['"]?SteamDeck=/.test(token)) return token;
      if (deckInPlace) throw manual();
      deckInPlace = true;
      return "SteamDeck=0";
    });
  }
  if (!command) command = "%command%";
  else if (!command.includes("%command%")) {
    // Steam also accepts game arguments alone. They must stay after the executable.
    command = plainArguments(command) ? "%command% " + command : command + " %command%";
  }
  const flags = required.replace("%command%", "").trim().split(/\s+/).filter(Boolean);
  // Only replace conflicting renderer switches in the game's own arguments.
  // A gamescope wrapper or quoted launch argument may have its own switches.
  const { end: start } = commandBounds(command);
  const prefix = command.slice(0, start);
  const allArgs = command.slice(start);
  const { startOfTail, needsValue } = switchRange(allArgs);
  let args = allArgs.slice(0, startOfTail);
  for (const flag of flags) {
    let present = false;
    const read = argumentReader();
    args = args.replace(gameArgument, token => {
      const arg = read(token);
      if (arg === flag.toLowerCase()) {
        if (present) return "";
        present = true;
      } else if (renderer.test(flag) && renderer.test(arg)) {
        return "";
      }
      return token;
    });
    if (!present && needsValue) throw manual();
    if (!present) args += ` ${flag}`;
  }
  command = prefix + args + allArgs.slice(startOfTail);
  const merged = rules.size && !found ? mergedDlls() + " " + command : command;
  return deckOverride && !deckInPlace ? `SteamDeck=0 ${merged}` : merged;
}

/**
 * The same launch options with our override taken out and nothing else.
 *
 * Conservative on purpose: a user may have added `-dx12` or a gamescope
 * wrapper of their own alongside the override, and those are not this plugin's
 * to delete. Only a `WINEDLLOVERRIDES=` assignment naming the proxy we
 * installed is dropped. A leftover bare `%command%` is Steam's own default
 * written out longhand, so that collapses to an empty field.
 */
export function stripOverride(options: string, filename: string): string {
  if (filename.toLowerCase().endsWith(".asi")) return options;
  const stem = overrideStem(filename).toLowerCase();
  const active = activeOverride(options);
  if (!active) return options;
  const { token, at, value, shadows } = active;
  const retained = value.split(";").flatMap(item => {
    const eq = item.indexOf("=");
    if (eq < 0 || item.slice(eq + 1).trim().toLowerCase() !== "n,b") return [item];
    const names = item.slice(0, eq).split(",").filter(name => name.trim().toLowerCase() !== stem);
    return names.length ? [names.join(",") + item.slice(eq)] : [];
  }).join(";");
  if (retained === value) return options;
  const replacement = retained || shadows ? token.replace(value, () => retained) : "";
  const suffix = options.slice(at + token.length);
  const collapsed = (options.slice(0, at) + replacement + (replacement ? suffix : suffix.trimStart())).trim();
  return collapsed === "%command%" ? "" : collapsed;
}

/**
 * What the user can be offered when OptiScaler is removed, best answer first.
 *
 * "Put back what was there" is only offered when there was something — which is
 * exactly the condition the question is worth asking under. Clearing is offered
 * whenever the result is known: the record says the game had no launch options
 * at all, or the override we installed is visibly in what Steam reports.
 *
 * When neither is true, nothing here is known to be ours — and the honest
 * answer used to be to offer nothing, which is how a client build with no way
 * to read launch options turned this whole feature into a dialog that did
 * nothing. Clearing is offered even then, last and never as the default, and
 * says plainly that it empties the field rather than pruning it. Doing nothing
 * has to be a choice the user makes, not one made for them by a missing API.
 *
 * Two choices that would produce the same launch options are collapsed into
 * one, because a dialog offering the same outcome twice is one nobody can
 * answer.
 */
export function launchChoices(state: LaunchState): LaunchChoice[] {
  const { current, recorded, filename } = state;
  if(state.preserveOnly)return [{action:"keep",label:"현재 옵션 유지",description:"다른 탭 또는 수동 설정을 유지합니다.",value:null}];
  if(state.layered!==undefined)return [
    {action:"restore",label:"OptiScaler 시작 옵션만 복구",description:state.layered||"시작 옵션 없음",value:state.layered},
    {action:"keep",label:"현재 옵션 유지",description:"Steam 설정은 변경하지 않습니다.",value:null},
  ];
  const known = current !== null && hasOverride(current, filename)
    ? stripOverride(current, filename) : null;
  const preexisting = overrideOrder(recorded, filename) !== null;
  const restore: LaunchChoice[] =
    recorded !== null && recorded.trim() !== "" && recorded !== current
      ? [{
          action: "restore",
          // A previous choice must never silently discard arguments added
          // since installation. Keep the full restore available explicitly.
          manualOnly: known !== recorded,
          label: "설치 전 옵션 복원",
          description: recorded,
          value: recorded,
        }]
      : [];

  const keep: LaunchChoice = {
    action: "keep",
    label: "현재 옵션 유지",
    description: current
      ? `Steam에 유지할 옵션: ${current}`
      : "Steam 설정은 변경하지 않습니다.",
    value: null,
  };

  const blind = known === null && current === null;

  // Removing the proxy manually can leave wiki flags or another DLL.
  // Restore the exact empty backup only after a separate explicit choice.
  const emptyRestore: LaunchChoice = {
    action: "restore", manualOnly: true, label: "설치 전 빈 상태로 복원",
    description: "설치 후 직접 추가한 옵션과 다른 DLL의 재정의까지 모두 지웁니다.", value: "",
  };
  if (known === null && !blind) {
    return recorded === "" && current !== "" ? [keep, emptyRestore] : [...restore, keep];
  }

  const cleared = known ?? "";
  const clear: LaunchChoice = {
    action: "clear",
    manualOnly: blind || preexisting,
    label:
      blind
        ? "시작 옵션 비우기"
        : cleared === ""
          ? "시작 옵션 비우기"
          : "OptiScaler 재정의 옵션만 제거",
    description: blind
      ? `Steam에서 현재 시작 옵션을 받지 못했습니다. 직접 추가한 내용을 포함해 입력란 전체를 비웁니다.`
      : cleared === ""
        ? recorded === ""
          ? "OptiScaler 설치 전에는 시작 옵션이 없었습니다."
          : "시작 옵션을 비웁니다."
        : `남길 시작 옵션 · ${cleared}`,
    value: cleared,
  };

  // A choice that would write back what Steam already has, or that lands on
  // the same string as one already on offer, is not a choice.
  const duplicate =
    cleared === current || restore.some((choice) => choice.value === cleared);
  if (duplicate) return [...restore, keep];
  // An originally empty field can still contain wiki switches, REFramework,
  // or later user additions after stripping the proxy. Offer a full restore
  // separately and only by explicit choice for this removal.
  if (recorded === "" && cleared !== "") {
    return [clear, keep, emptyRestore];
  }
  // Blind clearing is a guess, so it never leads — the safe answer does.
  return blind ? [...restore, keep, clear] : [...restore, clear, keep];
}

/**
 * The choice to act on, honouring a remembered answer only if it still applies.
 *
 * Undefined when there is nothing to choose between — a game Steam does not
 * own, which has no launch options to decide about at all.
 */
export function resolveChoice(
  choices: LaunchChoice[],
  remembered: LaunchAction | null,
): LaunchChoice | undefined {
  const match = remembered && choices.find((choice) => choice.action === remembered && !choice.manualOnly);
  return match || choices.find(choice => !choice.manualOnly);
}

/** Whether the removal dialog has anything to ask about at all. */
export function hasLaunchQuestion(appid: string | null, state: LaunchState): boolean {
  if (!appid) return false;
  return launchChoices(state).some((choice) => choice.action !== "keep");
}

/** The record as the backend reports it, as the nullable string the UI reasons in. */
export function recordedValue(record: LaunchRecord | undefined): string | null {
  return record?.recorded ? record.value : null;
}

/**
 * What Steam passes this game right now, from whichever source can say.
 *
 * The client is asked first because it is live; Steam only flushes its config
 * file periodically, so a value written seconds ago may not be in it yet. But
 * the client getter is missing from some builds entirely, and on those this
 * was the single point of failure that made the whole feature inert — the
 * plugin could see neither its own override nor anything it had replaced.
 */
export async function currentLaunchOptions(appid: string | null): Promise<string | null> {
  return appid ? (await launchSnapshot(appid))?.value ?? null : null;
}

async function launchSnapshot(appid: string) {
  const value=await liveOptions(appid);
  return value===null?null:{value,source:"live"};
}

export const UNCONFIRMED_LAUNCH = "Steam에 저장된 시작 옵션을 확인하지 못했습니다. Steam 속성에서 확인하세요.";

/** Steam sometimes acknowledges a change before its details store updates.
 * Retry only the read, never the write. A different value may be a user edit.
 * This same rule applies to setup, repair, removal and recovery. */
export async function writeLaunchOptions(
  appid: string,
  before: string | null,
  value: string,
  active: () => boolean,
  beforeWrite?:()=> (()=>void),
): Promise<{ state: "confirmed" | "refused" | "unconfirmed"; current: string | null }> {
  if (!active()) return { state: "refused", current: before };
  const initial = await launchSnapshot(appid);
  if (!initial || initial.value !== before) {
    return { state: "unconfirmed", current: initial?.value ?? null };
  }
  if(!active())return {state:"refused",current:before};
  if (before!==value && !canSet(optionGame(appid)))
    throw Error("Steam 시작 옵션 저장 API를 사용할 수 없습니다.");
  const rejected=beforeWrite?.();
  if (before!==value && await sendOptions(appid,value)===false) {
    rejected?.();
    return { state: "refused", current: before };
  }
  // Steam may accept a write before the details store has caught up. A
  // different live command is an external edit. Never replay the write.
  let current:string|null=null;
  for(const delay of [0,120,250,500,1000,1500]){
    if(delay)await new Promise(resolve=>setTimeout(resolve,delay));
    if(!active())break;
    current=await liveOptions(appid);
    if(current===value || (current!==null && current!==before))break;
  }
  return { state: current === value && active() ? "confirmed" : "unconfirmed", current };
}

/** Require a recoverable launch record before any automatic Steam edit. */
export async function backupLaunchOptions(appid: string, target: string, current: string) {
  const record = await recordLaunchOptions(target, current, appid);
  if (!record?.ok || record.recorded !== true || typeof record.value !== "string") {
    throw new Error("기존 시작 옵션을 백업하지 못해 변경하지 않았습니다.");
  }
  if (await currentLaunchOptions(appid) !== current) {
    throw new Error("Steam 시작 옵션이 변경되었습니다. 다시 확인하세요.");
  }
  return record.value;
}
