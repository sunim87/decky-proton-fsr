import { LanguagePicker, useLanguage } from "./locale/LanguagePicker";
import { syncLanguage, watchLanguage } from "./locale/language";
import { t } from "./locale";
import { LiveStatus, useBuilds } from "./Diagnostics";
import { definePlugin } from "@decky/api";
import { toaster } from "./locale/toast";
import { DialogButton, Focusable } from "@decky/ui";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import manifest from "../plugin.json";
import pkg from "../package.json";
import { CommandText, CommandNotes } from "./CommandText";
import { usePanelNavigation, useRequestFocus } from "./usePanelNavigation";
import { LaunchChanges, LaunchPreview } from "./LaunchPreview";
import { BackupCommands, notifyRecoveryChange } from "./AppliedGames";
import { Btn, Icon, Row, ask } from "./components";
import { Games, Manage, Options, type GamePicker } from "./panels";
import {frameStatus,checkComboPreview,comboPlan,commitCombo,confirmCombo,discardCombo,reconcile,unknownKind} from "./layers";
import { ManualLaunchError, inspectOptions, optionWarnings, forProfile, profileWarning, lsfgIssue, parts, settings, type Settings, type Status, type Plan } from "./commands";
import {
  account,
  backup,
  canSet,
  copy,
  diskWarning,
  damagedHistory,
  historyFull,
  historyUnavailable,
  hasPrefs,
  install,
  lastGame,
  library,
  linked,
  matchesApplied,
  prefs,
  read,
  remove,
  response,
  savePrefs,
  selectGame,
  shortcutsUnanswered,
  statusFor,
  verifySource,
  type Game,
  type Snapshot,
} from "./steam";
import { OverlayPanel, type OverlayView, initOverlay, stopOverlay } from "./overlay/Panel";
import { css } from "./theme";
import { OptiPanel, startOpti } from "./opti";
import { Fsr4UpdateNotice } from "./opti/components/Fsr4UpdateCard";
import { useFsr4Updates } from "./opti/hooks/useFsr4Updates";
import { Content as EclipsePanel, useEclipseTransferCount, type EclipseView } from "./eclipse/Content";

function problem(err: unknown) {
  return err instanceof Error ? err.message : "다시 시도해 주세요.";
}
function blocked(s: Settings, d: Status) {
  if (s.fsr && !s.builtin && d.state !== "installed") return "공용 DLL 설치가 필요합니다.";
  if (s.renderer === "mako" && !d.mako) return "MAKO 렌더러가 설치되지 않았습니다.";
  const issue = lsfgIssue(s.renderer, d);
  if (issue?.block) return issue.message;
  return "";
}
// Reject stale dialogs before OK. After OK the target is fixed, and a new
// quick access panel must not invalidate a save by refreshing its own library.
let selectionRevision = 0;
let selectionKey = "";
let watchSave: ((key: string) => void) | undefined;
let dllChange: Promise<Status> | undefined;
async function changeDll(id:number, erase:boolean) {
  const write=(erase ? remove : install)(id);
  const result=await response(write,8000);
  if (result) return result;
  // The status read takes the same Python lock as the file change. The AMD
  // fetch can take 180 seconds. Never send a second install or removal.
  return Promise.race([write,statusFor(id,erase ? 12000 : 190000)]);
}
const writes = new Map<string, Promise<void>>();
const writeFailures = new Map<string, { undo: boolean; message: string; submitted: boolean }>();
const recentWrites = new Map<string, {value: string; until: number}>();
// A cached option cannot prove that a previously seen external wrapper
// was removed. Keep this knowledge across panel mounts, keyed by account.
const knownWrappers = new Set<string>();
const writeKey = (owner: number, game: Game) => owner + ":" + !!game.shortcut + ":" + game.id;
const savingLabel = "Steam 시작 옵션 저장 확인 중 · 보통 3~5초";

function checkProfile(s: Settings, expected: Status | undefined, fresh: Status) {
  if (fresh.lsfgProfile !== expected?.lsfgProfile || !!fresh.lsfgAbsent !== !!expected?.lsfgAbsent)
    throw Error("LSFG-VK 자동 적용 설정이 바뀌었습니다. 시작 옵션을 다시 확인하세요.");
  const warning = profileWarning(s, fresh);
  if (warning) throw Error(warning);
}

// This job belongs to the plugin, not to the component that opened the modal.
// Use the confirmed game, account and preview throughout, even if a different
// game is selected on reopen. commitCombo rechecks Steam and the undo record.
function saveConfirmed(
  game: Game, owner: number, current: string, next: string, record: ReturnType<typeof backup>,
  status: Status, apply?: { plan: Plan | undefined; s: Settings; preview: string },
) {
  const undo = !apply;
  const key = writeKey(owner, game);
  if (writes.has(key) || dllChange) throw Error("이미 변경 중입니다.");
  writeFailures.delete(key);
  const dispatch = {
    submitted: false,
    checkStatus: (fresh: Status) => {
      if (!apply) {
        const { restoreBlock } = inspectOptions(next, fresh);
        if (restoreBlock) throw Error(restoreBlock);
        if (status.path !== fresh.path) throw Error("설치 경로가 바뀌었습니다. 다시 확인하세요.");
        return;
      }
      const { s, preview } = apply;
      checkProfile(s, status, fresh);
      const missing = blocked(s, fresh);
      if (missing) throw Error(missing);
      const issue = lsfgIssue(s.renderer, fresh);
      if (issue && issue.message !== lsfgIssue(s.renderer, status)?.message) throw Error(issue.message);
      if (parts(s, fresh).standalone !== preview)
        throw Error("설치 경로가 바뀌었습니다. 다시 확인하세요.");
    },
  };
  const saving = Promise.resolve().then(async () => {
    if (owner !== account()) throw Error("Steam 계정이 바뀌었습니다. 게임을 다시 선택하세요.");
    await commitCombo(game, current, next, undo, owner, record, apply?.plan, dispatch);
    const now = Date.now();
    for (const [id, entry] of recentWrites) if (entry.until <= now) recentWrites.delete(id);
    recentWrites.set(key, {value: next, until: now + 10000});
  }).catch(err => {
    if (owner === account()) writeFailures.set(key, { undo, message: problem(err), submitted: dispatch.submitted });
    throw err;
  }).finally(() => {
    writes.delete(key);
    if (owner === account()) notifyRecoveryChange();
  });
  writes.set(key, saving);
  watchSave?.(key);
  return saving;
}

