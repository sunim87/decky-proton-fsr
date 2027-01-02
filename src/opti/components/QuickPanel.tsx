import { ButtonItem, DialogButton, Focusable, PanelSection, PanelSectionRow } from "@decky/ui";
import { FaBookOpen, FaThLarge } from "react-icons/fa";
import { Btn, Icon, Row } from "../../components";
import type { Game as SelectedGame } from "../../steam";
import { openManager } from "../navigation";
import { useLayoutEffect, useRef, useState } from "react";
import { useAutoPlan } from "../hooks/useAutoPlan";
import { useConfig } from "../hooks/useConfig";
import { useLiveStatus } from "../hooks/useLiveStatus";
import { useGameRestart, useRunningDetail } from "../hooks/useRunningGame";
import type { Game, GameDetail, LiveStatus, RunningGame } from "../types";
import { BasicPanel } from "./BasicPanel";
import { GamesList, type LibraryView } from "./GamesList";
import { missingIssue } from "./LibraryRows";
import { LiveTiles } from "./LiveStats";
import { TabStrip } from "./TabStrip";
import { Centered, installWarning, Notice, Pill } from "./Common";
import { MULTIPLIER_KEY, MULTIPLIER_SECTION, supportsMultiplier } from "../config/basic";
import { curatedLabel } from "../config/labels";

/**
 * The Quick Access panel: the plugin's front door, opened over a running game.
 *
 * Two tabs, because those are the two things worth doing without leaving the
 * game — change what the running game is doing, or pick a different game to set
 * up. Everything else (all the INI options, monitoring, library management)
 * lives on the full page, which this hands off to.
 *
 * It is deliberately terse. This column is ~310px wide and is read with a game
 * running behind it, so the explanations live on the full page and what is here
 * is the controls, their current state, and nothing else.
 */
export function QuickPanel({
  selected,
  runningGame,
  onOpenManager,
  notice,
}: Readonly<{
  /** Shown under the links of the Games tab, out of the way of a running game. */
  notice?: React.ReactNode;
  selected?: SelectedGame | null;
  runningGame: RunningGame | null;
  onOpenManager: (gamePath?: string, gameName?: string, appid?: string) => void;
}>) {
  // Land on the running game when there is one; otherwise the list is the only
  // thing this panel can usefully show.
  const view = useRef<LibraryView | null>(null);
  const [tab, setTab] = useState(runningGame ? "now" : "games");
  const [games, setGames] = useState<Game[]>([]);
  // Read the list's scan rather than starting a second game-folder inspection.
  const matches = selected && !selected.shortcut ? games.filter(g => g.appid === String(selected.id)) : [];
  const row = matches.length === 1 ? matches[0] : null;
  const issue = row && missingIssue(row);

  return (
    <>
    {selected && <Btn cls="game" onClick={() => onOpenManager(row?.path, selected.name, String(selected.id))}>
      <span className="tile"><Icon name="pad" size={21} /></span>
      <span className="grow"><span className="gname">{selected.name}</span>
        <span className="detail">{selected.shortcut ? "비 Steam" : "Steam"} · {selected.id} · 설정 열기</span>
        {row && <span className="detail" style={{overflowWrap:"anywhere"}}>
          {issue ? <strong>{issue}</strong> :
           row.installed ? <>
             {row.needs_attention ? "점검 필요" : "설치됨"}
             <span translate="no">{[row.installed_version,row.filename].filter(Boolean).map(s => " · " + s).join("")}</span>
           </> : "미설치"}
        </span>}
      </span>
      <Icon name="right" size={15} />
    </Btn>}
    <div className="optiQuick stack">
      {runningGame && (
        <TabStrip
          tabs={[{ id: "now", title: "플레이 중" }, { id: "games", title: "게임" }]}
          active={tab} onChange={setTab}
        />
      )}

      {tab === "now" && runningGame ? (
        <NowPlayingTab
          key={runningGame?.appid ?? "idle"}
          runningGame={runningGame}
          onOpenManager={onOpenManager}
          onBrowse={() => setTab("games")}
        />
      ) : (
        <>
          <QuickLinks onManage={() => onOpenManager()} />
          {notice}
          <div className="card optiLibrary">
          <div className="h heading"><Icon name="pad" />게임 목록</div>
          <GamesList
            view={view}
            onScan={setGames}
            runningId={runningGame?.appid}
            restoreOnReturn
            onOpenGame={(game: Game) =>
              onOpenManager(game.path, game.name, game.appid ?? undefined)
            }
          />
          </div>
        </>
      )}
    </div>
    </>
  );
}

