import { wikiErrorText, wikiSource } from "../wikiDisplay";
import { t as displayText } from "../../locale";
import { zenlessMode } from "../../zenless";
import {account} from "../../steam";
import {previewOpti,readLayerOptions,saveOpti,checkOptiAccount} from "../../layers";
import {
  ButtonItem,
  ConfirmModal,
  DropdownItem,
  Focusable,
  PanelSection,
  PanelSectionRow,
  ToggleField,
  showModal,
} from "@decky/ui";
import { toaster } from "../../locale/toast";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { BeginWork, GameJob } from "../hooks/useGameWork";
import { install, setWikiEntry } from "../api";
import {
  currentLaunchOptions,

  UNCONFIRMED_LAUNCH,
  supportsLauncherChoice,
  launchForInstalledProxy,
  mergeLaunchOptions,
  backupLaunchOptions,
} from "../launchOptions";
import { PREF_INSTALL_LAUNCH, isRemembering, recall, remember } from "../prefs";
import { useAutoPlan } from "../hooks/useAutoPlan";
import type { GameDetail, LiveStatus, PayloadStatus } from "../types";
import { blockedPlanTitle, notifyPreservedFiles, KeyValue, Mono, Notice, Pill } from "./Common";
import { Fsr4Panel } from "./Fsr4Panel";
import { AntiCheatNotice, askAntiCheat } from "./AntiCheat";
import { ReleaseActivity, isNightly, ReleasePicker, useReleasePanel, type ReleaseChoice } from "./ReleasePicker";
import { WikiNotes } from "./SetupChecklist";
import { LivePanel } from "./LivePanel";
import { OptipatcherPanel, readPatcher } from "./OptipatcherPanel";
import { WikiSearch } from "./WikiSearch";

interface Props {
  releaseChoice: ReleaseChoice;
  detail: GameDetail;
  wiki?: ReturnType<typeof useAutoPlan>;
  status: PayloadStatus | null;
  appid: string | null;
  live: LiveStatus | null;
  running?: boolean;
  savingConfig?: boolean;
  /** File work begun on any tab of this game, including an earlier visit here. */
  working?: boolean;
  onWorking?: BeginWork;
  onChanged: () => Promise<void> | void;
}

/**
 * Asked once, right after an install that needs it.
 *
 * Without the override Proton loads its own copy of the DLL and OptiScaler
 * never runs at all, so this is the difference between an install that works
 * and one that silently does nothing — worth interrupting for, but not worth
 * asking twice, hence "Remember my choice".
 */
function LaunchOptionsPrompt({
  filename,
  launchOption,
  restore,
  canRemember,
  closeModal,
  onDecide,
}: Readonly<{
  filename: string;
  launchOption: string;
  restore?: string;
  /** False once the user has turned remembering off under Settings. */
  canRemember: boolean;
  closeModal?: () => void;
  onDecide: (apply: boolean, remember: boolean) => void;
}>) {
  const [rememberIt, setRememberIt] = useState(false);
  return (
    <ConfirmModal
      strTitle={restore !== undefined ? "이전 DLL의 시작 옵션을 되돌릴까요?" : "Steam 시작 옵션을 설정할까요?"}
      strOKButtonText={restore !== undefined ? "설치 전 옵션 복원" : "자동으로 설정"}
      strCancelButtonText={restore !== undefined ? "현재 옵션 유지" : "나중에"}
      closeModal={closeModal}
      onOK={() => onDecide(true, rememberIt)}
      onCancel={() => onDecide(false, rememberIt)}
    >
      <div style={{ fontSize: "14px", lineHeight: 1.5 }}>
        {restore !== undefined
          ? "ASI 로더에는 DLL 재정의가 필요하지 않습니다. Steam 시작 옵션을 설치 전 상태로 복원합니다."
          : filename.toLowerCase().endsWith(".asi")
          ? "ASI 로더와 별도로 이 게임에 필요한 시작 옵션을 추가합니다."
          : <>이 설정이 없으면 Proton이 자체 <Mono>{filename}</Mono> 파일을 불러오므로 OptiScaler가 실행되지 않습니다.</>}
        <div style={{ margin: "8px 0" }}>
          <Mono>{restore === undefined ? launchOption : restore || displayText("시작 옵션 없음")}</Mono>
        </div>
      </div>
      {canRemember ? (
        <ToggleField
          label="선택 기억하기"
          checked={rememberIt}
          bottomSeparator="none"
          onChange={setRememberIt}
        />
      ) : null}
    </ConfirmModal>
  );
}

/**
 * Everything about one install that is not the three steps: which file name,
 * which folder, OptiPatcher, FSR 4 files, the wiki entry to follow and the
 * launch options. Reached from "Manual setup" on the setup checklist,
 * which is where the majority of games never have to come.
 */
