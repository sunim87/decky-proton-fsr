import { DialogButton, Focusable, PanelSection, PanelSectionRow, TextField } from "@decky/ui";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { FaChevronDown, FaChevronUp, FaSlidersH } from "react-icons/fa";
import { configProfiles, type QualityDifference, type QualitySlot } from "../api";
import { optionById } from "../config/tabs";
import { labelFor } from "../config/values";
import type { ConfigValues } from "../types";
import { NamedPrompt, Notice } from "./Common";
import { Pager } from "./ConfigTab";

interface Props {
  gamePath: string;
  targetDir: string;
  name: string;
  values: ConfigValues;
  running: boolean;
  disabled: boolean;
  onBusy: (busy: boolean) => void;
  onRestored: () => Promise<void>;
}

type Pending = { slot: QualitySlot; action: "save" | "restore" | "delete" | "rename" };
type Snapshot = { revision: string; count: number; slots: QualitySlot[]; comparison?: QualityDifference[] };
const row = { display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" } as const;
const button = {
  flex: "1 1 0", minWidth: 0, padding: "7px 5px", fontSize: 13, lineHeight: 1.4,
} as const;

// Comparison columns are positional. Never offer an action with a malformed
// preview, or put B's name over A's settings when a response arrives reversed.
function readSnapshot(result: Awaited<ReturnType<typeof configProfiles>>): Snapshot | null {
  if (result?.ok !== true) return null;
  const { revision, count, slots, comparison } = result;
  if (typeof revision !== "string" || !revision || !Number.isInteger(count) || count < 1 ||
      !Array.isArray(slots) || slots.length !== 2 || slots[0]?.slot !== "A" || slots[1]?.slot !== "B") return null;
  for (const slot of slots) {
    if (typeof slot.saved !== "boolean" || (slot.label !== undefined && typeof slot.label !== "string") ||
        !Array.isArray(slot.changes) || (!slot.saved && slot.changes.length) ||
        slot.changes.some(c => typeof c?.id !== "string" || typeof c.before !== "string" ||
          typeof c.after !== "string")) return null;
  }
  if (comparison !== undefined && (!Array.isArray(comparison) || comparison.some(c =>
    typeof c?.id !== "string" || typeof c.current !== "string" ||
    (c.a !== null && typeof c.a !== "string") || (c.b !== null && typeof c.b !== "string")
  ))) return null;
  return { revision, count, slots, comparison };
}

function slotName(slot: QualitySlot) {
  return slot.label ? `${slot.slot} · ${slot.label}` : slot.slot;
}

function DifferenceList({ rows, slots }: { rows: QualityDifference[]; slots: QualitySlot[] }) {
  const [page, setPage] = useState(0);
  const pages = Math.ceil(rows.length / 5);
  if (!rows.length) return <Notice>비교할 수 있는 항목에서 A와 B의 값이 같습니다.</Notice>;
  const grid = {
    display: "grid", gridTemplateColumns: "minmax(90px, 1.5fr) repeat(3, minmax(0, 1fr))",
    textAlign: "center", overflowWrap: "anywhere", padding: "6px 0", gap: 6,
  } as const;
  return (
    <div data-profile-comparison="" style={{ marginTop: 8, padding: "3px 9px", background: "rgba(0,0,0,.2)", borderRadius: 5 }}>
      <div style={{ ...grid, fontWeight: 600, color: "#bde7ff" }}>
        <span style={{ textAlign: "left" }}>{`차이 ${rows.length}개`}</span>
        <span translate="no">{slotName(slots[0])}</span><span>현재</span><span translate="no">{slotName(slots[1])}</span>
      </div>
      {rows.slice(page * 5, page * 5 + 5).map(({ id, a, current, b }) => {
        const option = optionById(id);
        const show = (value: string | null) => value === null ? "미저장" : option ? labelFor(option, value) : value;
        return (
          <div key={id} style={{ ...grid, borderTop: "1px solid #ffffff20" }}>
            <span style={{ textAlign: "left" }}>{option?.label || id}</span>
            <span>{show(a)}</span><strong style={{ color: "#9bddff" }}>{show(current)}</strong><span>{show(b)}</span>
          </div>
        );
      })}
      <Pager page={page} pages={pages} onChange={setPage} />
    </div>
  );
}

export function ProfilePanel({
  gamePath, targetDir, name, values, running, disabled, onBusy, onRestored,
}: Props) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<Snapshot>();
  const [compare, setCompare] = useState(false);
  const [label, setLabel] = useState("");
  const normalized = label.normalize("NFC").trim();
  const nameLength = [...normalized].length;
  const invalidName = /[\p{C}]|[^\S ]/u.test(normalized);
  const [pending, setPending] = useState<Pending>();
  const [failure, setFailure] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const blocked = running || disabled || busy;

  // Decky can dispatch Cancel and a buffered OK before React repaints.
  // Consume a preview synchronously so only the first decision can act.
  const decision = useMemo(() => ({}), [
    gamePath, targetDir, name, values, open, blocked, reload, data, pending, compare, label,
  ]);
  const activeDecision = useRef<object | null>(null);
  useLayoutEffect(() => {
    activeDecision.current = decision;
    return () => { activeDecision.current = null; };
  }, [decision]);
  const consume = () => {
    if (activeDecision.current !== decision) return false;
    activeDecision.current = null;
    return true;
  };
  const cancel = () => { if (consume()) setPending(undefined); };

  const selection = useRef(0);
  useLayoutEffect(() => {
    ++selection.current;
    setMessage("");
    setFailure("");
  }, [targetDir, gamePath, name]);

  // Fetch only while visible, after ordinary slider writes have settled.
  useLayoutEffect(() => {
    setData(undefined);
    setCompare(false);
    setPending(undefined);
    setError("");
    if (!open || blocked) return;
    let current = true;
    void configProfiles(targetDir, gamePath, name, "list").then((result) => {
      if (!current) return;
      const snapshot = readSnapshot(result);
      if (!snapshot) {
        setError(typeof result?.error === "string" && result.error || "프로필을 읽지 못했습니다.");
        return;
      }
      setData(snapshot);
    }).catch((exc) => {
      if (current) setError(String(exc));
    });
    return () => { current = false; };
  }, [open, targetDir, gamePath, name, blocked, values, reload]);

  const choose = (slot: QualitySlot, action: Pending["action"]) => {
    if (!consume()) return;
    setMessage("");
    setFailure("");
    setCompare(false);
    setLabel(slot.label ?? "");
    setPending({ slot, action });
  };

  const perform = async ({ slot, action }: Pending) => {
    if (blocked || locked.current || !data || !consume()) return;
    const selected = selection.current;
    locked.current = true;
    setBusy(true);
    onBusy(true);
    setMessage("");
    setFailure("");
    try {
      const result = action === "rename"
        ? await configProfiles(targetDir, gamePath, name, action, slot.slot, data.revision, normalized)
        : await configProfiles(targetDir, gamePath, name, action, slot.slot, data.revision);
      if (selected !== selection.current) return;
      if (!result?.ok) throw new Error(result?.error || "프로필 작업을 완료하지 못했습니다.");
      if (action === "restore") {
        try {
          await onRestored();
        } catch {
          throw new Error("프로필을 적용했지만 설정을 다시 읽지 못했습니다. 설정 화면에서 새로고침하세요.");
        }
        if (selected !== selection.current) return;
        setMessage(`${slot.slot}에서 ${result.count}개 적용 · 다음 실행부터 반영됩니다.`);
      } else if (action === "rename") {
        setMessage(normalized ? `${slot.slot} 이름을 저장했습니다.` : `${slot.slot} 이름을 지웠습니다.`);
      } else if (action === "delete") {
        setMessage(`${slot.slot} 프로필을 비웠습니다. 현재 설정은 그대로입니다.`);
      } else {
        setMessage(`${slot.slot}에 현재 설정을 저장했습니다.`);
      }
    } catch (exc) {
      if (selected !== selection.current) return;
      setMessage("");
      setFailure(exc instanceof Error ? exc.message : String(exc));
    } finally {
      locked.current = false;
      setBusy(false);
      onBusy(false);
      setReload((value) => value + 1);
    }
  };

  return (
    <PanelSection>
      <PanelSectionRow>
        <DialogButton
          style={{ ...button, display: "flex", alignItems: "center", gap: 8, width: "100%", padding: "9px 12px" }}
          disabled={busy} onClick={() => { if (!consume()) return; setOpen(!open); setMessage(""); setFailure(""); }}
          onOKActionDescription={open ? "프로필 접기" : "프로필 펼치기"}
        >
          <FaSlidersH />
          <span style={{ flexGrow: 1, textAlign: "left" }}>화질·FPS 프로필 A/B</span>
          {open ? <FaChevronUp /> : <FaChevronDown />}
        </DialogButton>
      </PanelSectionRow>
      {open && (
        <PanelSectionRow>
          <Focusable flow-children="vertical" style={{ width: "100%", fontSize: 13, lineHeight: 1.5 }}>
            {failure && <Notice tone="warn">{failure}</Notice>}
            {running ? <Notice tone="info">게임을 종료한 뒤 프로필을 사용하세요.</Notice>
              : blocked ? "설정 확인 중…"
              : error ? <Notice tone="warn">{error}</Notice>
              : !data ? "프로필 읽는 중…" : (
                <>
                  <div style={{ opacity: 0.82 }}>
                    화질과 프레임 제한 등 {data.count}개 항목을 저장합니다. 업스케일러 종류, 프레임 생성과 위키 설정은 유지합니다.
                  </div>
                  {message && <Notice tone="success">{message}</Notice>}
                  {data.slots.map((slot) => {
                    const count = slot.changes.length;
                    const active = pending?.slot === slot;
                    return (
                      <div key={slot.slot} style={{ padding: "9px 0", borderBottom: "1px solid #ffffff24" }}>
                        <div style={{ ...row, gap: 10 }}>
                          <strong translate="no" style={{ flex: "1 1 160px", fontSize: 15, overflowWrap: "anywhere" }}>{slotName(slot)}</strong>
                          <Focusable flow-children="horizontal" style={{ ...row, flex: "2 1 270px", minWidth: 0 }}>
                            <DialogButton style={button} disabled={!count}
                              onClick={() => choose(slot, "restore")}>
                              {!slot.saved ? "비어 있음" : count ? `비교 · ${count}개` : slot.partial ? "일부만 저장됨" : "현재와 같음"}
                            </DialogButton>
                            <DialogButton style={button} disabled={slot.saved && !count && !slot.partial}
                              onClick={() => {
                                setMessage("");
                                if (slot.saved) choose(slot, "save");
                                else void perform({ slot, action: "save" });
                              }}>
                              {slot.saved ? "덮어쓰기" : "현재값 저장"}
                            </DialogButton>
                            {slot.saved && (
                              <DialogButton style={button} onOKActionDescription={`${slot.slot} 이름 변경 및 삭제`}
                                onClick={() => choose(slot, "rename")}>관리</DialogButton>
                            )}
                          </Focusable>
                        </div>
                        {active && pending.action === "rename" && (
                          <div style={{ paddingTop: 8 }}>
                            <TextField label={`${slot.slot} 프로필 이름`} value={label}
                              onChange={event => setLabel(event.target.value)}
                              description={invalidName ? "줄바꿈이나 제어 문자를 지워 주세요."
                                : nameLength > 16 ? "16자 이내로 입력하세요." : `${nameLength}/16자 · 비워 두면 기본 이름으로 돌아갑니다.`} />
                            <Focusable flow-children="horizontal" style={{ ...row, marginTop: 6 }}>
                              <DialogButton style={button} onClick={cancel}>취소</DialogButton>
                              <DialogButton style={button} disabled={invalidName || nameLength > 16 || normalized === (slot.label ?? "")}
                                onClick={() => void perform(pending)}>이름 저장</DialogButton>
                              <DialogButton style={button} onClick={() => choose(slot, "delete")}>프로필 삭제</DialogButton>
                            </Focusable>
                          </div>
                        )}
                        {active && pending.action === "delete" && (
                          <div style={{ paddingTop: 8 }}>
                            <Notice tone="warn"><NamedPrompt message="‘{0}’ 프로필을 삭제할까요? 현재 게임 설정은 유지됩니다." values={[slotName(slot)]} /></Notice>
                            <Focusable flow-children="horizontal" style={{ ...row, marginTop: 6 }}>
                              <DialogButton style={button} onClick={cancel}>취소</DialogButton>
                              <DialogButton style={button} onClick={() => void perform(pending)}>{slot.slot} 삭제 확인</DialogButton>
                            </Focusable>
                          </div>
                        )}
                        {active && (pending.action === "restore" || pending.action === "save") && (
                          <div style={{ paddingTop: 8 }}>
                            <NamedPrompt values={[slotName(slot)]} message={pending.action === "save"
                              ? "기존 {0} 프로필을 현재 설정으로 바꿀까요?"
                              : "현재 설정을 {0} 프로필로 바꿀까요? 현재값을 보관하려면 다른 칸에 먼저 저장하세요."} />
                            {slot.partial && <div>{pending.action === "save"
                              ? "이전에 저장하지 않은 항목도 현재값으로 함께 저장합니다."
                              : "이전에 저장하지 않은 항목은 현재값을 유지합니다."}</div>}
                            {slot.changes.map(({ id, before, after }) => {
                              const option = optionById(id);
                              const show = (value: string) => option ? labelFor(option, value) : value;
                              return (
                                <div key={id} style={{ display: "flex", flexWrap: "wrap", gap: 6, padding: "4px 0" }}>
                                  <span style={{ flexGrow: 1 }}>{option?.label || id}</span>
                                  <strong style={{ color: "#9bddff" }}>
                                    {pending.action === "save" ? show(after) : show(before)} →{" "}
                                    {pending.action === "save" ? show(before) : show(after)}
                                  </strong>
                                </div>
                              );
                            })}
                            <Focusable flow-children="horizontal" style={{ display: "flex", gap: 6, marginTop: 6 }}>
                              <DialogButton style={button} onClick={cancel}>취소</DialogButton>
                              <DialogButton style={button} onClick={() => void perform(pending)}>
                                {slot.slot} {pending.action === "restore" ? "적용" : "덮어쓰기 확인"}
                              </DialogButton>
                            </Focusable>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </>
              )}
            {!blocked && (
              <Focusable flow-children="horizontal" style={{ ...row, marginTop: 8 }}>
                {data?.comparison && data.slots.length === 2 && data.slots.every(s => s.saved) && (
                  <DialogButton style={button} onClick={() => { if (!consume()) return; setPending(undefined); setCompare(!compare); }}>
                    {compare ? "비교 접기" : "A/B 비교"}
                  </DialogButton>
                )}
                <DialogButton style={button} onClick={() => { if (!consume()) return; setReload(value => value + 1); setMessage(""); setFailure(""); }}>
                  프로필 다시 읽기
                </DialogButton>
              </Focusable>
            )}
            {compare && data?.comparison && !blocked && <DifferenceList rows={data.comparison} slots={data.slots} />}
          </Focusable>
        </PanelSectionRow>
      )}
    </PanelSection>
  );
}
