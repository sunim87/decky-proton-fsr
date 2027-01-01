import { ConfirmModal, DialogButton, Focusable, PanelSectionRow, ToggleField, showModal } from "@decky/ui";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { account } from "../../steam";
import { readWithin } from "../../readDeadline";
import { t } from "../../locale";
import { toaster } from "../../locale/toast";
import { deleteReleaseBackup, discardPartial, downloadStatus, optiReleaseStatus, restorePrevious, type ActionResult,
  type DownloadStatus, type OptiRelease, type ReleaseBackup, type ReleaseStatus } from "../api";
import type { GameDetail } from "../types";
import { KeyValue, Notice, Pill } from "./Common";

export const isNightly = (version?: string | null) => /^v?10\./i.test(version ?? "");

export function buildDate(version?: string | null) {
  const m = version?.match(/_(\d{4})(\d\d)(\d\d)_[a-f0-9]+$/i);
  return m && [m[1], m[2], m[3]].join("-");
}

function bytes(n: number) {
  if (n >= 1024 ** 3) return (n / 1024 ** 3).toFixed(1) + " GiB";
  if (n >= 1024 ** 2) return (n / 1024 ** 2).toFixed(1) + " MiB";
  return Math.ceil(n / 1024) + " KiB";
}

type CheckedBuild = Pick<ReleaseStatus, "latest" | "download_bytes" | "update_available"> | "changed";

/** Share the channel and checked build between views, never local files or jobs. */
export function useReleaseChoice(detail: GameDetail | null) {
  const installed = detail?.install;
  const version = installed?.version ?? installed?.recorded_version;
  const owner = account();
  // Steam stores can disconnect during suspend without a React update.
  const [, redraw] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => { if (owner !== account()) redraw(n => n + 1); }, 1000);
    return () => clearInterval(timer);
  }, [owner]);
  const scope = JSON.stringify([owner, detail?.path, installed?.installed,
    installed?.revision, installed?.installed_at, version]);
  const [choice, setChoice] = useState<{ scope: string; release: OptiRelease; build?: CheckedBuild }>();
  if (choice && choice.scope !== scope) setChoice(undefined);
  const current: OptiRelease = isNightly(version) ? "nightly" : "stable";
  const release = choice?.scope === scope ? choice.release : current;
  return {
    scope, version, release, installed: Boolean(installed?.installed),
    switching: Boolean(version && current !== release),
    build: release === "nightly" && choice?.scope === scope ? choice.build : undefined,
    select: (value: OptiRelease) => setChoice({ scope, release: value, build: choice?.build }),
    setBuild: (build?: CheckedBuild) => setChoice({ scope, release, build }),
  };
}

export type ReleaseChoice = ReturnType<typeof useReleaseChoice>;

function VersionSummary({ choice, latest, preserveIni }: {
  choice: ReleaseChoice; latest?: string | null; preserveIni: boolean;
}) {
  const target = choice.release === "stable" ? "0.9.5" : latest || t("v10 · 최신 개발판");
  const installedDate = buildDate(choice.version);
  return <div style={{ overflowWrap: "anywhere" }}>
    <KeyValue label={!choice.installed && choice.version ? "이전 설치" : "현재 설치"} value={<>
      <span>{choice.version || t(choice.installed ? "확인 불가" : "미설치")}</span>
      {installedDate && <span style={{display:"block",opacity:.8}}>{t("빌드 날짜")} · <span>{installedDate}</span></span>}
    </>} />
    <KeyValue label="설치 예정" value={target} />
    {choice.switching && <KeyValue label="OptiScaler.ini" value={preserveIni ? t("호환 항목만 유지") : t("설정 초기화")} />}
  </div>;
}

const BUILD_CHANGED = "최신 v10 빌드가 변경되었습니다. 업데이트를 다시 확인하세요.";
const LOST_REPLY = "작업 응답을 받지 못했습니다. 요청을 다시 보내지 않고 현재 상태를 확인합니다.";

