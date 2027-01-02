import { toaster } from "../../locale/toast";
import { writeConfig } from "../api";
import type { ConfigPreview, ConfigValues, OptionChange, WriteConfigResult } from "../types";

const FLUSH_DELAY_MS = 400;

// Quick Access and the full page can both be open. The request outlives
// either panel, but its optimistic values must not outlive the request.
export interface WriteBase {
  revision?: string;
  values: ConfigValues;
}

interface Batch {
  owner: object;
  base?: WriteBase;
  changes: OptionChange[];
}
type Event = { batch: Batch; result: WriteConfigResult; confirmed: OptionChange[]; failures: OptionChange[] } | { resetBy?: object };
// Only a settings view for the matching installation can surface a failure.
// Observers such as the log monitor refresh without acknowledging the error.
type Listener = (saving: boolean, queued: boolean, event?: Event) => boolean | void;
type Draft = { owner: object; base?: WriteBase; timer: number; changes: Map<string, OptionChange> };

const pending = new Map<string, Batch[]>();
const drafts = new Map<string, Draft>();
type Subscription = (event?: Event) => boolean | void;
const listeners = new Map<string, Set<Subscription>>();

export function watchWrites(dir: string, owner: object, listener: Listener) {
  const group = listeners.get(dir) ?? new Set<Subscription>();
  const receive = (event?: Event) => {
    const draft = drafts.get(dir);
    // Keep the slider responsive for its owner. Other panels must wait
    // before applying a preset or restoring a profile over this edit.
    return listener(pending.has(dir) || (!!draft && draft.owner !== owner), !!draft, event);
  };
  group.add(receive);
  listeners.set(dir, group);
  receive();
  return () => {
    group.delete(receive);
    if (!group.size) listeners.delete(dir);
  };
}

function notify(dir: string, event?: Event) {
  let handled = false;
  listeners.get(dir)?.forEach(receive => { if (receive(event)) handled = true; });
  return handled;
}

// A reset, wiki reapply or profile restore replaces values outside this queue.
// The caller reloads its own view. Other open panels need the new file too.
export function forgetWrites(dir: string | null, owner?: object) {
  if (dir) notify(dir, { resetBy: owner });
}

export function overlayWrites(dir: string, values: ConfigValues, revision?: string): ConfigValues {
  const next = { ...values };
  const apply = ({ section, key, value }: OptionChange) => {
    next[section] = { ...next[section], [key]: value };
  };
  for (const { changes, base } of pending.get(dir) ?? []) {
    if (base?.revision === revision) changes.forEach(apply);
  }
  const draft = drafts.get(dir);
  if (draft?.base?.revision === revision) draft?.changes.forEach(apply);
  return next;
}

// Include FTInput because switching FGOutput can reset it implicitly.
function linkedKeys(section: string, key: string) {
  return section === "FrameGen" && (key === "FGOutput" || key === "FTInput")
    ? ["FGOutput", "FTInput"] : [key];
}

// A dropdown can outlive another panel's save. Invalidate a stale selection
// only for keys it could overwrite, including the rest of a composite preset.
export function selectionCurrent(shown: ConfigValues, current: ConfigValues,
                                 {section, key}: Pick<OptionChange, "section" | "key">) {
  return shown === current ||
    linkedKeys(section, key).every(id => shown[section]?.[id] === current[section]?.[id]);
}

// Compare the values the user saw, not a second read just before dispatch.
function preview(base: WriteBase | undefined, changes: OptionChange[]): ConfigPreview | undefined {
  // Keep a rollback snapshot even with older backends without install IDs.
  if (!base?.revision) return;
  const values: ConfigPreview["values"] = {};
  for (const { section, key } of changes) {
    for (const id of linkedKeys(section, key)) {
      values[section + "." + id] = base.values[section]?.[id] ?? null;
    }
  }
  return { revision: base.revision, values };
}

// A newer queued choice must follow the accepted value of the earlier one.
// Never replace a pending edit's baseline merely because the UI reloaded.
export function acknowledge(base: WriteBase, changes: OptionChange[]) {
  for (const {section, key, value} of changes) {
    base.values[section] = { ...base.values[section], [key]: value };
  }
}

