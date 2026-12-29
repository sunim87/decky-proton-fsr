import { test, beforeEach, afterEach, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { Router } from "@decky/ui";
import { PluginManager } from "../src/overlay/util/pluginMain";
import { Backend } from "../src/overlay/util/backend";
import { Settings, RunningApps } from "../src/overlay/util/settings";
import { Config } from "../src/overlay/util/config";
import { ParamName as P } from "../src/overlay/util/enum";
import { prefStore } from "../src/overlay/util/perfStore";

const glob = globalThis as any;
const router = Router as any;
let saved:any, channel:string;
beforeEach(()=>{
  glob.window=glob;
  router.MainRunningApp=undefined;
  channel="main";
  saved={};
  glob.SystemPerfStore={
    msgSettingsGlobal:{perf_overlay_level:1},
    SetPerfOverlayLevel(n:number){this.msgSettingsGlobal.perf_overlay_level=n;}
  };
  glob.backend=async(method:string,arg:any)=>{
    if(method==="get_settings")return structuredClone(saved);
    if(method==="set_settings")saved=structuredClone(arg);
    if(method==="get_steamChannel")return channel;
    if(method==="get_steamIndex")return 2;
    return true;
  };
});
afterEach(async()=>{await PluginManager.unregister()});
const perf = prefStore as any;

test("a lost read releases the caller and a late reply cannot replace the next result",async t=>{
  const original=glob.backend;
  let reply!:(level:number)=>void;
  const stalled=new Promise<number>(resolve=>{ reply=resolve; });
  glob.backend=async()=>stalled;
  t.mock.timers.enable({apis:["setTimeout"]});
  const pending=Backend.getSteamIndex();
  const failed=assert.rejects(pending,/get_steamIndex.*응답 시간 초과/);
  t.mock.timers.tick(5001);
  await failed;
  glob.backend=original;
  const next=Backend.getSteamIndex();
  reply(4);
  assert.equal(await next,2);
});

test("a late channel response from a closed editor does not replace the active schema",async()=>{
  const original=glob.backend;
  let begin!:()=>void, release!:(branch:string)=>void;
  const firstRead=new Promise<void>(resolve=>{begin=resolve;});
  const delayed=new Promise<string>(resolve=>{release=resolve;});
  glob.backend=async(method:string,arg:any)=>{
    if(method==="get_steamChannel"){begin();return delayed;}
    return original(method,arg);
  };
  const old=PluginManager.register();
  await firstRead;
  await PluginManager.unregister();
  glob.backend=original;
  channel="rel";
  await PluginManager.register();
  assert.equal(Config.paramList[P.fps_metrics],undefined);
  release("main");
  await old;
  assert.equal(Config.paramList[P.fps_metrics],undefined);
  assert.equal(Settings.getSettings(2).paramMap.fps_metrics,undefined);
});

test("a failed startup cannot replay unsaved edits from a previous closed editor",async()=>{
  const original=glob.backend;
  await PluginManager.register();
  glob.backend=async(method:string,arg:any)=>method==="set_settings"?false:original(method,arg);
  Settings.setCurrentTabRoute("CPU");
  assert.equal(await Backend.flush(),false);
  assert.equal(await PluginManager.unregister(),false);
  saved={currentTabRoute:"GPU"};
  glob.backend=async(method:string,arg:any)=>{
    if(method==="get_steamChannel")throw Error("startup interrupted");
    return original(method,arg);
  };
  await assert.rejects(PluginManager.register(),/startup interrupted/);
  await PluginManager.unregister();
  assert.deepEqual(saved,{currentTabRoute:"GPU"});
});

test("extra teardown events after a failed final save do not retry a stale snapshot",async()=>{
  await PluginManager.register();
  const original=glob.backend;
  glob.backend=async(method:string,arg:any)=>method==="set_settings"?false:original(method,arg);
  Settings.setCurrentTabRoute("CPU");
  await Backend.flush();
  assert.equal(await PluginManager.unregister(),false);
  saved={currentTabRoute:"GPU"};
  glob.backend=original;
  await PluginManager.unregister();
  assert.deepEqual(saved,{currentTabRoute:"GPU"});
});

test("a file-only level received during a game switch still updates the editor",async()=>{
  delete glob.SystemPerfStore;
  router.MainRunningApp={appid:123};
  saved={perAppSetting:{"0":{overwrite:false,index:1},"456":{overwrite:true,index:4}}};
  let level=2;
  const rpc=glob.backend;
  glob.backend=async(method:string,arg:any)=>method==="get_steamIndex"?level:rpc(method,arg);
  await PluginManager.register();
  await perf.poll();
  router.MainRunningApp={appid:456};
  level=3;
  await perf.poll();
  await perf.poll();
  assert.equal(Settings.getSettingsIndex(),3);
  assert.equal(Settings.perAppIndex(),4);
  router.MainRunningApp={};
  level=0;
  await perf.poll();
  router.MainRunningApp={appid:456};
  RunningApps.pollActive();
  await perf.poll();
  assert.equal(Settings.getSettingsIndex(),0);
  await Settings.saveSettingsToStorage();
  assert.equal(saved.perAppSetting["456"].index,4);
  assert.equal(saved.perAppSetting["0"].index,1);
});

test("late profile controls after unregister cannot change Steam or preferences",async()=>{
  router.MainRunningApp={appid:123};
  await PluginManager.register();
  await PluginManager.unregister();
  Settings.chooseLevel(4,"123");
  Settings.setPerAppOverWrite(true,"123");
  await Backend.flush();
  assert.equal(prefStore.getSteamIndex(),2);
  assert.deepEqual(saved,{});
});

for (const request of ["level","toggle"]) {
  test("a late " + request + " acknowledgement cannot overwrite the next game's level",async()=>{
    router.MainRunningApp={appid:123};
    saved={perAppSetting:{"0":{overwrite:false,index:4},"123":{overwrite:true,index:2},"456":{overwrite:true,index:1}}};
    await PluginManager.register();
    const store=glob.SystemPerfStore;
    const setter=store.SetPerfOverlayLevel;
    let delayed!:number;
    store.SetPerfOverlayLevel=(value:number)=>{ delayed=value; };
    if(request==="level") Settings.chooseLevel(3,"123");
    else Settings.setPerAppOverWrite(false,"123");
    router.MainRunningApp={appid:456};
    store.SetPerfOverlayLevel=setter;
    RunningApps.pollActive();
    assert.equal(prefStore.getSteamIndex(),1);
    store.msgSettingsGlobal.perf_overlay_level=delayed;
    await perf.poll();
    await Backend.flush();
    assert.equal(saved.perAppSetting["456"].index,1);
    assert.equal(saved.perAppSetting["123"].index,2);
    assert.equal(saved.perAppSetting["123"].overwrite,true);
    assert.equal(Settings.getSettingsIndex(),1);
    assert.equal(prefStore.getSteamIndex(),1);
    // Once consumed, the same level can still be selected manually.
    store.msgSettingsGlobal.perf_overlay_level=delayed;
    await perf.poll();
    await Backend.flush();
    assert.equal(saved.perAppSetting["456"].index,request==="level"?3:4);
  });
}

test("an intermediate Steam level cannot release a late request into the next game",async()=>{
  router.MainRunningApp={appid:123};
  saved={perAppSetting:{"0":{overwrite:false,index:4},"123":{overwrite:true,index:2},"456":{overwrite:true,index:1}}};
  await PluginManager.register();
  const store=glob.SystemPerfStore, setter=store.SetPerfOverlayLevel;
  let delayed!:number;
  store.SetPerfOverlayLevel=(value:number)=>{ delayed=value; };
  Settings.chooseLevel(3,"123");
  store.msgSettingsGlobal.perf_overlay_level=0;
  await perf.poll();
  store.SetPerfOverlayLevel=setter;
  router.MainRunningApp={appid:456};
  RunningApps.pollActive();
  store.msgSettingsGlobal.perf_overlay_level=delayed;
  await perf.poll();
  await Backend.flush();
  assert.equal(saved.perAppSetting["456"].index,1);
  assert.equal(prefStore.getSteamIndex(),1);
});

for(const state of ["late","expired","replaced"]) test("rapid editor reopen filters only pending Steam replies on the same store "+state,async t=>{
  let now=100;
  t.mock.method(performance,"now",()=>now);
  router.MainRunningApp={appid:123};
  saved={perAppSetting:{"0":{overwrite:false,index:4},"123":{overwrite:true,index:2},"456":{overwrite:true,index:1}}};
  await PluginManager.register();
  const store=glob.SystemPerfStore, setter=store.SetPerfOverlayLevel;
  let delayed!:number;
  store.SetPerfOverlayLevel=(value:number)=>{ delayed=value; };
  Settings.chooseLevel(3,"123");
  await PluginManager.unregister();
  store.SetPerfOverlayLevel=setter;
  if(state==="replaced") glob.SystemPerfStore={...store,msgSettingsGlobal:{perf_overlay_level:1}};
  if(state==="expired") now+=2000;
  router.MainRunningApp={appid:456};
  await PluginManager.register();
  glob.SystemPerfStore.msgSettingsGlobal.perf_overlay_level=delayed;
  await perf.poll();
  await Backend.flush();
  const expected=state==="late"?1:3;
  assert.equal(saved.perAppSetting["456"].index,expected);
  assert.equal(prefStore.getSteamIndex(),expected);
});

for (const change of ["intermediate","unavailable","replaced","next poll","app poll first"]) {
  test("a transient Steam read cannot release an old click into another game: "+change,async()=>{
    router.MainRunningApp={appid:123};
    saved={perAppSetting:{"0":{overwrite:false,index:4},"123":{overwrite:true,index:2},"456":{overwrite:true,index:1}}};
    await PluginManager.register();
    const store=glob.SystemPerfStore, setter=store.SetPerfOverlayLevel;
    const replacement={...store,msgSettingsGlobal:{perf_overlay_level:2}};
    let delayed!:number;
    store.SetPerfOverlayLevel=(value:number)=>{
      delayed=value;
      if(change==="intermediate") store.msgSettingsGlobal.perf_overlay_level=0;
      if(change==="unavailable") delete glob.SystemPerfStore;
      if(change==="replaced") glob.SystemPerfStore=replacement;
    };
    Settings.chooseLevel(3,"123");
    store.SetPerfOverlayLevel=setter;
    if(change==="next poll" || change==="app poll first"){
      glob.SystemPerfStore=replacement;
      if(change==="next poll") await perf.poll();
    } else glob.SystemPerfStore=store;
    router.MainRunningApp={appid:456};
    RunningApps.pollActive();
    if(change==="app poll first") await perf.poll();
    if(change==="next poll" || change==="app poll first"){
      glob.SystemPerfStore=store;
      await perf.poll();
    }
    store.msgSettingsGlobal.perf_overlay_level=delayed;
    await perf.poll();
    await Backend.flush();
    assert.equal(saved.perAppSetting["456"].index,1);
    assert.equal(prefStore.getSteamIndex(),1);
  });
}

for(const sampled of [false,true]) test("a matching intermediate game level cannot release an earlier Steam request, sampled="+sampled,async()=>{
  router.MainRunningApp={appid:123};
  saved={perAppSetting:{"0":{overwrite:false,index:1},"123":{overwrite:true,index:2},"456":{overwrite:true,index:3}}};
  await PluginManager.register();
  const store=glob.SystemPerfStore, setter=store.SetPerfOverlayLevel;
  let delayed!:number;
  store.SetPerfOverlayLevel=(value:number)=>{ delayed=value; };
  Settings.chooseLevel(3,"123");
  store.SetPerfOverlayLevel=setter;
  router.MainRunningApp={appid:456};
  RunningApps.pollActive();
  if(sampled) await perf.poll();
  assert.equal(prefStore.getSteamIndex(),3);
  router.MainRunningApp=undefined;
  RunningApps.pollActive();
  assert.equal(prefStore.getSteamIndex(),1);
  store.msgSettingsGlobal.perf_overlay_level=delayed;
  await perf.poll();
  await Backend.flush();
  assert.equal(saved.perAppSetting["0"].index,1);
  assert.equal(prefStore.getSteamIndex(),1);
});

test("several superseded level and profile requests cannot overwrite the latest choice",async()=>{
  router.MainRunningApp={appid:123};
  saved={perAppSetting:{"0":{overwrite:false,index:4},"123":{overwrite:true,index:2}}};
  await PluginManager.register();
  const store=glob.SystemPerfStore;
  const setter=store.SetPerfOverlayLevel;
  const delayed:number[]=[];
  store.SetPerfOverlayLevel=(value:number)=>{ delayed.push(value); };
  Settings.chooseLevel(3,"123");
  Settings.setPerAppOverWrite(false,"123");
  store.SetPerfOverlayLevel=setter;
  Settings.chooseLevel(1,"123");
  assert.deepEqual(delayed,[2,3]);
  for (const value of delayed) {
    store.msgSettingsGlobal.perf_overlay_level=value;
    await perf.poll();
    await Backend.flush();
    assert.equal(prefStore.getSteamIndex(),1);
    assert.equal(Settings.getSettingsIndex(),1);
    assert.equal(saved.perAppSetting["123"].index,1);
    assert.equal(saved.perAppSetting["123"].overwrite,true);
    assert.equal(saved.perAppSetting["0"].index,4);
  }
  // Both old acknowledgements have been consumed. Steam controls are live.
  store.msgSettingsGlobal.perf_overlay_level=2;
  await perf.poll();
  await Backend.flush();
  assert.equal(saved.perAppSetting["123"].index,3);
});

test("a brief Steam outage during a game switch does not release a late write into the new profile",async()=>{
  router.MainRunningApp={appid:123};
  saved={perAppSetting:{"0":{overwrite:false,index:4},"123":{overwrite:true,index:2},"456":{overwrite:true,index:1}}};
  await PluginManager.register();
  const store=glob.SystemPerfStore;
  const setter=store.SetPerfOverlayLevel;
  store.SetPerfOverlayLevel=()=>undefined;
  Settings.chooseLevel(3,"123");
  delete glob.SystemPerfStore;
  await perf.poll();
  router.MainRunningApp={appid:456};
  RunningApps.pollActive();
  store.SetPerfOverlayLevel=setter;
  glob.SystemPerfStore=store;
  await perf.poll();
  assert.equal(prefStore.getSteamIndex(),1);
  store.msgSettingsGlobal.perf_overlay_level=2;
  await perf.poll();
  await Backend.flush();
  assert.equal(prefStore.getSteamIndex(),1);
  assert.equal(saved.perAppSetting["456"].index,1);
  assert.equal(saved.perAppSetting["123"].index,2);
});

for (const request of ["level","toggle"]) {
  test("a delayed "+request+" input after store replacement wins over automatic profile reloading",async()=>{
    router.MainRunningApp={appid:123};
    saved={perAppSetting:{"0":{overwrite:false,index:4},"123":{overwrite:true,index:2}}};
    await PluginManager.register();
    let requested!:number;
    const store=glob.SystemPerfStore={
      msgSettingsGlobal:{perf_overlay_level:1},
      SetPerfOverlayLevel(value:number){requested=value;}
    };
    if (request==="toggle") Settings.setPerAppOverWrite(false,"123");
    else Settings.chooseLevel(3,"123");
    // Cover a first poll both before and after the new store acknowledges.
    if (request==="toggle") await perf.poll();
    assert.equal(Settings.getSettingsIndex(),2);
    assert.equal(Settings.perAppOverWrite(),true);
    store.msgSettingsGlobal.perf_overlay_level=requested;
    await perf.poll();
    await Backend.flush();
    assert.equal(Settings.perAppOverWrite(),request==="level");
    assert.equal(Settings.getSettingsIndex(),request==="level"?3:4);
    assert.equal(saved.perAppSetting["123"].index,request==="level"?3:2);
    assert.equal(saved.perAppSetting["0"].index,4);
  });
}

test("a delayed profile application refreshes the editor even if Steam returns to its previous sample",async()=>{
  saved={perAppSetting:{"0":{overwrite:false,index:2},"123":{overwrite:true,index:2}}};
  await PluginManager.register();
  const store=glob.SystemPerfStore;
  // An intermediate Steam level is observed by the app listener but never by the store poll.
  store.msgSettingsGlobal.perf_overlay_level=3;
  store.SetPerfOverlayLevel=()=>undefined;
  router.MainRunningApp={appid:123};
  RunningApps.pollActive();
  assert.equal(Settings.getSettingsIndex(),4);
  store.msgSettingsGlobal.perf_overlay_level=1;
  await perf.poll();
  assert.equal(prefStore.getSteamIndex(),2);
  assert.equal(Settings.getSettingsIndex(),2);
  assert.equal(Settings.perAppIndex(),2);
});

test("ignoring a level request cannot move the editor or write a phantom profile",async()=>{
  saved={perAppSetting:{"0":{overwrite:false,index:2}}};
  await PluginManager.register();
  glob.SystemPerfStore.SetPerfOverlayLevel=()=>undefined;
  Settings.chooseLevel(4,"0");
  await perf.poll();
  await Backend.flush();
  assert.equal(Settings.getSettingsIndex(),2);
  assert.equal(saved.perAppSetting["0"].index,2);
  glob.SystemPerfStore.msgSettingsGlobal.perf_overlay_level=3;
  await perf.poll();
  await Backend.flush();
  assert.equal(Settings.getSettingsIndex(),4);
  assert.equal(saved.perAppSetting["0"].index,4);
});

test("an expired outgoing request cannot hide an ordinary Steam change",async t=>{
  let now=100;
  t.mock.method(performance,"now",()=>now);
  router.MainRunningApp={appid:123};
  saved={perAppSetting:{"0":{overwrite:false,index:2},"123":{overwrite:true,index:2}}};
  await PluginManager.register();
  glob.SystemPerfStore.SetPerfOverlayLevel=()=>undefined;
  Settings.chooseLevel(3,"123");
  router.MainRunningApp=null;
  RunningApps.pollActive();
  now+=2000;
  glob.SystemPerfStore.msgSettingsGlobal.perf_overlay_level=2;
  await perf.poll();
  await Backend.flush();
  assert.equal(saved.perAppSetting["0"].index,3);
});

test("a new profile toggle still completes when the outgoing game acknowledges first",async()=>{
  router.MainRunningApp={appid:123};
  saved={perAppSetting:{"0":{overwrite:false,index:4},"123":{overwrite:true,index:2},"456":{overwrite:true,index:2}}};
  await PluginManager.register();
  glob.SystemPerfStore.SetPerfOverlayLevel=()=>undefined;
  Settings.chooseLevel(3,"123");
  router.MainRunningApp={appid:456};
  RunningApps.pollActive();
  Settings.setPerAppOverWrite(false,"456");
  glob.SystemPerfStore.msgSettingsGlobal.perf_overlay_level=2;
  await perf.poll();
  await perf.poll();
  glob.SystemPerfStore.msgSettingsGlobal.perf_overlay_level=3;
  await perf.poll();
  await Backend.flush();
  assert.equal(saved.perAppSetting["456"].overwrite,false);
  assert.equal(saved.perAppSetting["456"].index,2);
  assert.equal(Settings.getSettingsIndex(),4);
});

test("a foreground change during the Steam setter cannot save against the new game",async()=>{
  router.MainRunningApp={appid:123};
  saved={perAppSetting:{"0":{overwrite:false,index:2},"456":{overwrite:true,index:4}}};
  await PluginManager.register();
  const store=glob.SystemPerfStore;
  const setter=store.SetPerfOverlayLevel;
  store.SetPerfOverlayLevel=(value:number)=>{
    setter.call(store,value);
    router.MainRunningApp={appid:456};
  };
  Settings.chooseLevel(3,"123");
  RunningApps.pollActive();
  await Backend.flush();
  assert.equal(saved.perAppSetting["456"].index,4);
  assert.equal(prefStore.getSteamIndex(),4);
});

test("a deferred profile toggle only commits after Steam actually changes level",async()=>{
  router.MainRunningApp={appid:123};
  saved={perAppSetting:{"0":{overwrite:false,index:4},"123":{overwrite:true,index:2}}};
  await PluginManager.register();
  glob.SystemPerfStore.SetPerfOverlayLevel=()=>undefined;
  Settings.setPerAppOverWrite(false);
  await perf.poll();
  await Backend.flush();
  assert.equal(Settings.perAppOverWrite(),true);
  assert.equal(saved.perAppSetting["123"].overwrite,true);
  assert.equal(Settings.getSettingsIndex(),2);
  glob.SystemPerfStore.msgSettingsGlobal.perf_overlay_level=3;
  await perf.poll();
  await Backend.flush();
  assert.equal(Settings.perAppOverWrite(),false);
  assert.equal(Settings.getSettingsIndex(),4);
  assert.equal(saved.perAppSetting["123"].index,2);
  assert.equal(saved.perAppSetting["0"].index,4);
});

test("loading a saved level that Steam silently ignores leaves the live level editable",async()=>{
  saved={perAppSetting:{"0":{overwrite:false,index:4}}};
  glob.SystemPerfStore.SetPerfOverlayLevel=()=>undefined;
  await PluginManager.register();
  await perf.poll();
  assert.equal(Settings.getSettingsIndex(),2);
  assert.equal(Settings.perAppIndex(),4);
});

test("a rejected Steam promise cannot confirm a later manual level change as a profile toggle",async()=>{
  router.MainRunningApp={appid:123};
  saved={perAppSetting:{"0":{overwrite:false,index:4},"123":{overwrite:true,index:2}}};
  await PluginManager.register();
  glob.SystemPerfStore.SetPerfOverlayLevel=()=>Promise.reject(Error("Steam busy"));
  Settings.setPerAppOverWrite(false);
  await new Promise(resolve=>setImmediate(resolve));
  glob.SystemPerfStore.msgSettingsGlobal.perf_overlay_level=3;
  await perf.poll();
  await Backend.flush();
  assert.equal(saved.perAppSetting["123"].overwrite,true);
  assert.equal(saved.perAppSetting["123"].index,4);
});

test("a profile request still pending at game switch cannot disable the previous override",async()=>{
  router.MainRunningApp={appid:123};
  saved={perAppSetting:{"0":{overwrite:false,index:4},"123":{overwrite:true,index:2}}};
  await PluginManager.register();
  const setter=glob.SystemPerfStore.SetPerfOverlayLevel;
  glob.SystemPerfStore.SetPerfOverlayLevel=()=>undefined;
  Settings.setPerAppOverWrite(false);
  router.MainRunningApp={appid:456};
  glob.SystemPerfStore.SetPerfOverlayLevel=setter;
  RunningApps.pollActive();
  await perf.poll();
  await Backend.flush();
  assert.equal(saved.perAppSetting["123"].overwrite,true);
  assert.equal(saved.perAppSetting["123"].index,2);
  assert.equal(prefStore.getSteamIndex(),4);
});

test("a failed initial file read still allows Steam to reconnect and load the saved level",async()=>{
  const steam=glob.SystemPerfStore;
  delete glob.SystemPerfStore;
  const rpc=glob.backend;
  saved={perAppSetting:{"0":{overwrite:false,index:3}}};
  glob.backend=async(method:string,arg:any)=>{
    if(method==="get_steamIndex")throw Error("initial read failed");
    return rpc(method,arg);
  };
  await PluginManager.register();
  assert.equal(prefStore.getSteamIndex(),-1);
  glob.SystemPerfStore=steam;
  await perf.poll();
  assert.equal(prefStore.getSteamIndex(),3);
  assert.equal(Settings.getSettingsIndex(),3);
});
function mockDiscovery(t:TestContext, searches:object) {
  const find = perf.findFactory.bind(perf);
  return t.mock.method(perf,"findFactory",()=>find(searches));
}
function steamClass(get:()=>unknown) {
  return class SteamPerformance {
    static Get() { return get(); }
    SetPerfOverlayLevel() { throw Error("use the active instance"); }
  };
}

for(const branch of ["main","rel"]){
  test(branch+" supports all five levels and configurable parameters",async()=>{
    channel=branch;
    await PluginManager.register();
    for(let i=0;i<5;i++){
      assert.equal(Settings.toMangoConfig(i).trim(),"preset="+i);
      for(const [key,def] of Object.entries(Config.paramList)){
        assert.equal(def.name,key);
        const values=Settings.getDefaultParam(i,def.name).paramValues;
        def.patchs.forEach((patch,j)=>{
          if(patch.type!=="resortableList")
            assert.ok(Settings.isValidParamValue(i,values,def.name,j),i+" "+key+" "+JSON.stringify(values));
        });
      }
    }
  });
}

test("switching on per-game storage starts at the level currently displayed",async()=>{
  router.MainRunningApp={appid:123};
  await PluginManager.register();
  assert.equal(Settings.perAppOverWrite(),false);
  prefStore.setSteamIndex(4);
  Settings.setSettingsIndex(4);
  Settings.setPerAppOverWrite(true);
  assert.equal(Settings.perAppIndex(),4);
  assert.equal(prefStore.getSteamIndex(),4);
  await Backend.flush();
  assert.equal(saved.perAppSetting["0"].index,4);
  assert.equal(saved.perAppSetting["123"].index,4);
});

test("two entries with the same default priority can be swapped",async()=>{
  await PluginManager.register();
  Settings.setParamEnable(2,P.preset,false);
  Settings.setParamEnable(2,P.custom_text_center,true);
  const names=Settings.getSortParamList(2).map(x=>x.name);
  assert.ok(names.includes(P.custom_text_center) && names.includes(P.fps));
  Settings.setParamOrder(2,names.slice().reverse());
  assert.deepEqual(Settings.getSortParamList(2).map(x=>x.name),names.slice().reverse());
  assert.equal(Settings.getSortParamList(2)[0].name,names.at(-1));
});

test("bad imported values do not enter MangoApp before the editor opens",async()=>{
  saved={paramSettings:{2:{paramMap:{
    preset:{bEnable:false,paramValues:[2]},
    alpha:{bEnable:true,paramValues:[72]},
    position:{bEnable:true,paramValues:["bottom_center"]},
    background_color:{bEnable:true,paramValues:["oops"]},
    custom_text:{bEnable:true,paramValues:["한글"]},
  }}}};
  await PluginManager.register();
  const text=Settings.toMangoConfig(2);
  assert.match(text,/position=bottom-center/);
  assert.match(text,/custom_text=한글/);
  assert.match(text,/^alpha=1$/m);
  assert.match(text,/background_color=020202/);
});

test("a hidden Steam overlay is not saved as the level for a new app before Steam is ready",async()=>{
  delete glob.SystemPerfStore;
  saved={perAppSetting:{"0":{overwrite:false,index:4}}};
  await PluginManager.register();
  assert.equal(Settings.getSettingsIndex(),2);
  Settings.overlayLevelUpdate(3);
  await Settings.saveSettingsToStorage();
  assert.equal(saved.perAppSetting["0"].index,4);
});

test("non-Steam games with signed IDs keep their saved level across reload",async()=>{
  router.MainRunningApp={appid:-123};
  await PluginManager.register();
  Settings.setPerAppOverWrite(true);
  Settings.setSettingsIndex(3);
  await PluginManager.unregister();
  await PluginManager.register();
  assert.ok(Settings.perAppOverWrite());
  assert.equal(Settings.perAppIndex(),3);
  assert.notEqual(RunningApps.active(),"0");
});

test("Steam controls recover even if the store appears after overlay startup",async()=>{
  const store=glob.SystemPerfStore;
  delete glob.SystemPerfStore;
  await PluginManager.register();
  assert.equal(prefStore.getSteamIndex(),-1);
  glob.SystemPerfStore=store;
  assert.equal(prefStore.getSteamIndex(),2);
  assert.ok(prefStore.setSteamIndex(4));
  assert.equal(store.msgSettingsGlobal.perf_overlay_level,3);
});

test("a replacement of Steam's performance store is used for reads and writes",async()=>{
  await PluginManager.register();
  const old=glob.SystemPerfStore;
  glob.SystemPerfStore={...old,msgSettingsGlobal:{perf_overlay_level:4}};
  assert.equal(prefStore.getSteamIndex(),1);
  assert.ok(prefStore.setSteamIndex(3));
  assert.equal(glob.SystemPerfStore.msgSettingsGlobal.perf_overlay_level,2);
  assert.equal(old.msgSettingsGlobal.perf_overlay_level,1);
});

test("a late Decky module is discovered after startup without scanning on every poll",async t=>{
  const store=glob.SystemPerfStore;
  glob.SystemPerfStore={SetPerfOverlayLevel(){throw Error("initializing");}};
  router.MainRunningApp={appid:123};
  saved={perAppSetting:{"0":{overwrite:false,index:2},"123":{overwrite:true,index:4}}};
  let now=100;
  t.mock.method(performance,"now",()=>now);
  const modules=[steamClass(()=>{throw Error("not initialized")})];
  const scan=mockDiscovery(t,{findModuleExport:(filter:any)=>modules.find(filter)});
  await PluginManager.register();
  assert.equal(prefStore.getSteamIndex(),-1);
  assert.equal(Settings.getSettingsIndex(),2);
  for(let i=0;i<8;i++)await perf.poll();
  assert.equal(scan.mock.callCount(),1);
  now+=2500;
  await perf.poll();
  assert.equal(scan.mock.callCount(),2);
  modules.push(steamClass(()=>store));
  now+=11000;
  await perf.poll();
  assert.equal(scan.mock.callCount(),3);
  assert.equal(prefStore.getSteamIndex(),4);
  assert.equal(Settings.perAppIndex(),4);
  router.MainRunningApp=null;
  RunningApps.pollActive();
  assert.equal(prefStore.getSteamIndex(),2);
});

test("SteamOS 3.10 resolves the scoped perf store before opening Steam performance settings",async t=>{
  const store=glob.SystemPerfStore;
  delete glob.SystemPerfStore;
  let calls=0;
  const factory=steamClass(()=>store);
  const old=glob.DFLModules;
  try {
    glob.DFLModules={findVar:(match:any)=>{
      calls++;
      return [steamClass(()=>undefined),factory].find(match);
    }};
    mockDiscovery(t,{findModuleExport:()=>undefined});
    await PluginManager.register();
    assert.equal(prefStore.getSteamIndex(),2);
    assert.equal(prefStore.setSteamIndex(3),true);
    assert.equal(store.msgSettingsGlobal.perf_overlay_level,2);
    await perf.poll();
    assert.equal(calls,1);
  } finally { glob.DFLModules=old; }
});

test("the legacy Decky search tolerates an unreadable export and follows replacement singletons",async t=>{
  const first=glob.SystemPerfStore;
  let active=first;
  delete glob.SystemPerfStore;
  const scan=mockDiscovery(t,{findModuleChild:(filter:any)=>filter({
    get unavailable(){throw Error("loading");},
    candidate:steamClass(()=>active),
  })});
  saved={perAppSetting:{"0":{overwrite:false,index:3}}};
  await PluginManager.register();
  assert.equal(first.msgSettingsGlobal.perf_overlay_level,2);
  active={...first,msgSettingsGlobal:{perf_overlay_level:4}};
  await perf.poll();
  assert.equal(active.msgSettingsGlobal.perf_overlay_level,2);
  Settings.chooseLevel(4,"0");
  assert.equal(first.msgSettingsGlobal.perf_overlay_level,2);
  assert.equal(active.msgSettingsGlobal.perf_overlay_level,3);
  assert.equal(scan.mock.callCount(),1);
  glob.SystemPerfStore={...first,msgSettingsGlobal:{perf_overlay_level:1}};
  await perf.poll();
  assert.equal(glob.SystemPerfStore.msgSettingsGlobal.perf_overlay_level,3);
  Settings.chooseLevel(1,"0");
  assert.equal(active.msgSettingsGlobal.perf_overlay_level,3);
  assert.equal(glob.SystemPerfStore.msgSettingsGlobal.perf_overlay_level,4);
});

test("missing Decky discovery and an unknown Steam enum keep the editor in read-only mode",async t=>{
  mockDiscovery(t,{});
  const writes:number[]=[];
  glob.SystemPerfStore.SetPerfOverlayLevel=(n:number)=>writes.push(n);
  glob.SystemPerfStore.msgSettingsGlobal.perf_overlay_level=9;
  await PluginManager.register();
  assert.equal(Settings.getSettingsIndex(),2);
  for (const value of [9, "2", undefined, null, -1]) {
    glob.SystemPerfStore.msgSettingsGlobal.perf_overlay_level=value;
    assert.equal(prefStore.getSteamIndex(),-1);
    assert.equal(prefStore.setSteamIndex(3),false);
  }
  assert.deepEqual(writes,[]);
});

test("a failed modern search can use the older Decky API without touching unrelated exports",async t=>{
  const instance=glob.SystemPerfStore;
  delete glob.SystemPerfStore;
  let unrelated=0;
  class Other { static Get(){ unrelated++; return instance; } }
  mockDiscovery(t,{
    findModuleExport(){throw Error("unavailable");},
    findModuleChild:(filter:any)=>filter({Other,perf:steamClass(()=>instance)})
  });
  await PluginManager.register();
  assert.equal(unrelated,0);
  assert.equal(prefStore.getSteamIndex(),2);
  for(const [index,steam] of [0,4,1,2,3].entries()){
    assert.equal(prefStore.setSteamIndex(index),true);
    assert.equal(instance.msgSettingsGlobal.perf_overlay_level,steam);
    assert.equal(prefStore.getSteamIndex(),index);
  }
});

test("a delayed file read cannot outlive reconnection and block a later fallback",async()=>{
  await PluginManager.register();
  const store=glob.SystemPerfStore;
  const original=glob.backend;
  let resume!:(level:number)=>void;
  const pending=new Promise<number>(resolve=>{resume=resolve});
  let reads=0;
  glob.backend=async(name:string,arg:any)=>{
    if(name==="get_steamIndex")return ++reads===1?pending:3;
    return original(name,arg);
  };
  delete glob.SystemPerfStore;
  const old=perf.poll();
  glob.SystemPerfStore=store;
  await perf.poll();
  delete glob.SystemPerfStore;
  await perf.poll();
  resume(1);
  await old;
  assert.equal(reads,2);
  assert.equal(Settings.getSettingsIndex(),3);
  assert.equal(Settings.perAppIndex(),2);
});

test("declined changes must not persist a game level as the global level",async()=>{
  router.MainRunningApp={appid:123};
  saved={perAppSetting:{"0":{overwrite:false,index:4},"123":{overwrite:true,index:2}}};
  await PluginManager.register();
  glob.SystemPerfStore.SetPerfOverlayLevel=()=>false;
  Settings.setPerAppOverWrite(false);
  assert.equal(Settings.perAppOverWrite(),true);
  assert.equal(Settings.perAppIndex(),2);
  assert.equal(Settings.getSettingsIndex(),2);
});

test("an app switch before the next app poll cannot rewrite the incoming game profile",async()=>{
  router.MainRunningApp={appid:123};
  saved={perAppSetting:{"0":{overwrite:false,index:2},"456":{overwrite:true,index:4}}};
  await PluginManager.register();
  router.MainRunningApp={appid:456};
  glob.SystemPerfStore.msgSettingsGlobal.perf_overlay_level=2;
  Settings.overlayLevelUpdate(3);
  assert.equal(Settings.perAppIndex(),4);
  assert.equal(prefStore.getSteamIndex(),4);
});

test("saving category edits in fallback mode does not turn unknown into a remembered off level", async()=>{
  const store=glob.SystemPerfStore;
  delete glob.SystemPerfStore;
  const previous=glob.backend;
  glob.backend=async(name:string,...args:any[])=>name==="get_steamIndex"?-1:previous(name,...args);
  await PluginManager.register();
  Settings.overlayLevelUpdate(3);
  Settings.setCurrentTabRoute("CPU");
  await PluginManager.unregister();
  glob.SystemPerfStore=store;
  await PluginManager.register();
  assert.equal(prefStore.getSteamIndex(),2);
});

test("an overridden level survives a temporary loss of Steam when a game starts in fallback mode",async()=>{
  const store=glob.SystemPerfStore;
  delete glob.SystemPerfStore;
  await PluginManager.register();
  glob.SystemPerfStore=store;
  router.MainRunningApp={appid:123};
  Settings.setPerAppOverWrite(true);
  delete glob.SystemPerfStore;
  Settings.overlayLevelUpdate(1);
  glob.SystemPerfStore=store;
  glob.SystemPerfStore.msgSettingsGlobal.perf_overlay_level=4;
  Settings.overlayLevelUpdate(1,true);
  assert.equal(Settings.perAppIndex(),2);
  assert.equal(prefStore.getSteamIndex(),2);
});

test("older settings are not repeatedly written when the save queue is busy",async()=>{
  await PluginManager.register();
  let resume!:()=>void;
  const stalled=new Promise<void>(resolve=>{resume=resolve});
  const writes:string[]=[];
  const original=glob.backend;
  glob.backend=async(method:string,arg:any)=>{
    if(method==="set_settings"){
      writes.push(arg.currentTabRoute);
      if(writes.length===1)await stalled;
    }
    return original(method,arg);
  };
  Settings.setCurrentTabRoute("CPU");
  await new Promise(resolve=>setImmediate(resolve));
  for(const group of ["IO","RAM","FPS","COLOR"])Settings.setCurrentTabRoute(group);
  resume();
  await Backend.flush();
  assert.deepEqual(writes,["CPU","COLOR"]);
  assert.equal(saved.currentTabRoute,"COLOR");
});

test("unregister while loading does not change Steam levels or reattach listeners",async()=>{
  const original=glob.backend;
  let ready!:()=>void, resume!:()=>void;
  const loading=new Promise<void>(resolve=>{ready=resolve});
  const stalled=new Promise<void>(resolve=>{resume=resolve});
  glob.backend=async(method:string,arg:any)=>{
    if(method==="get_settings"){
      ready();
      await stalled;
      return {perAppSetting:{"0":{overwrite:false,index:4}}};
    }
    return original(method,arg);
  };
  const registering=PluginManager.register();
  await loading;
  await PluginManager.unregister();
  resume();
  await registering;
  assert.equal(prefStore.getSteamIndex(),2);
  assert.equal((RunningApps as any).intervalId,undefined);
});

test("editing a game profile should still work after an initial rejected save and retry",async()=>{
  await PluginManager.register();
  const original=glob.backend;
  let reject=true;
  glob.backend=async(method:string,arg:any)=>{
    if(method==="set_settings" && reject)return false;
    return original(method,arg);
  };
  Settings.setCurrentTabRoute("RAM");
  assert.equal(await Backend.flush(),false);
  reject=false;
  assert.equal(await PluginManager.unregister(),true);
  assert.equal(saved.currentTabRoute,"RAM");
});

test("delayed overlay applications cannot overtake the most recent choice",async()=>{
  await PluginManager.register();
  const original=glob.backend;
  const updates:string[]=[];
  let start!:()=>void, resume!:()=>void;
  const started=new Promise<void>(resolve=>{start=resolve});
  const stalled=new Promise<void>(resolve=>{resume=resolve});
  glob.backend=async(method:string,index:any,body:any)=>{
    if(method==="SetOverwriteConfig"){
      if(body==="fps"){start();await stalled;}
      updates.push(body);
    }
    return original(method,index);
  };
  Backend.applyConfig(2,"fps");
  await started;
  Backend.applyConfig(2,"cpu_stats");
  await new Promise(resolve=>setTimeout(resolve,280));
  resume();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(updates,["fps","cpu_stats"]);
});

test("importing a unicode line separator never breaks an entire overlay",async()=>{
  saved={paramSettings:{2:{paramMap:{
    preset:{bEnable:false,paramValues:[2]},
    custom_text:{bEnable:true,paramValues:["hello\u2028문구"]},
    position:{bEnable:true,paramValues:["bottom-right"]},
  }}}};
  await PluginManager.register();
  assert.doesNotMatch(Settings.toMangoConfig(2),/\u2028/);
  assert.match(Settings.toMangoConfig(2),/position=bottom-right/);
});

test("reconnecting inside a game retains the live Steam level for game exit",async()=>{
  const store=glob.SystemPerfStore;
  delete glob.SystemPerfStore;
  router.MainRunningApp={appid:123};
  saved={perAppSetting:{"123":{overwrite:true,index:4}}};
  await PluginManager.register();
  glob.SystemPerfStore=store;
  Settings.overlayLevelUpdate(2,true);
  assert.equal(prefStore.getSteamIndex(),4);
  router.MainRunningApp=undefined;
  RunningApps.pollActive();
  assert.equal(prefStore.getSteamIndex(),2);
  assert.equal(Settings.perAppIndex(),2);
});

test("enabling game storage before the first reconnect poll uses Steam's live value",async()=>{
  const store=glob.SystemPerfStore;
  delete glob.SystemPerfStore;
  router.MainRunningApp={appid:123};
  const previous=glob.backend;
  glob.backend=async(name:string,...args:any[])=>name==="get_steamIndex"?-1:previous(name,...args);
  await PluginManager.register();
  glob.SystemPerfStore=store;
  Settings.setPerAppOverWrite(true);
  await Backend.flush();
  assert.equal(prefStore.getSteamIndex(),2);
  assert.equal(saved.perAppSetting["0"].index,2);
  assert.equal(saved.perAppSetting["123"].index,2);
});

test("immediate reopen waits for the previous editor to finish saving",async()=>{
  await PluginManager.register();
  const original=glob.backend;
  let ready!:()=>void, resume!:()=>void;
  const writing=new Promise<void>(resolve=>{ready=resolve});
  const stalled=new Promise<void>(resolve=>{resume=resolve});
  glob.backend=async(method:string,arg:any)=>{
    if(method==="set_settings"){ready();await stalled;}
    return original(method,arg);
  };
  Settings.setCurrentTabRoute("CPU");
  await writing;
  const closing=PluginManager.unregister();
  const opening=PluginManager.register();
  await new Promise(resolve=>setImmediate(resolve));
  resume();
  await Promise.all([closing,opening]);
  assert.equal(Settings.getCurrentTabRoute(),"CPU");
});

test("a late five-level upload cannot replace the next editor's presets",async()=>{
  const original=glob.backend;
  let ready!:()=>void, resume!:()=>void, first=true;
  const writing=new Promise<void>(resolve=>{ready=resolve});
  const stalled=new Promise<void>(resolve=>{resume=resolve});
  const uploads:string[]=[];
  glob.backend=async(method:string,arg:any)=>{
    if(method==="SetOverwriteConfigs"){
      const tag=first?"old":"new";
      if(first){first=false;ready();await stalled;}
      uploads.push(tag);
    }
    return original(method,arg);
  };
  const starting=PluginManager.register();
  await writing;
  const closing=PluginManager.unregister();
  const opening=PluginManager.register();
  await new Promise(resolve=>setImmediate(resolve));
  resume();
  await Promise.all([starting,closing,opening]);
  assert.deepEqual(uploads,["old","new"]);
});

test("a single oversized imported level leaves the other levels and the editor usable",async()=>{
  saved={paramSettings:{2:{paramMap:{
    preset:{bEnable:false,paramValues:[2]},
    custom_text:{bEnable:true,paramValues:["한".repeat(16001)]},
  }}}};
  const original=glob.backend;
  const retry:number[]=[];
  glob.backend=async(method:string,arg:any)=>{
    if(method==="SetOverwriteConfigs")return arg.every((body:string)=>body.length<=16000);
    if(method==="overlay_status")return {enabled:true,conflict:false,invalidLevels:[2]};
    if(method==="SetOverwriteConfig")retry.push(arg);
    return original(method,arg);
  };
  await PluginManager.register();
  assert.deepEqual(retry,[0,1,3,4]);
  Settings.setParamValue(2,P.custom_text,0,"고침");
  await new Promise(resolve=>setTimeout(resolve,260));
  assert.deepEqual(retry,[0,1,3,4,2]);
  assert.match(Settings.toMangoConfig(2),/custom_text=고침/);
});

test("on reconnect retry only the levels and settings lost to a transport failure",async()=>{
  await PluginManager.register();
  const original=glob.backend;
  const uploads:string[]=[];
  let offline=true;
  glob.backend=async(method:string,arg:any,body:any)=>{
    if(offline && ["SetOverwriteConfig","set_settings"].includes(method))throw Error("offline");
    if(method==="SetOverwriteConfig")uploads.push(body);
    return original(method,arg);
  };
  Settings.setCurrentTabRoute("CPU");
  Backend.applyConfig(2,"fps");
  Backend.applyConfig(3,"cpu_stats");
  assert.equal(await Backend.flush(),false);
  await new Promise(resolve=>setTimeout(resolve,260));
  offline=false;
  Backend.applyConfig(2,"gpu_stats");
  Backend.retryInterrupted();
  Backend.retryInterrupted();
  await Backend.flush();
  await new Promise(resolve=>setTimeout(resolve,260));
  assert.equal(saved.currentTabRoute,"CPU");
  assert.deepEqual(uploads.sort(),["cpu_stats","gpu_stats"]);
});

test("a rejected value is not resent on every status poll",async()=>{
  await PluginManager.register();
  const original=glob.backend;
  const writes:string[]=[];
  glob.backend=async(method:string,arg:any,body:any)=>{
    if(method==="SetOverwriteConfig"){writes.push(body);return false;}
    return original(method,arg);
  };
  Backend.applyConfig(2,"invalid");
  await new Promise(resolve=>setTimeout(resolve,260));
  Backend.retryInterrupted();
  await new Promise(resolve=>setTimeout(resolve,260));
  assert.deepEqual(writes,["invalid"]);
});

test("game profile controls do not save to a different game before the app poll",async()=>{
  router.MainRunningApp={appid:123};
  await PluginManager.register();
  router.MainRunningApp={appid:456};
  Settings.setPerAppOverWrite(true,"123");
  await Backend.flush();
  assert.equal(Settings.perAppOverWrite(),false);
  assert.equal(saved.perAppSetting?.["456"],undefined);
});

test("a level press on a stale game does not overwrite the incoming profile",async()=>{
  router.MainRunningApp={appid:123};
  saved={perAppSetting:{"0":{overwrite:false,index:2},"456":{overwrite:true,index:4}}};
  await PluginManager.register();
  router.MainRunningApp={appid:456};
  Settings.chooseLevel(1,"123");
  RunningApps.pollActive();
  await Backend.flush();
  assert.equal(prefStore.getSteamIndex(),4);
  assert.equal(Settings.perAppIndex(),4);
  assert.equal(saved.perAppSetting["456"].index,4);
});

test("a user can accept the visible level after Steam refused the saved level",async()=>{
  saved={perAppSetting:{"0":{overwrite:false,index:4}}};
  const set=glob.SystemPerfStore.SetPerfOverlayLevel;
  glob.SystemPerfStore.SetPerfOverlayLevel=()=>false;
  await PluginManager.register();
  assert.equal(Settings.getSettingsIndex(),2);
  assert.equal(Settings.perAppIndex(),4);
  glob.SystemPerfStore.SetPerfOverlayLevel=set;
  Settings.chooseLevel(2,"0");
  await Backend.flush();
  assert.equal(saved.perAppSetting["0"].index,2);
});

test("a fresh editor does not undo a Steam level change while preferences are loading",async()=>{
  const original=glob.backend;
  glob.backend=async(method:string,arg:any)=>{
    if(method==="get_settings")glob.SystemPerfStore.msgSettingsGlobal.perf_overlay_level=3;
    return original(method,arg);
  };
  await PluginManager.register();
  assert.equal(prefStore.getSteamIndex(),4);
  assert.equal(Settings.getSettingsIndex(),4);
  assert.equal(Settings.perAppIndex(),4);
});

test("a game-level press just after Steam returns captures the old global before writing",async()=>{
  const store=glob.SystemPerfStore;
  delete glob.SystemPerfStore;
  saved={perAppSetting:{"123":{overwrite:true,index:4}}};
  router.MainRunningApp={appid:123};
  await PluginManager.register();
  glob.SystemPerfStore=store;
  Settings.chooseLevel(3,"123");
  await Backend.flush();
  assert.equal(saved.perAppSetting["0"]?.index,2);
  router.MainRunningApp=undefined;
  RunningApps.pollActive();
  assert.equal(prefStore.getSteamIndex(),2);
  assert.equal(Settings.perAppIndex(),2);
});

test("a performance store getter failure leaves the editor usable in fallback mode",async()=>{
  const store=glob.SystemPerfStore;
  Object.defineProperty(glob,"SystemPerfStore",{get(){throw Error("Steam restarting");},configurable:true});
  try {
    await PluginManager.register();
    assert.equal(prefStore.getSteamIndex(),-1);
    assert.equal(Settings.getSettingsIndex(),2);
    assert.equal(prefStore.setSteamIndex(4),false);
  } finally {
    Object.defineProperty(glob,"SystemPerfStore",{value:store,writable:true,configurable:true});
  }
});

test("a missed file fallback cannot turn Steam recovery into a level change",async()=>{
  router.MainRunningApp={appid:123};
  saved={perAppSetting:{"0":{overwrite:false,index:2},"123":{overwrite:true,index:4}}};
  await PluginManager.register();
  const store=glob.SystemPerfStore;
  delete glob.SystemPerfStore;
  const original=glob.backend;
  glob.backend=async(method:string,arg:any)=>{
    if(method==="get_steamIndex")throw Error("Decky restarting");
    return original(method,arg);
  };
  await (prefStore as any).poll();
  store.msgSettingsGlobal.perf_overlay_level=1;
  glob.SystemPerfStore=store;
  await (prefStore as any).poll();
  await Backend.flush();
  assert.equal(saved.perAppSetting["123"].index,4);
  assert.equal(prefStore.getSteamIndex(),4);
});

test("a missing or stale Steam title does not break the active game profile",()=>{
  router.MainRunningApp={appid:123,get display_name(){throw Error("stale metadata");}};
  assert.equal(RunningApps.activeName("123"),null);
  assert.equal(RunningApps.active(),"123");
  for (const display_name of [undefined,"  ",{},42]) {
    router.MainRunningApp={appid:123,display_name};
    assert.equal(RunningApps.activeName("123"),null);
  }
  router.MainRunningApp={appid:456,display_name:"Recovered"};
  assert.equal(RunningApps.activeName("123"),null);
  assert.equal(RunningApps.activeName("456"),"Recovered");
});

test("a temporarily unreadable running game is not mistaken for game exit",async()=>{
  router.MainRunningApp={appid:123};
  saved={perAppSetting:{"0":{overwrite:false,index:2},"123":{overwrite:true,index:4}}};
  await PluginManager.register();
  Object.defineProperty(router,"MainRunningApp",{get(){throw Error("router unavailable");},configurable:true});
  try {
    RunningApps.pollActive();
    Settings.overlayLevelUpdate(1);
    Settings.chooseLevel(1,"123");
    Settings.setPerAppOverWrite(false,"123");
    await Backend.flush();
    assert.equal(RunningApps.active(),"123");
    assert.equal(prefStore.getSteamIndex(),4);
    assert.equal(saved.perAppSetting["123"].index,4);
    assert.equal(saved.perAppSetting["123"].overwrite,true);
    assert.equal(RunningApps.activeName("123"),null);
  } finally {
    Object.defineProperty(router,"MainRunningApp",{value:undefined,writable:true,configurable:true});
  }
  RunningApps.pollActive();
  assert.equal(prefStore.getSteamIndex(),2);
});

test("a Steam reversal before the next sample returns both the editor and profile to that level",async()=>{
  await PluginManager.register();
  Settings.chooseLevel(4,"0");
  assert.equal(prefStore.getSteamIndex(),4);
  glob.SystemPerfStore.msgSettingsGlobal.perf_overlay_level=1;
  await (prefStore as any).poll();
  await Backend.flush();
  assert.equal(Settings.getSettingsIndex(),2);
  assert.equal(saved.perAppSetting["0"].index,2);
});

test("a live Steam store replaced between samples restores the game profile once",async()=>{
  router.MainRunningApp={appid:123};
  saved={perAppSetting:{"0":{overwrite:false,index:2},"123":{overwrite:true,index:4}}};
  await PluginManager.register();
  glob.SystemPerfStore={...glob.SystemPerfStore,msgSettingsGlobal:{perf_overlay_level:1}};
  await (prefStore as any).poll();
  assert.equal(prefStore.getSteamIndex(),4);
  assert.equal(Settings.perAppIndex(),4);
  glob.SystemPerfStore.msgSettingsGlobal.perf_overlay_level=2;
  await (prefStore as any).poll();
  await Backend.flush();
  assert.equal(saved.perAppSetting["123"].index,3);
});

test("an app object without a usable ID does not briefly switch to the global profile",async()=>{
  router.MainRunningApp={appid:123};
  saved={perAppSetting:{"0":{overwrite:false,index:2},"123":{overwrite:true,index:4}}};
  await PluginManager.register();
  for(const appid of [undefined,"","loading",true,"0x7b"]){
    router.MainRunningApp={appid};
    RunningApps.pollActive();
    assert.equal(RunningApps.active(),"123");
    assert.equal(prefStore.getSteamIndex(),4);
  }
  router.MainRunningApp=null;
  RunningApps.pollActive();
  assert.equal(prefStore.getSteamIndex(),2);
});

test("hidden state follows the edited preset and no_display instead of just slot zero",async()=>{
  await PluginManager.register();
  assert.equal(Settings.isHudHidden(0),true);
  Settings.setParamValue(0,P.preset,0,2);
  assert.equal(Settings.isHudHidden(0),false);
  Settings.setParamValue(3,P.preset,0,0);
  assert.equal(Settings.isHudHidden(3),true);
  Settings.setParamEnable(3,P.preset,false);
  assert.equal(Settings.isHudHidden(3),false);
  Settings.setParamEnable(3,P.no_display,true);
  assert.equal(Settings.isHudHidden(3),true);
});

for(const branch of ["main","rel"]){
  test(branch+" all overlay fields are reachable and survive a full edit/save/reload cycle",async()=>{
    channel=branch;
    await PluginManager.register();
    const names=Object.values(Config.paramList).map(x=>x.name);
    for(let i=0;i<5;i++){
      const level=Settings.getSettings(i);
      const visible=new Set<string>();
      const inspect=()=>{
        for(const name of names)Settings.updateParamVisible(i,name);
        for(const name of names)if(Settings.getParamVisible(i,name))visible.add(name);
        for(const line of Settings.toMangoConfig(i).trim().split("\n")){
          assert.match(line,/^[a-z][a-z0-9_]*(=.+)?$/);
          assert.doesNotMatch(line,/undefined|NaN|null/);
        }
      };
      for(const name of names)level.setParamEnable(name,![P.preset,P.no_display,P.fps_only,P.full,P.legacy_layout].includes(name));
      inspect();
      level.setParamEnable(P.legacy_layout,true);
      inspect();
      level.setParamEnable(P.full,true);
      inspect();
      level.setParamEnable(P.legacy_layout,false);
      inspect();
      assert.deepEqual(names.filter(name=>!visible.has(name)),[]);
    }
    const before=Settings.toMangoConfigs();
    await Settings.saveSettingsToStorage();
    await PluginManager.unregister();
    await PluginManager.register();
    assert.deepEqual(Settings.toMangoConfigs(),before);
  });
}

test("failed game reset cannot save over a newly opened overlay session",async t=>{
  saved={perAppSetting:{"4567":{overwrite:true,index:3}}};
  await PluginManager.register();
  let finish!:(ok:boolean)=>void;
  const pending=new Promise<boolean>(resolve=>{finish=resolve;});
  const writes=t.mock.method(Backend,"setSettings",()=>pending);
  const reset=Settings.clearGame("4567",3);
  assert.equal(writes.mock.callCount(),1);
  Settings.unregister();
  // The old editor queues its rollback before the new session starts.
  assert.equal(writes.mock.callCount(),2);
  await Settings.init();
  finish(false);
  assert.equal(await reset,false);
  assert.equal(writes.mock.callCount(),2);
});

test("do not clear a profile while Steam is still resolving the running app",async t=>{
  saved={perAppSetting:{"4567":{overwrite:true,index:3}}};
  await PluginManager.register();
  router.MainRunningApp={};
  const writes=t.mock.method(Backend,"setSettings",async()=>true);
  assert.equal(await Settings.clearGame("4567",3),false);
  assert.equal(writes.mock.callCount(),0);
  router.MainRunningApp={appid:4567};
  assert.equal(await Settings.clearGame("4567",3),false);
});

test("a late overlay success cannot confirm a reset in a replacement editor",async t=>{
  saved={perAppSetting:{"4567":{overwrite:true,index:3}}};
  await PluginManager.register();
  let finish!:(ok:boolean)=>void;
  const pending=new Promise<boolean>(resolve=>{finish=resolve;});
  t.mock.method(Backend,"setSettings",()=>pending);
  const reset=Settings.clearGame("4567",3);
  Settings.unregister();
  await Settings.init();
  finish(true);
  assert.equal(await reset,false);
});

test("Audit4 skipped profile reset follows replacement failure and restores the game", async t => {
  saved={perAppSetting:{"4567":{overwrite:true,index:3}}};
  await PluginManager.register();
  const original=glob.backend;
  let writes=0;
  glob.backend=async(method:string,arg:any)=>{
    if(method==="set_settings" && ++writes===1) return false;
    return original(method,arg);
  };
  const reset=Settings.clearGame("4567",3);
  const newer=Settings.saveSettingsToStorage();
  assert.equal(await newer,false);
  assert.equal(await reset,false);
  assert.equal(writes,2);
  assert.equal(saved.perAppSetting["4567"].index,3);
});

test("Audit5 closed editor blocks fallback reset while Steam resolves the active game",async()=>{
  await PluginManager.unregister();
  router.MainRunningApp={};
  assert.equal(await Settings.clearGame("4567",3),false);
  router.MainRunningApp={appid:-123};
  assert.equal(await Settings.clearGame(String(-123>>>0),3),false);
  assert.equal(await Settings.clearGame("4567",3),null);
});
test("Fix3 malformed profile IDs cannot alias a valid Steam game", () => {
  assert.equal(RunningApps.normalizeId("0004567"),"0");
  assert.equal(RunningApps.normalizeId("-0123"),"0");
  assert.equal(RunningApps.normalizeId("-123"),String(2**32-123));
  assert.equal(RunningApps.normalizeId("4567"),"4567");
});
test("Fix4 queued saves cannot report success from a replacement overlay session", async()=>{
  Backend.init();
  const stale=Backend.setSettings({old:true});
  Backend.init();
  const current=Backend.setSettings({new:true});
  assert.equal(await stale,false);
  assert.equal(await current,true);
  assert.deepEqual(saved,{new:true});
});
test("Fix4 late backend success belongs only to the original editor",async()=>{
  Backend.init();
  let resolve!:(result:boolean)=>void;
  let entered!:()=>void;
  const ready=new Promise<void>(r=>{entered=r});
  const reply=new Promise<boolean>(r=>{resolve=r});
  glob.backend=()=>{entered();return reply};
  const old=Backend.setSettings({old:true});
  await ready;
  Backend.init();
  resolve(true);
  assert.equal(await old,false);
});

test("audit flush follows a newer save queued while the original RPC is running",async()=>{
  Backend.init();
  let entered!:()=>void,release!:()=>void;
  const ready=new Promise<void>(r=>{entered=r});
  const gate=new Promise<void>(r=>{release=r});
  let calls=0;
  glob.backend=async()=>{
    if (++calls===1){entered();await gate;return true;}
    return false;
  };
  const first=Backend.setSettings({level:1});
  await ready;
  const scan=Backend.flush();
  const second=Backend.setSettings({level:2});
  release();
  assert.equal(await first,true);
  assert.equal(await second,false);
  assert.equal(await scan,false);
});

for(const state of ["started","unknown","newer","closed","closed-newer"]) test("Full audit game reset in flight "+state,async()=>{
  saved={perAppSetting:{"4567":{overwrite:true,index:3}}};
  await PluginManager.register();
  const original=glob.backend;
  let release!:()=>void, announce!:()=>void;
  const ready=new Promise<void>(r=>announce=r);
  const gate=new Promise<void>(r=>release=r);
  let writes=0;
  glob.backend=async(method:string,arg:any)=>{
    if(method==="set_settings" && ++writes===1){announce();await gate;}
    return original(method,arg);
  };
  const reset=Settings.clearGame("4567",3);
  await ready;
  router.MainRunningApp=state==="unknown"?{}:{appid:4567};
  if(state.endsWith("newer")){
    Settings.setPerAppOverWrite(true,"4567");
    Settings.chooseLevel(4,"4567");
  }
  const closing=state.startsWith("closed")?PluginManager.unregister():undefined;
  release();
  assert.equal(await reset,false);
  await closing;
  await Backend.flush();
  assert.equal(saved.perAppSetting["4567"]?.index,state.endsWith("newer")?4:3);
  if(state==="started")assert.equal(Settings.perAppIndex(),3);
});

test("FullSweep 4 a lost path probe releases overlay startup",async ctx=>{
  ctx.mock.timers.enable({apis:["setTimeout"]});
  let reply!:(result:boolean)=>void;
  glob.backend=()=>new Promise<boolean>(r=>{reply=r});
  const result=Backend.reloadConfig().then(()=>"returned",e=>e.message);
  ctx.mock.timers.tick(5001);
  await Promise.resolve();
  reply(true);
  assert.match(await result,/ReloadConfigPath.*응답 시간 초과/);
});
test("FullSweep 4 an old overlay batch cannot report success in the next session",async()=>{
  let reply!:(result:boolean)=>void;
  let begin!:()=>void;
  const started=new Promise<void>(r=>{begin=r});
  glob.backend=()=>new Promise<boolean>(r=>{reply=r;begin()});
  const upload=Backend.applyConfigs(["","fps","","",""]);
  await started;
  Backend.cancel();
  reply(true);
  assert.equal(await upload,false);
});
test("FrameFix4 unrelated overlay edits preserve both conflicting shortcut profiles",async()=>{
  const id=String(-123>>>0);
  const profiles={ [id]:{overwrite:true,index:2}, "-123":{overwrite:true,index:4} };
  saved={perAppSetting:structuredClone(profiles)};
  await PluginManager.register();
  Settings.setCurrentTabRoute("CPU");
  assert.equal(await Backend.flush(),true);
  assert.deepEqual(saved.perAppSetting[id],profiles[id]);
  assert.deepEqual(saved.perAppSetting["-123"],profiles["-123"]);
  assert.equal(await Settings.clearGame(id,4),false);
  assert.equal(await Settings.clearGame(id,2),false);
});

test("FrameFix4 invalid app metadata never permits reset during incomplete game detection",async()=>{
  saved={perAppSetting:{"4567":{overwrite:true,index:2}}};
  await PluginManager.register();
  router.MainRunningApp={appid:[0]};
  assert.equal(await Settings.clearGame("4567",2),false);
  assert.equal(saved.perAppSetting["4567"].index,2);
});
test("FrameFix4 duplicate shortcut IDs stay separate at uint32 maximum and do not leak into another session",async()=>{
  const id="4294967295";
  const original={overwrite:true,index:2};
  saved={perAppSetting:{"-1":{overwrite:true,index:4}, [id]:original}};
  router.MainRunningApp={appid:-1};
  await PluginManager.register();
  assert.equal(Settings.perAppIndex(),4);
  Settings.chooseLevel(3,id);
  assert.equal(await Backend.flush(),true);
  assert.deepEqual(saved.perAppSetting[id],original);
  assert.equal(saved.perAppSetting["-1"].index,3);
  await PluginManager.unregister();
  router.MainRunningApp=undefined;
  saved={perAppSetting:{[id]:original}};
  await PluginManager.register();
  assert.equal(await Settings.clearGame(id,2),true);
  assert.equal(saved.perAppSetting["-1"],undefined);
  assert.equal(saved.perAppSetting[id],undefined);
});


for (const confirmed of [true, false]) test("DesignFix2 missing save reply is read back once, never replayed "+confirmed, async t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  Backend.init();
  const value={currentTabRoute:"FPS"};
  const calls:string[]=[];
  let ticket:unknown;
  glob.backend=async(method:string,...args:any[])=>{
    calls.push(method);
    if(method==="get_settings") return ["editor",{}];
    if(method==="set_settings"){
      ticket=args[1];
      return new Promise(()=>{});
    }
    assert.deepEqual(args,["settings",ticket,value]);
    return confirmed;
  };
  await Backend.getSettings();
  const saving=Backend.setSettings(value);
  await new Promise(resolve=>setImmediate(resolve));
  t.mock.timers.tick(8001);
  assert.equal(await saving,confirmed);
  assert.equal(Backend.saveRejected,!confirmed);
  assert.equal(await Backend.finish(),confirmed);
  assert.deepEqual(calls,["get_settings","set_settings","overlay_verify"]);
});

