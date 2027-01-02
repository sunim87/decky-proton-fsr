import { test } from "node:test";
import assert from "node:assert/strict";
import {
  acknowledgeEclipse, eclipseChange, previewOpti,
  frameStatus, reconcile, confirmCombo, readLayerOptions, discardCombo, keepOptiChecked,
  optiRemoval,
  comboPlan,
  commitCombo,
  withoutOpti,
  saveOpti,
  renderLayers,
  exclusive,
} from "../src/layers";
import { framePlan } from "../src/opti/framePlan";
import { syncLaunch } from "../src/eclipse/launch";
import { launchOptionFor, mergeLaunchOptions } from "../src/opti/launchOptions";
import { backup, historyUnavailable, verificationClock } from "../src/steam";
import { defaults, type Status } from "../src/commands";

const g = { id: 123, name: "Example", shortcut: false, last: 0 },
  id = "123",
  w = globalThis as any;
const st: Status = {
  ok: true,
  state: "installed",
  message: "",
  path: "/home/deck/fsr.dll",
  makopath: "/home/deck/.local/bin/mako-run",
  mako: true,
  lsfg: true,
  lsfgLayer: true,
  lsfgDll: true,
  lsfgProfile: false,
  protons: [],
};
const choice = { ...defaults, renderer: "mako" as const };
const spec = { env: { WINEDLLOVERRIDES: "version=n,b" } };
const original = 'CUSTOM=1 WINEDLLOVERRIDES="winmm=b" %command% -windowed';
const orders = ["COE", "CEO", "OCE", "OEC", "ECO", "EOC"];
function setup(initial = original, status = st) {
  const db = new Map<string, string>();
  Object.defineProperty(w, "localStorage", {
    configurable: true,
    value: {
      get length(){return db.size},
      key:(i:number)=>Array.from(db.keys())[i]??null,
      getItem: (k: string) => db.get(k) ?? null,
      setItem: (k: string, v: string) => db.set(k, v),
      removeItem: (k: string) => db.delete(k),
    },
  });
  w.g_AccountID = 15;
  let value = initial,
    prior = "",
    after = "",
    task: any;
  w.SteamClient = {
    Apps: {
      GetAppLaunchOptions: async () => value,
      SetAppLaunchOptions: async (_: number, v: string) => {
        value = v;
        return true;
      },
    },
  };
  w.backend = (name: string) => {
    if (name === "eclipse_launch_task") return task;
    if (name === "eclipse_finish_launch") {
      task = null;
      return { ok: true };
    }
    throw Error(name);
  };
  async function change(key: string, restore = false) {
    const b = backup(g);
    if (key === "C") {
      const plan = comboPlan(g, value, b?.before ?? value, choice, status);
      await commitCombo(g, value, restore ? b!.before : plan.text, restore, 15, b, plan);
    } else if (key === "E") {
      if (!restore) {
        prior = value;
        after = renderLayers({ base: prior, eclipse: spec });
      }
      task = {
        appid: id,
        task_id: "1",
        phase: restore ? "restore_launch_pending" : "install_launch_pending",
        allowed: [prior, after],
        options: restore ? prior : after,
        spec,
      };
      await syncLaunch(id, restore);
    } else {
      const wanted = launchOptionFor("dxgi.dll");
      const next = restore ? withoutOpti(id, value)! : mergeLaunchOptions(value, wanted);
      assert.equal(
        (await saveOpti(id, value, next, () => true, restore ? undefined : { wanted })).state,
        "confirmed",
      );
    }
  }
  return {
    change,
    read: () => value,
    external: (next:string) => { value = next; },
    edit: () => {
      value += " -manual";
    },
  };
}
test("LocalFix6 Steam and low-ID shortcuts have distinct mod histories, pending and done records", async ctx=>{
  ctx.mock.method(verificationClock,"wait",async()=>{});
  const t=setup(), base="decky-fsr:layers:2:15:", normal=base+"app:123", shortcut=base+"shortcut:123";
  const sc={...g,shortcut:true};
  const register=(on:boolean)=>{w.collectionStore={localGamesCollection:{allApps:[{appid:g.id,app_type:on?1073741824:1}]}};};
  ctx.after(()=>{delete w.collectionStore;});
  register(false);
  await t.change("O");
  const raw=localStorage.getItem(normal);
  assert.ok(raw);
  const p=comboPlan(g,t.read(),t.read(),choice,st);
  const a=eclipseChange(id,t.read(),spec,false,[t.read()],"task")!;
  a.stage();
  const intent=localStorage.getItem(normal+":saving");
  register(true);
  assert.equal(withoutOpti(id,original),undefined);
  assert.equal(optiRemoval(id,original).preserveOnly,true);
  await assert.rejects(commitCombo(sc,t.read(),p.text,false,15,null,p),/적용 기록/);
  const b=eclipseChange(id,original,spec,false,[original],"task")!;
  b.stage();
  assert.ok(localStorage.getItem(shortcut+":saving"));
  b.finish();
  assert.equal(localStorage.getItem(normal),raw);
  assert.equal(localStorage.getItem(normal+":saving"),intent);
  register(false);
  a.finish();
  register(true);
  acknowledgeEclipse(g,"task");
  assert.equal(localStorage.getItem(normal+":done"),null);
  assert.equal(localStorage.getItem(shortcut+":done"),"task");
  assert.equal(withoutOpti(id,b.value),undefined);
  register(false);
  assert.equal(withoutOpti(id,a.value),b.value);
});
for (const shortcut of [false,true]) test("LocalFix6 untyped mod history requires matching library and live command "+shortcut,async ctx=>{
  const old="decky-fsr:layers:1:15:123", other="decky-fsr:v1:15:"+(shortcut?"app":"shortcut")+":123:undo";
  const state={base:original,opti:{wanted:launchOptionFor("dxgi.dll")}}, raw=JSON.stringify(state);
  const current=renderLayers(state);
  setup(current);
  ctx.after(()=>{delete w.collectionStore;});
  localStorage.setItem(old,raw);
  assert.throws(()=>withoutOpti(id,current),/게임 유형/);
  w.collectionStore={localGamesCollection:{allApps:[{appid:g.id,app_type:shortcut?1073741824:1}]}};
  assert.throws(()=>withoutOpti(id,original),/게임 유형/);
  localStorage.setItem(other,JSON.stringify({before:original,after:current}));
  assert.throws(()=>withoutOpti(id,current),/게임 유형/);
  assert.equal(localStorage.getItem(old),raw);
  localStorage.removeItem(other);
  const opposite="decky-fsr:layers:2:15:"+(shortcut?"app":"shortcut")+":123:saving";
  localStorage.setItem(opposite,"{}");
  assert.throws(()=>withoutOpti(id,current),/게임 유형/);
  localStorage.removeItem(opposite);
  assert.equal(previewOpti(id,current,state.opti),current);
  assert.equal(localStorage.getItem(old+":kind"),null);
  assert.equal(withoutOpti(id,current),original);
  assert.equal(localStorage.getItem(old+":kind"),shortcut?"shortcut":"app");
  w.collectionStore.localGamesCollection.allApps[0].app_type=shortcut?1:1073741824;
  assert.equal(withoutOpti(id,current),undefined);
  assert.equal(localStorage.getItem(old),raw);
  localStorage.removeItem(old);
  localStorage.removeItem(old+":kind");
  localStorage.setItem(old+":done","restore");
  assert.equal(withoutOpti(id,current),undefined);
  assert.throws(()=>eclipseChange(id,current,spec,true,[original],"restore"),/게임 유형/);
  assert.equal(localStorage.getItem(old+":kind"),null);
  assert.equal(eclipseChange(id,original,spec,true,[original],"restore")?.value,original);
  acknowledgeEclipse({...g,shortcut:!shortcut},"restore");
  assert.equal(localStorage.getItem(old+":done"),null);
});
test("LocalFix6 a failed legacy binding keeps every original journal field",()=>{
  setup();
  const legacy="decky-fsr:layers:1:15:2147483651";
  const state={base:original,eclipse:spec}, raw=JSON.stringify(state);
  for (const [suffix,value] of [["",raw],[":saving",JSON.stringify({raw,combo:false,next:state})],[":done","task"]])
    localStorage.setItem(legacy+suffix,value);
  const before=localStorage.getItem(legacy+":saving");
  const set=localStorage.setItem;
  localStorage.setItem=(k,v)=>{if(!k.endsWith(":kind"))set(k,v);};
  assert.throws(()=>withoutOpti("2147483651",renderLayers(state)),/저장/);
  assert.equal(localStorage.getItem(legacy),raw);
  assert.equal(localStorage.getItem(legacy+":saving"),before);
  assert.equal(localStorage.getItem(legacy+":done"),"task");
});
for (const tab of ["C", "O", "E"]) test("DeckyHubFix2 Steam type change during a write stays unconfirmed " + tab, async ctx => {
  ctx.mock.method(verificationClock, "wait", async () => {});
  const t = setup(), apps = w.SteamClient.Apps, send = apps.SetAppLaunchOptions;
  let writes = 0;
  apps.SetAppLaunchOptions = async (id: number, value: string) => {
    writes++;
    await send(id,value);
    w.collectionStore = { localGamesCollection:{ allApps:[{appid:id,app_type:1073741824}] } };
    apps.RegisterForAppDetails = (_:number,cb:Function) => cb({strLaunchOptions:value,strShortcutLaunchOptions:value});
    return true;
  };
  try {
    if (tab === "O") {
      const wanted = launchOptionFor("dxgi.dll");
      const result = await saveOpti(id,original,mergeLaunchOptions(original,wanted),()=>true,{wanted});
      assert.equal(result.state,"unconfirmed");
    } else await assert.rejects(t.change(tab),/확인하지 못/);
    assert.equal(writes,1);
    if (tab === "C") assert.equal(backup(g)?.pending,true);
    else assert.ok(localStorage.getItem("decky-fsr:layers:2:15:app:123:saving"));
  } finally { delete w.collectionStore; }
});
for (const add of orders)
  test("tabs " + add + " with every removal order", async ctx => {
    // Exercise all 216 layer transitions without waiting three seconds per edit.
    ctx.mock.method(verificationClock,"wait", async()=>{});
    for (const remove of orders) {
      const t = setup(),
        active = new Set<string>();
      for (const key of add + remove) {
        const restore = active.has(key);
        await t.change(key, restore);
        if (restore) active.delete(key);
        else active.add(key);
        const value = t.read();
        assert.equal(value.match(/%command%/g)?.length, 1);
        assert.equal(value.match(/WINEDLLOVERRIDES=/g)?.length, 1);
        assert.ok(value.includes("winmm=b") && value.includes("CUSTOM=1") && value.endsWith("-windowed"));
        for (const [k, v] of [
          ["C", "mako-run"],
          ["C", "PROTON_FSR4_MODEL=int8_lite"],
          ["O", "dxgi=n,b"],
          ["O", "SteamDeck=0"],
          ["E", "version=n,b"],
        ])
          assert.equal(value.includes(v), active.has(k), add + "/" + remove + " " + value);
        assert.equal(backup(g)?.after, active.has("C") ? value : undefined);
      }
      assert.equal(t.read(), original);
    }
  });
