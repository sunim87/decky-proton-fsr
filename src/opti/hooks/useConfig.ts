import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { readConfig } from "../api";
import { AUTO, isOverridden } from "../config/values";
import { configOptions, fp8Conflict } from "../config/tabs";
import { type WriteBase, acknowledge, flushWrites, forgetWrites, overlayWrites, queueWrites, selectionCurrent, watchWrites } from "../config/writeRecord";
import type { ConfigValues, Fsr4Sdk, LiveApplyResult, OptionChange, OptionMeta } from "../types";

const changeId = (change: OptionChange) => `${change.section}.${change.key}`;

// A malformed RPC reply must not reach controls that expect INI strings.
function validConfig(values: unknown): values is ConfigValues {
  return !!values && typeof values === "object" && !Array.isArray(values) &&
    Object.values(values).every(section => !!section && typeof section === "object" &&
      !Array.isArray(section) && Object.values(section).every(value => typeof value === "string"));
}

function failureMessage(errors: Map<string, string>) {
  return Array.from(new Set(errors.values())).join(" · ") || null;
}

/**
 * Each panel has its own read revision. The write stream is shared by every
 * panel for the same INI, including edits waiting for the debounce timer.
 */
export function useConfig(targetDir: string | null, enabled: boolean, reloadKey?: unknown) {
  const [values, setValues] = useState<ConfigValues>({});
  const visible = useRef(values);
  useLayoutEffect(() => { visible.current = values; }, [values]);
  const [fsr4Sdk, setFsr4Sdk] = useState<Fsr4Sdk | null>(null);
  const [fsr4Build, setFsr4BuildId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [readFailed, setReadFailed] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [live, setLive] = useState<LiveApplyResult | null>(null);

  const [queued, setQueued] = useState(false);
  const [reconciling, setReconciling] = useState(false);
  // A running game or a manually selected install folder can change while
  // an RPC is in flight. Separate queues prevent cross-game value leakage.
  const edits = useMemo(() => ({
    reading: false,
    reconciling: false,
    generation: 0,
    readFailed: false,
    failures: new Map<string, string>(),
    revision: 0,
    seen: false,
    waiting: undefined as {revision?: string; dirty: boolean; live: LiveApplyResult | null} | undefined,
    base: undefined as WriteBase | undefined,
  }), [targetDir, enabled, reloadKey]);
  const active = useRef<typeof edits | null>(edits);
  useLayoutEffect(() => {
    active.current = edits;
    setValues({});
    setFsr4BuildId(null);
    setFsr4Sdk(null);
    setReadFailed(false);
    setSaving(false);
    setQueued(false);
    setReconciling(false);
    setLoading(false);
    setRetrying(false);
    setError(null);
    // A restart prompt or live receipt belongs to a single game session.
    setLive(null);
    setDirty(false);
  }, [edits]);

  const load = useCallback(async (afterWrite = false, retry = false) => {
    if (!targetDir || !enabled || active.current !== edits) return;
    // Only suppress duplicate manual retries. Installation and write
    // receipts must still supersede any earlier read, including a retry.
    if (retry && edits.reading) return;
    if (retry) setRetrying(true);
    const revision = ++edits.revision;
    edits.reading = true;
    const current = () => active.current === edits && revision === edits.revision;
    // Only the first read of a target blanks the panel. A refresh keeps the
    // controls on screen, because unmounting them throws away what the user is
    // half way through — the upscaler they just picked, and with it the live
    // switch button that only appears once one has been.
    if (!edits.seen) setLoading(true);
    // An explicit reload acknowledges earlier errors. Automatic reads after
    // a write must keep rejections for any unrelated settings.
    if (!afterWrite && edits.seen) edits.failures.clear();
    if (!retry) setError(edits.seen ? failureMessage(edits.failures) : null);
    try {
      const result = await readConfig(targetDir);
      if (!current()) return;
      if (result?.ok !== true || !validConfig(result.values)) throw new Error(result?.error || "OptiScaler.ini를 읽지 못했습니다.");
      // A delayed save may have finished before the first read of a
      // reopened panel. Receipts belong only to that installation.
      const waiting = edits.waiting;
      if ((edits.seen ? edits.base?.revision : waiting?.revision) !== result.revision) {
        edits.failures.clear();
        setDirty(false);
        setLive(null);
      } else if (waiting) {
        setDirty(waiting.dirty);
        setLive(waiting.live);
      }
      edits.waiting = undefined;
      setError(failureMessage(edits.failures));
      setFsr4BuildId(result.fsr4_build ?? null);
      setFsr4Sdk(result.fsr4_sdk ?? null);
      // A profile restore, reset or manual refresh can replace settings
      // without changing the installation ID. Old menus must not reuse this
      // read as the optimistic baseline for their earlier decisions.
      if (edits.seen && (!afterWrite || edits.reconciling)) ++edits.generation;
      edits.seen = true;
      edits.readFailed = false;
      setReadFailed(false);
      edits.base = {revision: result.revision, values: {...result.values}};
      setValues(overlayWrites(targetDir, result.values, result.revision));
    } catch (exc) {
      if (current()) {
        setFsr4BuildId(null);
        setFsr4Sdk(null);
        edits.readFailed = true;
        setReadFailed(true);
        setError([edits.seen && failureMessage(edits.failures), exc instanceof Error ? exc.message : String(exc)].filter(Boolean).join(" · "));
      }
    } finally {
      if (current()) {
        edits.reading = false;
        edits.reconciling = false;
        setReconciling(false);
        setLoading(false);
        setRetrying(false);
      }
    }
  }, [targetDir, enabled, edits]);

  useEffect(() => {
    if (!targetDir || !enabled) return;
    return watchWrites(targetDir, edits, (busy, staged, event) => {
      if (active.current !== edits) return;
      setQueued(staged);
      setSaving(busy);
      if (!event) return;
      if (!("batch" in event)) {
        edits.reconciling = true;
        setReconciling(true);
        if (event.resetBy !== edits) void load();
        return;
      }
      const { batch, result, confirmed } = event;
      if (edits.seen && batch.base?.revision !== edits.base?.revision) return;
      const applied = result.live ?? null;
      const restart = confirmed.length > 0 && !(applied?.sent && !applied.deferred?.length);
      if (edits.seen) {
        setLive(applied);
        if (restart) setDirty(true);
      } else {
        const previous = edits.waiting;
        if (previous?.revision !== batch.base?.revision) edits.failures.clear();
        edits.waiting = {
          revision: batch.base?.revision, live: applied,
          dirty: restart || (previous?.revision === batch.base?.revision && !!previous?.dirty),
        };
      }
      for (const item of confirmed) edits.failures.delete(changeId(item));
      for (const item of event.failures) {
        edits.failures.set(changeId(item), !result.ok ? result.error || "설정 저장 실패"
          : "OptiScaler가 다음 설정을 수락하지 않았습니다. " + item.key + "=" + item.value);
      }
      // If an earlier read is outstanding, replace it with a post-write
      // read. A successful write is no longer an overlay on future reads.
      const requested = new Map(batch.changes.map(item => [changeId(item), item.value]));
      const remapped = result.applied?.some(item => requested.get(changeId(item)) !== item.value);
      // Roll back unaccepted settings and apply any backend corrections now.
      // If storage disappears, even the recovery read may fail. Keep newer
      // queued edits over the last confirmed values in both open panels.
      const needsCheck = event.failures.length > 0 || remapped;
      const peer = batch.base !== edits.base;
      if (edits.base && (needsCheck || (peer && confirmed.length))) {
        if (peer) acknowledge(edits.base, confirmed);
        setValues(overlayWrites(targetDir, edits.base.values, edits.base.revision));
      }
      if (needsCheck) {
        edits.reconciling = true;
        setReconciling(true);
      }
      if (needsCheck || batch.owner !== edits || peer || edits.reading || edits.readFailed) {
        void load(true);
      } else {
        setError(failureMessage(edits.failures));
      }
      // A panel awaiting its first read might belong to a new installation.
      return edits.seen;
    });
  }, [targetDir, enabled, edits, load]);

  useEffect(() => {
    void load();
    return () => { ++edits.revision; };
  }, [load, edits]);

  const reload = useCallback(() => load(), [load]);
  const retry = useCallback(() => load(false, true), [load]);
  // A menu or keyboard opened before a same-path reinstall must not use
  // the new install's baseline when its delayed callback finally arrives.
  const install = edits.base?.revision;
  const generation = edits.generation;
  const editable = useCallback(() => enabled && edits.seen && !edits.readFailed && !edits.reconciling &&
    active.current === edits && edits.base?.revision === install && edits.generation === generation,
    [enabled, edits, install, generation]);
  const setOption = useCallback(
    (option: OptionMeta, value: string, menuValues?: ConfigValues) => {
      if (!targetDir || !editable()) return;
      if (menuValues && !selectionCurrent(menuValues, visible.current, option)) return;
      if (fp8Conflict(visible.current, option, value)) return;
      setValues((current) => ({
        ...current,
        [option.section]: { ...(current[option.section] ?? {}), [option.key]: value },
      }));
      queueWrites(targetDir, edits, [{ section: option.section, key: option.key, value }], false, edits.base);
    },
    [editable, targetDir, edits]
  );

  /**
   * Apply several keys at once, for Basic mode's composite controls.
   *
   * Written straight away rather than on the debounce. The debounce is there so
   * dragging a slider does not write per frame; picking from a dropdown happens
   * once, and this is the surface that drives a running game, so the 400ms is
   * pure delay — and a window in which closing the panel races the write.
   */
  const setOptions = useCallback(
    (changes: OptionChange[]) => {
      if (!targetDir || !editable()) return;
      if (!changes.length || !changes.every(item => selectionCurrent(values, visible.current, item))) return;
      setValues((current) => {
        const next = { ...current };
        for (const item of changes) {
          next[item.section] = { ...(next[item.section] ?? {}), [item.key]: item.value };
        }
        return next;
      });
      queueWrites(targetDir, edits, changes, true, edits.base);
    },
    [editable, targetDir, edits, values]
  );

  const resetSection = useCallback(
    (section: string) => {
      if (!targetDir || !editable()) return;
      // Match the keys listed in ResetPreview. Leave absent defaults alone.
      const options = configOptions(section, values).filter(option => isOverridden(values, option));
      if (!options.length || !options.every(item => selectionCurrent(values, visible.current, item))) return;
      setValues((current) => {
        const next = { ...(current[section] ?? {}) };
        for (const option of options) next[option.key] = AUTO;
        return { ...current, [section]: next };
      });
      queueWrites(targetDir, edits, options.map((option) => ({ section, key: option.key, value: AUTO })), false, edits.base);
    },
    [editable, targetDir, edits, values]
  );

  // A focused text input can commit as the tab leaves. Keep this owner
  // available through child layout cleanup, then invalidate it before
  // draining the buffer. A new layout has already swapped in a fresh owner.
  useEffect(() => () => {
    if (active.current === edits) active.current = null;
    if (targetDir) flushWrites(targetDir, edits);
  }, [targetDir, edits]);

  return {
    values,
    fsr4Build,
    fsr4Sdk,
    // A new target renders once before the initial read effect runs.
    loading: loading || (!!targetDir && enabled && !edits.seen && !edits.readFailed),
    retrying,
    retry,
    readFailed,
    error,
    dirty,
    saving: saving || reconciling,
    pendingSave: saving || queued || reconciling,
    live,
    setOption,
    setOptions,
    resetSection,
    reload,
    /** The ini has been replaced behind us; nothing we wrote applies to it. */
    forgetLocal: () => forgetWrites(targetDir, edits),
    clearDirty: () => { if (active.current === edits) setDirty(false); },
    clearLive: () => { if (active.current === edits) setLive(null); },
  };
}
