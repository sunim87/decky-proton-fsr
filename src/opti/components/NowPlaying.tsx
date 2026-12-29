import { ButtonItem, PanelSection, PanelSectionRow } from "@decky/ui";
import { useRunningDetail } from "../hooks/useRunningGame";
import { useAutoPlan } from "../hooks/useAutoPlan";
import { useConfig } from "../hooks/useConfig";
import { useLiveStatus } from "../hooks/useLiveStatus";
import type { Game, RunningGame } from "../types";
import { BasicPanel } from "./BasicPanel";
import { Centered, installWarning, KeyValue, Notice, Pill } from "./Common";
import { LiveStats } from "./LiveStats";

/**
 * The running game's controls, first thing on the page.
 *
 * This is the tab that makes the in-game overlay unnecessary: frame generation,
 * the upscaler and the live frame rate, without leaving the Steam UI.
 */
export function NowPlaying({
  runningGame,
  onOpenGame,
  onBrowse,
}: {
  runningGame: RunningGame | null;
  onOpenGame: (game: Pick<Game, "name" | "path" | "appid">) => void;
  onBrowse: () => void;
}) {
  const { detail, resolving, lookupFailed, resolve } = useRunningDetail(runningGame?.appid, runningGame?.gameid);
  const installed = Boolean(detail?.install.installed);
  const targetDir = installed && detail ? detail.install.path : null;
  const config = useConfig(targetDir, installed, runningGame?.appid ?? null);
  const { status: live, refresh } = useLiveStatus(targetDir, Boolean(runningGame));
  // Read-only here: whether a game is in automatic mode is decided where it is
  // set up, not mid-session over a running game.
  const { plan, auto } = useAutoPlan(detail?.path ?? null, detail?.name ?? null, installed);

  if (!runningGame) {
    return (
      <PanelSection title="실행 중인 게임 없음">
        <PanelSectionRow>
          <Notice tone="info">
            게임을 실행하면 해당 게임의 업스케일러와 프레임 생성 설정을 여기에서 확인할 수 있습니다.
          </Notice>
        </PanelSectionRow>
        <PanelSectionRow>
          <ButtonItem layout="below" onClick={onBrowse}>
            게임 찾아보기
          </ButtonItem>
        </PanelSectionRow>
      </PanelSection>
    );
  }

  if (resolving && !detail) return <Centered>정보 확인 중: <span translate="no">{runningGame.name}</span>…</Centered>;

  if (lookupFailed) return (
    <PanelSection {...{translate:"no"}} title={runningGame.name}>
      <PanelSectionRow><Notice tone="warn">게임 정보를 읽지 못했습니다.</Notice></PanelSectionRow>
      <PanelSectionRow><ButtonItem layout="below" onClick={() => void resolve()}>다시 시도</ButtonItem></PanelSectionRow>
    </PanelSection>
  );

  if (!installed) {
    return (
      <PanelSection {...{translate:"no"}} title={runningGame.name}>
        <PanelSectionRow>
          <Notice tone={detail?.install.incomplete_install || detail?.pending_launch ? "warn" : "info"}>
            {detail?.pending_launch ? "시작 옵션 복구 대기" :
              detail?.install.proxy_changed ? "설치 기록과 DLL이 다릅니다. 파일을 덮어쓰지 않았습니다. 게임 폴더를 확인하세요." :
              detail?.install.incomplete_install
              ? "설치 기록은 있지만 OptiScaler 파일을 찾지 못했습니다. 게임 종료 후 설치 위치를 확인하세요."
              : detail ? "이 게임에 아직 OptiScaler가 설치되지 않았습니다."
              : "설치된 Steam 게임으로 확인되지 않아 폴더를 찾지 못했습니다."}
          </Notice>
        </PanelSectionRow>
        <PanelSectionRow>
          <ButtonItem
            layout="below"
            onClick={() => detail ? onOpenGame({ path: detail.path, name: detail.name,
                appid: String(runningGame.appid) }) : onBrowse()}
          >
            {detail ? "OptiScaler 설치 설정" : "게임 찾아보기"}
          </ButtonItem>
        </PanelSectionRow>
      </PanelSection>
    );
  }

  const ffx = detail?.install.fsr4?.ffx;
  const warning = installWarning(detail!.install);

  return (
    <>
      <PanelSection {...{translate:"no"}} title={runningGame.name}>
        <PanelSectionRow>
          <div style={{ padding: "2px 0" }}>
            <div style={{ marginBottom: "4px" }}>
              {warning ? <Pill color="#84521d">점검 필요 · {warning}</Pill>
                : <Pill color="#2f6b3f">OptiScaler {detail!.install.version} · {detail!.install.filename}</Pill>}
              {!live ? null : live.state === "restart_required" ? (
                <Pill>게임 재시작 후 적용</Pill>
              ) : live?.attached ? (
                <Pill color="#2f6b3f">실시간</Pill>
              ) : (
                <Pill color="#5a4a20">연결 안 됨</Pill>
              )}
            </div>
            {/* The version OptiScaler's own FFX Settings box prints. */}
            {ffx?.version ? (
              <KeyValue
                label="FidelityFX"
                value={`${ffx.version}${ffx.fsr4_capable ? " · FSR 4 사용 가능" : ""}`}
              />
            ) : null}
          </div>
        </PanelSectionRow>
      </PanelSection>

      <LiveStats live={live} />

      {config.error || detail!.install.ini_present === false ? <PanelSection><PanelSectionRow>
        <Notice tone="error">{config.error || "설정 파일을 복원했다면 다시 읽어 주세요."}</Notice>
      </PanelSectionRow><PanelSectionRow>
        <ButtonItem layout="below" disabled={config.loading || config.pendingSave || config.retrying}
          onClick={() => detail!.install.ini_present === false ? resolve() : void config.retry()}>
          {config.retrying ? "설정 읽는 중…" : "설정 다시 읽기"}
        </ButtonItem>
      </PanelSectionRow></PanelSection> : null}
      {config.loading ? (
        <Centered>설정 읽는 중…</Centered>
      ) : (
        <BasicPanel
          values={config.values}
          gpu={detail!.gpu}
          ffx={ffx}
          disabled={config.readFailed || config.pendingSave || config.retrying || detail!.install.ini_present === false}
          live={live}
          targetDir={detail!.install.path}
          plan={plan}
          auto={auto}
          onLiveChanged={() => void refresh()}
          fsr4Build={config.fsr4Build}
          fsr4Sdk={config.fsr4Sdk}
          onApply={config.setOptions}
        />
      )}

      {config.pendingSave ? <Centered>설정 저장 중…</Centered> : null}
      {config.dirty && !config.pendingSave && !config.error ? (
        <PanelSection><PanelSectionRow><Notice>설정 저장 완료 · 게임을 다시 시작해야 적용됩니다.</Notice></PanelSectionRow></PanelSection>
      ) : null}

      <PanelSection>
        <PanelSectionRow>
          <ButtonItem
            layout="below"
            onClick={() =>
              onOpenGame({
                path: detail!.path,
                name: detail!.name,
                appid: String(runningGame.appid),
              })
            }
          >
            전체 설정 및 모니터링
          </ButtonItem>
        </PanelSectionRow>
      </PanelSection>
    </>
  );
}
