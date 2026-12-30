import {
  optionGame as gameFor,
  liveOptions,
  account,
  checkedBackup,
  commit,
  confirmPending,
  verifyLaunchWrite,
  replaceComboBackup,
  matchesApplied,
  forget,
  type Game,
  type LaunchDispatch,
} from "./steam";
import { checkLegacyFrames, combine, protectFrame, frameEdit, type Settings, type Status } from "./commands";
import { currentLaunchOptions,mergeRecipeArgs,mergeLaunchOptions, writeLaunchOptions } from "./opti/launchOptions";
import { framePlan } from "./opti/framePlan";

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
  // An absent flag on an older mod transaction also requires live verification.
  verified?: boolean;
};
function stage(s: Snapshot, next: Layers, combo = false, task?: string, live?: string) {
  if (
    storage(s.g) !== s.key ||
    localStorage.getItem(s.key) !== s.raw ||
    localStorage.getItem(s.key + ":saving") !== s.pending ||
    JSON.stringify(checkedBackup(s.g)) !== JSON.stringify(s.undo)
  )
    throw Error(mismatch);
  const record: Intent = { raw: s.raw, undo: s.undo, next, combo, task };
  if (!combo) record.verified = live === undefined || live === renderLayers(next);
  const value = JSON.stringify(record),
    key = s.key + ":saving",
    previous = s.pending;
  if (s.retryOnly && value !== previous) {
    // Older versions did not record the verification flag.
    if (!previous || JSON.stringify({...JSON.parse(previous),verified:false}) !== value) throw Error(mismatch);
  }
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
function projectExternalFrame(raw: string | null, undo: ReturnType<typeof checkedBackup>, current: string) {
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
  return {next,before};
}
function syncExternalFrame(g: Game, current: string, key: string) {
  const raw = localStorage.getItem(key);
  const undo = checkedBackup(g);
  const projected = projectExternalFrame(raw,undo,current);
  if (!projected) return false;
  const {next,before} = projected;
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
  return reconcileSaved(g, current, false);
}
function reconcileSaved(g: Game, current: string, verified: boolean) {
  const key = storage(g),
    pending = localStorage.getItem(key + ":saving");
  if (pending === null) return syncExternalFrame(g,current,key);
  if (!pending) throw Error(mismatch);
  const intent: Intent = JSON.parse(pending);
  const { raw, undo, next, combo, task } = intent;
  if (!combo && !verified && !intent.verified) return false;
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
  // A single optimistic Steam echo must not finalize a pending application
  // or discard the original backup during a restore. A completed commit
  // has already confirmed or removed its backup before persisting layers.
  if (combo && !verified && prior && (prior.pending || (same && before === current))) return false;
  if (prior && (same || prior.pending))
    replaceComboBackup(g, prior, before, current, next.combo !== undefined);
  saveChecked(key, target);
  completeIntent(key, task);
  return true;
}

// Explicit rereads can settle a delayed write without dispatching it again.
// Revalidate the entire journal across asynchronous live Steam samples.
export async function confirmCombo(g: Game, current: string, owner: number) {
  return confirmJournal(g,current,owner,false);
}
async function confirmJournal(g: Game, current: string, owner: number, inside: boolean) {
  if (!owner || owner !== account()) return false;
  const key = storage(g), prior = checkedBackup(g);
  const raw = localStorage.getItem(key);
  const pending = localStorage.getItem(key + ":saving");
  const valid = () => owner === account() && localStorage.getItem(key) === raw &&
    localStorage.getItem(key + ":saving") === pending &&
    JSON.stringify(checkedBackup(g)) === JSON.stringify(prior);
  if (pending === null) {
    if (!prior?.pending || prior.after !== current) return true;
    return exclusive(g.id, () => confirmPending(g, current, owner, valid));
  }
  const intent: Intent = JSON.parse(pending);
  if (renderLayers(intent.next) !== current || intent.verified) return true;
  const verify = async () => {
    const before = prior
      ? (prior.after === current ? prior.previousAfter ?? prior.before : prior.after)
      : raw ? renderLayers(JSON.parse(raw)) : intent.next.base;
    // Separate launchers permit only a return to the exact backed-up command.
    const restore = intent.combo && intent.next.combo === undefined && prior?.before === current;
    // Old shortcut backups can predate Steam's shortcut list.
    const shortcut = restore && g.shortcut ? gameFor(String(g.id)).shortcut : g.shortcut;
    const check = await verifyLaunchWrite(g, before, current, valid, restore, shortcut);
    return check.confirmed && valid() && reconcileSaved(g, current, true);
  };
  return inside ? verify() : exclusive(g.id,verify);
}

// Mod screens can recover their own delayed result. Never use this path
// to acknowledge another tab's save or a different Eclipse task.
export async function recoverMod(g: Game, current: string, owner: number, task?: string) {
  if (!owner || owner !== account()) throw Error(mismatch);
  const pending = localStorage.getItem(storage(g) + ":saving");
  if (pending === null) return;
  const intent: Intent = JSON.parse(pending);
  if (intent.combo || intent.task !== task || renderLayers(intent.next) !== current) return;
  if (intent.verified) {
    if (!reconcile(g,current,task !== undefined)) throw Error(mismatch);
  } else if (!await confirmJournal(g,current,owner,task !== undefined)) throw Error(mismatch);
}
export async function readLayerOptions(appid: string | null) {
  const owner = account();
  const value = await currentLaunchOptions(appid);
  if (!owner || owner !== account()) return null;
  if (appid && value !== null) await recoverMod(gameFor(appid),value,owner);
  return owner === account() ? value : null;
}
function snapshot(g: Game, current: string, inside = false,
  action: "mod" | "preview" | "apply" | "restore" = "mod") {
  const preview = action === "preview", reapplyCombo = action === "apply";
  const editingCombo = reapplyCombo || action === "restore";
  if (!inside && locks.has(g.id)) throw Error("이 게임의 시작 옵션을 다른 탭에서 변경 중입니다.");
  if (!preview) reconcile(g, current, inside);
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
  // A standalone combo save can have only an undo record. Its late Steam
  // reply must not be mistaken for a baseline that another tab can adopt.
  if (!editingCombo && undo?.pending) throw Error(mismatch);
  // A render must never write to the recovery journal or update a backup.
  if (preview && pending === null) {
    const projected = projectExternalFrame(raw,undo,current);
    if (projected) return { key, raw, undo, state: projected.next, g, pending, retryOnly };
  }
  if (pending) {
    const intent: Intent = JSON.parse(pending);
    if (!!intent.combo !== editingCombo || renderLayers(intent.next) === current) throw Error(mismatch);
    if (!intent.combo) {
      if (intent.raw !== raw ||
          JSON.stringify(intent.undo) !== JSON.stringify(undo)) throw Error(mismatch);
      retryOnly = true;
    }
  }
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
  // Persist the proof before updating either local record. A quota failure
  // after this point can safely resume without dispatching another write.
  if (!combo && s.pending) {
    const intent: Intent = JSON.parse(s.pending);
    if (!intent.verified) {
      s.pending = JSON.stringify({...intent,verified:true});
      saveChecked(s.key + ":saving",s.pending);
    }
  }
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
  if (localStorage.getItem(key) === null) {
    const pending = localStorage.getItem(key + ":saving");
    if (pending !== null && !JSON.parse(pending).combo) throw Error(mismatch);
    return { ...combine(base, choice, protectFrame(base, status)), previewRaw: null, previewPending: pending };
  }
  const s = snapshot(g, current, false, "apply");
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
  dispatch?: LaunchDispatch,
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
    // A new standalone combo may supersede an unanswered restore, but
    // must never consume another mod's recovery record or a changed backup.
    if (raw === null && pending !== null) {
      const old: Intent = JSON.parse(pending);
      if (!record || !old.combo || old.raw !== null || old.task || old.next.opti || old.next.eclipse ||
          old.next.base !== record.before || renderLayers(old.next) === current ||
          (JSON.stringify(old.undo) !== JSON.stringify(record) &&
            !(record.pending && record.after === renderLayers(old.next)))) throw Error(mismatch);
    }
    const s: Snapshot | null = raw !== null
      ? snapshot(g, current, true, undo ? "restore" : "apply")
      : (undo || pending !== null) && record
        ? { key, pending, retryOnly: false, raw: null, undo: record, state: {base:record.before, combo:current}, g }
        : null;
    // Steam drops the combo backup when a normal apply returns to the
    // original command. Stage the same removal for the mod layers so a
    // subsequent external wrapper edit can still be reconciled.
    const clearCombo = s && (undo || value === renderLayers(s.state, false));
    const next = s ? (clearCombo ? { ...s.state, combo: undefined, skipFrame: false }
      : raw === null ? {base:s.state.base, combo:value} : plan?.layers) : null;
    if (
      s &&
      (!next || renderLayers(next) !== value || renderLayers(next, false) !== renderLayers(s.state, false))
    )
      throw Error(mismatch);
    // Steam verification awaits a live read, during which another panel can
    // create a layer even when the preview started with no layer at all.
    const check = () => {
      if (storage(g) !== key || localStorage.getItem(key) !== raw ||
          localStorage.getItem(key + ":saving") !== (s ? s.pending : pending)) throw Error(mismatch);
    };
    await commit(g, current, value, undo, owner, record, () => {
      check();
      return { rollback: s && next ? stage(s, next, true) : () => {}, check };
    }, dispatch);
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
  return { value, stage: () => stage(s, next, false, task, current), finish: () => persist(s, next, false, task) };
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
// Work out whether the user's frame selection changes the live command.
// Then replace only Opti's layer and render Eclipse on top of the new one.
function optiLayers(state: Layers, current: string, opti?: Opti): Layers {
  if (!opti) return { ...state, opti: undefined, skipFrame: false };
  if (opti.frame) {
    const {choice} = opti.frame;
    const status = protectFrame(state.base, opti.frame.status);
    const frame = framePlan(current, opti.wanted, choice, status);
    if (frame.text !== mergeLaunchOptions(current, opti.wanted))
      return { ...state, opti: { wanted: opti.wanted, frame: {choice,status} }, skipFrame: false };
  }
  // A plain DLL/launcher change neither removes Opti's frame choice nor
  // adopts a matching wrapper owned by Combo or an external plugin.
  return { ...state, opti: { ...state.opti, wanted: opti.wanted }, skipFrame: !!state.skipFrame };
}
export function previewOpti(appid: string, current: string, opti: Opti, owner = account()) {
  checkOptiAccount(appid,owner);
  const s = snapshot(gameFor(appid), current, false, "preview");
  return renderLayers(optiLayers(s.state, current, opti));
}
export async function saveOpti(
  appid: string,
  current: string | null,
  requested: string,
  active: () => boolean,
  opti?: Opti,
  owner=account(),
  matchPreview=false,
) {
  const g = gameFor(appid);
  return exclusive(g.id, async () => {
    checkOptiAccount(appid,owner,!opti);
    if (current === null) throw Error(mismatch);
    const s = snapshot(g, current, true);
    if (!opti && !s.state.opti) {
      if (s.retryOnly) throw Error(mismatch);
      if (s.state.eclipse || s.undo)
        throw Error("다른 탭의 시작 옵션을 보호하기 위해 전체 복원을 중단했습니다.");
      checkLegacyFrames(current,requested);
      return writeLaunchOptions(appid, current, requested, ()=>active()&&owner===account());
    }
    const next = optiLayers(s.state, current, opti);
    const value = renderLayers(next);
    if ((!opti || matchPreview) && value !== requested) throw Error(mismatch);
    if (!matchPreview && opti?.frame && protectFrame(s.state.base,opti.frame.status).externalFrame &&
        requested !== mergeLaunchOptions(current, opti.wanted))
      throw Error("기존 프레임 생성 명령어를 유지하려면 시작 옵션을 다시 읽어 주세요.");
    const valid = () => active() && s.key === storage(g) && localStorage.getItem(s.key) === s.raw;
    const result = await writeLaunchOptions(appid, current, value, valid, () => stage(s, next, false, undefined, current));
    if (result.state === "confirmed") persist(s, next);
    return result;
  });
}