test("manual changes and concurrent saves are protected", async () => {
  const t = setup();
  await t.change("E");
  await t.change("C");
  t.edit();
  await assert.rejects(t.change("E", true));
  assert.ok(t.read().endsWith("-manual"));
  await assert.rejects(exclusive(123, () => exclusive(123, async () => {})));
});
test("shared DLL and SteamDeck are emitted once, Eclipse argument pairs stay intact", () => {
  const args = "+flag 0 +other 0";
  const value = renderLayers({
    base: "-dx12",
    opti: { wanted: launchOptionFor("dxgi.dll") },
    eclipse: { env: { SteamDeck: "0", WINEDLLOVERRIDES: "dxgi=n,b" }, args },
  });
  assert.equal(value.match(/dxgi=n,b/g)?.length, 1);
  assert.equal(value.match(/SteamDeck=0/g)?.length, 1);
  assert.ok(value.endsWith("-dx12 " + args));
  assert.throws(() => renderLayers({ base: "%command% %command%", eclipse: spec }));
});
test("reapply combo with LSFG after both DLLs and restore only the combo", async () => {
  const t = setup();
  for (const k of "COE") await t.change(k);
  const b = backup(g)!;
  const plan = comboPlan(g, t.read(), b.before, { ...choice, renderer: "lsfg" }, st);
  await commitCombo(g, t.read(), plan.text, false, 15, b, plan);
  assert.match(t.read(), /~\/.lsfg %command%/);
  assert.doesNotMatch(t.read(), /mako-run/);
  await t.change("C", true);
  assert.match(t.read(), /dxgi=n,b;version=n,b/);
  assert.doesNotMatch(t.read(), /lsfg|FSR4/);
  await t.change("O", true);
  await t.change("E", true);
  assert.equal(t.read(), original);
});
test("Opti frame choice returns after a temporary combo renderer", async () => {
  const t = setup(),
    wanted = launchOptionFor("dxgi.dll");
  const v = mergeLaunchOptions(original, wanted).replace("%command%", "~/.lsfg %command%");
  await saveOpti(id, original, v, () => true, {
    wanted,
    frame: { choice: { ...choice, renderer: "lsfg" }, status: st },
  });
  assert.match(t.read(), /~\/.lsfg/);
  await t.change("C");
  assert.match(t.read(), /mako-run/);
  assert.doesNotMatch(t.read(), /lsfg/);
  await t.change("C", true);
  assert.match(t.read(), /~\/.lsfg/);
  await t.change("O", true);
  assert.equal(t.read(), original);
});
for (const renderer of ["lsfg","mako"] as const)
  for (const withFrame of [true,false]) test("ComboFix2 Opti reapply retains "+renderer+" with frame="+withFrame,async ctx=>{
    ctx.mock.method(verificationClock,"wait",async()=>{});
    const t=setup(),wanted=launchOptionFor("dxgi.dll");
    const frame={choice:{...choice,renderer},status:st};
    const expected=framePlan(t.read(),wanted,frame.choice,st).text;
    await saveOpti(id,t.read(),expected,()=>true,{wanted,frame});
    assert.equal(t.read(),expected);
    for(const proxy of ["dxgi.dll","d3d12.dll"]) {
      const wanted=launchOptionFor(proxy);
      const preview=mergeLaunchOptions(t.read(),wanted);
      await saveOpti(id,t.read(),preview,()=>true,{wanted,frame:withFrame?frame:undefined});
      assert.equal(t.read().match(/mako-run|~\/.lsfg/g)?.length,1);
      assert.ok(t.read().includes(renderer==="lsfg"?"~/.lsfg":"mako-run"));
      assert.equal(withoutOpti(id,t.read()),original);
    }
    await t.change("O",true);
    assert.equal(t.read(),original);
  });