function terminalNotice(stage: DownloadStatus["stage"]) {
  return stage === "done" ? "파일 설치를 확인했습니다. 위키 설정과 Steam 시작 옵션도 확인하세요."
    : stage === "cancelled" ? "다운로드를 취소했습니다." : "설치 상태를 다시 확인하세요.";
}

export function useReleasePanel(choice: ReleaseChoice, detail: GameDetail, target: string, disabled: boolean,
  onChanged: () => Promise<void> | void, confirmationKey: string, preserveIni = true) {
  const owner = String(account());
  const [localStatus, setStatus] = useState<ReleaseStatus>();
  const recheck = choice.build === "changed";
  const status = localStatus && typeof choice.build === "object" ? { ...localStatus, ...choice.build } : localStatus;
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [action, setAction] = useState<"checking" | "deleting" | "restoring" | "local" | undefined>("local");
  const [keepPrevious, setKeepPrevious] = useState(false);
  const [started, setStarted] = useState("");
  const { release, scope } = choice;
  const generation = useRef(0);
  const pending = useRef(false);
  const terminal = useRef<((stage?: DownloadStatus["stage"]) => void) | undefined>(undefined);
  const confirmation = useRef(0);
  useLayoutEffect(() => { ++confirmation.current; }, [confirmationKey, disabled]);
  const locked = useRef(disabled);
  const job = started || status?.active_job || "";
  const attached = !!job && !started;
  const stale = !!status && !disabled && !job && !status.busy && (target !== detail.install.path
    ? !!status.has_install || !!status.installed // Another panel installed in this candidate folder.
    : (status.has_install !== undefined && status.has_install !== detail.install.installed) ||
      (status.installed !== undefined && (status.installed ?? null) !== (choice.version ?? null)) ||
      (!!detail.install.revision && !!status.revision && detail.install.revision !== status.revision));
  const occupied = !!job || !!status?.busy || stale || action === "restoring" || action === "deleting";
  const previous = status?.backups?.find(b => b.previous);
  const blocked = !!status?.previous_blocked || (!!previous && !status?.previous_owned);
  const installedV10 = choice.installed && isNightly(choice.version) && detail.install.managed &&
    target === detail.install.path && !!status?.revision;
  const canRetain = installedV10 && release === "nightly" && !blocked &&
    status?.latest !== choice.version;
  const canRestore = installedV10 && release === "nightly" && !blocked && previous && previous.version !== choice.version;
  useLayoutEffect(() => setKeepPrevious(false), [scope, target, release, previous?.revision, blocked]);
  locked.current = disabled || occupied;

  const same = (id: number) => id === generation.current && owner === String(account());
  const current = (id: number) => same(id) && !locked.current && !pending.current;
  const refresh = async (id: number, request: "local" | "check" | "partial" | "restore" | ReleaseBackup = "local") => {
    const local = request === "local";
    const check = request === "check";
    if (!same(id) || (!local && (!current(id) || (check && release !== "nightly")))) return;
    const token = ++generation.current;
    pending.current = true;
    setAction(local ? "local" : check ? "checking" : request === "restore" ? "restoring" : "deleting");
    setError("");
    setNotice(text => text === LOST_REPLY ? "" : text);
    let unconfirmed = false;
    try {
      if (!local && !check) {
        if (request === "restore" && (!canRestore || !previous || !status?.revision)) throw new Error("복구 실패");
        if (request === "partial" && !status?.partial) throw new Error("다운로드 초기화 실패");
        // Timing out stops the wait, not the worker. Only read status after a lost reply.
        const write = request === "restore" ? restorePrevious(target, detail.path, previous!.revision, status!.revision!)
          : request === "partial" ? discardPartial(target, detail.path, status!.partial!.revision, owner)
          : deleteReleaseBackup(target, detail.path, request.name, request.revision);
        const result = await readWithin(write, 15000, "OptiScaler").catch(() => undefined);
        if (!same(token)) return;
        if (result?.ok === false) throw new Error(result.error || (request === "restore" ? "복구 실패"
          : request === "partial" ? "다운로드 초기화 실패" : "백업 삭제 실패"));
        unconfirmed = result?.ok !== true;
        if (unconfirmed) setNotice(LOST_REPLY);
        else if (request === "restore") {
          toaster.toast({title: "보관한 v10 빌드로 복구했습니다.", body: previous!.version});
          await readWithin(Promise.resolve(onChanged()), 10000, "OptiScaler");
          if (!same(token)) return;
        } else {
          toaster.toast(request === "partial" ? { title: "다운로드를 초기화했습니다.", body: detail.name }
            : { title: "백업을 삭제했습니다.", body: request.name });
        }
      }
      const folders = detail.install.installed ? [] : (detail.candidates ?? []).filter(c => c.writable).map(c => c.path);
      const info = await readWithin(optiReleaseStatus(target, detail.path, check, owner, folders),
        check ? 45000 : 7000, "OptiScaler");
      if (!info.ok) throw new Error(info.error || (check ? "최신 버전 확인 실패" : "다운로드 상태를 확인할 수 없습니다."));
      if (same(token)) {
        const { latest, download_bytes, update_available, ...localInfo } = info;
        // A concurrent install can return only a job ID or busy flag.
        // Neither is proof the selected build was checked.
        if (check && latest) choice.setBuild({ latest, download_bytes, update_available });
        setStatus(localInfo);
        if (unconfirmed && request === "restore" && info.has_install && info.installed === previous?.version &&
            info.revision && info.revision !== status?.revision && !info.busy && !info.active_job) {
          await readWithin(Promise.resolve(onChanged()), 10000, "OptiScaler");
        }
      }
    } catch (e) {
      if (same(token)) {
        if (!check) setStatus(undefined);
        else if (!recheck) choice.setBuild(undefined);
        setError(e instanceof Error ? e.message : String(e));
      }
    } finally {
      if (token === generation.current) {
        pending.current = false;
        setAction(undefined);
      }
    }
  };

  useLayoutEffect(() => setNotice(""), [owner, detail.path, target]);
  useLayoutEffect(() => {
    setStatus(undefined);
    setStarted("");
    void refresh(generation.current);
    return () => { ++generation.current; terminal.current?.(); };
  }, [target, scope, release]);

  useEffect(() => {
    const visible = () => {
      ++confirmation.current;
      if (!document.hidden && !pending.current && !locked.current) void refresh(generation.current);
    };
    document.addEventListener("visibilitychange", visible);
    return () => document.removeEventListener("visibilitychange", visible);
  }, [target, scope, release, detail.candidates]);

  const confirmOnce = (id: number, action: () => void) => {
    const prompt = ++confirmation.current;
    return () => {
      if (prompt !== confirmation.current || !current(id)) {
        toaster.toast({ title: "작업을 중단했습니다", body: "게임 또는 설정 상태가 바뀌었습니다. 다시 확인하세요." });
        return;
      }
      ++confirmation.current;
      action();
    };
  };

  const remove = (backup?: ReleaseBackup) => {
    const id = generation.current;
    if (!current(id) || (!backup && !status?.partial) || (backup?.previous && blocked)) return;
    const partial = status?.partial;
    showModal(<ConfirmModal strTitle={backup ? "선택한 백업을 삭제할까요?" : "저장된 다운로드를 삭제할까요?"}
      strOKButtonText={backup ? "백업 삭제" : "다운로드 초기화"} strCancelButtonText="취소"
      onOK={confirmOnce(id, () => void refresh(id, backup || "partial"))}>
      <div style={{ overflowWrap: "anywhere" }}>
        {backup ? backup.name + " · " + bytes(backup.size) : partial && partial.version + " · " + bytes(partial.received)}
      </div>
      {backup ? "현재 설치와 다른 백업은 유지됩니다. 삭제한 파일은 복구할 수 없습니다."
        : "다운로드 파일만 삭제합니다. 설치한 OptiScaler와 버전 전환 백업은 유지됩니다."}
    </ConfirmModal>);
  };
  const restore = () => {
    const id = generation.current;
    if (!current(id) || !canRestore || !previous) return;
    showModal(<ConfirmModal strTitle="보관한 v10 빌드로 복구할까요?" strOKButtonText="빌드 복구" strCancelButtonText="취소"
      onOK={confirmOnce(id, () => void refresh(id, "restore"))}>
      <strong translate="no" style={{overflowWrap:"anywhere"}}>{detail.name}</strong>
      <div translate="no" style={{overflowWrap:"anywhere"}}>{choice.version} → {previous.version}</div>
      현재 DLL을 교체합니다. 설정과 Steam 시작 옵션은 유지되며 현재 빌드는 별도로 보관하지 않습니다.
    </ConfirmModal>);
  };
  const submit = (install: () => Promise<void>) => {
    const id = generation.current;
    if (!current(id) || !status) return;
    if (recheck) return void refresh(id, "check");
    setNotice("");
    if (!choice.switching) return void install();
    showModal(<ConfirmModal strTitle="버전 전환" strOKButtonText="버전 전환" strCancelButtonText="취소"
      onOK={confirmOnce(id, () => void install())}>
      <strong translate="no" style={{overflowWrap:"anywhere"}}>{detail.name}</strong>
      <VersionSummary choice={choice} latest={status.latest} preserveIni={preserveIni} />
      버전 전환 시 기존 파일을 ZIP으로 백업합니다. 새 버전에 맞게 업스케일러와 라이브러리 경로가 바뀝니다.
    </ConfirmModal>);
  };
  const execute = async <T extends ActionResult,>(fn: (job: string, version: string, owner: string, revision?: string, keepPrevious?: string) => Promise<T>) => {
    const token = generation.current;
    const revision = status?.setup_revision ?? status?.revision;
    if (release === "stable") {
      try { return await fn("", "", owner, revision); }
      finally { if (same(token)) void refresh(token); }
    }
    const id = Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, "0")).join("");
    setStarted(id);
    // A completed job can outlive its Decky reply. Give the reply precedence,
    // but never synthesize a successful result for a subsequent Steam write.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const noReply = new Promise<undefined>(resolve => {
      terminal.current = stage => {
        if (!stage) return resolve(undefined);
        if (!timer) timer = setTimeout(() => {
          if (same(token)) setNotice(terminalNotice(stage));
          resolve(undefined);
        }, 2000);
      };
    });
    try {
      const slot: [string?] = keepPrevious && canRetain ? [previous?.revision ?? ""] : [];
      const result = await Promise.race([fn(id, status?.latest || "", owner, revision, ...slot), noReply]);
      // A rejected build is no longer a valid installation choice. The next
      // press checks metadata only, leaving installation to a new decision.
      if (result?.ok === false && result.error === BUILD_CHANGED) {
        if (same(token)) choice.setBuild("changed");
        return;
      }
      if (result?.ok === false && result.error === "OptiScaler v10 다운로드를 취소했습니다.") {
        if (same(token)) setNotice(terminalNotice("cancelled"));
        return;
      }
      if (result === undefined && same(token)) {
        try { await readWithin(Promise.resolve(onChanged()), 10000, "OptiScaler"); }
        catch { if (same(token)) setNotice("설치 상태를 다시 확인하세요."); }
      }
      return result;
    } finally {
      clearTimeout(timer);
      terminal.current = undefined;
      setStarted(active => active === id ? "" : active);
      if (same(token)) void refresh(token);
    }
  };
  // Only the initiating RPC can write Steam options. A reopened view reads state.
  const finish = async (stage: DownloadStatus["stage"]) => {
    const id = generation.current;
    if (!same(id)) return;
    if (!attached) return terminal.current?.(stage);
    setNotice(terminalNotice(stage));
    await refresh(id);
    if (same(id + 1)) {
      try { await onChanged?.(); }
      catch { if (same(id + 1)) setNotice("설치 상태를 다시 확인하세요."); }
    }
  };
  const foreign = !!status?.busy && !job;
  const checkMissing = () => {
    if (!started || owner !== String(account())) return;
    // Release the original caller without synthesizing success. The normal
    // readback reconnects to a late job but never resends the install.
    setNotice("설치 상태를 다시 확인하세요.");
    terminal.current?.();
  };
  const partial = !occupied && status?.partial;
  const resume = release === "nightly" && partial && (!status?.latest || partial.version === status.latest)
    ? partial.received === partial.total ? "저장된 파일로 설치" : "이어받기 및 설치" : "";
  const reload = async () => {
    const id = generation.current;
    if (!same(id) || pending.current || !stale) return;
    setAction("local");
    pending.current = true;
    try { await readWithin(Promise.resolve(onChanged()), 10000, "OptiScaler"); }
    catch { if (same(id)) setNotice("설치 상태를 다시 확인하세요."); }
    finally { if (same(id)) void refresh(id); }
  };
  return { choice, status, error, notice, recheck, action, job, owner, attached, foreign, occupied, remove, submit, execute, finish, resume, stale, reload, preserveIni, checkMissing,
    previous: blocked ? undefined : previous, blocked, canRetain, keepPrevious, setKeepPrevious, canRestore, restore,
    disabled: disabled || occupied || !!action || !status, check: () => refresh(generation.current, "check"),
    reread: () => refresh(generation.current),
    update: release === "nightly" && isNightly(choice.version) && status?.update_available === true,
  };
}

