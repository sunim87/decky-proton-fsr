import * as UI from "@decky/ui";
import { Backend } from "./backend";

type PerfStore = {
  msgSettingsGlobal?: { perf_overlay_level?: number };
  SetPerfOverlayLevel(value: number): unknown;
};
type PerfStoreClass = { Get(): PerfStore | undefined };
type ModuleSearch = Partial<Pick<typeof UI, "findModuleExport" | "findModuleChild">>;
type Listener = (level: number, reconnected?: boolean) => void;
type PendingLevel = {store: PerfStore; index: number; from: number; until: number; confirm?: () => void};

// Steam's internal enum is ordered off, 2, 3, 4, 1.
const steamLevels = [0, 4, 1, 2, 3];

export class prefStore {
  private static legacy?: PerfStoreClass;
  private static nextSearch = 0;
  private static listeners = new Set<Listener>();
  private static timer?: number;
  private static lastLevel = -1;
  private static connectedStore?: PerfStore;
  private static deferred?: PendingLevel;
  // At most one superseded request per Steam level, each with its original
  // expiry. A second click can arrive while several earlier writes are in flight.
  // A quick detach/reconnect keeps the same Steam object. Retain its guards
  // without keeping a replaced Steam store (or an old editor callback) alive.
  private static readonly superseded = new WeakMap<PerfStore, Map<number, PendingLevel & { observed?: boolean }>>();
  private static generation = 0;
  private static waiting = false;

  private static findFactory(ui: ModuleSearch = UI): PerfStoreClass | undefined {
    const matches = (value: any) => {
      try {
        return typeof value === "function" && typeof value.prototype?.SetPerfOverlayLevel === "function"
          && typeof value.Get === "function" && this.readLevel(value.Get()) >= 0;
      } catch {
        return false;
      }
    };
    try {
      const factory = ui.findModuleExport?.(matches);
      if (factory) return factory;
    } catch {}
    // On SteamOS 3.10 the performance class can be a scoped variable only.
    // Its first Get() starts the Steam subscription before settings are ready.
    try {
      const factory = (window as any).DFLModules?.findVar?.(matches);
      if (factory) return factory;
    } catch {}
    // Older Decky builds only expose the module, not the individual exports.
    try {
      return ui.findModuleChild?.((mod: any) => {
        if (matches(mod)) return mod;
        if (!mod || typeof mod !== "object" || mod === window) return;
        for (const name of Object.keys(mod)) {
          try {
            const value = mod[name];
            if (matches(value)) return value;
          } catch {}
        }
      });
    } catch {}
  }

  private static sample(search = false): { store?: PerfStore; level: number } {
    let store: PerfStore | undefined;
    try { store = (window as any).SystemPerfStore; } catch {}
    const level = this.readLevel(store);
    if (level >= 0) {
      this.legacy = undefined;
      this.nextSearch = 0;
      return { store, level };
    }
    // Resolve the singleton again on each access. Steam can replace it even
    // when the module that exports its class is unchanged.
    if (this.legacy) {
      try {
        store = this.legacy.Get();
        const current = this.readLevel(store);
        if (current >= 0) return { store, level: current };
      } catch {}
    }
    // A full module scan is expensive. Only the startup and polling paths
    // can request one, never a render, click, or fallback RPC completion.
    if (search && performance.now() >= this.nextSearch) {
      this.nextSearch = performance.now() + (this.nextSearch ? 10000 : 2000);
      this.legacy = this.findFactory();
      return this.sample();
    }
    return { level: -1 };
  }

  public static init() {
    this.cancelDeferred();
    this.legacy = undefined;
    this.nextSearch = 0;
    this.sample(true);
  }

  public static getSteamIndex() {
    return this.sample().level;
  }

  private static readLevel(store?: PerfStore) {
    try {
      if (typeof store?.SetPerfOverlayLevel !== "function") return -1;
      const value = store.msgSettingsGlobal?.perf_overlay_level;
      return value === undefined ? -1 : steamLevels.indexOf(value);
    } catch {
      return -1;
    }
  }

  public static cancelDeferred() {
    this.deferred = undefined;
  }

  public static get awaitingLevel() { return !!this.deferred; }

  public static supersedeDeferred(live: number, source?: PerfStore) {
    // Steam may publish the old choice after the next click or game switch.
    // A matching value only acknowledges a request on the original store.
    const old = this.deferred;
    if (old && (old.index !== live || old.store !== (source ?? this.sample().store))) {
      old.confirm = undefined;
      let guards = this.superseded.get(old.store);
      if (!guards) {
        guards = new Map();
        this.superseded.set(old.store, guards);
      }
      guards.set(old.index, old);
    }
    this.cancelDeferred();
  }

