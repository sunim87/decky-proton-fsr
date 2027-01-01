import { useState, useEffect, useLayoutEffect, useRef } from "react";
import { Btn } from "../components";
import type { Game } from "../steam";
import { canRestoreOverlayFocus, Content, type OverlayView } from "./index";
export type { OverlayView } from "./index";
import { Backend, PluginManager, prefStore, Settings } from "./util";

type State = {
  enabled: boolean;
  conflict: boolean;
  conflictUnknown?: boolean;
  ready: boolean;
  waiting?: "runtime" | "initial" | "unknown" | "";
  compat?: boolean;
  level?: number;
  running?: boolean;
  imported: boolean;
  error: string;
};

const status = () => Backend.read<State>("overlay_status");
const observers = new Set<() => void>();
let timer: number | undefined;
let state: State | undefined;
let active = false;
let busy = false;
let reading = false;
let issue = "";
let startupError = "";
let connectionError = "";
let pendingChange: boolean | undefined;
let deferRestart = false;
let generation = 0;
let editorSession = 0;
let retrying: number | undefined;

function notify() {
  observers.forEach(render=>render());
}

async function retrySave(session: number) {
  if (busy || !active || session !== editorSession || retrying === session || !Backend.saveRejected ||
      !state?.enabled || state.conflict || state.running === false || connectionError) return;
  retrying = session;
  notify();
  try {
    // Serialize the live editor, including edits still waiting for debounce.
    // The backend checks the file again before committing this snapshot.
    Backend.retryLevels(Settings.toMangoConfigs());
    await Settings.saveSettingsToStorage();
  } finally {
    if (retrying === session) retrying = undefined;
    if (active && editorSession === session) {
      notify();
      void refresh();
    }
  }
}

function steamChanged() {
  if (active && (state?.compat || state?.waiting==="initial")) void refresh();
}

async function detach() {
  const revision=generation;
  active=false;
  Settings.settingChangeEventBus.removeEventListener("overlay-level",steamChanged);
  notify();
  const saved=await PluginManager.unregister().catch(()=>false);
  if (!saved && revision===generation) issue="최근 오버레이 변경 사항을 저장하지 못했습니다.";
}

// The controller belongs to the plugin, not to the currently visible tab.
// Ignore reads which finished after a manual action or a dismount.
async function refresh(request?: boolean | "connect") {
  const manual=request!==undefined;
  if (busy || (reading && !manual) || timer===undefined) return;
  const revision=++generation;
  const current=()=>revision===generation && timer!==undefined;
  reading=true;
  if (manual) {
    busy=true;
    issue=startupError="";
    notify();
  }
  let connectFailed=false;
  let followFailed=false;
  try {
    if (request==="connect") {
      const level=prefStore.getSteamIndex();
      connectFailed=!active || level<1 || !await Backend.followOverlay(level,true);
    } else if (typeof request==="boolean") {
      if (!request && active) await detach();
      if (!current()) return;
      // A dropped response does not tell us whether the backend changed.
      // Keep checking its actual state even after the user leaves this tab.
      pendingChange=request;
      deferRestart=!request && !!state?.enabled;
      const reply=await Backend.enableOverlay(request);
      if (!current()) return;
      if (reply === undefined) deferRestart=true;
      if (reply === false) {
        pendingChange=undefined;
        issue="설정 저장 또는 충돌 상태를 확인하세요.";
      }
    } else if (active && state?.compat) {
      const level=prefStore.getSteamIndex();
      // A restarted service may reject an old compatibility request. Its
      // status is still needed to disconnect or initialize the new watcher.
      if (level>=0 && level!==state.level) {
        try { followFailed=!await Backend.followOverlay(level,false); }
        catch { followFailed=true; }
      }
    }
    if (!current()) return;
    const next=await status();
    if (!current()) return;
    state=next;
    if (!next.enabled || next.running) deferRestart=false;
    connectionError=connectFailed && !next.ready?"Steam 설정이 변경되었습니다. 표시 단계와 연결 상태를 확인하세요.":"";
    if (followFailed && next.level!==prefStore.getSteamIndex() && next.compat && next.enabled && !next.conflict && next.running!==false && !next.error)
      connectionError="Steam 표시 단계를 다시 확인하고 있습니다.";
    if (pendingChange!==undefined) {
      if (next.enabled!==pendingChange && !issue)
        issue="오버레이 상태가 변경되지 않았습니다. 다시 시도하세요.";
      pendingChange=undefined;
    }
    if (active && (!next.enabled || next.conflict || next.running===false)) {
      busy=true;
      await detach();
    } else if (active) {
      Backend.retryInterrupted();
    }
    // Only a failed editor startup requires an explicit retry. A lost save
    // or an undelivered disable request must not strand a running watcher.
    if (current() && next.enabled && !next.conflict && !active && !startupError) {
      busy=true;
      notify();
      // If the previous toggle timed out while the service was stopped,
      // leave it stopped. The user can explicitly retry from the panel.
      if (!next.running) {
        if (manual || deferRestart) return;
        const started = await Backend.enableOverlay(true);
        if (!current()) return;
        // Never automatically repeat a restart whose result is unknown.
        // A later status poll can still attach to a running service.
        if (started === undefined) deferRestart = true;
        if (!started) return;
      }
      if (!current()) return;
      try {
        await PluginManager.register();
        if (current()) {
          // React can batch detach and register into a single render. Remount
          // local editor state and subscriptions even on a fast reconnect.
          ++editorSession;
          active=true;
          Settings.settingChangeEventBus.addEventListener("overlay-level",steamChanged);
        }
      } catch(error) {
        if (!current()) return;
        await PluginManager.unregister().catch(console.error);
        if (current()) startupError="오버레이를 불러오지 못했습니다. 다시 시도하세요.";
        console.error(error);
      }
    }
  } catch (error) {
    if (current()) {
      connectionError="Decky 연결을 확인하고 있습니다.";
    }
    console.error(error);
  } finally {
    if (current()) {
      reading=false;
      busy=false;
      notify();
    }
  }
}

