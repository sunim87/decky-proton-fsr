import {
  optionGame as gameFor,
  liveOptions,
  account,
  checkedBackup,
  commit,
  replaceComboBackup,
  matchesApplied,
  forget,
  type Game,
} from "./steam";
import { checkLegacyFrames, combine, protectFrame, frameEdit, type Settings, type Status } from "./commands";
import { mergeRecipeArgs,mergeLaunchOptions, writeLaunchOptions } from "./opti/launchOptions";
import { framePlan } from "./opti/framePlan";

import { zenlessMode, unwrapZenless } from "./zenless";
export type Recipe = { env?: Record<string, string>; args?: string };
type Opti = { wanted: string; frame?: { choice: Settings; status: Status } };
type Layers = { base: string; combo?: string; skipFrame?: boolean; opti?: Opti; eclipse?: Recipe };
const mismatch = "Steam 시작 옵션이 적용 기록과 다릅니다. 다른 설정을 보호하기 위해 변경을 중단했습니다.";
const locks = new Set<number>();
export async function exclusive<T>(id: number, action: () => Promise<T>) {
  if (locks.has(id)) throw Error("이 게임의 시작 옵션을 다른 탭에서 변경 중입니다.");
  locks.add(id);
  try {
    return await action();
  } finally {
    locks.delete(id);
  }
}
function storage(g: Game) {
  return "decky-fsr:layers:1:" + account() + ":" + g.id;
}
function validate(value: string) {
  if ((value.match(/%command%/gi) ?? []).length > 1) throw Error("시작 옵션에 %command%가 중복됩니다.");
}
export function renderLayers(state: Layers, withCombo = true) {
  let value = (withCombo ? state.combo : undefined) ?? state.base;
  validate(value);
  const o = state.opti;
  if (o) {
    value =
      o.frame && !(withCombo && state.combo !== undefined && state.skipFrame)
        ? framePlan(value, o.wanted, o.frame.choice, o.frame.status).text
        : mergeLaunchOptions(value, o.wanted);
  }
  const e = state.eclipse;
  if (e) {
    const env = e.env ?? {};
    const dll = env.WINEDLLOVERRIDES;
    if (
      Object.keys(env).some((k) => !["SteamDeck", "WINEDLLOVERRIDES"].includes(k)) ||
      (env.SteamDeck !== undefined && env.SteamDeck !== "0") ||
      (dll !== undefined && !/^[\w.,-]+=[nb,]+(?:;[\w.,-]+=[nb,]+)*$/i.test(dll)) ||
      (e.args && !/^[\w +.=\-]+$/.test(e.args))
    )
      throw Error("지원하지 않는 이클립스 시작 옵션입니다.");
    const wanted = [
      env.SteamDeck === "0" ? "SteamDeck=0" : "",
      dll ? 'WINEDLLOVERRIDES="' + dll + '"' : "",
      "%command%",
    ]
      .filter(Boolean)
      .join(" ");
    value = mergeLaunchOptions(value, wanted);
    // Preserve repeated numeric operands in the engine's +command sequences.
    const args = e.args?.trim();
    if(args)value=mergeRecipeArgs(value,args);
  }
  validate(value);
  return value;
}
// Keep the intended metadata until a live Steam read confirms the command.
// Recovery only repairs this account's local records. It never writes to Steam.
type Intent = {
  raw: string | null;
  undo: ReturnType<typeof checkedBackup>;
  next: Layers;
  combo: boolean;
  task?: string;
};
function stage(s: Snapshot, next: Layers, combo = false, task?: string) {
  if (
    storage(s.g) !== s.key ||
    localStorage.getItem(s.key) !== s.raw ||
    localStorage.getItem(s.key + ":saving") !== s.pending ||
    JSON.stringify(checkedBackup(s.g)) !== JSON.stringify(s.undo)
  )
    throw Error(mismatch);
  const record: Intent = { raw: s.raw, undo: s.undo, next, combo, task };
  const value = JSON.stringify(record),
    key = s.key + ":saving",
    previous = s.pending;
  if (s.retryOnly && value !== previous) throw Error(mismatch);
  // A rejected retry says nothing about a previous write whose reply was lost.
  const rollback = () => {
    if (localStorage.getItem(key) !== value) return;
    saveChecked(key, previous);
  };
  try {
    localStorage.setItem(key, value);
    if (localStorage.getItem(key) !== value) throw Error("시작 옵션 복구 기록을 저장할 수 없습니다.");
  } catch (err) {
    rollback();
    throw err;
  }
  s.pending = value;
  return rollback;
}
function saveChecked(key: string, value: string | null) {
  if (value === null) localStorage.removeItem(key);
  else localStorage.setItem(key, value);
  if (localStorage.getItem(key) !== value) throw Error("시작 옵션 복구 기록을 저장하지 못했습니다. 새로고침하세요.");
}
function completeIntent(key: string, task?: string) {
  if (task) saveChecked(key + ":done", task);
  saveChecked(key + ":saving", null);
}
// An external tool can toggle its wrapper after our first write. Only
// migrate confirmed records when replaying every layer yields the live text.
function syncExternalFrame(g: Game, current: string, key: string) {
  const raw = localStorage.getItem(key);
  const undo = checkedBackup(g);
  if (undo?.pending || (!raw && !undo)) return false;
  let next: Layers;
  let before: string;
  try {
    const state: Layers = raw ? JSON.parse(raw) : {base:undo!.before, combo:undo!.after};
    const old = renderLayers(state);
    if (old === current || (undo && (undo.after !== old || undo.before !== renderLayers(state,false)))) return false;
    if (!!undo !== (state.combo !== undefined)) return false;
    const change = frameEdit(old, current);
    if (!change) return false;
    const base = change(state.base);
    const combo = state.combo === undefined ? undefined : change(state.combo);
    if (base === undefined || (state.combo !== undefined && combo === undefined)) return false;
    next = {...state,base,combo};
    before = renderLayers(next,false);
    if (renderLayers(next) !== current || (undo && change(undo.before) !== before)) return false;
  } catch { return false; }
  if (raw && undo) {
    // Reuse the recovery journal for the two records. A reload after either
    // write can complete the migration without invoking the Steam setter.
    const s: Snapshot = {key,raw,undo,state:JSON.parse(raw),g,pending:null,retryOnly:false};
    stage(s,next);
    persist(s,next);
  } else if (raw) {
    saveChecked(key,JSON.stringify(next));
  } else {
    replaceComboBackup(g,undo,before,current,true);
  }
  return true;
}