const control = { flex: "1 1 0", minWidth: 0, whiteSpace: "normal", padding: "8px 6px", lineHeight: 1.3, fontSize: 14 } as const;

export function ReleasePicker({ panel }: { panel: ReturnType<typeof useReleasePanel> }) {
  const { choice, status, disabled, error, action } = panel;
  const [expanded, setExpanded] = useState(false);
  const backups = status?.backups?.filter(b => !b.previous) ?? [];
  const previous = panel.previous;
  const nightly = !!panel.job || choice.release === "nightly";
  return <>
    <PanelSectionRow>
      <div style={{ marginBottom: 6, fontWeight: 600 }}>OptiScaler 버전</div>
      <Focusable flow-children="horizontal" style={{ display: "flex", gap: 6 }}>
        {(["stable", "nightly"] as const).map(release => {
          const selected = nightly === (release === "nightly");
          return <DialogButton key={release} aria-pressed={selected} disabled={disabled}
            style={{ ...control, ...(selected ? { background: "#194452", color: "#75eadb", boxShadow: "inset 0 0 0 1px #42cab9" } : {}) }}
            onClick={() => { if (!disabled) choice.select(release); }}>
            {release === "stable" ? "0.9.5 · 내장" : "v10 · 최신 개발판"}
          </DialogButton>;
        })}
      </Focusable>
      {!panel.occupied && <VersionSummary choice={choice} latest={status?.latest} preserveIni={panel.preserveIni} />}
      {status?.free_bytes != null && <KeyValue label={status.cache_free_bytes == null ? "사용 가능한 공간" : "게임 드라이브 여유 공간"} value={bytes(status.free_bytes)} />}
      {status?.cache_free_bytes != null && <KeyValue label="임시 저장소 여유 공간" value={bytes(status.cache_free_bytes)} />}
    </PanelSectionRow>
    {choice.switching && !panel.occupied && <PanelSectionRow>
      <Notice tone="warn">버전 전환 시 기존 파일을 ZIP으로 백업합니다. 새 버전에 맞게 업스케일러와 라이브러리 경로가 바뀝니다.</Notice>
    </PanelSectionRow>}
    {nightly && <PanelSectionRow>
      <Notice tone="warn">설치할 때 공식 GitHub에서 최신 v10을 다운로드합니다. 개발판의 디지털 서명과 게임 호환성은 보장되지 않습니다.</Notice>
      <DialogButton style={{ ...control, width: "100%" }} disabled={disabled} onClick={() => void panel.check()}>
        {action === "checking" ? "업데이트 확인 중…" : status?.latest ? "다시 확인" : "업데이트 확인"}
      </DialogButton>
      {status?.latest && <div role="status">
        {status.download_bytes != null && <KeyValue label="다운로드 크기" value={bytes(status.download_bytes)} />}
        {panel.update && <Pill>업데이트 가능</Pill>}
        {choice.installed && status.latest === choice.version && <Notice tone="success">현재 최신 빌드입니다. 같은 빌드로 다시 설치할 수 있습니다.</Notice>}
      </div>}
    </PanelSectionRow>}
    {nightly && panel.blocked && !panel.occupied && <PanelSectionRow>
      <Notice tone="warn" title="decky-previous-v10.zip">
        같은 이름의 파일이 손상됐거나 현재 설치 기록과 일치하지 않습니다. 기존 파일은 유지됩니다.
        <div>이전 빌드를 보관하지 않고 업데이트할 수 있습니다.</div>
      </Notice>
    </PanelSectionRow>}
    {panel.canRetain && !panel.occupied && <PanelSectionRow>
      <ToggleField label="업데이트 전 v10 빌드 보관" checked={panel.keepPrevious} disabled={disabled}
        description="게임별로 한 개만 보관합니다. 업데이트가 성공하면 기존 보관본을 교체합니다."
        onChange={panel.setKeepPrevious} />
    </PanelSectionRow>}
    {previous && <PanelSectionRow>
      <KeyValue label="보관한 v10 빌드" value={bytes(previous.size)} />
      <div translate="no" style={{overflowWrap:"anywhere", marginBottom:6}}>{previous.version}</div>
      <Focusable flow-children="horizontal" style={{display:"flex", gap:6}}>
        {panel.canRestore && <DialogButton style={control} disabled={disabled} onClick={panel.restore}>
          {action === "restoring" ? "원본 복구 중" : "빌드 복구"}
        </DialogButton>}
        <DialogButton style={control} disabled={disabled} onClick={() => panel.remove(previous)}>백업 삭제</DialogButton>
      </Focusable>
    </PanelSectionRow>}
    <SavedDownload panel={panel} />
    {!!backups.length && <PanelSectionRow>
      <DialogButton aria-expanded={expanded} style={{ ...control, width: "100%" }} disabled={disabled} onClick={() => setExpanded(!expanded)}>
        {t("버전 전환 백업")} · {backups.length} · {bytes(backups.reduce((sum, b) => sum + b.size, 0))}
      </DialogButton>
      {expanded && backups.map(item => <div key={item.revision} style={{ marginTop: 8, overflowWrap: "anywhere" }}>
        <KeyValue label={item.version} value={bytes(item.size)} />
        <div style={{ fontSize: 12, opacity: 0.8 }}>{item.name}</div>
        <DialogButton style={{ ...control, width: "100%" }} disabled={disabled} onClick={() => panel.remove(item)}>백업 삭제</DialogButton>
      </div>)}
    </PanelSectionRow>}
    {status && error && <PanelSectionRow><Notice tone="error">{error}</Notice></PanelSectionRow>}
  </>;
}