test("ComboFix2 reinstall keeps Combo precedence and restores Opti's own wrapper",async ctx=>{
  ctx.mock.method(verificationClock,"wait",async()=>{});
  const t=setup(),wanted=launchOptionFor("dxgi.dll");
  const frame={choice:{...choice,renderer:"lsfg" as const},status:st};
  const initial=framePlan(original,wanted,frame.choice,st).text;
  await saveOpti(id,t.read(),initial,()=>true,{wanted,frame});
  await t.change("C");
  await t.change("E");
  const combo=t.read();
  await saveOpti(id,combo,mergeLaunchOptions(combo,wanted),()=>true,{wanted});
  assert.equal(t.read(),combo);
  assert.match(t.read(),/mako-run/);
  assert.doesNotMatch(t.read(),/lsfg/);
  await t.change("E",true);
  await t.change("C",true);
  assert.equal(t.read(),initial);
  await t.change("O",true);
  assert.equal(t.read(),original);
});
test("ComboFix2 Opti does not adopt Combo's existing wrapper",async ctx=>{
  ctx.mock.method(verificationClock,"wait",async()=>{});
  const t=setup(),wanted=launchOptionFor("dxgi.dll");
  await t.change("C");
  const preview=mergeLaunchOptions(t.read(),wanted);
  await saveOpti(id,t.read(),preview,()=>true,{wanted,frame:{choice,status:st}});
  assert.equal(t.read(),preview);
  await t.change("C",true);
  assert.doesNotMatch(t.read(),/mako-run/);
  await t.change("O",true);
  assert.equal(t.read(),original);
});
test("stale file-only options cannot authorize a mod write", async () => {
  const t = setup();
  delete w.SteamClient.Apps.GetAppLaunchOptions;
  w.backend = () => original;
  const wanted = launchOptionFor("dxgi.dll");
  const result = await saveOpti(id, original, mergeLaunchOptions(original, wanted), () => true, { wanted });
  assert.equal(result.state, "unconfirmed");
  assert.equal(t.read(), original);
});
test("reconcile Opti after a lost Steam acknowledgement without another write", async ctx => {
  ctx.mock.method(verificationClock,"wait",async()=>{});
  const t = setup();
  await t.change("C");
  const write = w.SteamClient.Apps.SetAppLaunchOptions;
  let calls = 0;
  w.SteamClient.Apps.SetAppLaunchOptions = (...args: any[]) => {
    calls++;
    void write(...args); // synchronous transport failure after dispatch
    throw Error("offline");
  };
  await assert.rejects(t.change("O"), /offline/);
  const live = t.read();
  w.g_AccountID = 16;
  assert.equal(reconcile(g, live), false);
  w.g_AccountID = 15;
  assert.equal(reconcile(g, live + " -manual"), false);
  assert.equal(reconcile(g, live), false);
  assert.equal(await readLayerOptions(id),live);
  assert.equal(backup(g)?.after, live);
  assert.equal(reconcile(g, live), false);
  assert.equal(calls, 1);
  w.SteamClient.Apps.SetAppLaunchOptions = write;
  await t.change("C", true);
  await t.change("O", true);
  assert.equal(t.read(), original);
});
test("restore retry after Eclipse acknowledgement loss preserves newer combo", async () => {
  const t = setup();
  await t.change("E");
  await t.change("C");
  const backend = w.backend;
  w.backend = (method: string) =>
    method === "eclipse_finish_launch"
      ? { ok: false, error: "offline" }
      : method === "eclipse_fail_launch"
        ? {}
        : backend(method);
  await assert.rejects(t.change("E", true), /offline/);
  const merged = t.read();
  w.backend = backend;
  await syncLaunch(id, true);
  assert.equal(t.read(), merged);
  await t.change("C", true);
  assert.equal(t.read(), original);
});
test("manual edit allows Opti file removal without a command overwrite", async () => {
  const t = setup();
  await t.change("O");
  t.edit();
  assert.deepEqual(optiRemoval(id, t.read()), { preserveOnly: true });
});
test("storage failure stops the mod before sending a Steam change", async () => {
  const t = setup();
  w.localStorage.setItem = () => {
    throw Error("quota");
  };
  await assert.rejects(t.change("O"), /저장할 공간이 부족/);
  assert.equal(t.read(), original);
});
test("a temporarily hidden combo remains reversible after Opti removal", async () => {
  const t = setup();
  const plan = comboPlan(g, original, original, { ...choice, fsr: false }, st);
  await commitCombo(g, original, plan.text, false, 15, null, plan);
  const wanted = launchOptionFor("dxgi.dll");
  const requested = mergeLaunchOptions(original, wanted).replace("%command%", "~/.lsfg %command%");
  await saveOpti(id, t.read(), requested, () => true, {
    wanted,
    frame: { choice: { ...choice, renderer: "lsfg" }, status: st },
  });
  assert.match(t.read(), /~\/.lsfg/);
  assert.ok(backup(g), "Opti must not discard the combo backup");
  await t.change("O", true);
  assert.equal(t.read(), plan.text);
  await t.change("C", true);
  assert.equal(t.read(), original);
});
test("an Eclipse job started in a different account cannot write options", async () => {
  const t = setup();
  w.backend = (name: string) =>
    name === "eclipse_launch_task"
      ? {
          appid: id,
          owner: 42,
          task_id: "different",
          phase: "install_launch_pending",
          options: "NEW=1 %command%",
          allowed: [original, "NEW=1 %command%"],
          spec,
        }
      : { ok: true };
  await assert.rejects(syncLaunch(id), /계정/);
  assert.equal(t.read(), original);
});
test("explicit rejection does not leave a replayable intent", async () => {
  const t = setup();
  await t.change("C");
  const wanted = launchOptionFor("dxgi.dll"),
    next = mergeLaunchOptions(t.read(), wanted);
  w.SteamClient.Apps.SetAppLaunchOptions = () => false;
  const result = await saveOpti(id, t.read(), next, () => true, { wanted });
  assert.equal(result.state, "refused");
  assert.equal(reconcile(g, next), false);
  assert.equal(backup(g)?.after, t.read());
});
test("Eclipse inserts missing switches before the game separator and leaves wrapper flags alone",()=>{
 const args="-job_thread_count=7 -run_async_compute_async";
 const value=renderLayers({base:"gamescope -f -- %command% -job_thread_count=7 -- keep",eclipse:{args}});
 assert.equal(value,"gamescope -f -- %command% -job_thread_count=7 -run_async_compute_async -- keep");
 assert.equal(renderLayers({base:value,eclipse:{args}}),value);
});
test("Eclipse distinguishes real engine settings from quoted titles and keeps repeated operands",()=>{
 const args="+a 0 +b 0 +c 1";
 const value=renderLayers({base:'%command% --title "+a 0 +b 0 +c 1" +a 0 -windowed',eclipse:{args}});
 assert.equal(value,'%command% --title "+a 0 +b 0 +c 1" +a 0 -windowed +b 0 +c 1');
 assert.throws(()=>renderLayers({base:"%command% +b 1",eclipse:{args}}));
 assert.throws(()=>renderLayers({base:"%command% -job_thread_count=4",eclipse:{args:"-job_thread_count=7"}}));
 assert.throws(()=>renderLayers({base:"sh -c '%command%'",eclipse:{args}}));
 assert.throws(()=>renderLayers({base:"%command% --title",eclipse:{args}}));
});
test("Opti confirms late Steam updates without a duplicate write",async()=>{
 const t=setup(),setter=w.SteamClient.Apps.SetAppLaunchOptions;
 let calls=0;
 w.SteamClient.Apps.SetAppLaunchOptions=(...args:any[])=>{calls++;setTimeout(()=>void setter(...args),350)};
 await t.change("O");
 assert.equal(calls,1);
 assert.match(t.read(),/dxgi=n,b/);
});
test("a lost Eclipse acknowledgement releases the game lock after verifying the live value",async()=>{
 const t=setup(),setter=w.SteamClient.Apps.SetAppLaunchOptions;
 let calls=0;
 w.SteamClient.Apps.SetAppLaunchOptions=(...args:any[])=>{calls++;void setter(...args);return new Promise(()=>{})};
 let timer:ReturnType<typeof setTimeout>|undefined;
 try{await Promise.race([t.change("E"),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error("game locked")),6500)})])}
 finally{clearTimeout(timer)}
 assert.equal(calls,1);
 assert.match(t.read(),/version=n,b/);
 w.SteamClient.Apps.SetAppLaunchOptions=setter;
 await t.change("E",true);
 assert.equal(t.read(),original);
});
test("Eclipse waits for two live Steam readers to agree after saving",async()=>{
 const t=setup(),apps=w.SteamClient.Apps,set=apps.SetAppLaunchOptions;
 let stale=false,calls=0,previous=t.read();
 apps.RegisterForAppDetails=(id:number,cb:any)=>{
   cb({unAppID:id,strLaunchOptions:stale?previous:t.read()});stale=false;
   return {unregister(){}};
 };
 apps.SetAppLaunchOptions=(...args:any[])=>{calls++;previous=t.read();stale=true;return set(...args)};
 await t.change("E");
 assert.equal(calls,1);
 await t.change("E",true);
 assert.equal(calls,2);
 assert.equal(t.read(),original);
});
test("Eclipse errors are not masked by an unavailable reporting endpoint",async()=>{
 const t=setup();w.SteamClient.Apps.SetAppLaunchOptions=()=>false;
 await assert.rejects(t.change("E"),/Steam 시작 옵션 설정에 실패/);
 assert.equal(t.read(),original);
});
test("a shared Opti install cannot restore another Steam user's launch options",async()=>{
 const t=setup();await t.change("O");
 w.g_AccountID=16;
 assert.equal(optiRemoval(id,"")?.preserveOnly,true);
 await assert.rejects(saveOpti(id,"",original,()=>true),/계정/);
 assert.equal(optiRemoval("567","").preserveOnly,undefined);
 w.g_AccountID=15;
 await t.change("O",true);
 assert.equal(t.read(),original);
});
test("a stale Opti confirmation is rejected after the user switches Steam accounts",async()=>{
 const t=setup();const owner=w.g_AccountID;
 w.g_AccountID=16;
 const wanted=launchOptionFor("dxgi.dll");
 await assert.rejects(saveOpti(id,original,mergeLaunchOptions(original,wanted),()=>true,{wanted},owner),/계정/);
 assert.equal(t.read(),original);
});

test("a second tab cannot finalize an in-flight Opti change before the Steam reply",async()=>{
  const t=setup();
  await t.change("E");
  const write=w.SteamClient.Apps.SetAppLaunchOptions;
  let observed;
  w.SteamClient.Apps.SetAppLaunchOptions=async (...args:any[])=>{
    await write(...args);
    observed=optiRemoval(id,t.read());
    return true;
  };
  await t.change("O");
  assert.deepEqual(observed,{preserveOnly:true});
  await t.change("E",true);
  await t.change("O",true);
  assert.equal(t.read(),original);
});

