import { localizeMap, localizeStrEnum } from "./localizeMap";

export class LocalizationManager {
  private static language: keyof typeof localizeMap = "ko";

  public static async init() {
    this.language = "ko";
  }

  public static getString(defaultString: localizeStrEnum) {
    const str =
      (localizeMap[this.language]?.strings as any)?.[defaultString] ??
      (localizeMap["en"]?.strings as any)?.[defaultString] ??
      defaultString;
    return str;
  }
}
