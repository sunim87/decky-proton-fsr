/* Runs the production ESM artifact with simulated Decky and Steam stores.
   No real Steam, Decky or clipboard is touched. */
import * as React from "react";
import { createRoot } from "react-dom/client";
import * as JSXRuntime from "react/jsx-runtime";

const w = window as any;
let view: React.ReactNode, modal: React.ReactNode;
const root = createRoot(document.getElementById("root")!);
function render() {
  root.render(
    <>
      {view}
      {modal && <div className="shade">{modal}</div>}
    </>,
  );
}
function close() {
  modal = null;
  render();
}
const ui = {
  Router: {},
  DialogButton: ({ className, disabled, onClick, children }: any) => (
    <button className={className} disabled={disabled} onClick={onClick}>
      {children}
    </button>
  ),
  Focusable: ({ children, className }: any) => <div className={className}>{children}</div>,
  TextField: ({ value, placeholder, onChange }: any) => (
    <input value={value} onChange={onChange} placeholder={placeholder} />
  ),
  ConfirmModal: ({ strTitle, bAlertDialog, children, strOKButtonText, strCancelButtonText, onOK }: any) => (
    <div className="modal" role="dialog">
      <h3>{strTitle}</h3>
      {children}
      <div className="controls">
        {!bAlertDialog && <button onClick={close}>{strCancelButtonText}</button>}
        <button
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
  showModal: (el: React.ReactNode) => {
    modal = el;
    render();
    return { Close: close };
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
  _version: 2,
  toaster: { toast: () => {} },
  callable: (method: string) => async (appid = 0) => {
    if (method === "read_options") return w.diskOnly ?? null;
    const lsfgProfile = profileFor(appid, w.lsfgConfig);
    if (method === "install_dll" && w.failDownload) {
      return { ...status, lsfgProfile, ok: false, state: "error", message: "다운로드 실패" };
    }
    if (method === "install_dll") status.state = "installed";
    if (method === "remove_dll") status.state = "missing";
    return { ...status, lsfgProfile, message: status.state === "installed" ? "설치 완료" : "삭제 완료" };
  },
};
const catalog = [
  { appid: 3489700, display_name: "Stellar Blade™", rt_last_played: 33 },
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
  Apps: {
    RegisterForAppDetails(id: number, cb: any) {
      cb({ strLaunchOptions: w.options[id] || "", strShortcutLaunchOptions: w.options[id] || "" });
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
w.SP_JSX = JSXRuntime;
w.DFL = ui;
w.__DECKY_SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED_deckyLoaderAPIInit = { connect: () => api };
w.document.execCommand = () => {
  w.copied = document.activeElement?.value || "";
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
