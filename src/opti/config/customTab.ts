import type { OptionMeta } from "../types";

/** Boxes under the tabs of OptiScaler's own "Boxes to show" picker, in its order (menu_common.cpp). */
export const CARD_GROUPS: [title: string, ids: string[]][] = [
  ["업스케일링", ["upscaler", "sharpness", "upscale_ratio", "output_scaling", "shader_times", "magnifier"]],
  ["프레임 생성", ["fg_selection", "fg_fsrfg", "fg_xefg", "fg_dlssg", "fg_flipmeter", "fg_nvngx", "fg_reprojection", "fg_optifg"]],
  ["지연 시간", ["framerate", "low_latency", "vsync"]],
  ["텍스처", ["mipmap", "anisotropy"]],
  ["호환성", ["init_flags", "fsr_common", "upscaler_inputs", "spoofing", "plugins", "shaders_limits", "barriers", "root_signatures"]],
  ["메뉴", ["menu_scale", "theme", "fps_overlay", "keybinds"]],
  ["게임별 보정 / ASI", ["active_quirks", "loaded_asi_plugins"]],
  ["상태", ["status_system", "status_detected", "status_hooks", "status_init", "logging"]],
];

/** An empty list means that nothing is selected. Only "auto" brings the default cards. */
export const isAutoList = (raw: string) => raw.toLowerCase() === "auto";

// OptiScaler compares whole ids between commas, with case and spaces. An entry
// that it would not match is shown as unknown here as well, never corrected.
const entries = (option: OptionMeta, raw: string) => {
  const list = isAutoList(raw) ? option.default : raw;
  return list ? list.split(",") : [];
};

// OptiScaler drops the spaces around the whole value and reads a lone "auto" as
// the default. A comma beside such an entry keeps it the unknown one it was.
function serialize(list: string[]): string {
  let value = list.join(",");
  if (/^[ \t]/.test(value) || isAutoList(value)) value = "," + value;
  return /[ \t]$/.test(value) ? value + "," : value;
}

/** Selected cards, and entries that this version does not know and ignores. */
export function pickedCards(option: OptionMeta, raw: string) {
  const all = Array.from(new Set(entries(option, raw)));
  const known = option.options ?? [];
  return {
    cards: all.filter(id => known.includes(id)),
    // The official default still names two boxes that its own table no longer
    // has (fg_fsrfg_inputs, fg_sl_inputs). Mention them only in an explicit list.
    unknown: isAutoList(raw) ? [] : all.filter(id => id && !known.includes(id)),
  };
}

/** Add or remove one card. The rest keeps its order, including entries from another build. */
export function toggleCard(option: OptionMeta, raw: string, id: string, on: boolean): string {
  const list = entries(option, raw).filter(item => on || item !== id);
  if (on && !list.includes(id)) {
    const order = option.options ?? [];
    const next = list.findIndex(item => order.indexOf(item) > order.indexOf(id));
    list.splice(next < 0 ? list.length : next, 0, id);
  }
  return serialize(list);
}

export function cardSummary(option: OptionMeta, raw: string): string {
  const { cards } = pickedCards(option, raw);
  if (isAutoList(raw)) return `기본 카드 ${cards.length}개`;
  return cards.length ? `카드 ${cards.length}개 선택` : "선택한 카드 없음";
}