const historyWarnings = [unknownKind, damagedHistory, historyFull, historyUnavailable];
type PanelRead = Snapshot | null | string;
async function panelOptions(g: Game, owner: number, manual = false): Promise<PanelRead> {
  const key = writeKey(owner, g);
  async function readSettled() {
    // A surviving confirmation can start a write during a Steam subscription.
    for (;;) {
      const pending = writes.get(key);
      if (pending) await pending.catch(() => {});
      if (owner !== account()) return null;
      const result = await read(g);
      if (!writes.has(key)) return result;
    }
  }
  let result = await readSettled();
  // A new Steam subscription may initially replay the pre-save value.
  for (const delay of [120, 300, 600]) {
    const recentWrite = recentWrites.get(key);
    if (!recentWrite || recentWrite.until < Date.now() ||
        (result && !result.disk && result.value === recentWrite.value)) break;
    await new Promise(resolve => setTimeout(resolve, delay));
    if (owner !== account()) return null;
    result = await readSettled();
  }
  if(owner===account() && result && !result.disk){
    try {
      if (manual && (!result.launcher || backup(g)?.before === result.value) &&
          !await confirmCombo(g, result.value, owner)) return null;
      if (owner !== account()) return null;
      reconcile(g,result.value);
    } catch (e) {
      const detail = problem(e);
      return historyWarnings.includes(detail) ? detail : null;
    }
  }
  return result;
}
function verifiedRead(g: Game, result: PanelRead, before?: string) {
  return result && typeof result !== "string" && !result.disk && (!result.launcher || (before === result.value && !backup(g)));
}
let toggleManagement: (() => void) | undefined;
// Decky mounts title and content separately. Keep the gear's disabled
// state aligned with the tab strip during a write or DLL installation.
let setGearBusy: ((busy: boolean) => void) | undefined;
let gearBusy = false;
function markGearBusy(value: boolean) {
  gearBusy = value;
  setGearBusy?.(value);
}
function Panel() {
  const lang = useLanguage();
  useEffect(() => { void syncLanguage(); }, []);
  const [tab, setTab] = useState(0);
  const transfers = useEclipseTransferCount(tab === 5);
  const fsr4Updates = useFsr4Updates(true);
  const content = useRef<HTMLDivElement>(null);
  const previousTab = useRef(0);
  const reloadCombo = useRef(false);
  // Clear stale launch options before a focus target can be restored.
  useLayoutEffect(() => {
    const old = previousTab.current;
    previousTab.current = tab;
    if(tab===4 || tab===5) reloadCombo.current=true;
    if(tab===0 && (reloadCombo.current || old===3)){
      const reloadPrefs=reloadCombo.current;
      reloadCombo.current=false;
      if(account()===loadedAccount && game) void load(game,reloadPrefs);
    }
  }, [tab]);
  const [historyPath, setHistoryPath] = useState("");
  const [games, setGames] = useState<Game[]>([]);
  const [game, pick] = useState<Game>();
  const [stored, set] = useState(() => prefs());
  const [deviceStatus, show] = useState<Status>();
  const [panelRead, received] = useState<PanelRead>();
  const current = typeof panelRead === "string" ? null : panelRead;
  const st = game && current && deviceStatus ? frameStatus(game, current.value, deviceStatus) : deviceStatus;
  const s = forProfile(stored.renderer === "manual" ? {...stored,renderer:"lsfg"} : stored, st);
  const [fault, error] = useState("");
  const [busy, setBusy] = useState("");
  const [checking, setChecking] = useState(false);
  const [checked, setChecked] = useState("");
  const [copying, setCopying] = useState(false);
  const [copied, check] = useState(false);
  const [msg, display] = useState("");
  const [see, toggle] = useState(false);
  // Only a temporary detour to management keeps the picker alive.
  const [shortcutsMissing, setShortcutsMissing] = useState(false);
  const [picker, setPicker] = useState<GamePicker>();
  const carry = !!picker?.carry && !historyPath;
  const [unsaved, setUnsaved] = useState<{base:string; value:Settings}>();
  const gen = useRef(0),
    statusRequest = useRef(0),
    copyRequest = useRef(0),
    copyPending = useRef(false),
    checkingStatus = useRef(false),
    rereading = useRef(false),
    lock = useRef(false),
    note = useRef(0),
    copyTimer = useRef(0);
  const builds = useBuilds(games, tab === 0 || tab === 1);
  const id = game?.id || 0;
  const buildChanged = !!game && !game.shortcut && builds.changed(String(id));
  const [loadedAccount, setLoadedAccount] = useState(account);
  const liveAccount = account();
  useLayoutEffect(() => {
    if (liveAccount !== loadedAccount && !busy) void refresh(true);
  }, [liveAccount, loadedAccount, busy]);
  useEffect(() => {
    // Steam can switch users while a game scan is waiting for a reply.
    if (busy || (tab !== 5 && tab !== 3 && !transfers)) return;
    const timer = setInterval(() => {
      if (loadedAccount !== account()) void refresh(true);
    }, 500);
    return () => clearInterval(timer);
  }, [tab, loadedAccount, busy, transfers]);
  const scope = game ? writeKey(loadedAccount,game) : loadedAccount + ":draft";
  // Decky's confirmation modal can outlive its panel. A replacement panel
  // already showing this game must also wait for a newly confirmed write.
  useLayoutEffect(() => {
    const watch = (key: string) => {
      if (game && key === scope && !lock.current && loadedAccount === account()) void load(game);
    };
    watchSave = watch;
    return () => { if (watchSave === watch) watchSave = undefined; };
  }, [scope, game, loadedAccount]);
  useLayoutEffect(() => {
    if (!game || !current || current.disk || !deviceStatus || loadedAccount !== account()) return;
    if (st?.externalFrame) knownWrappers.add(scope);
    else knownWrappers.delete(scope);
  }, [scope,game,current,deviceStatus,st?.externalFrame,loadedAccount]);
  const uncertainFrame = !!game && (current === null || !!current?.disk) &&
    !st?.externalFrame && knownWrappers.has(scope);
  const origin = usePanelNavigation(content, tab, scope, !!picker && !historyPath);
  const comboView = useMemo(() => ({advanced:false,open:false,command:"",offset:0}), [scope]);
  // Keep view state within the current game and account. Switching tabs
  // still unmounts panels and stops their polling.
  const eclipseView = useMemo<{current:EclipseView|null}>(() => ({current:null}), [scope]);
  const overlayView = useMemo<OverlayView>(() => ({}), [scope]);
  const failure = game && loadedAccount === account() ? writeFailures.get(scope) : undefined;
  const prev = game && loadedAccount === account() ? backup(game) : null;
  function cancelCopy() {
    copyRequest.current++;
    copyPending.current = false;
    setCopying(false);
    check(false);
    clearTimeout(copyTimer.current);
  }
  function tell(body: string) {
    display(body);
    clearTimeout(note.current);
    note.current = window.setTimeout(() => display(""), 5300);
    try {
      toaster.toast({ title: manifest.name, body });
    } catch {}
  }
  async function load(g?: Game, change = false, draft?: Settings, manual = false) {
    const k = ++gen.current;
    const request = ++statusRequest.current;
    const owner = account();
    const key = g ? writeKey(owner, g) : owner + ":draft";
    if (selectionKey !== key) {
      selectionKey = key;
      selectionRevision++;
    }
    const priorFailure = writeFailures.get(key);
    const before = manual && g ? backup(g)?.before : undefined;
    cancelCopy();
    setChecked("");
    const sameSelection = owner === loadedAccount && game?.id === g?.id && !!game?.shortcut === !!g?.shortcut;
    if (!sameSelection) {
      setUnsaved(undefined);
      toggle(false);
    }
    pick(g);
    if (change || !sameSelection) {
      show(undefined);
      setLoadedAccount(owner);
      const saved = prefs(g);
      // A failed write is a draft for this selection only. Never replay it
      // over a newer preference saved by the OptiScaler panel.
      const pending = sameSelection && unsaved?.base === JSON.stringify(saved) ? unsaved.value : undefined;
      set(draft ?? pending ?? saved);
      if (!pending || draft) setUnsaved(undefined);
      // A partially loaded library must not erase the last explicit selection.
      if (g) selectGame(g);
      display("");
    }
    received(undefined);
    error("");
    const fetchOptions = g ? panelOptions(g, owner, manual) : Promise.resolve(null);
    try {
      if (dllChange) await dllChange.catch(() => {});
      const data = await statusFor(g?.id || 0);
      if (k === gen.current && request === statusRequest.current) show(data);
    } catch {
      if (k === gen.current && request === statusRequest.current) {
        show(undefined);
        error("Decky 백엔드에 연결하지 못했습니다.");
      }
    }
    const got = await fetchOptions;
    if (k === gen.current) {
      if (manual && g && owner === account() && verifiedRead(g, got, before)) {
        if (priorFailure === writeFailures.get(key)) writeFailures.delete(key);
      }
      received(owner === account() ? got : null);
    }
  }
  async function refresh(first = false) {
    const k = ++gen.current;
    const owner = account();
    if (owner !== loadedAccount) {
      selectionRevision++;
      cancelCopy();
      setGames([]);
      pick(undefined);
      show(undefined);
      received(undefined);
      set(prefs());
      toggle(false);
      setUnsaved(undefined);
      setChecked("");
      setHistoryPath("");
      // The next account starts with its own unfiltered game list and must
      // never inherit a draft intended for the previous Steam session.
      setPicker(old => tab === 1 || old ? {carry:false} : undefined);
      display("");
      setLoadedAccount(owner);
    }
    try {
      const all = await library();
      if (k !== gen.current) return;
      setGames(all);
      setShortcutsMissing(shortcutsUnanswered());
      const newSession = first || loadedAccount !== account() || owner !== account();
      const selected = lastGame(all, newSession ? undefined : game ?? null);
      await load(selected, newSession || id !== (selected?.id || 0));
    } catch {
      if (k === gen.current) {
        // Keep both the selected game and its LSFG status when only the library failed.
        const retry = gen.current + 1;
        await load(loadedAccount === account() ? game : undefined);
        if (gen.current === retry)
          error("게임 목록을 읽을 수 없습니다. Steam에서 라이브러리를 열어 주세요.");
      }
    }
  }
  useEffect(() => {
    void refresh(true);
    return () => {
      gen.current++;
      copyRequest.current++;
      clearTimeout(note.current);
      clearTimeout(copyTimer.current);
    };
  }, []);
  useEffect(() => {
    const open = () => {
      if (lock.current) return;
      cancelCopy();
      setHistoryPath("");
      display("");
      setTab(current => current === 3 ? (picker ? 1 : origin.current) : 3);
    };
    toggleManagement = open;
    return () => {
      if (toggleManagement === open) {
        toggleManagement = undefined;
        markGearBusy(false);
      }
    };
  }, [picker, origin]);
  useEffect(() => { markGearBusy(!!busy); }, [busy]);
  function update(v: Partial<Settings>) {
    if (account() !== loadedAccount) {
      void refresh(true);
      tell("Steam 계정이 바뀌어 설정을 다시 읽습니다.");
      return;
    }
    if ((checkingFrame || st?.externalFrame || st?.lsfgProfile) &&
        (v.renderer !== undefined || v.mlfg !== undefined)) return;
    const next = settings({ ...stored, ...v });
    selectionRevision++;
    set(next);
    cancelCopy();
    storeSettings(next, game);
  }
  function storeSettings(value: Settings, target?:Game) {
    if (account() !== loadedAccount) { void refresh(true); return; }
    if (savePrefs(value, target)) {
      setUnsaved(undefined);
      display("");
    } else {
      setUnsaved({base:JSON.stringify(prefs(target)),value});
    }
  }
  function retrySettings() {
    if (!unsaved || lock.current) return;
    if (loadedAccount !== account()) { void refresh(true); return; }
    const root = content.current;
    const doc = root?.ownerDocument;
    const focused = doc?.activeElement?.matches(".prefsFailure button");
    if (focused && doc) doc.defaultView?.requestAnimationFrame(() => {
      if (root?.isConnected && doc.activeElement === doc.body)
        root.querySelector<HTMLElement>(".prefsFailure button, .fsrSettings .title")?.focus();
    });
    const latest = prefs(game);
    if (JSON.stringify(latest) !== unsaved.base) {
      setUnsaved(undefined);
      set(latest);
      cancelCopy();
      tell("저장된 조합이 바뀌어 최신 설정을 불러왔습니다.");
      return;
    }
    storeSettings(unsaved.value, game);
  }
  function choose(g?: Game) {
    if (lock.current) return;
    if (loadedAccount !== account()) {
      setPicker(undefined);
      setHistoryPath("");
      void refresh(true);
      tell("Steam 계정이 바뀌어 게임 목록을 다시 읽습니다.");
      return;
    }
    reloadCombo.current=false;
    if (!g) selectGame();
    const draft = g && !game && (carry || !hasPrefs(g)) ? s : undefined;
    const open = () => {
      setPicker(undefined);
      setHistoryPath("");
      setTab(0);
      void load(g, true, draft);
      if (draft) storeSettings(draft,g);
    };
    if (!g || !draft || !hasPrefs(g)) return open();
    const saved = JSON.stringify(prefs(g));
    if (saved === JSON.stringify(draft)) return open();
    const revision = selectionRevision, serial = gen.current;
    ask("저장된 조합을 바꿀까요?", <>
      <div className="gname">{g.name}</div>
      <p>이 게임에 저장한 조합을 현재 조합으로 바꿉니다. Steam 시작 옵션은 게임에 적용할 때 바뀝니다.</p>
    </>, "이 조합 사용", () => {
      if (!content.current || serial !== gen.current || revision !== selectionRevision ||
          account() !== loadedAccount || lock.current || !hasPrefs(g) || JSON.stringify(prefs(g)) !== saved) {
        tell("선택한 게임이나 설치 상태가 바뀌었습니다. 다시 확인하세요.");
        return;
      }
      open();
    }, true);
  }
  async function work(name: string, task: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(name);
    cancelCopy();
    display("");
    try {
      await task();
    } catch (err) {
      tell(problem(err));
    } finally {
      lock.current = false;
      setBusy("");
    }
  }
  async function refreshStatus(review?: Game) {
    if (lock.current || checkingStatus.current) return;
    checkingStatus.current = true;
    setChecking(true);
    setChecked("");
    display("");
    const k = gen.current;
    const request = ++statusRequest.current;
    try {
      // Confirm a lost restore on explicit refresh, independently of the DLL status.
      const key = review && writeKey(loadedAccount, review);
      const before = review && backup(review)?.before;
      const failure = key ? writeFailures.get(key) : undefined;
      const [data, result] = await Promise.all([
        statusFor(id),
        review && loadedAccount === account() ? panelOptions(review, loadedAccount, true).catch(() => null) : null,
      ]);
      if (k !== gen.current || request !== statusRequest.current || loadedAccount !== account()) return;
      show(data);
      if (review && key) {
        if (typeof result === "string") return setChecked(result);
        if (!verifiedRead(review, result, before)) return setChecked("Steam에서 시작 옵션을 확인할 수 없습니다.");
        if (failure === writeFailures.get(key)) writeFailures.delete(key);
      }
      const time = new Date().toTimeString().slice(0, 8);
      setChecked(data.ok ? "새로고침 완료 · " + time : data.message);
    } catch {
      if (k === gen.current && request === statusRequest.current)
        setChecked("새로고침 실패 · 이전 상태를 표시합니다.");
    } finally {
      checkingStatus.current = false;
      setChecking(false);
    }
  }
  function manage(erase = false) {
    if (lock.current || checkingStatus.current) return;
    if (dllChange || writes.size) return tell("이미 변경 중입니다.");
    const operation = () =>
      void work(erase ? "DLL 삭제 중" : "AMD 드라이버 다운로드 및 DLL 검증 중", async () => {
        if (dllChange || writes.size) throw Error("이미 변경 중입니다.");
        const request = ++statusRequest.current;
        dllChange = changeDll(id,erase);
        let data: Status;
        try {
          data = await dllChange;
        } finally {
          dllChange = undefined;
        }
        // After a network failure, restore the install button if the path is still empty.
        const latest = !erase && data.state === "error" ? await statusFor(id).catch(() => data) : data;
        if (request === statusRequest.current) show(latest);
        tell(data.message);
      });
    if (!erase) return operation();
    const opened = gen.current;
    const path = st?.path || "";
    const references = () => [linked(path).sort(), linked(path, true).sort()];
    const [users, backups] = references();
    ask(
      "FSR 4.1.2 DLL을 삭제할까요?",
      <>
        <p>
          {manifest.name}이 설치한 공용 DLL만 삭제합니다. 게임 폴더와 Proton이 관리하는 사본은 유지됩니다.
        </p>
        {users.length > 0 && <div className="warn">적용 기록 · {users.join(", ")}</div>}
        {backups.length > 0 && <div className="warn">백업에만 사용 · {backups.join(", ")}</div>}
        <p>
          이 경로를 사용하는 게임은 시작 옵션을 먼저 복원하세요. 직접 붙여 넣은 옵션은 목록에 표시되지
          않습니다.
        </p>
      </>,
      "DLL 삭제",
      () => {
        if (opened !== gen.current || loadedAccount !== account() ||
            JSON.stringify([users, backups]) !== JSON.stringify(references())) {
          tell("DLL 사용 기록이 바뀌었습니다. 적용한 게임을 다시 확인하세요.");
          return;
        }
        operation();
      },
      true,
    );
  }
  const empty = !s.fsr && s.renderer === "keep";
  let manualLauncher = false;
  let preview = "",
    plan: Plan | undefined,
    reason = "";
  const applied = prev && current && matchesApplied(prev, current.value);
  const external = prev && current && !applied && current.value !== prev.before;
  const writable = !!game && !!loadedAccount && loadedAccount===account() && canSet(game);
  if (st)
    try {
      preview = parts(s, st).standalone;
      if (game) {
        if (!loadedAccount || loadedAccount!==account()) reason = "Steam 계정을 확인한 뒤 시작 옵션을 다시 읽으세요.";
        else if (current === null) reason = "Steam 시작 옵션을 읽지 못했습니다. 복사하거나 새로고침하세요.";
        else if (current?.disk) reason = diskWarning;
        else if (current?.launcher) manualLauncher = true;
        else if (external) reason = "Steam에서 다른 변경이 감지됐습니다. 기존 백업을 확인하세요.";
        else if (current) {
          plan = comboPlan(game,current.value,prev?.before ?? current.value,s,st);
          if (!writable) reason = "Steam 쓰기 API가 없습니다. 복사를 사용하세요.";
        }
      }
    } catch (e) {
      manualLauncher = e instanceof ManualLaunchError;
      reason = problem(e);
    }
  const unknownFrame = game && st ? profileWarning(s,st) : "";
  const requirement = st ? blocked(s, st) || unknownFrame : "";
  const lsfg = st && lsfgIssue(s.renderer, st);
  const merged = plan?.text;
  const warnings = st && current ? optionWarnings(current.value,st) : [];
  const canUndo = applied && !current?.disk;
  const removeCombo = !!(empty && canUndo && prev && current && prev.before !== current.value);
  const restore = canUndo && st && prev ? inspectOptions(prev.before, st) : undefined;
  // Legacy backups can supply a MAKO wrapper that is absent from the live Steam command.
  const backupOnlyMako = removeCombo && st?.externalFrame === "mako" &&
    restore?.coveredWarning && !warnings.includes(restore.coveredWarning);
  const pending = removeCombo ? restore?.warnings.filter(w => w !== restore.coveredWarning) ?? []
    : st && merged ? optionWarnings(merged,st) : [];
  const retained = warnings.filter(w => pending.includes(w));
  const beforeOnly = warnings.filter(w => !pending.includes(w));
  const afterOnly = pending.filter(w => !warnings.includes(w));
  const unchanged = !!current && merged === current.value;
  async function verifyProfile() {
    const serial = gen.current;
    const request = ++statusRequest.current;
    const fresh = await statusFor(id);
    if (serial !== gen.current || request !== statusRequest.current)
      throw Error("선택한 게임이나 설치 상태가 바뀌었습니다. 다시 확인하세요.");
    if (fresh.lsfgProfile !== st?.lsfgProfile || !!fresh.lsfgAbsent !== !!st?.lsfgAbsent) {
      show(fresh);
      check(false);
    }
    checkProfile(s, st, fresh);
    return fresh;
  }
  function change(undo = false) {
    const next = undo ? prev?.before : merged;
    if (!game || !st || !writable || !current || current.disk || next == null ||
        (undo ? !canUndo || restore?.restoreBlock : !!requirement)) return;
    const opened = gen.current;
    const selection = selectionRevision;
    const preferences = JSON.stringify(prefs(game));
    ask(
      (undo ? "시작 옵션 복원" : "시작 옵션 적용") + " · " + game.name,
      <>
        <LaunchChanges before={current.value} after={next} />
        <div className="muted">현재 옵션</div>
        <CommandText>{current.value || t("비어 있음")}</CommandText>
        <div className="pos">{undo ? "복원할 원본" : "적용할 옵션"}</div>
        <CommandText>{next || t("비어 있음")}</CommandText>
        <CommandNotes>
          {!undo && plan && plan.changes.length > 0 && (
            <div className="warn">교체되는 기존 항목 · {plan.changes.join(", ")}</div>
          )}
          {!undo && pending.length > 0 && <div className="warn">적용 후 주의 · {pending.join(" / ")}</div>}
          {undo && !!restore?.warnings.length && <div className="warn">복원할 원본 · {restore.warnings.join(" / ")}</div>}
          {!undo && lsfg && <p className="warn">{lsfg.message}</p>}
          <p>
            {undo ? "복원 후 이 게임의 백업을 지웁니다." : "원래 시작 옵션을 이 기기에 백업합니다."} 다음 게임
            실행부터 적용됩니다.
          </p>
        </CommandNotes>
      </>,
      undo ? (removeCombo ? "조합 해제" : "복원") : "적용",
      () =>
        void work(savingLabel, async () => {
          if (selection !== selectionRevision || account() !== loadedAccount ||
              (!undo && JSON.stringify(prefs(game)) !== preferences))
            throw Error("선택한 게임이나 Steam 계정이 바뀌었습니다. 다시 확인하세요.");
          const saving = saveConfirmed(game, loadedAccount, current.value, next, prev, st,
            undo ? undefined : { plan, s, preview });
          try {
            await saving;
            if (loadedAccount === account())
              tell(game.name + (undo ? " 시작 옵션을 복원했습니다." : " 시작 옵션을 적용했습니다."));
          } catch (err) {
            if (loadedAccount !== account()) return;
            if (!undo && opened === gen.current && loadedAccount === account()) toggle(true);
            throw err;
          } finally {
            if (opened === gen.current) {
              if (loadedAccount !== account()) await refresh(true);
              else await load(game);
            }
          }
        }),
    );
  }
  function discard() {
    if (!prev || !game || !current || current.disk || lock.current || loadedAccount !== account()) return;
    const opened = gen.current;
    ask(
      "기존 백업을 지울까요?",
      <>
        <div className="gname">{game.name}</div>
        <BackupCommands record={prev} live={current.value} review={{game, owner:loadedAccount}} />
        <CommandNotes>
          {external && <p>외부에서 수정한 시작 옵션을 새 기준으로 사용합니다. 기존 옵티·이클립스 옵션 병합 기록도 초기화됩니다.</p>}
          <p>Steam의 현재 옵션은 유지합니다. 백업을 삭제하면 원본으로 자동 복원할 수 없습니다.</p>
        </CommandNotes>
      </>,
      "백업만 삭제",
      () => void work("백업 확인 중", async () => {
        const latest=await panelOptions(game,loadedAccount).catch(()=>null);
        if (opened !== gen.current) {
          tell("선택한 게임이 바뀌었습니다. 다시 확인하세요.");
          return;
        }
        if (loadedAccount !== account()) {
          tell("Steam 계정이 바뀌었습니다. 게임을 다시 선택하세요.");
          return;
        }
        if (typeof latest === "string") return tell(latest);
        if (!latest || latest.disk || latest.launcher || latest.value!==current?.value ||
            !discardCombo(game,prev,latest.value,!!external))
          tell("현재 시작 옵션이나 복구 기록을 확인하지 못해 백업을 유지했습니다.");
        await load(game);
      }),
      true,
    );
  }
  const includeExisting = !!plan && ((see && preview !== merged) || !!st?.externalFrame);
  const reading = !!game && current === undefined;
  const checkingFrame = reading || uncertainFrame || (!!game && checking);
  const historyWarning = typeof panelRead === "string" ? panelRead : historyWarnings.includes(reason) ? reason : "";
  const raw = reading || uncertainFrame || historyWarning ? "" : includeExisting && plan ? plan.text : st?.externalFrame ? "" : preview;
  const canCopy = !empty && !!raw && !unknownFrame && loadedAccount === account();
  const focusAfterRequest = useRequestFocus(content, scope + ":" + tab, reading, copying);
  if (historyWarning && loadedAccount === account()) {
    reason = historyWarning;
  } else if (manualLauncher) {
    reason = canCopy
      ? "런처에서 직접 설정하세요. 복사한 명령어에 기존 옵션은 포함되지 않습니다."
      : "기존 실행 명령어를 보호하기 위해 복사와 적용을 중지했습니다. 런처에서 직접 설정하세요.";
  } else if (!canCopy && (current === null || current?.disk || (reason && !writable && plan))) {
    reason = "기존 실행 명령어를 확인할 수 없어 복사와 적용을 중지했습니다.";
  }
  const disabledReason = !game ? "" : reading ? "읽는 중…" : reason || requirement ||
    (!plan ? "시작 옵션을 다시 읽어 주세요." : unchanged && failure ? failure.message : "");
  async function reread() {
    if (!game || reading || rereading.current || lock.current) return;
    focusAfterRequest("read");
    rereading.current = true;
    try {
      if (loadedAccount !== account()) await refresh(true);
      else await load(game, false, undefined, true);
    } finally { rereading.current = false; }
  }
  async function copyTo() {
    if (!canCopy || copyPending.current || lock.current) return;
    focusAfterRequest("copy");
    copyPending.current = true;
    check(false);
    setCopying(true);
    const request = ++copyRequest.current;
    const serial = gen.current;
    const valid = () => request === copyRequest.current && serial === gen.current;
    try {
      if (game) {
        const fresh = await verifyProfile();
        if (!valid()) return;
        if (includeExisting && plan && current) {
          await verifySource(game, current.value, loadedAccount, false, prev);
          checkComboPreview(game,plan);
        } else {
          // A launcher or an external MAKO/LSFG wrapper may have appeared
          // since the user opened Combo. Standalone copies never merge it.
          const latest = await read(game);
          if (!valid()) return;
          if (loadedAccount !== account()) throw Error("Steam 계정이 바뀌었습니다. 설정을 다시 읽으세요.");
          if (latest?.value !== current?.value || !!latest?.launcher !== !!current?.launcher ||
              !!latest?.disk !== !!current?.disk)
            throw Error("시작 옵션이 바뀌었습니다. 다시 읽은 후 확인해 주세요.");
        }
        if (!valid()) return;
        if (parts(s, fresh).standalone !== preview) {
          show(fresh);
          throw Error("설치 경로가 바뀌었습니다. 다시 확인하세요.");
        }
      }
      if (loadedAccount !== account()) throw Error("Steam 계정이 바뀌었습니다. 설정을 다시 읽으세요.");
      await copy(raw);
      if (!valid()) return;
      check(true);
      clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => check(false), 1900);
      tell("시작 옵션을 복사했습니다.");
    } catch (err) {
      if (valid()) tell(problem(err));
    } finally {
      if (request === copyRequest.current) {
        copyPending.current = false;
        setCopying(false);
      }
    }
  }
  return (
    <div className="dfsr" lang={lang}>
      <style>{css}</style>
      <Row cls="tabs">
        {[0, 4, 5, 2].map(i => (
          <Btn
            key={i}
            ariaLabel={i === 5 ? t("이클립스") + (transfers ? " · " + t(`다운로드 작업 ${transfers}개`) : "") : undefined}
            pressed={tab === i || (tab === 1 && i === 0)}
            cls={"tab " + (tab === i || (tab === 1 && i === 0) ? "active" : "flat")}
            onClick={() => {
              if (!lock.current) {
                cancelCopy();
                display("");
                setPicker(undefined);
                setHistoryPath("");
                setTab(i);
              }
            }}
            disabled={!!busy}
          >
            {["조합", "게임", "오버레이", "관리", "옵티", "이클립스"][i]}
            {i === 5 && transfers > 0 && <span className="transferCount" aria-hidden="true">{transfers}</span>}
          </Btn>
        ))}
      </Row>
      <Focusable className="stack" ref={content} flow-children="vertical"
        onCancel={tab === 1 || tab === 3 ? event => {
          if (event.defaultPrevented || (event.target as HTMLElement)?.closest?.("input,textarea")) return;
          event.preventDefault();
          event.stopPropagation();
          if (lock.current) return;
          setTab(tab === 3 ? (picker ? 1 : origin.current) : historyPath ? 3 : 0);
          if (tab === 1 && !historyPath) setPicker(undefined);
          setHistoryPath("");
        } : undefined}>
        {fault && <div className="warn">{fault}</div>}
        {msg && (
          <div role="status" className="hint">
            {msg}
          </div>
        )}
        {busy ? (
          <div className="card heading" role="status">{busy}…</div>
        ) : tab === 5 ? <EclipsePanel key={scope} preferred={game?.id.toString()} preferredShortcut={game?.shortcut} view={eclipseView} /> : tab === 4 ? (
          <OptiPanel selected={game} updates={fsr4Updates} />
        ) : tab === 2 ? (<OverlayPanel key={scope} view={overlayView} games={loadedAccount && loadedAccount === account() ? games : []} />) : tab === 1 ? (
          <>
            {carry && (
              <div className="hint">현재 조합을 가져올 게임을 선택하세요. 적용 전에 확인할 수 있습니다.</div>
            )}
            {!historyPath && game && buildChanged && <div className="card">
              <div className="gname">{game.name}</div>
              {builds.info(String(id))}
            </div>}
            <Games picker={historyPath ? undefined : picker} names={builds.names} shortcutsMissing={shortcutsMissing} buildNotice={historyPath ? "" : builds.notice} updates={builds.changed} key={loadedAccount + ":" + historyPath} historyPath={historyPath} games={games} selected={game} choose={choose} refresh={() => refresh()} />
          </>
        ) : !st ? (
          <>
            {fault ? (
              <Btn cls="reconnect" onClick={() => void refresh(true)}>다시 연결</Btn>
            ) : (
              <div className="hint comboLoading">설치 상태를 확인하고 있습니다…</div>
            )}
            {tab === 3 && <LanguagePicker />}
          </>
        ) : tab === 3 ? (
          <Manage key={loadedAccount} library={games}
            restoreCombo={(g, owner, current, record, status) => saveConfirmed(g, owner, current, record.before, record, status)}
            status={st}
            setup={() => manage()}
            erase={() => manage(true)}
            games={() => {setHistoryPath(st.path); setTab(1);}}
            refresh={refreshStatus}
            checking={checking}
            checked={checked}
          />
        ) : (
          <>
            <Fsr4UpdateNotice state={fsr4Updates} onGames={() => { if (!lock.current) { cancelCopy(); display(""); setTab(4); } }} />
            <Btn cls="game" ariaLabel={game ? undefined : "게임 선택"} onClick={() => {cancelCopy();setPicker({carry:false});setHistoryPath("");setTab(1);}}>
              <span className="tile">
                <Icon name="pad" size={21} />
              </span>
              <span className="grow">
                <span className="gname">{game?.name || t("게임 선택")}</span>
                <span className="detail">
                  {game
                    ? (game.shortcut ? "비 Steam" : "Steam") + " · " + id
                    : "선택 없이도 복사할 수 있어요"}
                </span>
              </span>
              {buildChanged && <span className="badge buildFlag">업데이트</span>}
              {game && current && !current.disk && !buildChanged && !reason && !failure && !prev?.pending &&
                (removeCombo || (!empty && plan)) && <span className={"tag" + (unchanged ? "" : " buildFlag")}>
                  {unchanged ? "Steam과 일치" : "변경 대기"}
                </span>}
              <Icon name="right" size={15} />
            </Btn>
            {game && <LiveStatus key={scope} id={id} />}
            {unsaved && <div className="warn stack prefsFailure" role="alert">
              <span>조합을 저장하지 못했습니다. 기기 저장 공간을 확인하세요.</span>
              <Btn cls="mini" onClick={retrySettings}>저장 다시 시도</Btn>
            </div>}
            <Options key={scope} view={comboView} checkingFrame={checkingFrame} uncertainFrame={uncertainFrame} s={s}
              tool={game && current !== undefined ? (current?.disk ? null : current?.tool ?? null) : undefined}
              status={backupOnlyMako ? {...st, externalFrame:undefined} : st}
              checking={checking} update={update} setup={() => manage()} manage={() => setTab(3)} />
            <div className="card launchCard">
              {reading && writes.has(scope) && <div role="status" className="hint">{savingLabel}…</div>}
              <LaunchPreview key={scope} view={comboView} reading={reading} raw={empty ? "" : raw} merged={includeExisting} settings={s} externalFrame={st.externalFrame}
                compare={!empty && !st.externalFrame && plan && preview !== merged
                  ? include => { toggle(include); cancelCopy(); } : undefined} />
              {game && (warnings.length > 0 || pending.length > 0) && <div className="warn launchIssues">
                {beforeOnly.length > 0 && <div><strong>현재 시작 옵션</strong> · {beforeOnly.join(" / ")}</div>}
                {retained.length > 0 && <div><strong>{unchanged ? "현재 시작 옵션" : "적용 후에도 남는 문제"}</strong> · {retained.join(" / ")}</div>}
                {afterOnly.length > 0 && <div><strong>적용 예정</strong> · {afterOnly.join(" / ")}</div>}
              </div>}
              {removeCombo && prev && current && <>
                <div className="hint warntext">Steam에는 기존 조합이 남아 있습니다.</div>
                <LaunchChanges before={current.value} after={prev.before}/>
              </>}
              {empty && reason && <div className="warn">{reason}</div>}
              {failure && <div role="alert" className="warn">
                <strong>{failure.undo ? "복원 확인 필요" : "적용 확인 필요"}</strong> · {failure.message}
                {failure.submitted && <div>Steam 게임 속성 → 일반 → 시작 옵션을 다시 열어 확인하세요.</div>}
                {failure.submitted && !failure.undo && canCopy && <div>{includeExisting
                  ? "비어 있다면 전체 명령어를 확인하고 ‘병합 복사’ 후 직접 붙여 넣으세요."
                  : "기존 옵션을 따로 보관하고 ‘조합 복사’로 복사한 명령과 비교하세요. 기존 값을 덮어쓰지 마세요."}</div>}
              </div>}
              {empty && !removeCombo && !reason && (
                <div className="hint">
                  {st.externalFrame || st.lsfgProfile ? "FSR을 켜면 시작 옵션을 만들 수 있습니다." : "FSR이나 프레임 생성 도구를 선택하세요."}
                </div>
              )}
              {game && (
                <>
                  <div className="rule" />
                  <Btn cls="line thin flat launchRead" disabled={reading} onClick={() => void reread()}>
                    <Icon name="refresh" size={14} />
                    <span className="grow">{current === undefined ? "읽는 중…" : "시작 옵션 다시 읽기"}</span>
                  </Btn>
                  {restore?.restoreBlock && <div role="alert" className="warn">{restore.restoreBlock}</div>}
                  {restore?.missingDll && st.state === "missing" && (!s.fsr || s.builtin) && (
                    <Btn cls="primary download" disabled={checking} onClick={() => manage()}>
                      <Icon name="get" />공용 DLL 설치
                    </Btn>
                  )}
                  {canUndo ? !removeCombo && (
                    <Btn cls="line thin restoreCombo" disabled={!writable || !!restore?.restoreBlock} onClick={() => change(true)}>
                      <Icon name="restore" size={14} />
                      <span className="grow">원래 시작 옵션 복원</span>
                    </Btn>
                  ) : prev && current && !current.disk ? (
                    <Btn cls="line thin" onClick={discard}>
                      <Icon name="box" size={14} />
                      기존 백업 확인
                    </Btn>
                  ) : null}
                </>
              )}
            </div>
            {removeCombo ? (
              <Row cls="actions launchDock">
                <Btn cls="primary comboRemove" disabled={!writable || !!restore?.restoreBlock} onClick={() => change(true)}>
                  <Icon name="restore" /> 조합 해제
                </Btn>
              </Row>
            ) : !empty && (
              <Row cls="actions launchDock">
                {disabledReason && <div className={"dockReason " + (reason ? "warntext" : "muted")} role="status">
                  {lsfg?.block && disabledReason === lsfg.message ? "LSFG 설정을 확인한 뒤 다시 읽으세요." : disabledReason}
                </div>}
                <Btn cls="launchCopy" onClick={() => void copyTo()} disabled={!canCopy || copying}>
                  <Icon name={copied ? "apply" : "copy"} />
                  {copying ? "복사 중…" : copied ? "복사됨" : !raw ? "복사" : includeExisting ? "병합 복사" : "조합 복사"}
                </Btn>
                <Btn
                  cls="primary"
                  disabled={!!game && (!writable || !plan || !!requirement || unchanged)}
                  onClick={() => {
                    if (game) change();
                    else {
                      setHistoryPath("");
                      setPicker({carry:true});
                      setTab(1);
                    }
                  }}
                >
                  <Icon name={game ? "apply" : "pad"} />
                  {!game ? "이 조합 가져가기" : unchanged ? (failure || (prev?.pending && prev.after === current?.value) ? "저장 확인 필요" : requirement || lsfg ? "설정 확인 필요" : "적용됨") : "게임에 적용"}
                </Btn>
              </Row>
            )}
          </>
        )}
      </Focusable>
    </div>
  );
}

