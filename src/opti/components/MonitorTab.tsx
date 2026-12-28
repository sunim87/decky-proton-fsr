import { language } from "../../locale/language";
import {
  ButtonItem, ConfirmModal, DialogButton, Focusable, PanelSection, PanelSectionRow,
  ToggleField, showModal,
} from "@decky/ui";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { clearLog, getMonitor, setLogging } from "../api";
import { DiagnosticSummary, int8Label, makeSummary } from "./DiagnosticSummary";
import { forgetWrites } from "../config/writeRecord";
import { logCleared, watchMonitor } from "../hooks/monitorEvents";
import { valueLabel } from "../config/koValues";
import type { MonitorReport } from "../types";
import { KeyValue, Notice, Pill } from "./Common";

const REFRESH_MS = 3000;
const PAGE_SIZE = 6;
const LEVELS: Record<string, string> = {
  error: "오류", critical: "심각", warning: "경고", info: "정보", debug: "디버그", trace: "추적",
};
const UP_EVENTS: Record<string, string> = {
  attempt: "생성 시도", changed: "변경 성공", failed: "생성 실패",
};
const STARTUP: Record<string, string> = {
  loaded: "로드 기록만 확인", initialized: "초기화 완료", ended: "종료 기록 확인",
};
const buttonStyle = {
  flex: "1 1 0", minWidth: 0, padding: "7px 4px", fontSize: 13, lineHeight: 1.4,
};
const buttonRow = { display: "flex", gap: 6, width: "100%" };

interface Props {
  targetDir: string;
  pluginVersion?: string | null;
  installedVersion?: string | null;
  live: boolean;
  onNeedsRestart: () => void;
}

export function MonitorTab(props: Props) {
  // Do not reuse a previous game's log, controls or pending requests.
  return <GameMonitor key={props.targetDir} {...props} />;
}