const stages = { idle: "다운로드 준비 중…", checking: "최신 버전 확인 중…", downloading: "다운로드 중…",
  verifying: "파일 검증 중…", extracting: "압축 해제 중…", installing: "설치 마무리 중…",
  done: "설치 마무리 중…", cancelled: "다운로드를 취소했습니다.", error: "설치 실패" };

type ReleasePanel = ReturnType<typeof useReleasePanel>;

function SavedDownload({ panel, onManual }: { panel: ReleasePanel; onManual?: () => void }) {
  const { status, disabled } = panel;
  const nightly = panel.choice.release === "nightly";
  const partial = status?.partial;
  if (panel.occupied || !partial) return null;
  const changed = status.latest && status.latest !== partial.version;
  return <PanelSectionRow>
      <Notice title="저장된 다운로드">
        <KeyValue label="버전" value={partial.version} />
        <KeyValue label="저장된 용량" value={bytes(partial.received) + " / " + bytes(partial.total)} />
        <KeyValue label="남은 용량" value={bytes(Math.max(0, partial.total - partial.received))} />
        {!nightly ? "이어서 설치하려면 v10을 선택하세요." : changed ? "새 빌드가 있어 설치할 때 처음부터 다운로드합니다."
          : partial.received === partial.total ? "저장된 다운로드는 최신 빌드와 일치할 때만 사용합니다."
          : "저장된 파일이 최신 빌드와 일치하면 이어받습니다."}
      </Notice>
      <Focusable flow-children="horizontal" style={{ display: "flex", gap: 6 }}>
        {onManual && <DialogButton style={control} disabled={disabled}
          onClick={() => { if (!disabled) { panel.choice.select("nightly"); onManual(); } }}>
          버전 변경 · 재설치
        </DialogButton>}
        <DialogButton style={control} disabled={disabled} onClick={() => panel.remove()}>다운로드 초기화</DialogButton>
      </Focusable>
  </PanelSectionRow>;
}

