import { t } from "../../locale";
import { toaster } from "../../locale/toast";
import { ConfirmModal, Router, showModal } from "@decky/ui";
import { createElement, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { resolveGame } from "../shortcuts";
import type { GameDetail, RunningGame } from "../types";

const POLL_MS = 4000;

function fromOverview(overview: unknown): RunningGame | null {
  if (!overview) return null;
  const app = overview as { appid?: number; display_name?: string; gameid?: string };
  if (typeof app.appid !== "number" || !Number.isSafeInteger(app.appid) || app.appid <= 0) return null;
  return {
    appid: app.appid,
    name: app.display_name || `App ${app.appid}`,
    gameid: app.gameid || String(app.appid),
  };
}

function currentApp(): RunningGame | null {
  try {
    return fromOverview(Router.MainRunningApp);
  } catch {
    return null;
  }
}

function describeAppId(appid: number): RunningGame {
  try {
    const overview = fromOverview(appStore?.GetAppOverviewByAppID?.(appid));
    if (overview?.appid === appid) return overview;
  } catch {
    /* non-Steam shortcuts have no overview */
  }
  return { appid, name: `App ${appid}`, gameid: String(appid) };
}

/**
 * The game Steam currently has running.
 *
 * Lifetime notifications only fire on change, and this panel is usually opened
 * while a game is already up, so the current app is read on mount and polled as
 * a safety net.
 */
export function useRunningGame(): RunningGame | null {
  const [game, setGame] = useState<RunningGame | null>(() => currentApp());

  useEffect(() => {
    let registration: Unregisterable | undefined;
    const stopped = new Set<number>();
    const instances = new Map<number, number>();
    try {
      registration = SteamClient?.GameSessions?.RegisterForAppLifetimeNotifications(
        (notification) => {
          const id = notification.unAppID;
          if (!Number.isSafeInteger(id) || id <= 0 || typeof notification.bRunning !== "boolean") return;
          const main = currentApp();
          const instance = notification.nInstanceID;
          if (notification.bRunning) {
            if (Number.isSafeInteger(instance)) instances.set(id, instance);
            else instances.delete(id);
            stopped.delete(id);
            // Lifetime events include tools and secondary apps. Only fall
            // back to their ID if Steam has no current main game.
            setGame(main && !stopped.has(main.appid) ? main : describeAppId(id));
          } else {
            // Launchers can send a delayed exit for an earlier instance.
            if (Number.isSafeInteger(instance) && instances.has(id) && instances.get(id) !== instance) return;
            instances.delete(id);
            // The main overview can lag behind the lifetime notification.
            // Several titles may exit between polls. A secondary app ending
            // cannot bring a previously stopped main game back into the UI.
            stopped.add(id);
            const next = main && !stopped.has(main.appid) ? main : null;
            setGame(current => current?.appid === id ? next : current);
          }
        }
      );
    } catch {
      /* not running inside the Steam client */
    }

    const poll = window.setInterval(() => {
      const running = currentApp();
      // Give Steam one poll to clear a stopped app without blocking a
      // subsequent launch forever if a start notification is missed.
      const stale = running && stopped.has(running.appid);
      stopped.clear();
      if (stale) return;
      setGame((current) => {
        if (running?.appid === current?.appid && running?.name === current?.name &&
            running?.gameid === current?.gameid) return current;
        return running;
      });
    }, POLL_MS);

    return () => {
      registration?.unregister();
      window.clearInterval(poll);
    };
  }, []);

  return game;
}

/** Scope both an outstanding lookup and its answer to the selected app. */
export function useRunningDetail(appid?: number, gameid?: string) {
  const [attempt, setAttempt] = useState(0);
  const session = useMemo(() => ({ appid, gameid, attempt }), [appid, gameid, attempt]);
  const [answer, setAnswer] = useState<{
    session: typeof session; detail: GameDetail | null; failed: boolean;
  } | null>(null);
  useEffect(() => {
    if (!appid) return;
    let active = true;
    void resolveGame(appid).then(result => {
      if (!active) return;
      if (typeof result?.found !== "boolean" || (result.appid && String(result.appid) !== String(appid)) ||
          (result.found && (!result.detail?.install || (result.path != null && result.path !== result.detail.path)))) {
        setAnswer({ session, detail: null, failed: true });
        return;
      }
      setAnswer({ session, detail: result.found ? result.detail ?? null : null, failed: false });
    }, () => {
      if (active) setAnswer({ session, detail: null, failed: true });
    });
    return () => { active = false; };
  }, [appid, session]);
  const result = answer?.session === session ? answer : null;
  return {
    detail: result?.detail ?? null,
    resolving: Boolean(appid && !result),
    lookupFailed: Boolean(result?.failed),
    resolve: () => setAttempt(n => n === attempt ? n + 1 : n),
  };
}

// The quick panel and manager may both be mounted. A confirmed restart
// survives closing the panel, but cannot race a second restart.
let restartInProgress = false;

/** Decky's modal can outlive the view or the game which opened it. */
export function useGameRestart(game: RunningGame | null, target: string | null, clearDirty: () => void) {
  const pending = useRef<ReturnType<typeof showModal> | null>(null);
  const generation = useRef(0);
  useLayoutEffect(() => () => {
    ++generation.current;
    const modal = pending.current;
    pending.current = null;
    modal?.Close();
  }, [game?.appid, game?.gameid, target]);

  return () => {
    if (!game || !target || pending.current || restartInProgress) return;
    const session = generation.current;
    const sameGame = (active: RunningGame) => active.appid === game.appid && active.gameid === game.gameid;
    const failed = () => toaster.toast({ title: "다시 시작하지 못했습니다", body: "게임을 직접 다시 실행하세요." });
    const modal = showModal(createElement(ConfirmModal, {
      strTitle: t("게임을 다시 시작할까요?"), strOKButtonText: t("다시 시작"), strCancelButtonText: t("취소"),
      onCancel: () => { if (pending.current === modal) pending.current = null; },
      onOK: async () => {
        if (pending.current !== modal || generation.current !== session) return;
        pending.current = null;
        if (restartInProgress) return;
        const active = currentApp();
        if (!active || !sameGame(active)) {
          toaster.toast({ title: "실행 중인 게임을 다시 확인해 주세요", body: game.name });
          return;
        }
        restartInProgress = true;
        let interrupted = false;
        let registration: Unregisterable | undefined;
        const finish = (ok: boolean) => {
          restartInProgress = false;
          try { registration?.unregister(); } catch { /* Steam may have disconnected */ }
          if (!ok) failed();
          else if (generation.current === session) clearDirty();
        };
        try {
          // A manual launch may be over before the next overview poll.
          registration = SteamClient.GameSessions?.RegisterForAppLifetimeNotifications(event => {
            if (event.bRunning && Number.isSafeInteger(event.unAppID) && event.unAppID > 0) interrupted = true;
          });
        } catch { /* Some clients only expose the main app overview. */ }
        // TerminateApp acknowledges the request before the process exits.
        // Allow up to 10 s for a slow exit and never re-launch into an
        // unknown state, another game, or a game the user reopened.
        let retries = 15;
        const launchAfterExit = async () => {
          try {
            const overview = Router.MainRunningApp;
            if (interrupted) return finish(false);
            if (overview != null) {
              const next = fromOverview(overview);
              if (!next || !sameGame(next) || retries-- <= 0) return finish(false);
              window.setTimeout(launchAfterExit, 500);
              return;
            }
            const started: unknown = await SteamClient.Apps.RunGame(game.gameid, "", -1, 100);
            finish(started !== false);
          } catch { finish(false); }
        };
        try {
          const stopped: unknown = await SteamClient.Apps.TerminateApp(game.gameid, false);
          if (stopped === false || interrupted) return finish(false);
          toaster.toast({ title: "다시 시작하는 중", body: game.name });
          window.setTimeout(launchAfterExit, 2500);
        } catch { finish(false); }
      },
    }, t("{0}을 종료하고 다시 실행합니다. 저장하지 않은 진행 상황은 사라질 수 있습니다.").replace("{0}", () => game.name)),
    undefined, { fnOnClose: () => { if (pending.current === modal) pending.current = null; } });
    pending.current = modal;
  };
}

/**
 * What Steam currently passes this game, or null when it will not say.
 *
 * `GetAppLaunchOptions` is undocumented and **absent from some client builds
 * entirely** — which is not a rare edge to shrug at. On a Deck where it is
 * missing, every launch-options question the plugin asks answers itself with
 * "cannot tell", and every action it would take on the answer turns into
 * nothing at all: the install records nothing to put back, and removing
 * OptiScaler leaves its own override behind because it cannot see it. So the
 * client is asked two ways before giving up, and `launchOptions.ts` asks the
 * backend — which reads Steam's own config file — when both come back empty.
 */
export async function readLaunchOptions(appid: number): Promise<string | null> {
  return (await readClientLaunchOptions(appid))?.value ?? null;
}

/** Remember which client source can actually report a later change. */
export async function readClientLaunchOptions(appid: number): Promise<{
  source: "apps" | "details"; value: string;
} | null> {
  // Neither of these is part of the Apps interface @decky/ui declares; both are
  // read through a cast, the same way the library-menu patch reaches Steam's
  // own internals.
  try {
    const apps = SteamClient?.Apps as unknown as
      | { GetAppLaunchOptions?: (id: number) => Promise<string> }
      | undefined;
    if (apps?.GetAppLaunchOptions) {
      const value = await apps.GetAppLaunchOptions(appid);
      if (typeof value === "string") return { source: "apps", value };
    }
  } catch {
    /* fall through to the app details store */
  }
  try {
    // The store the Steam library's own Properties dialog reads its launch
    // options box out of, which is present on builds that have no getter.
    const details = (
      globalThis as unknown as {
        appDetailsStore?: { GetAppDetails?: (id: number) => { strLaunchOptions?: string } | null };
      }
    ).appDetailsStore?.GetAppDetails?.(appid);
    if (details && typeof details.strLaunchOptions === "string")
      return { source: "details", value: details.strLaunchOptions };
  } catch {
    /* the store is not there either; the backend is asked next */
  }
  return null;
}

/**
 * When Steam last ran this game, as a unix time, or null if it will not say.
 *
 * `rt_last_played` is on Steam's own app overview rather than anything decky
 * declares, so it is read through a cast and every caller has to cope with
 * null: a library scanned from a custom folder has no overview at all.
 */
export function lastPlayed(appid: string | null): number | null {
  if (!appid) return null;
  try {
    const overview = appStore?.GetAppOverviewByAppID?.(Number(appid)) as unknown as
      | { rt_last_played?: number }
      | undefined;
    const value = overview?.rt_last_played;
    return typeof value === "number" && value > 0 ? value : null;
  } catch {
    return null;
  }
}

export async function setLaunchOptions(appid: number, options: string): Promise<boolean> {
  try {
    // Some Steam builds return void. A resolved false is an explicit refusal.
    const result: unknown = await SteamClient.Apps.SetAppLaunchOptions(appid, options);
    return result !== false;
  } catch {
    return false;
  }
}