export function reconcile(g: Game, current: string, inside = false) {
  if (!inside && locks.has(g.id)) return false;
  if (!account()) return false;
  const key = storage(g),
    pending = localStorage.getItem(key + ":saving");
  if (pending === null) return syncExternalFrame(g,current,key);
  if (!pending) throw Error(mismatch);
  const intent: Intent = JSON.parse(pending);
  const { raw, undo, next, combo, task } = intent;
  if (renderLayers(next) !== current) return false;
  const saved = localStorage.getItem(key);
  const target = next.opti || next.eclipse ? JSON.stringify(next) : null;
  if (saved !== raw && saved !== target) return false;
  const prior = checkedBackup(g),
    before = renderLayers(next, false);
  const same = JSON.stringify(undo) === JSON.stringify(prior);
  const updated = prior?.after === current && prior.before === before;
  if (!same && !updated && !(prior === null && before === current)) return false;
  if (combo && before !== current && !updated) return false;
  if (prior && (same || prior.pending))
    replaceComboBackup(g, prior, before, current, next.combo !== undefined);
  saveChecked(key, target);
  completeIntent(key, task);
  return true;
}
function snapshot(g: Game, current: string, inside = false, reapplyCombo = false) {
  if (!inside && locks.has(g.id)) throw Error("이 게임의 시작 옵션을 다른 탭에서 변경 중입니다.");
  reconcile(g, current, inside);
  if (!account()) throw Error("Steam 계정을 확인한 뒤 다시 시도하세요.");
  const key = storage(g),
    raw = localStorage.getItem(key),
    undo = checkedBackup(g);
  if (raw === "") throw Error(mismatch);
  let state: Layers = raw !== null
    ? JSON.parse(raw)
    : undo && matchesApplied(undo, current)
      ? { base: undo.before, combo: current }
      : { base: current };
  const pending = localStorage.getItem(key + ":saving");
  let retryOnly = false;
  const recorded = renderLayers(state);
  if (undo && !matchesApplied(undo, current) && undo.before !== current) throw Error(mismatch);
  if (recorded !== current) {
    // Both sides of a confirmed combo must match the recorded mod layers.
    // Project the live baseline in memory only. Keep the original history
    // for stage/rollback until the requested change has succeeded.
    if (!undo || state.combo === undefined ||
        undo.before !== current || renderLayers(state, false) !== current) throw Error(mismatch);
    if (!undo.pending) {
      if (undo.after !== recorded) throw Error(mismatch);
      if (pending !== null) {
        // A prior mod request may still complete. Permit only the identical
        // transaction, never an unrelated change from a different tab.
        const intent: Intent = JSON.parse(pending);
        if (reapplyCombo || intent.combo !== false || intent.raw !== raw ||
            JSON.stringify(intent.undo) !== JSON.stringify(undo) ||
            !intent.next || intent.next.combo !== undefined || intent.next.base !== state.base)
          throw Error(mismatch);
        retryOnly = true;
      }
      state = { ...state, combo: undefined, skipFrame: false };
    } else {
      if (!reapplyCombo || pending === null) throw Error(mismatch);
      // An unacknowledged retry must describe this same layer and baseline.
      const intent: Intent = JSON.parse(pending);
      if (!undo.pending || !intent.combo || intent.task || intent.raw !== raw ||
          intent.undo?.before !== current || renderLayers(intent.next, false) !== current ||
          renderLayers(intent.next) !== undo.after) throw Error(mismatch);
    }
  }
  return { key, raw, undo, state, g, pending, retryOnly };
}
type Snapshot = ReturnType<typeof snapshot>;
function persist(s: Snapshot, next: Layers, combo = false, task?: string) {
  // A delayed reply must not consume another window's recovery transaction.
  if (storage(s.g) !== s.key || localStorage.getItem(s.key) !== s.raw ||
      localStorage.getItem(s.key + ":saving") !== s.pending) throw Error(mismatch);
  const before = renderLayers(next, false),
    after = renderLayers(next);
  if (!combo) replaceComboBackup(s.g, s.undo, before, after, next.combo !== undefined);
  saveChecked(s.key, next.opti || next.eclipse ? JSON.stringify(next) : null);
  completeIntent(s.key, task);
}
// Explicitly forgetting an old combo adopts Steam's value. On an external
// edit we can no longer infer which parts still belong to each tab.
export function discardCombo(g: Game, record: ReturnType<typeof checkedBackup>, current?: string, adoptExternal=false) {
  if (locks.has(g.id) || !record || current===undefined) return false;
  const key=storage(g);
  try {
    if (localStorage.getItem(key+":saving") !== null) return false;
    const raw=localStorage.getItem(key);
    if (raw === null) return forget(g,record);
    const s: Layers=JSON.parse(raw);
    let next:string|null=null;
    if (renderLayers(s)===current) {
      if (s.skipFrame && s.opti) s.opti={wanted:s.opti.wanted};
      next=JSON.stringify({...s,base:s.combo??s.base,combo:undefined,skipFrame:false});
    } else if (renderLayers(s,false)===current) {
      next=JSON.stringify({...s,combo:undefined,skipFrame:false});
    } else if (!adoptExternal) return false;
    // Write the replacement first. A quota error must not consume the undo record.
    if (next===null) localStorage.removeItem(key);
    else localStorage.setItem(key,next);
    if (localStorage.getItem(key)===next && forget(g,record)) return true;
    localStorage.setItem(key,raw);
    return false;
  } catch { return false; }
}
// The pre-plugin baseline excludes wrappers added by either Combo or Opti.
// A game with no history owns all of its existing launch options.
export function frameStatus(g: Game, current: string, status: Status): Status {
  try {
    const raw = localStorage.getItem(storage(g));
    const undo = checkedBackup(g);
    const state: Layers | null = raw === null ? null : JSON.parse(raw);
    const base = state?.base ?? undo?.before ?? current;
    const previous = state ? renderLayers(state) : undo?.after;
    if (previous !== undefined && previous !== current && current !== undo?.before &&
        !(undo && matchesApplied(undo,current))) {
      // A simultaneous manual edit cannot be rebased. Show the live wrapper
      // anyway so the standalone copy action cannot drop it.
      return protectFrame(frameEdit(previous,current)?.(base) ?? current, status);
    }
    return protectFrame(base,status);
  } catch {
    // A corrupt backup must not hide an otherwise readable live wrapper.
    try { return protectFrame(current,status); } catch { return status; }
  }
}

