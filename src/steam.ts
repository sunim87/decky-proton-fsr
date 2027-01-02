import { language } from "./locale/language";
import { callable } from "@decky/api";
import { Router } from "@decky/ui";
import { referencesDll, settings, type Status, type Settings } from "./commands";

const requestStatus = callable<[number], Status>("get_status");
// Track overlapping status requests only for the duration of a save.
const checkingProfile = new Map<number, number>();
export async function statusFor(id:number, timeout=12000){
  if (checkingProfile.has(id)) checkingProfile.set(id, checkingProfile.get(id)! + 1);
  const result=await response(requestStatus(id),timeout);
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
  tool?: { name: string; display: string };
}
export const diskWarning =
  "Steam 설정 파일이나 캐시만 읽을 수 있어 적용과 복원을 잠시 막았습니다. 다시 읽거나 조합을 복사해 Steam의 현재 옵션과 직접 합치세요.";
interface Details {
  unAppID?: number;
  strCompatToolName?: string;
  strCompatToolDisplayName?: string;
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
export async function response<T>(request: T | PromiseLike<T>, ms: number): Promise<T | undefined> {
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
function* accounts() {
  try {
    const uid = steam.App?.m_CurrentUser?.strSteamID;
    // A JS number cannot represent every SteamID64. Only use its exact text.
    if (typeof uid === "string" && /^\d{16,20}$/.test(uid)) {
      const n = Number(BigInt(uid) & 0xffffffffn);
      if (n) yield n;
    }
  } catch {}
  // These stores can reconnect separately. An unavailable getter must not
  // move the current account's settings and backups into the session namespace.
  for (const getId of accountSources) {
    try {
      const raw = getId();
      const n = typeof raw === "string" && /^\d+$/.test(raw) ? Number(raw) : raw;
      if (typeof n === "number" && Number.isInteger(n) && n > 0 && n <= 0xffffffff) yield n;
    } catch {}
  }
}
export function account(): number {
  for (const id of accounts()) return id;
  return 0;
}
export const accountConflict = "Steam 계정 정보가 서로 달라 시작 옵션을 바꾸지 않았습니다. 계정 전환이 끝난 뒤 다시 읽으세요.";
/** While Steam switches users, its stores can name different accounts. The
 * setter follows one and our backup another, so nothing may be written. */
export function accountsAgree() {
  return new Set(accounts()).size < 2;
}
/** Call immediately before a launch options write, before its history is staged. */
export function checkWrite(id: number) {
  if (!accountsAgree()) throw Error(accountConflict);
  if (uncertainShortcut(id))
    throw Error("비 Steam 게임 목록을 확인하지 못해 시작 옵션을 바꾸지 않았습니다. 게임 목록을 새로고침하세요.");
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
function isShortcut(row: Overview) {
  return row.app_type === 1073741824 || !!row.BIsShortcut?.();
}
// A low-ID shortcut may appear only in the asynchronous Steam shortcut list.
let shortcutRequest = 0;
// The last answer stays in use while Steam does not reply (stale).
let listedShortcuts = { owner: 0, request: 0, stale: false, names: new Map<number, string | undefined>() };
export function shortcutsUnanswered() {
  return listedShortcuts.stale && listedShortcuts.owner === account();
}
function inspectOverviews(id: number, visit: (row: Overview) => void) {
  const inspect = (row?: Overview) => { if (row && appId(row.appid) === id) visit(row); };
  inspect(steam.appStore?.GetAppOverviewByAppID?.(id));
  for (const rows of [steam.collectionStore?.localGamesCollection?.allApps,
    steam.collectionStore?.deckDesktopApps?.allApps, steam.appStore?.allApps])
    rows?.forEach(inspect);
}
/** Only an old shortcut list claims this ID, while Steam now shows a Steam game. */
function uncertainShortcut(id: number) {
  if (id >= 0x80000000 || !shortcutsUnanswered() || !listedShortcuts.names.has(id)) return false;
  let shortcut = false, app = false;
  try {
    inspectOverviews(id, row => { if (isShortcut(row)) shortcut = true; else if (row.app_type) app = true; });
  } catch { return true; }
  return app && !shortcut;
}
// Unscoped launch records need positive evidence. optionGame() alone falls
// back to a Steam app when the library is still reconnecting.
export function knownGameKind(g: Game) {
  if (g.id >= 0x80000000) return g.shortcut;
  try {
    const kinds = new Set<boolean>();
    if (listedShortcuts.owner === account() && listedShortcuts.names.has(g.id)) kinds.add(true);
    inspectOverviews(g.id, row => {
      if (isShortcut(row)) kinds.add(true);
      else if (row.app_type && [1,8,65536].includes(row.app_type)) kinds.add(false);
    });
    return kinds.size === 1 && kinds.has(g.shortcut) && optionGame(String(g.id)).shortcut === g.shortcut;
  } catch { return false; }
}
export async function library(retry = true): Promise<Game[]> {
  const owner = account();
  const request = ++shortcutRequest;
  if (owner !== listedShortcuts.owner) listedShortcuts = { owner, request: 0, stale: false, names: new Map() };
  const list = new Map<number, Game>();
  const collect = (row?: Overview, force = false) => {
    if (!row) return;
    const id = appId(row.appid);
    if (!id) return;
    const shortcut = id >= 0x80000000 || isShortcut(row);
    if (!force && !shortcut && row.app_type && ![1, 8, 65536].includes(row.app_type)) return;
    // Match optionGame's shortcut precedence without mixing names or play times.
    const prior = list.get(id);
    if (prior?.shortcut && !shortcut) return;
    const previous = prior?.shortcut === shortcut ? prior : undefined;
    const name = row.display_name?.trim();
    list.set(id, {
      id,
      shortcut,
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
        if (known && known.name !== "App " + known.id && known.last && (known.shortcut || !isShortcut(a))) continue;
        if (a.local_per_client_data?.installed || a.BIsInstalled?.()) collect(a);
      } catch {}
  } catch {}
  const collectShortcut = (id: number, name?: string) =>
    collect({ appid: id, display_name: name, app_type: 1073741824 });
  const receive = (shortcuts: unknown) => {
    if (!Array.isArray(shortcuts)) return;
    const names = new Map<number, string | undefined>();
    for (const sc of shortcuts as Shortcut[]) {
      try {
        const id = appId(sc.appid);
        if (id) names.set(id, sc.data?.strAppName);
      } catch {}
    }
    // A reply after the deadline still serves the next reading of the list.
    if (owner && owner === account() && request > listedShortcuts.request)
      listedShortcuts = { owner, request, stale: false, names };
    return names;
  };
  let answer: Map<number, string | undefined> | undefined, asked = true;
  try {
    const query = steam.SteamClient?.Apps?.GetAllShortcuts?.();
    asked = query !== undefined;
    // Do not hold up the list every time while Steam keeps silent.
    answer = await response(Promise.resolve(query).then(receive), shortcutsUnanswered() ? 250 : 900);
  } catch {}
  if (answer) answer.forEach((name, id) => collectShortcut(id, name));
  else if (owner === listedShortcuts.owner) {
    // optionGame() goes by the same list, so both agree on each game's kind.
    listedShortcuts.names.forEach((name, id) => collectShortcut(id, name));
    if ((asked || listedShortcuts.names.size) && owner === account() && request > listedShortcuts.request) listedShortcuts.stale = true;
  }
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
  const active = list.get(run);
  if (active?.shortcut && run < 0x80000000) {
    try {
      const row = Router.MainRunningApp as Overview | undefined;
      if (row?.app_type && !isShortcut(row)) active.running = false;
    } catch { active.running = false; }
  }
  return [...list.values()].sort(
    (a, b) =>
      Number(b.running) - Number(a.running) ||
      Number(b.id === page) - Number(a.id === page) ||
      b.last - a.last ||
      a.name.localeCompare(b.name, language()),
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
  const result: Snapshot = { value, launcher };
  // Optional metadata must never invalidate the launch options read.
  try {
    const name = d?.strCompatToolName?.trim() || "";
    const display = d?.strCompatToolDisplayName?.trim() || name;
    if (display) result.tool = { name, display };
  } catch {}
  return result;
}
async function subscribe(g: Game, firstEventMs: number): Promise<Snapshot | null> {
  let closed = false;
  let reg: Registration | undefined, timer: ReturnType<typeof setTimeout> | undefined;
  let latest: Snapshot | null = null, settle: ReturnType<typeof setTimeout> | undefined;
  try {
    const a = steam.SteamClient?.Apps;
    if (!a?.RegisterForAppDetails) return null;
    return await new Promise<Snapshot | null>((resolve) => {
      timer = setTimeout(() => resolve(null), firstEventMs);
      reg = a.RegisterForAppDetails!(g.id, (d) => {
        if (closed) return;
        try {
          const v = decode(g, d);
          // A cached notification can be followed by a fresh one in the
          // next client event. Allow a short burst before unsubscribing.
          if (v) {
            // The deadline covers the first matching notification only.
            // A late first event still needs the full refresh window.
            clearTimeout(timer);
            latest = v;
            settle ??= setTimeout(() => resolve(latest), 100);
          }
        } catch {
          resolve(null);
        }
      });
    });
  } catch {
    return null;
  } finally {
    closed = true;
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
async function readOptions(g: Game, owner: number, verifying?: { conflict: boolean }): Promise<Snapshot | null> {
  // Reconnect once before falling back to a read-only snapshot. After a
  // conflict, require both readers to agree, even if one disappears.
  let conflict = verifying?.conflict ?? false;
  for (let attempt = 0; attempt < (verifying ? 1 : 2); attempt++) {
    if (attempt) await delay(150);
    if (owner !== account()) return null;
    // Keep the second subscription bounded without skipping it when the
    // first one timed out. Post-write verification has its own retry loop.
    const snap = await subscribe(g, attempt ? 900 : 1500);
    if (owner !== account()) return null;
    let direct: unknown;
    try {
      const a = steam.SteamClient?.Apps;
      if (!g.shortcut && typeof a?.GetAppLaunchOptions === "function")
        direct = await response(a.GetAppLaunchOptions(g.id), 1250);
    } catch {}
    if (owner !== account()) return null;
    if (snap && typeof direct === "string") {
      if (snap.value === direct) return snap;
      conflict = true;
      if (verifying) verifying.conflict = true;
    } else if (!conflict) {
      if (snap) return snap;
      if (typeof direct === "string") return { value: direct };
    }
  }
  if (conflict) return null;
  if (verifying) return null; // Never confirm a write from a cached store or VDF.
  try {
    // Reuse the read-only flag for both sources that may lag Steam.
    const fromStore = decode(g, steam.appDetailsStore?.GetAppDetails?.(g.id));
    if (fromStore) return { ...fromStore, disk: true };
  } catch {}
  if (!g.shortcut)
    try {
      const value = await response(readFile(g.id, owner), 3000);
      if (typeof value === "string") return { value, disk: true };
    } catch {}
  return null;
}
export function optionGame(appid: string, source?: string | null): Game {
  const id = appId(appid);
  if (!id || !/^-?[1-9]\d*$/.test(appid)) throw Error("Steam 게임 ID를 확인하세요.");
  let shortcut = id >= 0x80000000 || (listedShortcuts.names.has(id) && listedShortcuts.owner === account());
  if (!shortcut) {
    // Steam's generic overview can arrive before the shortcut metadata.
    // As in library(), positive shortcut evidence takes priority.
    try {
      const active = Router.MainRunningApp as Overview | undefined;
      if (active && appId(active.appid) === id) shortcut = isShortcut(active);
    } catch {}
    try {
      const row = steam.appStore?.GetAppOverviewByAppID?.(id);
      if (row && appId(row.appid) === id) shortcut ||= isShortcut(row);
    } catch { /* Try the local collections below. */ }
    if (!shortcut) {
      for (const source of ["localGamesCollection", "deckDesktopApps"] as const) {
        try {
          shortcut = !!steam.collectionStore?.[source]?.allApps?.some(row =>
            appId(row?.appid) === id && isShortcut(row));
          if (shortcut) break;
        } catch { /* Collections reconnect independently. */ }
      }
      if (!shortcut) try {
        shortcut = !!steam.appStore?.allApps?.some(row =>
          appId(row?.appid) === id && isShortcut(row));
      } catch { /* No overview available. */ }
    }
  }
  if (source != null && source !== (shortcut ? "shortcut" : "steam"))
    throw Error("선택한 게임이나 설치 상태가 바뀌었습니다. 다시 확인하세요.");
  return {id, shortcut, name:appid, last:0};
}
export async function liveOptions(appid:string){
  const game = optionGame(appid);
  const snap = await read(game);
  if (!snap || snap.disk || snap.launcher || game.shortcut !== optionGame(appid).shortcut) return null;
  return snap.value;
}
// Sample the live client at absolute offsets. A setter reply or a single
// matching notification can be an optimistic echo, not a committed value.
export const verificationClock = {
  async wait(start: number, offset: number) {
    const remaining = start + offset - performance.now();
    if (remaining > 0) await delay(remaining);
  },
};
export async function verifyLaunchWrite(
  g: Game, before: string, wanted: string, valid: () => boolean, restore = false,
  shortcut = g.shortcut,
): Promise<{ confirmed: boolean; current: string | null; reverted: boolean }> {
  // Identical strings in the normal and shortcut fields cannot confirm each other.
  const sameTarget = () => valid() && accountsAgree() && optionGame(String(g.id)).shortcut === shortcut;
  const start = performance.now();
  let current: string | null = null;
  let matches = 0;
  let seen = false;
  const failed = () => ({confirmed:false, current, reverted:seen && current === before && before !== wanted});
  let lastRead = -Infinity;
  const readers = { conflict: false };
  for (const offset of [0, 1000, 3000, 4000, 5000]) {
    // A slow RPC can consume the next slot. Avoid two back-to-back
    // samples of the same cached event when the client reconnects.
    await verificationClock.wait(start, Math.max(offset, lastRead + 500 - start));
    if (!sameTarget()) return {confirmed:false,current:null,reverted:false};
    const snap = await readOptions(g, account(), readers);
    lastRead = performance.now();
    if (!sameTarget()) return {confirmed:false,current:null,reverted:false};
    current = snap && !snap.disk && (!snap.launcher || restore) ? snap.value : null;
    if (current !== null && current !== before && current !== wanted) return failed();
    matches = current === wanted ? matches + 1 : 0;
    seen ||= matches > 0;
    if (offset >= 3000) {
      if (matches >= 2) return {confirmed:true,current,reverted:false};
      // A real rollback stops immediately. A missed callback or a slow
      // first update gets one more chance, followed by a stability check.
      if (matches === 0 && (offset >= 4000 || (seen && current === before))) return failed();
    }
  }
  return failed();
}

// A dispatched RPC can reject after Steam has already accepted the edit.
// Only a resolved false is a definitive refusal. Never retry the setter.
// Synchronous dispatch errors still propagate before this helper is entered.
function writeReply(request: unknown) {
  return response(request, 1800).catch(() => undefined);
}

export async function sendOptions(appid:string,value:string){
  const g=optionGame(appid),set=writer(g);
  checkWrite(g.id);
  if(!set)throw Error("Steam 시작 옵션 저장 API를 사용할 수 없습니다.");
  // A missing acknowledgement is inconclusive. Both callers verify the
  // live Steam field before recording success, without repeating the write.
  return await writeReply(set(g.id,value));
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
  const id = String(g.id);
  checkWrite(g.id);
  const shortcut = optionGame(id).shortcut;
  const now = await read(g);
  if (account() !== owner) throw Error(changed);
  checkWrite(g.id);
  if (now?.disk) throw Error(diskWarning);
  if (!now || now.value !== expected || shortcut !== optionGame(id).shortcut ||
      (shortcut !== g.shortcut && (shortcut || knownGameKind({...g,shortcut}))))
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
export function usesDll(b: Backup | null, path: string, backupOnly = false): boolean {
  if (!b || !path) return false;
  const contains = (value?: string) => typeof value === "string" && referencesDll(value, path);
  const applied = contains(b.after) || (b.pending === true && contains(b.previousAfter ?? b.before));
  return backupOnly ? !applied && contains(b.before) : applied;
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
export function lastGame(games: Game[], current?: Game | null) {
  const saved = current ?? load<Pick<Game,"id"|"shortcut"> | number>(ns() + "selected");
  const typed = saved && typeof saved === "object" ? saved : undefined;
  const id = appId(typed ? typed.id : saved);
  const run = current === undefined ? running() : 0;
  const page = current === undefined && !run ? appPage() : 0;
  const game = games.find(g => g.id === (run || page || id));
  if (!game || (run && !game.running)) return;
  if (page && game.shortcut && page < 0x80000000) {
    try {
      const row = steam.appStore?.GetAppOverviewByAppID?.(page);
      if (row?.app_type && !isShortcut(row)) return;
    } catch { return; }
  }
  if (game.id === id) {
    if (typed && typed.shortcut !== game.shortcut) return;
    // Old low numeric IDs cannot identify a shortcut safely.
    if (!typed && id < 0x80000000 && (game.shortcut || !knownGameKind(game))) return;
  }
  if (optionGame(String(game.id)).shortcut === game.shortcut) return game;
}
export function selectGame(game?: Game) {
  try {
    localStorage.setItem(ns() + "selected", JSON.stringify(game ? {id: game.id, shortcut: game.shortcut} : 0));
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
export const damagedHistory = "시작 옵션 백업 또는 복구 기록이 손상됐습니다. 백업을 보존하고 Steam 속성에서 현재 옵션을 확인하세요.";
export const historyFull = "시작 옵션 기록을 저장할 공간이 부족합니다. 공간을 확보한 뒤 시작 옵션을 다시 읽어 주세요.";
export const historyUnavailable = "시작 옵션 기록 저장소에 접근할 수 없습니다. Steam을 다시 시작한 뒤 시작 옵션을 다시 읽어 주세요.";
export function readHistory(key: string) {
  try { return localStorage.getItem(key); }
  catch { throw Error(historyUnavailable); }
}
export function writeHistory(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch (err) {
    const full = err instanceof Error &&
      (err.name === "QuotaExceededError" || err.name === "NS_ERROR_DOM_QUOTA_REACHED" || err.message === "quota");
    throw Error(full ? historyFull : historyUnavailable);
  }
}
export function validBackup(b: Backup) {
  return b && typeof b.before === "string" && typeof b.after === "string" &&
    (b.name === undefined || typeof b.name === "string") &&
    (b.pending === undefined || typeof b.pending === "boolean") &&
    (b.previousAfter === undefined || typeof b.previousAfter === "string");
}
export function backup(g: Game): Backup | null {
  try { return checkedBackup(g); } catch { return null; }
}
// Display reads tolerate malformed storage. A write must never treat an
// unreadable recovery record as a blank slot.
export function checkedBackup(g: Game): Backup | null {
  const raw = readHistory(key(g) + ":undo");
  if (raw === null) return null;
  let record: Backup;
  try { record = JSON.parse(raw); } catch { throw Error(damagedHistory); }
  if (!validBackup(record)) throw Error(damagedHistory);
  return record;
}
export function replaceComboBackup(g:Game, prior:Backup|null,before:string,after:string,retain=false){
  if(JSON.stringify(checkedBackup(g))!==JSON.stringify(prior))throw Error("조합 백업이 변경되었습니다.");
  if(!prior)return;
  const k = key(g) + ":undo";
  const value = before === after && !retain ? null : JSON.stringify({name:prior.name,before,after,pending:false});
  writeHistory(k, value);
  if (readHistory(k) !== value) throw Error("조합 백업을 저장하지 못했습니다. 새로고침하세요.");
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
export function linked(path: string, backupOnly = false): string[] {
  const games: string[] = [];
  if (!path) return games;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k?.startsWith("decky-fsr:v1:") || !k.endsWith(":undo")) continue;
      const b = load<Backup>(k);
      if (b && usesDll(b, path, backupOnly))
        games.push(k.startsWith(ns()) ? (typeof b.name === "string" ? b.name : "알 수 없는 게임") : "다른 Steam 계정");
    }
  } catch {}
  return games;
}
const active = new Set<string>();
// A late write can match the preview after a panel has closed. Explicit
// refresh can settle that pending backup without sending the command again.
export async function confirmPending(g: Game, value: string, owner: number, unchanged = () => true) {
  if (!owner || owner !== account()) return false;
  const k = key(g) + ":undo", prior = checkedBackup(g);
  if (!prior?.pending || prior.after !== value || active.has(k)) return false;
  const valid = () => owner === account() && !active.has(k) && unchanged() &&
    JSON.stringify(checkedBackup(g)) === JSON.stringify(prior);
  const check = await verifyLaunchWrite(g, prior.previousAfter ?? prior.before, value, valid);
  if (!check.confirmed || !valid()) return false;
  replaceComboBackup(g, prior, prior.before, value);
  return true;
}
export type LaunchDispatch = { submitted: boolean; checkStatus?: (status: Status) => void };
export async function commit(
  g: Game, expected: string, next: string, restore = false,
  expectedAccount = account(), expectedBackup = backup(g),
  beforeWrite?: () => { rollback: () => void; check: () => void },
  dispatch?: LaunchDispatch,
): Promise<void> {
  if (!expectedAccount) throw Error("Steam 계정을 확인한 뒤 다시 시도하세요.");
  if (account() !== expectedAccount) throw Error("Steam 계정이 바뀌었습니다. 게임을 다시 선택하세요.");
  if (!Number.isSafeInteger(g.id) || g.id <= 0 || g.id > 0xffffffff) throw Error("게임 ID를 확인하세요.");
  const k = key(g) + ":undo";
  if (active.has(k)) throw Error("이미 변경 중입니다.");
  active.add(k);
  try {
    // The VDF on disk can lag behind the value currently held by Steam.
    if (dispatch?.checkStatus) {
      // A remounted panel can observe a newer automatic profile or DLL
      // path during either read. Retry the reads only, never the setter.
      checkingProfile.set(g.id, 0);
      try {
        for (let attempt = 0; ; attempt++) {
          if (attempt >= 3) throw Error("선택한 게임이나 설치 상태가 바뀌었습니다. 다시 확인하세요.");
          if (account() !== expectedAccount) throw Error("Steam 계정이 바뀌었습니다. 게임을 다시 선택하세요.");
          const request = statusFor(g.id);
          const revision = checkingProfile.get(g.id);
          const fresh = await request;
          if (revision !== checkingProfile.get(g.id)) continue;
          dispatch.checkStatus(fresh);
          await verifySource(g, expected, expectedAccount, restore);
          if (revision === checkingProfile.get(g.id)) break;
        }
      } finally {
        checkingProfile.delete(g.id);
      }
    } else await verifySource(g, expected, expectedAccount, restore);
    if (key(g) + ":undo" !== k) throw Error("Steam 계정이 바뀌었습니다. 게임을 다시 선택하세요.");
    const shortcut = optionGame(String(g.id)).shortcut;
    if (dispatch?.checkStatus && shortcut !== g.shortcut)
      throw Error("시작 옵션이 바뀌었습니다. 다시 읽은 후 확인해 주세요.");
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
    const submitted = restore ? readHistory(k) : JSON.stringify({
      ...record,
      pending: true,
      previousAfter: prior && expected !== prior.before ? expected : undefined,
    });
    if (!submitted) throw Error("복원할 백업을 다시 확인하세요.");
    checkWrite(g.id);
    const history = beforeWrite?.();
    if (!restore) {
      try {
        writeHistory(k, submitted);
        if (readHistory(k) !== submitted)
          throw Error("원래 시작 옵션의 백업을 확인하지 못해 적용을 중단했습니다.");
      } catch (err) {
        // No Steam setter has run. A pending layer would claim an unrelated later edit.
        history?.rollback();
        throw err;
      }
    }
    if (dispatch) dispatch.submitted = true;
    const result = await writeReply(setter(g.id, next));
    if (result === false) {
      if (dispatch) dispatch.submitted = false;
      history?.rollback();
      if (!restore && readHistory(k) === submitted) writeHistory(k,prior ? JSON.stringify(prior) : null);
      throw Error("Steam에서 변경을 거절했습니다.");
    }
    const sameOwner = () => key(g) + ":undo" === k;
    const verified = await verifyLaunchWrite(g, expected, next, sameOwner, restore, shortcut);
    if (!sameOwner() || !accountsAgree()) throw Error("Steam 계정이 바뀌었습니다. 원래 계정에서 저장 결과를 확인하세요.");
    if (!verified.confirmed) {
      if (verified.reverted) throw Error("Steam 시작 옵션이 저장 직후 원래 값으로 돌아갔습니다.");
      throw Error("Steam에서 저장 결과를 확인하지 못했습니다. 게임 속성을 다시 열어 확인하세요.");
    }
    if (readHistory(k) !== submitted)
      throw Error("Steam 저장 확인 중 백업이 바뀌었습니다. 시작 옵션과 백업을 다시 확인하세요.");
    history?.check();
    if (restore || record.before === next) {
      writeHistory(k, null);
      if (readHistory(k) !== null)
        throw Error("원래 시작 옵션은 복원했지만 백업을 삭제하지 못했습니다.");
    } else {
      const confirmed = JSON.stringify(record);
      writeHistory(k, confirmed);
      if (readHistory(k) !== confirmed)
        throw Error("시작 옵션은 적용했지만 백업 상태를 갱신하지 못했습니다.");
    }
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