export function initOverlay() {
  if (timer!==undefined) return;
  timer=window.setInterval(()=>{
    if (!state || state.enabled || observers.size || pendingChange!==undefined) void refresh();
  },1800);
  void refresh();
}

export function stopOverlay() {
  ++generation;
  window.clearInterval(timer);
  timer=undefined;
  state=undefined;
  pendingChange=undefined;
  deferRestart=false;
  busy=reading=false;
  issue=startupError=connectionError="";
  active=false;
  Settings.settingChangeEventBus.removeEventListener("overlay-level",steamChanged);
  void PluginManager.unregister().catch(console.error);
}

export function OverlayPanel({view,games}:{view?: OverlayView; games?: Game[]}) {
  const [,render]=useState(0);
  const statusCard=useRef<HTMLDivElement>(null);
  const restoreControl=useRef(false);
  const previousHeader=useRef<Element|null>(null);
  function changeService(request: boolean | "connect") {
    if (busy) return;
    const card=statusCard.current;
    restoreControl.current=!!card && card.contains(card.ownerDocument.activeElement);
    void refresh(request);
  }
  useLayoutEffect(()=>{
    const card=statusCard.current;
    const previous=previousHeader.current;
    previousHeader.current=null;
    if (previous && !previous.isConnected) restoreControl.current=true;
    if (!restoreControl.current || !card) return;
    const doc=card.ownerDocument;
    if (busy) {
      const cancel=()=>{restoreControl.current=false;};
      const events=["focusin","pointerdown","wheel","keydown","vgp_ondirection","vgp_onbuttondown"];
      for (const event of events) doc.addEventListener(event,cancel,true);
      return ()=>{for (const event of events) doc.removeEventListener(event,cancel,true);};
    }
    restoreControl.current=false;
    if (!canRestoreOverlayFocus(card)) return;
    const panel=card.closest(".hudEditor");
    // The original switch is removed while the editor connects. Prefer
    // the live level, never an action that immediately turns it off again.
    const target=card.querySelector<HTMLElement>(".hudConnect:enabled") ??
      panel?.querySelector<HTMLElement>(".hudLevels .active:enabled,.hudTitle:enabled,.hudOption:enabled") ??
      card.querySelector<HTMLElement>("button:enabled");
    target?.focus({preventScroll:true});
    target?.scrollIntoView({block:"nearest"});
  });
  useEffect(()=>{
    const update=()=>{
      // A service restart can tear down the entire editor between polls.
      // Record focus before React removes its controls, including level keys.
      const card=statusCard.current;
      const editor=card?.closest(".hudEditor");
      const focused=card?.ownerDocument.activeElement;
      previousHeader.current=focused && card?.contains(focused) ? focused : null;
      if (editor && !active && editor.contains(editor.ownerDocument.activeElement))
        restoreControl.current=true;
      render(n=>n+1);
    };
    observers.add(update);
    void refresh();
    return ()=>{ observers.delete(update); };
  },[]);
  const st=state;
  if (!st) return <div className="hint">{connectionError || issue || "오버레이 확인 중…"}</div>;
  const running=active && st.enabled && !st.conflict;
  const live=running ? prefStore.getSteamIndex() : -1;
  const canConnect=running && st.waiting==="initial" && live>0;
  const mismatch=running && st.ready && live>=0 && st.level!==undefined && st.level>=0 && live!==st.level;
  const ready=running && st.ready && !mismatch && !connectionError;
  const session=editorSession;
  const saving=retrying===session;
  const rejected=running && !connectionError && Backend.saveRejected;
  async function retry() {
    if (retrying === session) return;
    const panel=statusCard.current?.closest(".hudEditor");
    const doc=panel?.ownerDocument;
    const focused=doc?.activeElement?.matches(".hudRetrySave");
    await retrySave(session);
    if (focused && doc && panel) doc.defaultView?.requestAnimationFrame(()=>{
      if (session!==editorSession || !canRestoreOverlayFocus(panel)) return;
      // A successful save removes the retry button. Return to the active
      // level instead of the adjacent switch that disables the whole HUD.
      const next=panel.querySelector<HTMLElement>(".hudRetrySave:enabled,.hudLevels .active:enabled,.hudTitle:enabled");
      next?.focus();
    });
  }
  const warning=connectionError || st.error || startupError || issue ||
    (Backend.checkingSave ? "오버레이 저장 응답이 늦어 저장 상태를 확인하고 있습니다." : "") ||
    (rejected ? "최근 오버레이 변경 사항을 저장하지 못했습니다." : "");
  const waiting=st.waiting==="runtime"?"Steam 게임 모드 연결을 기다리는 중입니다. 게임을 실행해 보세요.":
    st.waiting==="unknown"?"알 수 없는 설정을 보호하기 위해 적용을 멈췄습니다. Steam 성능 메뉴에서 표시 단계를 바꿔 보세요.":
    st.waiting==="initial" ? (canConnect?"Steam이 초기 숨김 상태에 머물러 있습니다. 호환 모드에서는 이번 세션에 한해 Steam 표시 단계를 따릅니다.":"Steam 성능 메뉴에서 1~4단계를 선택하세요.") :
    "MangoApp 설정을 기다리는 중입니다. Steam에서 오버레이 단계를 바꿔 보세요.";
  const header=ready && !busy && !warning && !saving ? (
    <div className="card main hudHeader" ref={statusCard}>
      <Btn cls="line" ariaLabel="내장 오버레이 끄기" pressed={true} onClick={()=>changeService(false)}>
        <span className="grow">성능 오버레이</span>
        <span className="tag">{st.compat ? "호환 모드" : "사용 중"}</span>
        <span aria-hidden="true" className="sw on" />
      </Btn>
    </div>
  ) : <div className="card main stack" ref={statusCard}>
    <div className="h heading">
      <span className="grow">성능 오버레이</span>
      <span className="tag">{st.conflictUnknown?"확인 필요":st.conflict?"외부 관리":ready?(st.compat?"호환 모드":"사용 중"):st.enabled?"대기 중":"꺼짐"}</span>
    </div>
    {st.conflictUnknown ? <div className="warn">MangoPeel 설치 여부를 확인할 수 없어 내장 오버레이를 일시 중지했습니다. Decky 플러그인 폴더의 읽기 권한을 확인하세요.</div> :
      st.conflict ? <div className="warn">MangoPeel이 설치되어 있어 중복 적용을 막았습니다. 내장 기능을 쓰려면 기존 플러그인을 제거하고 설정 파일은 유지하세요.</div> :
      (!running || !st.ready) && <div className="hint">{st.imported?"처음 켜면 기존 MangoPeel 설정을 복사합니다.":running?waiting:"Steam의 0~4단계를 편집하고 실행 중인 게임별로 단계를 저장합니다."}</div>}
    {canConnect && <Btn cls="primary hudConnect" disabled={busy} onClick={()=>changeService("connect")}>호환 모드로 연결</Btn>}
    {mismatch && !connectionError && <div className="hint">Steam은 {live}단계, MangoApp은 {st.level}단계입니다. 계속 다르면 Steam 성능 메뉴에서 단계를 다시 선택하세요.</div>}
    {st.imported && st.conflict && <Btn cls="mini" disabled={busy} onClick={()=>changeService(false)}>기존 설정 복사</Btn>}
    {warning && <div className="warn">{warning}</div>}
    {(rejected || saving) && <Btn cls="mini hudRetrySave" disabled={busy || saving} onClick={()=>void retry()}>
      {saving ? "저장 중…" : "저장 다시 시도"}
    </Btn>}
    {(!st.conflict || st.enabled) && <Btn cls={running?"mini":"primary"} disabled={busy}
      onClick={()=>changeService(!running && !st.conflict)}>
      {busy?"준비 중…":running || st.conflict?"내장 오버레이 끄기":st.enabled?"오버레이 다시 연결":"내장 오버레이 켜기"}
    </Btn>}
    {st.enabled && !active && !st.conflict && !busy &&
      <Btn cls="mini" onClick={()=>changeService(false)}>내장 오버레이 끄기</Btn>}
  </div>;
  return running ? <Content key={editorSession} view={view} games={games}>{header}</Content> : header;
}
