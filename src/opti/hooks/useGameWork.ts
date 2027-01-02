import { useCallback, useEffect, useState } from "react";

/** A reply that never arrives must not lock a game until Steam restarts. */
export const WORK_LIMIT = 10 * 60 * 1000;

/** One request. Ending it never ends another one of the same game. */
export interface GameJob {
  end: () => void;
  /** The request had already been given up when its reply came. */
  late: () => boolean;
}
/** `expired` runs once if the request is given up before it ends. */
export type BeginWork = (expired?: () => void) => GameJob;

// Work outlives the page it was started on, so it is kept here with its game.
const jobs = new Set<{ game: string; since: number; expire: () => void }>();
const pages = new Set<() => void>();
const redrawPages = () => pages.forEach(update => update());

const overdue = (job: { since: number }) => Date.now() - job.since >= WORK_LIMIT;
/** A timer does not advance while the device sleeps, the clock does. */
const giveUp = () => [...jobs].filter(overdue).forEach(job => job.expire());

/** Whether files of this game are being changed, by this page or an earlier one. */
export function useGameWork(game: string): [boolean, BeginWork] {
  const [, redraw] = useState(0);
  useEffect(() => {
    const update = () => redraw(n => n + 1);
    pages.add(update);
    giveUp();
    // It may have ended between this page's first render and now.
    update();
    return () => { pages.delete(update); };
  }, []);
  // The caller ends its job once, possibly after this page is gone.
  const begin = useCallback<BeginWork>((expired) => {
    giveUp();
    const end = () => {
      clearTimeout(timer);
      if (jobs.delete(job)) redrawPages();
    };
    const job = { game, since: Date.now(), expire: () => { end(); expired?.(); } };
    const timer = setTimeout(job.expire, WORK_LIMIT);
    jobs.add(job);
    redrawPages();
    return { end, late: () => !jobs.has(job) || overdue(job) };
  }, [game]);
  return [[...jobs].some(job => job.game === game && !overdue(job)), begin];
}
