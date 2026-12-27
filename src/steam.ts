import { callable } from "@decky/api";
import { Router } from "@decky/ui";
import { settings, type Status, type Settings } from "./commands";

const requestStatus = callable<[number], Status>("get_status");
export async function statusFor(id:number){
  const result=await response(requestStatus(id),12000);
  if(!result)throw Error("상태 조회가 지연되고 있습니다. 잠시 후 새로고침하세요.");
  return result;
}
export const install = callable<[number], Status>("install_dll");
export const remove = callable<[number], Status>("remove_dll");
const readFile = callable<[number, number], string | null>("read_options");
export interface Game {
  id: number;
  name: string;
  shortcut: boolean;
  running?: boolean;
  last: number;
}
export interface Snapshot {
  value: string;
  launcher?: boolean;
  disk?: boolean;
}
export const diskWarning =
  "Steam 설정 파일만 읽을 수 있어 적용과 복원을 잠시 막았습니다. 다시 읽거나 조합을 복사해 Steam의 현재 옵션과 직접 합치세요.";
interface Details {
  unAppID?: number;
  strLaunchOptions?: string;
  strShortcutLaunchOptions?: string;
  strShortcutExe?: string;
}
interface Overview {
  appid: number;
  display_name?: string;
  app_type?: number;
  rt_last_played?: number;
  rt_last_time_played?: number;
  local_per_client_data?: { installed?: boolean };
  BIsShortcut?: () => boolean;
  BIsInstalled?: () => boolean;
}
type Shortcut = { appid: number; data?: { strAppName?: string } };
type Registration = { unregister: () => void };
type Client = {
  SteamClient?: {
    Apps?: {
      GetAllShortcuts?: () => Promise<Shortcut[]>;
      RegisterForAppDetails?: (id: number, f: (d: Details) => void) => Registration;
      GetAppLaunchOptions?: (id: number) => Promise<string>;
      SetAppLaunchOptions?: (id: number, v: string) => unknown;
      SetShortcutLaunchOptions?: (id: number, v: string) => unknown;
    };
  };
  appDetailsStore?: { GetAppDetails?: (id: number) => Details };
  collectionStore?: {
    localGamesCollection?: { allApps?: Overview[] };
    deckDesktopApps?: { allApps?: Overview[] };
  };
  appStore?: { GetAppOverviewByAppID?: (id: number) => Overview; allApps?: Overview[] };
  App?: { m_CurrentUser?: { accountid?: number; strSteamID?: string } };
  libraryUIStore?: { currentUserSteamID?: { GetAccountID?: () => number } };
  g_AccountID?: number;
};
const steam = globalThis as Client;
const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
// Steam RPCs can lose their reply when the client reconnects. Release the
// timer on normal completion, including for synchronous Steam API versions.
async function response<T>(request: T | PromiseLike<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      request,
      new Promise<undefined>((resolve) => { timer = setTimeout(() => resolve(undefined), ms); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
const accountSources = [
  () => steam.App?.m_CurrentUser?.accountid,
  () => steam.g_AccountID,
  () => steam.libraryUIStore?.currentUserSteamID?.GetAccountID?.(),
];
export function account() {
  try {
    const uid = steam.App?.m_CurrentUser?.strSteamID;
    // A JS number cannot represent every SteamID64. Only use its exact text.
    if (typeof uid === "string" && /^\d{16,20}$/.test(uid)) {
      const n = Number(BigInt(uid) & 0xffffffffn);
      if (n) return n;
    }
  } catch {}
  // These stores can reconnect separately. An unavailable getter must not
  // move the current account's settings and backups into the session namespace.
  for (const getId of accountSources) {
    try {
      const raw = getId();
      const n = typeof raw === "string" && /^\d+$/.test(raw) ? Number(raw) : raw;
      if (typeof n === "number" && Number.isInteger(n) && n > 0 && n <= 0xffffffff) return n;
    } catch {}
  }
  return 0;
}
// Steam exposes some non-Steam shortcut IDs as signed 32-bit values.
function appId(value: unknown): number {
  const n = typeof value === "string" && /^-?\d+$/.test(value) ? Number(value) : value;
  return typeof n === "number" && Number.isInteger(n) && n >= -0x80000000 && n <= 0xffffffff ? n >>> 0 : 0;
}
export function running(): number {
  try {
    return appId(Router.MainRunningApp?.appid);
  } catch {
    return 0;
  }
}
export function appPage(): number {
  try {
    return appId(location.pathname.match(/\/library\/app\/(-?\d+)(?:\/|$)/)?.[1]);
  } catch {
    return 0;
  }
}
export async function library(retry = true): Promise<Game[]> {
  const owner = account();
  const list = new Map<number, Game>();
  const collect = (row?: Overview, force = false) => {
    if (!row) return;
    const id = appId(row.appid);
    if (!id) return;
    const shortcut = row.app_type === 1073741824 || id >= 0x80000000 || !!row.BIsShortcut?.();
    if (!force && !shortcut && row.app_type && ![1, 8, 65536].includes(row.app_type)) return;
    const previous = list.get(id);
    const name = row.display_name?.trim();
    list.set(id, {
      id,
      shortcut: shortcut || !!previous?.shortcut,
      name: previous && previous.name !== "App " + id ? previous.name : name || "App " + id,
      last: Math.max(previous?.last || 0, row.rt_last_time_played || row.rt_last_played || 0),
    });
  };
  try {
    collect(Router.MainRunningApp as Overview | undefined, true);
  } catch {}
  for (const source of ["localGamesCollection", "deckDesktopApps"] as const) {
    try {
      for (const a of steam.collectionStore?.[source]?.allApps || [])
        try { collect(a); } catch {}
    } catch {}
  }
  // The collection and app store can populate at different times.
  try {
    for (const a of steam.appStore?.allApps || [])
      try {
        const known = list.get(appId(a.appid));
        if (known && known.name !== "App " + known.id && known.last) continue;
        if (a.local_per_client_data?.installed || a.BIsInstalled?.()) collect(a);
      } catch {}
  } catch {}
  try {
    const shortcuts = await response(steam.SteamClient?.Apps?.GetAllShortcuts?.(), 900);
    for (const sc of shortcuts || []) {
      try { collect({ appid: sc.appid, display_name: sc.data?.strAppName, app_type: 1073741824 }); } catch {}
    }
  } catch {}
  // GetAllShortcuts can finish after the user has changed Steam accounts.
  if (owner !== account()) return retry ? library(false) : [];
  // Shortcut loading can outlast a foreground change. Mark just the current app.
  const run = running(), page = appPage();
  if (run) {
    try { collect(Router.MainRunningApp as Overview | undefined, true); } catch {}
  }
  if (page) {
    try { collect(steam.appStore?.GetAppOverviewByAppID?.(page)); } catch {}
  }
  for (const app of list.values()) app.running = app.id === run;
  return [...list.values()].sort(
    (a, b) =>
      Number(b.running) - Number(a.running) ||
      Number(b.id === page) - Number(a.id === page) ||
      b.last - a.last ||
      a.name.localeCompare(b.name, "ko"),
  );
}

function decode(g: Game, d?: Details): Snapshot | null {
  if (d?.unAppID !== undefined && appId(d.unAppID) !== g.id) return null;
  const value = g.shortcut ? d?.strShortcutLaunchOptions : d?.strLaunchOptions;
  if (typeof value !== "string") return null;
  const launcher =
    g.shortcut &&
    /(?:flatpak|heroic|lutris|mako-(?:launch|run)|\.lsfg\b)/i.test(
      (d?.strShortcutExe || "") + " " + value.replace(/.*%command%/, ""),
    );
  return { value, launcher };
}
async function subscribe(g: Game): Promise<Snapshot | null> {
  let reg: Registration | undefined, timer: ReturnType<typeof setTimeout> | undefined;
  let latest: Snapshot | null = null, settle: ReturnType<typeof setTimeout> | undefined;
  try {
    const a = steam.SteamClient?.Apps;
    if (!a?.RegisterForAppDetails) return null;
    return await new Promise<Snapshot | null>((resolve) => {
      timer = setTimeout(() => resolve(null), 1500);
      reg = a.RegisterForAppDetails!(g.id, (d) => {
        try {
          const v = decode(g, d);
          // A cached notification can be followed by a fresh one in the
          // next client event. Allow a short burst before unsubscribing.
          if (v) {
            latest = v;
            settle ??= setTimeout(() => resolve(latest), 32);
          }
        } catch {
          resolve(null);
        }
      });
    });
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    clearTimeout(settle);
    try {
      reg?.unregister();
    } catch {}
  }
}
export async function read(g: Game): Promise<Snapshot | null> {
  const owner = account();
  const snapshot = await readOptions(g, owner);
  return owner === account() ? snapshot : null;
}
async function readOptions(g: Game, owner: number): Promise<Snapshot | null> {
  const snap = await subscribe(g);
  try {
    const a = steam.SteamClient?.Apps;
    if (!g.shortcut && a?.GetAppLaunchOptions) {
      const value = await response(a.GetAppLaunchOptions(g.id), 1250);
      // If the two live Steam APIs disagree, neither can safely authorize
      // a merge, a write, or deletion of the undo record after a restore.
      if (snap && typeof value === "string" && snap.value !== value) return null;
      if (typeof value === "string") return { value };
    }
  } catch {}
  if (snap) return snap;
  try {
    const fromStore = decode(g, steam.appDetailsStore?.GetAppDetails?.(g.id));
    if (fromStore) return fromStore;
  } catch {}
  if (!g.shortcut)
    try {
      const value = await response(readFile(g.id, owner), 3000);
      if (typeof value === "string") return { value, disk: true };
    } catch {}
  return null;
}
export function optionGame(appid: string): Game {
  const id = appId(appid);
  if (!id || !/^-?[1-9]\d*$/.test(appid)) throw Error("Steam 게임 ID를 확인하세요.");
  let shortcut = id >= 0x80000000;
  try {
    const overview = steam.appStore?.GetAppOverviewByAppID?.(id);
    if (overview && appId(overview.appid) === id)
      shortcut ||= overview.app_type === 1073741824 || !!overview.BIsShortcut?.();
  } catch { /* The overview store may be reconnecting. */ }
  return {id, shortcut, name:appid, last:0};
}
export async function liveOptions(appid:string){
  const snap=await read(optionGame(appid));
  return snap&&!snap.disk&&!snap.launcher?snap.value:null;
}
export async function sendOptions(appid:string,value:string){
  const g=optionGame(appid),set=writer(g);
  if(!set)throw Error("Steam 시작 옵션 저장 API를 사용할 수 없습니다.");
  // A missing acknowledgement is inconclusive. Both callers verify the
  // live Steam field before recording success, without repeating the write.
  return await response(set(g.id,value),1800);
}
function writer(g: Game) {
  try {
    const a = steam.SteamClient?.Apps;
    const setter = g.shortcut ? a?.SetShortcutLaunchOptions : a?.SetAppLaunchOptions;
    return typeof setter === "function" ? setter.bind(a) : undefined;
  } catch {
    return undefined;
  }
}
export function canSet(g: Game) {
  return !!writer(g);
}

// Apply and merged copy both rely on a live, account-specific snapshot.
export async function verifySource(
  g: Game, expected: string, owner: number, restore = false, shownBackup?: Backup | null,
) {
  const changed = "Steam 계정이 바뀌었습니다. 게임을 다시 선택하세요.";
  if (account() !== owner) throw Error(changed);
  const now = await read(g);
  if (account() !== owner) throw Error(changed);
  if (now?.disk) throw Error(diskWarning);
  if (!now || now.value !== expected)
    throw Error("시작 옵션이 바뀌었습니다. 다시 읽은 후 확인해 주세요.");
  if (now.launcher && !restore) throw Error("별도 런처를 사용 중입니다. 복사 후 직접 적용하세요.");
  if (shownBackup !== undefined && JSON.stringify(backup(g)) !== JSON.stringify(shownBackup))
    throw Error("확인 중에 백업이 바뀌었습니다. 시작 옵션을 다시 확인하세요.");
}

type Backup = { name: string; before: string; after: string; pending?: boolean; previousAfter?: string };

// An interrupted second write can leave either exact value in Steam. The caller
// must still verify the actual options against a live Steam read before writing.
export function matchesApplied(b: Backup, value: string) {
  return value === b.after || (b.pending === true && value === b.previousAfter);
}
export function usesDll(b: Backup | null, path: string): boolean {
  if (!b || !path) return false;
  // Also match the shell-escaped spelling generated for homes such as O'Neil.
  const escaped = path.replace(/'/g, "'\\''");
  const contains = (value?: string) =>
    typeof value === "string" && (value.includes(path) || value.includes(escaped));
  return contains(b.after) || (b.pending === true && contains(b.previousAfter));
}
const unknown = "session-" + Date.now().toString(36);
const ns = () => "decky-fsr:v1:" + (account() || unknown) + ":";
function key(g?: Game) {
  return ns() + (g ? (g.shortcut ? "shortcut:" : "app:") + g.id : "draft");
}
function load<T>(k: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(k) || "null");
  } catch {
    return null;
  }
}
export function lastGame() {
  return appId(load<number>(ns() + "selected"));
}
export function selectGame(id: number) {
  try {
    localStorage.setItem(ns() + "selected", JSON.stringify(id));
  } catch {}
}
export function prefs(g?: Game) {
  return settings(load<Settings>(key(g) + ":prefs") || {});
}
export function hasPrefs(g: Game) {
  return !!load<Settings>(key(g) + ":prefs");
}
export function savePrefs(s: Settings, g?: Game) {
  try {
    const k = key(g) + ":prefs", text = JSON.stringify(s);
    localStorage.setItem(k, text);
    return localStorage.getItem(k) === text;
  } catch {
    return false;
  }
}
export function backup(g: Game): Backup | null {
  const b = load<Backup>(key(g) + ":undo");
  return b && typeof b.before === "string" && typeof b.after === "string" ? b : null;
}
// Display reads tolerate malformed storage. A write must never treat an
// unreadable recovery record as a blank slot.
export function checkedBackup(g: Game) {
  const record = backup(g);
  if (!record && localStorage.getItem(key(g) + ":undo") !== null)
    throw Error("기존 시작 옵션 백업을 읽을 수 없어 변경을 중단했습니다.");
  return record;
}
export function replaceComboBackup(g:Game, prior:Backup|null,before:string,after:string,retain=false){
  if(JSON.stringify(checkedBackup(g))!==JSON.stringify(prior))throw Error("조합 백업이 변경되었습니다.");
  if(!prior)return;
  const k = key(g) + ":undo";
  const value = before === after && !retain ? null : JSON.stringify({name:prior.name,before,after,pending:false});
  if (value === null) localStorage.removeItem(k);
  else localStorage.setItem(k, value);
  if (localStorage.getItem(k) !== value) throw Error("조합 백업을 저장하지 못했습니다. 새로고침하세요.");
}
export function backedGames():Game[] {
  const result:Game[] = [], prefix=ns();
  for(let i=0;i<localStorage.length;i++){
    const k=localStorage.key(i);
    if(!k?.startsWith(prefix)) continue;
    const match=/^(app|shortcut):(\d+):undo$/.exec(k.slice(prefix.length));
    if(!match) continue;
    const id = appId(match[2]);
    if (!id || String(id) !== match[2]) continue;
    const game={id,shortcut:match[1]==="shortcut",name:match[2],last:0};
    const b=backup(game);
    if(b) result.push({...game,name:typeof b.name==="string"?b.name:game.name});
  }
  return result;
}
export function linked(path: string): string[] {
  const games: string[] = [];
  if (!path) return games;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k?.startsWith("decky-fsr:v1:") || !k.endsWith(":undo")) continue;
      const b = load<Backup>(k);
      if (b && usesDll(b, path))
        games.push(k.startsWith(ns()) ? (typeof b.name === "string" ? b.name : "알 수 없는 게임") : "다른 Steam 계정");
    }
  } catch {}
  return games;
}
const active = new Set<string>();
export async function commit(
  g: Game, expected: string, next: string, restore = false,
  expectedAccount = account(), expectedBackup = backup(g), beforeWrite?:()=> (()=>void),
): Promise<void> {
  if (!expectedAccount) throw Error("Steam 계정을 확인한 뒤 다시 시도하세요.");
  if (account() !== expectedAccount) throw Error("Steam 계정이 바뀌었습니다. 게임을 다시 선택하세요.");
  if (!Number.isSafeInteger(g.id) || g.id <= 0 || g.id > 0xffffffff) throw Error("게임 ID를 확인하세요.");
  const k = key(g) + ":undo";
  if (active.has(k)) throw Error("이미 변경 중입니다.");
  active.add(k);
  try {
    // The VDF on disk can lag behind the value currently held by Steam.
    await verifySource(g, expected, expectedAccount, restore);
    if (key(g) + ":undo" !== k) throw Error("Steam 계정이 바뀌었습니다. 게임을 다시 선택하세요.");
    const setter = writer(g);
    if (!setter) throw Error("Steam에서 쓰기를 지원하지 않습니다. 복사를 사용하세요.");
    const prior = checkedBackup(g);
    if (JSON.stringify(prior) !== JSON.stringify(expectedBackup))
      throw Error("확인 중에 백업이 바뀌었습니다. 시작 옵션을 다시 확인하세요.");
    if (restore && (prior?.before !== next || !matchesApplied(prior, expected)))
      throw Error("복원할 값이 변경됐습니다.");
    if (!restore && prior && !matchesApplied(prior, expected) && prior.before !== expected)
      throw Error("Steam에서 옵션이 따로 변경됐습니다. 기존 백업을 확인해 주세요.");
    const record: Backup = { name: g.name, before: prior?.before ?? expected, after: next, pending: false };
    const submitted = restore ? localStorage.getItem(k) : JSON.stringify({
      ...record,
      pending: true,
      previousAfter: prior && expected !== prior.before ? expected : undefined,
    });
    if (!submitted) throw Error("복원할 백업을 다시 확인하세요.");
    const rejected=beforeWrite?.();
    if (!restore) {
      try {
        localStorage.setItem(k, submitted);
        if (localStorage.getItem(k) !== submitted)
          throw Error("원래 시작 옵션의 백업을 확인하지 못해 적용을 중단했습니다.");
      } catch (err) {
        // No Steam setter has run. A pending layer would claim an unrelated later edit.
        rejected?.();
        throw err;
      }
    }
    // Only an explicit rejection is definitive. A timeout or disconnect can
    // precede a late successful write, so retain both candidates until verified.
    // Missing acknowledgement is not a rejection. Verify the live value below
    // without sending a second write or discarding the pending backup.
    const result = await response(setter(g.id, next), 1800);
    if (result === false) {
      rejected?.();
      if (!restore && localStorage.getItem(k) === submitted) {
        if (prior) localStorage.setItem(k, JSON.stringify(prior));
        else localStorage.removeItem(k);
      }
      throw Error("Steam에서 변경을 거절했습니다.");
    }
    for (const ms of [90, 180, 360, 670, 1200, 1600]) {
      await delay(ms);
      if (key(g) + ":undo" !== k) throw Error("Steam 계정이 바뀌었습니다. 원래 계정에서 저장 결과를 확인하세요.");
      const v = await read(g);
      if (key(g) + ":undo" !== k) throw Error("Steam 계정이 바뀌었습니다. 원래 계정에서 저장 결과를 확인하세요.");
      if (v?.disk) continue;
      if (v?.value === next) {
        if (localStorage.getItem(k) !== submitted)
          throw Error("Steam 저장 확인 중 백업이 바뀌었습니다. 시작 옵션과 백업을 다시 확인하세요.");
        if (restore || record.before === next) {
          localStorage.removeItem(k);
          if (localStorage.getItem(k) !== null)
            throw Error("원래 시작 옵션은 복원했지만 백업을 삭제하지 못했습니다.");
        } else {
          const confirmed = JSON.stringify(record);
          localStorage.setItem(k, confirmed);
          if (localStorage.getItem(k) !== confirmed)
            throw Error("시작 옵션은 적용했지만 백업 상태를 갱신하지 못했습니다.");
        }
        return;
      }
      if (v && v.value !== expected) break;
    }
    throw Error("Steam에서 저장 결과를 확인하지 못했습니다. 새로고침해 주세요.");
  } finally {
    active.delete(k);
  }
}
export function forget(g: Game, expected = backup(g)): boolean {
  const k = key(g) + ":undo";
  try {
    if (!expected || active.has(k) || JSON.stringify(backup(g)) !== JSON.stringify(expected)) return false;
    localStorage.removeItem(k);
    return localStorage.getItem(k) === null;
  } catch {
    return false;
  }
}

export async function copy(text: string) {
  const prev = document.activeElement as HTMLElement | null;
  const tmp = document.createElement("textarea");
  tmp.value = text;
  tmp.style.cssText = "position:fixed;left:-10000px;top:0;opacity:0";
  try {
    try {
      document.body.append(tmp);
      tmp.focus({ preventScroll: true });
      tmp.select();
      if (document.execCommand("copy")) return;
    } catch {}
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }
    throw Error("클립보드에 접근할 수 없습니다. 게임에 직접 적용할 수 있습니다.");
  } finally {
    const focused = document.activeElement;
    tmp.remove();
    if (prev && prev.isConnected !== false && (focused === tmp || focused === prev || focused === document.body)) {
      try { prev.focus({ preventScroll: true }); } catch {}
    }
  }
}