test("a lost final combo restore reply clears its backup only when the original is live",async ctx=>{
  ctx.mock.method(verificationClock,"wait",async()=>{});
  const t=setup();
  await t.change("C");
  const write=w.SteamClient.Apps.SetAppLaunchOptions;
  w.SteamClient.Apps.SetAppLaunchOptions=(...args:any[])=>{
    void write(...args); // synchronous transport failure after dispatch
    throw Error("offline");
  };
  await assert.rejects(t.change("C",true),/offline/);
  assert.ok(backup(g));
  assert.equal(reconcile(g,original+" -manual"),false);
  assert.ok(backup(g));
  assert.equal(t.read(),original);
  assert.equal(reconcile(g,t.read()),false);
  assert.ok(backup(g));
  assert.equal(await confirmCombo(g,t.read(),15),true);
  assert.equal(backup(g),null);
  assert.equal(localStorage.length,0);
});

for (const mods of ["", "O","E","OE"]) test("ComboFix2 a single restore echo cannot delete undo "+mods,async ctx=>{
  ctx.mock.method(verificationClock,"wait",async()=>{});
  const t=setup();
  for (const m of mods+"C") await t.change(m);
  const prior=backup(g)!, apps=w.SteamClient.Apps;
  apps.SetAppLaunchOptions=()=>true;
  await assert.rejects(t.change("C",true),/저장 결과/);
  assert.equal(reconcile(g,prior.before),false);
  assert.equal(await confirmCombo(g,prior.before,15),false);
  assert.deepEqual(backup(g),prior);
  assert.equal(t.read(),prior.after);
  t.external(prior.before);
  assert.equal(await confirmCombo(g,prior.before,15),true);
  assert.equal(backup(g),null);
  assert.equal(localStorage.getItem("decky-fsr:layers:2:15:app:123:saving"),null);
});
for (const mods of ["O","E","OE"]) test("ComboFix2 single apply echo leaves journal pending "+mods,async ctx=>{
  ctx.mock.method(verificationClock,"wait",async()=>{});
  const t=setup();
  for (const m of mods) await t.change(m);
  const before=t.read();
  w.SteamClient.Apps.SetAppLaunchOptions=()=>true;
  await assert.rejects(t.change("C"),/저장 결과/);
  const prior=backup(g)!;
  assert.equal(reconcile(g,prior.after),false);
  assert.equal(await confirmCombo(g,prior.after,15),false);
  assert.equal(t.read(),before);
  assert.equal(backup(g)?.pending,true);
  t.external(prior.after);
  assert.equal(await confirmCombo(g,prior.after,15),true);
  assert.equal(backup(g)?.pending,false);
  assert.equal(backup(g)?.before,before);
});
test("ComboFix2 reapply after unconfirmed final restore replaces only its own intent",async ctx=>{
  ctx.mock.method(verificationClock,"wait",async()=>{});
  const t=setup(),apps=w.SteamClient.Apps,write=apps.SetAppLaunchOptions;
  await t.change("C");
  apps.SetAppLaunchOptions=()=>true;
  await assert.rejects(t.change("C",true),/저장 결과/);
  const key="decky-fsr:layers:2:15:app:123:saving",pending=localStorage.getItem(key);
  const b=backup(g)!;
  const p=comboPlan(g,t.read(),b.before,{...choice,renderer:"lsfg"},st);
  apps.SetAppLaunchOptions=()=>false;
  await assert.rejects(commitCombo(g,t.read(),p.text,false,15,b,p),/거절/);
  assert.ok(pending);
  assert.equal(localStorage.getItem(key),pending);
  apps.SetAppLaunchOptions=write;
  await commitCombo(g,t.read(),p.text,false,15,b,p);
  assert.equal(localStorage.getItem(key),null);
  assert.ok(discardCombo(g,backup(g),t.read()));
});
test("ComboFix2 manual confirmation cannot consume a newer restore journal",async ctx=>{
  ctx.mock.method(verificationClock,"wait",async()=>{});
  const t=setup(),apps=w.SteamClient.Apps,key="decky-fsr:layers:2:15:app:123:saving";
  await t.change("O");
  await t.change("C");
  const prior=backup(g)!;
  apps.SetAppLaunchOptions=()=>true;
  await assert.rejects(t.change("C",true),/저장 결과/);
  t.external(prior.before);
  const pending=localStorage.getItem(key)!;
  apps.GetAppLaunchOptions=()=>{
    localStorage.setItem(key,pending+" ");
    return t.read();
  };
  assert.equal(await confirmCombo(g,t.read(),15),false);
  assert.deepEqual(backup(g),prior);
  assert.equal(localStorage.getItem(key),pending+" ");
});
test("ComboFix2 external wrappers preserve argument-only options through all three tabs",async ctx=>{
  ctx.mock.method(verificationClock,"wait",async()=>{});
  for(const args of ["+fps_max 60", "+r_motionblur 0 -windowed", '"-windowed"', '"My save.sav" -windowed', "42 -fullscreen"]) {
    for (const wrapper of ["~/.lsfg",st.makopath]) {
      const t=setup(args);
      const plan=comboPlan(g,args,args,defaults,st);
      await commitCombo(g,args,plan.text,false,15,null,plan);
      t.external(t.read().replace("%command%",wrapper+" %command%"));
      assert.ok(reconcile(g,t.read()));
      await t.change("O");
      await t.change("C",true);
      await t.change("E");
      assert.ok(t.read().endsWith(wrapper+" %command% "+args));
      await t.change("E",true);
      await t.change("O",true);
      assert.equal(t.read(),wrapper+" %command% "+args);
    }
  }
});

test("Eclipse install preflight cannot race a write from another tab",async()=>{
  const t=setup();
  const {eclipseChange}=await import("../src/layers");
  await exclusive(g.id,async()=>{
    assert.throws(()=>eclipseChange(id,t.read(),spec,false,[t.read()]),/다른 탭/);
  });
  assert.ok(eclipseChange(id,t.read(),spec,false,[t.read()])!.value.includes("version=n,b"));
  assert.equal(localStorage.length,0);
});

test("forgetting a combo cannot discard Opti history on missing or edited Steam values",async()=>{
  const t=setup();
  await t.change("C");await t.change("O");
  const b=backup(g),current=t.read(),before=withoutOpti(id,current);
  assert.equal(discardCombo(g,b,undefined),false);
  assert.equal(discardCombo(g,b,current+" -edited"),false);
  assert.deepEqual(backup(g),b);
  assert.equal(withoutOpti(id,current),before);
  assert.equal(discardCombo(g,b,current),true);
  assert.equal(backup(g),null);
  assert.equal(withoutOpti(id,current),before);
});
test("storage full during adoption preserves both undo and layer records",async()=>{
  const t=setup();await t.change("C");await t.change("O");
  const b=backup(g),before=withoutOpti(id,t.read());
  w.localStorage.setItem=()=>{throw Error("full")};
  assert.equal(discardCombo(g,b,t.read()),false);
  assert.deepEqual(backup(g),b);
  assert.equal(withoutOpti(id,t.read()),before);
});
test("Opti keep after file removal checks live options and owner before consuming history",async()=>{
  const t=setup();await t.change("O");const current=t.read();
  await assert.rejects(keepOptiChecked(id,current,16),/계정/);
  t.edit();
  await assert.rejects(keepOptiChecked(id,current,15),/옵션/);
  assert.equal(withoutOpti(id,current),original);
});
test("Eclipse cannot add a contradictory renderer to an Opti DX12 launch",()=>{
  for(const args of ["-dx11","-vulkan","-force-d3d11","-use-d3d11"])
    assert.throws(()=>renderLayers({base:"%command% -use-d3d12", eclipse:{args}}),/충돌/);
  assert.equal(renderLayers({base:"%command% -use-d3d12",eclipse:{args:"-dx12"}}),"%command% -use-d3d12 -dx12");
  assert.equal(renderLayers({base:"%command% -title -dx11",eclipse:{args:"-dx12"}}),"%command% -title -dx11 -dx12");
});