function GameMonitor({ targetDir, live, onNeedsRestart, pluginVersion, installedVersion }: Props) {
  const [snapshot, setSnapshot] = useState<{ text: string; fromLog: boolean } | null>(null);
  const [logCycle, setLogCycle] = useState(0);
  const previous = useRef<MonitorReport | null>(null);
  const [report, setReport] = useState<MonitorReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [readError, setReadError] = useState(false);
  const [actionError, setActionError] = useState("");
  const [expanded, setExpanded] = useState(false);
  const active = useRef(false);
  const reading = useRef(false);
  const writing = useRef(false);
  const sequence = useRef(0);
  const clearRequest = useRef<object | null>(null);

  const refresh = useCallback(async () => {
    if (!active.current || reading.current || writing.current) return;
    const id = ++sequence.current;
    reading.current = true;
    try {
      const next = await getMonitor(targetDir);
      if (id !== sequence.current) return;
      const prior = previous.current;
      previous.current = next;
      // A restart may occur between Steam polls. A new banner can also be
      // appended without replacing the file. Do not mix these two previews.
      if (prior && (next.log_path !== prior.log_path || next.log_present !== prior.log_present ||
          next.log_mode !== prior.log_mode || next.log_file_id !== prior.log_file_id ||
          next.log_size < prior.log_size || (next.log_session && next.log_session !== prior.log_session) ||
          (next.log_size === prior.log_size && next.log_revision !== prior.log_revision))) {
        clearRequest.current = null;
        // A missing log can be temporary. Keep the frozen copy available
        // until an actual replacement is visible, with a warning below.
        if (next.log_present || next.log_path !== prior.log_path || next.log_mode !== prior.log_mode) setSnapshot(null);
        setLogCycle(value => value + 1);
      }
      if (next.error || !next.log_present || !next.log_revision) clearRequest.current = null;
      setReport(next);
      setReadError(Boolean(next.error));
      if (next.error) setSnapshot(null);
    } catch {
      if (id === sequence.current) {
        previous.current = null;
        clearRequest.current = null;
        setReadError(true);
        setSnapshot(null);
        setReport(null);
      }
    } finally {
      if (id === sequence.current) reading.current = false;
    }
  }, [targetDir]);

  useLayoutEffect(() => {
    // Starting or stopping the same game does not change its folder. Discard
    // the old session before paint but let any in-flight settings write finish.
    setReport(null);
    setSnapshot(null);
    setReadError(false);
    setActionError("");
    setExpanded(false);
    active.current = true;
    void refresh();
    const stop = watchMonitor(targetDir, () => {
      // A write refreshes its own report in finally. Other panels need to
      // supersede a read that may have started before the change.
      if (writing.current) return;
      clearRequest.current = null;
      reading.current = false;
      void refresh();
    });
    const timer = live ? window.setInterval(() => void refresh(), REFRESH_MS) : undefined;
    return () => {
      stop();
      active.current = false;
      previous.current = null;
      clearRequest.current = null;
      ++sequence.current;
      reading.current = false;
      window.clearInterval(timer);
    };
  }, [refresh, live, targetDir]);

  async function update(logging: boolean | "clear", revision?: string) {
    if (!active.current || writing.current) return;
    clearRequest.current = null;
    writing.current = true;
    const id = ++sequence.current;
    reading.current = false;
    setBusy(true);
    setActionError("");
    try {
      const result = logging === "clear"
        ? await clearLog(targetDir, revision) : await setLogging(targetDir, logging, report?.logging_revision);
      if (!result.ok) {
        if (logging !== "clear" && result.error && active.current && id === sequence.current) {
          setActionError(result.error);
          return;
        }
        throw new Error(result.error);
      }
      if (logging === "clear") logCleared(targetDir);
      if (active.current && id === sequence.current) {
        // A successful write invalidates the frozen preview, unlike a routine poll.
        setSnapshot(null);
        if (logging !== "clear") onNeedsRestart();
      } else if (logging !== "clear") {
        // A closed tab cannot request a restart. Let the current readers
        // for this folder reconcile the committed settings instead.
        forgetWrites(targetDir);
      }
    } catch {
      if (active.current && id === sequence.current) setActionError(logging === "clear"
        ? "로그가 바뀌었거나 비울 수 없습니다. 새 기록과 쓰기 권한을 확인하세요."
        : "로그 설정을 저장하지 못했습니다. 설치 상태와 쓰기 권한을 확인하세요.");
    } finally {
      writing.current = false;
      await refresh();
      if (active.current) setBusy(false);
    }
  }

  function confirmClear() {
    if (!active.current || writing.current || !report?.log_revision) return;
    const request = {};
    clearRequest.current = request;
    showModal(
      <ConfirmModal
        strTitle="로그를 비울까요?"
        strOKButtonText="로그 비우기"
        strCancelButtonText="취소"
        onOK={() => {
          if (clearRequest.current === request) void update("clear", report.log_revision);
        }}
        onCancel={() => {
          if (clearRequest.current === request) clearRequest.current = null;
        }}
      >
        이 게임의 OptiScaler.log 기록을 모두 지웁니다. 지운 기록은 복구할 수 없습니다.
      </ConfirmModal>
    );
  }

  const loggingOn = report?.logging_enabled?.toLowerCase() === "true";
  const state = report?.state ?? {};
  const present = report?.log_present && report.log_size > 0;
  const cleared = report?.log_present && !report.log_size;
  const errors = (report?.counts?.error ?? 0) + (report?.counts?.critical ?? 0);
  const warnings = report?.counts?.warning ?? 0;
  const startup = STARTUP[state.startup ?? ""] ?? "초기화 미확인";
  const modified = report?.log_modified
    ? new Date(report.log_modified * 1000).toLocaleString(language(), {
        month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit",
      }) : "기록 시각 미상";

  return (
    <>
      <PanelSection title="로그 진단">
        {readError ? (
          <PanelSectionRow>
            <Notice tone="error">로그를 읽지 못했습니다. 파일 접근 권한을 확인하고 다시 시도하세요.</Notice>
          </PanelSectionRow>
        ) : report?.log_mode ? (
          <PanelSectionRow>
            <Notice tone="info" title="별도 로그 설정 사용 중">
              {report.log_mode === "custom_session"
                ? "‘로그 파일명’을 자동으로 바꾸고 ‘단일 로그 파일’을 켜면 "
                : report.log_mode === "session"
                  ? "실행할 때마다 파일을 새로 만듭니다. ‘단일 로그 파일’을 켜면 "
                  : "별도 경로가 지정되어 있습니다. ‘로그 파일명’을 자동으로 바꾸면 "}
              다음 실행부터 기본 파일인 OptiScaler.log를 여기서 확인할 수 있습니다.
            </Notice>
          </PanelSectionRow>
        ) : report && present ? (
          <PanelSectionRow>
            <div style={{ width: "100%", minWidth: 0, overflowWrap: "anywhere", padding: "4px 0" }}>
              <div style={{ fontSize: 12, opacity: 0.8, marginBottom: 6 }}>
                {modified} 기록{live ? " · 3초마다 확인" : ""}
              </div>
              <Pill color={state.startup === "initialized" && !report.older_than_ini ? "#255847" : undefined}>
                {startup}
              </Pill>
              <Pill color={errors ? "#823b40" : undefined}>오류 {errors}</Pill>
              <Pill color={warnings ? "#71501f" : undefined}>경고 {warnings}</Pill>
              <KeyValue label="OptiScaler" value={state.optiscaler_version ?? "버전 미확인"} />
              <KeyValue label="업스케일러" value={
                state.upscaler || state.upscaler_event
                  ? [state.upscaler, UP_EVENTS[state.upscaler_event ?? ""]].filter(Boolean).join(" · ")
                  : "미확인"
              } />
              {state.driver ? <KeyValue label="로드된 DLL" value={state.driver} /> : null}
              <div style={{ fontSize: 12, lineHeight: 1.45, marginTop: 5, color: "#bccddd" }}>
                {report.older_than_ini
                  ? "현재 설정을 저장하기 전의 기록입니다."
                  : report.log_session ? "로그에서 확인된 마지막 실행 기준입니다."
                  : "실행 시작 시점을 확인하지 못했습니다. 이전 기록이 포함될 수 있습니다."}
                {report.log_partial ? " 마지막 512KB만 읽었습니다." : ""}
                {state.driver || /fsr/i.test(state.upscaler ?? "")
                  ? " FSR 모델은 이 기록만으로 확인할 수 없습니다." : ""}
              </div>
            </div>
          </PanelSectionRow>
        ) : (
          <PanelSectionRow>
            <Notice tone="info">
              {!report ? "로그 읽는 중…" : <>
                {cleared ? "로그가 비어 있습니다." : "아직 로그가 없습니다."}
                {!report.config_error && (loggingOn ? " 게임을 다시 실행한 뒤 확인하세요." : " 로그 기록을 켠 뒤 게임을 다시 실행하세요.")}
              </>}
            </Notice>
          </PanelSectionRow>
        )}

        {report?.config_error ? (
          <PanelSectionRow><Notice tone="warn">{report.config_error}</Notice></PanelSectionRow>
        ) : report ? (
          <PanelSectionRow>
            <ToggleField
              label="OptiScaler 로그 기록"
              description={report.log_mode ? "기록 방식과 저장 위치를 유지합니다. 다음 실행부터 적용됩니다." : "다음 게임 실행부터 적용됩니다."}
              checked={loggingOn}
              disabled={busy}
              bottomSeparator="standard"
              onChange={(checked) => void update(checked)}
            />
          </PanelSectionRow>
        ) : null}
        {actionError ? <PanelSectionRow><Notice tone="error">{actionError}</Notice></PanelSectionRow> : null}
        {report || readError ? (
          <PanelSectionRow>
            <Focusable flow-children="horizontal" style={buttonRow}>
              <DialogButton disabled={busy} style={buttonStyle} onClick={() => void refresh()}>
                {readError ? "다시 시도" : "새로고침"}
              </DialogButton>
              {report && !readError ? (
                <DialogButton style={buttonStyle} onClick={() => setExpanded(!expanded)}>
                  {expanded ? "상세 접기" : "상세 · 설정값"}
                </DialogButton>
              ) : null}
              {report && !readError && (
                <DialogButton style={buttonStyle} disabled={busy} onClick={() =>
                  setSnapshot(snapshot ? null : {
                    text: makeSummary(report, pluginVersion, installedVersion), fromLog: Boolean(present),
                  })}>
                  {snapshot ? "요약 닫기" : "진단 요약"}
                </DialogButton>
              )}
            </Focusable>
          </PanelSectionRow>
        ) : null}
      </PanelSection>

      {snapshot && !readError && <>
        {snapshot.fromLog && !report?.log_present && (
          <PanelSection><PanelSectionRow>
            <Notice tone="warn">현재 로그 파일을 찾을 수 없습니다. 아래는 파일이 사라지기 전의 요약입니다.</Notice>
          </PanelSectionRow></PanelSection>
        )}
        <DiagnosticSummary text={snapshot.text} />
      </>}

      {report && expanded && !readError ? (
        <>
          {present ? (
            <PanelSection title="로그에 남은 정보">
              <PanelSectionRow>
                <Focusable style={{ width: "100%", overflowWrap: "anywhere" }}>
                  <KeyValue label="프레임 생성 기록" value={report.frame_generation?.join(", ") || "미확인"} />
                  <KeyValue label="프록시" value={state.proxy ?? "—"} />
                  <KeyValue label="GPU" value={state.gpu ?? "—"} />
                  <KeyValue label="게임" value={state.game_name ?? "—"} />
                  <KeyValue label="실행 파일" value={state.game_exe ?? "—"} />
                  <KeyValue label="게임 버전" value={state.game_version ?? "—"} />
                  <KeyValue label="Wine/Proton" value={state.wine ?? "—"} />
                </Focusable>
              </PanelSectionRow>
            </PanelSection>
          ) : null}
          {!report.config_error && <PanelSection title="INI 설정값 · 다음 실행 기준">
            <PanelSectionRow>
              <Focusable style={{ width: "100%", overflowWrap: "anywhere" }}>
                {Object.entries(report.configured ?? {}).map(([key, value]) => (
                  <KeyValue key={key} label={prettyKey(key)} value={key === "fsr4_int8" ? int8Label(value) : valueLabel(value)} />
                ))}
                {!Object.keys(report.configured ?? {}).length ? "저장된 설정이 없습니다." : null}
              </Focusable>
            </PanelSectionRow>
          </PanelSection>}
        </>
      ) : null}

      {report && present && !readError ? (
        <PanelSection title="최근 로그">
          {report.hints?.map((hint) => (
            <PanelSectionRow key={hint}><Notice tone="warn">{hint}</Notice></PanelSectionRow>
          ))}
          <LogList key={logCycle} report={report} />
          <PanelSectionRow>
            <ButtonItem
              layout="below"
              disabled={busy || !report.log_revision}
              onClick={confirmClear}
            >
              로그 파일 비우기
            </ButtonItem>
          </PanelSectionRow>
        </PanelSection>
      ) : null}
    </>
  );
}