test("DesignFix2 a lost settings and preset reply releases both queues and ignores a late save", async t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  Backend.init();
  const messages:string[]=[];
  let late!:(ok:boolean)=>void;
  glob.backend=async(method:string,arg:any,body:any)=>{
    if(method==="get_settings")return ["editor",{}];
    if(method==="overlay_verify")return new Promise(()=>{});
    const name=method==="set_settings" ? arg.name : body;
    messages.push(name);
    if(name==="old")return new Promise<boolean>(resolve=>late=resolve);
    if(name==="fps")return new Promise(()=>{});
    return true;
  };
  await Backend.getSettings();
  const wait=()=>new Promise(resolve=>setImmediate(resolve));
  const first=Backend.setSettings({name:"old"});
  Backend.applyConfig(2,"fps");
  t.mock.timers.tick(201);
  await wait();
  const second=Backend.setSettings({name:"new"});
  Backend.applyConfig(2,"cpu_stats");
  t.mock.timers.tick(8001);
  await wait();
  assert.equal(Backend.checkingSave,true);
  t.mock.timers.tick(5001);
  assert.equal(await first,false);
  assert.equal(await second,true);
  assert.equal(await Backend.finish(),true);
  late(true);
  await wait();
  assert.deepEqual(messages,["old","fps","new","cpu_stats"]);
  assert.equal(Backend.checkingSave,false);
  assert.equal(Backend.saveRejected,false);
});

