import { useState } from "react";
import { ButtonItem, PanelSection, PanelSectionRow, ToggleField } from "@decky/ui";
import { Btn, Icon, Row } from "../../components";
import { language } from "../../locale/language";
import { LITE_MODES, releaseDate } from "../hooks/useFastLite";
import { useFsr4Games, useFsr4Updates, type Fsr4UpdateState } from "../hooks/useFsr4Updates";
import type { Fsr4Updates } from "../types";
import { KeyValue, Notice } from "./Common";

const UNVERIFIED = "새 버전이 공개됐지만 이 플러그인에서 아직 검증되지 않아 설치할 수 없습니다. 플러그인을 업데이트한 뒤 다시 확인하세요.";

function summary(status: Fsr4Updates) {
  if (!status.new) return "검증된 최신 빌드를 받았습니다.";
  return status.latest.installable
    ? "새 고속 빌드를 받을 수 있습니다. 게임에는 직접 적용할 때만 설치됩니다." : UNVERIFIED;
}

function Changes({ status }: Readonly<{ status: Fsr4Updates }>) {
  const { title, notes, url } = status.latest;
  return (
    <div className="hint fsr4Notes">
      {title ? <div translate="no"><strong>{title}</strong></div> : null}
      {notes ? <div translate="no" style={{ whiteSpace: "pre-wrap", maxHeight: 220, overflowY: "auto" }}>{notes}</div>
        : <div>변경사항은 아래 주소에서 확인하세요.</div>}
      <div translate="no" style={{ overflowWrap: "anywhere" }}>{url}</div>
    </div>
  );
}

function Actions({ state }: Readonly<{ state: Fsr4UpdateState }>) {
  const { status, task } = state;
  const [open, setOpen] = useState(false);
  if (!status) return null;
  const { latest, later, skipped } = status;
  return (
    <>
      <Btn cls="mini" expanded={open} onClick={() => setOpen(!open)}>{open ? "변경사항 닫기" : "변경사항 보기"}</Btn>
      {open && <Changes status={status} />}
      {status.new && <>
        {latest.installable && <Btn cls="primary" disabled={!!task} onClick={() => void state.download()}>
          <Icon name="get" size={15} />{task === "download" ? "다운로드 중…" : "다운로드"}
        </Btn>}
        {skipped || later
          ? <Btn disabled={!!task} onClick={() => void state.choose("resume")}>다시 알림 받기</Btn>
          : <Row cls="optiLinks">
            <Btn disabled={!!task} onClick={() => void state.choose("later")}>나중에</Btn>
            <Btn disabled={!!task} onClick={() => void state.choose("skip")}>이 버전 건너뛰기</Btn>
          </Row>}
      </>}
    </>
  );
}

function Versions({ status }: Readonly<{ status: Fsr4Updates }>) {
  return (
    <>
      <KeyValue label="현재" value={status.current ? releaseDate(status.current) : "받은 빌드 없음"} />
      <KeyValue label="최신" value={releaseDate(status.latest.release)} />
    </>
  );
}

/** On the first screen only while there is something to announce. */
export function Fsr4UpdateNotice({ state, onGames }: Readonly<{ state: Fsr4UpdateState; onGames: () => void }>) {
  const { status, error } = state;
  if (!status?.announce) return null;
  return (
    <div className="card fsr4Update stack">
      <div className="h heading"><Icon name="get" /><span className="grow">FSR 4.1.2 Lite 고속 빌드 업데이트</span></div>
      <Versions status={status} />
      <div className="hint">{summary(status)}</div>
      {error && <div className="warn" role="alert">{error}</div>}
      <Actions state={state} />
      <Btn cls="mini" onClick={onGames}>게임별 상태 보기</Btn>
    </div>
  );
}