test("failed combo undo allocation releases the pre-write intent and leaves Opti intact",async()=>{
  const t=setup();await t.change("O");
  const live=t.read(),store=w.localStorage,write=store.setItem;
  store.setItem=(k:string,v:string)=>{if(k.endsWith(":undo"))throw Error("quota"); write(k,v)};
  await assert.rejects(t.change("C"),/저장할 공간이 부족/);
  assert.equal(t.read(),live);
  assert.equal(store.getItem("decky-fsr:layers:2:15:app:123:saving"),null);
  assert.equal(withoutOpti(id,live),original);
  store.setItem=write;
  await t.change("C");await t.change("C",true);
  assert.equal(t.read(),live);
});
test("unavailable Opti setter cannot create a replayable intent",async()=>{
  const t=setup();
  const setter=w.SteamClient.Apps.SetAppLaunchOptions;
  delete w.SteamClient.Apps.SetAppLaunchOptions;
  await assert.rejects(t.change("O"),/저장 API/);
  const intended=mergeLaunchOptions(original,launchOptionFor("dxgi.dll"));
  assert.equal(reconcile(g,intended),false);
  assert.equal(w.localStorage.getItem("decky-fsr:layers:2:15:app:123:saving"),null);
  w.SteamClient.Apps.SetAppLaunchOptions=setter;
  await t.change("O");await t.change("O",true);
  assert.equal(t.read(),original);
});
test("rejected replacement retains an earlier unconfirmed Opti write",async ctx=>{
  ctx.mock.method(verificationClock,"wait",async()=>{});
  const t=setup();
  let late="";
  w.SteamClient.Apps.SetAppLaunchOptions=(_:number,v:string)=>{late=v;throw Error("connection lost")};
  await assert.rejects(t.change("O"),/connection lost/);
  w.SteamClient.Apps.SetAppLaunchOptions=()=>false;
  const wanted=launchOptionFor("d3d12.dll");
  await assert.rejects(saveOpti(id,original,mergeLaunchOptions(original,wanted),()=>true,{wanted}),/적용 기록/);
  assert.equal(reconcile(g,late),false);
  t.external(late);
  assert.equal(await confirmCombo(g,late,15),true);
  assert.equal(withoutOpti(id,late),original);
});

for (const tab of ["O","E"]) test("ComboFix3 a single "+tab+" echo must not rewrite the combo backup",async ctx=>{
  ctx.mock.method(verificationClock,"wait",async()=>{});
  const t=setup(),apps=w.SteamClient.Apps;
  await t.change("C");
  const prior=backup(g)!,key="decky-fsr:layers:2:15:app:123:saving";
  let echo="",calls=0;
  apps.SetAppLaunchOptions=(_:number,v:string)=>{calls++;echo=v;return true;};
  await assert.rejects(t.change(tab));
  assert.ok(echo);
  const journal=localStorage.getItem(key);
  assert.ok(journal);
  assert.equal(reconcile(g,echo),false);
  assert.equal(await confirmCombo(g,echo,15),false);
  assert.deepEqual(backup(g),prior);
  assert.equal(localStorage.getItem(key),journal);
  assert.equal(t.read(),prior.after);
  t.external(echo);
  if(tab==="O") assert.equal(await readLayerOptions(id),echo);
  else await syncLaunch(id);
  assert.equal(backup(g)?.after,echo);
  assert.equal(localStorage.getItem(key),null);
  assert.equal(calls,1);
});
for (const order of ["EO","OE"]) test("ComboFix3 protect an unanswered mod request on "+order,async ctx=>{
  ctx.mock.method(verificationClock,"wait",async()=>{});
  const t=setup(),apps=w.SteamClient.Apps,send=apps.SetAppLaunchOptions;
  await t.change(order[0]);
  const prior=t.read(),key="decky-fsr:layers:2:15:app:123:saving";
  apps.SetAppLaunchOptions=()=>true;
  await assert.rejects(t.change(order[1]));
  const pending=localStorage.getItem(key);
  assert.ok(pending);
  apps.SetAppLaunchOptions=send;
  await assert.rejects(t.change("C"),/적용 기록/);
  assert.equal(t.read(),prior);
  assert.equal(localStorage.getItem(key),pending);
  await t.change(order[1]);
  assert.match(t.read(),/dxgi=n,b/);
  assert.match(t.read(),/version=n,b/);
  await t.change(order[1],true);
  await t.change(order[0],true);
  assert.equal(t.read(),original);
});
for (const previous of ["","O","E"]) test("ComboFix3 mod cannot replace unconfirmed combo after "+previous,async ctx=>{
  ctx.mock.method(verificationClock,"wait",async()=>{});
  const t=setup(),apps=w.SteamClient.Apps,set=apps.SetAppLaunchOptions;
  if (previous) await t.change(previous);
  const current=t.read(),key="decky-fsr:layers:2:15:app:123:saving";
  apps.SetAppLaunchOptions=()=>true;
  await assert.rejects(t.change("C"),/저장 결과/);
  const b=backup(g)!,pending=localStorage.getItem(key);
  assert.ok(b.pending);
  apps.SetAppLaunchOptions=set;
  await assert.rejects(t.change(previous==="O"?"E":"O"),/적용 기록/);
  assert.equal(t.read(),current);
  assert.equal(localStorage.getItem(key),pending);
  assert.deepEqual(backup(g),b);
  await t.change("C");
  assert.equal(backup(g)?.pending,false);
  await t.change("C",true);
  assert.equal(t.read(),current);
});
for (const suffix of ["",":saving"]) test("ComboFix3 plain reread checks newly created layer "+suffix,async ctx=>{
  ctx.mock.method(verificationClock,"wait",async()=>{});
  const t=setup(),apps=w.SteamClient.Apps;
  apps.SetAppLaunchOptions=()=>true;
  await assert.rejects(t.change("C"));
  const prior=backup(g)!;
  t.external(prior.after);
  apps.GetAppLaunchOptions=()=>{localStorage.setItem("decky-fsr:layers:2:15:app:123"+suffix,"newer");return t.read()};
  assert.equal(await confirmCombo(g,t.read(),15),false);
  assert.deepEqual(backup(g),prior);
});

for (const mode of ["account", "options", "owner"]) {
  test("Audit3 Eclipse rejects changed " + mode, async () => {
    const t = setup();
    let calls = 0;
    w.backend = (name: string) => {
      if (name !== "eclipse_launch_task") return { ok: true };
      calls++;
      if (mode === "account") w.g_AccountID = 16;
      return { appid: id, phase: "install_launch_pending", task_id: "legacy",
        owner: mode === "owner" && calls > 1 ? 16 : null,
        options: mode === "options" && calls > 1 ? "-new" : "-old", allowed: [original] };
    };
    await assert.rejects(syncLaunch(id), /계정|작업이 변경/);
    assert.equal(t.read(), original);
  });
}

for (const tab of ["O", "E"]) {
  test("Audit5 interrupted combo reapply can restore while preserving " + tab, async () => {
    const t = setup();
    await t.change(tab);
    const baseline = t.read();
    await t.change("C");
    const apps = w.SteamClient.Apps, setter = apps.SetAppLaunchOptions;
    apps.SetAppLaunchOptions = () => { throw Error("disconnect"); };
    const b = backup(g)!;
    const plan = comboPlan(g, t.read(), b.before, { ...choice, renderer: "lsfg" }, st);
    assert.notEqual(plan.text, t.read());
    await assert.rejects(commitCombo(g,t.read(),plan.text,false,15,b,plan), /disconnect/);
    apps.SetAppLaunchOptions = setter;
    await t.change("C",true);
    assert.equal(t.read(),baseline);
    await t.change(tab,true);
    assert.equal(t.read(),original);
  });
}

