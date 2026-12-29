import { t } from "../../locale";
import { ButtonItem, PanelSection, PanelSectionRow } from "@decky/ui";
import { useRef, useState } from "react";
import type { MonitorReport } from "../types";

// Only emit bounded numeric fields and labels we define. Never serialize the
// underlying report, log lines, paths, arbitrary INI values or launch options.
const unknown = "미확인";
function label(value: unknown, labels: Record<string, string>) {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(labels, value)
    ? labels[value] : unknown;
}
function version(value?: string | null) {
  if (typeof value === "string" && /^v?10\.\d{1,3}\.\d{1,4}(?:-pre\d{1,2})?_\d{8}_[a-f0-9]{7,40}$/i.test(value)) return value;
  return typeof value === "string" && /^v?\d{1,3}\.\d{1,3}\.\d{1,4}(?:-final|-pre\d{1,2})?$/i.test(value)
    ? value : unknown;
}
function backend(value?: string | null) {
  return typeof value === "string" && /^(?:auto|fsr[234]?|(?:fsr(?:21|22|31)|ffx|xess)(?:_12)?|dlss|native|off)$/i.test(value)
    ? value : unknown;
}
export function int8Label(value?: string) {
  return label(value, { auto: "자동", FP8: "FP8", "0": "강제 적용 끔", "1": "INT8", "2": "RDNA 2 INT8", "3": "INT8 Lite" });
}
export function makeSummary(report: MonitorReport, plugin?: string | null, installed?: string | null) {
  const config = report.configured ?? {};
  const log = report.state ?? {};
  const count = (n: number) => Number.isSafeInteger(n) && n >= 0 ? n : 0;
  const lines = [
    "Decky OptiScaler " + version(plugin),
    t("OptiScaler 설치 기록 · ") + version(installed),
  ];
  if (report.config_error) lines.push("INI 설정 확인 불가");
  else lines.push(
    "INI 설정 · 다음 실행 기준",
    "DX11 " + backend(config.dx11_upscaler) + " / DX12 " + backend(config.dx12_upscaler),
    "Vulkan " + backend(config.vulkan_upscaler),
    t("FSR 4 강제 모델 · ") + int8Label(config.fsr4_int8),
    t("프레임 생성 · ") + label(config.fg_enabled, { true: "켬", false: "끔", auto: "자동" }),
  );
  if (report.log_mode) {
    lines.push("별도 로그 설정 · 기본 파일 진단 제외");
  } else if (report.log_present && report.log_size > 0) {
    lines.push(
      "마지막 로그" + (report.older_than_ini ? t(" · 설정 저장 전") : "") + (report.log_partial ? t(" · 일부만 확인") : ""),
      "OptiScaler " + version(log.optiscaler_version) + " · " +
        label(log.startup, { loaded: "로드 기록", initialized: "초기화 완료", ended: "종료 기록" }),
      "업스케일러 " + backend(log.upscaler) + " · " +
        label(log.upscaler_event, { attempt: "생성 시도", changed: "변경 성공", failed: "생성 실패" }),
      "오류 " + (count(report.counts?.error) + count(report.counts?.critical)) +
        " · 경고 " + count(report.counts?.warning),
    );
  } else lines.push("로그 기록 없음");
  return lines.map(t).join("\n");
}

export function DiagnosticSummary({ text }: { text: string }) {
  const [result, setResult] = useState("");
  const [busy, setBusy] = useState(false);
  const preview = useRef<HTMLTextAreaElement>(null);
  async function copy() {
    if (busy) return;
    setBusy(true);
    try {
      await navigator.clipboard.writeText(text);
      setResult("표시된 요약을 복사했습니다.");
    } catch {
      setResult("자동 복사가 제한되어 있습니다. 위 내용을 직접 복사하세요.");
      preview.current?.select();
    } finally {
      setBusy(false);
    }
  }
  return (
    <PanelSection title="진단 요약 미리보기">
      <PanelSectionRow>
        <div style={{ width: "100%", minWidth: 0, fontSize: 13, lineHeight: 1.5 }}>
          열었을 때의 값입니다. 게임 이름, 경로, 실행 옵션과 원문 로그는 제외합니다.
          <textarea ref={preview} data-summary-preview="" aria-label="복사할 진단 요약" readOnly value={text}
            rows={text.split("\n").length} style={{ display: "block", width: "100%", boxSizing: "border-box",
              background: "#0e1823", color: "#dbeafa", border: "1px solid #496782", padding: "8px 10px",
              borderRadius: 4, margin: "8px 0", resize: "none", userSelect: "text", font: "inherit" }} />
          <div role="status">{result}</div>
        </div>
      </PanelSectionRow>
      <PanelSectionRow>
        <ButtonItem layout="below" disabled={busy} onClick={() => void copy()}>요약 복사</ButtonItem>
      </PanelSectionRow>
    </PanelSection>
  );
}
