import { wikiErrorText } from "../wikiDisplay";
import { t } from "../../locale";
import { checkLegacyFrames } from "../../commands";
import { zenlessMode } from "../../zenless";
import {
  ConfirmModal,
  DialogButton,
  Field,
  Focusable,
  PanelSection,
  PanelSectionRow,
  ToggleField,
  showModal,
} from "@decky/ui";
import { toaster } from "../../locale/toast";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { BeginWork, GameJob } from "../hooks/useGameWork";
import { FaCheck } from "react-icons/fa";
import { LaunchFrame, useLaunchFrame } from "./LaunchFrame";
import {
  applyAutoSettings,
  autoInstall,
  finishLaunchRestore,
  getGame,
  getOptipatcherStatus,
  verifyInstall,
  getMonitor,
  installReframework,
  refreshWiki,
  removeReframework,
  previewConfigChange,
  type FilePreview,
  resetConfig,
  setAutoMode,
  uninstall,
} from "../api";
import {
  currentLaunchOptions,

  UNCONFIRMED_LAUNCH,
  hasOverride,
  hasLaunchFlags,
  mergeLaunchOptions,
  hasDeckOverride,
  launchChoices,
  supportsLauncherChoice,
  launchForInstalledProxy,
  backupLaunchOptions,
  recordedValue,
  resolveChoice,
  stripOverride,
} from "../launchOptions";
import type { LaunchAction, LaunchState } from "../launchOptions";
import { PREF_REMOVE_LAUNCH, isRemembering, recallLaunchAction, remember } from "../prefs";
import type {
  AutoPlan,
  GameDetail,
  LiveStatus,
  MonitorReport,
  PlannedReframework,
  Recommendation,
} from "../types";
import { blockedPlanTitle, notifyPreservedFiles, Mono, Notice, Pill } from "./Common";
import { buildDate, ReleaseActivity, ReleasePicker, useReleasePanel, type ReleaseChoice } from "./ReleasePicker";
import { watchMonitor } from "../hooks/monitorEvents";
import {account} from "../../steam";
import {previewOpti,readLayerOptions,saveOpti,withoutOpti,keepOptiChecked,optiRemoval,checkOptiAccount} from "../../layers";
import { RemovePrompt } from "./RemovePrompt";
import { AntiCheatNotice, askAntiCheat } from "./AntiCheat";

/**
 * Setting a game up, as a checklist rather than a page of panels.
 *
 * Three things have to happen for OptiScaler to work: the DLL goes next to the
 * game's executable, Steam has to be told to load it instead of Proton's own,
 * and the settings the wiki names for this game have to reach the ini. The old
 * Setup tab had all three, spread over nine sections and a mode switch, and
 * nothing said what had been done. This says all three before they happen and
 * keeps saying them afterwards, which is the same list read twice.
 *
 * Only the first is compulsory: the launch options and the wiki's settings each
 * carry a toggle, before the install as a choice and after it as the way to
 * undo that step alone. Everything else — the file name, the folder,
 * OptiPatcher, FSR 4 files, picking a different wiki entry — is behind "Manual
 * setup", because it is a minority of set-ups and all of it has a default that
 * works.
 */
interface Props {
  releaseChoice: ReleaseChoice;
  recoveryMode?: boolean;
  detail: GameDetail;
  appid: string | null;
  plan: AutoPlan | null;
  recommendation: Recommendation | null;
  loadingWiki: boolean;
  wikiError?: string;
  /** True while a background wiki refresh could still change the plan below. */
  refreshing?: boolean;
  auto: boolean;
  live: LiveStatus | null;
  /** Whether this game is the one running right now. */
  running: boolean;
  savingConfig?: boolean;
  /** File work begun on any tab of this game, including an earlier visit here. */
  working?: boolean;
  onWorking?: BeginWork;
  onSetAuto: (enabled: boolean) => Promise<void> | void;
  onManual: () => void;
  onLogs: () => void;
  onChanged: () => Promise<void> | void;
  onReloadPlan: () => Promise<void> | void;
  onResetConfig: (recreated?: boolean, installChanged?: boolean) => Promise<void> | void;
}

/** The numbered circle before a step, or a tick once it is done. */
function Mark({ n, done }: Readonly<{ n?: number; done?: boolean }>) {
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        width: "22px",
        height: "22px",
        borderRadius: "50%",
        marginRight: "9px",
        flexShrink: 0,
        fontSize: "12px",
        fontWeight: 700,
        background: done ? "#61e4d5" : "#1a4050",
        border: "1px solid #67dfec44",
        color: done ? "#062532" : "#92f4eb",
      }}
    >
      {done ? <FaCheck size={11} /> : n}
    </span>
  );
}

function StepLabel({ n, done, children }: Readonly<{
  n?: number;
  done?: boolean;
  children: React.ReactNode;
}>) {
  return (
    <span style={{ display: "flex", alignItems: "center", minWidth: 0 }}>
      <Mark n={n} done={done} />
      <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>{children}</span>
    </span>
  );
}

function shorten(path: string, keep = 3) {
  const parts = path.split("/").filter(Boolean);
  return parts.length <= keep ? path : `…/${parts.slice(-keep).join("/")}`;
}

/**
 * Why live control is not answering, in the same four cases the live panel
 * separates — each has a different fix, and "not connected" on its own sends
 * nobody anywhere.
 */
function liveReason(live: LiveStatus | null) {
  if (!live) return "실시간 제어의 상태 보고를 기다리는 중입니다.";
  if (live.state === "restart_required") return "설정 변경 후 게임을 다시 실행하면 적용됩니다.";
  if (!live.asi_installed) {
    return "이 게임에 게임 내 플러그인이 설치되지 않았습니다. ‘수동 설치’에서 추가하세요.";
  }
  if (live.load_enabled === false) {
    return "OptiScaler의 .asi 플러그인 로드가 꺼져 있어 게임 내 플러그인이 실행되지 않았습니다.";
  }
  if (live.loaded_by_optiscaler === false) {
    return "OptiScaler가 게임 내 플러그인을 불러오지 않았습니다.";
  }
  return `OptiScaler가 게임 내 플러그인을 불러왔지만 연결하지 못했습니다${
    live.error ? `: ${live.error}` : "."
  }`;
}

/**
 * Why there is no plan: the list could not be downloaded, or this game is not
 * on it.
 *
 * These are not the same thing and used to render identically. A game that is
 * genuinely not in the compatibility list is the ordinary case and nothing is
 * wrong; a list that would not download is a fault, usually a network one, and
 * telling the user "no wiki entry matched this game" for every game they open
 * is how "the wiki feature is not working" becomes impossible to act on. The
 * failure is printed in the words of whatever actually failed, with the one
 * button that can do anything about it.
 */
function WikiTrouble({
  recommendation,
  busy,
  onRetry,
}: Readonly<{
  recommendation: Recommendation | null;
  busy: boolean;
  onRetry: () => void;
}>) {
  const unreachable = recommendation !== null && !recommendation.list_available;
  if (!unreachable) {
    return (
      <Notice tone="warn" title="일치하는 위키 항목이 없습니다">
        ‘수동 설치’에서 게임 이름을 검색해 항목을 직접 선택하거나 파일과 폴더를 지정하세요.
      </Notice>
    );
  }
  return (
    <>
      <Notice tone="error" title="호환성 목록을 다운로드하지 못했습니다">
        게임이 목록에 없는 것이 아니라, 목록을 확인하지 못한 상태입니다. {recommendation?.list_meta?.error ? <Mono>{wikiErrorText(recommendation.list_meta.error)}</Mono>
          : "위키에 연결하지 못했습니다."}{" "}
        Steam Deck의 네트워크 연결을 확인한 뒤 다시 시도하세요. 수동 설치도 가능합니다.
      </Notice>
      <Focusable style={{ display: "flex", marginTop: "6px" }}>
        <DialogButton
          disabled={busy}
          onClick={onRetry}
          onOKActionDescription="호환성 목록 다시 다운로드"
          style={{ flexGrow: 1 }}
        >
          {busy ? "시도 중…" : "다시 시도"}
        </DialogButton>
      </Focusable>
    </>
  );
}

/** What the wiki asks to be written, as one readable line. */
function settingsSummary(plan: AutoPlan) {
  const pairs = plan.settings.map((item) => `${item.key}=${item.value}`);
  const fg =
    plan.framegen && plan.framegen.input !== "nofg"
      ? t(`프레임 생성 방식: ${plan.framegen.input_label} → ${plan.framegen.output_label}`)
      : null;
  return [pairs.join(", "), fg].filter(Boolean).join(t(", 추가: "));
}

/**
 * The REFramework step, said in one line.
 *
 * Which build matters and is not interchangeable: praydog's unified nightly and
 * the per-game pd-upscaler branch are different mods that happen to share a
 * filename, and the entries that want one explicitly do not work with the
 * other. Naming it is also what makes the step checkable by hand afterwards.
 */
function reframeworkSummary(ref: PlannedReframework) {
  const build =
    ref.variant === "pd-upscaler"
      ? "이 게임용 pd-upscaler 빌드"
      : "praydog의 나이틀리 빌드";
  if (ref.automatic) return `다운로드 대상: ${build} · 설치 파일: ${ref.dll} · 실행 파일과 같은 폴더에 배치합니다.`;
  // The reason is a clause written to sit mid-sentence — "no build is known for
  // this game", "this plugin no longer downloads it for you" — and this is
  // where it starts one.
  const reasons: Record<string, string> = {
    "this plugin no longer downloads it for you": "이 플러그인은 더 이상 자동으로 다운로드하지 않습니다",
    "no REFramework build is known for this game, so it has to be downloaded by hand": "이 게임에 맞는 REFramework 빌드를 알 수 없어 직접 다운로드해야 합니다",
    "no REFramework build is known for this game": "이 게임에 맞는 REFramework 빌드를 찾지 못했습니다",
    "no build is known for this game": "이 게임에 맞는 빌드를 찾지 못했습니다",
  };
  const why = (ref.reason && reasons[ref.reason]) ?? ref.reason ?? "여기서 다운로드할 수 없습니다";
  return `${why.charAt(0).toUpperCase()+why.slice(1)} — 다운로드 대상: ${build} · 출처: ${ref.page} · 파일: ${ref.dll} · 실행 파일과 같은 폴더에 직접 넣으세요.`;
}