for (const target of ["layer", "undo"]) {
  test("Audit5 silent failure writing " + target + " retains a recoverable intent", async () => {
    const t=setup();
    await t.change("C");
    const store=w.localStorage, write=store.setItem;
    store.setItem=(k:string,v:string)=>{
      if (target==="layer" ? k==="decky-fsr:layers:2:15:app:123" : k.endsWith(":undo")) return;
      write(k,v);
    };
    await assert.rejects(t.change("O"), /저장|기록/);
    store.setItem=write;
    assert.ok(reconcile(g,t.read()));
    assert.equal(backup(g)?.after,t.read());
    await t.change("O",true);
    await t.change("C",true);
    assert.equal(t.read(),original);
  });
}
test("Fix3 cannot apply a stale preview after another tab cleared the layer",async()=>{
  const t=setup();
  await t.change("O");
  const live=t.read(), plan=comboPlan(g,live,live,choice,st);
  await keepOptiChecked(id,live,15);
  await assert.rejects(commitCombo(g,live,plan.text,false,15,null,plan),/적용 기록/);
  assert.equal(t.read(),live);
  assert.equal(backup(g),null);
});
test("Fix3 a layer created during Steam validation survives a plain combo write",async()=>{
  const t=setup(), plan=comboPlan(g,original,original,choice,st);
  const key="decky-fsr:layers:2:15:app:123";
  w.SteamClient.Apps.GetAppLaunchOptions=async()=>{
    w.localStorage.setItem(key, JSON.stringify({base:original,eclipse:{}}));
    return original;
  };
  await assert.rejects(commitCombo(g,original,plan.text,false,15,null,plan),/적용 기록/);
  assert.equal(t.read(),original);
  assert.equal(backup(g),null);
});
test("LocalFix8 broken layers and pending transactions stay intact on every tab", async()=>{
  const key="decky-fsr:layers:2:15:app:123";
  for (const [suffix,raw] of [["","{"],["","null"],["","[]"],["",JSON.stringify({base:original,opti:{}})],
    ["",JSON.stringify({base:original,eclipse:{args:7}})],[":saving","null"],[":saving",""],
    [":saving",JSON.stringify({raw:null,undo:null,next:{base:original},combo:"false"})],
    [":saving",JSON.stringify({raw:"{",undo:null,next:{base:original},combo:false})]]) {
    const t=setup();
    localStorage.setItem(key+suffix,raw);
    for (const tab of ["C","O","E"]) await assert.rejects(t.change(tab),/손상/);
    assert.equal(t.read(),original);
    assert.equal(localStorage.length,1);
    assert.equal(localStorage.getItem(key+suffix),raw);
  }
});
test("LocalFix8 a reread never settles a pending backup alongside damaged history", async ctx=>{
  ctx.mock.method(verificationClock,"wait",async()=>{});
  const t=setup();
  const key="decky-fsr:layers:2:15:app:123", undo="decky-fsr:v1:15:app:123:undo";
  const record=JSON.stringify({before:"-old",after:original,pending:true});
  localStorage.setItem(undo,record);
  localStorage.setItem(key,"null");
  await assert.rejects(confirmCombo(g,original,15),/손상/);
  assert.equal(localStorage.getItem(undo),record);
  localStorage.setItem(key+":saving",JSON.stringify({raw:null,next:{base:original},combo:false,undo:null}));
  assert.throws(()=>reconcile(g,original),/손상/);
  assert.equal(localStorage.getItem(key),"null");
  assert.equal(localStorage.getItem(undo),record);
  assert.equal(t.read(),original);
});
test("LocalFix8 a standalone combo preview cannot ignore a damaged backup",()=>{
  setup();
  localStorage.setItem("decky-fsr:v1:15:app:123:undo","{");
  assert.throws(()=>comboPlan(g,original,original,choice,st),/손상/);
});
test("Fix3 empty layer data is damaged history, not a new Opti install", async()=>{
  const t=setup();
  const key="decky-fsr:layers:2:15:app:123";
  w.localStorage.setItem(key,"");
  await assert.rejects(t.change("O"));
  assert.equal(t.read(),original);
  assert.equal(w.localStorage.getItem(key),"");
});
test("Fix3 dormant MLFG cannot remove the Opti LSFG wrapper",async()=>{
  const t=setup(), wanted=launchOptionFor("dxgi.dll");
  const requested=mergeLaunchOptions(original,wanted).replace("%command%","~/.lsfg %command%");
  await saveOpti(id,original,requested,()=>true,{wanted,frame:{choice:{...choice,renderer:"lsfg"},status:st}});
  const plan=comboPlan(g,t.read(),t.read(),{...defaults,fsr:false,mlfg:true},st);
  assert.equal(plan.text,t.read());
});
for (const disconnect of [false,true]) test("Audit3 verify an exact shortcut restore with a separate launcher, lost reply="+disconnect,async ctx=>{
  ctx.mock.method(verificationClock,"wait",async()=>{});
  setup();
  const sc={...g,shortcut:true}, saved={name:sc.name,before:"--game",after:"mako-run %command% --game",pending:false};
  localStorage.setItem("decky-fsr:v1:15:shortcut:"+sc.id+":undo",JSON.stringify(saved));
  let value=saved.after, writes=0;
  w.SteamClient.Apps={
    RegisterForAppDetails:(_id:number,cb:Function)=>cb({strShortcutLaunchOptions:value,strShortcutExe:"flatpak"}),
    SetShortcutLaunchOptions:(_id:number,next:string)=>{
      writes++;
      value=next;
      if(disconnect) throw Error("disconnected");
    },
  };
  const undo=commitCombo(sc,value,saved.before,true,15,saved);
  if(disconnect){
    await assert.rejects(undo,/disconnected/);
    assert.deepEqual(backup(sc),saved);
    assert.equal(await confirmCombo(sc,value,15),true);
  }else await undo;
  assert.equal(value,saved.before);
  assert.equal(writes,1);
  assert.equal(backup(sc),null);
});

for (const mod of ["","O"]) for (const restore of [true,false])
  test("Audit17 an intervening journal keeps undo intact "+mod+" restore="+restore,async ctx=>{
    ctx.mock.method(verificationClock,"wait",async()=>{});
    const t=setup(), apps=w.SteamClient.Apps, send=apps.SetAppLaunchOptions;
    if (mod) await t.change(mod);
    if (restore) await t.change("C");
    const prior=backup(g), key="decky-fsr:layers:2:15:app:123:saving";
    const newer=JSON.stringify({raw:null,next:{base:"-manual"},combo:false,undo:null});
    apps.SetAppLaunchOptions=async (id:number,value:string)=>{
      await send(id,value);
      localStorage.setItem(key,newer);
      return true;
    };
    await assert.rejects(t.change("C",restore),/적용 기록/);
    assert.equal(localStorage.getItem(key),newer);
    if (restore) assert.deepEqual(backup(g),prior);
    else assert.equal(backup(g)?.pending,true);
  });
for (const kind of ["O","E","C"]) {
  test("Fix4 preserve a newer recovery record during a Steam reply " + kind,async()=>{
    const t=setup();
    if(kind==="C") await t.change("O");
    const key="decky-fsr:layers:2:15:app:123:saving";
    const apps=w.SteamClient.Apps, send=apps.SetAppLaunchOptions;
    const newer=JSON.stringify({raw:null,next:{base:"later"},combo:false,undo:null});
    apps.SetAppLaunchOptions=async (id:number,value:string)=>{
      await send(id,value);
      w.localStorage.setItem(key,newer);
      return true;
    };
    await assert.rejects(t.change(kind),/적용 기록/);
    assert.equal(w.localStorage.getItem(key),newer);
  });
}
test("Fix4 reject an Opti write if pending recovery changes during validation",async()=>{
  const t=setup(),key="decky-fsr:layers:2:15:app:123:saving";
  w.SteamClient.Apps.GetAppLaunchOptions=async()=>{
    w.localStorage.setItem(key,"newer");
    return t.read();
  };
  await assert.rejects(t.change("O"),/적용 기록/);
  assert.equal(t.read(),original);
  assert.equal(w.localStorage.getItem(key),"newer");
});
for (const prior of ["", "O", "E"]) {
  test("Fix5 reject pending history changed since preview " + (prior || "plain"), async () => {
    const t=setup();
    if(prior) await t.change(prior);
    const live=t.read(), plan=comboPlan(g,live,live,choice,st);
    const key="decky-fsr:layers:2:15:app:123:saving";
    const incoming=JSON.stringify({raw:w.localStorage.getItem(key.slice(0,-7)),next:{base:live,opti:{wanted:launchOptionFor("d3d12.dll")}},undo:null,combo:false});
    w.localStorage.setItem(key,incoming);
    await assert.rejects(commitCombo(g,live,plan.text,false,15,null,plan),/적용 기록/);
    assert.equal(t.read(),live);
    assert.equal(backup(g),null);
    assert.equal(w.localStorage.getItem(key),incoming);
  });
}


import {wrapZenless,zenlessMode} from "../src/zenless";
test("Zenless launcher edits retain Opti frame selection and restore the original", async()=>{
  const t=setup();
  const wanted=wrapZenless(launchOptionFor("d3d12.dll")+" -use-d3d12");
  const opti={wanted,frame:{choice,status:st}};
  const on=renderLayers({base:original,opti});
  await saveOpti(id,original,on,()=>true,opti);
  assert.match(t.read(),/mako-run/);
  const off=wrapZenless(wanted,false);
  await saveOpti(id,t.read(),mergeLaunchOptions(t.read(),off),()=>true,{wanted:off});
  assert.equal(zenlessMode(t.read()),false);
  assert.equal(t.read(),wrapZenless(on,false));
  await t.change("E");
  assert.equal(zenlessMode(t.read()),false);
  await t.change("E",true);
  await saveOpti(id,t.read(),mergeLaunchOptions(t.read(),wanted),()=>true,{wanted});
  assert.equal(t.read(),on);
  assert.equal(withoutOpti(id,t.read()),original);
});

