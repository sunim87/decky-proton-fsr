import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { getAutoPlan, getWikiStatus, setAutoMode } from "../api";
import type { AutoPlan, Recommendation } from "../types";

/** How long to keep watching for a background refresh, and how often. */
const WATCH_INTERVAL_MS = 2000;
const WATCH_ATTEMPTS = 10;
/**
 * How long "Checking the OptiScaler wiki…" may stay on screen.
 *
 * Every answer is meant to come from cache and arrive in milliseconds, so
 * anything near this is a fault. It has happened — a detail page that had
 * never been downloaded was fetched in front of the answer, two URLs deep,
 * each attempt only starting once the last had timed out — and the tab simply
 * sat there for ever. The cause is fixed; this is so the symptom cannot come
 * back whatever the cause.
 */
const ANSWER_TIMEOUT_MS = 8000;

/**
 * The wiki's set-up plan for one game, plus whether the user has asked for it.
 *
 * Three surfaces need this — the Setup tab, the Settings tab and the Quick
 * Access panel — and all three ask the same question of the same game, so it
 * lives here rather than being fetched three ways. The backend answers from its
 * wiki cache, so repeating the call is cheap.
 *
 * `auto` is deliberately separate from `plan.available`: a plan can exist for a
 * game whose owner would rather set it up by hand, and switching automatic mode
 * off must not make the plan disappear from view.
 *
 * The answer is always the cached list, which is why it arrives at once even on
 * a Deck with no route to the wiki. When that cache is old the backend
 * refreshes it behind the answer, and this then watches for the result: the
 * list carries a content fingerprint, so "something new arrived" is exactly
 * "the fingerprint changed", and the plan is quietly rebuilt when it does. A
 * refresh that brings back the same list — the usual outcome — redraws nothing.
 */
