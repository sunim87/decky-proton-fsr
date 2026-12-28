import { DialogButton } from "@decky/ui";
import { toaster } from "../../locale/toast";
import { useEffect, useState } from "react";
import { FaStar, FaRegStar } from "react-icons/fa";

const KEY = "decky-optiscaler:pinned-paths";
const EVENT = "decky-optiscaler:pins-changed";

// Non-Steam games can lack an App ID. Pin the same folder the list opens.
function readPins() {
  const pins: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? "[]");
  if (!Array.isArray(pins) || pins.some(path => typeof path !== "string"))
    throw new Error("Invalid pin list");
  return new Set<string>(pins);
}
function loadPins() {
  try { return readPins(); } catch { return new Set<string>(); }
}
export function usePins(beforeChange?: () => void) {
  const [pins, setPins] = useState(loadPins);
  useEffect(() => {
    const update = () => {
      beforeChange?.();
      setPins(loadPins());
    };
    const onStorage = (e: StorageEvent) => {
      if (!e.key || e.key === KEY) update();
    };
    // The Quick Access panel may stay mounted under the detail page.
    window.addEventListener(EVENT, update);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(EVENT, update);
      window.removeEventListener("storage", onStorage);
    };
  }, [beforeChange]);
  return pins;
}

export function PinButton({ path }: { path: string }) {
  const pinned = usePins().has(path);
  const label = pinned ? "목록 고정 해제" : "목록 상단에 고정";
  const toggle = () => {
    try {
      const next = readPins();
      if (pinned) next.delete(path);
      else next.add(path);
      window.localStorage.setItem(KEY, JSON.stringify([...next]));
      window.dispatchEvent(new window.Event(EVENT));
    } catch {
      toaster.toast({ title: "목록 고정 실패", body: "Steam UI에 고정 목록을 저장할 수 없습니다." });
    }
  };
  return (
    <DialogButton onClick={toggle} onOKActionDescription={label}
      {...({ "data-pin-game": path, "aria-label": label, "aria-pressed": pinned } as Record<string, unknown>)}
      style={{ minWidth: 0, width: "auto", flexShrink: 0, padding: "7px 11px",
        whiteSpace: "nowrap", fontSize: 13, lineHeight: 1.35 }}>
      {pinned ? <FaStar style={{ verticalAlign: "-1px" }} /> : <FaRegStar style={{ verticalAlign: "-1px" }} />}
      {pinned ? " 고정 해제" : " 고정"}
    </DialogButton>
  );
}