for (const feature of ["O","E"]) test("temporary success cannot finalize " + feature, async()=>{
  const t=setup(), apps=w.SteamClient.Apps, write=apps.SetAppLaunchOptions;
  let writes=0;
  apps.SetAppLaunchOptions=(game:number,next:string)=>{
    writes++;void write(game,next);setTimeout(()=>void write(game,original),1400);
  };
  if(feature==="O"){
    const wanted=launchOptionFor("dxgi.dll");
    const res=await saveOpti(id,original,mergeLaunchOptions(original,wanted),()=>true,{wanted});
    assert.equal(res.state,"unconfirmed");
  }else await assert.rejects(t.change(feature),/저장/);
  assert.equal(writes,1);
  assert.equal(t.read(),original);
  assert.equal(withoutOpti(id,original),undefined);
});

for (const feature of ["C","O","E"]) test("async reply lost after Steam saved and restored "+feature,async ctx=>{
  ctx.mock.method(verificationClock,"wait",async()=>{});
  const t=setup(),apps=w.SteamClient.Apps,write=apps.SetAppLaunchOptions;
  let count=0;
  apps.SetAppLaunchOptions=async(...args:any[])=>{
    count++;
    await write(...args);
    throw Error("reply lost");
  };
  await t.change(feature);
  assert.notEqual(t.read(),original);
  assert.equal(count,1);
  await t.change(feature,true);
  assert.equal(t.read(),original);
  assert.equal(count,2);
  assert.equal(backup(g),null);
});

for (const mods of ["O","E","OE"]) test("exact combo rollback permits reapply with "+mods,async ctx=>{
  ctx.mock.method(verificationClock,"wait",async()=>{});
  const t=setup(),apps=w.SteamClient.Apps;
  for(const tab of mods+"C") await t.change(tab);
  const prior=backup(g)!;
  await apps.SetAppLaunchOptions(g.id,prior.before);
  const plan=comboPlan(g,t.read(),prior.before,{...choice,renderer:"lsfg"},st);
  assert.deepEqual(backup(g),prior);
  assert.equal(t.read(),prior.before);
  const send=apps.SetAppLaunchOptions;
  apps.SetAppLaunchOptions=()=>false;
  await assert.rejects(commitCombo(g,t.read(),plan.text,false,15,prior,plan),/거절/);
  assert.deepEqual(backup(g),prior);
  apps.SetAppLaunchOptions=send;
  await commitCombo(g,t.read(),plan.text,false,15,prior,plan);
  assert.match(t.read(),/\.lsfg %command%/);
  assert.doesNotMatch(t.read(),/mako-run/);
  await t.change("C",true);
  assert.equal(t.read(),prior.before);
  for(const tab of [...mods].reverse()) await t.change(tab,true);
  assert.equal(t.read(),original);
});
test("exact combo rollback can retry a silently ignored reapply",async ctx=>{
  ctx.mock.method(verificationClock,"wait",async()=>{});
  const t=setup(),apps=w.SteamClient.Apps;
  for(const k of "OEC") await t.change(k);
  const before=backup(g)!.before;
  await apps.SetAppLaunchOptions(g.id,before);
  const send=apps.SetAppLaunchOptions;
  apps.SetAppLaunchOptions=()=>true;
  await assert.rejects(t.change("C"),/저장 결과/);
  assert.equal(backup(g)?.pending,true);
  assert.equal(t.read(),before);
  apps.SetAppLaunchOptions=send;
  await t.change("C");
  assert.equal(backup(g)?.pending,false);
  await t.change("C",true);
  assert.equal(t.read(),before);
});
test("exact combo rollback blocks manual edits, changed backups and unrelated transactions",async ctx=>{
  ctx.mock.method(verificationClock,"wait",async()=>{});
  const t=setup(),apps=w.SteamClient.Apps;
  await t.change("O");await t.change("C");
  const prior=backup(g)!;
  await apps.SetAppLaunchOptions(g.id,prior.before);
  const preview=()=>comboPlan(g,t.read(),prior.before,choice,st);
  const plan=preview();
  t.edit();
  assert.throws(preview);
  await assert.rejects(commitCombo(g,prior.before,plan.text,false,15,prior,plan),/다시 읽/);
  assert.equal(t.read(),prior.before+" -manual");
  await apps.SetAppLaunchOptions(g.id,prior.before);
  const k="decky-fsr:v1:15:app:123:undo";
  w.localStorage.setItem(k,JSON.stringify({...prior,after:"-different"}));
  assert.throws(preview);
  w.localStorage.setItem(k,JSON.stringify(prior));
  w.localStorage.setItem("decky-fsr:layers:2:15:app:123:saving",JSON.stringify({combo:false,task:"other"}));
  assert.throws(preview);
  assert.deepEqual(backup(g),prior);
  assert.equal(t.read(),prior.before);
});

for (const mods of ["OE","EO","OE-remove","EO-remove"]) test("other tab after exact confirmed rollback "+mods,async ctx=>{
  ctx.mock.method(verificationClock,"wait",async()=>{});
  const t=setup(),apps=w.SteamClient.Apps;
  const first=mods[0], second=mods[1], remove=mods.includes("remove");
  await t.change(first);
  if(remove)await t.change(second);
  await t.change("C");
  const prior=backup(g)!;
  await apps.SetAppLaunchOptions(g.id,prior.before);
  await t.change(second,remove);
  assert.doesNotMatch(t.read(),/PROTON_FSR4|mako-run/);
  assert.match(t.read(),first==="O"?/dxgi=n,b/:/version=n,b/);
  assert.equal(backup(g),null);
  if(!remove)await t.change(second,true);
  await t.change(first,true);
  assert.equal(t.read(),original);
});

for(const order of ["OE","EO"]) test("retry same tab after ignored post-rollback write "+order,async ctx=>{
  ctx.mock.method(verificationClock,"wait",async()=>{});
  const t=setup(),apps=w.SteamClient.Apps,send=apps.SetAppLaunchOptions;
  await t.change(order[0]);await t.change("C");
  const prior=backup(g)!;
  await send(g.id,prior.before);
  let calls=0;
  apps.SetAppLaunchOptions=()=>{calls++;return true};
  await assert.rejects(t.change(order[1]));
  assert.equal(calls,1);
  assert.deepEqual(backup(g),prior);
  assert.equal(t.read(),prior.before);
  apps.SetAppLaunchOptions=send;
  await assert.rejects(t.change("C"));
  assert.equal(t.read(),prior.before);
  await t.change(order[1]);
  assert.match(t.read(),/dxgi=n,b/);
  assert.match(t.read(),/version=n,b/);
  assert.doesNotMatch(t.read(),/mako-run/);
  await t.change(order[1],true);await t.change(order[0],true);
  assert.equal(t.read(),original);
});

for (const wrapper of ["~/.lsfg", "/home/deck/.local/bin/mako-run", '"$HOME/.local/bin/mako-launch"']) {
  test("external wrapper survives every tab and restore order: " + wrapper, async ctx => {
    ctx.mock.method(verificationClock,"wait",async()=>{});
    const start = original.replace("%command%",wrapper+" %command%");
    const status = {...st,lsfgProfile:wrapper==="~/.lsfg"};
    for (const add of orders) for (const remove of orders) {
      const t = setup(start,status);
      for (const [index,k] of [...(add + remove)].entries()) {
        await t.change(k,index >= add.length);
        assert.equal(t.read().split(wrapper).length,2);
        assert.equal(t.read().match(/%command%/g)?.length,1);
        assert.equal(frameStatus(g,t.read(),status).externalFrame,wrapper==="~/.lsfg"?"lsfg":"mako");
      }
      assert.equal(t.read(),start);
    }
  });
}
test("external toggle rebases only the wrapper, never a custom edit or an owned renderer",async ctx=>{
  ctx.mock.method(verificationClock,"wait",async()=>{});
  const t=setup("~/.lsfg %command%", {...st,lsfgProfile:true});
  await t.change("C"); await t.change("E"); await t.change("O");
  t.external(t.read().replace("~/.lsfg ",""));
  assert.equal(reconcile(g,t.read()),true);
  assert.equal(frameStatus(g,t.read(),st).externalFrame,undefined);
  t.external(t.read().replace("%command%","mako-run %command%"));
  assert.equal(reconcile(g,t.read()),true);
  assert.equal(frameStatus(g,t.read(),st).externalFrame,"mako");
  for(const k of "OCE") await t.change(k,true);
  assert.equal(t.read(),"mako-run %command%");
  const owned=setup();
  await owned.change("C");
  assert.equal(frameStatus(g,owned.read(),st).externalFrame,undefined);
  owned.edit();
  assert.equal(reconcile(g,owned.read()),false);
});
test("Opti frame preview keeps an existing wrapper despite saved preferences, auto profiles and MLFG",async ctx=>{
  ctx.mock.method(verificationClock,"wait",async()=>{});
  for(const wrapper of ["~/.lsfg", "/home/deck/.local/bin/mako-run"]){
    const start="MANGOHUD=1 "+wrapper+" %command% -dx12";
    const t=setup(start), wanted=launchOptionFor("dxgi.dll");
    const status=frameStatus(g,start,{...st,lsfgProfile:wrapper==="~/.lsfg"});
    const saved={...defaults,renderer:wrapper==="~/.lsfg"?"mako" as const:"lsfg" as const};
    const expected=mergeLaunchOptions(start,wanted);
    assert.equal(framePlan(start,wanted,saved,status).text,expected);
    const result=await saveOpti(id,start,expected,()=>true,{wanted,frame:{status,choice:saved}});
    assert.equal(result.state,"confirmed");
    assert.equal(t.read(),expected);
    await t.change("O",true);
    assert.equal(t.read(),start);
    assert.doesNotMatch(comboPlan(g,start,start,{...defaults,mlfg:true},status).text,/MLFG/);
  }
});
test("frame detection ignores env operands and game arguments",()=>{
  setup();
  for(const text of ["env --chdir ~/.lsfg %command% mako-run","bwrap --setenv GAME mako-run %command% ~/.lsfg"])
    assert.equal(frameStatus(g,text,st).externalFrame,undefined);
});

