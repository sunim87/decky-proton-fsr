/** @jsxImportSource react */
// Steam's controls must not import a second copy of the plugin translator.
/* Runs the production ESM artifact with simulated Decky and Steam stores.
   No real Steam, Decky or clipboard is touched. */
import * as React from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import * as JSXRuntime from "react/jsx-runtime";

const w = window as any;
w.flushSync = flushSync;
let view: React.ReactNode, modal: React.ReactNode;
const root = createRoot(document.getElementById("root")!);
let hidden = false;
w.hidePanel = (value: boolean) => { hidden = value; flushSync(render); };
function render() {
  root.render(
    <>
      {!hidden && view}
      {modal && <div className="shade">{modal}</div>}
    </>,
  );
}
let releaseModal: (() => void) | undefined;
function close() {
  releaseModal?.();
  releaseModal = undefined;
  modal = null;
  render();
}
w.SystemPerfStore = {msgSettingsGlobal:{perf_overlay_level:1},SetPerfOverlayLevel(x:number){this.msgSettingsGlobal.perf_overlay_level=x}};
const ui = {
  sleep: async()=>{},
  PanelSection: "section", PanelSectionRow:"div",Marquee:"span",
  ButtonItem:({children,onClick}:any)=><button onClick={onClick}>{children}</button>,
  ToggleField: ({label,checked,onChange}:any)=><button onClick={()=>onChange(!checked)}>{label}</button>,
  gamepadSliderClasses:{SliderTrack:"MockSteamTrack"},
  // Match Steam's minimum control width and the different track class styles
  // across Steam builds. A plain browser range input hid both regressions.
  SliderField: ({label,value,min,max,step,onChange}:any)=><div className="previewSlider">
    {label}
    <div style={{minWidth:270}}>
      <input type="range" role="slider" className="MockSteamTrack" min={min} max={max} step={step}
        value={value} onChange={e=>onChange(Number(e.target.value))}/>
    </div>
  </div>,
  Field: ({children,onGamepadFocus,onGamepadBlur,onActivate}:any)=>
    <button data-reorder onFocus={onGamepadFocus} onBlur={onGamepadBlur} onClick={onActivate}>{children}</button>,
  DropdownItem: ({label,selectedOption,rgOptions,onChange}:any)=><label>{label}<select value={selectedOption} onChange={e=>onChange(rgOptions[e.target.selectedIndex])}>{rgOptions.map((x:any,i:number)=><option key={i} value={x.data}>{x.label}</option>)}</select></label>,
  Router: w.overlayRouter={},
  Navigation: {NavigateBack:()=>{w.qaBack=(w.qaBack||0)+1},Navigate:(route:string)=>{w.visited=route},CloseSideMenus:()=>{}},
  DialogButton: ({ className, disabled, onClick, children, style, "aria-label":label, "aria-expanded":expanded, "aria-pressed":pressed, "aria-disabled":inert }: any) => (
    <button aria-label={label} aria-expanded={expanded} aria-pressed={pressed} aria-disabled={inert} className={className} disabled={disabled} onClick={onClick} style={style}>
      {children}
    </button>
  ),
  GamepadButton:{BUMPER_LEFT:5,BUMPER_RIGHT:6,DIR_UP:9,DIR_DOWN:10},
  Tabs: ({tabs,activeTab,onShowTab}:any)=><>{void (w.showTab=onShowTab)}
    <button role="tab" aria-selected="true" aria-controls="test-content">{activeTab}</button>
    <div id="test-content">{tabs.find((t:any)=>t.id===activeTab)?.content}</div>
  </>,
  Focusable: React.forwardRef<HTMLDivElement,any>(({ children, className, onButtonDown, onCancel, style, lang, hidden, tabIndex },ref) => <div ref={ref} hidden={hidden} tabIndex={tabIndex} className={className} style={style} lang={lang}
    onKeyDown={e=>e.key==="Escape"?onCancel?.(e):onButtonDown?.({detail:{button:e.key==="q"?5:e.key==="e"?6:0},preventDefault:()=>e.preventDefault(),stopPropagation:()=>e.stopPropagation()})}>{children}</div>),
  TextField: ({ value, placeholder, onChange }: any) => (
    <input value={value} onChange={onChange} placeholder={placeholder} />
  ),
  ConfirmModal: ({ strTitle, bOKDisabled, bAlertDialog, children, strOKButtonText, strCancelButtonText, onOK, onCancel, focusButton }: any) => (
    // In Steam a gamepad or keyboard starts on OK unless the dialog asks for its
    // "secondary" button. Escape and B answer Cancel.
    <div className="modal" role="dialog" onKeyDown={e=>{if(e.key==="Escape"){e.stopPropagation();close();onCancel?.();}}}>
      <h3>{strTitle}</h3>
      {children}
      <div className="controls">
        {!bAlertDialog && <button autoFocus={focusButton === "secondary"} onClick={()=>{close();onCancel?.()}}>{strCancelButtonText}</button>}
        <button disabled={bOKDisabled} autoFocus={focusButton !== "secondary"}
          onClick={() => {
            close();
            onOK?.();
          }}
        >
          {strOKButtonText}
        </button>
      </div>
    </div>
  ),
  showModal: (el: React.ReactNode, _parent?: unknown, props?: any) => {
    w.modalCount = (w.modalCount || 0)+1;
    const ClosedPromise = new Promise<void>(resolve => { releaseModal = () => { props?.fnOnClose?.(); resolve(); }; });
    modal = el;
    render();
    return { Close: close, ClosedPromise };
  },
};
const status = {
  state: "missing",
  path: "/home/deck/.local/share/decky-fsr/4.1.2/amdxcffx64.dll",
  ok: true,
  mako: true,
  makopath: "/home/deck/.local/bin/mako-run",
  lsfg: true,
  lsfgLayer: true,
  lsfgDll: true,
  protons: ["Proton-CachyOS Latest"],
  protonVersions: { "Proton-CachyOS Latest": "11.0-20261203-slr" },
};
type LSFGConfig = { profile: { active_in: string[] }[] };
function profileFor(appid: number, config: LSFGConfig | null) {
  if (!appid || !config) return null;
  return config.profile.some(({ active_in }) => active_in.includes(String(appid)));
}
const api = {
  routerHook: {addRoute:(path:string, component:any)=>{w.optiRoute={path,component}},removeRoute:()=>{}},
  call: async (method:string, arg:any, body:any, extra:any) => {
    if(w.dropRequests?.delete(method)) throw Error("simulated interrupted edit");
    if(method==="overlay_status"){
      w.statusReads=(w.statusReads||0)+1;
      if(w.failNextHudStatus){w.failNextHudStatus=false;throw Error("simulated offline");}
      return {enabled:!!w.ov,conflict:!!w.neo||!!w.pluginAccessDenied,
          conflictUnknown:!!w.pluginAccessDenied,ready:!w.waiting,running:!!w.service,
          waiting:w.waiting,compat:w.following,level:w.following?w.followLevel:w.mangoLevel};
    }
    if(method==="overlay_follow"){
      if(w.failFollow)throw Error("old compatibility request after session change");
      if(body ? w.waiting!=="initial" : !w.following)return false;
      w.waiting="";
      w.following=true;
      w.followLevel=arg;
      if (w.holdOverlay==="follow") return new Promise(()=>{});
      return true;
    }
    if(method==="overlay_enable"){
      w.switchCalls=(w.switchCalls || 0)+1;
      if(w.holdOverlay==="before") return new Promise(()=>{});
      w.ov=w.service=arg;
      if(w.holdOverlay==="after") return new Promise(()=>{});
      if(!arg)w.following=false;
      if(arg && w.loseEnableStatus){w.loseEnableStatus=false;w.failNextHudStatus=true;}
    }
    if(method==="get_steamIndex")return 2;
    if(method==="get_steamChannel")return "main";
    if(method==="overlay_game_profiles"){
      if(w.holdRecovery==="read" && !w.lateRecovery)
        return new Promise(resolve=>{w.lateRecovery=resolve;});
      return structuredClone(w.ovSettings?.perAppSetting||{});
    }
    if(method==="overlay_clear_game"){
      w.clearCalls=(w.clearCalls||0)+1;
      delete w.ovSettings.perAppSetting[arg];
      if(w.holdRecovery==="clear")return new Promise(resolve=>{w.lateRecovery=resolve;});
      return true;
    }
    if(method==="get_settings"){
      const settings=structuredClone(w.ovSettings||{});
      if (!arg) return settings;
      w.editorTicket=String((Number(w.editorTicket)||0)+1);
      return [w.editorTicket,settings];
    }
    if(method==="overlay_verify"){
      w.overlayChecks=(w.overlayChecks||0)+1;
      const actual=arg==="settings"?w.ovSettings:arg==="all"?w.presets:w.presets[arg];
      return body[0]===w.editorTicket && JSON.stringify(actual)===JSON.stringify(extra);
    }
    if(["set_settings","SetOverwriteConfig","SetOverwriteConfigs"].includes(method)) {
      const ticket=method==="SetOverwriteConfig"?extra:body;
      if(ticket?.[0]!==w.editorTicket || !Number.isSafeInteger(ticket[1]))throw Error("invalid overlay ticket");
    }
    if(method==="set_settings"){
      if(!w.service)return false;
      if(w.rejectNextSave){w.rejectNextSave=false;return false;}
      w.settingWrites=(w.settingWrites||0)+1;
      w.ovSettings=JSON.parse(JSON.stringify(arg));
      if(w.loseNextSave){w.loseNextSave=false;return new Promise(()=>{});}
    }
    if(method==="SetOverwriteConfigs"){w.presets=arg;w.initialized=(w.initialized||0)+1;}
    if(method==="SetOverwriteConfig"){w.presets[arg]=body;(w.changedLevels??=[]).push(arg);}
    return true;
  },
  _version: 2,
  toaster: { toast: (msg:any) => w.testToasts?.push(msg.body) },
  callable: (method: string) => async (appid = 0, action?:string, revision?:string, ...extra:unknown[]) => {
    if (w.rpc?.[method]) return structuredClone(await w.rpc[method](appid,action,revision,...extra));
    if (method.startsWith("eclipse_") && w.eclipseCalls)
      w.eclipseCalls.push([method,appid,action,revision,...extra]);
    if (method === "game_builds" && w.failBuilds) throw Error("offline");
    if (method === "game_builds" && w.holdBuilds) return new Promise(resolve=>{w.resumeBuilds=()=>resolve({builds:w.testBuilds,names:{}});});
    if (method === "game_builds") return {builds:w.testBuilds || {},names:{3489700:"Stellar Blade™",2638890:"Onimusha: Way of the Sword"}};
    if (method === "game_snapshot") return w.testSnapshot || null;
    if (method === "eclipse_available") return !w.standaloneEclipse;
    if (method === "eclipse_catalog" && appid && w.holdEclipseCatalog)
      return new Promise(resolve=>{w.resumeEclipseCatalog=()=>resolve({});});
    if (method === "eclipse_catalog") return {needs_refresh:false};
    if (method === "eclipse_apply" && w.holdInstall) {
      w.installCalls = (w.installCalls || 0)+1;
      w.testTransfer={appid: action, phase:"download", token:"install", message:"다운로드 중", percent:42};
      return new Promise(resolve=>{w.finishInstall=()=>{
        if(w.markInstalled) w.stellarInstalled=true;
        w.testTransfer={appid:action,phase:"done",message:"작업이 완료되었습니다.",percent:100};
        resolve({ok:true});
      }});
    }
    if (method === "eclipse_old_downloads") {
      w.oldReads=(w.oldReads || 0)+1;
      if (w.loseOldRead) throw Error("offline");
      return {items:structuredClone(w.oldDownloads || []), busy:!!w.oldBusy};
    }
    if (method === "eclipse_delete_old_download") {
      (w.oldDeletes??=[]).push(appid);
      const left=w.oldDownloads.filter((item:any)=>item.revision!==appid);
      if (w.oldBusy || left.length===w.oldDownloads.length)
        return {ok:false,error:"다운로드 파일이 변경되었습니다. 다시 확인하세요."};
      w.oldDownloads=left;
      if(w.loseOldReply) throw Error("offline");
      return {ok:true};
    }
    if (method === "eclipse_download_files") return structuredClone(w.mockEclipseFiles?.[appid] ?? null);
    if (method === "eclipse_delete_download") {
      (w.cleanupRequests??=[]).push([appid,action,revision]);
      if (!revision || revision!==w.mockEclipseFiles?.[appid]?.revision)
        return {ok:false,error:"다운로드 파일이 변경되었습니다. 다시 확인하세요."};
      delete w.mockEclipseFiles[appid];
      w.testTransfer.cached=w.testTransfer.cached.filter((slug:string)=>slug!==String(appid));
      if(w.loseCleanup) throw Error("offline");
      return {ok:true};
    }
    if (method === "eclipse_download") {
      w.mockJobNumber=(w.mockJobNumber||0)+1;
      w.testTransfer={...w.testTransfer,jobs:[{appid:action,slug:appid,token:"other"+w.mockJobNumber,phase:"download",message:w.testJobCaption || "다른 게임 다운로드",percent:17,workers:6}]};
      if(w.loseStart) return new Promise(resolve=>{w.lateStart=resolve});
      return {ok:true};
    }
    if (method === "eclipse_download_control") {
      if(appid!==w.testTransfer?.token)return false;
      w.testTransfer={...w.testTransfer,paused:action==="pause"};
      if(w.losePause && action==="pause") return new Promise(resolve=>{w.latePause=resolve});
      return true;
    }
    if (method === "eclipse_space") return w.testEclipseSpace ?? {prepare:1677721600,backup:8388608,reserved:0,volumes:[{scope:"runtime",required:2013265920,free:8589934592}]};
    if (method === "eclipse_transfer_count") {
      w.countReads=(w.countReads || 0)+1;
      const p=w.testTransfer ?? {phase:"idle"};
      const active=(j:any)=>!["idle","done","cancelled","error","launch"].includes(j.phase);
      const jobs=p.jobs?.filter(active).length || 0;
      return {count:jobs+Number(p.phase==="download"),active:active(p)||jobs>0};
    }
    if (method === "eclipse_prioritize") {
      (w.priorities??=[]).push(appid);
      return true;
    }
    if (method === "eclipse_status") w.fullReads=(w.fullReads || 0)+1;
    if (method === "eclipse_status" && w.stallEclipse) {
      w.stallEclipse=false;
      return new Promise(resolve=>{w.releaseEclipse=resolve});
    }
    if (method === "eclipse_status") return structuredClone(w.testTransfer) ?? {phase:"idle",message:"",percent:0,appid:null};
    if (method === "eclipse_pending_launch_games") {
      (w.pendingOwners??=[]).push(appid);
      if (w.holdTaskRead) {
        w.holdTaskRead=false;
        return new Promise(resolve=>{w.lateTask=resolve;});
      }
      return structuredClone(w.pendingGames ?? (w.pendingTask?[{appid:w.pendingTask.appid,restore:false}]:[]));
    }
    if (method === "eclipse_launch_task") {
      (w.taskReads??=[]).push(appid);
      if (appid && w.loseGameTask) {
        w.loseGameTask=false;
        throw Error("interrupted per-game read");
      }
      return structuredClone(w.pendingTask ?? null);
    }
    if (method === "eclipse_finish_launch") {
      (w.finishedTasks??=[]).push([appid, action, revision]);
      if (w.loseTaskReply) return new Promise(()=>{});
      w.pendingTask=null;
      w.mockEclipseGames[0].launch_pending=false;
      return {ok:true};
    }
    if (method === "eclipse_games" && w.holdGameRead) {
      w.holdGameRead=false;
      return new Promise(resolve=>{w.lateGames=resolve;});
    }
    if (method === "eclipse_restore") {
      w.restoreCalls++;
      if(w.holdRecovery==="eclipse")return new Promise(resolve=>{w.lateRecovery=resolve;});
      return {ok:true};
    }
    if (method === "eclipse_games" && w.startDuringCheck) {
      w.startDuringCheck=false;
      w.overlayRouter.MainRunningApp={appid:1091500};
    }
    if (method === "eclipse_games" && w.gamesByOwner) return structuredClone(w.gamesByOwner[appid] ?? []);
    if (method === "eclipse_games" && w.mockEclipseGames) return structuredClone(w.mockEclipseGames);
    if (method === "eclipse_games") return [
      {appid:"3489700",name:"Stellar Blade™",build:"123",installed:!!w.stellarInstalled,mod_available:true,mod_slug:"stellar",mod_version:"1.0",can_install:true},
      {appid:"1091500",name:w.testEclipseTitle || "Cyberpunk 2077",build:"27201887",installed:true,mod_available:true,mod_slug:"cyberpunk-2077-2",can_install:true},
    ];
    if (method === "list_all_games" && w.holdOptiHistory) return new Promise(resolve=>{ w.finishOptiHistory=resolve; });
    if (method === "list_all_games") return [
      ...(w.mockPending?[{name:"Backup Game",appid:"4567",path:"/games/Backup",pending_launch_dir:"/games/Backup/bin",installed:false}]:[]),
      {managed:!!w.mockManaged,installed:!!w.mockManaged,installed_version:"0.9.0",filename:"dxgi.dll",name:"Stellar Blade™", appid:"3489700", path:"/games/Stellar Blade", source:"steam", library:"Internal Storage", size_on_disk:0},
    ];
    if (method === "read_options") return w.diskOnly ?? null;
    const lsfgProfile = profileFor(appid, w.lsfgConfig);
    if (method === "install_dll" && w.failDownload) {
      return { ...status, lsfgProfile, ok: false, state: "error", message: "다운로드 실패" };
    }
    if (method === "install_dll") status.state = "installed";
    if (method === "remove_dll") status.state = "missing";
    if (w.loseDllReply && (method==="install_dll" || method==="remove_dll")) {
      w.dllChanges=(w.dllChanges||0)+1;
      return new Promise(resolve=>{w.lateDll=resolve;});
    }
    if (method === "get_status" && w.delayStatus) {
      w.delayStatus=false;
      const snapshot=structuredClone({...status,lsfgProfile});
      return new Promise(resolve=>{w.resumeStatus=()=>resolve(snapshot);});
    }
    return { ...status, lsfgProfile, message: status.state === "installed" ? "설치 완료" : "삭제 완료" };
  },
};
const catalog = [
  { appid: 3489700, display_name: "Stellar Blade™", rt_last_played: 33, app_type: 1 },
  { appid: 2358720, display_name: "검은 신화: 오공", rt_last_played: 26 },
  { appid: 2638890, display_name: "귀무자", rt_last_played: 12 },
  { appid: 2147483751, display_name: "비 Steam 게임 · 긴 이름 줄임표 확인용 게임", app_type: 1073741824 },
];
w.statusMock = status;
w.lsfgConfig = { profile: [] };
w.g_AccountID = 42;
w.options = { 3489700: 'WINEDLLOVERRIDES="dxgi=n,b" %command% -dx12', 2358720: "", 2638890: "-windowed" };
w.collectionStore = { localGamesCollection: { allApps: catalog } };
w.SteamClient = {
  Settings: { GetCurrentLanguage: async () => w.mockLanguage },
  Apps: {
    RegisterForAppDetails(id: number, cb: any) {
      cb({ strLaunchOptions: w.options[id] || "", strShortcutLaunchOptions: w.options[id] || "", ...w.testTools?.[id] });
      return { unregister() {} };
    },
    SetAppLaunchOptions(id: number, v: string) {
      w.options[id] = v;
    },
    SetShortcutLaunchOptions(id: number, v: string) {
      w.options[id] = v;
    },
  },
};
w.SP_REACT = React;
w.showManager = () => {
  const manager=createRoot(document.getElementById("manager")!);
  manager.render(React.createElement(w.optiRoute.component));
  w.closeManager=()=>manager.unmount();
};
w.SP_JSX = JSXRuntime;
w.DFL = ui;
w.__DECKY_SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED_deckyLoaderAPIInit = { connect: () => api };
w.document.execCommand = () => {
  w.copied = (document.activeElement as HTMLInputElement | null)?.value || "";
  return true;
};
w.start = (plugin: any) => {
  const p = plugin();
  view = (
    <div className="panel">
      <header>
        <span>{p.icon}</span>
        {p.titleView}
      </header>
      {p.content}
    </div>
  );
  render();
};