export function comboPlan(g: Game, current: string, base: string, choice: Settings, status: Status) {
  const key = storage(g);
  if (localStorage.getItem(key) === null)
    return { ...combine(base, choice, protectFrame(base, status)), previewRaw: null, previewPending: localStorage.getItem(key + ":saving") };
  const s = snapshot(g, current, false, true);
  const protectedStatus = protectFrame(s.state.base, status);
  const plan = combine(s.state.base, choice, protectedStatus);
  const next = { ...s.state, combo: plan.text, skipFrame: false };
  if (next.opti?.frame && (protectedStatus.externalFrame || choice.renderer !== "keep" || status.lsfgProfile || (choice.fsr && choice.mlfg)))
    next.skipFrame = true;
  return { ...plan, text: renderLayers(next), layers: next, previewRaw: s.raw, previewPending: s.pending };
}

type ComboPreview = { text: string; layers?: Layers; previewRaw?: string | null; previewPending?: string | null };
export function checkComboPreview(g: Game, plan?: ComboPreview) {
  const key = storage(g);
  if (!plan || plan.previewRaw !== localStorage.getItem(key) ||
      plan.previewPending !== localStorage.getItem(key + ":saving")) throw Error(mismatch);
}
export function commitCombo(
  g: Game,
  current: string,
  value: string,
  undo: boolean,
  owner: number,
  record: ReturnType<typeof checkedBackup>,
  plan?: ComboPreview,
) {
  return exclusive(g.id, async () => {
    // The last remaining combo has no layer file. Its restore still needs
    // an intent so a disconnect after the write cannot strand the backup.
    const key = storage(g);
    const raw = localStorage.getItem(key);
    const pending = localStorage.getItem(key + ":saving");
    if (!undo) checkComboPreview(g,plan);
    if (pending === "" || (!undo && plan?.text !== value))
      throw Error(mismatch);
    const s: Snapshot | null = raw !== null
      ? snapshot(g, current, true, !undo)
      : undo && record
        ? { key, pending, retryOnly: false, raw: null, undo: record, state: {base:record.before, combo:current}, g }
        : null;
    // Steam drops the combo backup when a normal apply returns to the
    // original command. Stage the same removal for the mod layers so a
    // subsequent external wrapper edit can still be reconciled.
    const clearCombo = s && (undo || value === renderLayers(s.state, false));
    const next = s ? (clearCombo ? { ...s.state, combo: undefined, skipFrame: false } : plan?.layers) : null;
    if (
      s &&
      (!next || renderLayers(next) !== value || renderLayers(next, false) !== renderLayers(s.state, false))
    )
      throw Error(mismatch);
    // Steam verification awaits a live read, during which another panel can
    // create a layer even when the preview started with no layer at all.
    await commit(g, current, value, undo, owner, record, () => {
      if (storage(g) !== key || localStorage.getItem(key) !== raw ||
          localStorage.getItem(key + ":saving") !== pending) throw Error(mismatch);
      return s && next ? stage(s, next, true) : () => {};
    });
    if (s && next) persist(s, next, true);
  });
}
export function eclipseChange(
  appid: string,
  current: string,
  recipe: Recipe,
  restore: boolean,
  allowed: string[],
  task?: string,
  inside = false,
) {
  const g = gameFor(appid),
    s = snapshot(g, current, inside);
  if (task && localStorage.getItem(s.key + ":done") === task) {
    return { value: current, stage: () => undefined, finish: () => {} };
  }
  if (restore && !s.state.eclipse) return null;
  if (!restore && current !== allowed[0] && !s.state.eclipse) throw Error(mismatch);
  const next = { ...s.state, eclipse: restore ? undefined : recipe };
  const value = renderLayers(next);
  return { value, stage: () => stage(s, next, false, task), finish: () => persist(s, next, false, task) };
}
export function acknowledgeEclipse(appid: string, task: string) {
  const key = storage(gameFor(appid)) + ":done";
  if (localStorage.getItem(key) === task) localStorage.removeItem(key);
}
export async function keepOptiChecked(appid:string, expected:string, owner:number) {
  checkOptiAccount(appid,owner,true);
  const live=await liveOptions(appid);
  checkOptiAccount(appid,owner,true);
  if (live !== expected) throw Error("작업 중 Steam 시작 옵션이 변경되어 복구 기록을 유지했습니다.");
  keepOpti(appid,expected);
}
export function keepOpti(appid: string, current: string) {
  const s = snapshot(gameFor(appid), current);
  if (s.retryOnly) throw Error(mismatch);
  if (!s.state.opti) return;
  const withoutEclipse = { ...s.state, eclipse: undefined };
  const next = {
    ...s.state,
    opti: undefined,
    base: renderLayers(withoutEclipse, false),
    combo: s.state.combo === undefined ? undefined : renderLayers(withoutEclipse),
  };
  if (renderLayers(next) !== current) throw Error(mismatch);
  persist(s, next);
}
// If an older installation cannot be separated from later edits, removing
// files is still safe. Do not offer a full Steam rollback in that case.
// The backup file in a shared game folder predates the per-account layer
// history. Never use it as a fallback if another local user owns the edit.
export function checkOptiAccount(appid:string,expected:number,sharedBackup=false){
  if(!expected || expected!==account()) throw Error("Steam 계정이 변경되었습니다. 게임 정보를 다시 열어 주세요.");
  if(!sharedBackup)return;
  const g=gameFor(appid);
  if(JSON.parse(localStorage.getItem(storage(g))||"null")?.opti)return;
  for(let i=0;i<localStorage.length;i++){
    const k=localStorage.key(i);
    if(!k)continue;
    const match=/^decky-fsr:layers:1:(\d+):(\d+)(:saving)?$/.exec(k);
    if(!match||Number(match[1])===expected||Number(match[2])!==g.id)continue;
    const data=JSON.parse(localStorage.getItem(k)||"null");
    if(data?.opti || data?.next?.opti)
      throw Error("다른 Steam 계정에서 적용한 OptiScaler 시작 옵션입니다. 해당 계정에서 복구하세요.");
  }
}
export function optiRemoval(appid: string | null, current: string | null) {
  if (!appid || current === null) return {};
  try {
    checkOptiAccount(appid,account(),true);
    const layered = withoutOpti(appid, current);
    const g = gameFor(appid);
    if (layered === undefined && (checkedBackup(g) || localStorage.getItem(storage(g))))
      return { preserveOnly: true };
    return { layered };
  } catch {
    return { preserveOnly: true };
  }
}
export function withoutOpti(appid: string | null, current: string | null) {
  if (!appid || current === null) return undefined;
  const g = gameFor(appid);
  reconcile(g, current);
  if (localStorage.getItem(storage(g)) === null) return undefined;
  const s = snapshot(g, current);
  return s.state.opti ? renderLayers({ ...s.state, opti: undefined }) : undefined;
}
export async function saveOpti(
  appid: string,
  current: string | null,
  requested: string,
  active: () => boolean,
  opti?: Opti,
  owner=account(),
) {
  const g = gameFor(appid);
  return exclusive(g.id, async () => {
    checkOptiAccount(appid,owner,!opti);
    if (current === null) throw Error(mismatch);
    const s = snapshot(g, current, true);
    if (!opti && !s.state.opti) {
      if (s.state.eclipse || s.undo)
        throw Error("다른 탭의 시작 옵션을 보호하기 위해 전체 복원을 중단했습니다.");
      checkLegacyFrames(current,requested);
      return writeLaunchOptions(appid, current, requested, ()=>active()&&owner===account());
    }
    if (opti?.frame) {
      const status = protectFrame(s.state.base, opti.frame.status);
      if (status.externalFrame && requested !== mergeLaunchOptions(current, opti.wanted))
        throw Error("기존 프레임 생성 명령어를 유지하려면 시작 옵션을 다시 읽어 주세요.");
      opti = {...opti, frame:{...opti.frame,status}};
    }
    const next = { ...s.state, opti, skipFrame: false };
    if (opti?.frame && mergeLaunchOptions(current, opti.wanted) === requested)
      next.opti = { wanted: opti.wanted };
    // A launcher-only edit must keep the Opti frame wrapper and combo precedence.
    const prior = s.state.opti;
    if (opti && !opti.frame && prior && zenlessMode(prior.wanted) !== undefined && zenlessMode(opti.wanted) !== undefined &&
        unwrapZenless(prior.wanted) === unwrapZenless(opti.wanted)) {
      next.opti = { ...prior, wanted: opti.wanted };
      next.skipFrame = !!s.state.skipFrame;
    }
    const value = renderLayers(next);
    if (!opti && value !== requested) throw Error(mismatch);
    const valid = () => active() && s.key === storage(g) && localStorage.getItem(s.key) === s.raw;
    const result = await writeLaunchOptions(appid, current, value, valid, () => stage(s, next));
    if (result.state === "confirmed") persist(s, next);
    return result;
  });
}
