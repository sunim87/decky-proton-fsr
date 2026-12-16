import { callable } from "@decky/api";
import { Router } from "@decky/ui";
import { settings, type Status, type Settings } from "./commands";

export const statusFor = callable<[number], Status>("get_status");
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
function account() {
  try {
    const uid = steam.App?.m_CurrentUser?.strSteamID;
    if (uid && /^\d{16,20}$/.test(uid)) {
      const n = Number(BigInt(uid) & 0xffffffffn);
      if (n) return n;
    }
    const n = Number(
      steam.App?.m_CurrentUser?.accountid ||
        steam.g_AccountID ||
        steam.libraryUIStore?.currentUserSteamID?.GetAccountID?.(),
    );
    return Number.isInteger(n) && n > 0 && n <= 0xffffffff ? n : 0;
  } catch {
    return 0;
  }
}
export function running(): number {
  try {
    return Number(Router.MainRunningApp?.appid) >>> 0;
  } catch {
    return 0;
  }
}
export function appPage(): number {
  try {
    return Number(location.pathname.match(/\/library\/app\/(\d+)/)?.[1]) >>> 0;
  } catch {
    return 0;
  }
}
export async function library(): Promise<Game[]> {
  const list = new Map<number, Game>(),
    run = running(),
    page = appPage();
  const collect = (row?: Overview, force = false) => {
    if (!row?.appid || !Number.isInteger(row.appid)) return;
    const id = Number(row.appid) >>> 0;
    if (list.has(id) || !id) return;
    const shortcut = row.app_type === 1073741824 || !!row.BIsShortcut?.() || id >= 0x80000000;
    if (!force && !shortcut && row.app_type && ![1, 8, 65536].includes(row.app_type)) return;
    list.set(id, {
      id,
      shortcut,
      name: row.display_name?.trim() || "App " + id,
      running: id === run,
      last: row.rt_last_time_played || row.rt_last_played || 0,
    });
  };
  try {
    collect(Router.MainRunningApp as Overview | undefined, true);
  } catch {}
  if (page)
    try {
      collect(steam.appStore?.GetAppOverviewByAppID?.(page));
    } catch {}
  for (const rows of [
    steam.collectionStore?.localGamesCollection?.allApps,
    steam.collectionStore?.deckDesktopApps?.allApps,
  ]) {
    if (rows)
      for (const a of rows)
        try {
          collect(a);
        } catch {}
  }
  if (list.size <= 2)
    for (const a of steam.appStore?.allApps || [])
      try {
        if (a.local_per_client_data?.installed || a.BIsInstalled?.()) collect(a);
      } catch {}
  try {
    const shortcuts = await Promise.race([steam.SteamClient?.Apps?.GetAllShortcuts?.(), delay(900)]);
    for (const sc of shortcuts || [])
      collect({ appid: sc.appid, display_name: sc.data?.strAppName, app_type: 1073741824 });
  } catch {}
  return [...list.values()].sort(
    (a, b) =>
      Number(b.running) - Number(a.running) ||
      Number(b.id === page) - Number(a.id === page) ||
      b.last - a.last ||
      a.name.localeCompare(b.name, "ko"),
  );
}

function decode(g: Game, d?: Details): Snapshot | null {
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
  const a = steam.SteamClient?.Apps;
  if (!a?.RegisterForAppDetails) return null;
  let reg: Registration | undefined, timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<Snapshot | null>((resolve) => {
      timer = setTimeout(() => resolve(null), 1500);
      reg = a.RegisterForAppDetails!(g.id, (d) => {
        const v = decode(g, d);
        if (v) resolve(v);
      });
    });
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    try {
      reg?.unregister();
    } catch {}
  }
}
export async function read(g: Game): Promise<Snapshot | null> {
  const snap = await subscribe(g);
  if (snap) return snap;
  const a = steam.SteamClient?.Apps;
  if (!g.shortcut && a?.GetAppLaunchOptions)
    try {
      const value = await Promise.race([a.GetAppLaunchOptions(g.id), delay(1250)]);
      if (typeof value === "string") return { value };
    } catch {}
  try {
    const fromStore = decode(g, steam.appDetailsStore?.GetAppDetails?.(g.id));
    if (fromStore) return fromStore;
  } catch {}
  if (!g.shortcut)
    try {
      const value = await readFile(g.id, account());
      if (typeof value === "string") return { value, disk: true };
    } catch {}
  return null;
}
export function canSet(g: Game) {
  const a = steam.SteamClient?.Apps;
  return !!(g.shortcut ? a?.SetShortcutLaunchOptions : a?.SetAppLaunchOptions);
}

