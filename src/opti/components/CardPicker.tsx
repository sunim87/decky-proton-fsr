import { ButtonItem, DialogButton, PanelSectionRow, ToggleField } from "@decky/ui";
import { useState } from "react";
import { CARD_GROUPS, cardSummary, isAutoList, pickedCards, toggleCard } from "../config/customTab";
import { optionFor } from "../config/tabs";
import { AUTO, asBool, effectiveValue, labelFor, rawValue } from "../config/values";
import type { ConfigValues, OptionMeta } from "../types";
import { Mono, Notice } from "./Common";
import { labelWithState } from "./OptionControl";

interface Props {
  option: OptionMeta;
  values: ConfigValues;
  onChange: (option: OptionMeta, value: string, menuValues?: ConfigValues) => void;
  disabled?: boolean;
}

/** The boxes of OptiScaler's Custom tab, grouped as in its own menu. */
export function CardPicker({ option, values, onChange, disabled }: Props) {
  const [open, setOpen] = useState(false);
  const raw = rawValue(values, option);
  const { cards, unknown } = pickedCards(option, raw);
  const enabled = optionFor("Menu.CustomTabEnabled", values);
  const change = (value: string) => { if (!disabled) onChange(option, value, values); };
  return (
    <>
      <PanelSectionRow>
        <DialogButton
          onClick={() => setOpen(value => !value)}
          onOKActionDescription={open ? "카드 목록 접기" : "카드 목록 펼치기"}
          {...({ "aria-expanded": open, "data-card-picker": "" } as Record<string, unknown>)}
          style={{
            width: "100%", minWidth: 0, display: "flex", gap: 6, alignItems: "center",
            justifyContent: "space-between", padding: "10px 12px", margin: "2px 0", whiteSpace: "normal",
            fontSize: 14, lineHeight: 1.35, textAlign: "left",
          }}
        >
          <span>{open ? "▾" : "▸"} {labelWithState(option, values)}</span>{" "}
          <span style={{ fontSize: 12, fontWeight: 400, textAlign: "right" }}>{cardSummary(option, raw)}</span>
        </DialogButton>
      </PanelSectionRow>
      {open ? (
        <>
          <PanelSectionRow>
            <div style={{ fontSize: 13, lineHeight: 1.4, padding: "4px 0", opacity: 0.85 }}>{option.description}</div>
          </PanelSectionRow>
          {enabled && !asBool(effectiveValue(values, enabled)) ? (
            <PanelSectionRow>
              <Notice>사용자 탭이 꺼져 있습니다. 선택한 카드는 저장되지만 게임에는 표시되지 않습니다.</Notice>
            </PanelSectionRow>
          ) : null}
          {CARD_GROUPS.map(([title, ids]) => (
            <div key={title} data-card-group={title}>
              <PanelSectionRow>
                <div style={{ fontSize: 13, fontWeight: 600, color: "#a9c9e2", padding: "8px 0 2px" }}>{title}</div>
              </PanelSectionRow>
              {ids.filter(id => option.options?.includes(id)).map(id => (
                <PanelSectionRow key={id}>
                  <ToggleField
                    label={labelFor(option, id)}
                    checked={cards.includes(id)}
                    disabled={disabled}
                    bottomSeparator="standard"
                    onChange={on => change(toggleCard(option, raw, id, on))}
                  />
                </PanelSectionRow>
              ))}
            </div>
          ))}
          {unknown.length ? (
            <PanelSectionRow>
              <Notice>이 버전에서 확인되지 않은 항목은 그대로 유지합니다. <Mono>{unknown.map(id => id === id.trim() ? id : `"${id}"`).join(", ")}</Mono></Notice>
            </PanelSectionRow>
          ) : null}
          {isAutoList(raw) ? null : (
            <PanelSectionRow>
              <ButtonItem layout="below" disabled={disabled} onClick={() => change(AUTO)}>기본 카드로 되돌리기</ButtonItem>
            </PanelSectionRow>
          )}
        </>
      ) : null}
    </>
  );
}
