import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { GameDetail as GameDetailData } from "../types";

export interface InstallCheckProps {
  targetDir: string;
  gameName?: string;
  locked?: boolean;
  filesChanging?: boolean;
  installation?: GameDetailData["install"];
  inspection?: number;
  recheck?: () => void;
  onBusy?: (busy: boolean) => void;
  onChanged?: () => Promise<void> | void;
}

/** Reinstall and repair can change files without changing the selected path. */
export function useInstallCheck<T>(props: InstallCheckProps, read: (path: string) => Promise<T>) {
  const { targetDir, inspection, installation, recheck, onChanged, onBusy, locked } = props;
  const [value, setValue] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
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
  const change = async (write: () => Promise<void>) => {
    if (!value || locked || writing.current || id !== gate.current) return;
    writing.current = true;
    gate.current = null;
    const start = revision.current;
    setBusy(true);
    onBusy?.(true);
    try {
      try {
        await write();
      } catch (exc) {
        // A failed operation may mean the selected files changed on disk.
        // Invalidate this report without disturbing a newer selection.
        if (start === revision.current) await refresh();
        throw exc;
      }
      if (start !== revision.current) return;
      try {
        await onChanged?.();
      } catch (exc) {
        throw new Error("파일 변경 후 게임 정보 갱신 실패 · " + String(exc));
      } finally {
        if (!installation && start === revision.current) await refresh();
      }
    } finally {
      writing.current = false;
      setBusy(false);
      onBusy?.(false);
    }
  };
  return { value, error, busy: busy || props.filesChanging, change, recheck: recheck ?? refresh };
}
