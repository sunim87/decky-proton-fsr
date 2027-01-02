import {
  ButtonItem,
  DialogButton,
  Field,
  Focusable,
  PanelSection,
  PanelSectionRow,
  Tabs,
} from "@decky/ui";
import { toaster } from "../../locale/toast";
import { useCallback, useEffect, useRef, useState } from "react";
import { applyAutoSettings, getGame } from "../api";
import { TABS } from "../config/tabs";
import { useAutoPlan } from "../hooks/useAutoPlan";
import { useConfig } from "../hooks/useConfig";
import { useGameWork, type GameJob } from "../hooks/useGameWork";
import { useGameRestart } from "../hooks/useRunningGame";
import { useLiveStatus } from "../hooks/useLiveStatus";
import type { GameDetail as GameDetailData, PayloadStatus, RunningGame } from "../types";
import { BasicPanel } from "./BasicPanel";
import { Centered, Notice, Pill } from "./Common";
import { ConfigTab } from "./ConfigTab";
import { DetailHeader, ModeSwitch } from "./DetailHeader";
import { InstallPanel } from "./InstallPanel";
import { useReleaseChoice } from "./ReleasePicker";
import { LiteSettings } from "./LiteSettings";
import { LiveStats } from "./LiveStats";
import { ProfilePanel } from "./ProfilePanel";
import { MonitorTab } from "./MonitorTab";
import { SetupChecklist } from "./SetupChecklist";

const ADVANCED_KEY = "decky-optiscaler:advanced";

function loadAdvanced(): boolean {
  try {
    return window.localStorage.getItem(ADVANCED_KEY) === "1";
  } catch {
    return false;
  }
}

function saveAdvanced(value: boolean) {
  try {
    window.localStorage.setItem(ADVANCED_KEY, value ? "1" : "0");
  } catch {
    /* storage is unavailable in some Steam UI contexts */
  }
}

/**
 * How to read a game again, for work that outlives the tab or page it began on.
 * Keyed by game: a late answer reaches that game's open page or nobody.
 */
const openGames = new Map<string, (withPlan: boolean) => Promise<void>>();

interface Props {
  recovery?: boolean;
  gamePath: string;
  gameName: string;
  appid: string | null;
  status: PayloadStatus | null;
  runningGame: RunningGame | null;
  onBack: () => void;
}

/**
 * The way back out of "Manual setup" and "Logs".
 *
 * A real button rather than a styled `Focusable`: these views open in the Setup
 * tab's place, so B is the page's own back action and cannot be the one that
 * returns here — the row *is* the only way back, and a `Focusable` that happens
 * to take activation was too easy to read as a heading and scroll straight past.
 * It is rendered at both ends of the view it heads, because the manual panel is
 * several screens long and scrolling back to the top to leave it is not a way
 * out either.
 */
function BackRow({
  label,
  onBack,
  position = "top",
}: {
  label: string;
  onBack: () => void;
  position?: "top" | "bottom";
}) {
  const top = position === "top";
  return (
    <Focusable
      style={{ display: "flex", margin: top ? "2px 0 6px" : "10px 0 4px", padding: "0 2px" }}
    >
      <DialogButton
        onClick={onBack}
        onOKActionDescription="설치 화면으로 돌아가기"
        // Marker for the UI harness, the same way TabStrip marks its tabs.
        {...({ "data-back": "setup" } as Record<string, string>)}
        style={{
          flexGrow: 1,
          display: "flex",
          alignItems: "center",
          gap: "8px",
          padding: "8px 12px",
          fontSize: "14px",
          minWidth: 0,
        }}
      >
        <span style={{ opacity: 0.7 }}>‹</span>
        {top ? (
          <>
            <span style={{ opacity: 0.7 }}>설치</span>
            <span style={{ opacity: 0.4 }}>/</span>
            <span style={{ fontWeight: 600 }}>{label}</span>
          </>
        ) : (
          <span style={{ fontWeight: 600 }}>설치 안내로 돌아가기</span>
        )}
      </DialogButton>
    </Focusable>
  );
}