function PluginTitle() {
  useLanguage();
  const [disabled, setDisabled] = useState(gearBusy);
  useEffect(() => {
    setGearBusy = setDisabled;
    setDisabled(gearBusy);
    return () => { if (setGearBusy === setDisabled) setGearBusy = undefined; };
  }, []);
  return (
    <div
      style={{
        display: "flex",
        gap: 8,
        alignItems: "center",
        whiteSpace: "nowrap",
        fontWeight: 650,
        fontSize: 16,
        width: "100%",
        color: "#eef6fa",
      }}
    >
      {manifest.name} <span style={{ fontSize: 11, color: "#9bb4c4", fontWeight: 500 }}>v{pkg.version}</span>
      <DialogButton disabled={disabled} aria-label="관리" onOKActionDescription="관리" onClick={()=>toggleManagement?.()}
        style={{display:"flex",alignItems:"center",justifyContent:"center",marginLeft:"auto",minWidth:32,width:32,height:32,padding:0,borderRadius:7}}>
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
          <path d="M10 2h4l.7 2.6 2.1 1.2 2.6-.7 2 3.5-1.9 2v2.8l1.9 2-2 3.5-2.6-.7-2.1 1.2L14 22h-4l-.7-2.6-2.1-1.2-2.6.7-2-3.5 1.9-2v-2.8l-1.9-2 2-3.5 2.6.7 2.1-1.2Z"/>
          <circle cx="12" cy="12" r="3.3"/>
        </svg>
      </DialogButton>
    </div>
  );
}

export default definePlugin(() => {
  const stopLanguage = watchLanguage();
  initOverlay();
  const stopOpti = startOpti();
  return {onDismount:() => { stopLanguage(); try { stopOpti(); } finally { stopOverlay(); } },
  name: manifest.name,
  titleView: <PluginTitle />,
  icon: <Icon name="mark" size={21} />,
  content: <Panel />,
};});