test("FrameAudit 1 same-user /var/home wrappers survive FSR and profile detection",()=>{
  setup();
  for(const [path,kind] of [["/var/home/deck/.lsfg","lsfg"],["/var/home/deck/.local/bin/mako-run","mako"]]){
    const text=path+" %command%";
    const status={...st,lsfgProfile:kind==="lsfg"};
    assert.equal(frameStatus(g,text,status).externalFrame,kind);
    assert.ok(comboPlan(g,text,text,choice,status).text.endsWith(text));
    assert.equal(frameStatus(g,text.replace("/deck/","/old/"),status).externalFrame,undefined);
  }
});

import {frameEdit} from "../src/commands";
test("FrameAudit 2 sync external changes through both Zenless launch modes and argument-only backups",()=>{
  for (const skip of [true,false]){
    const start=wrapZenless("FOO=1 ~/.lsfg %command% -dx12",skip);
    const end=wrapZenless("FOO=1 %command% -dx12",skip);
    const edit=frameEdit(start,end);
    assert.equal(edit?.(start),end);
    assert.equal(edit?.("~/.lsfg %command%"),"%command%");
    assert.equal(frameEdit(start,wrapZenless("FOO=1 %command% -dx12",!skip)),undefined);
  }
  const add=frameEdit("A=1 %command% -windowed","A=1 ~/.lsfg %command% -windowed");
  assert.equal(add?.("-windowed"),"~/.lsfg %command% -windowed");
  assert.equal(add?.("env A=1"),undefined);
});

test("FrameAudit 3 a new wrapper with unrelated Steam edits is visible but never adopted",async ctx=>{
  ctx.mock.method(verificationClock,"wait",async()=>{});
  const start="%command% -dx12", t=setup(start);
  const plan=comboPlan(g,start,start,defaults,st);
  await commitCombo(g,start,plan.text,false,15,null,plan);
  const saved=backup(g);
  t.external(t.read().replace("%command%","~/.lsfg %command%")+" -custom");
  assert.equal(reconcile(g,t.read()),false);
  assert.deepEqual(backup(g),saved);
  assert.equal(frameStatus(g,t.read(),st).externalFrame,"lsfg");
  await assert.rejects(t.change("E"));
  assert.deepEqual(backup(g),saved);
});

for (const tab of ["Opti","Eclipse"]) test("FrameAudit 4 "+tab+" legacy restore cannot erase external wrappers",async ctx=>{
  ctx.mock.method(verificationClock,"wait",async()=>{});
  const before='WINEDLLOVERRIDES="dxgi=n,b" ~/.lsfg %command%';
  const t=setup(before);
  const stale="mako-run %command%";
  w.backend=(name:string)=>name==="eclipse_launch_task"
    ? {appid:id,task_id:"legacy",phase:"restore_launch_pending",options:stale,allowed:[before,stale]}
    : {ok:true};
  const action=()=>tab==="Opti"?saveOpti(id,before,stale,()=>true):syncLaunch(id,true);
  await assert.rejects(action,/프레임 생성/);
  assert.equal(t.read(),before);
  await saveOpti(id,before,"~/.lsfg %command%",()=>true);
  assert.equal(t.read(),"~/.lsfg %command%");
});

test("FrameAudit 5 interruption between layer and backup saves can recover without a Steam write",async ctx=>{
  ctx.mock.method(verificationClock,"wait",async()=>{});
  const t=setup("~/.lsfg %command%",{...st,lsfgProfile:true});
  await t.change("C");await t.change("O");
  t.external(t.read().replace("~/.lsfg ",""));
  const store=w.localStorage, set=store.setItem;
  let writes=0;
  w.SteamClient.Apps.SetAppLaunchOptions=()=>{writes++;return false;};
  store.setItem=(k:string,v:string)=>{
    if(k.endsWith(":undo"))throw Error("quota");
    set(k,v);
  };
  assert.throws(()=>reconcile(g,t.read()),/저장할 공간이 부족/);
  store.setItem=set;
  assert.ok(store.getItem("decky-fsr:layers:2:15:app:123:saving"));
  assert.ok(reconcile(g,t.read()));
  assert.equal(store.getItem("decky-fsr:layers:2:15:app:123:saving"),null);
  assert.equal(backup(g)?.after,t.read());
  assert.doesNotMatch(backup(g)!.before,/lsfg/);
  assert.equal(writes,0);
});

test("FrameAudit 6 preserve non-wrapper spacing when another plugin changes a renderer",()=>{
  const body="FOO='a  b'\t\tgamemoderun   %command%   -title 'one   two'  ";
  const withMako=body.replace("%command%","mako-run %command%");
  const withLsfg=body.replace("%command%","~/.lsfg %command%");
  assert.equal(frameEdit("mako-run %command%", "~/.lsfg %command%")?.(withMako),withLsfg);
  assert.equal(frameEdit(withMako,body)?.(withMako),body);
  assert.equal(frameEdit(body,withLsfg)?.(body),withLsfg);
  assert.equal(frameEdit(body,withLsfg.trim()),undefined);
  assert.equal(frameEdit(body,withLsfg.replace("one   two","one two")),undefined);
});

test("FrameFix4 reverting via combo leaves no orphan blocking external frame updates", async ctx=>{
  ctx.mock.method(verificationClock,"wait",async()=>{});
  for (const mod of ["O","E"]) {
    setup();
    const base = comboPlan(g,"%command%","%command%",defaults,st).text;
    const t = setup(base);
    await t.change(mod);
    const original = t.read();
    await t.change("C");
    assert.match(t.read(),/mako-run/);
    const plan = comboPlan(g,t.read(),original,defaults,st);
    assert.equal(plan.text,original);
    await commitCombo(g,t.read(),plan.text,false,15,backup(g),plan);
    assert.equal(backup(g),null);
    t.external(t.read().replace("%command%","~/.lsfg %command%"));
    assert.equal(reconcile(g,t.read()),true);
    await t.change(mod,true);
    assert.equal(t.read(),base.replace("%command%","~/.lsfg %command%"));
  }
});

test("FrameFix4 interrupted return to baseline recovers without losing mod or external wrappers",async ctx=>{
  ctx.mock.method(verificationClock,"wait",async()=>{});
  setup();
  const base=comboPlan(g,"%command%","%command%",defaults,st).text;
  const t=setup(base);
  await t.change("O");
  await t.change("E");
  const original=t.read();
  await t.change("C");
  const plan=comboPlan(g,t.read(),original,defaults,st);
  assert.equal(plan.text,original);
  const store=w.localStorage, write=store.setItem;
  store.setItem=(k:string,v:string)=>{
    if(k==="decky-fsr:layers:2:15:app:123") throw Error("storage busy");
    write(k,v);
  };
  await assert.rejects(commitCombo(g,t.read(),plan.text,false,15,backup(g),plan),{message:historyUnavailable});
  store.setItem=write;
  assert.equal(t.read(),original);
  assert.ok(reconcile(g,t.read()));
  assert.equal(backup(g),null);
  t.external(t.read().replace("%command%","mako-run %command%"));
  assert.ok(reconcile(g,t.read()));
  await t.change("E",true);
  await t.change("O",true);
  assert.equal(t.read(),base.replace("%command%","mako-run %command%"));
});
