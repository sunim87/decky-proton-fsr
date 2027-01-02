import { useCallback, useEffect, useRef, useState } from "react";
import { toaster } from "../../locale/toast";
import { checkFsr4Updates, downloadFsr4Update, fsr4Games, fsr4UpdateStatus, setFsr4Updates } from "../api";
import { emitFsr4Event, onFsr4Event } from "../fsr4Events";
import type { Fsr4Game, Fsr4Updates } from "../types";

export type Fsr4Task = "check" | "download" | "save";

const usable = (value: Fsr4Updates | null | undefined): value is Fsr4Updates =>
  value?.ok === true && typeof value.latest?.release === "string";

/**
 * Update state of the faster FSR 4.1.2 Lite builds.
 *
 * Opening the plugin reads what this device already knows. Only when the
 * backend says a check is due — for people who downloaded such a build, at most
 * once a day — does `automatic` ask GitHub. Everything else waits for a press.
 */
export function useFsr4Updates(automatic: boolean) {
  const [status, setStatus] = useState<Fsr4Updates | null>(null);
  const [error, setError] = useState("");
  const [task, setTask] = useState<Fsr4Task | null>(null);
  const mounted = useRef(false);
  const working = useRef(false);
  const missed = useRef(false);
  // A slow answer must not undo a choice made while it was running.
  const revision = useRef(0);

  /** What this device knows now. Never asks GitHub. */
  const sync = useCallback(async () => {
    const id = ++revision.current;
    try {
      const known = await fsr4UpdateStatus();
      if (!usable(known)) return null;
      if (mounted.current && id === revision.current) setStatus(known);
      return known;
    } catch {
      return null; // the rest of the plugin does not depend on this
    }
  }, []);

  useEffect(() => {
    let open = true;
    mounted.current = true;
    void (async () => {
      const known = await sync();
      if (!open || !automatic || !known?.due) return;
      const id = revision.current;
      try {
        // Being offline is normal here: say nothing and keep what is known.
        const checked = await checkFsr4Updates(false);
        if (!usable(checked)) return;
        if (open && id === revision.current) setStatus(checked);
        else if (open) void sync(); // something else was saved meanwhile
        emitFsr4Event("status", revision);
      } catch { /* the next opening reads it again */ }
    })();
    return () => { open = false; mounted.current = false; ++revision.current; };
  }, [automatic, sync]);

  // The panel and the full page can be open together, each with its own copy.
  useEffect(() => onFsr4Event((event, source) => {
    if (event === "download" || source === revision) return;
    if (working.current) {
      missed.current = true;
      return;
    }
    if (event === "status") setError("");
    void sync();
  }), [sync]);

  /** Returns what went wrong, "" when nothing did, or null when it was not started. */
  const run = useCallback(async (name: Fsr4Task, request: () => Promise<Fsr4Updates>) => {
    if (working.current) return null;
    working.current = true;
    missed.current = false;
    ++revision.current;
    setTask(name);
    setError("");
    let saved = false;
    try {
      const result = await request();
      if (!usable(result)) throw new Error((result as Fsr4Updates | undefined)?.error || "응답을 확인하지 못했습니다. 다시 시도하세요.");
      saved = true;
      if (mounted.current) {
        setStatus(result);
        setError(result.error ?? "");
      }
      return result.error ?? "";
    } catch (exc) {
      const message = exc instanceof Error ? exc.message : String(exc);
      if (mounted.current) setError(message);
      return message;
    } finally {
      working.current = false;
      if (mounted.current) setTask(null);
      // It may have been done even when its answer was lost.
      if (mounted.current && (!saved || missed.current)) void sync();
      emitFsr4Event(saved ? "status" : "files", revision);
      if (name === "download") emitFsr4Event("download");
    }
  }, [sync]);

  return {
    status, error, task,
    check: () => run("check", () => checkFsr4Updates(true)),
    choose: (action: "on" | "off" | "skip" | "later" | "resume") =>
      run("save", () => setFsr4Updates(action, status?.latest.release)),
    download: async () => {
      const failure = await run("download", () => downloadFsr4Update(status?.latest.release ?? ""));
      if (failure === "")
        toaster.toast({ title: "FSR 4 고속 빌드 다운로드 완료", body: "게임은 바뀌지 않았습니다. 게임별로 업데이트를 선택하세요." });
      // The card that would show this can be gone once the state is read again.
      else if (failure) toaster.toast({ title: "FSR 4 고속 빌드 다운로드 상태를 확인하세요", body: failure });
    },
  };
}

export type Fsr4UpdateState = ReturnType<typeof useFsr4Updates>;

/** Games that use a faster build; read only where the list is shown. */
export function useFsr4Games(enabled: boolean) {
  const [games, setGames] = useState<Fsr4Game[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let latest = 0;
    const read = async () => {
      const id = ++latest;
      const result = await fsr4Games().catch(() => null);
      if (id !== latest) return;
      const ok = result?.ok === true && Array.isArray(result.games);
      setFailed(!ok);
      setGames(ok ? result.games : []);
    };
    void read();
    // The list on screen stays until the new one is there.
    const stop = onFsr4Event((event) => { if (event === "files") void read(); });
    return () => { latest = -1; stop(); };
  }, [enabled, attempt]);
  const retry = useCallback(() => {
    setFailed(false);
    setGames(null);
    setAttempt((count) => count + 1);
  }, []);
  return { games, failed, retry };
}