/** Keep both exits reachable even with several pages of games. */
function QuickLinks({ onManage }: { onManage: () => void }) {
  return (
    <div className="card main">
      <div className="h heading"><Icon name="mark" /><span className="grow">OptiScaler</span></div>
      <Row cls="optiLinks">
      <DialogButton className="b primary" data-quick-link="manage"
        onClick={onManage} onOKActionDescription="전체 관리 화면 열기">
        <FaThLarge size={12} /> 전체 설정
      </DialogButton>
      <DialogButton className="b" data-quick-link="compatibility"
        onClick={() => openManager({ section: "compatibility" })} onOKActionDescription="위키 호환성 검색">
        <FaBookOpen size={13} /> 호환성
      </DialogButton>
      </Row>
    </div>
  );
}

function NowPlayingTab({
  runningGame,
  onOpenManager,
  onBrowse,
}: Readonly<{
  runningGame: RunningGame | null;
  onOpenManager: (gamePath?: string, gameName?: string, appid?: string) => void;
  onBrowse: () => void;
}>) {
  const { detail, resolving, lookupFailed, resolve } = useRunningDetail(runningGame?.appid, runningGame?.gameid);
  const installed = Boolean(detail?.install.installed);
  const targetDir = installed && detail ? detail.install.path : null;
  // Re-read after the game exits so overlay-side Save is not overwritten.
  const config = useConfig(targetDir, installed, runningGame?.appid ?? null);
  const notFound = !detail && !resolving && !lookupFailed;
  const canRestart = config.dirty && !config.pendingSave && !config.loading && !config.error && !config.readFailed;
  const restart = useGameRestart(runningGame, canRestart ? targetDir : null, config.clearDirty);
  // This tab is only ever shown over a running game, so the live channel is
  // always worth polling here.
  const { status: live, refresh: refreshLive } = useLiveStatus(targetDir, Boolean(runningGame));
  // Read-only over a running game: the mode is chosen on the full page, where
  // the plan it comes from can actually be read.
  const { plan, auto } = useAutoPlan(detail?.path ?? null, detail?.name ?? null, installed);

  // Park a disappearing retry on Now Playing only until the next control is ready.
  const status = useRef<HTMLDivElement>(null);
  const retryFocus = useRef<{source: Element; controller: AbortController} | null>(null);
  useLayoutEffect(() => () => retryFocus.current?.controller.abort(), [runningGame?.gameid]);
  const retry = (read: () => void) => {
    const root = status.current?.closest(".optiQuick");
    const doc = root?.ownerDocument;
    retryFocus.current?.controller.abort();
    if (doc && root?.contains(doc.activeElement) && doc.activeElement?.matches("button:not(.optiStrip button)")) {
      const controller = new AbortController();
      retryFocus.current = {source:doc.activeElement, controller};
      const cancel = () => controller.abort();
      const options = {capture:true, signal:controller.signal};
      for (const event of ["pointerdown","keydown","wheel","vgp_ondirection","vgp_onbuttondown","visibilitychange"])
        doc.addEventListener(event, cancel, options);
      doc.addEventListener("focusin", () => {
        if (doc.activeElement !== root.querySelector(".optiStrip button.active")) cancel();
      }, options);
      doc.defaultView?.addEventListener("blur", cancel, {signal:controller.signal});
    }
    read();
  };
  useLayoutEffect(() => {
    const pending = retryFocus.current;
    const root = status.current?.closest(".optiQuick");
    if (!root || !pending || pending.controller.signal.aborted) return;
    const doc = root.ownerDocument;
    const tab = root.querySelector<HTMLElement>(".optiStrip button.active");
    if (doc.hidden || (doc.activeElement !== doc.body && doc.activeElement !== tab && doc.activeElement !== pending.source) ||
        Array.from(doc.querySelectorAll('[role="dialog"],[aria-modal="true"],dialog[open]'))
          .some(d => !d.contains(root) && d.getClientRects().length)) return pending.controller.abort();
    const waiting = resolving || config.loading || config.retrying;
    if (!waiting) pending.controller.abort();
    const next = !waiting && Array.from(root.querySelectorAll<HTMLElement>('button:not(.optiStrip button),select,input,[role="combobox"]'))
      .find(n => !n.matches(':disabled,[aria-disabled="true"]') && n.getClientRects().length);
    (next || tab)?.focus();
  });

  if (!runningGame) {
    return (
      <PanelSection title="실행 중인 게임 없음">
        <PanelSectionRow>
          <ButtonItem layout="below" onClick={onBrowse}>
            게임 찾아보기
          </ButtonItem>
        </PanelSectionRow>
      </PanelSection>
    );
  }

  // Only meaningful on the XeSS frame generator, which is the one that can do
  // more than 2X; anywhere else it would be a number that means nothing.
  const multiplier = supportsMultiplier(config.values)
    ? config.values[MULTIPLIER_SECTION]?.[MULTIPLIER_KEY]
    : null;
  const fgSub = multiplier
    ? curatedLabel(`${MULTIPLIER_SECTION}.${MULTIPLIER_KEY}`, multiplier)
    : undefined;

  return (
    <>
      <PanelSection {...{translate:"no"}} title={runningGame.name}>
        {installed && live?.attached ? (
          <PanelSectionRow>
            <LiveTiles live={live} fgSub={fgSub} />
          </PanelSectionRow>
        ) : null}
        <PanelSectionRow>
          <div ref={status} style={{ padding: "2px 0" }}>
            {!resolving && detail?.pending_launch ? <Pill color="#84521d">시작 옵션 복구 대기</Pill> :
              <InstallPill install={detail?.install} resolving={resolving} />}
            {installed ? <LivePill live={live} /> : null}
          </div>
        </PanelSectionRow>
      </PanelSection>

      {resolving ? <Centered>게임 정보 확인 중…</Centered> : null}

      {!resolving && lookupFailed ? (
        <PanelSection>
          <PanelSectionRow><Notice tone="warn">게임 정보를 읽지 못했습니다.</Notice></PanelSectionRow>
          <PanelSectionRow><ButtonItem layout="below" onClick={() => retry(resolve)}>다시 시도</ButtonItem></PanelSectionRow>
        </PanelSection>
      ) : null}
      {!resolving && notFound ? (
        <PanelSection>
          <PanelSectionRow>
            <Notice tone="warn">설치된 Steam 게임이 아닙니다. 게임 폴더를 라이브러리로 추가하세요.</Notice>
          </PanelSectionRow>
          <PanelSectionRow>
            <ButtonItem layout="below" onClick={() => onOpenManager()}>
              게임 관리
            </ButtonItem>
          </PanelSectionRow>
        </PanelSection>
      ) : null}

      {!resolving && !notFound && !lookupFailed && !installed ? (
        <PanelSection>
          <PanelSectionRow>
            <ButtonItem
              layout="below"
              onClick={() =>
                onOpenManager(detail?.path, detail?.name, String(runningGame.appid))
              }
            >
              OptiScaler 설치 설정
            </ButtonItem>
          </PanelSectionRow>
        </PanelSection>
      ) : null}

      {installed && detail ? (
        <>
          {/* A write the backend would not take reaches neither the file nor
              the running game, and this is the surface those changes are made
              from, so it has to say so rather than leave the control looking
              as if it worked. */}
          {config.error || detail.install.ini_present === false ? (
            <PanelSection>
              <PanelSectionRow>
                <Notice tone="error">{config.error || "설정 파일을 복원했다면 다시 읽어 주세요."}</Notice>
              </PanelSectionRow>
              <PanelSectionRow>
                <ButtonItem layout="below" disabled={config.loading || config.pendingSave || config.retrying}
                  onClick={() => retry(detail.install.ini_present === false ? resolve : config.retry)}>
                  {config.retrying ? "설정 읽는 중…" : "설정 다시 읽기"}
                </ButtonItem>
              </PanelSectionRow>
            </PanelSection>
          ) : null}

          {config.loading ? (
            <Centered>설정 읽는 중…</Centered>
          ) : (
            <BasicPanel
              disabled={config.readFailed || config.pendingSave || config.retrying || detail.install.ini_present === false}
              values={config.values}
              gpu={detail.gpu}
              live={live}
              ffx={detail.install.fsr4?.ffx}
              targetDir={detail.install.path}
              plan={plan}
              auto={auto}
              compact
              onLiveChanged={() => void refreshLive()}
              fsr4Build={config.fsr4Build}
              fsr4Sdk={config.fsr4Sdk}
              onApply={config.setOptions}
            />
          )}

          {config.pendingSave ? <Centered>설정 저장 중…</Centered> : null}
          {canRestart ? (
            <PanelSection>
              <PanelSectionRow>
                <ButtonItem
                  layout="below"
                  onClick={restart}
                >
                  적용하려면 게임 다시 시작
                </ButtonItem>
              </PanelSectionRow>
            </PanelSection>
          ) : null}

          <PanelSection>
            <PanelSectionRow>
              <ButtonItem
                layout="below"
                onClick={() =>
                  onOpenManager(detail.path, detail.name, String(runningGame.appid))
                }
              >
                전체 설정 및 로그
              </ButtonItem>
            </PanelSectionRow>
          </PanelSection>
        </>
      ) : null}
    </>
  );
}

