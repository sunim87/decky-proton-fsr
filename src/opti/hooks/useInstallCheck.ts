import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { GameDetail as GameDetailData } from "../types";
import type { BeginWork } from "./useGameWork";

export interface InstallCheckProps {
  targetDir: string;
  gameName?: string;
  locked?: boolean;
  filesChanging?: boolean;
  installation?: GameDetailData["install"];
  inspection?: number;
  recheck?: () => void;
  onBusy?: BeginWork;
  onChanged?: () => Promise<void> | void;
}

/** Reinstall and repair can change files without changing the selected path. */
export function useInstallCheck<T>(props: InstallCheckProps, read: (path: string) => Promise<T>) {
  const { targetDir, inspection, installation, recheck, onChanged, onBusy, locked } = props;
  const [value, setValue] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const writing = useRef<object | null>(null);
  const revision = useRef(0);
  const refresh = useCallback(async () => {
    const id = ++revision.current;
    setValue(null);
    setError("");
    try {
      const next = await read(targetDir);
      if (id === revision.current) setValue(next);
    } catch (exc) {
      if (id === revision.current) setError(String(exc));
    }
  }, [targetDir, read]);

  useLayoutEffect(() => {
    void refresh();
    return () => { ++revision.current; };
  }, [refresh, installation, inspection]);

  // A pending confirmation must not affect a new selection, a running game
  // or files which have since been rechecked.
  const gate = useRef<object | null>(null);
  const id = useMemo(() => ({}), [targetDir, locked, value, inspection, installation, busy]);
  useLayoutEffect(() => {
    gate.current = id;
    return () => { gate.current = null; };
  }, [id]);
  /** `write` can ask whether its own reply came after the request was given up. */
  const change = async (write: (late: () => boolean) => Promise<void>) => {
    if (!value || locked || writing.current || id !== gate.current) return;
    const request = {};
    writing.current = request;
    gate.current = null;
    const start = revision.current;
    setBusy(true);
    // A late end of this request must not release a newer one.
    const finish = () => {
      if (writing.current !== request) return;
      writing.current = null;
      setBusy(false);
    };
    const job = onBusy?.(() => {
      finish();
      // Nobody knows what the request did, so show what is there now.
      void (async () => {
        try {
          await onChanged?.();
        } catch { /* the file check below still tells */ }
        if (start === revision.current) await refresh();
      })();
    });
    try {
      try {
        await write(() => job?.late() ?? false);
      } catch (exc) {
        // The files may have changed even so: only the answer can be lost.
        // Read the settings and the files again, and report the original
        // failure. The game's page outlives this tab, so it is told even when
        // the tab is gone; only this tab's own file check needs it open.
        try {
          await onChanged?.();
        } catch { /* the failed change itself is what gets reported */ }
        if (start === revision.current) await refresh();
        throw exc;
      }
      try {
        await onChanged?.();
      } catch (exc) {
        throw new Error("파일 변경 후 게임 정보 갱신 실패 · " + String(exc));
      } finally {
        if (!installation && start === revision.current) await refresh();
      }
    } finally {
      finish();
      job?.end();
    }
  };
  return { value, error, busy: busy || props.filesChanging, state: id, change, recheck: recheck ?? refresh };
}
