import { DropdownItem, SliderField, TextField, ToggleField } from "@decky/ui";
import { useLayoutEffect, useRef, useState } from "react";
import type { ConfigValues, OptionMeta } from "../types";
import { cardSummary } from "../config/customTab";
import { fp8Conflict } from "../config/tabs";
import {
  AUTO,
  asBool,
  asNumber,
  effectiveValue,
  isAuto,
  isOverridden,
  labelFor,
  rawValue,
} from "../config/values";

interface Props {
  option: OptionMeta;
  values: ConfigValues;
  onChange: (option: OptionMeta, value: string, menuValues?: ConfigValues) => void;
  disabled?: boolean;
  finishDraft?: boolean;
}

/** Marks options the user has explicitly set, so overrides are easy to spot. */
export function labelWithState(option: OptionMeta, values: ConfigValues) {
  return isOverridden(values, option) ? `${option.label} •` : option.label;
}

// Some defaults describe a runtime decision, not a literal value.
const DEFAULT_HINTS = new Map([
  ["true when the game sends no reactive mask, false otherwise", "리액티브 마스크가 없으면 켜짐"],
  ["whole screen", "전체 화면"],
  ["when OptiScaler is nvngx.dll false otherwise true", "nvngx.dll로 로드하면 꺼짐, 그 외에는 켜짐"],
  ["Hack-Regular bundled with OptiScaler", "OptiScaler에 포함된 Hack-Regular"],
  ["using the same scale as menu", "메뉴와 같은 배율"],
  ["32.0.15.9155 (For Nvidia)", "NVIDIA의 경우 32.0.15.9155"],
  ["OptiScaler.log in current folder", "현재 폴더의 OptiScaler.log"],
  ["DLSS value", "DLSS 설정 따름"],
  ["none selected", "지정 안 함"],
  ["off", "꺼짐"],
  ["all", "전체"],
]);

export function autoLabel(option: OptionMeta) {
  const value = option.default;
  if (option.type === "list") return `자동 (${cardSummary(option, AUTO)})`;
  if (isAuto(value)) return "자동";
  const hint = option.section === "Plugins" && option.key === "Path"
    ? "OptiScaler의 plugins 폴더"
    : DEFAULT_HINTS.get(value) ?? labelFor(option, value);
  return `자동 (${hint})`;
}

export function OptionControl({ option, values, onChange, disabled, finishDraft }: Props) {
  const raw = rawValue(values, option);
  const effective = effectiveValue(values, option);
  const label = labelWithState(option, values);
  // A toggle would display false for an automatic, game-dependent decision.
  const conditional = option.type === "bool" && !["true", "false"].includes(option.default);
  const dropdown = conditional || option.type === "enum";
  const description = isAuto(raw) && (!dropdown || conditional)
    ? `${option.description} · ${autoLabel(option)}`
    : option.description;

  if (option.type === "bool" && !conditional) {
    return (
      <ToggleField
        label={label}
        description={description}
        checked={asBool(effective)}
        disabled={disabled}
        bottomSeparator="standard"
        onChange={(checked) => { if (!disabled) onChange(option, checked ? "true" : "false"); }}
      />
    );
  }

  if (dropdown) {
    const limited = option.section === "FrameGen" && option.key === "FTInput" &&
      values.FrameGen?.FGOutput?.toLowerCase() !== "xefg";
    const restricted = option.options?.some(value => fp8Conflict(values, option, value));
    const choices = conditional
      ? [AUTO, "true", "false"]
      : [AUTO, ...(option.options ?? []).filter(value =>
          (!limited || value !== "2") && !fp8Conflict(values, option, value))];
    // A hand-edited file may already contain the XeFG-only value on another output.
    const incompatible = limited && raw === "2";
    // OptiScaler's ini is case-insensitive and hand-edited files show it, so
    // the value is matched to a choice rather than compared to one. A value
    // that matches nothing keeps an option of its own: Steam's dropdown shows
    // the option whose data equals selectedOption and has nothing to fall back
    // on, so without this the control silently displays the wrong setting.
    const normalized = isAuto(raw) ? AUTO
      : conditional && raw === "1" ? "true"
      : conditional && raw === "0" ? "false"
      : effective.toLowerCase();
    const selected =
      choices.find((choice) => choice.toLowerCase() === normalized) ?? (incompatible ? "unavailable" : raw);
    const known = choices.includes(selected);
    return (
      <DropdownItem
        key={selected + (limited || restricted ? "-limited" : "")}
        label={label}
        description={restricted ? "INT8 제한 상태에서는 FP8을 선택할 수 없습니다. GPU 지원 설정 또는 모델을 먼저 자동으로 바꾸세요." : description}
        disabled={disabled}
        bottomSeparator="standard"
        rgOptions={(known ? choices : [...choices, selected]).map((choice) => ({
          data: choice,
          label:
            incompatible && choice === "unavailable"
              ? "저장된 값 2 · XeFG 전용"
              : choice === AUTO
              ? conditional ? "자동" : autoLabel(option)
              : labelFor(option, choice),
        }))}
        selectedOption={selected}
        onChange={(picked) => {
          if (disabled || (incompatible && picked.data === "unavailable") || fp8Conflict(values, option, String(picked.data))) return;
          onChange(option, String(picked.data), values);
        }}
      />
    );
  }

  if (
    (option.type === "int" || option.type === "float") &&
    option.min !== undefined &&
    option.max !== undefined
  ) {
    const step = option.type === "float" ? (option.max - option.min) / 100 : 1;
    // A hundred intervals can require two more decimal places than the
    // endpoints. CAS depth bias needs 0.00025 increments for a D-pad press.
    const places = (n: number) => String(n).split(".")[1]?.length ?? 0;
    const digits = Math.max(3, 2 + places(option.min), 2 + places(option.max));
    // "Off" or "none selected" has no numeric reading. Start adjustments
    // at neutral so the first D-pad step cannot jump to a -14.7 LOD bias.
    const inactive = isAuto(raw) && !Number.isFinite(Number(effective));
    return (
      <SliderField
        label={label}
        description={description}
        disabled={disabled}
        bottomSeparator="standard"
        value={inactive ? Math.min(option.max, Math.max(option.min, 0)) : asNumber(effective, option.min)}
        min={option.min}
        max={option.max}
        step={step}
        showValue={!inactive}
        editableValue
        validValues="range"
        onChange={(value) => {
          if (!disabled) onChange(option, option.type === "int" ? String(Math.round(value)) : value.toFixed(digits));
        }}
      />
    );
  }

  return <TextOption option={option} raw={raw} label={label} description={description}
                     disabled={disabled} finishDraft={finishDraft} onChange={onChange} />;
}