type Backup = { name: string; before: string; after: string; pending?: boolean };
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
  return load<number>(ns() + "selected");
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
    localStorage.setItem(key(g) + ":prefs", JSON.stringify(s));
  } catch {}
}
export function backup(g: Game): Backup | null {
  const b = load<Backup>(key(g) + ":undo");
  return b && typeof b.before === "string" && typeof b.after === "string" ? b : null;
}
export function linked(path: string): string[] {
  const games: string[] = [];
  if (!path) return games;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k?.startsWith("decky-fsr:v1:") || !k.endsWith(":undo")) continue;
      const b = load<Backup>(k);
      if (b?.after?.includes(path)) games.push(k.startsWith(ns()) ? b.name : "다른 Steam 계정");
    }
  } catch {}
  return games;
}
const active = new Set<string>();
export async function commit(g: Game, expected: string, next: string, restore = false): Promise<void> {
  if (!Number.isSafeInteger(g.id) || g.id <= 0 || g.id > 0xffffffff) throw Error("게임 ID를 확인하세요.");
  const k = key(g) + ":undo";
  if (active.has(k)) throw Error("이미 변경 중입니다.");
  active.add(k);
  try {
    const apps = steam.SteamClient?.Apps;
    const setter = g.shortcut ? apps?.SetShortcutLaunchOptions : apps?.SetAppLaunchOptions;
    if (!setter) throw Error("Steam에서 쓰기를 지원하지 않습니다. 복사를 사용하세요.");
    // The VDF on disk can lag behind the value currently held by Steam.
    const now = await read(g);
    if (now?.disk) throw Error(diskWarning);
    if (!now || now.value !== expected || key(g) + ":undo" !== k)
      throw Error("시작 옵션이 바뀌었습니다. 다시 읽은 후 확인해 주세요.");
    if (now.launcher && !restore) throw Error("별도 런처를 사용 중입니다. 복사 후 직접 적용하세요.");
    const prior = backup(g);
    if (restore && (prior?.before !== next || prior.after !== expected))
      throw Error("복원할 값이 변경됐습니다.");
    if (!restore && prior && prior.after !== expected && prior.before !== expected)
      throw Error("Steam에서 옵션이 따로 변경됐습니다. 기존 백업을 확인해 주세요.");
    const record: Backup = { name: g.name, before: prior?.before ?? expected, after: next, pending: true };
    // Save the original before the first write, including in case of Steam UI restart.
    if (!restore) localStorage.setItem(k, JSON.stringify(record));
    try {
      const result = await setter.call(apps, g.id, next);
      if (result === false) throw Error("Steam에서 변경을 거절했습니다.");
      for (const ms of [90, 180, 360, 670, 1200, 1600]) {
        await delay(ms);
        const v = await read(g);
        if (v?.disk) continue;
        if (v?.value === next) {
          if (restore || record.before === next) localStorage.removeItem(k);
          else localStorage.setItem(k, JSON.stringify({ ...record, pending: false }));
          return;
        }
        if (v && v.value !== expected) break;
      }
      throw Error("Steam에서 저장 결과를 확인하지 못했습니다. 새로고침해 주세요.");
    } catch (error) {
      // Don't overwrite a concurrent manual change or undo a delayed successful write.
      if (!restore && prior) {
        const latest = await read(g);
        if (latest && !latest.disk && latest.value === expected)
          localStorage.setItem(k, JSON.stringify(prior));
      }
      throw error;
    }
  } finally {
    active.delete(k);
  }
}
export function forget(g: Game) {
  localStorage.removeItem(key(g) + ":undo");
}

export async function copy(text: string) {
  const prev = document.activeElement as HTMLElement | null;
  const tmp = document.createElement("textarea");
  tmp.value = text;
  tmp.style.cssText = "position:fixed;left:-10000px;top:0;opacity:0";
  document.body.append(tmp);
  try {
    tmp.focus({ preventScroll: true });
    tmp.select();
    try {
      if (document.execCommand("copy")) return;
    } catch {}
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }
    throw Error("클립보드에 접근할 수 없습니다. 게임에 직접 적용할 수 있습니다.");
  } finally {
    tmp.remove();
    prev?.focus({ preventScroll: true });
  }
}
