import { Backend } from "./backend";
import { LocalizationManager } from "../i18n/localization";
import { Settings } from "./settings";
import { Config } from "./config";
import { prefStore } from "./perfStore";

export class PluginManager {
  private static generation = 0;
  private static closing = Promise.resolve(true);
  public static async register() {
    const revision = ++this.generation;
    const current = () => revision === this.generation;
    // A dismount cannot await our cleanup. Reopening must still wait for
    // writes from the old editor before reading settings in the new one.
    await this.closing;
    if (!current()) return;
    Backend.init();
    await Config.init(current);
    if (!current()) return;
    await prefStore.init();
    if (!current()) return;
    await Settings.init(current);
    if (!current()) return;
    await LocalizationManager.init();
    if (!current()) return;
    await Backend.reloadConfig();
    if (!current()) return;
    if (!await Backend.applyConfigs(Settings.toMangoConfigs()) && current())
      throw Error("오버레이 설정 확인 필요");
  }

  public static unregister() {
    ++this.generation;
    Backend.cancel();
    Settings.unregister();
    this.closing = Backend.finish();
    return this.closing;
  }
}
