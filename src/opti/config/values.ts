import type { ConfigValues, OptionMeta } from "../types";
import { isAutoList } from "./customTab";
import { valueLabel } from "./koValues";
import { curatedLabel } from "./labels";
import { optionFor } from "./tabs";
import { t } from "../../locale";

export const AUTO = "auto";

/** The raw INI value for an option, or "auto" when unset. */
export function rawValue(values: ConfigValues, option: OptionMeta): string {
  return values[option.section]?.[option.key] ?? AUTO;
}

export function isAuto(value: string): boolean {
  return !value || value.toLowerCase() === AUTO;
}

// The backend accepts decimal and hex indices for both FFX provider lists.
// Match the dropdown's decimal IDs without rewriting a hand-edited INI.
export function providerIndex(value: string): string {
  const text = value.trim();
  if (!/^[+-]?(?:0x[0-9a-f]+|\d+)$/i.test(text)) return value;
  const number = Number.parseInt(text, /x/i.test(text) ? 16 : 10);
  return Number.isSafeInteger(number) && number >= 0 ? String(number) : value;
}

/**
 * What OptiScaler will actually use. "auto" resolves to the default documented
 * in the shipped INI, so toggles show the real behaviour rather than a blank.
 */
export function effectiveValue(values: ConfigValues, option: OptionMeta): string {
  const raw = rawValue(values, option);
  if (usesDefault(option, raw)) {
    // The FPS overlay inherits the current menu scale, including its default.
    if (option.section === "Menu" && option.key === "FpsScale") {
      const scale = optionFor("Menu.Scale", values);
      if (scale) return effectiveValue(values, scale);
    }
    return option.default;
  }
  if (option.section === "FSR" && (option.key === "UpscalerIndex" || option.key === "FGIndex"))
    return providerIndex(raw);
  return raw;
}

/** Whether OptiScaler's default applies. An empty list is a choice of its own. */
function usesDefault(option: OptionMeta, raw: string): boolean {
  return option.type === "list" ? isAutoList(raw) : isAuto(raw);
}

export function asBool(value: string): boolean {
  return value.toLowerCase() === "true" || value === "1";
}

export function asNumber(value: string, fallback = 0): number {
  const parsed = /^[+-]?0x[0-9a-f]+$/i.test(value.trim())
    ? Number.parseInt(value, 16) : Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/** True when the user has set this option to something explicit. */
export function isOverridden(values: ConfigValues, option: OptionMeta): boolean {
  return !usesDefault(option, rawValue(values, option));
}

export function optionId(option: OptionMeta): string {
  return `${option.section}.${option.key}`;
}

export function labelFor(option: OptionMeta, value: string): string {
  if (isAuto(value)) return t("자동");
  const curated = curatedLabel(optionId(option), value);
  if (curated !== undefined) return t(curated);
  const labels = option.optionLabels;
  return valueLabel(labels && Object.prototype.hasOwnProperty.call(labels, value) ? labels[value] : value);
}

/** Count of explicitly-set options within a set of sections. */
export function countOverrides(values: ConfigValues, options: OptionMeta[]): number {
  return options.filter((option) => isOverridden(values, option)).length;
}
