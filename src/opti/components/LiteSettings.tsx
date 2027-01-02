import { useEffect, useRef, useState } from "react";
import { ButtonItem, PanelSection, PanelSectionRow } from "@decky/ui";
import { toaster } from "../../locale/toast";
import { liteVariant, requestsLite, type LiteMode } from "../config/basic";
import { LITE_MODES, releaseDate, useFastLite, type FastLite, type FastLiteProps } from "../hooks/useFastLite";
import type { ConfigValues } from "../types";
import { KeyValue, Notice } from "./Common";

interface Props extends FastLiteProps {
  running: boolean;
  values: ConfigValues;
  /** The rest of the tab, given the Lite DLLs its upscaler list may offer. */
  children?: (lite: { modes: LiteMode[]; pick: (mode: LiteMode) => void } | null) => React.ReactNode;
}

/** The Lite DLL in this game, its updates and the ways back, beside the settings that use it. */
export function LiteSettings({ running, values, children, ...props }: Readonly<Props>) {
  const locked = Boolean(props.locked) || running;
  // Saving an option or leaving the game changes OptiScaler.ini, and with it
  // the state a file change has to be confirmed against.
  const [inspection, setInspection] = useState(0);
  const wasLocked = useRef(locked);
  useEffect(() => {
    if (wasLocked.current && !locked) setInspection((count) => count + 1);
    wasLocked.current = locked;
  }, [locked]);
  const current = useFastLite({ ...props, locked, inspection });
  // Keep the last answer on screen while the files are checked again.
  const last = useRef(current);
  if (current.report || current.error) last.current = current;
  const lite = { ...last.current, ready: current.ready, recheck: current.recheck };
  const { choices, build, ready } = lite;
  const pick = (mode: LiteMode) => {
    const choice = choices.find((item) => item.variant === mode);
    if (running) {
      toaster.toast({ title: "게임 실행 중에는 바꿀 수 없습니다", body: "게임을 종료한 뒤 다시 선택하세요." });
    } else if (!ready) {
      toaster.toast({ title: "설치 파일 확인 중", body: "잠시 후 다시 선택하세요." });
    } else if (mode === "stock") lite.restore();
    else if (choice) lite.apply(choice);
  };
  const offered = choices.length > 0
    ? { modes: ["stock" as const, ...choices.map((item) => item.variant)], pick } : null;
  return (
    <>
      {children?.(offered)}
      <Status lite={lite} running={running} values={values} id={build?.id} />
    </>
  );
}

function Status({ lite, running, values, id }: Readonly<{
  lite: FastLite; running: boolean; values: ConfigValues; id?: string | null;
}>) {
  const { choices, build, update, previous, ready, error } = lite;
  const variant = liteVariant(id);
  if (!error && !choices.length && !variant && !update && !previous) return null;
  const release = build?.release;
  const installed = variant ? [LITE_MODES[variant].name, release && releaseDate(release)].filter(Boolean).join(" · ")
    : build?.id === "bundled" ? "AMD 기본 DLL" : build ? "미등록 빌드" : "미확인";
  return (
    <PanelSection title="FSR 4.1.2 Lite 빌드">
      <PanelSectionRow>
        <div style={{ padding: "2px 0" }}>
          <KeyValue label="게임에 설치된 DLL" value={installed} />
          {build ? <KeyValue label="현재 업스케일러 설정"
            value={requestsLite(values, variant ? "1" : "3") ? "Lite 사용" : "Lite 사용 안 함"} /> : null}
          {variant ? <KeyValue label="업데이트" value={update
            ? "업데이트 가능 · " + releaseDate(update.release ?? "") : "검증된 최신 빌드"} /> : null}
        </div>
      </PanelSectionRow>
      {running ? (
        <PanelSectionRow><Notice tone="info">DLL은 게임을 종료한 뒤에만 바꿀 수 있습니다.</Notice></PanelSectionRow>
      ) : null}
      {error ? <>
        <PanelSectionRow><Notice tone="error" title="설치 파일 검사 실패">{error}</Notice></PanelSectionRow>
        <PanelSectionRow><ButtonItem layout="below" onClick={() => void lite.recheck()}>설치된 파일 다시 검사</ButtonItem></PanelSectionRow>
      </> : null}
      {update ? (
        <PanelSectionRow>
          <ButtonItem layout="below" disabled={!ready} onClick={() => lite.apply(update, true)}
            description="같은 모드의 새 빌드로 바꿉니다. 업스케일러 설정은 유지됩니다.">
            {"최신 고속 빌드로 업데이트 · " + releaseDate(update.release ?? "")}
          </ButtonItem>
        </PanelSectionRow>
      ) : null}
      {previous ? (
        <PanelSectionRow>
          <ButtonItem layout="below" disabled={!ready} onClick={() => lite.apply(previous, true)}
            description={[LITE_MODES[previous.variant].name, releaseDate(previous.release ?? "")].filter(Boolean).join(" · ")}>
            이전 고속 빌드로 되돌리기
          </ButtonItem>
        </PanelSectionRow>
      ) : null}
      {variant ? (
        <PanelSectionRow>
          <ButtonItem layout="below" disabled={!ready} onClick={lite.restore}
            description="게임 종료 후 SDK 2.4와 FSR 4.1.2 INT8 Lite를 복원합니다.">
            기본 업스케일러 복원
          </ButtonItem>
        </PanelSectionRow>
      ) : null}
    </PanelSection>
  );
}