  public static setSteamIndex(index: number, onDeferred?: () => void) {
    const { store, level } = this.sample();
    if (!store || !Number.isInteger(index) || steamLevels[index] === undefined) return false;
    try {
      const result = store.SetPerfOverlayLevel(steamLevels[index]);
      if (result === false) return false;
      this.supersedeDeferred(level, store);
      const observed = this.sample();
      const confirmed = observed.store === store && observed.level === index;
      // A void return may mean either "ignored" or "queued". Keep showing
      // Steam's live value until the requested level is actually observable.
      // Steam may publish an intermediate sample or replace the store
      // during the setter. Neither is an acknowledgement of this request.
      if (!confirmed && index !== level) {
        this.superseded.get(store)?.delete(index);
        this.deferred = {store, index, from:level, until:performance.now()+1500, confirm:onDeferred};
      }
      if (result && typeof (result as PromiseLike<unknown>).then === "function") {
        const pending = this.deferred;
        const cancel = () => {
          if (pending === this.deferred) this.cancelDeferred();
          const guards = this.superseded.get(store);
          if (pending && guards?.get(index) === pending) guards.delete(index);
        };
        void Promise.resolve(result).then(value=>{ if (value===false) cancel(); },cancel);
      }
      if (!confirmed) return false;
      // A confirmed write may be undone by Steam before the next poll.
      // Remember it now so the reversal is visible even at the old level.
      if (store === this.connectedStore) this.lastLevel = index;
      return true;
    } catch {
      return false;
    }
  }

  private static notify(level: number, store?: PerfStore, restoreProfile = false, acknowledged = false) {
    // Steam can replace its performance store between two polls without
    // ever returning an unavailable sample. Treat that as a reconnection.
    const recovered = restoreProfile || (!!store && this.connectedStore !== store);
    // A click or app switch can observe an intermediate value between polls.
    if (!recovered && !acknowledged && this.lastLevel === level && this.connectedStore === store) return;
    this.connectedStore = store;
    this.lastLevel = level;
    this.listeners.forEach(listener => listener(level, recovered));
  }

  private static async poll() {
    const { store, level } = this.sample(true);
    const now = performance.now();
    // Losing the store for one sample does not cancel queued Steam writes.
    // Retain the original deadline and never carry them into a different store.
    const guards = store && this.superseded.get(store);
    if (guards) for (const [index, old] of guards) {
      if ((old.observed && level !== index) || (now > old.until && !(old.observed && this.deferred)))
        guards.delete(index);
    }
    if (this.deferred && now > this.deferred.until) this.cancelDeferred();
    // The original store can return with its queued write still in flight.
    // Only that object should ignore the late reply.
    if (this.deferred && store && store !== this.deferred.store) this.supersedeDeferred(-1);
    if (level >= 0) {
      // Invalidate a fallback still in flight, including when Steam drops
      // out again before the previous request resolves.
      if (this.waiting) {
        this.generation++;
        this.waiting = false;
      }
      const pending = this.deferred;
      const stale = guards?.get(level);
      if (stale) {
        // A newer synchronous selection of this same level is already
        // reflected in lastLevel. Its repeat is not the old reply.
        if (!pending && this.connectedStore === store && this.lastLevel === level) return;
        // Ignore repeats while the newer request is still pending.
        if (pending) {
          stale.observed = true;
          return;
        }
        guards?.delete(level);
      }
      // A click on a newly available store may precede the first poll. Do
      // not reload the old profile over that click before Steam responds.
      if (pending && pending.from === level && this.connectedStore !== store) return;
      const acknowledged = pending?.index === level;
      if (pending && pending.from !== level) {
        // A third level does not rule out a late reply after a game switch.
        this.supersedeDeferred(level, store);
        if (acknowledged) pending.confirm?.();
      }
      this.notify(level, store, !!stale, acknowledged);
      return;
    }
    // Mark the disconnect even when the file fallback is also unavailable.
    // Otherwise the first Steam sample after restart overwrites the profile.
    if (this.connectedStore) this.notify(this.lastLevel);
    if (this.waiting) return;
    this.waiting = true;
    const generation = this.generation;
    try {
      const fallback = await Backend.getSteamIndex();
      if (generation !== this.generation || this.getSteamIndex() >= 0) return;
      if (Number.isInteger(fallback) && fallback >= 0 && fallback < steamLevels.length)
        this.notify(fallback);
    } catch (error) {
      console.error(error);
    } finally {
      if (generation === this.generation) this.waiting = false;
    }
  }

  public static registerOverlayLevelListener(callback: Listener) {
    this.listeners.add(callback);
    if (this.timer !== undefined) return;
    const { store, level } = this.sample();
    this.lastLevel = level;
    this.connectedStore = store;
    this.timer = window.setInterval(() => void this.poll(), 200);
  }

  public static removeOverlayLevelListener(callback: Listener) {
    this.listeners.delete(callback);
    if (this.listeners.size) return;
    this.cancelDeferred();
    window.clearInterval(this.timer);
    this.generation++;
    this.waiting = false;
    this.timer = undefined;
    this.connectedStore = undefined;
    this.legacy = undefined;
  }
}
