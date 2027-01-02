import { readWithin } from "../../readDeadline";
import { useCallback, useEffect, useMemo, useState } from "react";
import { getLiveStatus } from "../api";
import type { LiveStatus } from "../types";

const POLL_MS = 4000;

/**
 * Tracks whether the in-game live-control plugin is answering for this install.
 *
 * It only reports "attached" while the ASI is loaded in a running game, so the
 * UI can tell the difference between a setting that took effect immediately and
 * one that is waiting for a restart.
 */
export function useLiveStatus(targetDir: string | null, active: boolean) {
  const session = useMemo(() => ({ request: 0, pending: false, mounted: false }), [targetDir, active]);
  const [answer, setAnswer] = useState<{ session: typeof session; status: LiveStatus } | null>(null);
  const status = answer?.session === session ? answer.status : null;
  const refresh = useCallback(async () => {
    if (!session.mounted || !targetDir) return;
    const current = ++session.request;
    session.pending = true;
    try {
      const result = await readWithin(getLiveStatus(targetDir), 7000, "OptiScaler 상태");
      if (current === session.request) setAnswer({ session, status: result });
    } catch {
      // A failed poll cannot vouch for old FPS values or attachment.
      if (current === session.request) setAnswer(null);
    } finally {
      if (current === session.request) session.pending = false;
    }
  }, [session, targetDir]);

  // Also read once while nothing runs: the same answer says whether the live
  // control file is installed and current, which the setup page shows.
  useEffect(() => {
    session.mounted = true;
    void refresh();
    return () => { session.mounted = false; ++session.request; };
  }, [refresh, session]);

  const restartOnly = status?.state === "restart_required";
  useEffect(() => {
    if (!active || !targetDir || restartOnly) return;
    // Only poll while the game is running; there is nothing to watch otherwise.
    const handle = window.setInterval(() => {
      // Only an explicit refresh may supersede an in-flight RPC.
      if (!session.pending) void refresh();
    }, POLL_MS);
    return () => window.clearInterval(handle);
  }, [refresh, active, targetDir, restartOnly, session]);

  return { status, refresh };
}
