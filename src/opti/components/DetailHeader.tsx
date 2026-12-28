import { DialogButton, Focusable } from "@decky/ui";
import { PinButton } from "./GamePins";
import { Icon } from "../../components";
import { useState } from "react";
import type { ReactNode } from "react";

/** Keep the title and both controls readable, with badges wrapping inside. */
export function DetailHeader({
  title,
  gamePath,
  badges,
  onBack,
  action,
}: {
  title: string;
  gamePath?: string;
  badges?: ReactNode;
  onBack?: () => void;
  action?: ReactNode;
}) {
  return (
    <Focusable
      flow-children="horizontal"
      style={{
        display: "flex",
        alignItems: "center",
        gap: "10px",
        padding: "8px 12px",
        margin:"8px 16px 4px",
        borderRadius:10,
        background: "#1b2c3c",
        border: "1px solid #ffffff15",
        flexShrink: 0,
        minHeight: "30px",
      }}
    >
      {/* A DialogButton, not a bare <button>: only Steam's own buttons are
          reachable with the D-pad, and a back action nothing can focus is a
          back action a controller does not have. */}
      {onBack ? (
        <DialogButton
          onClick={onBack}
          onOKActionDescription="게임 목록으로 돌아가기"
          {...({ "data-back": "games" } as Record<string, string>)}
          style={{
            width: "auto",
            minWidth: 0,
            flexShrink: 0,
            fontSize: "13px",
            padding: "7px 11px",
            whiteSpace: "nowrap",
          }}
        >
          ‹ 뒤로
        </DialogButton>
      ) : null}
      <span className="tile"><Icon name="pad" size={21}/></span>
      <div style={{ display: "flex", alignItems: "center", flex: "1 1 auto", minWidth: 0, gap: "3px 10px", flexWrap: "wrap" }}>
        <span
          translate="no" title={title}
          style={{
            fontSize: "16px", fontWeight: 650, lineHeight: 1.3, minWidth: 0,
            whiteSpace: "normal", overflowWrap: "anywhere", maxWidth: "100%",
          }}
        >
          {title}
        </span>
        {badges ? <span style={{ display: "flex", rowGap: 3, flexWrap: "wrap", minWidth: 0 }}>{badges}</span> : null}
      </div>
      {gamePath ? <PinButton path={gamePath} /> : null}
      {action}
    </Focusable>
  );
}

/**
 * The Basic/Advanced switch, as a two-state toggle rather than a label.
 *
 * It used to be a bare `<button>` printing whichever mode was current, which
 * left it both unreachable with the D-pad — Steam only routes gamepad focus to
 * its own focusable components — and mute about there being another mode at
 * all. Both halves are drawn, so the one that is not lit is the offer, and
 * activating it moves to that one.
 */
export function ModeSwitch({
  advanced,
  onChange,
}: {
  advanced: boolean;
  onChange: (advanced: boolean) => void;
}) {
  const [focused, setFocused] = useState(false);

  const segment = (label: string, on: boolean) => (
    <span
      style={{
        padding: "4px 10px",
        borderRadius: "8px",
        // Focus paints the button light and its text dark, so the lit segment
        // has to invert with it or it turns into a light block on light.
        background: on ? (focused ? "#102536" : "#61e4d5") : "transparent",
        color: on ? (focused ? "#ffffff" : "#06121d") : "inherit",
        opacity: on ? 1 : 0.75,
        fontWeight: on ? 700 : 500,
      }}
    >
      {label}
    </span>
  );

  return (
    <DialogButton
      onClick={() => onChange(!advanced)}
      onOKActionDescription={advanced ? "기본 설정 보기" : "모든 옵션 보기"}
      // Neither the focus handlers nor the harness marker are declared props:
      // Steam's button forwards what it does not recognise to the element it
      // renders, so both go through one cast rather than by widening its type.
      {...({
        onFocus: () => setFocused(true),
        onBlur: () => setFocused(false),
        "data-mode-switch": advanced ? "advanced" : "basic",
      } as Record<string, unknown>)}
      style={{
        width: "auto",
        minWidth: 0,
        flexShrink: 0,
        display: "flex",
        alignItems: "center",
        gap: "2px",
        borderRadius: "10px",
        fontSize: "13px",
        padding: "3px",
        whiteSpace: "nowrap",
      }}
    >
      {segment("기본", !advanced)}
      {segment("고급", advanced)}
    </DialogButton>
  );
}
