import { t } from "../../locale";
import { Field, Focusable, PanelSectionRow } from "@decky/ui";
import { toaster } from "../../locale/toast";
import type { ReactNode } from "react";
import type { AutoPlan, InstallInfo } from "../types";

/** Translate the prompt first, then insert names exactly as entered. */
export function NamedPrompt({ message, values }: {message: string; values: Array<string | number>}) {
  return <span translate="no">{t(message).replace(/\{(\d+)\}/g, (_, index) => String(values[Number(index)]))}</span>;
}

export function installWarning(install: InstallInfo) {
  return [
    install.ini_invalid ? "INI 읽기 오류" : install.ini_present === false ? "INI 누락" : null,
    install.extra_proxies?.length ? "DLL 중복" : null,
  ].filter(Boolean).join(" · ");
}

export function notifyPreservedFiles(game: string, folder: unknown) {
  if (typeof folder === "string" && folder) {
    toaster.toast({ title: "외부에서 변경된 파일 보관", body: game + t(" · 설치 폴더 안의 ") + folder });
  }
}

export function blockedPlanTitle(kind: AutoPlan["blocked_kind"]) {
  switch (kind) {
    case "path": return "설치 위치 확인 필요";
    case "settings": return "설정 파일 확인 필요";
    case "selection": return "위키 항목 확인 필요";
    default: return "위키 자동 설치 미지원";
  }
}

type NoticeTone = "info" | "warn" | "error" | "success";

const TONE_COLORS: Record<NoticeTone, string> = {
  info: "#7fd9f7",
  warn: "#e8a33d",
  error: "#e05c5c",
  success: "#61e4d5",
};

export function Notice({
  tone = "info",
  title,
  children,
}: {
  tone?: NoticeTone;
  title?: ReactNode;
  children?: ReactNode;
}) {
  // Focusable, not a plain div: the Steam UI only scrolls to follow the focused
  // element, so a notice sitting after the last control on a page is otherwise
  // unreachable with the D-pad and the page appears to stop scrolling there.
  return (
    <Focusable
      focusWithinClassName="gpfocuswithin"
      style={{
        borderLeft: `3px solid ${TONE_COLORS[tone]}`,
        background: "#101d29",
        padding: "10px 12px",
        margin: "6px 0",
        borderRadius: "9px",
        overflowWrap: "anywhere",
        width: "100%",
        boxSizing: "border-box",
        fontSize: "13px",
        lineHeight: 1.45,
      }}
    >
      {title ? <div style={{ fontWeight: 600, marginBottom: "2px" }}>{title}</div> : null}
      <div style={{ opacity: 0.9 }}>{children}</div>
    </Focusable>
  );
}

export function KeyValue({ label, value }: { label: ReactNode; value: ReactNode }) {
  return (
    <div
      style={{
        display: "flex",
        justifyContent: "space-between",
        gap: "12px",
        padding: "3px 0",
        fontSize: "13px",
      }}
    >
      <span style={{ opacity: 0.65 }}>{label}</span>
      <span style={{ textAlign: "right", wordBreak: "break-word" }}>{value}</span>
    </div>
  );
}

export function Pill({ children, color }: { children: ReactNode; color?: string }) {
  return (
    <span
      style={{
        display: "inline-block",
        padding: "2px 7px",
        borderRadius: "5px",
        fontSize: "12px",
        lineHeight: 1.38,
        marginBottom: 3,
        maxWidth: "100%",
        boxSizing: "border-box",
        overflowWrap: "anywhere",
        fontWeight: 600,
        background: color === "#2f6b3f" ? "#15454a" : color ?? "#273b4b",
        color: color === "#2f6b3f" ? "#92f4eb" : "#edf6ff",
        marginRight: "5px",
        whiteSpace: "normal",
      }}
    >
      {children}
    </span>
  );
}

export function Mono({ children }: { children: ReactNode }) {
  return (
    <code style={{ fontFamily: "monospace", fontSize: "12px", wordBreak: "break-all" }}>
      {children}
    </code>
  );
}

// Monospace previews contain literal commands, filenames and configuration values.
Mono.literalText = true;

/** A tappable row used for lists of libraries, games and folders. */
export function RowButton({
  onClick,
  label,
  description,
  right,
  disabled,
}: {
  onClick: () => void;
  label: ReactNode;
  description?: ReactNode;
  right?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <PanelSectionRow>
      <Field
        label={label}
        description={description}
        onClick={disabled ? undefined : onClick}
        onActivate={disabled ? undefined : onClick}
        focusable={!disabled}
        bottomSeparator="standard"
        childrenLayout="inline"
        childrenContainerWidth="min"
      >
        {right}
      </Field>
    </PanelSectionRow>
  );
}

export function Centered({ children }: { children: ReactNode }) {
  return (
    <Focusable style={{ padding: "24px", textAlign: "center", opacity: 0.75 }}>
      {children}
    </Focusable>
  );
}
