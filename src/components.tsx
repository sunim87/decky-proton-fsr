import { ConfirmModal, DialogButton, Focusable, showModal } from "@decky/ui";
import type { ReactNode } from "react";
import { css } from "./theme";
import { ConfirmationBody } from "./CommandText";

const paths = {
  mark: "M3 7.5 12 3l9 4.5-9 4.4-9-4.4ZM3 12l9 4.4 9-4.4M3 16.5 12 21l9-4.5",
  tune: "M3 6h4m4 0h10M3 12h10m4 0h4M3 18h4m4 0h10M7 4v4m10 2v4M7 16v4",
  pad: "M7 6h10q3 0 4 4l1 6q0 5-4 2l-3-3H9l-3 3q-4 3-4-2l1-6q1-4 4-4ZM6 11h4m-2-2v4m7-2h.2M18 9h.2",
  box: "M3 7 12 2l9 5v10l-9 5-9-5ZM3 7l9 5 9-5m-9 5v10M7 5l9 5",
  right: "m9 5 7 7-7 7",
  down: "m5 9 7 7 7-7",
  up: "m5 15 7-7 7 7",
  terminal: "m4 5 6 7-6 7m9 0h7",
  apply: "m4 12 5 5L20 6",
  copy: "M10 9h10v12H10zM14 6V3H4v12h3",
  refresh: "M20 10a8.2 8.2 0 1 0-.6 6M20 4v6h-6",
  restore: "M4 4v6h6M4 10a8 8 0 1 1 1 7",
  spark: "M2 7h8M2 12h5M2 17h8M16 3l-5 10h5l-1 8 7-11h-6z",
  trash: "M3 6h18M6 6l1 15h10l1-15M9 6V3h6v3m-5 4v7m4-7v7",
  get: "M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5",
  eye: "M2 12q10-15 20 0Q12 27 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  plus: "M4 12h16M12 4v16",
  check: "M8 12l3 3 5-6M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0",
};
export function Icon({ name, size = 17 }: { name: keyof typeof paths; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.85"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}
export function Btn({
  children,
  onClick,
  disabled,
  pending,
  expanded,
  pressed,
  ariaLabel,
  cls = "",
}: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  pending?: boolean;
  expanded?: boolean;
  pressed?: boolean;
  ariaLabel?: string;
  cls?: string;
}) {
  return (
    <DialogButton
      className={"b hiddenFocus " + cls}
      disabled={disabled}
      aria-disabled={pending || undefined}
      aria-label={ariaLabel}
      aria-expanded={expanded}
      aria-pressed={pressed}
      onClick={() => {
        if (!disabled && !pending) onClick();
      }}
    >
      {children}
    </DialogButton>
  );
}
export function Row({ children, cls = "" }: { children: ReactNode; cls?: string }) {
  return (
    <Focusable className={"h " + cls} flow-children="horizontal">
      {children}
    </Focusable>
  );
}
export function Toggle({
  label,
  checked,
  change,
  icon,
  sub,
  disabled,
  cls = "",
}: {
  label: ReactNode;
  disabled?: boolean;
  checked: boolean;
  change: (v: boolean) => void;
  icon?: keyof typeof paths;
  sub?: ReactNode;
  cls?: string;
}) {
  return (
    <Btn cls={"line " + cls} disabled={disabled} pressed={checked} onClick={() => change(!checked)}>
      {icon && <Icon name={icon} />}
      <span className="grow">
        {label}
        {sub && <span className="detail">{sub}</span>}
      </span>
      <span aria-hidden="true" className={"sw" + (checked ? " on" : "")} />
    </Btn>
  );
}
// Steam can dispatch a second OK before the new modal receives focus.
let activeModal: symbol | undefined;
function showOnce(body: ReactNode) {
  if (activeModal) return;
  const token = activeModal = Symbol();
  const release = () => { if (activeModal === token) activeModal = undefined; };
  try {
    const modal = showModal(body, undefined, {fnOnClose:release});
    modal.ClosedPromise?.then(release, release);
    return modal;
  } catch (error) {
    release();
    throw error;
  }
}

export function Select({
  label,
  value,
  options,
  descriptions,
  change,
}: {
  label: string;
  value: string;
  options: Record<string, string>;
  descriptions?: Record<string, string>;
  change: (v: string) => void;
}) {
  function open() {
    let chosen = false;
    const modal = showOnce(
      <ConfirmModal bAlertDialog strTitle={label} strOKButtonText="닫기">
        <div className="dfsr">
          <style>{css}</style>
          <div className="stack">
            {Object.entries(options).map(([v, text]) => (
              <Btn
                key={v}
                cls={v === value ? "active" : ""}
                onClick={() => {
                  if (chosen || !modal) return;
                  chosen = true;
                  try { change(v); } finally { modal.Close(); }
                }}
              >
                {descriptions ? (
                  <span className="grow modelChoice">
                    <span>{text}</span>
                    <span className="detail">{descriptions[v]}</span>
                  </span>
                ) : (
                  <span className="grow">{text}</span>
                )}
                {v === value && <Icon name="apply" />}
              </Btn>
            ))}
          </div>
        </div>
      </ConfirmModal>,
    );
  }
  return (
    <Btn cls="line" onClick={open}>
      <span className="grow">{label}</span>
      <span className="key">{options[value]}</span>
      <Icon name="right" size={14} />
    </Btn>
  );
}
export function ask(title: string, body: ReactNode, ok: string, action: () => void, danger = false) {
  let confirmed = false;
  showOnce(
    <ConfirmModal
      strTitle={title}
      strOKButtonText={ok}
      strCancelButtonText="취소"
      bDestructiveWarning={danger}
      onOK={() => { if (!confirmed) { confirmed = true; action(); } }}
    >
      <ConfirmationBody>
        <style>{css}</style>
        {body}
      </ConfirmationBody>
    </ConfirmModal>,
  );
}
