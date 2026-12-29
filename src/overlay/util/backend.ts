import { call } from "@decky/api";

export class Backend {
  private static pending = new Map<number, number>();
  private static applying = new Map<number, Promise<void>>();
  private static upload: Promise<void> = Promise.resolve();
  private static saveQueue: Promise<void> = Promise.resolve();
  private static saving: Promise<boolean> = Promise.resolve(true);
  private static latest?: unknown;
  private static generation = 0;
  private static saveSession = 0;
  private static interrupted = new Map<number, string>();
  private static interruptedSave = false;
  private static rejectedSave = false;
  private static editor?: string;
  private static sequence = 0;
  private static verifying = new Set<number>();
  private static uncertainSave = false;
  private static uncertainLevels = new Set<number>();

  public static get saveRejected() { return this.rejectedSave || !!this.uncertainLevels.size; }
  public static get checkingSave() { return !!this.verifying.size; }

  public static init() {
    this.saveSession++;
    this.cancel();
    this.editor = undefined;
    this.uncertainSave = false;
    this.latest = undefined;
    this.saveQueue = Promise.resolve();
    this.saving = Promise.resolve(true);
  }

  public static cancel() {
    this.generation++;
    this.pending.forEach(id => window.clearTimeout(id));
    this.pending.clear();
    this.verifying.clear();
    this.uncertainLevels.clear();
    this.interrupted.clear();
    this.interruptedSave = false;
    this.rejectedSave = false;
  }

  // A successful status read is the signal that Decky is reachable again.
  // Retry transport failures only. A validation or file conflict needs user input.
  public static retryInterrupted() {
    if (this.interruptedSave && this.latest !== undefined) void this.setSettings(this.latest);
    for (const [index, body] of this.interrupted) this.applyConfig(index, body);
  }

  public static retryLevels(configs: string[]) {
    for (const index of this.uncertainLevels) this.applyConfig(index, configs[index]);
  }

  public static async flush() {
    const session = this.saveSession;
    while (session === this.saveSession) {
      const latest = this.saving;
      const result = await latest;
      if (latest === this.saving && session === this.saveSession) return result;
    }
    return false;
  }

  public static async finish() {
    const generation = this.generation;
    await Promise.all([this.upload, ...this.applying.values()]);
    const last = this.saving;
    const ok = await last;
    // A transient failure must not silently discard the last editor value
    // when the panel shuts down. Retry only the most recent snapshot once.
    if (generation === this.generation && !ok && !this.uncertainSave && this.latest !== undefined && this.saving === last)
      await this.setSettings(this.latest);
    // A second dismount or a failed startup must not write a closed editor's
    // final snapshot into a replacement backend.
    if (generation === this.generation) {
      this.latest = undefined;
      this.interruptedSave = false;
      this.rejectedSave = false;
    }
    return this.saving;
  }

  // A disconnected Decky session can leave a read unresolved. Release the
  // polling gate without assuming that a timed-out write did or didn't run.
  public static async read<T>(method: "get_steamIndex" | "get_steamChannel" | "get_settings" | "overlay_status" | "ReloadConfigPath" | "overlay_verify", ...args: unknown[]) {
    let timer: number | undefined;
    try {
      return await Promise.race([
        call<unknown[], T>(method, ...args),
        new Promise<never>((_, reject) => {
          timer = window.setTimeout(() => reject(new Error(method + " 응답 시간 초과")), 5000);
        }),
      ]);
    } finally {
      window.clearTimeout(timer);
    }
  }

  // A missing reply is not a rejection. Return control to the panel so it
  // can query the real service state instead of replaying a toggle.
  private static async acknowledgement(request: Promise<boolean>) {
    let timer: number | undefined;
    try {
      return await Promise.race([
        request,
        new Promise<undefined>(resolve => {
          timer = window.setTimeout(() => resolve(undefined), 8000);
        }),
      ]);
    } finally {
      window.clearTimeout(timer);
    }
  }

  public static enableOverlay(on: boolean) {
    return this.acknowledgement(call<[boolean], boolean>("overlay_enable", on));
  }

  public static followOverlay(level: number, start: boolean) {
    return this.acknowledgement(call<[number, boolean], boolean>("overlay_follow", level, start));
  }

  public static getSteamIndex() { return this.read<number>("get_steamIndex"); }
  public static reloadConfig() { return this.read<boolean>("ReloadConfigPath"); }