/**
 * The one file in this whole flow that cannot be automatic.
 *
 * PureDark's UpscalerBasePlugin is on Nexus Mods behind a login, so nothing
 * here can fetch it, and the pd-upscaler games do not work without it. It gets
 * a row of its own rather than a line in a warning: an install that reports
 * success and leaves the game rendering exactly as before is the failure this
 * whole feature exists to stop, and it would be absurd to reintroduce it one
 * file further down.
 */
/* The prop is `wanted`, not `ref`: React reserves `ref`, strips it from the
   props object, and the component receives nothing at all. */
function PluginStep({
  wanted,
  present,
}: Readonly<{ wanted: PlannedReframework; present: boolean }>) {
  if (!wanted.plugin) return null;
  return (
    <>
      {!present ? (
        <PanelSectionRow>
          {/* Loud, not a quiet pill. Without this file OptiScaler loads, the
              live panel connects, the frame rate reads out — and the game
              upscales nothing, which is exactly how this was reported: "it
              shows as live and connected but doesn't seem to be doing
              anything". A row nobody reads is how that happened. */}
          <Notice tone="warn" title="아직 이 게임에서 업스케일링할 수 없습니다">
            <Mono>{wanted.plugin}</Mono> 파일이 실행 파일과 같은 폴더에 있어야 작동합니다. Nexus Mods 로그인이 필요해 여기서 다운로드할 수 없습니다. 다운로드할 항목: {wanted.plugin_name} · 출처: <Mono>{wanted.plugin_url}</Mono>{" "}
            · 게임 폴더에 넣을 파일: <Mono>{wanted.plugin}</Mono> . 그전에는 패널이 정상 연결되어도 게임 화면은 바뀌지 않습니다.
          </Notice>
        </PanelSectionRow>
      ) : null}
    <PanelSectionRow>
      <Field
        label={
          <StepLabel done={present}>
            {present ? (
              <>
                <Mono>{wanted.plugin}</Mono> 파일 있음
              </>
            ) : (
              <>
                직접 추가: <Mono>{wanted.plugin}</Mono>
              </>
            )}
          </StepLabel>
        }
        description={
          present
            ? `출처: ${wanted.plugin_name}. 이 단계에서 추가로 할 일은 없습니다.`
            : `이 게임에 추가로 필요한 항목: ${wanted.plugin_name}. Nexus Mods 로그인이 필요해 여기서 다운로드할 수 없습니다. 파일: ${wanted.plugin} · 실행 파일과 같은 폴더에 넣으세요. 주소: ${wanted.plugin_url}`
        }
        bottomSeparator="standard"
        childrenLayout="inline"
        childrenContainerWidth="min"
        focusable
      >
        {present ? <Pill color="#2f6b3f">완료</Pill> : <Pill color="#5a4a20">직접 설치</Pill>}
      </Field>
    </PanelSectionRow>
    </>
  );
}

function HotkeyNote({ plan, verified = true }: Readonly<{ plan: AutoPlan; verified?: boolean }>) {
  const hotkey = plan.hotkey;
  if (!hotkey) return null;
  return (
    <PanelSectionRow>
      <Notice tone="info" title="게임 내 오버레이 단축키">
        OptiScaler는 <Mono>{hotkey.name ?? hotkey.value}</Mono> 키로 엽니다.
        {!verified && plan.reframework
          ? " REFramework의 설치와 메뉴 키를 확인하세요."
          : plan.reframework?.automatic
          ? " REFramework는 메뉴가 닫힌 상태로 시작하며 Home 키로 엽니다."
          : plan.reframework ? " 충돌을 피하려면 REFramework 메뉴 키를 Home으로 설정하세요." : ""}
      </Notice>
    </PanelSectionRow>
  );
}

// Older cached plans use English for a few stock notices. Keep game-specific text intact.
function wikiWarning(text: string): string {
  if (text.startsWith("The wiki lists this game as not working")) {
    return "위키에 OptiScaler가 작동하지 않는 게임으로 등록되어 있습니다.";
  }
  if (text.startsWith("This game has known issues on the wiki")) {
    return "위키에 알려진 문제가 있습니다. 수동 설치 화면에서 게임별 주의사항을 확인하세요.";
  }
  if (text.startsWith("The wiki requires external file/launcher setup")) {
    return text.replace(/^.*?perform: /, t("직접 설치하거나 설정할 파일 및 런처 · "))
      .replace(". Read the wiki instructions before playing.", "");
  }
  if (text.startsWith("Frame-generation choices depend on")) {
    return "프레임 생성 방식은 게임에서 선택한 입력에 따라 달라집니다. 위키에서 해당 조합을 확인하세요.";
  }
  return text
    .replace(/\(the entry states this conditionally — (.+) — so it is yours to decide\)/, t("(조건부 권장 · $1)"))
    .replace("(not an OptiScaler setting)", t("(OptiScaler 외부 설정)"))
    .replace("(GPU-specific instructions)", t("(특정 GPU에서만 사용)"))
    .replace("(requires external game configuration first)", t("(게임 설정을 먼저 변경해야 합니다)"))
    .replace("Manual file setup required: ", t("직접 추가할 파일 · "))
    .replace("Required external mod: P3R Enhanced. Install it into P3R/Binaries/Win64 before using OptiScaler.",
             "P3R Enhanced 모드를 P3R/Binaries/Win64에 먼저 설치하세요.");
}

export function WikiNotes({ plan }: Readonly<{ plan: AutoPlan }>) {
  const notes = new Set([
    ...(plan.warnings ?? []).filter(text =>
      !(plan.reframework && text.startsWith("This game needs REFramework")) &&
      !(plan.reframework?.plugin && text.startsWith("This game also needs "))
    ).map(wikiWarning),
    ...(plan.unresolved ?? []).map(item => wikiWarning(item.text)),
  ]);
  return notes.size ? (
    <PanelSectionRow>
      <Notice tone="warn" title="직접 확인할 위키 설정">
        <div style={{ overflowWrap: "anywhere", display: "grid", gap: 6 }}>
          {[...notes].map(note => <div key={note} style={{ whiteSpace: "pre-wrap" }}>{note}</div>)}
        </div>
      </Notice>
    </PanelSectionRow>
  ) : null;
}

export { launchForInstalledProxy } from "../launchOptions";