/** Versions, games and the manual check, for people who use these builds. */
export function Fsr4UpdateCard({ state, onOpenGame }: Readonly<{
  state: Fsr4UpdateState;
  onOpenGame: (path: string, name: string, appid?: string) => void;
}>) {
  const { status, error, task } = state;
  const { games, failed, retry } = useFsr4Games(Boolean(status?.eligible));
  if (!status?.eligible) return null;
  return (
    <div className="card fsr4Update stack">
      <div className="h heading"><Icon name="get" /><span className="grow">FSR 4.1.2 Lite 고속 빌드</span></div>
      <Versions status={status} />
      <div className="hint">{summary(status)}</div>
      {error && <div className="warn" role="alert">{error}</div>}
      <Actions state={state} />
      {games === null ? <div className="hint">게임별 상태 확인 중…</div>
        : failed ? <>
          <div className="hint">게임별 상태를 읽지 못했습니다.</div>
          <Btn cls="mini" onClick={retry}>게임별 상태 다시 읽기</Btn>
        </>
        : games.length === 0 ? <div className="hint">고속 빌드를 사용하는 게임이 없습니다.</div>
        : games.map((game) => (
          <Btn key={game.path} cls="optiGame" onClick={() => onOpenGame(game.path, game.name, game.appid ?? undefined)}>
            <span className="grow">
              <span className="gname" translate="no">{game.name}</span>
              <span className="detail">
                {LITE_MODES[game.variant]?.name ?? game.variant}{" · " + releaseDate(game.release ?? "")}
                {" · "}{game.changed ? "점검 필요" : game.update ? "업데이트 가능" : "최신 빌드"}
              </span>
            </span>
            <Icon name="right" size={15} />
          </Btn>
        ))}
      <Btn cls="mini" disabled={!!task} onClick={() => void state.check()}>
        {task === "check" ? "업데이트 확인 중…" : "업데이트 확인"}
      </Btn>
    </div>
  );
}

/** The full page's settings: the switch and the check anyone can make by hand. */
export function Fsr4UpdateSettings() {
  const state = useFsr4Updates(false);
  const { status, error, task } = state;
  if (!status) return null;
  // Also for someone without a download: a check by hand must say what it found.
  const unverified = status.supported && !status.latest.installable;
  return (
    <PanelSection title="FSR 4.1.2 Lite 고속 빌드">
      <PanelSectionRow>
        <ToggleField label="새 버전 알림" checked={status.notify} disabled={!!task} bottomSeparator="standard"
          description="고속 빌드를 받은 적이 있을 때만, 플러그인을 열 때 하루 한 번 GitHub에서 새 버전을 확인합니다. 끄면 자동으로 확인하지 않습니다."
          onChange={(checked) => void state.choose(checked ? "on" : "off")} />
      </PanelSectionRow>
      <PanelSectionRow>
        <div style={{ padding: "2px 0" }}>
          <Versions status={status} />
          <KeyValue label="마지막 확인" value={status.checked
            ? <span translate="no">{new Date(status.checked * 1000).toLocaleString(language())}</span> : "아직 확인하지 않음"} />
        </div>
      </PanelSectionRow>
      <PanelSectionRow>
        <Notice tone="info">{!status.supported ? "이 GPU에서는 고속 빌드를 사용할 수 없습니다."
          : status.current ? summary(status) : "이 기기에서 받은 고속 빌드가 없습니다. 자동 확인과 알림은 실행되지 않습니다."}</Notice>
      </PanelSectionRow>
      {unverified ? <>
        {status.current ? null : <PanelSectionRow><Notice tone="warn">{UNVERIFIED}</Notice></PanelSectionRow>}
        <PanelSectionRow><Changes status={status} /></PanelSectionRow>
      </> : null}
      {error ? <PanelSectionRow><Notice tone="warn">{error}</Notice></PanelSectionRow> : null}
      {status.skipped || status.later ? (
        <PanelSectionRow>
          <ButtonItem layout="below" disabled={!!task} onClick={() => void state.choose("resume")}>다시 알림 받기</ButtonItem>
        </PanelSectionRow>
      ) : null}
      <PanelSectionRow>
        <ButtonItem layout="below" disabled={!!task} onClick={() => void state.check()}>
          {task === "check" ? "업데이트 확인 중…" : "업데이트 확인"}
        </ButtonItem>
      </PanelSectionRow>
    </PanelSection>
  );
}