export function ReleaseActivity({ panel, onManual }: { panel: ReleasePanel; onManual?: () => void }) {
  return <>
    {panel.stale && <PanelSectionRow>
      <Notice tone="warn">설치 파일이나 기록이 변경되었습니다. 게임 정보를 다시 열고 확인하세요.</Notice>
      <DialogButton style={{ ...control, width: "100%" }} disabled={!!panel.action} onClick={() => void panel.reload()}>게임 정보 다시 읽기</DialogButton>
    </PanelSectionRow>}
    {!panel.status && panel.action === "local" && <PanelSectionRow>다운로드 상태 확인 중…</PanelSectionRow>}
    {panel.foreign || (!panel.status && !panel.action) ? <PanelSectionRow>
      <Notice tone="warn">{panel.foreign ? "이 게임에서 다른 작업이 진행 중입니다." : panel.error}</Notice>
      <DialogButton style={{ ...control, width: "100%" }} disabled={!!panel.action} onClick={() => void panel.reread()}>상태 다시 확인</DialogButton>
    </PanelSectionRow> : null}
    {onManual && <SavedDownload panel={panel} onManual={onManual} />}
    {panel.recheck && !panel.occupied && <PanelSectionRow><Notice tone="warn">{BUILD_CHANGED}</Notice></PanelSectionRow>}
    {panel.notice && !panel.job && <PanelSectionRow>
      <Notice tone={panel.notice === LOST_REPLY ? "warn" : "info"}>{panel.notice}</Notice>
      {panel.notice === LOST_REPLY && panel.status && !panel.foreign && !panel.stale &&
        <DialogButton style={{ ...control, width:"100%" }} disabled={!!panel.action}
          onClick={() => void panel.reread()}>상태 다시 확인</DialogButton>}
    </PanelSectionRow>}
    {panel.attached && <PanelSectionRow>
      <Notice title="진행 중인 v10 설치">
        기존 다운로드에 다시 연결했습니다.
        {panel.status?.active_target && <div style={{ overflowWrap: "anywhere" }}>{panel.status.active_target}</div>}
      </Notice>
    </PanelSectionRow>}
    {panel.job && <DownloadProgress key={panel.job} panel={panel} />}
  </>;
}