/** Whether OptiScaler is set up for this game, and under which name. */
function InstallPill({
  install,
  resolving,
}: Readonly<{ install?: GameDetail["install"]; resolving: boolean }>) {
  if (resolving) return <Pill>확인 중…</Pill>;
  if (!install) return <Pill>설치 여부 미확인</Pill>;
  if (install.proxy_changed) return <Pill color="#84521d">DLL 변경 감지</Pill>;
  if (install.incomplete_install) return <Pill color="#84521d">{install.recorded_filename
    ? "DLL 누락 · 재설치 필요" : "설치 불완전 · 재설치 확인"}</Pill>;
  if (!install.installed) return <Pill>미설치</Pill>;
  const warning = installWarning(install);
  if (warning) return <Pill color="#84521d">점검 필요 · {warning}</Pill>;
  return <Pill color="#245747">설치됨{install.version ? " · " + install.version : ""}{install.filename ? " · " + install.filename : ""}</Pill>;
}

/** Whether the in-game plugin is answering, shown wherever the game is. */
function LivePill({ live }: Readonly<{ live: LiveStatus | null }>) {
  if (!live) return null;
  if (live.state === "restart_required") return <Pill>게임 재시작 후 적용</Pill>;
  if (live.attached) {
    // An in-game plugin older than the one this build ships attaches and
    // answers normally, so the only sign of it is what it leaves out. Say so
    // here; the Setup tab's Logs page explains it and offers the reinstall.
    if (live.asi_current === false) return <Pill color="#5a4a20">실시간 · 구버전</Pill>;
    return <Pill color="#2f6b3f">실시간{live.can_switch_upscaler ? "" : " · 프레임 생성만 지원"}</Pill>;
  }
  if (!live.asi_installed) return <Pill color="#5a4a20">실시간 제어 꺼짐</Pill>;
  return <Pill color="#5a4a20">연결 안 됨</Pill>;
}
