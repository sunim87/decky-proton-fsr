// Run from the plugin root using node tests/opti-frame.mjs. This exercises
// the full setup checklist without an installation or a live Steam account.
import { build } from "esbuild";
import { chromium } from "playwright-core";
import { existsSync, readFileSync } from "node:fs";
import assert from "node:assert/strict";
const exe = [
  process.env.CHROME_PATH,
  "/usr/bin/chromium",
  "/usr/bin/google-chrome",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
].find((p) => p && existsSync(p));
const app = (
  await build({
    stdin: {
      contents:
        readFileSync("tests/preview.tsx", "utf8") +
        `
w.api = api;
w.installCalls = [];
w.checkCalls = [];
w.cancelCalls = [];
w.discards = [];
w.polled = [];
w.transfer = {};
w.deleted = [];
w.restored = [];
const fileReply = () => w.loseFileReply ? new Promise(resolve => {w.lateFileReply=resolve;}) : {ok:true};
w.latest = "10.0.1-pre1_20261229_1234abcd";
w.backups = [
  {name:"decky-before-v10-11.zip", revision:"rev-11", version:"0.9.5", size:65536},
  {name:"decky-before-v10-22.zip", revision:"rev-22", version:"10.0.1", size:32768}
];
const mockCall = api.callable;
api.callable = method => method === "switch_upscaler" ? () => new Promise(resolve => { w.switches.push(resolve); })
  : method === "record_launch_options"
  ? async (_path, value, _appid, expected) => { w.records=(w.records||0)+1; w.backup = {value, expected}; return {ok:true, recorded:true, value}; }
  : method === "get_game" ? async () => w.loseGame ? new Promise(resolve=>{w.releaseGame=resolve;}) : w.recoverableGame
  : method === "find_running_game" || method === "read_config" || method === "write_config" ? async (...args) => {
      if (!w.playReads) return mockCall(method)(...args);
      w.playReads.push(method);
      if (method === "find_running_game") return w.releaseRunning
        ? {found:true, appid:args[0], detail:{name:"Game", path:"/games/test",
            install:{installed:true, managed:true, version:"0.9.5", path:"/games/test", filename:"dxgi.dll", ini_present:true}}}
        : new Promise(resolve=>{w.releaseRunning=resolve;});
      if (method === "read_config") return w.releaseIni
        ? {ok:true, revision:"ini2", values:{}}
        : new Promise(resolve=>{w.releaseIni=resolve;});
      return {ok:false};
    }
  : method === "list_all_games" ? async () => w.loseList ? new Promise(resolve=>{w.releaseList=resolve;}) : mockCall(method)()
  : method === "get_optipatcher_status" ? async () => ({installed:false, managed:false})
  : method === "opti_release_status" ? async (target, game, check, owner, folders) => {
      w.checkCalls.push([target,game,check,owner,folders]);
      if (w.holdRead) {
        w.holdRead=false;
        return new Promise(resolve=>{w.releaseRead=resolve;});
      }
      if (w.transfer.busy || w.transfer.active_job) return {ok:true,...w.transfer};
      if (check && w.offline) return {ok:false, error:"Offline test"};
      const transfer = w.transfer.other_partial?.target === target ? {partial:w.transfer.other_partial} : w.transfer;
      return {ok:true, revision:"r1", setup_revision:target===game?"s1":"s-bin", backups:w.backups, free_bytes: 512 * 1024 ** 2, ...transfer, ...(check && {
        latest:w.latest, update_available: w.activeVersion !== w.latest, download_bytes: 73059242,
      })};
    }
  : method === "opti_discard_partial" ? async (...args) => {
      w.discards.push(args);
      if(args[2]!==w.transfer.partial.revision) return {ok:false,error:"Changed"};
      w.transfer={};
      return fileReply();
    }
  : method === "opti_download_status" ? async (id,cancel,owner) => {
      w.polled.push([id,cancel,owner]);
      if(w.losePoll && !cancel) {
        w.losePoll=false;
        return new Promise(()=>{});
      }
      if (cancel) {
        w.cancelCalls.push(id);
        if (w.loseCancel) {
          w.loseCancel=false;
          return new Promise(()=>{});
        }
        w.transfer={partial:{version:w.latest,received:2097152,total:4194304,revision:"partial-1"}};
        if (w.finishDownload) w.finishDownload({ok:false,error:"OptiScaler v10 다운로드를 취소했습니다."});
        w.finishDownload=null;
      }
      return {ok:true, stage:cancel?"cancelled":w.stage||"downloading", received:2097152,total:4194304,speed:1048576,resumed:w.resumed||0};
    }
  : method === "opti_restore_previous" ? async (...args) => {
      w.restored.push(args);
      return fileReply();
    }
  : method === "opti_delete_backup" ? async (...args) => {
      w.deleted.push(args);
      w.backups=w.backups.filter(b=>b.revision!==args[3]);
      return fileReply();
    }
  : method === "auto_install" || method === "install" ? async (...args) => {
      w.installCalls.push([method, ...args]);
      if(w.holdDownload) return new Promise(resolve=>{ w.finishDownload=resolve; });
      if(w.reinstalled) return w.reinstalled();
      if(args[7] && args[7]!==w.latest)
        return {ok:false, error:"최신 v10 빌드가 변경되었습니다. 업데이트를 다시 확인하세요."};
      return {ok:false, error:"Test install stopped"};
    }
  : method === "preview_config_change" ? async () => ({ok:true, revision:"r1", ini_revision:"ini1", recorded:w.original})
  : method === "uninstall" ? async (_dir,_remove,backup) => { w.retainedBackup = backup; return {ok:true}; }
  : method === "verify_install" ? async (...args) => !w.fsr4 ? mockCall(method)(...args) : ({ok:true, path:"/games/test", files:[], problems:[], complete:true,
      can_restore_sdk:true, sdk_revision:"sdk-"+w.fsr4.build, fsr4_build:{known:true,id:w.fsr4.build,label:w.fsr4.build},
      fsr4_choices:[{id:"cyboman-4.1.2l-exact-x",variant:"exact"},{id:"cyboman-4.1.2l-lossy-x",variant:"lossy"}],
      ffx_upscaler:{present:true,version:"4.1.1.2740",fsr4_capable:true}})
  : method === "set_fsr4_build" ? async (...args) => { w.fsr4.calls.push(args); w.fsr4.build=args[1]; return {ok:true}; }
  : method === "finish_launch_restore" ? async () => { ++w.cleanups; return {ok:true}; }
  : mockCall(method);
w.DFL.ButtonItem = ({children,disabled,onClick}) => <button disabled={disabled} onClick={onClick}>{children}</button>;
const Toggle = w.DFL.ToggleField;
w.DFL.ToggleField = props => <><Toggle {...props}/><div>{props.description}</div></>;
w.DFL.Field = ({children,label,description,onClick}) => <button onClick={onClick}>{label}{description}{children}</button>;
w.hold = () => {
  w.SteamClient.Apps.RegisterForAppDetails = (id, cb) => {
    w.respond = value => cb({strLaunchOptions:value});
    return {unregister(){}};
  };
};
w.hold();
void import("../src/opti/components/SetupChecklist").then(async ({SetupChecklist:Checklist}) => {
  const {useReleaseChoice} = await import("../src/opti/components/ReleasePicker");
  const {InstallPanel:Manual} = await import("../src/opti/components/InstallPanel");
  const SetupChecklist = props => <Checklist {...props} releaseChoice={useReleaseChoice(props.detail)}/>;
  const InstallPanel = props => <Manual {...props} releaseChoice={useReleaseChoice(props.detail)}/>;
  const detail = {name:"Game", path:"/games/test", target:"/games/test", install:{installed:false}, writable:true};
  const plan = {available:true, game:"Game", filename:"dxgi.dll", settings:[]};
  // GameDetail keeps one release choice while switching the installed view.
  const SharedSetup = ({manual}) => {
    const choice=useReleaseChoice(detail);
    const candidates=[{path:detail.path+"/Bin",relative:"Bin",executables:[],writable:true}];
    const props={detail:{...detail,candidates},appid:"3489700",releaseChoice:choice,onChanged:()=>{}};
    return manual ? <Manual {...props} wiki={{plan,loading:false}}/>
      : <Checklist {...props} plan={plan} running={false} onReloadPlan={()=>{}}/>;
  };
  w.showShared = manual => {view=<SharedSetup manual={manual}/>;render();};
  w.cleanups = 0;
  w.recoverableGame = {...detail,pending_launch:{target:detail.target,value:"%command% -backup"}};
  w.showRecovery = running => {
    view = <SetupChecklist key="recover" detail={w.recoverableGame} appid="3489700" plan={plan}
      running={running} onChanged={()=>{}}/>;
    render();
  };
  w.showManual = async (version="0.9.5", incomplete=false) => {
    w.activeVersion=version;
    const install = {installed:true, version, revision:"r1", path:detail.target, filename:plan.filename, backed_up:[], extra_proxies:[], managed:true,
      ...(incomplete && {installed:false,version:null,filename:null,incomplete_install:true,recorded_version:version,recorded_filename:"d3d12.dll"})};
    const candidates = [{path:detail.target, relative:".", executables:[], writable:true}];
    view = <InstallPanel detail={{...detail,install,candidates}} appid="3489700" wiki={{plan,loading:false}}
      onChanged={()=>{w.manualRefresh=(w.manualRefresh||0)+1;}}/>;
    render();
  };
  // A reinstall or version change that succeeds, and the game page reading it again.
  w.showReinstall = (record) => {
    let revision=1;
    const key = "reinstall"+(w.reinstalls=(w.reinstalls||0)+1);
    const show = () => {
      const install = {installed:true, version:"0.9.5", revision:"r"+revision, path:detail.target, filename:plan.filename,
        backed_up:[], extra_proxies:[], managed:true, launch_record:record===null ? {recorded:false,value:""} : {recorded:true,value:record}};
      const candidates = [{path:detail.target, relative:".", executables:[], writable:true}];
      view = <InstallPanel key={key} detail={{...detail,install,candidates}} appid="3489700" wiki={{plan,loading:false}}
        onChanged={async()=>{show();}}/>;
      render();
    };
    w.reinstalled = () => ({ok:true, version:"0.9.5", revision:"r"+ ++revision, filename:plan.filename});
    show();
  };
  w.showFolders = () => {
    const candidates = [".","Bin","ReadOnly"].map(relative=>({
      relative, path:relative==="."?detail.path:detail.path+"/"+relative,
      executables:[], writable:relative!=="ReadOnly"
    }));
    view=<InstallPanel key="folders" detail={{...detail,candidates,install:{installed:false,path:detail.target}}}
      appid="3489700" wiki={{plan,loading:false}} onChanged={()=>{}}/>;
    render();
  };
  w.showInstalled = (managed=true) => {
    const install = {installed:true, path:detail.target, filename:plan.filename, revision:"r1", backed_up:[], managed};
    view = <SetupChecklist key={String(managed)} detail={{...detail,install}} appid="3489700" plan={plan} running={false}
      onManual={()=>{w.wantedManual=true}} onChanged={()=>{w.changed=true}}/>;
    render();
  };
  w.showSetup = () => {
    view = <SetupChecklist detail={detail} appid="3489700" plan={plan} running={false}
      onChanged={()=>{}} onReloadPlan={()=>{}}/>;
    render();
  };
  w.showAntiCheat = (manual, running=false) => {
    const guarded={...detail,anticheat:[{name:"BattlEye",path:"Bin/BEClient_x64.dll"},
      {name:"HoYoKProtect",path:"games/ZenlessZoneZero Game/HoYoKProtect.sys"}],install:{installed:false,path:detail.target},
      candidates:[{path:detail.path,relative:".",executables:[],writable:true}]};
    const props={key:"guard"+manual,detail:guarded,appid:"3489700",running,onChanged:()=>{}};
    view = manual ? <InstallPanel {...props} wiki={{plan,loading:false}}/> : <SetupChecklist {...props} plan={plan} onReloadPlan={()=>{}}/>;
    render();
  };
  w.showFsr4 = async (anticheat) => {
    const {Fsr4Panel} = await import("../src/opti/components/Fsr4Panel");
    w.fsr4={build:"bundled",calls:[]};
    const shown="fsr4-"+(w.fsr4Shown=(w.fsr4Shown||0)+1);
    w.renderFsr4=locked=>{view=<Fsr4Panel key={shown} targetDir="/games/test" gameName="Game" sources={[]} gpu={undefined} locked={locked} anticheat={anticheat} onChanged={()=>{}}/>;render();};
    w.renderFsr4(false);
  };
  w.showUpscaler = async () => {
    const {BasicPanel} = await import("../src/opti/components/BasicPanel");
    const live = {attached:true,state:"ready",asi_installed:true,can_switch_upscaler:true,upscaler:"fsr22",backend_entries:1,live_keys:[]};
    w.switches=[];
    w.renderUpscaler=(upscaler,targetDir="/games/test")=>{
      view=targetDir && <BasicPanel values={{Upscalers:{Dx12Upscaler:upscaler}}} live={live} targetDir={targetDir} onApply={()=>{}}/>;
      render();
    };
    w.renderUpscaler("auto");
  };
  w.showQuestion = async () => {
    const {useConfirmation} = await import("../src/eclipse/controls");
    const {ConfirmModal} = DFL;
    w.accepted=0;
    const Question = ({subject}) => {
      const confirm=useConfirmation(subject);
      return <button onClick={()=>confirm((ok,cancel)=><ConfirmModal strTitle="질문" strOKButtonText="확인" strCancelButtonText="취소" onOK={ok} onCancel={cancel}/>,()=>{++w.accepted;})}>열기</button>;
    };
    w.renderQuestion=subject=>{view=<Question subject={subject}/>;render();};
  };
  w.showPending = async () => {
    const { QuickPanel } = await import("../src/opti/components/QuickPanel");
    w.mockPending=true;
    view=<QuickPanel selected={{id:4567,name:"Backup Game"}} runningGame={null}
      onOpenManager={(...args)=>{w.opened=args;}}/>;
    render();
  };
  w.showPlaying = async (key="initial") => {
    const { QuickPanel } = await import("../src/opti/components/QuickPanel");
    w.playReads=[];
    view=<QuickPanel key={key} runningGame={{appid:3489700,name:"Game",gameid:"3489700"}} onOpenManager={()=>{}}/>;
    render();
  };
  w.showDetail = async () => {
    const {GameDetail} = await import("../src/opti/components/GameDetail");
    view=<GameDetail gameName="Game" gamePath="/games/test" appid="3489700"
      runningGame={null} status={null} onBack={()=>{}}/>;
    render();
  };
  w.showSetup();
});
`,
      resolveDir: process.cwd() + "/tests",
      loader: "tsx",
    },
    jsx: "automatic",
    jsxImportSource: "react",
    bundle: true,
    write: false,
    format: "iife",
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [
      {
        name: "decky",
        setup(b) {
          b.onResolve({ filter: /^@decky\// }, ({ path }) => ({ path, namespace: "decky" }));
          b.onLoad({ filter: /.*/, namespace: "decky" }, ({ path }) => ({
            contents: path === "@decky/ui" ? "module.exports=window.DFL;" : "module.exports=window.api;",
          }));
        },
      },
    ],
  })
).outputFiles[0].text;
const confirmations = async (page) => {
  const btn = (name) => page.getByRole("button", { name, exact: true });
  const install = page.getByRole("button", { name: /^(OptiScaler 설치|설치: dxgi)/ });
  await page.waitForFunction(() => !!window.showFsr4);
  await page.evaluate(() => {
    window.SteamClient.Apps.RegisterForAppDetails = (_id, reply) => {
      queueMicrotask(() => reply({ strLaunchOptions: "%command%" }));
      return { unregister() {} };
    };
  });
  // Anti-cheat asks once more, and an old question cannot start an install.
  for (const manual of [false, true]) {
    const calls = () => page.evaluate(() => window.installCalls.length);
    const open = async () => {
      await page.evaluate(m => window.showAntiCheat(m), manual);
      await page.getByText("안티치트 파일 발견: BattlEye, HoYoKProtect").waitFor();
      await page.waitForTimeout(400); // the version and launch options load first
      await install.click();
      await page.getByText("안티치트가 있는 게임입니다").waitFor();
    };
    const before = await calls();
    await open();
    await btn("취소").click();
    assert.equal(await calls(), before);
    await open();
    await page.evaluate(m => window.showAntiCheat(m, true), manual);
    await btn("그래도 설치").click();
    assert.equal(await calls(), before);
    // It opens on Cancel, so pressing A or Enter again never installs.
    const focused = () => page.evaluate(() => document.activeElement?.textContent);
    for (const key of ["Enter", "Space", "Escape"]) {
      await open();
      assert.equal(await focused(), "취소");
      await page.keyboard.press(key);
      await page.getByRole("dialog").waitFor({ state: "detached" });
      await page.waitForTimeout(50);
      assert.equal(await calls(), before);
    }
    await open();
    await page.keyboard.press("Tab");
    assert.equal(await focused(), "그래도 설치");
    await page.keyboard.press("Enter");
    await page.getByText("Test install stopped").first().waitFor();
    assert.equal(await calls(), before + 1);
  }
  // The faster Lite builds show the same warning inside their own question.
  const lite = () => page.evaluate(() => window.fsr4.calls.length);
  for (const found of [[{ name: "HoYoKProtect", path: "HoYoKProtect.sys" }], undefined]) {
    await page.evaluate((a) => window.showFsr4(a), found);
    for (const name of ["화질 동일 빌드 적용", "속도 우선 빌드 적용"]) {
      await btn(name).click();
      assert.equal(await page.getByText("안티치트 파일 발견: HoYoKProtect").count(), found ? 1 : 0);
      assert.equal(await page.evaluate(() => document.activeElement?.textContent), found ? "취소" : "다운로드 및 적용");
      await page.keyboard.press(found ? "Enter" : "Escape");
      await page.getByRole("dialog").waitFor({ state: "detached" });
      await page.waitForTimeout(50);
      assert.equal(await lite(), 0);
    }
    if (!found) continue;
    await btn("화질 동일 빌드 적용").click();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await btn("기본 업스케일러 복원").waitFor();
    assert.equal(await lite(), 1);
    await btn("기본 업스케일러 복원").click(); // Nothing risky about going back.
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), "복원");
    await page.keyboard.press("Escape");
  }
  await page.evaluate(() => window.showFsr4());
  await btn("화질 동일 빌드 적용").click();
  await btn("취소").click();
  await btn("속도 우선 빌드 적용").click();
  // Starting the game withdraws the question instead of leaving a dead button.
  await page.evaluate(() => window.renderFsr4(true));
  await btn("다운로드 및 적용").waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => window.fsr4.calls.length), 0);
  await page.evaluate(() => window.renderFsr4(false));
  await btn("화질 동일 빌드 적용").click();
  await btn("다운로드 및 적용").click();
  assert.equal(await btn("현재 사용 중").isDisabled(), true);
  await btn("기본 업스케일러 복원").waitFor();
  assert.deepEqual(await page.evaluate(() => window.fsr4.calls), [["/games/test", "cyboman-4.1.2l-exact-x", "sdk-bundled", false]]);
  await page.close();
};
const launchQuestions = async (page) => {
  const btn = (name) => page.getByRole("button", { name, exact: true });
  const question = page.getByText("Steam 시작 옵션을 설정할까요?");
  await page.waitForFunction(() => !!window.showReinstall);
  await page.evaluate(() => {
    window.writes = [];
    window.options = {};
    // Steam answers once and then reports every change, which is what confirms a save.
    const listeners = new Set();
    const now = () => ({ strLaunchOptions: window.options[window.g_AccountID] ?? "%command%" });
    window.SteamClient.Apps.RegisterForAppDetails = (_id, reply) => {
      listeners.add(reply);
      queueMicrotask(() => listeners.has(reply) && reply(now()));
      return { unregister: () => listeners.delete(reply) };
    };
    window.SteamClient.Apps.SetAppLaunchOptions = (_id, value) => {
      window.writes.push([window.g_AccountID, value]);
      window.options[window.g_AccountID] = value;
      queueMicrotask(() => listeners.forEach((reply) => reply(now())));
    };
  });
  const state = () => page.evaluate(() => [window.writes.length, window.records || 0, window.installCalls.length]);
  const reinstall = async (account, options, record) => {
    await page.evaluate(([account, options, record]) => {
      window.g_AccountID = account;
      if (options !== undefined) window.options[account] = options;
      window.showReinstall(record);
    }, [account, options, record]);
    await page.waitForTimeout(400); // the version and launch options load first
    const before = await state();
    await page.getByRole("button", { name: "재설치: dxgi.dll", exact: true }).click();
    await page.waitForFunction((n) => window.installCalls.length === n, before[2] + 1);
    return before;
  };
  const silent = async () => {
    await page.waitForTimeout(600);
    assert.equal(await question.count(), 0);
  };
  // A real change still needs an answer, and keeps what the user had.
  const own = "~/.lsfg %command% -keep";
  let before = await reinstall(42, own, own);
  await question.waitFor();
  await btn("나중에").click();
  await silent();
  assert.deepEqual((await state()).slice(0, 2), before.slice(0, 2));
  await reinstall(42, undefined, own);
  await question.waitFor();
  await btn("자동으로 설정").click();
  await page.waitForFunction(() => window.writes.length === 1);
  const applied = await page.evaluate(() => window.options[42]);
  assert.match(applied, /dxgi=n,b/);
  assert.ok(applied.endsWith(own), applied);
  // Confirmed by Steam: no save is left open that would hide a later question.
  await page.waitForFunction(() => !Object.keys(localStorage).some((key) => key.endsWith(":saving")));
  await page.waitForTimeout(300);
  // Every later version change finds it in place.
  for (let i = 0; i < 2; i++) {
    before = await reinstall(42, undefined, own);
    await silent();
    assert.deepEqual((await state()).slice(0, 2), before.slice(0, 2));
  }
  // The answer of one account says nothing about another one.
  await reinstall(43, own, own);
  await question.waitFor();
  await btn("나중에").click();
  assert.equal(await page.evaluate(() => window.options[43]), own);
  // Set by hand before: no question and no Steam edit, but a backup, so that removing OptiScaler leaves it alone.
  const manual = applied.replace("-keep", "-mine");
  before = await reinstall(44, manual, null);
  await page.waitForFunction((n) => window.records === n, before[1] + 1);
  await silent();
  assert.equal(await page.evaluate(() => window.backup.value), manual);
  assert.equal((await state())[0], before[0]);
  // Changed by the user since: that is a change again.
  await reinstall(44, "%command% -mine", manual);
  await question.waitFor();
  await btn("나중에").click();
  assert.equal((await state())[0], before[0]);
  await page.close();
};
const staleChoices = async (page) => {
  const btn = (name) => page.getByRole("button", { name, exact: true });
  const count = (name) => page.evaluate((key) => window[key].length ?? window[key], name);
  await page.waitForFunction(() => !!window.showUpscaler);
  await page.evaluate(() => window.showUpscaler());
  const now = btn("다시 시작하지 않고 지금 전환");
  const pick = () => page.locator("select").first().selectOption("xess");
  // The offer needs the choice to be in the file, and goes when the write is undone.
  await pick();
  assert.equal(await now.count(), 0);
  await page.evaluate(() => window.renderUpscaler("xess"));
  await now.waitFor();
  await page.evaluate(() => window.renderUpscaler("auto"));
  await now.waitFor({ state: "detached" });
  // Two presses before a render are one request, and a late error stays with its game.
  await page.evaluate(() => window.renderUpscaler("xess"));
  await now.evaluate((button) => { button.click(); button.click(); });
  await btn("전환 중…").waitFor();
  assert.equal(await count("switches"), 1);
  await page.evaluate(() => window.renderUpscaler("xess", "/games/other"));
  await btn("전환 중…").waitFor({ state: "detached" });
  await page.evaluate(() => window.switches[0]({ ok: false, error: "late switch error" }));
  await page.waitForTimeout(50);
  assert.equal(await page.getByText("late switch error").count(), 0);
  assert.equal(await now.count(), 0);

  // Reading the same game again keeps a question open. Another revision closes it.
  await page.evaluate(() => window.showQuestion());
  const show = (revision) => page.evaluate((r) => window.renderQuestion({ appid: "1", revision: r }), revision);
  await show("a");
  await btn("열기").click();
  await show("a");
  await page.getByRole("dialog").waitFor();
  await show("b");
  await page.getByRole("dialog").waitFor({ state: "detached" });
  await btn("열기").click();
  await show("b");
  await btn("확인").click();
  assert.equal(await count("accepted"), 1);
  await page.close();
};
const browser = await chromium.launch({
  executablePath: exe,
  headless: true,
  args: ["--disable-background-networking"],
});
try {
  const errors = [];
  const openPage = async () => {
    const page = await browser.newPage({ locale: "ko-KR" });
    page.setDefaultTimeout(3500);
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/*", (r) =>
      new URL(r.request().url()).origin !== "http://localhost"
        ? r.abort()
        : r.fulfill({ contentType: "text/html", body: '<div id="root"></div>' }),
    );
    await page.goto("http://localhost/");
    await page.addScriptTag({ content: app });
    return page;
  };
  await Promise.all([confirmations(await openPage()), launchQuestions(await openPage()), staleChoices(await openPage())]);
  const page = await openPage();
  const btn = (name) => page.getByRole("button", { name, exact: true });
  const mako = btn("MAKO"),
    reload = btn("새로고침"),
    install = page.getByRole("button", { name: /^OptiScaler 설치/ });
  const ready = () => page.waitForFunction(() => !!window.respond);
  const finish = (value) =>
    page.evaluate((v) => {
      const cb = window.respond;
      window.respond = null;
      cb(v);
    }, value);
  const locked = async () => {
    await ready();
    await page.locator(".frameChecking").waitFor();
    assert.equal(await page.locator(".frameChecking button:disabled").count(), 3);
    assert.equal(await install.isDisabled(), true);
    assert.equal(await page.locator(".code").innerText(), "Steam 시작 옵션 확인 중…");
    await mako.evaluate((e) => e.click());
    assert.equal(await page.evaluate(() => localStorage.getItem("decky-fsr:v1:42:app:3489700:prefs")), null);
  };
  await locked();
  await finish("%command% -dx12");
  await page.locator(".code").filter({ hasText: "-dx12" }).waitFor();
  assert.ok(await mako.isEnabled());
  assert.ok(await install.isEnabled());
  const stable = btn("0.9.5 · 내장"), nightly = btn("v10 · 최신 개발판");
  assert.equal(await stable.getAttribute("aria-pressed"), "true");
  await install.click();
  await page.getByText("Test install stopped").waitFor();
  await nightly.click();
  await page.getByText(/공식 GitHub/).waitFor();
  assert.equal(await page.getByText("Test install stopped").count(), 0);
  assert.deepEqual(await page.evaluate(() => window.installCalls.map(call => call.slice(-5))), [["stable","","","42","s1"]]);
  assert.equal(await page.evaluate(() => window.checkCalls.some(call => call[2])), false);
  assert.equal(await page.evaluate(() => window.checkCalls.every(call => call[3] === "42")), true);
  await btn("업데이트 확인").click();
  await page.getByText("10.0.1-pre1_20261229_1234abcd", {exact:true}).waitFor();
  assert.equal(await page.evaluate(() => window.installCalls.length), 1);
  await page.evaluate(() => {window.holdDownload=true;});
  await install.click();
  await page.waitForFunction(() => window.installCalls.length === 2);
  await page.getByText("50% · 1.0 MiB/s").waitFor();
  await btn("다운로드 취소").click();
  await page.getByText("다운로드를 취소했습니다.",{exact:true}).waitFor();
  assert.equal(await page.getByText("OptiScaler v10 다운로드를 취소했습니다.",{exact:true}).count(),0);
  const jobId = await page.evaluate(() => window.cancelCalls[0]);
  assert.match(jobId,/^[a-f\d]{32}$/);
  assert.deepEqual(await page.evaluate(() => window.installCalls[1]),
    ["auto_install", "/games/test", "/games/test", "Game", ["test"], true, "nightly",jobId,"10.0.1-pre1_20261229_1234abcd","42","s1"]);
  await page.getByText("저장된 다운로드",{exact:true}).waitFor();
  assert.match(await install.innerText(), /이어받기 및 설치/);
  assert.deepEqual(await page.evaluate(() => window.polled.at(-1)), [jobId,true,"42"]);
  await page.evaluate(() => {window.holdDownload=false;window.transfer={};});
  await install.click();
  await page.getByText("Test install stopped").waitFor();
  assert.notEqual(await page.evaluate(() => window.installCalls[2].at(-4)), jobId);
  await stable.click();
  const toggle = page.getByRole("button", { name: /Steam 시작 옵션 설정/ });
  await toggle.click();
  await toggle.click();
  await locked();
  await finish("~/.lsfg %command%");
  await page.locator(".frameManaged").waitFor();
  await reload.click();
  await locked();
  await finish("~/.lsfg %command%");
  await page.locator(".frameManaged").waitFor();
  assert.match(await page.locator(".code").innerText(), /~\/\.lsfg %command%/);
  assert.ok(await install.isEnabled());
  await page.evaluate(() => delete window.SteamClient.Apps.RegisterForAppDetails);
  await reload.click();
  await page.getByText("Steam 시작 옵션을 확인할 수 없습니다.", { exact: true }).waitFor();
  assert.equal(await mako.count(), 0);
  assert.ok(await install.isDisabled());
  await page.evaluate(() => window.hold());
  await reload.click();
  await locked();
  await finish("");
  await page.locator(".code").filter({ hasText: "SteamDeck=0" }).waitFor();
  assert.ok(await mako.isEnabled());
  assert.ok(await install.isEnabled());
  await page.evaluate(() => (window.delayStatus = true));
  await reload.click();
  await ready();
  await finish("-new");
  await page.waitForFunction(() => !!window.resumeStatus);
  await page.locator(".code").filter({ hasText: "설치 상태 확인 중…" }).waitFor();
  assert.ok(await install.isDisabled());
  assert.equal(await mako.count(), 0);
  await page.evaluate(() => window.resumeStatus());
  await page.locator(".code").filter({ hasText: "-new" }).waitFor();
  await mako.click();
  await page.locator(".code").filter({ hasText: "mako-run" }).waitFor();
  assert.equal(
    await page.evaluate(() => JSON.parse(localStorage.getItem("decky-fsr:v1:42:app:3489700:prefs")).renderer),
    "mako",
  );

  // Manual setup must not apply a command that has never been shown.
  await page.evaluate(async () => {
    window.writes = [];
    window.SteamClient.Apps.SetAppLaunchOptions = (id, value) => window.writes.push(value);
    await window.showManual();
  });
  const apply = btn("시작 옵션 자동 설정");
  await ready();
  assert.ok(await apply.isDisabled());
  await finish("%command% -old");
  await page.getByText("%command% -old", { exact: true }).waitFor();
  await apply.click();
  await ready();
  await finish("~/.lsfg %command% -new");
  await ready();
  await finish("~/.lsfg %command% -new");
  await page.getByText("~/.lsfg %command% -new", { exact: true }).waitFor();
  await page.getByText(/SteamDeck=0 .*~\/\.lsfg %command% -new/).first().waitFor();
  await page.evaluate(async () => {
    delete window.SteamClient.Apps.RegisterForAppDetails;
    window.g_AccountID = 43;
    await window.showManual();
  });
  const retry = btn("시작 옵션 다시 읽기");
  await retry.waitFor();
  assert.equal(await page.getByText(/-new/).count(), 0);
  await page.evaluate(() => window.hold());
  await retry.click();
  await ready();
  assert.ok(await apply.isDisabled());
  const invalid = 'WINEDLLOVERRIDES="missing-value" %command%';
  const conflict = page.getByText(/기존 시작 옵션을 안전하게 병합할 수 없습니다/);
  await finish(invalid);
  await conflict.waitFor();
  await retry.click();
  await ready();
  await finish("%command% -account43");
  await page.getByText("%command% -account43", { exact: true }).waitFor();
  assert.ok(await apply.isEnabled());
  assert.deepEqual(await page.evaluate(() => window.writes), []);

  // The game can start during the final Steam read before backup cleanup.
  await page.evaluate(() => window.showRecovery(false));
  await ready();
  await finish("%command% -existing");
  const keep = btn("현재 옵션 유지");
  await keep.click();
  await ready();
  await finish("%command% -existing");
  await btn("백업만 삭제").click();
  await ready();
  await page.evaluate(() => window.flushSync(() => window.showRecovery(true)));
  await page.evaluate(() => window.flushSync(() => window.showRecovery(false)));
  await finish("%command% -existing");
  await keep.and(page.locator(":enabled")).waitFor();
  assert.equal(await page.evaluate(() => window.cleanups), 0);
  // A fresh confirmation without intervening changes should still work.
  await keep.click();
  await ready();
  await finish("%command% -existing");
  await btn("백업만 삭제").click();
  await ready();
  await finish("%command% -existing");
  await ready();
  await finish("%command% -existing");
  await keep.and(page.locator(":enabled")).waitFor();
  assert.equal(await page.evaluate(() => window.cleanups), 1);

  // The backup is ours even when the original DLL was installed by hand.
  await page.evaluate(() => {
    window.original = "~/.lsfg %command% -keep";
    window.now = 'WINEDLLOVERRIDES="dxgi=n,b" ' + window.original;
    window.cleanups = 0;
    window.SteamClient.Apps.RegisterForAppDetails = (_id, cb) => {
      cb({strLaunchOptions:window.now});
      return {unregister(){}};
    };
    window.SteamClient.Apps.SetAppLaunchOptions = () => false;
    window.showInstalled(false);
  });
  const removeExternal = async () => {
    await btn("제거").click();
    const preview = page.getByRole("dialog").getByText("제거 후 시작 옵션",{exact:true}).locator("..");
    await preview.getByText("~/.lsfg %command% -keep",{exact:true}).waitFor();
    await page.getByRole("dialog").getByRole("button", {name:"제거",exact:true}).click();
    await page.waitForFunction(() => window.changed, null, {timeout:7000});
  };
  await removeExternal();
  assert.deepEqual(await page.evaluate(() => [window.retainedBackup, window.cleanups]), ["~/.lsfg %command% -keep", 0]);
  await page.evaluate(() => {
    window.changed = false;
    window.SteamClient.Apps.SetAppLaunchOptions = (_id,value) => {window.now=value};
  });
  await removeExternal();
  assert.deepEqual(await page.evaluate(() => [window.now, window.retainedBackup, window.cleanups]),
    ["~/.lsfg %command% -keep", "~/.lsfg %command% -keep", 1]);

  // Legacy installs have no layer record to catch a stale toggle. A changed
  // command must refresh only, in either direction.
  const original = 'SteamDeck=0 WINEDLLOVERRIDES="dxgi=n,b" %command% -dx12';
  const external = 'SteamDeck=0 WINEDLLOVERRIDES="dxgi=n,b;d3d11=n,b" %command% -another';
  await page.evaluate(() => {
    window.hold();
    window.SteamClient.Apps.SetAppLaunchOptions = (id, value) => window.writes.push(value);
    window.g_AccountID = 42;
    window.showInstalled();
  });
  await ready();
  await finish(invalid);
  await conflict.waitFor();
  assert.equal(await page.getByRole("button", { name: /시작 옵션 미설정/ }).count(), 0);
  await page.getByRole("button", { name: /Steam 시작 옵션.*다시 확인/ }).click();
  await ready();
  await finish(original);
  const toggleInstalled = page.getByRole("button", { name: /시작 옵션 설정 완료/ });
  await toggleInstalled.click();
  await ready();
  await finish(external);
  await ready();
  await finish(external);
  await toggleInstalled.waitFor();
  assert.deepEqual(await page.evaluate(() => window.writes), []);
  await toggleInstalled.click();
  await ready();
  await finish("%command% -dx12");
  await ready();
  await finish("%command% -dx12");
  const toggleMissing = page.getByRole("button", { name: /시작 옵션 미설정/ });
  // A Steam properties edit can arrive after the toggle check, during backup.
  await toggleMissing.click();
  await ready();
  await finish("%command% -dx12");
  await ready();
  assert.deepEqual(await page.evaluate(() => window.backup), {
    value:"%command% -dx12", expected:{filename:"dxgi.dll", revision:"r1"},
  });
  await finish("~/.lsfg %command% -changed-during-backup");
  await ready();
  await finish("~/.lsfg %command% -changed-during-backup");
  await page.getByText(/SteamDeck=0 .*~\/\.lsfg %command% -changed-during-backup/).first().waitFor();
  assert.deepEqual(await page.evaluate(() => window.writes), []);
  await toggleMissing.click();
  await ready();
  await finish(external);
  await ready();
  await finish(external);
  await toggleInstalled.waitFor();
  assert.deepEqual(await page.evaluate(() => window.writes), []);

  // With an unchanged command, only dxgi should be removed.
  await toggleInstalled.click();
  await ready();
  await finish(external);
  await ready();
  await finish(external);
  await page.waitForFunction(() => window.writes.length > 0);
  assert.deepEqual(await page.evaluate(() => window.writes), [
    'SteamDeck=0 WINEDLLOVERRIDES="d3d11=n,b" %command% -another',
  ]);
  await page.evaluate(() => window.showManual("10.0.1-pre1_20261228_43c528c9"));
  assert.equal(await nightly.getAttribute("aria-pressed"), "true");
  await page.getByText(/공식 GitHub/).waitFor();
  await page.getByText("10.0.1-pre1_20261228_43c528c9", {exact:true}).waitFor();
  await page.getByText("2026-12-28", {exact:true}).waitFor();
  await btn("업데이트 확인").click();
  await page.getByText("업데이트 가능", {exact:true}).waitFor();
  // GitHub replaced the build between the check and the download. The
  // next action must fetch metadata only, not replay the rejected pin.
  const changedBuild = await page.evaluate(()=>{
    window.latest="10.0.1-pre1_20261230_87654321";
    return window.installCalls.length;
  });
  await page.getByRole("button", {name:/^업데이트 · dxgi.dll/}).click();
  await page.getByText(/최신 v10 빌드가 변경되었습니다/).waitFor();
  await page.getByText("10.0.1-pre1_20261229_1234abcd",{exact:true}).waitFor({state:"hidden"});
  await page.evaluate(()=>{window.offline=true;});
  await btn("다시 확인").click();
  await page.getByText("Offline test",{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>window.installCalls.length),changedBuild+1);
  // A check racing a second installation can return only a busy flag.
  // Once free, it must still require a real metadata check.
  await page.evaluate(()=>{window.offline=false;window.transfer={busy:true};});
  await btn("다시 확인").click();
  await page.getByText(/이 게임에서 다른 작업이 진행 중/).waitFor();
  await page.evaluate(()=>{window.transfer={};});
  await btn("상태 다시 확인").click();
  await page.getByText(/최신 v10 빌드가 변경되었습니다/).waitFor();
  await btn("다시 확인").click();
  await page.getByText("10.0.1-pre1_20261230_87654321",{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>window.installCalls.length),changedBuild+1);
  assert.equal(await page.getByText(/최신 v10 빌드가 변경되었습니다/).count(),0);
  await page.getByRole("button", {name:/^업데이트 · dxgi.dll/}).click();
  await page.getByText("Test install stopped").waitFor();
  assert.equal(await page.evaluate(()=>window.installCalls.at(-1).at(-3)),"10.0.1-pre1_20261230_87654321");
  assert.deepEqual(await page.evaluate(() => window.installCalls.at(-1).slice(0,-4)),
    ["install", "/games/test", "dxgi.dll", true, false, "/games/test", "nightly"]);
  assert.deepEqual(await page.evaluate(() => window.installCalls.at(-1).slice(-2)),["42","s1"]);
  await page.getByRole("button", {name:/^버전 전환 백업/}).click();
  await btn("백업 삭제").first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText("decky-before-v10-11.zip", {exact:false}).waitFor();
  await dialog.getByRole("button", {name:"취소"}).click();
  assert.deepEqual(await page.evaluate(() => window.deleted), []);
  await btn("백업 삭제").last().click();
  await dialog.getByRole("button", {name:"백업 삭제"}).click();
  await page.getByText("decky-before-v10-22.zip", {exact:true}).waitFor({state:"hidden"});
  assert.deepEqual(await page.evaluate(() => window.deleted), [["/games/test","/games/test","decky-before-v10-22.zip","rev-22"]]);
  await page.getByText("업데이트 가능", {exact:true}).waitFor();
  await page.evaluate(() => { window.offline=true; });
  await btn("다시 확인").click();
  await page.getByText("Offline test", {exact:true}).waitFor();
  await page.getByText("decky-before-v10-11.zip", {exact:true}).waitFor();
  assert.equal(await page.getByText("업데이트 가능", {exact:true}).count(), 0);
  await page.evaluate(() => { window.offline=false; });
  await stable.click();
  await page.getByRole("button", {name:/^버전 전환 · dxgi.dll/}).click();
  await dialog.getByText("현재 설치",{exact:true}).locator("..").getByText("10.0.1-pre1_20261228_43c528c9",{exact:true}).waitFor();
  await dialog.getByText("설치 예정",{exact:true}).locator("..").getByText("0.9.5",{exact:true}).waitFor();
  await dialog.getByText("호환 항목만 유지",{exact:true}).waitFor();
  await dialog.getByRole("button", {name:"버전 전환"}).click();
  await page.getByText("Test install stopped").waitFor();
  assert.deepEqual(await page.evaluate(() => window.installCalls.at(-1).slice(-5)),["stable","","","42","s1"]);
  await page.evaluate(() => window.showManual(window.latest));
  await page.getByText(/공식 GitHub/).waitFor();
  await btn("업데이트 확인").click();
  await page.getByText(/현재 최신 빌드입니다/).waitFor();
  await page.getByRole("button", {name:/^재설치: dxgi.dll/}).click();
  await page.getByText("Test install stopped").waitFor();
  await page.evaluate(() => window.showManual("10.0.43",true));
  await page.getByText(/설치 기록의 DLL/).waitFor();
  await page.getByText("이전 설치",{exact:true}).locator("..").getByText("10.0.43",{exact:true}).waitFor();
  assert.equal(await page.getByText("현재 설치",{exact:true}).count(),0);
  assert.equal(await nightly.getAttribute("aria-pressed"), "true");
  await page.getByRole("button", {name:/^재설치: d3d12.dll/}).waitFor();
  const previous = await page.evaluate(() => [window.writes.length,window.installCalls.length]);
  await page.evaluate(() => {
    window.transfer={active_job:"reattach123",active_target:"/games/test/sub"};
    window.stage="downloading";
    window.resumed=1048576;
    window.losePoll=true;
    window.showManual("0.9.5");
  });
  await page.getByText(/기존 다운로드에 다시 연결했습니다/).waitFor();
  await page.getByText("이어서 받은 용량").waitFor({timeout:6700});
  assert.equal(await stable.isDisabled(),true);
  assert.equal(await nightly.getAttribute("aria-pressed"),"true");
  // A missed cancel reply must not freeze polling or automatically retry.
  await page.evaluate(()=>{window.loseCancel=true;});
  await btn("다운로드 취소").click();
  await btn("취소 요청 중…").waitFor();
  await page.evaluate(()=>{window.stage="verifying";});
  await page.getByText("파일 검증 중…",{exact:true}).waitFor({timeout:2000});
  await btn("다운로드 취소").waitFor({timeout:5200});
  assert.deepEqual(await page.evaluate(()=>window.cancelCalls),[jobId,"reattach123"]);
  await page.evaluate(()=>{window.stage="downloading";});
  await page.evaluate(() => {window.changed=false;window.showInstalled();});
  await btn("다운로드 취소").waitFor();
  assert.deepEqual(await page.evaluate(() => window.polled.at(-1)),["reattach123",false,"42"]);
  await page.evaluate(() => {window.stage="done";window.transfer={};});
  await page.getByText(/위키 설정과 Steam 시작 옵션도 확인하세요/).waitFor();
  await page.waitForFunction(()=>window.changed===true);
  assert.deepEqual(await page.evaluate(() => [window.writes.length,window.installCalls.length]),previous);
  await page.evaluate(() => {
    window.transfer={busy:true};window.showManual(window.latest);
  });
  await page.getByText(/이 게임에서 다른 작업이 진행 중/).waitFor();
  assert.equal(await btn("다운로드 취소").count(),0);
  assert.equal(await stable.isDisabled(),true);
  await page.evaluate(() => {
    window.transfer={partial:{version:window.latest,received:4194304,total:4194304,revision:"ready-1"}};
  });
  await btn("상태 다시 확인").click();
  await page.getByRole("button",{name:/^저장된 파일로 설치/}).waitFor();
  await btn("다운로드 초기화").click();
  await dialog.getByRole("button",{name:"취소"}).click();
  assert.deepEqual(await page.evaluate(()=>window.discards),[]);
  await btn("다운로드 초기화").click();
  await dialog.getByRole("button",{name:"다운로드 초기화"}).click();
  await btn("다운로드 초기화").waitFor({state:"hidden"});
  assert.deepEqual(await page.evaluate(()=>window.discards),[["/games/test","/games/test","ready-1","42"]]);
  await page.evaluate(() => {
    window.transfer={cache_free_bytes:0,partial:{version:"10.0.1-pre1_20261215_1234abcd",received:2097152,total:4194304,revision:"old-1"}};
    window.showManual("10.0.1-pre1_20261228_43c528c9");
  });
  await page.getByRole("button",{name:/^이어받기 및 설치/}).waitFor();
  await page.getByText("게임 드라이브 여유 공간",{exact:true}).waitFor();
  await page.getByText("임시 저장소 여유 공간",{exact:true}).waitFor();
  assert.equal(await page.getByText("사용 가능한 공간",{exact:true}).count(),0);
  await btn("업데이트 확인").click();
  await page.getByText(/처음부터 다운로드합니다/).waitFor();
  await page.getByRole("button",{name:/^업데이트 · dxgi.dll/}).waitFor();
  await page.evaluate(() => window.showInstalled());
  await page.getByText("저장된 다운로드",{exact:true}).waitFor();
  await btn("버전 변경 · 재설치").click();
  assert.ok(await page.evaluate(()=>window.wantedManual));
  await page.evaluate(() => {
    window.transfer={other_partial:{target:"/games/test/Bin",version:window.latest,received:1048576,total:4194304,revision:"saved-bin"}};
    window.showFolders();
  });
  const restoreLocation=btn("저장된 폴더 선택");
  await restoreLocation.waitFor();
  assert.deepEqual(await page.evaluate(()=>window.checkCalls.at(-1)),["/games/test","/games/test",false,"42",["/games/test","/games/test/Bin"]]);
  await restoreLocation.click();
  await page.getByRole("button",{name:/^이어받기 및 설치/}).waitFor();
  assert.equal(await page.evaluate(()=>window.checkCalls.at(-1)[0]),"/games/test/Bin");
  assert.equal(await nightly.getAttribute("aria-pressed"),"true");
  // A suspended prompt must not delete a file after the UI returns.
  await btn("다운로드 초기화").click();
  await dialog.getByText("저장된 다운로드를 삭제할까요?").waitFor();
  await page.evaluate(()=>{
    window.holdRead=true;
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.waitForFunction(()=>!!window.releaseRead);
  await dialog.getByRole("button",{name:"다운로드 초기화"}).click();
  assert.equal(await page.evaluate(()=>window.discards.length),1);
  // The previous folder's late local read must never enable a stale cancel button.
  await page.getByRole("combobox",{name:/설치 위치/}).selectOption("/games/test");
  await restoreLocation.waitFor();
  await page.evaluate(()=>window.releaseRead({ok:true,active_job:"wrong-folder-job"}));
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.equal(await page.evaluate(()=>window.polled.some(([id])=>id==="wrong-folder-job")),false);
  assert.equal(await btn("다운로드 취소").count(),0);
  assert.deepEqual(await page.evaluate(() => [window.writes.length,window.installCalls.length]),previous);
  // A separate panel can install a different version in a candidate after
  // this game was opened. Never replace it as if the folder were empty.
  await page.evaluate(()=>{window.transfer={installed:window.latest,revision:"other-2"};});
  const folder=page.getByRole("combobox",{name:/설치 위치/});
  await folder.selectOption("/games/test/Bin");
  await btn("게임 정보 다시 읽기").waitFor();
  assert.equal(await page.getByRole("button",{name:/^설치: dxgi.dll/}).isDisabled(),true);
  await page.evaluate(()=>{window.transfer={};});
  await folder.selectOption("/games/test");
  await btn("게임 정보 다시 읽기").waitFor({state:"hidden"});
  assert.equal(await stable.isEnabled(),true);
  // Older and unmanaged copies may have no version at all. Detect them
  // both in another candidate and in the original target on refresh.
  await page.evaluate(()=>{window.transfer={has_install:true,installed:null};});
  await folder.selectOption("/games/test/Bin");
  await btn("게임 정보 다시 읽기").waitFor();
  await page.evaluate(()=>{window.transfer={has_install:false,installed:null};});
  await folder.selectOption("/games/test");
  await btn("게임 정보 다시 읽기").waitFor({state:"hidden"});
  await page.evaluate(()=>{
    window.transfer={has_install:true,installed:null};
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await btn("게임 정보 다시 읽기").waitFor();
  assert.equal(await page.getByRole("button",{name:/^설치: dxgi.dll/}).isDisabled(),true);
  // A terminal backend result must release the originating panel even if the
  // original RPC never replies. A late success cannot replay target/Steam writes.
  await page.evaluate(()=>{
    window.transfer={};
    window.manualRefresh=0;
    window.holdDownload=true;
    window.stage="done";
    window.showManual(window.latest);
  });
  const reinstall = page.getByRole("button",{name:/^재설치: dxgi.dll/});
  await reinstall.click();
  await page.getByText(/파일 설치를 확인했습니다/).waitFor({timeout:4200});
  await reinstall.waitFor();
  assert.equal(await page.evaluate(()=>window.manualRefresh),1);
  await page.evaluate(()=>{window.finishDownload({ok:true});window.holdDownload=false;});
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.equal(await page.evaluate(()=>window.manualRefresh),1);
  assert.deepEqual(await page.evaluate(()=>[window.writes.length,window.installCalls.length]),[previous[0],previous[1]+1]);
  // A second panel already switched the actual installation, so this stale
  // snapshot must not offer the old build for an unconfirmed reinstall.
  await page.evaluate(()=>{
    window.transfer={installed:window.latest};
    window.showManual("0.9.5");
  });
  await btn("게임 정보 다시 읽기").waitFor();
  assert.equal(await reinstall.isDisabled(),true);
  await btn("게임 정보 다시 읽기").click();
  await page.waitForFunction(()=>window.manualRefresh===2);
  await page.evaluate(()=>{
    window.transfer={installed:window.latest,revision:"r2"};
    window.showManual(window.latest);
  });
  await btn("게임 정보 다시 읽기").waitFor();
  assert.equal(await reinstall.isDisabled(),true);
  assert.equal(await page.evaluate(()=>window.installCalls.length),previous[1]+1);
  // Idle before registration is normal. Once known, a missing job after a
  // backend restart must trigger a reread without resubmitting the install.
  await page.evaluate(()=>{
    window.transfer={};
    window.holdDownload=true;
    window.stage="idle";
    window.showManual("10.0.1-pre1_20261225_6543abcd");
  });
  await reinstall.click();
  await page.getByText("다운로드 준비 중…",{exact:true}).waitFor();
  await page.evaluate(()=>{window.stage="downloading";});
  await btn("다운로드 취소").waitFor();
  await page.evaluate(()=>{window.stage="idle";});
  await page.getByText("설치 상태를 다시 확인하세요.",{exact:true}).waitFor({timeout:4500});
  await reinstall.waitFor();
  assert.equal(await page.evaluate(()=>window.manualRefresh),3);
  assert.deepEqual(await page.evaluate(()=>[window.writes.length,window.installCalls.length]),[previous[0],previous[1]+2]);
  // Closing the auto installer invalidates the original Steam decision.
  // Reopening the manual view can observe the transfer, never replay it.
  await page.evaluate(()=>{
    window.stage="downloading";
    window.SteamClient.Apps.RegisterForAppDetails=(_id,cb)=>{
      cb({strLaunchOptions:"%command% -keep"});
      return {unregister(){}};
    };
    window.showSetup();
  });
  await nightly.click();
  await install.click();
  await page.waitForFunction(()=>window.installCalls.at(-1)[0]==="auto_install");
  await page.evaluate(()=>{
    window.transfer={active_job:window.installCalls.at(-1).at(-4)};
    window.showManual(window.latest);
  });
  await page.getByText(/기존 다운로드에 다시 연결했습니다/).waitFor();
  await page.evaluate(()=>{
    window.transfer={};
    window.stage="done";
    window.finishDownload({ok:true,install:{revision:"r2",version:window.latest}});
  });
  await page.getByText(/위키 설정과 Steam 시작 옵션도 확인하세요/).waitFor();
  await page.waitForFunction(()=>window.manualRefresh===4);
  assert.deepEqual(await page.evaluate(()=>[window.writes.length,window.installCalls.length]),[previous[0],previous[1]+3]);
  // The release decision belongs to this game, not the automatic or manual
  // view. Changing views must not erase the pin or skip a required check.
  await page.evaluate(()=>{
    window.holdDownload=false;
    window.stage="downloading";
    window.showShared(false);
  });
  await nightly.click();
  await btn("업데이트 확인").click();
  const approved=await page.evaluate(()=>window.latest);
  await page.getByText(approved,{exact:true}).waitFor();
  const queries=await page.evaluate(()=>{
    window.latest="10.0.1-pre1_20261231_22222222";
    window.showShared(true);
    return window.checkCalls.filter(row=>row[2]).length;
  });
  await folder.selectOption("/games/test/Bin");
  await page.getByRole("button",{name:/^설치: dxgi.dll/}).click();
  assert.deepEqual(await page.evaluate(()=>[window.installCalls.at(-1)[1],window.installCalls.at(-1).at(-1)]),["/games/test/Bin","s-bin"]);
  assert.equal(await page.evaluate(()=>window.installCalls.at(-1).at(-3)),approved);
  await page.getByText(/최신 v10 빌드가 변경되었습니다/).waitFor();
  await page.evaluate(()=>window.showShared(false));
  await page.locator(".optiSubmit").filter({hasText:"다시 확인"}).click();
  await page.getByText("10.0.1-pre1_20261231_22222222",{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>window.checkCalls.filter(row=>row[2]).length),queries+1);
  assert.equal(await page.evaluate(()=>window.installCalls.length),previous[1]+4);
  await page.evaluate(()=>{window.g_AccountID=43;window.showShared(true);});
  await nightly.click();
  assert.equal(await page.getByText("10.0.1-pre1_20261231_22222222",{exact:true}).count(),0);
  // Registration never became visible. Read back once, ignoring the old
  // installation reply and never asking Steam to write launch options.
  const initial=await page.evaluate(()=>{
    window.g_AccountID=42;
    window.transfer={};window.holdDownload=true;window.stage="idle";
    window.showManual(window.latest);
    return [window.installCalls.length,window.writes.length,window.manualRefresh];
  });
  await reinstall.click();
  await btn("작업 상태 다시 확인").click({timeout:11000});
  await page.getByText("설치 상태를 다시 확인하세요.",{exact:true}).waitFor();
  await page.evaluate(()=>window.finishDownload({ok:true}));
  await page.waitForFunction(()=>[...document.querySelectorAll("button:enabled")].some(n=>n.innerText.startsWith("재설치:")));
  assert.deepEqual(await page.evaluate(()=>[window.installCalls.length,window.writes.length,window.manualRefresh]),
    [initial[0]+1,initial[1],initial[2]+1]);
  // A saved v10 slot is independent of channel-switch archives and Steam writes.
  await page.evaluate(()=>{
    window.holdDownload=false;
    window.transfer={previous_owned:true};
    window.backups.push({name:"decky-previous-v10.zip",version:"10.0.1-pre1_20261221_2345abcd",
      size:2097152,revision:"prev-1",previous:true});
    window.showManual("10.0.1-pre1_20261225_6543abcd");
  });
  await page.getByText("2.0 MiB",{exact:true}).waitFor();
  await btn("업데이트 전 v10 빌드 보관").click();
  await reinstall.click();
  await page.getByText("Test install stopped").waitFor();
  assert.deepEqual(await page.evaluate(()=>window.installCalls.at(-1).slice(-2)), ["s1","prev-1"]);
  await btn("빌드 복구").click();
  await dialog.getByRole("button",{name:"취소"}).click();
  assert.deepEqual(await page.evaluate(()=>window.restored),[]);
  await btn("빌드 복구").click();
  await dialog.getByRole("button",{name:"빌드 복구"}).click();
  await page.waitForFunction(()=>window.restored.length===1);
  assert.deepEqual(await page.evaluate(()=>window.restored[0]),["/games/test","/games/test","prev-1","r1"]);
  assert.equal(await page.evaluate(()=>window.writes.length),initial[1]);
  await page.clock.install();
  // A collision protects the slot only. A normal update must not inherit a previous opt-in.
  await page.evaluate(()=>{
    window.transfer={previous_blocked:true};
    window.showManual("10.0.1-pre1_20261226_6543abcd");
  });
  await page.getByText(/이전 빌드를 보관하지 않고/).waitFor();
  assert.equal(await btn("업데이트 전 v10 빌드 보관").count(),0);
  assert.equal(await btn("빌드 복구").count(),0);
  assert.equal(await btn("백업 삭제").count(),0);
  await reinstall.click();
  await page.getByText("Test install stopped").waitFor();
  assert.equal(await page.evaluate(()=>window.installCalls.at(-1).at(-1)),"s1");
  // Drop all three acknowledgements after dispatch. A late success must not
  // send a second mutation or override the current folder's readback.
  const beforeFiles=await page.evaluate(()=>{
    window.loseFileReply=true;
    window.testToasts=[];
    window.transfer={previous_owned:true};
    window.showManual("10.0.1-pre1_20261227_6543abcd");
    return [window.manualRefresh,window.installCalls.length];
  });
  const dropReply=async (label,state) => {
    await page.evaluate(()=>window.lateFileReply=null);
    await btn(label).click();
    await dialog.getByRole("button",{name:label,exact:true}).click();
    await page.waitForFunction(()=>!!window.lateFileReply);
    const checks=await page.evaluate(state=>{
      if (state) window.transfer=state;
      return window.checkCalls.length;
    },state);
    await page.clock.fastForward(15100);
    await page.getByText(/작업 응답을 받지 못했습니다/).waitFor();
    await page.waitForFunction(n=>window.checkCalls.length>n,checks);
    assert.equal(await page.evaluate(()=>window.checkCalls.at(-1)[2]),false);
    await page.evaluate(()=>window.lateFileReply({ok:true}));
  };
  await dropReply("빌드 복구",{installed:"10.0.1-pre1_20261221_2345abcd",has_install:true,revision:"r2",previous_owned:true});
  await page.waitForFunction(n=>window.manualRefresh===n+1,beforeFiles[0]);
  await page.evaluate(()=>{
    window.transfer={previous_owned:true};
    window.showManual("10.0.1-pre1_20261221_2345abcd");
  });
  await dropReply("백업 삭제",{busy:true});
  await page.getByText(/이 게임에서 다른 작업이 진행 중/).waitFor();
  await page.evaluate(()=>window.transfer={partial:{version:window.latest,received:1024,total:2048,revision:"file-3"}});
  await btn("상태 다시 확인").click();
  await dropReply("다운로드 초기화");
  await btn("다운로드 초기화").waitFor({state:"hidden"});
  await btn("상태 다시 확인").click();
  await page.waitForFunction(()=>[...document.querySelectorAll("button:enabled")].some(n=>n.innerText.startsWith("재설치:")));
  assert.deepEqual(await page.evaluate(()=>[window.restored.length,window.deleted.length,window.discards.length,
    window.installCalls.length,window.writes.length,window.testToasts]),[2,2,2,beforeFiles[1],initial[1],[]]);
  await page.evaluate(()=>{window.loseFileReply=false;delete window.testToasts;});
  console.log("Protected previous slot and read-only recovery after lost restore, backup delete and partial reset replies passed.");
  await page.evaluate(()=>{window.loseList=true;return window.showPending();});
  await page.waitForFunction(()=>!!window.releaseList);
  await page.clock.fastForward(30100);
  await page.getByText("게임 목록을 갱신하지 못했습니다").waitFor();
  await page.evaluate(()=>window.loseList=false);
  await btn("새로고침").click();
  const pending=page.locator('[data-game-path="/games/Backup"]');
  await pending.getByText(/시작 옵션 복구 대기/).first().waitFor();
  assert.doesNotMatch(await pending.innerText(),/미설치/);
  await page.locator("button.game").filter({hasText:"시작 옵션 복구 대기"}).click();
  assert.deepEqual(await page.evaluate(()=>window.opened),["/games/Backup","Backup Game","4567"]);
  await btn("보기").click();
  await page.getByRole("button",{name:/점검 필요.*1/}).click();
  assert.equal(await page.locator("[data-game-path]").count(),1);
  await page.getByRole("button",{name:/미설치.*1/}).click();
  assert.equal(await pending.count(),0);
  await page.evaluate(()=>{window.loseGame=true;return window.showDetail();});
  await page.waitForFunction(()=>!!window.releaseGame);
  await page.clock.fastForward(8100);
  await btn("게임 정보 다시 읽기").waitFor();
  await page.evaluate(()=>{
    window.loseGame=false;
    window.recoverableGame={...window.recoverableGame, pending_launch:null,
      install:{installed:false, path:"/games/test", incomplete_install:true, proxy_changed:true,
        recorded_filename:"dxgi.dll", recorded_version:"0.9.5"}};
  });
  await btn("게임 정보 다시 읽기").click();
  await page.getByText("DLL 변경 감지").waitFor();
  await page.evaluate(()=>window.releaseGame({install:{installed:true}}));
  await page.getByText("/games/test/dxgi.dll").waitFor();
  // A rollback that was refused stays visible until the files are right again.
  const refused="중단된 작업의 저장 파일이 변경되어 복구하지 않았습니다. dxgi.dll · 복구 폴더 /games/test/.decky-aaaaaaaa";
  assert.equal(await page.getByText("중단된 작업 복구 필요").count(),0);
  await page.evaluate((text)=>{window.recoverableGame={...window.recoverableGame,recovery_error:text};},refused);
  await btn("게임 정보 다시 읽기").click();
  await page.getByText("중단된 작업 복구 필요").waitFor();
  await page.getByText(refused).waitFor();
  await page.evaluate(()=>{window.recoverableGame={...window.recoverableGame,recovery_error:null};});
  await btn("게임 정보 다시 읽기").first().click();
  await page.getByText("중단된 작업 복구 필요").waitFor({state:"detached"});
  assert.equal(await page.locator(".optiSubmit").count(),0);
  // A lost lookup and a lost INI read must both allow a manual retry.
  const writesBefore = await page.evaluate(()=>window.writes.length);
  await page.evaluate(()=>window.showPlaying());
  await page.waitForFunction(()=>!!window.releaseRunning);
  await page.clock.fastForward(8100);
  await btn("다시 시도").press("Enter");
  await page.waitForFunction(()=>!!window.releaseIni);
  assert.equal(await page.locator(':focus').innerText(),"플레이 중");
  await page.clock.fastForward(8100);
  await page.locator("button:focus").filter({hasText:"설정 다시 읽기"}).waitFor();
  await page.keyboard.press("Enter");
  await btn("설정 다시 읽기").waitFor({state:"hidden"});
  await page.locator(".optiQuick select:focus").waitFor();
  await page.evaluate(()=>{
    window.releaseRunning({found:false});
    window.releaseIni({ok:false,error:"Stale INI failure"});
  });
  await page.clock.fastForward(100);
  await page.getByText(/설치됨 · 0.9.5 · dxgi.dll/).waitFor();
  assert.equal(await page.locator(".optiQuick select:focus").count(),1);
  assert.doesNotMatch(await page.locator("body").innerText(), /Stale INI failure|설정 다시 읽기|설정 읽는 중/);
  assert.deepEqual(await page.evaluate(()=>window.playReads),
    ["find_running_game","find_running_game","read_config","read_config"]);
  for (const mode of ["manual-move","modal","tab-change"]) {
    await page.evaluate(key=>{
      window.releaseRunning=window.releaseIni=null;
      return window.showPlaying(key);
    },mode);
    await page.waitForFunction(()=>!!window.releaseRunning);
    await page.clock.fastForward(8100);
    await btn("다시 시도").press("Enter");
    await page.waitForFunction(()=>!!window.releaseIni);
    if (mode === "manual-move") await btn("게임").focus();
    if (mode === "tab-change") await btn("게임").press("Enter");
    if (mode === "modal") await page.evaluate(()=>{
      const modal=document.createElement("dialog");
      modal.textContent="Back";
      document.body.appendChild(modal);
      modal.open=true;
    });
    await page.clock.fastForward(8100);
    if (mode === "tab-change") await btn("전체 설정").waitFor();
    else await btn("설정 다시 읽기").waitFor();
    assert.equal(await page.locator(":focus").innerText(),mode==="modal" ? "플레이 중" : "게임");
    if (mode === "modal") await page.locator("dialog").evaluate(el=>el.remove());
  }
  assert.equal(await page.evaluate(()=>window.writes.length),writesBefore);
  assert.deepEqual(errors, []);
  console.log(
    "Opti channels, repair, folder recovery, lost replies, job disappearance, stale versions and confirmations, download reattachment, cancel timeout, partial resume/reset, account isolation, launch reads, close/reopen and backup races passed.",
  );
} finally {
  await browser.close();
}