function LogList({ report }: { report: MonitorReport }) {
  const [issues, setIssues] = useState(false);
  const [page, setPage] = useState(0);
  const entries = (issues ? report.problems : report.recent) ?? [];
  const pages = Math.max(1, Math.ceil(entries.length / PAGE_SIZE));
  const current = Math.min(page, pages - 1);
  const end = entries.length - current * PAGE_SIZE;
  const visible = entries.slice(Math.max(0, end - PAGE_SIZE), end).reverse();
  return (
    <>
      <PanelSectionRow>
        <Focusable flow-children="horizontal" style={buttonRow}>
          {[false, true].map((value) => (
            <DialogButton key={String(value)} style={buttonStyle}
              onClick={() => { setIssues(value); setPage(0); }}
              {...({ "aria-pressed": issues === value } as Record<string, unknown>)}>
              {issues === value ? "✓ " : ""}{value ? "오류·경고" : "전체"}
            </DialogButton>
          ))}
        </Focusable>
      </PanelSectionRow>
      <PanelSectionRow>
        <div style={{ fontSize: 12, opacity: 0.8, padding: "5px 0" }}>
          {(report.log_size / 1024).toFixed(1)}KB · {report.total_lines ?? 0}줄 중 최근 {entries.length}건
        </div>
      </PanelSectionRow>
      {pages > 1 ? (
        <PanelSectionRow>
          <Focusable flow-children="horizontal" style={{ ...buttonRow, alignItems: "center", fontSize: 12 }}>
            <DialogButton style={buttonStyle} disabled={current === 0} onClick={() => setPage(current - 1)}>새 기록</DialogButton>
            {current + 1} / {pages}
            <DialogButton style={buttonStyle} disabled={current + 1 >= pages} onClick={() => setPage(current + 1)}>이전 기록</DialogButton>
          </Focusable>
        </PanelSectionRow>
      ) : null}
      {!visible.length ? (
        <PanelSectionRow><Notice>{issues ? "오류와 경고가 없습니다." : "표시할 로그가 없습니다."}</Notice></PanelSectionRow>
      ) : visible.map((entry, index) => (
        <PanelSectionRow key={index}>
          <Notice tone={entry.level === "warning" ? "warn" : ["critical", "error"].includes(entry.level) ? "error" : "info"}>
            <div style={{ opacity: 0.75, fontSize: 12 }}>{entry.time} {LEVELS[entry.level] ?? entry.level}</div>
            <code style={{ fontSize: 12, overflowWrap: "anywhere" }}>{entry.message}</code>
          </Notice>
        </PanelSectionRow>
      ))}
    </>
  );
}

function prettyKey(key: string) {
  const labels: Record<string, string> = {
    fsr4_int8: "FSR 4 강제 모델", fg_enabled: "프레임 생성 활성화", fg_input: "프레임 생성 입력", fg_output: "프레임 생성 출력",
    dx11_upscaler: "DX11 업스케일러", dx12_upscaler: "DX12 업스케일러", vulkan_upscaler: "Vulkan 업스케일러",
    framerate_limit: "프레임 제한", output_scaling: "출력 크기 조정", sharpness_override: "선명도 재정의",
  };
  if (labels[key]) return labels[key];
  return key
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}