/** Wraps a tab's content so it scrolls within the tab area when it can, and
 *  falls back to scrolling the page when the flex height does not resolve. */
function TabBody({ children }: { children: React.ReactNode }) {
  return (
    <Focusable flow-children="vertical"
      style={{
        maxHeight: "100%", minHeight: 0, overflowY: "auto", paddingBottom: "24px",
        boxSizing: "border-box", overflowWrap: "anywhere", scrollPaddingBlock: 14,
      }}>
      {children}
    </Focusable>
  );
}

export function GameDetail(props: Props) {
  // An asynchronous read for a previous title must never drive the next one.
  return <GameDetailView key={props.gamePath} {...props} />;
}

function GameDetailView({
  recovery,
  gamePath,
  gameName,
  appid,
  status,
  runningGame,
  onBack,
}: Props) {
  const [detail, setDetail] = useState<GameDetailData | null>(null);
  const releaseChoice = useReleaseChoice(detail);
  const [loading, setLoading] = useState(true);
  const [applying, setApplying] = useState(false);
  // File work started on any tab. A tab forgets its own state when another one
  // is shown, and this page does when another game is opened. Separate from
  // `applying`, which cancels the pending Steam prompt of the very install that
  // would be setting this.
  const [working, beginWork] = useGameWork(gamePath);
  const profileJob = useRef<GameJob | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const autoPending = useRef(false);
  const retryPending = useRef(false);
  const [activeTab, setActiveTab] = useState("install");
  const [advanced, setAdvanced] = useState(loadAdvanced);
  // The Setup tab is a checklist; the two things it links to open in its place
  // rather than as tabs of their own, because neither is a place to live.
  const [setupView, setSetupView] = useState<"checklist" | "manual" | "logs">("checklist");

  const detailPanel = useRef<HTMLDivElement>(null);
  const back = useCallback((event: Event) => {
    if (event.defaultPrevented ||
        (event.target as HTMLElement)?.closest?.('input,textarea,[contenteditable=true],[role=dialog]')) return;
    event.preventDefault();
    event.stopPropagation();
    if (activeTab === "install" && setupView !== "checklist") setSetupView("checklist");
    else onBack();
  }, [activeTab, setupView, onBack]);
  useEffect(() => {
    const page = detailPanel.current;
    if (!page || activeTab !== "install") return;
    // The install tab otherwise takes the first B press to focus its header.
    page.addEventListener("vgp_oncancel", back, true);
    return () => page.removeEventListener("vgp_oncancel", back, true);
  }, [activeTab, back, detail]);

  const detailRead = useRef(0);
  const load = useCallback(async () => {
    const id = ++detailRead.current;
    setLoading(true);
    try {
      const value = await getGame(gamePath, gameName);
      if (detailRead.current === id) setDetail(value);
    } catch (exc) {
      if (detailRead.current !== id) return;
      setDetail(null);
      toaster.toast({ title: "게임 정보를 읽지 못했습니다", body: String(exc) });
    } finally {
      if (detailRead.current === id) setLoading(false);
    }
  }, [gamePath, gameName]);

  useEffect(() => {
    void load();
    return () => { ++detailRead.current; };
  }, [load]);

  // A different game starts at the top of its own checklist.
  useEffect(() => {
    setSetupView("checklist");
  }, [gamePath]);

  const installed = Boolean(detail?.install.installed);
  const targetDir = detail?.install.installed ? detail.install.path : null;
  const isRunning =
    runningGame !== null && appid !== null && String(runningGame.appid) === appid;
  // OptiScaler's overlay writes the ini when the user hits Save in-game, so
  // re-read it whenever this game stops running rather than trusting our copy.
  const config = useConfig(targetDir, installed, isRunning);
  const { status: liveStatus } = useLiveStatus(targetDir, isRunning);
  const wiki = useAutoPlan(gamePath, gameName);
  const {
    plan,
    recommendation,
    loading: loadingWiki,
    refreshing: refreshingWiki,
    auto,
    setAuto,
    reload: reloadPlan,
  } = wiki;

  // Always the latest render's readers: the caller may have started long before.
  const reread = async (withPlan: boolean) => {
    await load();
    if (withPlan) await latest.current.reloadPlan(false);
    latest.current.config.forgetLocal();
    await latest.current.config.reload();
  };
  const latest = useRef({ config, reloadPlan, reread });
  latest.current = { config, reloadPlan, reread };
  useEffect(() => {
    const read = (withPlan: boolean) => latest.current.reread(withPlan);
    openGames.set(gamePath, read);
    return () => { if (openGames.get(gamePath) === read) openGames.delete(gamePath); };
  }, [gamePath]);
  const gameChanged = async (withPlan = false) => { await openGames.get(gamePath)?.(withPlan); };

  /**
   * Switching automatic on re-applies the wiki's settings; switching it off
   * only stops them being maintained.
   *
   * Turning it off deliberately does not undo anything. The wiki's settings are
   * the ones that make the game work at all, so reverting them on the way to
   * "let me adjust one thing myself" would break the game to grant a wish
   * nobody made — the point of the switch is that every option becomes
   * editable, not that the game goes back to stock.
   */
  const changeAuto = async (enabled: boolean) => {
    if (autoPending.current || config.pendingSave || config.retrying || applying || working) return;
    autoPending.current = true;
    setApplying(true);
    const job = beginWork();
    try {
      if (!enabled || !targetDir) {
        await setAuto(enabled);
        return;
      }
      const folder = gamePath.split("/").filter(Boolean).pop() ?? gameName;
      const result = await applyAutoSettings(targetDir, gamePath, gameName, [folder]);
      config.forgetLocal();
      await config.reload();
      if (!result.ok) throw new Error(result.error || "설정 파일을 확인하세요.");
      // apply_auto_settings persists the preference only after a successful write.
      await setAuto(true, true);
      toaster.toast({ title: "위키 권장 설정을 저장했습니다", body: detailName(plan, gameName) });
    } catch (exc) {
      toaster.toast({ title: "위키 설정을 변경하지 못했습니다", body: String(exc) });
    } finally {
      autoPending.current = false;
      setApplying(false);
      if (!mounted.current) await gameChanged(true).catch(() => {});
      job.end();
    }
  };

  const needsRepair = installed && (detail?.install.ini_present === false ||
    Boolean(detail?.install.extra_proxies?.length));
  // Enter Setup for incomplete installs so the recovery action is reachable.
  useEffect(() => {
    if (recovery || !installed || needsRepair) {
      setActiveTab("install");
      return;
    }
    // Keep a manual install open while the Steam launch prompt is pending.
    if (setupView !== "manual") setActiveTab(advanced ? TABS[0].id : "basic");
  }, [installed, needsRepair]);

  /** Basic and advanced are the same switch, reached from two places. */
  const showAdvanced = (value: boolean) => {
    setAdvanced(value);
    saveAdvanced(value);
    setActiveTab(value ? TABS[0].id : "basic");
  };

  const isThisGameRunning = isRunning;
  const needsRestart = installed && config.dirty && !config.pendingSave && !config.loading &&
    !config.readFailed && !config.error && !applying;
  const restart = useGameRestart(isRunning ? runningGame : null, needsRestart ? targetDir : null, config.clearDirty);

  if (loading && !detail) return <Centered>게임 폴더 읽는 중…</Centered>;
  if (!detail) {
    return (
      <Centered>
        <div>해당 게임 폴더를 읽지 못했습니다.</div>
        <ButtonItem layout="below" onClick={() => void load()}>
          게임 정보 다시 읽기
        </ButtonItem>
        <ButtonItem layout="below" onClick={onBack}>
          뒤로
        </ButtonItem>
      </Centered>
    );
  }

  // Changes the running game already took need no restart, so say so instead of
  // nagging: this is the whole point of the in-game live-control plugin.
  const liveBanner =
    installed && !config.dirty && !config.pendingSave && !config.error && !applying && config.live?.sent ? (
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "8px",
          margin: "0 12px 4px",
          padding: "5px 9px",
          borderLeft: "3px solid #4c9b4c",
          background: "rgba(76,155,76,0.12)",
          borderRadius: "3px",
          fontSize: "12px",
          flexShrink: 0,
        }}
      >
        <span style={{ flexGrow: 1 }}>
          게임에 즉시 적용했습니다. 다시 시작할 필요가 없습니다.
          {config.live.backend_change ? " 업스케일러는 다음 프레임에 다시 불러옵니다." : ""}
        </span>
      </div>
    ) : null;

  const restartBanner =
    needsRestart ? (
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "8px",
          margin: "0 12px 4px",
          padding: "5px 9px",
          borderLeft: "3px solid #e8a33d",
          background: "rgba(232,163,61,0.12)",
          borderRadius: "3px",
          fontSize: "12px",
          flexShrink: 0,
        }}
      >
        <span style={{ flexGrow: 1 }}>
          {isThisGameRunning ? "설정 저장 완료 · 게임을 다시 시작해야 적용됩니다." : "설정 저장 완료 · 다음 게임 실행 시 적용됩니다."}
        </span>
        {isThisGameRunning && runningGame ? (
          <DialogButton
            onClick={restart}
            style={{
              width: "auto", minWidth: 0, flexShrink: 0, fontSize: "13px",
              fontWeight: 600, padding: "6px 10px", whiteSpace: "nowrap",
            }}
          >
            지금 다시 시작
          </DialogButton>
        ) : null}
      </div>
    ) : null;

  const profiles = targetDir && detail.install.managed && !needsRepair && !config.error ? (
    <ProfilePanel
      key={targetDir}
      gamePath={gamePath}
      targetDir={targetDir}
      name={gameName}
      values={config.values}
      running={isThisGameRunning}
      disabled={config.loading || config.pendingSave || applying || working}
      onBusy={async (busy) => {
        setApplying(busy);
        if (busy) profileJob.current = beginWork();
        // The panel reports nothing else once it is gone.
        if (!busy && !mounted.current) await gameChanged().catch(() => {});
        if (!busy) profileJob.current?.end();
      }}
      onRestored={async () => {
        config.forgetLocal();
        config.clearDirty();
        config.clearLive();
        await config.reload();
      }}
    />
  ) : null;

  const liteProps = targetDir ? {
    targetDir,
    gameName,
    anticheat: detail.anticheat,
    installation: detail.install,
    running: isThisGameRunning,
    values: config.values,
    locked: config.loading || config.readFailed || config.pendingSave || config.retrying || applying || working ||
      detail.install.ini_present === false,
    onBusy: beginWork,
    onChanged: () => gameChanged(),
  } : null;
  const withLite = (content: (lite: Parameters<typeof BasicPanel>[0]["lite"]) => React.ReactNode) =>
    liteProps ? <LiteSettings key={liteProps.targetDir} {...liteProps}>{content}</LiteSettings> : content(null);

  const tabs = [
    {
      id: "install",
      title: "설치",
      content: (
        <TabBody key={setupView}>
          {detail.recovery_error ? (
            <PanelSection>
              <PanelSectionRow>
                <Notice tone="error" title="중단된 작업 복구 필요">{detail.recovery_error}</Notice>
              </PanelSectionRow>
              <PanelSectionRow>
                <ButtonItem layout="below" disabled={loading} onClick={() => void load()}>게임 정보 다시 읽기</ButtonItem>
              </PanelSectionRow>
            </PanelSection>
          ) : null}
          {detail.install.proxy_changed ? (
            <PanelSection>
              <PanelSectionRow>
                <Notice tone="warn" title="DLL 변경 감지">
                  설치 기록과 DLL이 다릅니다. 파일을 덮어쓰지 않았습니다. 게임 폴더를 확인하세요.
                  <div translate="no" style={{overflowWrap:"anywhere"}}>{[detail.install.path, detail.install.recorded_filename].filter(Boolean).join("/")}</div>
                </Notice>
              </PanelSectionRow>
              <PanelSectionRow>
                <ButtonItem layout="below" disabled={loading} onClick={() => void load()}>게임 정보 다시 읽기</ButtonItem>
              </PanelSectionRow>
            </PanelSection>
          ) : setupView === "checklist" ? (
            <SetupChecklist recoveryMode={recovery}
              releaseChoice={releaseChoice}
              detail={detail}
              appid={appid}
              plan={plan}
              recommendation={recommendation}
              loadingWiki={loadingWiki}
              wikiError={wiki.error}
              refreshing={refreshingWiki}
              auto={auto}
              live={liveStatus}
              running={isThisGameRunning}
              savingConfig={config.pendingSave || config.retrying || applying}
              working={working}
              onWorking={beginWork}
              onSetAuto={(enabled) => changeAuto(enabled)}
              onManual={() => setSetupView("manual")}
              onLogs={() => setSetupView("logs")}
              onChanged={() => gameChanged()}
              onReloadPlan={() => reloadPlan(false)}
              onResetConfig={async (recreated, installChanged) => {
                if (installChanged || (recreated && detail.install.ini_present === false)) await load();
                // Reset copies the stock ini in; the record of what we last
                // wrote belongs to the file that just went away.
                config.forgetLocal();
                await config.reload();
              }}
            />
          ) : (
            <>
              <BackRow
                label={setupView === "manual" ? "수동 설치" : "로그"}
                onBack={() => setSetupView("checklist")}
              />
              {setupView === "manual" ? (
                <InstallPanel
                  releaseChoice={releaseChoice}
                  detail={detail}
                  wiki={wiki}
                  status={status}
                  appid={appid}
                  live={liveStatus}
                  running={isThisGameRunning}
                  savingConfig={config.pendingSave || config.retrying || applying}
                  working={working}
                  onWorking={beginWork}
                  onChanged={() => gameChanged(true)}
                />
              ) : (
                <MonitorTab
                  pluginVersion={status?.plugin_version}
                  installedVersion={detail.install.version}
                  targetDir={targetDir ?? detail.target}
                  live={isThisGameRunning}
                  onNeedsRestart={() => {
                    config.forgetLocal();
                    void config.reload();
                  }}
                />
              )}
              <BackRow
                label={setupView === "manual" ? "수동 설치" : "로그"}
                onBack={() => setSetupView("checklist")}
                position="bottom"
              />
            </>
          )}
        </TabBody>
      ),
    },
    ...(installed && !advanced
      ? [
          {
            id: "basic",
            title: "설정",
            content: (
              <TabBody>
                <LiveStats live={liveStatus} />
                {profiles}
                {/* No targetDir here on purpose: switching the upscaler in the
                    running game belongs in the Quick Access panel, which is
                    where the game is actually being driven from. This tab is
                    for setting a game up, and its changes take effect at
                    launch. */}
                {withLite((lite) => <BasicPanel
                  lite={lite}
                  values={config.values}
                  disabled={config.loading || config.readFailed || config.pendingSave || config.retrying || applying || working || detail.install.ini_present === false}
                  gpu={detail.gpu}
                  live={liveStatus}
                  ffx={detail.install.fsr4?.ffx}
                  plan={plan}
                  auto={auto}
                  onAutoChange={(enabled) => void changeAuto(enabled)}
                  fsr4Build={config.fsr4Build}
                  fsr4Sdk={config.fsr4Sdk}
                  onApply={config.setOptions}
                />)}
                <PanelSection>
                  <PanelSectionRow>
                    <Field
                      label="OptiScaler 전체 옵션"
                      description="프레임 생성, 업스케일링, HUD 보정, 화질, 호환성, 오버레이."
                      onClick={() => showAdvanced(true)}
                      onActivate={() => showAdvanced(true)}
                      focusable
                      bottomSeparator="standard"
                      childrenLayout="inline"
                      childrenContainerWidth="min"
                    >
                      <span style={{ opacity: 0.5 }}>›</span>
                    </Field>
                  </PanelSectionRow>
                </PanelSection>
              </TabBody>
            ),
          },
        ]
      : []),
    ...(installed && advanced
      ? TABS.map((tab) => ({
          id: tab.id,
          title: tab.title,
          content: (
            <TabBody>
              {tab.id === "image" ? profiles : null}
              {tab.sections.includes("Upscalers") && liteProps ? <LiteSettings key={liteProps.targetDir} {...liteProps} /> : null}
              <ConfigTab
                key={tab.id}
                tabId={tab.id}
                sections={tab.sections}
                blurb={tab.blurb}
                values={config.values}
                disabled={config.loading || config.readFailed || config.retrying || applying || working || detail.install.ini_present === false}
                saving={config.saving}
                onChange={config.setOption}
                onResetSection={config.resetSection}
              />
            </TabBody>
          ),
        }))
      : []),
  ];

  return (
    <Focusable
      ref={detailPanel}
      onCancel={back}
      style={{
        height: "100%",
        display: "flex",
        flexDirection: "column",
        minHeight: 0,
      }}
    >
      <DetailHeader
        {...{translate:"no"}}
        gamePath={gamePath}
        title={detail.name}
        onBack={onBack}
        badges={
          <>
            {detail.pending_launch ? (
              <Pill color="#84521d">시작 옵션 복구 대기</Pill>
            ) : needsRepair || detail.install.incomplete_install ? (
              <Pill color="#84521d">점검 필요</Pill>
            ) : installed ? (
              <Pill color="#2f6b3f">{detail.install.filename}</Pill>
            ) : (
              <Pill>미설치</Pill>
            )}
            {installed && detail.install.version ? <Pill>OptiScaler {detail.install.version}</Pill> : null}
            {detail.install.fsr4?.ffx?.version ? (
              <Pill>FFX {detail.install.fsr4.ffx.version}</Pill>
            ) : null}
            {config.pendingSave || applying || (working && activeTab !== "install") ? <Pill color="#285376">저장 중…</Pill> : null}
            {isThisGameRunning ? <Pill color="#3a6ea5">실행 중</Pill> : null}
          </>
        }
        action={
          installed ? (
            <ModeSwitch advanced={advanced} onChange={showAdvanced} />
          ) : null
        }
      />

      {liveBanner}
      {restartBanner}

      {installed && (config.error || detail.install.ini_present === false) ? (
        <div
          style={{
            display: "flex", gap: 8, alignItems: "center",
            margin: "0 12px 4px",
            padding: "5px 9px",
            borderLeft: "3px solid #e05c5c",
            background: "rgba(224,92,92,0.12)",
            borderRadius: "3px",
            fontSize: "12px",
            flexShrink: 0,
          }}
        >
          <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>
            {config.error || "설정 파일을 복원했다면 다시 읽어 주세요."}
          </span>
          <DialogButton disabled={loading || config.loading || config.pendingSave || config.retrying || applying || working}
            onClick={async () => {
              if (retryPending.current) return;
              retryPending.current = true;
              // Reload both readers after a repair. The install snapshot
              // also controls whether the basic and advanced tabs unlock.
              try {
                if (detail.install.ini_present === false) await load();
                await config.retry();
              } finally {
                retryPending.current = false;
              }
            }} style={{ minWidth: 0, width: "auto", padding: "5px 10px", fontSize: 13 }}>
            {config.retrying ? "설정 읽는 중…" : "설정 다시 읽기"}
          </DialogButton>
        </div>
      ) : null}

      <div className={installed && advanced ? "optiAdvancedTabs" : undefined}
        style={{ flexGrow: 1, minHeight: 0, minWidth: 0 }}>
        <Tabs
          activeTab={tabs.some((tab) => tab.id === activeTab) ? activeTab : "install"}
          onShowTab={(id: string) => {
            if (tabs.some((tab) => tab.id === id)) setActiveTab(id);
          }}
          tabs={tabs}
          autoFocusContents
        />
      </div>
    </Focusable>
  );
}

/** The wiki entry's own name for a game, for a toast that names what was used. */
function detailName(plan: { game: string | null } | null, fallback: string) {
  return plan?.game ?? fallback;
}