// One debounce buffer per file. A second panel can already have an input
// event in flight before it learns that the first panel is editing.
export function queueWrites(dir: string, owner: object, items: OptionChange[], immediate = false, base?: WriteBase) {
  let draft = drafts.get(dir);
  // A reload can change the expected values without changing the install.
  // Never attach a new edit to a draft based on a different read.
  // A preset must not hide that the user has just picked the same option.
  if (draft && (draft.owner !== owner || draft.base !== base ||
      items.some(item => item.automatic && draft!.changes.has(item.section + "." + item.key)))) {
    flushWrites(dir, draft.owner);
    draft = undefined;
  }
  if (draft) window.clearTimeout(draft.timer);
  const changes = draft?.changes ?? new Map<string, OptionChange>();
  for (const item of items) changes.set(item.section + "." + item.key, { ...item });
  if (immediate) {
    drafts.delete(dir);
    void submitWrites(dir, owner, Array.from(changes.values()), draft?.base ?? base);
    return;
  }
  const timer = window.setTimeout(() => flushWrites(dir, owner), FLUSH_DELAY_MS);
  drafts.set(dir, { owner, timer, changes, base: draft?.base ?? base });
  if (!draft) notify(dir);
}

export function flushWrites(dir: string, owner: object) {
  const draft = drafts.get(dir);
  if (draft?.owner !== owner) return;
  window.clearTimeout(draft.timer);
  drafts.delete(dir);
  void submitWrites(dir, owner, Array.from(draft.changes.values()), draft.base);
}

// A bad reply must not stop the per-file queue or leave the UI showing
// an optimistic value. A failed batch triggers a fresh read in useConfig.
function checkedReply(reply: WriteConfigResult | null, requested: OptionChange[]): WriteConfigResult {
  const unknown = { ok: false, error: "설정 저장 결과를 확인하지 못했습니다. 파일을 다시 읽습니다." };
  if (!reply || reply.ok !== true) {
    return reply?.ok === false && typeof reply.error === "string"
      ? { ok: false, error: reply.error } : unknown;
  }
  for (const items of [reply.applied, reply.rejected]) {
    if (items === undefined) continue;
    if (!Array.isArray(items) || items.some(item =>
      typeof item?.section !== "string" || typeof item.key !== "string" || typeof item.value !== "string"
    )) return unknown;
  }
  if (reply.applied) {
    const reported = new Set([...reply.applied, ...(reply.rejected ?? [])].map(item => item.section + "." + item.key));
    // Explicit lists must account for every key. Extra entries are allowed,
    // e.g. the backend also resets FTInput when the user switches away from XeFG.
    if (requested.some(item => !reported.has(item.section + "." + item.key))) return unknown;
  }
  return reply;
}

// Serialize rapid edits to the same file, including edits from another
// panel. Independent games do not block one another.
async function submitWrites(dir: string, owner: object, changes: OptionChange[], base?: WriteBase) {
  const queue = pending.get(dir) ?? [];
  queue.push({ owner, changes, base });
  pending.set(dir, queue);
  notify(dir);
  if (queue.length > 1) return;
  while (queue.length) {
    const batch = queue[0];
    let result: WriteConfigResult;
    try {
      const expected = preview(batch.base, batch.changes);
      const reply = expected
        ? await writeConfig(dir, batch.changes, expected)
        : await writeConfig(dir, batch.changes);
      result = checkedReply(reply, batch.changes);
    } catch (exc) {
      result = { ok: false, error: String(exc) };
    }
    queue.shift();
    if (!queue.length) pending.delete(dir);
    const refused = result.ok ? result.rejected ?? [] : batch.changes;
    // The newest value may still be waiting for a slider's debounce. Ignore
    // only obsolete rejections, not other failed keys from the same preset.
    const draft = drafts.get(dir);
    const confirmed = result.ok ? result.applied ?? batch.changes.filter(change =>
      !refused.some(r => r.section === change.section && r.key === change.key)) : [];
    if (batch.base && confirmed.length) {
      for (const next of new Set([batch.base, draft?.base, ...queue.map(q => q.base)])) {
        if (next && next.revision === batch.base.revision) acknowledge(next, confirmed);
      }
    }
    const staged = draft?.base?.revision === batch.base?.revision ? draft?.changes : undefined;
    const failures = refused.filter(old => !staged?.has(old.section + "." + old.key) &&
      !queue.some(next => next.base?.revision === batch.base?.revision &&
        next.changes.some(item => item.section === old.section && item.key === old.key)));
    const handled = notify(dir, { batch, result, confirmed, failures });
    if (failures.length && !handled) {
      // A delayed save can finish after the last view of this game closed.
      try {
        toaster.toast({
          title: "설정을 저장하지 못했습니다",
          body: [dir.split("/").filter(Boolean).slice(-2).join("/"), result.error || failures[0].key].join(" · "),
        });
      } catch { /* Decky can close before a background save finishes. */ }
    }
  }
}