export function InstallPanel({ detail, status, appid, live, onChanged, running = false, savingConfig = false, working = false, onWorking, wiki, releaseChoice }: Props) {
  const steamOwner=account();
  const manualFilename = useRef(false);
  const launchRequest = useRef(0);
  const recorded = detail.install.recorded_filename;
  const [filename, setFilename] = useState(detail.install.filename ?? recorded ?? "dxgi.dll");
  const installPath = detail.install.installed || recorded ? detail.install.path : detail.target;
  const [target, setTarget] = useState(installPath);
  const [preserveIni, setPreserveIni] = useState(true);
  const [installError, setInstallError] = useState<string | null>(null);
  const writable = target === detail.target ? detail.writable
    : detail.candidates.find(folder => folder.path === target)?.writable ?? false;
  const operation = useRef(0);
  const installing = useRef(false);
  const refreshingInstall = useRef(false);
  const [offer, setOffer] = useState<{ id: number; previous?: string; revision?: string } | null>(null);
  const [optipatcher, setOptipatcher] = useState<boolean | null>(null);
  const [parentBusy, setParentBusy] = useState(false);
  // Only one of these runs at a time: every one of them is refused while busy.
  const job = useRef<GameJob | undefined>(undefined);
  const setBusy = (value: boolean) => {
    setParentBusy(value);
    // A job whose reference is lost could only end by its time limit.
    job.current?.end();
    job.current = value ? onWorking?.() : undefined;
  };
  const versionPanel = useReleasePanel(releaseChoice, detail, target, parentBusy || working || running || savingConfig,
    onChanged, JSON.stringify([filename, preserveIni, optipatcher, writable]), preserveIni);
  const busy = parentBusy || working || versionPanel.occupied;
  const savedFolder = versionPanel.status?.other_partial;
  const canSelectSaved = savedFolder && !detail.install.installed && !recorded && !versionPanel.occupied
    && savedFolder.target !== target && detail.candidates.some(c => c.writable && c.path === savedFolder.target);
  const [inspection, setInspection] = useState(0);
  const [searching, setSearching] = useState(false);
  /**
   * What Steam is passing right now, or null when no source could say.
   *
   * Stated on the page rather than only used: when the launch options are the
   * half of an install that is not working, "the plugin cannot read them" and
   * "they are empty" look identical from the outside, and telling them apart
   * took a source-code read the last time it mattered.
   */
  const [launchNow, setLaunchNow] = useState<string | null>(null);
  const [launchRead, setLaunchRead] = useState(false);
  const proxies = status?.proxy_filenames ?? ["dxgi.dll"];
  const filenames = proxies.includes(filename) ? proxies : [...proxies, filename];
  const installedFolder = detail.candidates.find(folder => folder.path === detail.install.path);
  const folders = detail.candidates.map((candidate) => ({
    data: candidate.path,
    label: `${candidate.relative === "." ? "게임 최상위 폴더" : candidate.relative} (${
      candidate.executables[0] ?? "실행 파일 없음"
    })`,
  }));
  // A saved or repair location may still exist after the EXE has moved.
  if (!folders.some(folder => folder.data === installPath)) {
    folders.unshift({ data: installPath, label: shorten(installPath) });
  }
  const selectedFolderLabel = folders.find(folder => folder.data === target)?.label;
  // The checklist and the manual view belong to the same game. Keep a
  // forced refresh or a changed pin when navigating between them.
  const localWiki = useAutoPlan(detail.path, detail.name, !wiki);
  const {
    recommendation,
    plan,
    loading: loadingWiki,
    error: wikiError,
    reload: lookup,
  } = wiki ?? localWiki;

  useEffect(() => {
    setTarget(installPath);
    setPreserveIni(true);
    if (detail.install.filename || recorded) setFilename(detail.install.filename ?? recorded!);
  }, [installPath, detail.install.filename, recorded]);

  useEffect(() => {
    if (selectedFolderLabel === undefined) {
      setTarget(installPath);
      setPreserveIni(true);
    }
  }, [installPath, selectedFolderLabel]);

  useEffect(() => {
    // A failed lookup after changing the pin invalidates the old suggestion.
    // Never discard a filename explicitly chosen by the user or already installed.
    if (manualFilename.current || detail.install.installed || recorded) return;
    setFilename(recommendation?.filename || detail.install.filename || "dxgi.dll");
  }, [recommendation, detail.install.installed, detail.install.filename, recorded]);

  const refreshLaunch = () => {
    const id = ++launchRequest.current;
    setLaunchRead(false);
    setLaunchNow(null);
    void (async () => {
      const value = await readLayerOptions(appid).catch(() => null);
      if (id !== launchRequest.current) return;
      setLaunchNow(value);
      setLaunchRead(true);
    })();
  };
  useLayoutEffect(() => {
    refreshLaunch();
    return () => { ++launchRequest.current; };
  }, [appid, steamOwner, detail.install.installed, detail.path, detail.install.revision]);

  // An .asi build is loaded by an ASI loader, so Proton has nothing to shadow.
  const asi = filename.toLowerCase().endsWith(".asi");
  const [skipChoice, setSkipChoice] = useState<boolean>();
  useLayoutEffect(() => setSkipChoice(undefined), [appid, steamOwner]);
  const activePlan = plan?.available && !plan.blocked_reason ? plan : null;
  const skipLauncher = skipChoice ?? zenlessMode(launchNow) ?? true;
  const launchOption = launchForInstalledProxy(filename, activePlan, skipLauncher);
  const needsLaunch = launchOption.trim() !== "%command%";
  let proposal: {current:string; value:string} | undefined;
  let proposalError: string | undefined;
  if (appid && launchRead && launchNow !== null && needsLaunch) {
    try { proposal = {current:launchNow, value:previewOpti(appid,launchNow,{wanted:launchOption},steamOwner)}; }
    catch (err) { proposalError = err instanceof Error ? err.message : String(err); }
  }
  // A wiki refresh may alter the Steam command without changing the proxy.
  useLayoutEffect(() => () => { ++operation.current; }, [
    appid, steamOwner, detail.path, target, filename, releaseChoice.release, running, launchOption,
  ]);
  useLayoutEffect(() => setInstallError(null), [releaseChoice.scope, target, filename, releaseChoice.release]);
  // Reinstalling triggers our own INI reload, which can keep savingConfig
  // true for a render. Do not invalidate that install's pending decision.
  // A subsequent replacement in the same folder must invalidate a modal.
  useLayoutEffect(() => {
    if (!refreshingInstall.current && !offer) ++operation.current;
  }, [detail.install.revision, detail.install.installed_at, detail.install.installed, detail.install.filename]);
  useLayoutEffect(() => {
    if (savingConfig && !refreshingInstall.current && !offer) ++operation.current;
  }, [savingConfig]);
  const locked = busy || running || savingConfig;
  const fileControls = {
    targetDir: detail.install.path,
    gameName: detail.name,
    locked,
    onChanged,
    onBusy: onWorking,
    filesChanging: busy,
    installation: detail.install,
    inspection,
    recheck: () => setInspection(value => value + 1),
  };

  const refreshAfterChange = async () => {
    refreshingInstall.current = true;
    try { await onChanged(); }
    finally { refreshingInstall.current = false; }
  };

  const doInstall = async () => {
    if (locked || loadingWiki || !writable || installing.current) return;
    const id = ++operation.current;
    installing.current = true;
    setInstallError(null);
    setBusy(true);
    try {
      const patcher = detail.install.installed
        ? (await readPatcher(target)).managed
        : optipatcher ?? Boolean(plan?.available && plan.optipatcher);
      if (operation.current !== id || (appid && account() !== steamOwner)) return;
      const result = await versionPanel.execute((...extra) =>
        install(target, filename, preserveIni, patcher, detail.path, releaseChoice.release, ...extra));
      if (!result) return;
      if (result.ok) {
        notifyPreservedFiles(detail.name, result.preserved_folder);
        // A reset is for this installation only, even on the same DLL and path.
        setPreserveIni(true);
        toaster.toast({
          title: result.optipatcher?.error ? "OptiScaler 설치 완료 · OptiPatcher 오류" : "OptiScaler 설치 완료",
          body: result.optipatcher?.error || [result.version, filename, `위치: ${target.split("/").slice(-2).join("/")}`].filter(Boolean).join(" · "),
        });
        await refreshAfterChange();
        if (result.target_error) {
          setInstallError(result.target_error);
          toaster.toast({ title: "설치 폴더 선택을 저장하지 못했습니다.", body: result.target_error });
          return;
        }
        if (operation.current === id && appid && account() === steamOwner) {
          const old = detail.install;
          const previous = old.installed && old.managed && old.filename && old.filename !== filename
            && old.path === target && old.launch_record?.recorded
            ? launchForInstalledProxy(old.filename, activePlan, zenlessMode(launchNow) ?? true)
            : undefined;
          if (needsLaunch || previous) setOffer({ id, previous, revision: result.revision });
        }
      } else {
        const error = result.error || "설치 폴더와 설정 파일을 확인하세요.";
        setInstallError(error);
        toaster.toast({ title: "설치 실패", body: error });
      }
    } catch (err) {
      setInstallError(String(err));
      toaster.toast({ title: "설치 상태를 확인해 주세요", body: String(err) });
    } finally {
      installing.current = false;
      setBusy(false);
    }
  };

  const requestInstall = async () => {
    if (locked || loadingWiki || !writable || installing.current) return;
    const id = ++operation.current;
    const current = () => {
      if (operation.current === id && (!appid || account() === steamOwner)) return true;
      toaster.toast({ title: "작업을 중단했습니다", body: "게임 또는 설정 상태가 바뀌었습니다. 다시 확인하세요." });
      return false;
    };
    if (!askAntiCheat(detail, current, () => void doInstall())) await doInstall();
  };

  /**
   * The one thing an install cannot do for itself without being asked.
   * Answered already? Honour that answer and say nothing.
   */
  const offerLaunchOptions = async (id: number, previous?: string) => {
    if (!appid || operation.current !== id) return;
    const remembered = await recall(PREF_INSTALL_LAUNCH);
    if (remembered === "never") return;
    // A plain ASI needs no new assignment. Undoing a previous DLL is a
    // separate, explicit decision, even if automatic setup was remembered.
    let restore: string | undefined;
    if (!needsLaunch) {
      const record = detail.install.launch_record;
      if (!previous || !record?.recorded) return;
      const current = await currentLaunchOptions(appid);
      if (current === null || current === record.value || operation.current !== id) return;
      try {
        if (mergeLaunchOptions(record.value, previous) !== current) return;
      } catch { return; } // An unrecognized wrapper must stay untouched.
      restore = record.value;
    } else if (remembered === "always") {
      await applyLaunchOptions(id, previous);
      return;
    }
    const canRemember = needsLaunch && await isRemembering();
    if (operation.current !== id) return;
    let shown: {current:string; value:string} | undefined;
    if (restore === undefined) {
      const current = await currentLaunchOptions(appid);
      if (operation.current !== id || steamOwner !== account()) return;
      try {
        if (current === null) throw Error("현재 시작 옵션을 읽지 못해 변경하지 않았습니다.");
        shown = {current, value:previewOpti(appid,current,{wanted:launchOption},steamOwner)};
      } catch (err) {
        toaster.toast({title:"시작 옵션 확인 필요", body:err instanceof Error ? err.message : String(err)});
        return;
      }
      if (shown.value === shown.current) {
        // Steam already has it, so there is nothing to approve. Without a backup
        // a removal would take the user's own option for one this plugin added.
        if (!detail.install.launch_record?.recorded) {
          try { await backupLaunchOptions(appid, target, shown.current, filename, detail.install.revision); }
          catch (err) { if (operation.current === id) toaster.toast({title:"시작 옵션 확인 필요", body:String(err)}); }
        }
        return;
      }
    }
    showModal(
      <LaunchOptionsPrompt
        filename={filename}
        launchOption={shown?.value ?? launchOption}
        restore={restore}
        canRemember={canRemember}
        onDecide={async (apply, rememberIt) => {
          if (operation.current !== id) return;
          const decision = ++operation.current;
          if (apply && !await applyLaunchOptions(decision, previous, restore, shown)) return;
          if (canRemember && rememberIt && operation.current === decision) {
            await remember(PREF_INSTALL_LAUNCH, apply ? "always" : "never");
          }
        }}
      />
    );
  };

  // Let the parent commit the new install and its fresh read before asking.
  useEffect(() => {
    if (!offer || busy || savingConfig || loadingWiki) return;
    setOffer(null);
    if (operation.current !== offer.id || running) return;
    if (offer.revision && detail.install.revision !== offer.revision) {
      toaster.toast({ title: "설치 상태를 다시 확인하세요.", body: detail.name });
      return;
    }
    // Legacy clients can still have their original, unversioned snapshot.
    if (detail.install.revision && (detail.install.filename !== filename || detail.install.path !== target)) return;
    void offerLaunchOptions(offer.id, offer.previous);
  }, [offer, busy, savingConfig, loadingWiki]);

  const applyLaunchOptions = async (id: number, previous?: string, restore?: string, shown?: {current:string; value:string}) => {
    if (!appid || operation.current !== id) return false;
    setBusy(true);
    try {
      const current = await currentLaunchOptions(appid);
      if (operation.current !== id) return false;
      if (current === null) throw new Error("현재 시작 옵션을 읽지 못해 변경하지 않았습니다.");
      if (restore !== undefined && (!previous || mergeLaunchOptions(restore, previous) !== current)) {
        throw new Error("Steam 시작 옵션이 변경되어 복원하지 않았습니다.");
      }
      let merged = restore ?? previewOpti(appid,current,{wanted:launchOption},steamOwner);
      if (shown && (shown.current !== current || shown.value !== merged))
        throw Error("Steam 시작 옵션이 변경되었습니다. 다시 확인하세요.");
      if (merged !== current || restore === undefined) {
        checkOptiAccount(appid,steamOwner,restore!==undefined);
        const original = await backupLaunchOptions(appid, target, current, filename, detail.install.revision);
        if (operation.current !== id) return false;
        if (restore !== undefined && original !== restore)
          throw new Error("시작 옵션 백업이 변경되어 복원하지 않았습니다.");
        const saved = await saveOpti(appid, current, merged, () => operation.current === id,restore===undefined?{wanted:launchOption}:undefined,steamOwner,true);
        if(saved.state==="confirmed")merged=saved.current??merged;
        if (operation.current !== id) return false;
        if (saved.state === "refused") throw new Error("Steam에서 직접 설정하세요.");
        if (saved.state === "unconfirmed") {
          ++launchRequest.current;
          setLaunchNow(saved.current);
          setLaunchRead(true);
          toaster.toast({ title: "시작 옵션 확인 필요", body: UNCONFIRMED_LAUNCH });
          await onChanged();
          return false;
        }
      }
      if (operation.current !== id) return false;
      ++launchRequest.current;
      setLaunchNow(merged);
      setLaunchRead(true);
      toaster.toast({ title: "시작 옵션 설정 완료", body: detail.name });
      if (merged !== current) await refreshAfterChange();
      return true;
    } catch (exc) {
      if (operation.current === id) refreshLaunch();
      toaster.toast({ title: "시작 옵션을 설정하지 못했습니다", body: String(exc) });
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PanelSection title="호환성">
        <PanelSectionRow>
          {loadingWiki ? (
            <Notice tone="info">OptiScaler 위키 확인 중…</Notice>
          ) : wikiError ? (
            <Notice tone="error" title="권장 설정을 읽지 못했습니다">{wikiErrorText(wikiError)}</Notice>
          ) : recommendation?.matched ? (
            <div style={{ padding: "2px 0" }}>
              <div style={{ marginBottom: "6px" }}>
                <Pill color="#3a6ea5">{recommendation.compatibility ?? "?"}</Pill>
                <Pill><span translate="no">{recommendation.game}</span></Pill>
                {plan?.available && plan.optipatcher ? <Pill color="#5b4a85">OptiPatcher</Pill> : null}
              </div>
              {plan?.blocked_reason && <Notice tone="warn" title={blockedPlanTitle(plan.blocked_kind)}>{plan.blocked_reason}</Notice>}
              <KeyValue
                label={plan?.blocked_reason ? "기본 파일" : "권장 파일"}
                value={<Mono>{recommendation.filename}</Mono>}
              />
              <KeyValue label="출처" value={wikiSource(recommendation.filename_source)} />
              {recommendation.alternatives.length > 0 ? (
                <KeyValue
                  label="추가 정보"
                  value={recommendation.alternatives.join(", ")}
                />
              ) : null}
              {recommendation.inputs ? (
                <KeyValue label="업스케일러 입력" value={recommendation.inputs} />
              ) : null}
              {recommendation.detail?.["FG Inputs"] ? (
                <KeyValue label="프레임 생성 입력" value={recommendation.detail["FG Inputs"]} />
              ) : null}
              {recommendation.notes ? (
                <Notice tone="info" title="참고 사항">
                  {stripMarkdown(recommendation.notes)}
                </Notice>
              ) : null}
              {recommendation.detail?.["Known Issues"] &&
              recommendation.detail["Known Issues"] !== "-" ? (
                <Notice tone="warn" title="알려진 문제">
                  {stripMarkdown(recommendation.detail["Known Issues"])}
                </Notice>
              ) : null}
              {recommendation.detail?.["Notes"] && recommendation.detail["Notes"] !== "-" ? (
                <Notice tone="info" title="게임별 설치 안내">
                  {stripMarkdown(recommendation.detail["Notes"])}
                </Notice>
              ) : null}
            </div>
          ) : recommendation?.missing_pin ? (
            <Notice tone="warn" title="직접 지정한 항목을 찾지 못했습니다">
              {recommendation.missing_pin} · 아래에서 다시 검색하거나 고정을 해제하세요.
            </Notice>
          ) : recommendation && !recommendation.list_available ? (
            <Notice tone="error" title="호환성 목록을 불러오지 못했습니다">
              {wikiErrorText(recommendation.list_meta?.error ?? "위키에 연결하지 못했습니다.")} 네트워크를 확인하고 ‘위키에서 새로고침’을 사용하세요.
            </Notice>
          ) : (
            <Notice tone="warn" title="자동으로 일치하는 항목을 찾지 못했습니다">
              검색 대상: <span translate="no">{(recommendation?.searched ?? []).map((n) => `“${n}”`).join(displayText(" 및 "))}</span>{" "}
              검색한 목록: {recommendation?.entry_count ?? 0} 개 항목. 아래에서 게임을 직접 선택하세요. OptiScaler는 대부분의 DLSS/FSR 2+/XeSS 게임에서 작동하며, <Mono>dxgi.dll</Mono>{" "}
              파일이 일반적으로 사용됩니다.
            </Notice>
          )}
        </PanelSectionRow>
        <PanelSectionRow>
          <ButtonItem layout="below" disabled={busy || loadingWiki} onClick={() => void lookup(true)}>
            위키에서 새로고침
          </ButtonItem>
        </PanelSectionRow>
        <PanelSectionRow>
          <ButtonItem layout="below" disabled={busy} onClick={() => setSearching((value) => !value)}>
            {searching ? "검색 접기" : "목록에서 이 게임 직접 찾기"}
          </ButtonItem>
        </PanelSectionRow>
        {searching ? (
          <WikiSearch
            initialQuery={detail.name}
            current={detail.wiki_entry}
            onPick={async (entryName) => {
              if (busy) return;
              setBusy(true);
              try {
                const saved = await setWikiEntry(detail.path, entryName);
                if (!saved?.ok) throw new Error(saved?.error || "게임별 위키 선택을 저장하지 못했습니다.");
                setOptipatcher(null);
                setSearching(false);
                await onChanged();
                if (!wiki) await lookup(false);
                toaster.toast({ title: entryName ? "호환성 항목 지정 완료" : "위키 고정 해제 완료", body: entryName || detail.name });
              } finally {
                setBusy(false);
              }
            }}
          />
        ) : null}
      </PanelSection>

      <PanelSection title={detail.install.installed ? "설치" : "OptiScaler 설치"}>
        {detail.install.installed ? (
          <PanelSectionRow>
            <div style={{ padding: "2px 0" }}>
              <KeyValue label="설치 파일명" value={<Mono>{detail.install.filename}</Mono>} />
              <KeyValue
                label="관리 주체"
                value={detail.install.managed ? "이 플러그인" : "외부에서 설치됨"}
              />
              <KeyValue label="설치 위치" value={<Mono>{shorten(detail.install.path)}</Mono>} />
              {installedFolder?.executables.length === 1 && (
                <KeyValue label="실행 파일" value={<Mono>{installedFolder.executables[0]}</Mono>} />
              )}
              {detail.install.backed_up.length > 0 ? (
                <KeyValue
                  label="백업한 파일"
                  value={`${detail.install.backed_up.length} · 위치: ${detail.install.backup_dir
                    .split("/")
                    .pop()}/`}
                />
              ) : null}
              {detail.install.extra_proxies.length > 0 ? (
                <Notice tone="warn" title="중복된 OptiScaler 파일">
                  추가로 발견됨: {detail.install.extra_proxies.join(", ")} 파일이 이 폴더에 있습니다. OptiScaler를 두 번 불러오면 게임이 충돌할 수 있습니다. 재설치로 정리하세요.
                </Notice>
              ) : null}
            </div>
          </PanelSectionRow>
        ) : null}

        {!detail.install.installed && detail.install.recorded_version && <PanelSectionRow>
          <Notice tone="warn" title={[displayText("DLL 누락 · 재설치 필요"), detail.install.recorded_filename].filter(Boolean).join(" · ")}>
            설치 기록의 DLL이 없습니다. 이전에 설치한 버전을 선택했습니다.
          </Notice>
        </PanelSectionRow>}
        <ReleasePicker panel={versionPanel} />
        {canSelectSaved && <PanelSectionRow>
          <Notice tone="info" title="다른 설치 폴더에 저장된 다운로드가 있습니다.">
            <KeyValue label={savedFolder.version} value={shorten(savedFolder.target)} />
          </Notice>
          <ButtonItem layout="below" disabled={versionPanel.disabled} onClick={() => {
            if (versionPanel.disabled || account() !== steamOwner) return;
            setPreserveIni(true);
            setTarget(savedFolder.target);
            releaseChoice.select("nightly");
          }}>저장된 폴더 선택</ButtonItem>
        </PanelSectionRow>}
        {plan && <WikiNotes plan={plan} />}

        {!detail.install.installed && folders.length > 1 ? (
          <PanelSectionRow>
            <DropdownItem
              key={JSON.stringify([target, selectedFolderLabel])}
              label="설치 위치"
              description="위키에서 설치 위치를 따로 안내하지 않으면 게임 실행 파일이 있는 폴더를 선택하세요."
              disabled={(busy && !versionPanel.stale) || detail.install.installed}
              bottomSeparator="standard"
              rgOptions={folders}
              selectedOption={target}
              onChange={(selected) => {
                if ((busy && !versionPanel.stale) || detail.install.installed || selected.data === target) return;
                setPreserveIni(true);
                setTarget(String(selected.data));
              }}
            />
          </PanelSectionRow>
        ) : !detail.install.installed ? (
          <PanelSectionRow>
            <KeyValue label="설치 위치" value={<Mono>{shorten(target)}</Mono>} />
          </PanelSectionRow>
        ) : null}

        {!writable ? (
          <PanelSectionRow>
            <Notice tone="error" title="폴더에 쓰기 권한이 없습니다">
              <Mono>{shorten(target)}</Mono>
            </Notice>
          </PanelSectionRow>
        ) : null}

        <PanelSectionRow>
          <DropdownItem
            key={JSON.stringify([filename, recommendation?.matched && filename === recommendation.filename])}
            label="설치 파일명 지정"
            description="게임에서 불러올 수 있도록 이 이름으로 OptiScaler를 설치합니다."
            disabled={busy}
            bottomSeparator="standard"
            rgOptions={filenames.map((name) => ({
              data: name,
              label:
                recommendation?.matched && name === recommendation.filename
                  ? `${name} — 권장`
                  : name,
            }))}
            selectedOption={filename}
            onChange={(selected) => {
              if (busy) return;
              manualFilename.current = true;
              setFilename(String(selected.data));
            }}
          />
        </PanelSectionRow>

        {target === detail.target && detail.ini_info?.legacy ? (
          <PanelSectionRow>
            <Notice tone="warn" title="기존 설정이 오래된 형식입니다">
              기존 OptiScaler.ini는 이전 버전의 <Mono>FGType</Mono> 키를 사용합니다. 이전 도구로 작성된 설정이므로 유지할 이유가 없다면 새 설정으로 설치하세요.
            </Notice>
          </PanelSectionRow>
        ) : null}

        {detail.install.installed ? null : (
          <PanelSectionRow>
            <ToggleField
              label="OptiPatcher도 설치"
              description={
                "GPU를 위장하지 않고 지원 게임의 DLSS 및 DLSS-FG 입력을 " +
                "OptiScaler에 노출합니다. 게임에 필요한지 위키의 권장 설정을 확인하세요."
              }
              checked={optipatcher ?? Boolean(plan?.available && plan.optipatcher)}
              disabled={busy}
              bottomSeparator="standard"
              onChange={setOptipatcher}
            />
          </PanelSectionRow>
        )}

        {detail.ini_info?.present || detail.install.installed || target !== detail.target ? (
          <PanelSectionRow>
            <ToggleField
              label="기존 OptiScaler.ini 유지"
              description={preserveIni
                ? "기존 그래픽 설정을 유지합니다. 호환에 필요한 항목은 조정될 수 있습니다."
                : "설치하면 기존 설정이 기본값으로 초기화됩니다."}
              checked={preserveIni}
              disabled={busy}
              bottomSeparator="standard"
              onChange={setPreserveIni}
            />
          </PanelSectionRow>
        ) : null}

        {!detail.install.installed ? (
          <PanelSectionRow>
            <Notice tone="info" title="기존 파일 보존">
              교체할 원본은 <Mono>decky_optiscaler_backup_files/</Mono>에 보관하고 제거할 때 복원합니다.
            </Notice>
          </PanelSectionRow>
        ) : null}


        {running && <PanelSectionRow><Notice tone="warn">게임을 종료한 뒤 설치 파일을 변경하세요.</Notice></PanelSectionRow>}
        {installError && <PanelSectionRow><Notice tone="error">{installError}</Notice></PanelSectionRow>}
        <ReleaseActivity panel={versionPanel} />
        <AntiCheatNotice detail={detail} />
        <PanelSectionRow>
          <ButtonItem layout="below" disabled={versionPanel.disabled || loadingWiki || !writable} onClick={() => versionPanel.submit(requestInstall)}>
            {busy && !versionPanel.stale
              ? installing.current && releaseChoice.release === "nightly" ? "v10 다운로드 및 설치 중…" : "작업 중…"
              : versionPanel.recheck ? displayText("다시 확인")
              : versionPanel.resume ? displayText(versionPanel.resume) + " · " + filename
              : installError && releaseChoice.release === "nightly" ? displayText("다시 시도") + " · " + filename
              : versionPanel.update ? displayText("업데이트") + " · " + filename
              : releaseChoice.switching ? displayText("버전 전환") + " · " + filename
              : detail.install.installed
                ? detail.install.filename === filename
                  ? `재설치: ${filename}`
                  : `전환: ${filename}`
                : recorded && detail.install.recorded_version && recorded === filename && detail.install.path === target
                  ? <strong className="optiRepair">{`재설치: ${filename}`}</strong>
                  : `설치: ${filename}`}
            {!busy && !versionPanel.recheck && (releaseChoice.release === "nightly" ? " · v10" : releaseChoice.switching ? " · 0.9.5" : "")}
          </ButtonItem>
        </PanelSectionRow>

      </PanelSection>

      {detail.install.installed && releaseChoice.release === "stable" && !isNightly(detail.install.version) ? (
        <Fsr4Panel
          {...fileControls}
          anticheat={detail.anticheat}
          sources={detail.fsr4_sources ?? []}
          gpu={detail.gpu}
        />
      ) : null}

      {detail.install.installed ? (
        <LivePanel targetDir={detail.install.path} status={live} onChanged={onChanged} />
      ) : null}

      {detail.install.installed ? (
        <OptipatcherPanel {...fileControls} />
      ) : null}

      <PanelSection title="Steam 시작 옵션">
        {supportsLauncherChoice(activePlan) && <PanelSectionRow>
          <ToggleField label="런처 건너뛰기" checked={skipLauncher}
            disabled={busy || savingConfig || loadingWiki || !!running}
            description="시작 옵션을 적용할 때 반영됩니다. 꺼도 DX12와 DXVK 설정은 유지됩니다."
            onChange={setSkipChoice} />
        </PanelSectionRow>}
        <PanelSectionRow>
          <Notice tone={needsLaunch ? "warn" : "info"}>
            {asi ? (
              <>이 <Mono>.asi</Mono> 빌드는 ASI 로더로 불러옵니다. {needsLaunch
                ? "이 게임에는 아래 시작 옵션도 필요합니다." : "별도의 재정의가 필요하지 않습니다."}</>
            ) : (
              <>다음 설정이 없으면 Proton이 자체 <Mono>{filename}</Mono> 파일을 불러옵니다.</>
            )}
            {needsLaunch && <div style={{ marginTop: "6px" }}>{proposalError || <Mono>{proposal?.value ?? launchOption}</Mono>}</div>}
          </Notice>
        </PanelSectionRow>
        {appid ? (
          <PanelSectionRow>
            <Focusable
              focusWithinClassName="gpfocuswithin"
              style={{ padding: "2px 0", width: "100%" }}
            >
              <KeyValue
                label="Steam에 전달되는 옵션"
                value={
                  !launchRead ? (
                    "읽는 중…"
                  ) : launchNow === null ? (
                    "Steam에서 정보를 받지 못했습니다"
                  ) : launchNow === "" ? (
                    "없음"
                  ) : (
                    <Mono>{launchNow}</Mono>
                  )
                }
              />
              {/* What removing OptiScaler would be able to put back. Absent on
                  installs made before this was recorded, and on games where no
                  source could read the field at the time. */}
              <KeyValue
                label="설치 전 옵션"
                value={
                  !detail.install.installed
                    ? "—"
                    : detail.install.launch_record?.recorded
                      ? detail.install.launch_record.value
                        ? <Mono>{detail.install.launch_record.value}</Mono>
                        : "없음"
                      : "기록 없음"
                }
              />
            </Focusable>
          </PanelSectionRow>
        ) : null}
        {appid && detail.install.installed && filename === detail.install.filename && needsLaunch ? (
          <PanelSectionRow>
            <ButtonItem layout="below" disabled={busy || savingConfig || loadingWiki || !launchRead}
              onClick={() => proposal ? void applyLaunchOptions(++operation.current,undefined,undefined,proposal) : refreshLaunch()}>
              {launchRead && !proposal ? "시작 옵션 다시 읽기" : "시작 옵션 자동 설정"}
            </ButtonItem>
          </PanelSectionRow>
        ) : null}
        {!appid && needsLaunch ? (
          <PanelSectionRow>
            <Focusable style={{ fontSize: "12px", opacity: 0.7, padding: "4px 0" }}>
              Steam에서 이 설치 위치를 확인할 수 없습니다. 게임을 실행하는 런처에 필요한 옵션을 직접 추가하세요.
            </Focusable>
          </PanelSectionRow>
        ) : null}
      </PanelSection>
    </>
  );
}

function shorten(path: string, keep = 3) {
  const parts = path.split("/").filter(Boolean);
  return parts.length <= keep ? path : `…/${parts.slice(-keep).join("/")}`;
}

/** The wiki cells contain markdown links and AsciiDoc markup. */
function stripMarkdown(text: string) {
  return text
    .replace(/<(s|del|strike)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/~~[\s\S]*?~~/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\+\+\+/g, "")
    .replace(/[`*_]/g, "")
    .replace(/<br\s*\/?>/gi, " ")
    .trim();
}