interface TextProps {
  option: OptionMeta;
  raw: string;
  label: string;
  description: string;
  disabled?: boolean;
  finishDraft?: boolean;
  onChange: (option: OptionMeta, value: string) => void;
}

/** Free-text and unbounded numeric options commit on blur, not per keystroke. */
function TextOption({ option, raw, label, description, disabled, finishDraft, onChange }: TextProps) {
  const [draft, setDraft] = useState(raw);

  // Decky's shoulder buttons can remove a focused field without firing
  // blur. Consume each edit once, keeping the original option and owner.
  const pending = useRef<((leaving: boolean) => void) | null>(null);
  const locked = useRef(disabled);
  const flush = (leaving: boolean) => {
    if (locked.current) return;
    const save = pending.current;
    pending.current = null;
    save?.(leaving);
  };
  useLayoutEffect(() => {
    pending.current = null;
    setDraft(raw);
  }, [raw, option.section, option.key, onChange]);
  // A slow slider save may disable this field after typing but before blur.
  // Hand the existing draft to the same file queue, without accepting new
  // input. A replacement, reconciliation or failed read still blocks it.
  useLayoutEffect(() => { locked.current = disabled && !finishDraft; }, [disabled, finishDraft]);
  // A game start, stop or folder change can replace useConfig's owner
  // without unmounting the tab. Commit through the previous owner before
  // its layout is replaced. Explicit reloads invalidate that owner first.
  useLayoutEffect(() => () => flush(true), [onChange]);

  const commit = (text: string, leaving: boolean) => {
    let value = text.trim() || AUTO;
    if (disabled || value === raw) {
      if (!leaving) setDraft(raw);
      return;
    }
    if (option.type === "int" || option.type === "float" || option.type === "keycode") {
      if (isAuto(value)) value = AUTO;
      const numeric = Number(value);
      const syntax = option.type === "float"
        ? /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/
        : /^(?:[+-]?\d+|0[xX][\da-fA-F]+)$/;
      if (value !== AUTO && (!syntax.test(value) || !Number.isFinite(numeric)
          || (option.type === "keycode" && numeric !== -1 && (numeric < 1 || numeric > 0xfe))
          || (option.type === "int" && (numeric < -(2 ** 31) || numeric > 2 ** 32 - 1))
          || (option.min !== undefined && numeric < option.min)
          || (option.max !== undefined && numeric > option.max))) {
        if (!leaving) setDraft(raw);
        return;
      }
    }
    if (!leaving) setDraft(value);
    if (value !== raw) onChange(option, value);
  };

  return (
    <TextField
      label={label}
      description={description}
      disabled={disabled}
      value={draft}
      onChange={(event) => {
        if (disabled) return;
        const text = event.target.value;
        setDraft(text);
        pending.current = leaving => commit(text, leaving);
      }}
      onBlur={() => flush(false)}
    />
  );
}
