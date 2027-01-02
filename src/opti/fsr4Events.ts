/**
 * Lite DLL changes that every open screen has to hear about.
 *
 * The Quick Access panel and the full page can be open together and each keeps
 * its own copy of the state. Listeners only read this device again; none of
 * these events may lead to a request to GitHub.
 */
export type Fsr4Event =
  /** A notice choice or a release check was saved. */
  | "status"
  /** The DLL of a game, or what was downloaded here, may have changed. */
  | "files"
  /** A download ended, so a build may no longer need one. */
  | "download";

type Listener = (event: Fsr4Event, source?: object) => void;
const listeners = new Set<Listener>();

export function onFsr4Event(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function emitFsr4Event(event: Fsr4Event, source?: object) {
  for (const listener of [...listeners]) if (listeners.has(listener)) listener(event, source);
}

/** An operation whose answer may be lost after it already changed the files. */
export const changesFiles = <A extends unknown[], R>(call: (...args: A) => Promise<R>) =>
  async (...args: A): Promise<R> => {
    try {
      return await call(...args);
    } finally {
      emitFsr4Event("files");
    }
  };
