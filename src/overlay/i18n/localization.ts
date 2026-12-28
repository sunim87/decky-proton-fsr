import { language } from "../../locale/language";
import { localizeMap, localizeStrEnum } from "./localizeMap";

// MangoHud tokens remain the storage values in both Steam configuration tables.
// Only their dropdown labels change when the plugin language changes.
const optionKeys: Record<string, localizeStrEnum> = {
  "top-left": localizeStrEnum.POSITION_TOP_LEFT,
  "top-center": localizeStrEnum.POSITION_TOP_CENTER,
  "top-right": localizeStrEnum.POSITION_TOP_RIGHT,
  "middle-left": localizeStrEnum.POSITION_MIDDLE_LEFT,
  "middle-right": localizeStrEnum.POSITION_MIDDLE_RIGHT,
  "bottom-left": localizeStrEnum.POSITION_BOTTOM_LEFT,
  "bottom-center": localizeStrEnum.POSITION_BOTTOM_CENTER,
  "bottom-right": localizeStrEnum.POSITION_BOTTOM_RIGHT,
  late: localizeStrEnum.FPS_METHOD_LATE,
  early: localizeStrEnum.FPS_METHOD_EARLY,
  avg: localizeStrEnum.FPS_METRIC_AVG,
  "0.01": localizeStrEnum.FPS_METRIC_LOW,
  "avg,0.01": localizeStrEnum.FPS_METRIC_BOTH,
};

export class LocalizationManager {
  public static optionLabel(value: string): string {
    const key = Object.prototype.hasOwnProperty.call(optionKeys, value) ? optionKeys[value] : undefined;
    return key ? this.getString(key) : value;
  }

  public static async init() {
    // Read the active language on every render, including live changes.
  }

  public static getString(defaultString: localizeStrEnum) {
    const str =
      (localizeMap[language()]?.strings as any)?.[defaultString] ??
      (localizeMap["en"]?.strings as any)?.[defaultString] ??
      defaultString;
    return str;
  }
}
