/**
 * Opening the full page at a particular game.
 *
 * The route is entered from three places — the Quick Access panel, the Steam
 * library context menu, and "Libraries & all settings" — and two of those know
 * which game they mean. That used to travel as a query string on the route and
 * be read back with `window.location.search`, which is why picking a game
 * landed on Now Playing instead: the Steam client's router does not put the
 * query where `window.location` can be read for it, so the page always came up
 * with no selection at all.
 *
 * The request therefore travels in this module, which both sides are already
 * inside. The query string is still appended — it costs nothing, it makes the
 * route readable in the client's own history, and `targetFromUrl` reads it back
 * on the clients where it does survive — but nothing depends on it.
 */
import { Navigation } from "@decky/ui";

export const ROUTE = "/decky-proton-fsr/optiscaler";

/** Which game the page should open at. Empty means the library list. */
export interface ManagerTarget {
  recovery?: boolean;
  /** Read-only wiki page, independent of any installed game. */
  section?: "compatibility";
  /** The game's folder. With `name`, enough to open the detail view directly. */
  path?: string;
  name?: string;
  /** Steam's app id. On its own the folder has to be looked up first. */
  appid?: string;
}

type Listener = (target: ManagerTarget) => void;

/** Set before navigating, taken by the page when it mounts. */
let pending: ManagerTarget | null = null;
let lastNavigation: { route: string; at: number } | undefined;
const listeners = new Set<Listener>();

function routeFor(target: ManagerTarget) {
  const params: string[] = [];
  if (target.section === "compatibility") params.push("section=compatibility");
  if (target.recovery) params.push("recovery=1");
  if (target.path) params.push(`path=${encodeURIComponent(target.path)}`);
  if (target.name) params.push(`name=${encodeURIComponent(target.name)}`);
  if (target.appid) params.push(`appid=${encodeURIComponent(target.appid)}`);
  return params.length > 0 ? `${ROUTE}?${params.join("&")}` : ROUTE;
}

/** Navigate to the full page, at a game when one is named. */
export function openManager(target: ManagerTarget = {}) {
  // A second A press can arrive while Steam is still closing Quick Access.
  // Only coalesce the same destination. A different game always wins.
  const route = routeFor(target);
  const at = performance.now();
  if (lastNavigation?.route === route && at - lastNavigation.at < 250) return;
  const navigation = { route, at };
  lastNavigation = navigation;
  // Always overwritten, never merged: a request with no game is a request for
  // the library list, and must not be answered with the last game picked.
  const request = { ...target };
  const existing = [...listeners];
  pending = request;
  try {
    Navigation.Navigate(route);
  } catch (error) {
    if (lastNavigation === navigation) lastNavigation = undefined;
    if (pending === request) pending = null;
    throw error;
  }
  Navigation.CloseSideMenus();
  // The page may already be open — the Quick Access panel can be pulled up over
  // it — in which case nothing mounts and the pending request would sit unread.
  // A synchronous mount already consumed this request. Otherwise only
  // notify existing pages, never submit the same lookup to a new page twice.
  if (pending !== request) return;
  let delivered = false;
  for (const listener of existing) {
    if (!listeners.has(listener)) continue;
    delivered = true;
    listener({ ...target });
  }
  if (delivered) {
    // A route replacement may mount its new page during the same turn.
    window.setTimeout(() => { if (pending === request) pending = null; }, 0);
  }
}

/** The request the page was opened with, consumed once. */
export function takePendingTarget(): ManagerTarget | null {
  const target = pending;
  pending = null;
  return target;
}

/** Called when a game is asked for while the page is already open. */
export function subscribeManagerTarget(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * The same request read off the URL, for clients that do keep it there.
 *
 * Both halves are searched: a hash-based history puts the query after the `#`,
 * where `window.location.search` is empty.
 */
export function targetFromUrl(): ManagerTarget | null {
  try {
    // Steam's outer query can retain another game's appid. When history
    // points into this plugin, prefer the target on its own hash route.
    const { search, hash } = window.location;
    const parts = hash.startsWith(`#${ROUTE}?`) ? [hash, search] : [search, hash];
    for (const part of parts) {
      const at = part.indexOf("?");
      if (at === -1) continue;
      const params = new URLSearchParams(part.slice(at + 1));
      const target: ManagerTarget = {
        section: params.get("section") === "compatibility" ? "compatibility" : undefined,
        ...(params.get("recovery") === "1" ? {recovery:true} : {}),
        path: params.get("path") ?? undefined,
        name: params.get("name") ?? undefined,
        appid: params.get("appid") ?? undefined,
      };
      if (target.section || target.appid || (target.path && target.name)) return target;
    }
    return null;
  } catch {
    /* no query string available in this client */
    return null;
  }
}