export function SetupChecklist({
  releaseChoice,
  recoveryMode,
  detail,
  appid,
  plan,
  recommendation,
  loadingWiki,
  wikiError,
  refreshing,
  auto,
  live,
  running,
  savingConfig = false,
  working: shared = false,
  onWorking,
  onSetAuto,
  onManual,
  onLogs,
  onChanged,
  onReloadPlan,
  onResetConfig,
}: Readonly<Props>) {
  const installed = Boolean(detail.install.installed);
  const blocked = plan?.blocked_reason;
  const planned = !loadingWiki && plan?.available && !blocked ? plan : null;
  const repairNeedsManual = !!detail.install.recorded_filename && (detail.install.recorded_filename !== planned?.filename ||
    detail.install.path !== detail.target);
  const repair = !installed && !!detail.install.recorded_filename && !!detail.install.recorded_version;
  const filename = detail.install.filename ?? planned?.filename ?? "dxgi.dll";
  // ASI itself needs no Wine override. A renderer flag or an independent
  // REFramework override can still be required by the game's wiki plan.
  const asi = filename.toLowerCase().endsWith(".asi");
  const recovery = !installed && appid ? detail.pending_launch : null;
  const [launchNow, setLaunchNow] = useState<string | null>(null);
  const [skipChoice, setSkipChoice] = useState<boolean>();
  const launcherChoice = supportsLauncherChoice(planned);
  const savedMode = zenlessMode(launchNow);
  const skipLauncher = skipChoice ?? savedMode ?? true;
  const launchWanted = launchForInstalledProxy(filename, planned, skipLauncher);
  const needsLaunch = launchWanted.trim() !== "%command%";
  const target = installed || detail.install.recorded_filename ? detail.install.path : detail.target;

  const steamOwner=account();
  const [withLaunch, setWithLaunch] = useState(true);
  const [withSettings, setWithSettings] = useState(true);
  const [working, setWorking] = useState<"install" | "local" | "other" | null>(null);
  const versionPanel = useReleasePanel(releaseChoice, detail, target, working !== null || shared || savingConfig || running,
    onChanged, JSON.stringify([filename, withLaunch, withSettings, planned?.game, detail.writable, launchWanted, launchNow]));
  const busy = working !== null || shared || savingConfig || versionPanel.occupied;
  // Decky can deliver a second controller press before React renders disabled.
  const pending = useRef(false);
  const job = useRef<GameJob | undefined>(undefined);
  const beginWork = (kind: NonNullable<typeof working> = "other") => {
    if (busy || pending.current) return false;
    pending.current = true;
    setWorking(kind);
    job.current = onWorking?.();
    return true;
  };
  const endWork = () => {
    pending.current = false;
    setWorking(null);
    job.current?.end();
    job.current = undefined;
  };
  /** Steam's current launch options, or null when the client will not say. */

  const [savedLaunch, setSavedLaunch] = useState<string | null>(null);
  const [launchReadable, setLaunchReadable] = useState(false);
  const [launchLoading, setLaunchLoading] = useState(Boolean(appid));
  const frame = useLaunchFrame(!installed && withLaunch ? appid : null, launchLoading ? null : launchNow, launchWanted);
  const frameBlocked = !!(withLaunch && appid && !installed && (!frame.preview || frame.problem || launchLoading));
  const [fileNotice, setFileNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  useLayoutEffect(() => setActionError(null), [steamOwner, releaseChoice.release]);
  const [report, setReport] = useState<MonitorReport | null>();

  // Decky modals can outlive the page or the game state that opened them.
  // Invalidate them on changes, including a game that started and stopped.
  const confirmation = useRef(0);
  useLayoutEffect(() => () => { ++confirmation.current; }, [
    appid, steamOwner, detail.path, target, installed, detail.install.installed_at, detail.install.managed, detail.install.revision,
    releaseChoice.release, filename, launchWanted, planned?.game, running, savingConfig, recovery?.value, recovery?.target,
  ]);
  const stillCurrent = (id: number) => {
    if (confirmation.current === id && (!appid||account()===steamOwner)) return true;
    toaster.toast({ title: "작업을 중단했습니다", body: "게임 또는 설정 상태가 바뀌었습니다. 다시 확인하세요." });
    return false;
  };
  const launchRequest = useRef(0);
  const refreshLaunch = useCallback(async () => {
    const id = ++launchRequest.current;
    if (!appid) {
      setLaunchReadable(false);
      setLaunchNow(null);
      setLaunchLoading(false);
      return;
    }
    // A fresh renderer status can arrive before Steam replies. Never use
    // the previous launch command for the preview or for an install.
    setLaunchLoading(true);
    const value = await readLayerOptions(appid).catch(() => null);
    if (id !== launchRequest.current) return;
    setLaunchNow(value);
    setLaunchReadable(value !== null);
    setLaunchLoading(false);
  }, [appid, steamOwner]);

  useLayoutEffect(() => setSkipChoice(undefined), [appid, steamOwner]);
  useLayoutEffect(() => {
    setSavedLaunch(null);
    setLaunchNow(null);
    setLaunchReadable(false);
    setLaunchLoading(Boolean(appid));
    void refreshLaunch();
    return () => { ++launchRequest.current; };
  }, [refreshLaunch, target, appid, detail.install.revision]);

  useEffect(() => {
    setReport(undefined);
    if (!installed) return;
    let request = 0;
    const read = () => {
      const id = ++request;
      void getMonitor(detail.install.path).then(
        next => { if (id === request) setReport(next); },
        () => { if (id === request) setReport(null); },
      );
    };
    const stop = watchMonitor(detail.install.path, read);
    read();
    return () => { ++request; stop(); };
  }, [installed, detail.install.path, detail.install.revision, running]);

  /**
   * REFramework, when this game's entry says OptiScaler does nothing without it.
   *
   * Taken from the plan before the install and from the folder after it, which
   * are answers to two different questions: what this game needs, and what it
   * has. The second is read from the folder rather than from our own manifest
   * on purpose — somebody's existing working copy of REF counts, and
   * re-installing over it would be a worse answer than leaving it alone.
   */
  const ref = planned?.reframework ?? null;
  const refNeeded = ref
    ? t("이 파일 없이는 OptiScaler가 게임에 연결할 수 없습니다. ") +
      (ref.source ? t("위키 근거 · ") + ref.source + ". " : "") + t(reframeworkSummary(ref))
    : "";
  const refPresent = detail.reframework?.installed ?? detail.install.reframework?.installed
    ?? false;
  // A restored dinput8.dll can also belong to another mod. Its presence
  // matters for backup and removal, but cannot identify a particular build.
  const refExternal = refPresent && detail.install.reframework?.managed === false;
  const refCheck = "기존 dinput8.dll이 이 게임에 맞는 REFramework인지 확인하세요.";
  const pluginPresent = detail.reframework?.plugin_installed ?? false;

  /**
   * Both overrides, not just OptiScaler's.
   *
   * REFramework needs its own `WINEDLLOVERRIDES` entry for exactly the reason
   * OptiScaler's proxy does: Proton ships a dinput8 of its own and loads that
   * in preference to the game folder. The wiki never mentions it — it is
   * written for Windows, where the folder wins — so a set-up that followed the
   * entry to the letter would put REF in place and never load it.
   */
  const overrideSet =
    launchNow !== null &&
    hasDeckOverride(launchNow) &&
    (asi || hasOverride(launchNow, filename)) &&
    (!ref || hasOverride(launchNow, ref.override)) &&
    hasLaunchFlags(launchNow, planned?.launch_flags ?? []);

  let installedPreview: string | undefined;
  let previewError: string | undefined;
  if (installed && !overrideSet && appid && launchNow !== null && needsLaunch) {
    try { installedPreview = previewOpti(appid,launchNow,{wanted:launchWanted},steamOwner); }
    catch (err) { previewError = err instanceof Error ? err.message : String(err); }
  }

  /**
   * Whether this answer may still improve on its own.
   *
   * The compatibility-list row answers first and this game's own wiki page
   * arrives behind it — and the page is what names the filename to install as,
   * so acting in that window would install under the default name when the
   * entry says otherwise. Both halves matter: a page that is *pending* but no
   * longer being fetched is one the wiki would not serve, and waiting on that
   * is waiting for ever.
   */
  const settling = Boolean(recommendation?.detail_pending) && Boolean(refreshing);

  const updateLaunch = async (requested: string, revision?: string): Promise<string | null> => {
    if (!appid) return null;
    const id = confirmation.current;
    const changed = "게임 또는 설치 상태가 바뀌어 시작 옵션을 유지했습니다.";
    // Read again at the moment of the edit. A prior render may be stale.
    const current = await currentLaunchOptions(appid);
    if (id !== confirmation.current) return changed;
    // A stale toggle can otherwise strip a newly added DLL override from
    // a legacy install with no layered launch record. Refresh before editing.
    if (installed && current !== launchNow) {
      await refreshLaunch();
      return changed;
    }
    if (current === null) {
      return "Steam에서 기존 시작 옵션을 읽지 못해 변경하지 않았습니다.";
    }
    let value = requested ? (!installed ? await frame.verify(current, requested)
      : previewOpti(appid,current,{wanted:requested},steamOwner)) : stripOverride(current, filename);
    if (installed && !overrideSet && requested && requested === launchWanted && value !== installedPreview) {
      await refreshLaunch();
      return changed;
    }
    if (id !== confirmation.current) return changed;
    if (!requested) {
      const original = savedLaunch ?? recordedValue(detail.install.launch_record);
      if (original !== null && mergeLaunchOptions(original, launchWanted) === current)
        value = original;
    }
    const layered = requested ? undefined : withoutOpti(appid,current);
    if (layered !== undefined) value=layered;
    if (value !== current || requested || layered !== undefined) {
      if (requested) {
        checkOptiAccount(appid,steamOwner);
        const saved = await backupLaunchOptions(appid, target, current, filename, revision ?? detail.install.revision);
        if (id !== confirmation.current) return changed;
        setSavedLaunch(saved);
      }
      const saved = await saveOpti(appid, current, value, () => confirmation.current === id,
        requested?{wanted:requested,frame:!installed&&frame.status?{choice:frame.choice,status:frame.status}:undefined}:undefined,steamOwner,true);
      if(saved.state==="confirmed")value=saved.current??value;
      if (confirmation.current !== id) return changed;
      if (saved.state === "refused") return "Steam에서 시작 옵션을 저장하지 못했습니다.";
      if (saved.state === "unconfirmed") {
        ++launchRequest.current;
        setLaunchNow(saved.current);
        setLaunchLoading(false);
        setLaunchReadable(saved.current !== null);
        return UNCONFIRMED_LAUNCH;
      }
    }
    ++launchRequest.current;
    setLaunchNow(value);
    if (launcherChoice) setSkipChoice(undefined);
    setLaunchLoading(false);
    setLaunchReadable(true);
    return null;
  };

  const applyLaunchOptions = async (requested: string) => {
    if (!beginWork()) return;
    const id = confirmation.current;
    try {
      const error = await updateLaunch(requested);
      toaster.toast({
        title: error === UNCONFIRMED_LAUNCH ? "시작 옵션 확인 필요"
          : error ? "시작 옵션 설정 실패" : requested ? "시작 옵션 설정 완료" : "OptiScaler 재정의 옵션 제거 완료",
        body: error || detail.name,
      });
    } catch (exc) {
      // Steam can change during the backup, after the first toggle check.
      if (id === confirmation.current && account() === steamOwner) await refreshLaunch();
      toaster.toast({ title: "시작 옵션 설정 실패", body: String(exc) });
    } finally {
      endWork();
    }
  };

  const applyPlannedLaunch = async (selected = planned, proxy = filename, revision?: string): Promise<string | null> => {
    if (!withLaunch || !appid || !selected) return null;
    try {
      const wanted = launchForInstalledProxy(proxy, selected, skipLauncher);
      if (wanted.trim() === "%command%") return null;
      return await updateLaunch(wanted, revision);
    } catch (error) {
      return String(error);
    }
  };

  const checkAutoResult = async (result: Awaited<ReturnType<typeof autoInstall>>) => {
    if (result.ok) return true;
    const installedFiles = result.install && result.install.ok !== false;
    setActionError(result.error || "설치 폴더와 설정 파일을 확인하세요.");
    toaster.toast({
      title: installedFiles
        ? withSettings ? "파일 설치 완료 · 위키 설정 적용 실패" : "파일 설치 완료 · 설치 정보 확인 필요"
        : "설정 실패",
      body: result.error || "설치 폴더와 설정 파일을 확인하세요.",
    });
    if (installedFiles) {
      await onChanged();
      await onReloadPlan();
      await refreshLaunch();
    }
    return false;
  };

  /** Step 1, plus whichever of steps 2 and 3 are switched on. */
  const run = async () => {
    if (!planned || frameBlocked || running || !detail.writable || settling || !beginWork("install")) return;
    const id = ++confirmation.current;
    setActionError(null);
    try {
      const folder = detail.path.split("/").filter(Boolean).pop() ?? detail.name;
      // The INI toggle never changes the game directory or the files it needs.
      if (!stillCurrent(id)) return;
      const result = await versionPanel.execute((...extra) =>
        autoInstall(detail.target, detail.path, detail.name, [folder], withSettings, releaseChoice.release, ...extra));
      if (!result) return;
      notifyPreservedFiles(detail.name, result.install?.preserved_folder);
      if (!await checkAutoResult(result)) return;
      const applied = result.plan ?? planned;
      const framework = result.install?.reframework;
      const frameworkError = framework?.error || (applied.reframework?.automatic && framework?.installed === false
        ? "REFramework 파일을 확인할 수 없습니다." : null);
      const patcherError = result.install?.optipatcher?.error;
      // Never enable a failed dinput8 replacement in Proton. Retry the
      // framework first, then apply the overrides to the confirmed game.
      const launchError = frameworkError || patcherError
        ? withLaunch && appid ? "시작 옵션은 유지했습니다. 누락된 파일을 확인하세요." : null
        : confirmation.current === id && (!appid || steamOwner === account()) ? await applyPlannedLaunch(applied, applied.filename, result.install?.revision)
        : withLaunch && appid ? "게임 상태가 바뀌어 시작 옵션을 유지했습니다." : null;
      toaster.toast({
        title: frameworkError ? "OptiScaler는 설치했지만 REFramework 설치는 실패했습니다"
          : patcherError ? "OptiScaler 설치 완료 · OptiPatcher 오류"
          : launchError === UNCONFIRMED_LAUNCH ? "파일 설치 완료 · 시작 옵션 확인 필요"
          : launchError ? "파일은 설치했지만 시작 옵션 설정은 실패했습니다"
          : `${detail.name} · 설치 완료`,
        body: [frameworkError, patcherError, launchError].filter(Boolean).join(" / ") ||
          ["설치 파일명", applied.filename, result.install?.version].filter(Boolean).join(" · "),
      });
      await onChanged();
      await onReloadPlan();
      if (launchError || !withLaunch) await refreshLaunch();
    } catch (exc) {
      setActionError(String(exc));
      toaster.toast({ title: "설치를 완료하지 못했습니다", body: String(exc) });
      await onChanged();
    } finally {
      endWork();
    }
  };

  const requestRun = async () => {
    if (!planned || frameBlocked || running || !detail.writable || settling) return;
    const id = ++confirmation.current;
    if (!askAntiCheat(detail, () => stillCurrent(id), () => void run())) await run();
  };

  /**
   * Add REFramework on its own, for a game already set up or a download that
   * failed the first time.
   *
   * Its own action rather than "install everything again" because a 13 MB
   * download over a handheld's connection is the part that fails, and making
   * somebody reinstall OptiScaler to retry it is a poor answer to a flaky
   * network.
   */
  const addReframework = async () => {
    if (running || !beginWork()) return;
    const id = ++confirmation.current;
    try {
      const folder = detail.path.split("/").filter(Boolean).pop() ?? detail.name;
      const result = await installReframework(target, detail.path, detail.name, [folder]);
      notifyPreservedFiles(detail.name, result.preserved_folder);
      if (result.ok && result.installed !== false) {
        const launchError = confirmation.current === id ? await applyPlannedLaunch()
          : withLaunch && appid ? "게임이나 권장 옵션이 바뀌어 Steam 시작 옵션을 유지했습니다." : null;
        toaster.toast({
          title: launchError === UNCONFIRMED_LAUNCH ? "REFramework 설치 완료 · 시작 옵션 확인 필요"
            : launchError ? "REFramework 파일은 설치했지만 시작 옵션 설정은 실패했습니다" : "REFramework 설치 완료",
          body: launchError ?? detail.name,
        });
        await onChanged();
      } else {
        toaster.toast({ title: "REFramework를 설치하지 못했습니다", body: result.error || "설치 파일을 다시 확인하세요." });
      }
    } catch (exc) {
      toaster.toast({ title: "REFramework를 설치하지 못했습니다", body: String(exc) });
    } finally {
      endWork();
    }
  };

  /**
   * Take REFramework back out, leaving OptiScaler where it is.
   *
   * The isolation test. REFramework is a third-party DLL that hooks the engine,
   * and when a game stops booting after a set-up there is no way to learn
   * whether that was OptiScaler or REF unless one of them can come out on its
   * own. Making the install all-or-nothing left exactly that: a game that would
   * not start and nothing to bisect it with.
   */
  const dropReframework = async () => {
    if (running || !beginWork()) return;
    try {
      const result = await removeReframework(detail.install.path);
      notifyPreservedFiles(detail.name, result.preserved_folder);
      if (result.ok) {
        toaster.toast({
          title: "REFramework 제거 완료",
          body: "OptiScaler는 설치된 상태입니다. 게임을 실행해 문제의 원인을 확인하세요.",
        });
        await onChanged();
      } else {
        toaster.toast({ title: "REFramework를 제거하지 못했습니다", body: String(result.error) });
      }
    } catch (exc) {
      toaster.toast({ title: "REFramework를 제거하지 못했습니다", body: String(exc) });
    } finally {
      endWork();
    }
  };

  // A local folder or settings error can clear without downloading a new
  // wiki list. Re-read both the game's destination and the recommendation.
  const checkLocal = async () => {
    if (!beginWork("local")) return;
    setActionError(null);
    try {
      await onChanged();
      await onReloadPlan();
    } catch (error) {
      setActionError(String(error));
    } finally {
      endWork();
    }
  };
  const checkLabel = plan?.blocked_kind === "path" ? "설치 위치 다시 확인"
    : plan?.blocked_kind === "settings" ? "설정 파일 다시 확인" : null;
  const blockedNotice = blocked && (
    <>
      <Notice tone={plan?.blocked_kind || installed ? "warn" : "error"} title={blockedPlanTitle(plan?.blocked_kind)}>
        {blocked}
      </Notice>
      {checkLabel && (
        <DialogButton disabled={busy} onClick={() => void checkLocal()}
          style={{ width: "100%", minWidth: 0, marginTop: 8 }} onOKActionDescription={checkLabel}>
          {working === "local" ? "확인 중…" : checkLabel}
        </DialogButton>
      )}
    </>
  );

  const lookupFailure = wikiError && (
    <>
      <Notice tone="error" title="권장 설정을 읽지 못했습니다">{wikiErrorText(wikiError)}</Notice>
      <DialogButton disabled={busy} style={{ width: "100%", marginTop: 6 }}
        onClick={() => void checkLocal()}>
        {working === "local" ? "확인 중…" : "권장 설정 다시 읽기"}
      </DialogButton>
    </>
  );

  /** Download the list again and rebuild this game's plan from it. */
  const retryWiki = async () => {
    if (!beginWork()) return;
    try {
      const result = await refreshWiki();
      await onReloadPlan();
      if (result.meta?.error) {
        toaster.toast({
          title: "호환성 목록을 새로 받지 못했습니다",
          body: result.count > 0 ? `저장된 목록 ${result.count}개를 사용합니다.` : wikiErrorText(result.meta.error),
        });
        return;
      }
      toaster.toast({
        title: result.count > 0 ? "호환성 목록 다운로드 완료" : "아직 다운로드하지 못했습니다",
        body: result.count > 0
          ? `${result.count}개 항목.`
          : wikiErrorText(result.meta?.error ?? "위키에 연결하지 못했습니다."),
      });
    } catch (exc) {
      toaster.toast({ title: "아직 다운로드하지 못했습니다", body: String(exc) });
    } finally {
      endWork();
    }
  };

  const reapply = async () => {
    if (!planned || settling || !beginWork()) return;
    setActionError(null);
    setFileNotice(null);
    try {
      const folder = detail.path.split("/").filter(Boolean).pop() ?? detail.name;
      // A settings action must not reinstall DLLs or overwrite unrelated keys.
      const result = await applyAutoSettings(target, detail.path, detail.name, [folder]);
      if (!result.ok) {
        throw new Error(result.error || "OptiScaler.ini를 확인하세요.");
      }
      const issues: string[] = [];
      const currentPlan = result.plan ?? planned;
      if (filename.toLowerCase() !== currentPlan.filename.toLowerCase()) {
        issues.push(`위키 권장 파일은 ${currentPlan.filename}입니다. 현재 ${filename}을 유지했습니다.`);
      }
      if (detail.target !== target) issues.push("설치 위치와 선택한 경로가 다릅니다.");
      if (currentPlan.reframework && !refPresent) issues.push("REFramework가 필요합니다.");
      if (currentPlan.reframework && refExternal) issues.push(refCheck);
      if (currentPlan.reframework?.plugin && !pluginPresent) issues.push(`${currentPlan.reframework.plugin} 파일이 필요합니다.`);
      try {
        if (currentPlan.optipatcher) {
          const patcher = await getOptipatcherStatus(target);
          if (!patcher?.installed) issues.push("OptiPatcher가 필요합니다.");
          else {
            if (patcher.needs_update) issues.push("OptiPatcher 버전을 확인하세요.");
            if (patcher.asi_loading === false) issues.push("OptiPatcher의 ASI 로딩이 꺼져 있습니다.");
            else if (patcher.asi_loading === null) issues.push("OptiPatcher의 ASI 로딩 설정을 확인하세요.");
          }
        }
        const verification = await verifyInstall(target);
        if (!verification?.ok || !verification.complete) issues.push("설치 파일을 확인하세요.");
      } catch {
        issues.push("설치 파일 검사를 완료하지 못했습니다.");
      }
      const warning = issues.length ? issues.map(t).join(" ") + t(" 수동 설치에서 확인하세요.") : null;
      setFileNotice(warning);
      toaster.toast({
        title: warning ? "위키 설정 저장 · 파일 확인 필요" : "위키 권장 설정을 저장했습니다",
        body: warning ?? "OptiScaler.ini만 변경했습니다. 다음 실행에 적용됩니다.",
      });
    } catch (exc) {
      setActionError(String(exc));
      toaster.toast({ title: "위키 설정 적용 실패", body: String(exc) });
    } finally {
      try {
        await onResetConfig();
        await onReloadPlan();
      } finally {
        endWork();
      }
    }
  };

  /**
   * What Steam is passing now, and what it was passing before the install.
   *
   * The pair is what makes the removal question answerable: with a record,
   * "put it back" is exact and "there were none" is a fact rather than a
   * guess; without one, only the override this plugin recognises comes out.
   */
  const verifiedSteamEdit = async (id: number, before: string | null, value: string) => {
    if (!appid) return false;
    const result = await saveOpti(appid, before, value, () => confirmation.current === id,undefined,steamOwner);
    return result.state === "confirmed";
  };

  const readFilePreview = async (): Promise<FilePreview> => {
    const result = await previewConfigChange(target, detail.install.revision ?? null);
    if (!result?.ok || !result.revision || !result.ini_revision) {
      throw new Error(result?.ok ? "설정 파일을 다시 확인하세요." : result?.error || "설정 파일을 확인하지 못했습니다.");
    }
    return {revision: result.revision, ini_revision: result.ini_revision, recorded: result.recorded};
  };

  const doUninstall = async (state: LaunchState, action: LaunchAction, rememberIt: boolean, id: number, preview: FilePreview) => {
    if (!stillCurrent(id)) return;
    if (!beginWork()) return;
    setActionError(null);
    try {
      const chosen = launchChoices(state).find(choice => choice.action === action);
      const edit = chosen?.value;
      // The page can stay open while another UI changes Steam properties.
      // Check both sides of the filesystem operation. Never replace a later edit.
      if (appid && (edit != null || state.recorded !== null) && await currentLaunchOptions(appid) !== state.current) {
        throw new Error("Steam 시작 옵션이 바뀌었습니다. 다시 확인한 뒤 제거하세요.");
      }
      if (!stillCurrent(id)) return;
      // Keeping an unreadable field is not a decision to discard its backup.
      const deferred = (state.current === null || state.preserveOnly) && edit == null && state.recorded !== null;
      const keepingLayer = !!appid && state.layered!==undefined && edit==null && state.current!==null;
      // Steam backups can be created by this panel even for a manually
      // installed proxy. Keep them until the same post-write check succeeds.
      const backup = deferred || (appid && (edit != null || keepingLayer)) ? state.recorded : null;
      const expected = {...preview, recorded: state.recorded};
      const result = await uninstall(detail.install.path, true, backup, expected);
      if (!result.ok) throw new Error(result.error || "게임 폴더를 확인하세요.");
      notifyPreservedFiles(detail.name, result.preserved_folder);
      if(appid && steamOwner!==account())throw Error("파일 제거 후 Steam 계정이 변경되어 시작 옵션 작업을 중단했습니다.");
      if(appid && keepingLayer && state.current!==null) {
        await keepOptiChecked(appid,state.current,steamOwner);
        if (!deferred && backup!==null) await cleanupLaunchRecord(detail.install.path,backup);
      }
      let completed = edit == null;
      setSavedLaunch(null);
      if (appid && edit != null) {
        const unchanged = await currentLaunchOptions(appid) === state.current;
        const wrote = unchanged && await verifiedSteamEdit(id, state.current, edit);
        completed = wrote;
        if (wrote && backup !== null) {
          // Keep the original until Steam reports the requested value.
          await cleanupLaunchRecord(detail.install.path, backup);
        }
        toaster.toast({
          title: !wrote ? "파일 제거 완료 · 시작 옵션 확인 필요"
            : edit === "" ? "파일 제거 및 시작 옵션 삭제 완료" : "파일 제거 및 시작 옵션 복원 완료",
          body: wrote ? detail.name : confirmation.current !== id
            ? "게임 상태가 바뀌어 Steam 시작 옵션을 유지했습니다." : unchanged
            ? backup !== null ? "시작 옵션 백업을 유지했습니다. 설치 안내에서 다시 시도하세요."
              : "Steam에서 옵션을 저장하지 못했습니다. 시작 옵션을 직접 확인하세요."
            : "작업 중 시작 옵션이 바뀌어 기존 값을 유지했습니다.",
        });
      } else if (deferred) {
        toaster.toast({ title: "OptiScaler 제거 완료", body: state.preserveOnly ? "다른 설정을 보호하기 위해 현재 옵션을 유지했습니다." : appid
          ? "시작 옵션 백업을 유지했습니다. 설치 안내에서 복원할 수 있습니다."
          : "시작 옵션 백업을 유지했습니다. Steam에서 이 설치 위치를 확인하세요." });
      } else {
        toaster.toast({ title: "OptiScaler 제거 완료", body: detail.name });
      }
      if (completed && state.current !== null && confirmation.current === id && rememberIt && chosen && !chosen.manualOnly) await remember(PREF_REMOVE_LAUNCH, action);
      await onChanged();
    } catch (exc) {
      setActionError(String(exc));
      toaster.toast({ title: "제거 상태를 확인하세요", body: String(exc) });
    } finally {
      if (confirmation.current === id) await refreshLaunch();
      endWork();
    }
  };

  const cleanupLaunchRecord = async (dir: string, original: string) => {
    try {
      const result = await finishLaunchRestore(dir, original);
      if (!result?.ok) throw new Error(result?.error || "설치 안내에서 다시 확인하세요.");
      return true;
    } catch (error) {
      toaster.toast({ title: "시작 옵션 백업 정리 실패", body: String(error) });
      return false;
    }
  };

  const confirmRecovery = async (restore: boolean) => {
    if (!recovery || !appid || busy || pending.current || running) return;
    const id = ++confirmation.current;
    try{checkOptiAccount(appid,steamOwner,true)}
    catch(error){setActionError(String(error));return}
    const before = await currentLaunchOptions(appid);
    if (!stillCurrent(id)) return;
    let desired=recovery.value;
    let layered:string|undefined;
    try {
      if (restore && before !== null) {
        layered = withoutOpti(appid,before);
        desired = layered ?? desired;
        if (layered === undefined) checkLegacyFrames(before,desired);
      }
    } catch (error) { setActionError(String(error)); return; }
    if (restore && before === null) {
      setActionError("현재 Steam 시작 옵션을 읽지 못해 백업을 유지했습니다.");
      return;
    }
    let handled = false;
    showModal(
      <ConfirmModal
        strTitle={restore ? "설치 전 시작 옵션을 복원할까요?" : "현재 시작 옵션을 유지할까요?"}
        strOKButtonText={restore ? "복원" : "백업만 삭제"}
        strCancelButtonText="취소"
        onCancel={() => { handled = true; }}
        onOK={async () => {
          if (handled || !stillCurrent(id)) return;
          handled = true;
          if (!beginWork()) return;
          setActionError(null);
          try {
            const fresh = await getGame(detail.path, detail.name);
            if (!stillCurrent(id)) return;
            if (fresh.install.installed || fresh.pending_launch?.target !== recovery.target ||
                fresh.pending_launch.value !== recovery.value) {
              throw new Error("설치 상태나 시작 옵션 백업이 변경되었습니다. 게임 정보를 다시 열어 주세요.");
            }
            if (restore) {
              const current = await currentLaunchOptions(appid);
              if (!stillCurrent(id)) return;
              if (current !== before) throw new Error("Steam 시작 옵션이 변경되었습니다. 다시 확인하세요.");
              if ((current !== desired || layered!==undefined) && !await verifiedSteamEdit(id, current, desired))
                throw new Error("Steam에 저장된 시작 옵션을 확인하지 못해 백업을 유지했습니다.");
            }
            if(!restore && before!==null && (await currentLaunchOptions(appid))!==before)
              throw Error("현재 시작 옵션이 변경되었습니다. 다시 확인하세요.");
            if (!stillCurrent(id)) return;
            checkOptiAccount(appid,steamOwner,true);
            if (!restore && before !== null && optiRemoval(appid,before).layered !== undefined) {
              await keepOptiChecked(appid,before,steamOwner);
              if (!stillCurrent(id)) return;
            }
            if (await cleanupLaunchRecord(recovery.target, recovery.value)) {
              toaster.toast({ title: restore ? "시작 옵션 복원 완료" : "시작 옵션 백업 삭제 완료", body: detail.name });
            }
            if (confirmation.current === id) await onChanged();
          } catch (error) {
            setActionError(String(error));
          } finally {
            if (confirmation.current === id) await refreshLaunch();
            endWork();
          }
        }}
      >
        {restore ? <>
          <div>현재 옵션을 아래 백업으로 교체한 뒤 백업 파일을 삭제합니다.</div>
          <div>현재 옵션 · <Mono>{before || t("없음")}</Mono></div>
        </> : <div>Steam 설정은 그대로 두고 아래 백업 파일만 삭제합니다. 삭제 후에는 복원할 수 없습니다.</div>}
        <div>복구할 옵션 · <Mono>{desired || t("없음")}</Mono></div>
      </ConfirmModal>
    );
  };

  const confirmUninstall = async () => {
    if (running || !beginWork()) return;
    const id = ++confirmation.current;
    try {
      const [rememberedAction, canRemember, current, preview] = await Promise.all([
        recallLaunchAction(PREF_REMOVE_LAUNCH),
        isRemembering(),
        currentLaunchOptions(appid),
        readFilePreview(),
      ]);
      if (!stillCurrent(id)) return;
      const state: LaunchState = {
        ...optiRemoval(appid,current), current,
        // A setup edit may have created a backup after the game page loaded.
        // Only older backends need the cached answer. Empty and missing differ.
        recorded: preview.recorded === undefined
          ? savedLaunch ?? recordedValue(detail.install.launch_record)
          : preview.recorded,
        filename,
      };
      const choices = appid ? launchChoices(state) : [];
      // When every change was filtered for safety, no explicit decision to
      // discard the old backup was possible. Defer its cleanup as well.
      if (appid && current !== null && state.recorded !== null && current !== state.recorded &&
          choices.every(choice => choice.action === "keep")) state.preserveOnly = true;
      // A saved “remove our override” choice must never empty an unreadable field.
      const applicable = current !== null && resolveChoice(choices, rememberedAction)?.action === rememberedAction
        ? rememberedAction : null;
      let handled = false;
      showModal(
        <RemovePrompt
          gameName={detail.name}
          filename={detail.install.filename}
          external={detail.install.managed === false}
          backedUp={detail.install.backed_up.length}
          launch={appid ? state : null}
          keepLaunchBackup={!appid && state.recorded !== null}
          remembered={applicable}
          canRemember={current !== null && canRemember}
          onCancel={() => { handled = true; }}
          onConfirm={(action, rememberIt) => {
            if (handled) return;
            handled = true;
            return doUninstall(state, action, rememberIt, id, preview);
          }}
        />
      );
    } catch (error) {
      if (confirmation.current === id) setActionError(String(error));
    } finally {
      endWork();
    }
  };

  const doReset = async (preview: FilePreview) => {
    if (!beginWork()) return;
    try {
      const result = await resetConfig(target, preview.revision, preview.ini_revision);
      if (result.ok) {
        await onResetConfig(true, result.install_changed);
        if (auto) {
          const disabled = await setAutoMode(detail.path, false);
          if (!disabled.ok) throw new Error(disabled.error || "자동 설정을 끄지 못했습니다.");
          await onReloadPlan();
        }
        setActionError(null);
        setFileNotice(null);
        toaster.toast({ title: "설정 초기화 완료", body: "기본 OptiScaler.ini를 복원했습니다." });
      } else {
        setActionError(result.error || "설정 파일을 확인하세요.");
        toaster.toast({ title: "초기화 실패", body: String(result.error) });
      }
    } catch (exc) {
      toaster.toast({ title: "초기화 상태를 확인하세요", body: String(exc) });
    } finally {
      endWork();
    }
  };

  const confirmReset = async () => {
    if (running || !beginWork()) return;
    const id = ++confirmation.current;
    let preview: FilePreview;
    try {
      preview = await readFilePreview();
    } catch (error) {
      if (confirmation.current === id) setActionError(String(error));
      return;
    } finally {
      endWork();
    }
    if (!stillCurrent(id)) return;
    let handled = false;
    showModal(
      <ConfirmModal
        strTitle="기본 설정으로 초기화할까요?"
        strOKButtonText="초기화"
        strCancelButtonText="취소"
        onCancel={() => { handled = true; }}
        onOK={() => {
          if (handled || !stillCurrent(id)) return;
          handled = true;
          return doReset(preview);
        }}
      >
        <span translate="no">{detail.name}</span>의 OptiScaler.ini를 기본값으로 교체합니다. 직접 변경한 설정은 사라집니다.
        {auto ? " 위키 자동 설정도 꺼집니다." : ""}
        {" "}Steam 시작 옵션과 설치한 DLL은 유지됩니다.
      </ConfirmModal>
    );
  };

  // -- what the log row has to say -----------------------------------------
  const warnings = report?.counts?.warning ?? 0;
  const errors = (report?.counts?.error ?? 0) + (report?.counts?.critical ?? 0);
  const problems = warnings + errors;
  let logSummary: string;
  let logPill: React.ReactNode;
  if (report === undefined) {
    logSummary = "최근 로그를 확인하고 있습니다.";
    logPill = <Pill>확인 중</Pill>;
  } else if (!report || report.error) {
    logSummary = "로그를 읽지 못했습니다. 로그 화면에서 다시 시도하세요.";
    logPill = <Pill color="#5a4a20">읽기 실패</Pill>;
  } else if (report.log_mode) {
    logSummary = report.log_mode === "session"
      ? "실행할 때마다 별도 파일에 기록하도록 설정되어 있습니다."
      : "로그 저장 위치를 별도로 지정했습니다. 로그 화면에서 설정을 확인하세요.";
    logPill = <Pill>별도 로그</Pill>;
  } else if (!report.log_present || !report.log_size) {
    logSummary = report.config_error ? "로그가 없습니다. 설정 파일을 먼저 확인하세요."
      : report.logging_enabled === "true"
      ? "기록이 없습니다. 게임을 다시 실행한 뒤 확인하세요."
      : "아직 로그가 없습니다. 여기서 로그 기록을 켜고 게임을 한 번 실행하세요.";
    logPill = <Pill>로그 없음</Pill>;
  } else if (problems > 0) {
    logSummary = (report.older_than_ini ? t("현재 설정을 저장하기 전의 로그입니다. ") : "") +
      t(`최근 로그에서 경고 ${warnings.toLocaleString()}건, 오류 ${errors.toLocaleString()}건을 찾았습니다. 상세 목록은 최근 25건까지 표시합니다.`);
    logPill = <Pill color="#5a4a20">{errors > 0 ? `오류 ${errors.toLocaleString()}` : `경고 ${warnings.toLocaleString()}`}</Pill>;
  } else if (report.older_than_ini) {
    logSummary = "현재 설정을 저장하기 전의 로그입니다. 다음 실행 후 확인하세요.";
    logPill = <Pill>이전 기록</Pill>;
  } else {
    logSummary = "읽은 로그에 경고나 오류가 없습니다.";
    logPill = <Pill>오류 없음</Pill>;
  }

  const missingIni = detail.install.ini_present === false;
  const extraProxies = detail.install.extra_proxies ?? [];
  const attention = installed && (missingIni || extraProxies.length > 0);
  const foldRows = (
    <PanelSection title="도구">
      {installed || planned || loadingWiki ? (
        <PanelSectionRow>
          <Field
            label="수동 설치"
            description="설치 경로 · 버전 변경 · DLL · OptiPatcher · FSR 4"
            onClick={onManual}
            onActivate={onManual}
            focusable
            bottomSeparator="standard"
            childrenLayout="inline"
            childrenContainerWidth="min"
          >
            <span style={{ opacity: 0.5 }}>›</span>
          </Field>
        </PanelSectionRow>
      ) : null}
      <PanelSectionRow>
        <Field
          label="로그"
          // What the log says once there is one: that sentence used to be on
          // the "Not running" row, which was never a step of setting a game up.
          description={
            installed
              ? logSummary
              : "OptiScaler가 불러온 항목, 감지한 GPU, 오류 정보."
          }
          onClick={onLogs}
          onActivate={onLogs}
          focusable
          bottomSeparator="standard"
          childrenLayout="inline"
          childrenContainerWidth="min"
        >
          {installed ? logPill : <Pill>로그 없음</Pill>}
        </Field>
      </PanelSectionRow>
    </PanelSection>
  );

  // -- not set up yet -------------------------------------------------------
  if (!installed) {
    // REFramework, when this game needs it, goes first: it is what OptiScaler
    // hooks into, so it is the step everything below depends on. It is not
    // offered as a toggle the way the launch options and the wiki's settings
    // are — those are choices, and "install OptiScaler in a configuration that
    // cannot work" is not one.
    const refStep = ref && ref.automatic ? 1 : 0;
    const steps = refStep + 1 +
      (planned && needsLaunch && appid && withLaunch ? 1 : 0) +
      (planned && withSettings ? 1 : 0);
    /** Step numbers, so inserting one above does not renumber by hand. */
    let step = 0;
    const next = () => (step += 1);
    const runLabel = busy && !versionPanel.stale
      ? working === "install" ? releaseChoice.release === "nightly" ? "v10 다운로드 및 설치 중…" : "설치 중…"
        : savingConfig ? "설정 저장 중…" : "처리 중…"
      : settling
        ? "게임의 위키 항목 읽는 중…"
        : steps >= 4
          ? `${steps}단계 모두 실행`
          : steps === 3
            ? "세 단계 모두 실행"
            : steps === 2
              ? "두 단계 모두 실행"
              : "설치만 진행";

    return (
      <>
        <PanelSection title="설치 안내">
          {(!planned || repairNeedsManual || versionPanel.attached || versionPanel.foreign) && <ReleaseActivity panel={versionPanel} onManual={onManual} />}
          {recovery ? (
            <PanelSectionRow>
              <Notice tone="warn" title="설치 전 시작 옵션 백업이 남아 있습니다">
                {running ? "게임 종료 후 시작 옵션을 확인하세요." : "복원하기 전에 현재 옵션과 백업을 비교할 수 있습니다."}
              </Notice>
              <Focusable flow-children="horizontal" style={{ display: "flex", gap: 8, marginTop: 8 }}>
                <DialogButton disabled={busy || running} onClick={() => void confirmRecovery(true)}
                  style={{ flex: "1 1 155px", minWidth: 0 }}>시작 옵션 복원</DialogButton>
                <DialogButton disabled={busy || running} onClick={() => void confirmRecovery(false)}
                  style={{ flex: "1 1 155px", minWidth: 0 }}>현재 옵션 유지</DialogButton>
              </Focusable>
            </PanelSectionRow>
          ) : null}
          {!appid && detail.pending_launch ? (
            <PanelSectionRow>
              <Notice tone="warn" title="설치 전 시작 옵션 백업이 남아 있습니다">
                Steam에서 이 설치 위치를 확인할 수 없어 시작 옵션을 변경하지 않았습니다. 저장소를 연결하고 게임 목록을 다시 읽어 주세요.
              </Notice>
            </PanelSectionRow>
          ) : null}
          {detail.install.ini_invalid ? (
            <PanelSectionRow>
              <Notice tone="warn" title="기존 설정 파일을 확인하세요">
                OptiScaler.ini에서 설정을 읽을 수 없습니다. 파일을 확인하거나 수동 설치에서 ‘기존 OptiScaler.ini 유지’를 꺼 주세요.
              </Notice>
            </PanelSectionRow>
          ) : null}
          {detail.install.incomplete_install && (!repair || repairNeedsManual) ? (
            <PanelSectionRow>
              <Notice tone="warn" title="기존 설치 파일을 확인하세요">
                설치 기록은 남아 있지만 OptiScaler를 찾지 못했습니다. 게임 업데이트가 끝난 뒤 수동 설치에서 기존 폴더를 확인하세요.
              </Notice>
            </PanelSectionRow>
          ) : null}
          <PanelSectionRow>
            {loadingWiki ? (
              <Notice tone="info">OptiScaler 위키 확인 중…</Notice>
            ) : lookupFailure ? (
              lookupFailure
            ) : planned ? (
              <Notice
                tone={planned.warnings?.length || planned.unresolved?.length || (ref && !ref.automatic) || ref?.plugin ? "warn" : "success"}
                title="위키에서 설치 정보를 찾았습니다"
              >
                <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "4px 8px", overflowWrap: "anywhere" }}>
                  <span translate="no">{planned.game}</span>
                  {recommendation?.compatibility ? <span>호환성 {recommendation.compatibility}</span> : null}
                  {recommendation?.inputs ? <span>입력 · {recommendation.inputs}</span> : null}
                  {planned.optipatcher ? <Pill color="#455886">OptiPatcher 포함</Pill> : null}
                </div>
                {settling ? "게임별 상세 항목을 읽는 중입니다. 설치 단계가 바뀔 수 있습니다." : null}
              </Notice>
            ) : blocked ? (
              blockedNotice
            ) : (
              <WikiTrouble
                recommendation={recommendation}
                busy={busy}
                onRetry={() => void retryWiki()}
              />
            )}
          </PanelSectionRow>
          {planned ? <WikiNotes plan={planned} /> : null}
          {actionError ? <PanelSectionRow><Notice tone="error">{actionError}</Notice></PanelSectionRow> : null}
          {(!planned || repairNeedsManual) && !loadingWiki ? (
            <PanelSectionRow>
              <Focusable style={{ display: "flex" }}>
                <DialogButton
                  className={repair ? "b primary optiSubmit" : undefined}
                  onClick={onManual}
                  onOKActionDescription="이 게임 수동 설치"
                  style={{ flexGrow: 1 }}
                >
                  {repair ? "수동 재설치" : "수동 설치"}
                </DialogButton>
              </Focusable>
            </PanelSectionRow>
          ) : null}
        </PanelSection>

        {planned && !repairNeedsManual ? (
          <div className="optiInstall"><PanelSection>
            {detail.install.recorded_version && detail.install.incomplete_install && <PanelSectionRow>
              <Notice tone="warn" title={[t("DLL 누락 · 재설치 필요"), detail.install.recorded_filename].filter(Boolean).join(" · ")}>
                설치 기록의 DLL이 없습니다. 이전에 설치한 버전을 선택했습니다.
              </Notice>
            </PanelSectionRow>}
            <ReleasePicker panel={versionPanel} />
            {ref ? (
              <PanelSectionRow>
                <Field
                  label={
                    <StepLabel n={ref.automatic ? next() : undefined} done={refPresent && !refExternal}>
                      {refExternal ? "기존 dinput8.dll 감지" : refPresent ? "REFramework가 이미 있습니다" : "REFramework 설치"}
                    </StepLabel>
                  }
                  description={
                    !ref.automatic
                      ? refExternal ? refCheck : refPresent ? "기존 REFramework 파일이 있습니다. 게임에 맞는 빌드인지 확인하세요." : refNeeded
                      : refPresent
                      ? `${detail.reframework?.dll ?? ref.dll} 파일이 이미 실행 파일 옆에 있습니다. 기존 파일을 백업하고 위키에서 요구하는 빌드로 교체합니다. 설치 시 Insert는 OptiScaler, Home은 REFramework에 배정하고 REFramework는 닫힌 시작 상태로 설정합니다.`
                      : refNeeded + t(" REFramework 메뉴는 Home 키로 열며 게임 시작 시에는 닫혀 있습니다.")
                  }
                  bottomSeparator="standard"
                  childrenLayout="inline"
                  childrenContainerWidth="min"
                  focusable
                >
                  {ref.automatic ? (
                    <span style={{ fontSize: "12px", opacity: 0.85 }}>필수</span>
                  ) : (
                    <Pill color="#5a4a20">직접 설치</Pill>
                  )}
                </Field>
              </PanelSectionRow>
            ) : null}

            {ref ? <PluginStep wanted={ref} present={pluginPresent} /> : null}

            <PanelSectionRow>
              <Field
                label={<StepLabel n={next()}>OptiScaler 설치 파일명: <Mono>{planned.filename}</Mono></StepLabel>}
                description={<span translate="no" style={{ overflowWrap: "anywhere" }}>{shorten(detail.target)}</span>}
                bottomSeparator="standard"
                childrenLayout="inline"
                childrenContainerWidth="min"
              >
                <span style={{ fontSize: "12px", opacity: 0.85 }}>필수</span>
              </Field>
            </PanelSectionRow>

            {needsLaunch && appid ? (
              <PanelSectionRow>
                <ToggleField
                  label={<StepLabel n={withLaunch ? next() : undefined}>Steam 시작 옵션 설정</StepLabel>}
                  description={
                    <span style={{ overflowWrap: "anywhere" }}>
                      {withLaunch ? "기존 옵션에 병합합니다." : "아래 옵션을 Steam에 직접 추가하세요."}
                      {withLaunch && launcherChoice && " · DX12 · DXVK GPU 설정"}
                      {!withLaunch && <> <Mono>{launchWanted}</Mono></>}
                      {ref ? ` · ${planned.filename} 및 ${ref.dll} 모두 필요합니다.` : null}
                    </span>
                  }
                  checked={withLaunch}
                  disabled={busy}
                  bottomSeparator="standard"
                  onChange={checked => {
                    if (busy || checked === withLaunch) return;
                    setWithLaunch(checked);
                    // Steam may have been edited while this step was off.
                    if (checked) void refreshLaunch();
                  }}
                />
              </PanelSectionRow>
            ) : null}

            {needsLaunch && appid && launcherChoice && <PanelSectionRow>
              <ToggleField label="런처 건너뛰기" checked={skipLauncher} disabled={busy || !withLaunch || launchLoading || !launchReadable}
                description={skipLauncher ? "게임을 바로 실행합니다." : "HoYoPlay 런처를 통해 실행합니다. DX12와 DXVK 설정은 유지됩니다."}
                onChange={setSkipChoice} bottomSeparator="standard" />
            </PanelSectionRow>}
            {needsLaunch && appid && withLaunch && <PanelSectionRow>
              <LaunchFrame frame={{...frame,refresh:()=>{frame.refresh();void refreshLaunch();}}} busy={busy} reading={launchLoading}/>
            </PanelSectionRow>}
            {!appid && needsLaunch ? (
              <PanelSectionRow>
                <Notice tone="warn" title="시작 옵션을 직접 설정하세요">
                  Steam에서 이 설치 위치를 확인할 수 없습니다. 게임을 실행하는 런처에 <Mono>{launchWanted}</Mono> 옵션을 추가하세요.
                </Notice>
              </PanelSectionRow>
            ) : null}

            <PanelSectionRow>
              <ToggleField
                label={
                  <StepLabel n={withSettings ? next() : undefined}>
                    {planned.settings.length > 0
                      ? `위키 권장 설정 ${planned.settings.length}개 적용`
                      : "이 게임의 위키 권장 설정 사용"}
                  </StepLabel>
                }
                description={
                  withSettings
                    ? settingsSummary(planned) || "현재 별도 설정이 없습니다. 위키 권장 설정 사용 여부를 저장합니다."
                    : "위키 권장값을 적용하지 않습니다. 게임별 설치 위치와 필수 파일은 그대로 확인합니다."
                }
                checked={withSettings}
                disabled={busy}
                bottomSeparator="standard"
                onChange={setWithSettings}
              />
            </PanelSectionRow>

            {planned && withSettings ? <HotkeyNote plan={planned} /> : null}

            <AntiCheatNotice detail={detail} />
            {running ? (
              <PanelSectionRow><Notice tone="warn">게임을 종료한 뒤 설치하세요.</Notice></PanelSectionRow>
            ) : null}
            {!detail.writable ? (
              <PanelSectionRow>
                <Notice tone="error" title="폴더에 쓰기 권한이 없습니다">
                  <Mono>{shorten(detail.target)}</Mono>
                </Notice>
              </PanelSectionRow>
            ) : null}

            {!versionPanel.attached && !versionPanel.foreign && <ReleaseActivity panel={versionPanel} />}
            <PanelSectionRow>
              <Focusable style={{ display: "flex" }}>
                <DialogButton
                  className="b primary optiSubmit"
                  disabled={versionPanel.disabled || frameBlocked || settling || !detail.writable}
                  onClick={() => versionPanel.submit(requestRun)}
                  onOKActionDescription={versionPanel.recheck ? "다시 확인" : "선택한 단계로 설치"}
                  style={{ flexGrow: 1, fontSize: 15, fontWeight: 600, padding: "12px 8px", boxShadow: "inset 0 -3px #66c0f4" }}
                >
                  {(busy && !versionPanel.stale) || settling ? runLabel : versionPanel.recheck ? t("다시 확인")
                    : t(repair ? "OptiScaler 재설치" : "OptiScaler 설치") + " · " + (releaseChoice.release === "nightly" ? "v10 · " : "") + t(runLabel)}
                  {!busy && !versionPanel.recheck && versionPanel.resume ? " · " + t(versionPanel.resume)
                    : !busy && actionError && releaseChoice.release === "nightly" && " · " + t("다시 시도")}
                </DialogButton>
              </Focusable>
            </PanelSectionRow>
          </PanelSection></div>
        ) : null}

        {foldRows}

        <PanelSection>
          <PanelSectionRow>
            <Focusable
              focusWithinClassName="gpfocuswithin"
              style={{ fontSize: "12px", opacity: 0.82, padding: "4px 0", lineHeight: 1.45 }}
            >
              OptiScaler가 교체하는 파일은 모두 백업되며 제거 시 복원됩니다.
            </Focusable>
          </PanelSectionRow>
        </PanelSection>
      </>
    );
  }

  // -- already set up -------------------------------------------------------
  const backedUp = detail.install.backed_up.length;
  return (
    <>
      {recoveryMode && installed && detail.install.managed && <PanelSection title="원상 복구">
        <PanelSectionRow><DialogButton disabled={busy || running} onClick={() => void confirmUninstall()}>
          OptiScaler 제거 및 백업 복원
        </DialogButton></PanelSectionRow>
      </PanelSection>}
      <PanelSection title="설치 상태">
        <ReleaseActivity panel={versionPanel} onManual={onManual} />
        <AntiCheatNotice detail={detail} />
        {attention ? (
          <PanelSectionRow>
            <Notice tone="warn" title="설치 파일 점검 필요">
              {detail.install.ini_invalid
                ? "OptiScaler.ini에서 설정을 읽을 수 없습니다. 파일을 확인하거나 설정 초기화로 기본값을 복원하세요. "
                : missingIni ? "OptiScaler.ini가 없습니다. 설정 초기화로 기본 파일을 만들 수 있습니다. " : null}
              {extraProxies.length ? `다른 프록시 DLL도 감지했습니다. 수동 설치에서 확인하세요. ${extraProxies.join(", ")}` : null}
            </Notice>
          </PanelSectionRow>
        ) : null}
        {fileNotice ? <PanelSectionRow><Notice tone="warn">{fileNotice}</Notice></PanelSectionRow> : null}
        {actionError ? <PanelSectionRow><Notice tone="error">{actionError}</Notice></PanelSectionRow> : null}
        <PanelSectionRow>
          <Field
            label={<StepLabel done>설치 파일명 <Mono>{detail.install.filename}</Mono></StepLabel>}
            description={[
              detail.install.version ?? "알 수 없는 빌드",
              buildDate(detail.install.version),
              backedUp > 0 ? `${backedUp}개 파일 백업됨` : null,
              detail.install.managed ? "이 플러그인에서 관리" : "외부에서 설치됨",
            ]
              .filter(Boolean)
              .join(" · ")}
            onClick={onManual}
            onActivate={onManual}
            focusable
            bottomSeparator="standard"
            childrenLayout="inline"
            childrenContainerWidth="min"
          >
            <Pill>{attention ? "수동 설치 열기" : "버전 변경 · 재설치"}</Pill>
          </Field>
        </PanelSectionRow>

        {planned ? <WikiNotes plan={planned} /> : null}

        {loadingWiki ? (
          <PanelSectionRow><Notice tone="info">OptiScaler 위키 확인 중…</Notice></PanelSectionRow>
        ) : needsLaunch && appid ? (
          launchLoading ? (
            <PanelSectionRow><div style={{ fontSize: 13 }}>Steam 시작 옵션 확인 중…</div></PanelSectionRow>
          ) : launchReadable && !previewError && asi ? (
            <PanelSectionRow>
              <Field
                label={<StepLabel done={overrideSet}>{overrideSet ? "시작 옵션 설정 완료" : "시작 옵션 미설정"}</StepLabel>}
                description={<Mono>{overrideSet ? launchNow : installedPreview ?? launchWanted}</Mono>}
                focusable={!busy && !overrideSet}
                onClick={!busy && !overrideSet ? () => void applyLaunchOptions(launchWanted) : undefined}
                onActivate={!busy && !overrideSet ? () => void applyLaunchOptions(launchWanted) : undefined}
                bottomSeparator="standard"
              >
                {!overrideSet && <Pill>설정</Pill>}
              </Field>
            </PanelSectionRow>
          ) : launchReadable && !previewError ? (
            <PanelSectionRow>
              <ToggleField
                label={
                  <StepLabel done={overrideSet}>
                    {overrideSet ? "시작 옵션 설정 완료" : "시작 옵션 미설정"}
                  </StepLabel>
                }
                description={
                  <span style={{ overflowWrap: "anywhere" }}>
                    {overrideSet ? "현재 옵션" : "필요한 옵션"} · <Mono>{overrideSet ? launchNow : installedPreview ?? launchWanted}</Mono>
                  </span>
                }
                checked={overrideSet}
                disabled={busy}
                bottomSeparator="standard"
                onChange={(checked) => void applyLaunchOptions(checked ? launchWanted : "")}
              />
            </PanelSectionRow>
          ) : (
            <PanelSectionRow>
              <Field
                label={<StepLabel>Steam 시작 옵션</StepLabel>}
                description={previewError || "Steam에서 기존 옵션을 읽지 못했습니다. 다시 확인해도 옵션은 변경되지 않습니다."}
                onClick={() => void refreshLaunch()}
                onActivate={() => void refreshLaunch()}
                focusable
                bottomSeparator="standard"
                childrenLayout="inline"
                childrenContainerWidth="min"
              >
                <Pill>다시 확인</Pill>
              </Field>
            </PanelSectionRow>
          )
        ) : null}

        {launcherChoice && appid && launchReadable && !launchLoading && <PanelSectionRow>
          <ToggleField label="런처 건너뛰기" checked={overrideSet ? savedMode === true : skipLauncher}
            disabled={busy || running || loadingWiki}
            description={overrideSet
              ? "변경하면 Steam 시작 옵션에 바로 저장합니다. 꺼도 DX12와 DXVK 설정은 유지됩니다."
              : "Steam 시작 옵션을 설정할 때 반영됩니다."}
            onChange={checked => {
              if (overrideSet) void applyLaunchOptions(launchForInstalledProxy(filename, planned, checked));
              else setSkipChoice(checked);
            }} bottomSeparator="standard" />
        </PanelSectionRow>}

        {/* Only for the games whose entry asks for it. For everything else
            there is no such thing as REFramework being missing, and a row
            saying so would be a permanent unticked step on every game in the
            library. */}
        {ref ? (
          <>
            {/* A toggle rather than a tick, and this is the one place the
                "not a choice" reasoning was wrong. REFramework is required for
                the game to work — but it is also a third-party DLL that can
                stop the game booting, and when that happens the only way to
                find out which of the two mods did it is to remove one. An
                install with no way to bisect it is a bug report nobody can
                answer. */}
            {ref.automatic || refPresent ? (
              <PanelSectionRow>
                <ToggleField
                  label={
                    <StepLabel done={refPresent && !refExternal}>
                      {refExternal ? "REFramework 확인 필요" : refPresent ? "REFramework 설치 완료" : "REFramework 누락"}
                    </StepLabel>
                  }
                  description={
                    refExternal ? t(refCheck) + t(" 외부 파일은 자동으로 제거하지 않습니다.") : refPresent
                      ? [
                          detail.reframework?.revision
                            ? `빌드 ${detail.reframework.revision.slice(0, 12)}`
                            : ref.variant === "pd-upscaler"
                              ? "pd-upscaler 빌드"
                              : "나이틀리 빌드",
                          detail.install.reframework?.managed
                            ? "이 플러그인으로 설치됨"
                            : "이미 폴더에 있음",
                          running ? "게임 종료 후 변경하세요" : "게임이 실행되지 않으면 끄세요",
                        ].join(" · ")
                      : refNeeded
                  }
                  checked={refPresent && !refExternal}
                  disabled={busy || running || refExternal}
                  bottomSeparator="standard"
                  onChange={(checked) =>
                    !refExternal && void (checked ? addReframework() : dropReframework())}
                />
              </PanelSectionRow>
            ) : (
              <PanelSectionRow>
                <Field
                  label={<StepLabel done={refPresent}>REFramework 누락</StepLabel>}
                  description={refNeeded}
                  focusable
                  bottomSeparator="standard"
                  childrenLayout="inline"
                  childrenContainerWidth="min"
                >
                  <Pill color="#5a4a20">직접 설치</Pill>
                </Field>
              </PanelSectionRow>
            )}
            <PluginStep wanted={ref} present={pluginPresent} />
          </>
        ) : null}

        {planned && auto ? <HotkeyNote plan={planned} verified={refPresent && !refExternal} /> : null}

        {!planned && !loadingWiki ? (
          lookupFailure ? (
            <PanelSectionRow>{lookupFailure}</PanelSectionRow>
          ) : blocked ? (
            <PanelSectionRow>{blockedNotice}</PanelSectionRow>
          ) : recommendation && !recommendation.list_available ? (
            // Same distinction as before the install: a list that would not
            // download is a fault, not a verdict on this game.
            <PanelSectionRow>
              <WikiTrouble
                recommendation={recommendation}
                busy={busy}
                onRetry={() => void retryWiki()}
              />
            </PanelSectionRow>
          ) : (
            <PanelSectionRow>
              <Field
                label={<StepLabel>일치하는 위키 항목이 없습니다</StepLabel>}
                description="자동으로 유지되는 설정이 없습니다. ‘수동 설치’에서 항목을 직접 선택하거나 모든 설정을 직접 조정하세요."
                onClick={onManual}
                onActivate={onManual}
                focusable
                bottomSeparator="standard"
                childrenLayout="inline"
                childrenContainerWidth="min"
              >
                <span style={{ opacity: 0.5 }}>›</span>
              </Field>
            </PanelSectionRow>
          )
        ) : null}

        {planned ? (
          <PanelSectionRow>
            <ToggleField
              label={
                <StepLabel done={auto}>
                  {auto ? "위키 권장 설정 사용 중" : "위키 권장 설정 사용 안 함"}
                </StepLabel>
              }
              description={
                auto
                  ? settingsSummary(planned) || "이 게임에는 별도의 권장 설정이 없습니다."
                  : "모든 옵션을 직접 설정합니다. 이 기능을 켜면 게임에 필요한 설정을 위키 기준으로 유지합니다."
              }
              checked={auto}
              disabled={busy}
              bottomSeparator="standard"
              onChange={(checked) => void onSetAuto(checked)}
            />
          </PanelSectionRow>
        ) : null}

        {/* Only while this game is up. "Not running" was being listed as the
            last step of setting a game up, which it never was: nothing about it
            is a step, and a game sitting in the library is not half-configured
            for being closed. What the log had to say is one row down, under
            Logs, where it belongs whether or not the game is running. */}
        {running ? (
          <PanelSectionRow>
            <Field
              label={
                <StepLabel done={Boolean(live?.attached)}>
                  {live?.attached ? "현재 실행 중" : "실행 중, 실시간 제어 없음"}
                </StepLabel>
              }
              description={
                live?.attached ? `실시간 제어 연결됨. ${logSummary}` : liveReason(live)
              }
              onClick={onLogs}
              onActivate={onLogs}
              focusable
              bottomSeparator="standard"
              childrenLayout="inline"
              childrenContainerWidth="min"
            >
              {logPill}
            </Field>
          </PanelSectionRow>
        ) : null}
      </PanelSection>

      {foldRows}

      <PanelSection title="설정 및 제거">
        <PanelSectionRow>
          <div style={{ fontSize: 13, lineHeight: 1.4, padding: "0 0 6px" }}>
            {running ? "설정 초기화와 파일 제거는 게임 종료 후 가능합니다." : null}
            {planned ? " 다시 설정은 DLL을 유지하고 위키 권장값만 덮어씁니다." : null}
          </div>
        </PanelSectionRow>
        <PanelSectionRow>
          {/* One row rather than three stacked buttons: on a handheld the
              things you rarely do should not each cost a screenful, and
              removing has to stay reachable without hunting for it. */}
          <Focusable style={{ display: "flex", gap: "8px" }} flow-children="horizontal">
            {planned ? (
              <DialogButton
                disabled={busy || settling || missingIni}
                onClick={() => void reapply()}
                onOKActionDescription="위키 기준으로 다시 설정"
                style={{ flex: "1 1 0", minWidth: 0, fontSize: "13px", padding: "8px 6px" }}
              >
                다시 설정
              </DialogButton>
            ) : null}
            <DialogButton
              disabled={busy || running}
              onClick={() => void confirmReset()}
              onOKActionDescription="기본 설정으로 초기화"
              style={{ flex: "1 1 0", minWidth: 0, fontSize: "13px", padding: "8px 6px" }}
            >
              설정 초기화
            </DialogButton>
            <DialogButton
              disabled={busy || running}
              onClick={() => void confirmUninstall()}
              onOKActionDescription="OptiScaler 제거"
              style={{
                flex: "1 1 0",
                minWidth: 0,
                fontSize: "13px",
                padding: "8px 6px",
                boxShadow: "inset 0 -2px #ed9494",
              }}
            >
              제거
            </DialogButton>
          </Focusable>
        </PanelSectionRow>
        <PanelSectionRow>
          <Focusable
            focusWithinClassName="gpfocuswithin"
            style={{ fontSize: "12px", opacity: 0.82, padding: "4px 0", lineHeight: 1.45 }}
          >
            {detail.install.managed === false
              ? "확인된 OptiScaler 프록시와 OptiScaler.ini를 제거합니다. 외부 DLL과 모드 폴더는 유지합니다."
              : backedUp > 0
              ? `제거하면 백업한 ${backedUp}개 파일을 복원합니다.`
              : "이 플러그인이 설치한 OptiScaler 파일을 제거합니다."}
            {detail.install.managed !== false && (ref || refPresent)
              ? " REFramework 메뉴 설정과 백업은 남을 수 있습니다." : null}
          </Focusable>
        </PanelSectionRow>
      </PanelSection>
    </>
  );
}