test("DesignFix2 a lost preset can be explicitly retried with the latest value only",async t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  Backend.init();
  const calls:string[]=[];
  glob.backend=async(method:string,arg:any,body:any)=>{
    if(method==="get_settings")return ["editor",{}];
    if(method==="overlay_verify")return false;
    calls.push(body);
    if(body==="fps")return new Promise(()=>{});
    return true;
  };
  await Backend.getSettings();
  const wait=()=>new Promise(resolve=>setImmediate(resolve));
  Backend.applyConfig(2,"fps");
  t.mock.timers.tick(201);
  await wait();
  t.mock.timers.tick(8001);
  await wait();
  assert.equal(Backend.saveRejected,true);
  Backend.retryInterrupted();
  t.mock.timers.tick(201);
  await wait();
  assert.deepEqual(calls,["fps"]);
  Backend.retryLevels(["","","cpu_stats","",""]);
  t.mock.timers.tick(201);
  await wait();
  assert.deepEqual(calls,["fps","cpu_stats"]);
  assert.equal(Backend.saveRejected,false);
});

for (const operation of ["enable", "disable", "connect", "follow"]) {
  test("LayoutFix6 a missing overlay " + operation + " reply allows status checks without replay", async t => {
    const requests: unknown[][] = [];
    let reply!: (ok: boolean) => void;
    const original=glob.backend;
    t.mock.timers.enable({apis:["setTimeout"]});
    try {
      glob.backend=(...args: unknown[])=>{
        requests.push(args);
        if (args[0] === "overlay_status") return Promise.resolve({enabled: true});
        return new Promise<boolean>(resolve=>{reply=resolve;});
      };
      const action=operation==="enable" || operation==="disable"
        ? Backend.enableOverlay(operation==="enable")
        : Backend.followOverlay(3, operation==="connect");
      t.mock.timers.tick(8001);
      assert.equal(await action,undefined);
      assert.deepEqual(await Backend.read("overlay_status"),{enabled:true});
      reply(false);
      await Promise.resolve();
      assert.deepEqual(requests,[
        operation==="enable" || operation==="disable" ? ["overlay_enable",operation==="enable"] :
          ["overlay_follow",3,operation==="connect"],
        ["overlay_status"],
      ]);
    } finally { glob.backend=original; }
  });
}