  private static async write(target: "settings" | "all" | number, value: unknown) {
    const seq = ++this.sequence;
    const ticket = this.editor ? [this.editor,seq] : null;
    const generation = this.generation;
    const delayed = window.setTimeout(()=>{
      if (generation === this.generation) this.verifying.add(seq);
    }, 2000);
    try {
      const result = await this.acknowledgement(
        target === "settings" ? call<unknown[], boolean>("set_settings", value, ticket) :
        target === "all" ? call<unknown[], boolean>("SetOverwriteConfigs", value, ticket) :
        call<unknown[], boolean>("SetOverwriteConfig", target, value, ticket)
      );
      if (result !== undefined) return result;
      // Verify the actual value and fence a late delivery without resending.
      if (ticket && await this.read<boolean>("overlay_verify",target,ticket,value).catch(()=>false)) return true;
      return undefined;
    } finally {
      window.clearTimeout(delayed);
      this.verifying.delete(seq);
    }
  }

  public static applyConfig(index: number, config: string) {
    const generation = this.generation;
    this.interrupted.delete(index);
    this.uncertainLevels.delete(index);
    window.clearTimeout(this.pending.get(index));
    this.pending.set(index, window.setTimeout(() => {
      this.pending.delete(index);
      // Preserve ordering for one level without blocking other levels.
      const previous = this.applying.get(index) ?? Promise.resolve();
      const update = previous.then(async () => {
        if (generation !== this.generation || this.pending.has(index)) return;
        const accepted = await this.write(index,config);
        if (accepted === undefined && generation === this.generation &&
            !this.pending.has(index) && this.applying.get(index) === update) this.uncertainLevels.add(index);
      }).catch(error => {
        if (generation === this.generation && !this.pending.has(index) && this.applying.get(index) === update)
          this.interrupted.set(index, config);
        console.error(error);
      });
      this.applying.set(index, update);
      void update.then(() => {
        if (this.applying.get(index) === update) this.applying.delete(index);
      });
    }, 200));
  }

  public static async applyConfigs(configs: string[]) {
    const generation = this.generation;
    await Promise.all(this.applying.values());
    if (this.generation !== generation) return false;
    const result = this.uploadConfigs(generation, configs);
    // A late batch can otherwise replace every level of the next session.
    this.upload = result.then(() => {}, () => {});
    return await result && generation === this.generation;
  }

  private static async uploadConfigs(generation: number, configs: string[]) {
    const uploaded=await this.write("all",configs);
    if (uploaded) return true;
    if (uploaded === undefined) return false;
    if (generation !== this.generation) return false;
    // An invalid imported level must remain editable. Only retry the other
    // levels when the backend explicitly identifies a preset validation error.
    const status = await this.read<{enabled:boolean; conflict:boolean; invalidLevels?:number[]}>("overlay_status");
    const invalid = status.invalidLevels;
    if (!status.enabled || status.conflict || !invalid?.length) return false;
    for (const [index, body] of configs.entries()) {
      if (generation !== this.generation) return false;
      if (!invalid.includes(index) && !await this.write(index,body))
        return false;
    }
    return true;
  }

  public static async getSettings() {
    const session = this.saveSession;
    const data = await this.read<any>("get_settings", true);
    if (!Array.isArray(data)) return data;
    if (session === this.saveSession) this.editor = data[0];
    return data[1];
  }

  public static setSettings(settings: unknown) {
    this.latest = settings;
    this.uncertainSave = false;
    this.interruptedSave = false;
    this.rejectedSave = false;
    const generation = this.generation;
    const session = this.saveSession;
    const save = async () => {
      // cancel() still flushes the closing editor. Only init() replaces it.
      if (session !== this.saveSession) return false;
      // Do not report a skipped snapshot as a successful profile reset.
      if (this.latest !== settings) return { replacement: this.saving };
      try {
        const saved = await this.write("settings",settings);
        if (session === this.saveSession && this.latest === settings) this.uncertainSave = saved === undefined;
        // A rejected write can be retried explicitly. Never offer a stale
        // snapshot after another edit, a reconnect or a successful rollback.
        if (this.latest === settings && generation === this.generation) this.rejectedSave = saved !== true;
        return saved === true && session === this.saveSession;
      } catch (error) {
        if (this.latest === settings && generation === this.generation) this.interruptedSave = true;
        console.error(error);
        return false;
      }
    };
    // Only serialize the RPCs. A skipped caller can then await its successor
    // without making that successor wait for the skipped caller.
    const queued = this.saveQueue.then(save, save);
    this.saveQueue = queued.then(() => {}, () => {});
    this.saving = queued.then(result => typeof result === "boolean" ? result : result.replacement);
    return this.saving;
  }
}