function DownloadProgress({ panel }: { panel: ReleasePanel }) {
  const { job, owner, attached } = panel;
  const finish = useRef(panel.finish);
  finish.current = panel.finish;
  const [progress, setProgress] = useState<DownloadStatus>();
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState("");
  const active = useRef(true);
  const pending = useRef(false);
  useEffect(() => {
    active.current = true;
    let timer: ReturnType<typeof setTimeout>;
    let failures = 0;
    // An initial idle reply can precede registration. Once seen, a missing ID
    // means the backend lost the job (for example, a Decky restart).
    let registered = attached;
    const registration = !attached ? setTimeout(() => setUnconfirmed(true), 8000) : undefined;
    const next = () => { if (active.current) timer = setTimeout(poll, 500); };
    const poll = async () => {
      if (String(account()) !== owner) return next();
      try {
        const result = await readWithin(downloadStatus(job, false, owner), 4000, "OptiScaler");
        if (!active.current || String(account()) !== owner) return next();
        if (!result.ok) throw new Error(result.error);
        if (["done", "error", "cancelled"].includes(result.stage) || (registered && result.stage === "idle")) {
          void finish.current(result.stage);
          return;
        }
        if (!registered && result.stage !== "idle") {
          registered = true;
          clearTimeout(registration);
          setUnconfirmed(false);
        }
        if (failures) setError("");
        failures = 0;
        setProgress(result);
      } catch {
        if (active.current && ++failures >= 3) setError("다운로드 상태를 확인할 수 없습니다.");
      }
      next();
    };
    void poll();
    return () => { active.current = false; clearTimeout(timer); clearTimeout(registration); };
  }, [job, owner, attached]);

  const stage = progress?.stage ?? "idle";
  const cancel = async () => {
    if (pending.current || !active.current || owner !== String(account())) return;
    setError("");
    setCancelling(true);
    pending.current = true;
    try {
      // Keep polling while cancellation is pending. A missing acknowledgement
      // allows a manual retry for this job only, never an automatic replay.
      const result = await readWithin(downloadStatus(job, true, owner), 4000, "OptiScaler");
      if (!result.ok) throw new Error(result.error || "취소 요청 실패");
    } catch (e) {
      if (active.current) {
        setCancelling(false);
        setError(e instanceof Error ? e.message : String(e));
      }
    } finally { pending.current = false; }
  };
  return <PanelSectionRow>
    <div role="status">
      <KeyValue label={stages[stage]} value={progress?.version || "v10"} />
      {progress && progress.total > 0 && <>
        {!!progress.resumed && <KeyValue label="이어서 받은 용량" value={bytes(progress.resumed)} />}
        <progress style={{ width: "100%", accentColor: "#42cab9" }} value={progress.received} max={progress.total} />
        <KeyValue label={bytes(progress.received) + " / " + bytes(progress.total)}
          value={Math.min(100, Math.floor(progress.received * 100 / progress.total)) + "% · " + bytes(progress.speed) + "/s"} />
        <KeyValue label="남은 용량" value={bytes(Math.max(0, progress.total - progress.received))} />
      </>}
    </div>
    {["checking", "downloading", "verifying", "extracting"].includes(stage) &&
      <DialogButton style={{ ...control, width: "100%" }} disabled={cancelling} onClick={() => void cancel()}>
        {cancelling ? "취소 요청 중…" : "다운로드 취소"}
      </DialogButton>}
    {unconfirmed && stage === "idle" && !attached && <>
      <Notice tone="warn">설치 요청이 확인되지 않았습니다. 다시 설치하지 않고 상태만 확인합니다.</Notice>
      <DialogButton style={{ ...control, width: "100%" }}
        onClick={() => { setUnconfirmed(false); panel.checkMissing(); }}>작업 상태 다시 확인</DialogButton>
    </>}
    {error && <Notice tone="error">{error}</Notice>}
  </PanelSectionRow>;
}