export function useAutoPlan(
  gamePath: string | null,
  gameName: string | null,
  enabled = true
) {
  const [plan, setPlan] = useState<AutoPlan | null>(null);
  const [recommendation, setRecommendation] = useState<Recommendation | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [auto, setAuto] = useState(false);
  /** The fingerprint of the list this plan was built from, and whether a
   *  refresh that could change it is running. */
  const [revision, setRevision] = useState<string | null>(null);
  const [watching, setWatching] = useState(false);
  // Reloading must not re-run the effect that reloads.
  const reload = useRef<(force?: boolean) => Promise<void>>(async () => {});
  /**
   * Revisions this hook has already reloaded for.
   *
   * The watch reloads when the backend's revision differs from the one this
   * answer was built with — which assumes the two are comparable, and once
   * they were not: a pinned wiki entry came back with no revision at all, so
   * every check said "something changed" and the plan reloaded every two
   * seconds for ever, flickering. Refusing to reload twice for the same
   * revision makes that structurally impossible rather than merely fixed.
   */
  const reloadedFor = useRef(new Set<string>());
  // A callback retained by a save must not refresh a different game, even
  // when the user navigates A → B → A before that save finishes.
  const session = useMemo(() => ({ gamePath, gameName, enabled }), [gamePath, gameName, enabled]);
  const active = useRef<typeof session | null>(null);
  const request = useRef(0);
  const autoChange = useRef(0);
  const finishWait = useRef<(() => void) | null>(null);

  const load = useCallback(
    async (force = false) => {
      if (active.current !== session || !gamePath || !enabled) return;
      const id = ++request.current;
      const autoAtLoad = autoChange.current;
      finishWait.current?.();
      if (force) setLoading(true);
      const failed = (message: string) => {
        if (request.current !== id) return;
        setError(message);
        setPlan(null);
        setRecommendation(null);
        setWatching(false);
        setLoading(false);
      };
      // An awaited recheck must release its caller's busy state too. Keep the
      // original RPC eligible to update this session until there is a retry.
      const deadline = new Promise<void>(resolve => {
        const finish = () => {
          window.clearTimeout(timer);
          if (finishWait.current === finish) finishWait.current = null;
          resolve();
        };
        const timer = window.setTimeout(() => {
          failed("응답이 늦어지고 있습니다. 잠시 후 다시 읽어 주세요.");
          finish();
        }, ANSWER_TIMEOUT_MS);
        finishWait.current = finish;
      });
      const lookup = async () => {
        try {
          // The install folder's name is often the only thing that matches the
          // wiki, so it is searched alongside the Steam title — the same pair the
          // Setup tab has always used.
          const folder = gamePath.split("/").filter(Boolean).pop() ?? gameName ?? "";
          const result = await getAutoPlan(gameName ?? folder, [folder], force, gamePath);
          if (request.current !== id) return;
          if (!result?.plan) throw new Error("설치 정보를 확인할 수 없습니다.");
          setError("");
          setPlan(result.plan);
          setRecommendation(result.recommendation);
          if (autoAtLoad === autoChange.current) setAuto(Boolean(result.plan.enabled));
          const meta = result.recommendation?.list_meta;
          setRevision(meta?.revision ?? null);
          // Worth watching in two cases: the list behind this answer is old
          // enough that the backend is refreshing it, or this game's own wiki
          // page has not been downloaded yet — the answer is then the
          // compatibility-list row, and the page arriving makes it a better one.
          setWatching(
            Boolean(meta?.stale) || Boolean(result.recommendation?.detail_pending)
          );
        } catch (exc) {
          failed(String(exc));
        } finally {
          if (request.current === id) {
            finishWait.current?.();
            setLoading(false);
          }
        }
      };
      await Promise.race([lookup(), deadline]);
    },
    [session, gamePath, gameName, enabled]
  );

  useLayoutEffect(() => {
    active.current = session;
    reload.current = load;
    reloadedFor.current.clear();
    // Clear the previous game's answer before painting. Refreshes within
    // this session keep the current panel visible while waiting.
    setPlan(null);
    setRecommendation(null);
    setError("");
    setAuto(false);
    setWatching(false);
    setRevision(null);
    setLoading(Boolean(session.gamePath && session.enabled));
    void load(false);
    return () => {
      active.current = null;
      ++request.current;
      ++autoChange.current;
      finishWait.current?.();
    };
  }, [session, load]);

  /**
   * Watch for the refresh running behind the answer already given.
   *
   * Bounded on purpose: a handful of cheap reads of the cached status, and it
   * stops as soon as the refresh finishes — whether or not it brought anything
   * new. It is not a poll of the wiki; nothing here goes to the network.
   */
  useEffect(() => {
    if (!watching) return;
    let live = true;
    let attempts = 0;
    let pending = false;
    const timer = window.setInterval(() => {
      if (++attempts > WATCH_ATTEMPTS) { setWatching(false); return; }
      if (pending) return;
      pending = true;
      const id = request.current;
      void (async () => {
        let status;
        try {
          status = await getWikiStatus(false);
        } catch {
          if (live && request.current === id) setWatching(false);
          return;
        } finally {
          pending = false;
        }
        if (!live || request.current !== id) return;
        if (
          status.revision &&
          status.revision !== revision &&
          !reloadedFor.current.has(status.revision)
        ) {
          // Something new: rebuild this game's plan from it. `load` sets the
          // new fingerprint, which ends this watch.
          reloadedFor.current.add(status.revision);
          setWatching(false);
          void reload.current(false);
          return;
        }
        if (!status.revalidating || attempts >= WATCH_ATTEMPTS) setWatching(false);
      })();
    }, WATCH_INTERVAL_MS);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [watching, revision]);

  const changeAuto = useCallback(
    async (value: boolean, alreadySaved = false) => {
      if (active.current !== session || !gamePath || !enabled) return;
      const edit = ++autoChange.current;
      if (!alreadySaved) {
        const result = await setAutoMode(gamePath, value);
        if (!result.ok) throw new Error(result.error || "자동 설정 상태를 저장하지 못했습니다.");
      }
      if (edit === autoChange.current) setAuto(value);
    },
    [session, gamePath, enabled]
  );

  return {
    plan,
    recommendation,
    loading,
    error,
    auto,
    setAuto: changeAuto,
    reload: load,
    /** True while a background refresh could still change this answer. */
    refreshing: watching,
  };
}
