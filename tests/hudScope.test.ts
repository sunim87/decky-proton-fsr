import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { Router } from "@decky/ui";
import { PluginManager } from "../src/overlay/util/pluginMain";
import { Settings } from "../src/overlay/util/settings";
import { ParamGroup as G, ParamName as P } from "../src/overlay/util/enum";

const g=globalThis as any;
const router=Router as any;
async function start(channel="main", profiles={}, connected=true) {
  g.window=g;
  router.MainRunningApp=undefined;
  g.SystemPerfStore=connected ? {
    msgSettingsGlobal:{perf_overlay_level:1},
    SetPerfOverlayLevel(v:number){this.msgSettingsGlobal.perf_overlay_level=v;},
  } : undefined;
  g.backend=async (method:string)=>{
    if (method==="get_settings") return {perAppSetting:profiles};
    if (method==="get_steamChannel") return channel;
    if (method==="get_steamIndex") return 2;
    return true;
  };
  await PluginManager.register();
}
afterEach(async()=>{await PluginManager.unregister();});

for (const channel of ["main","rel"]) {
  test(channel+" reveals disabled groups when the limiting HUD option is switched off",async()=>{
    await start(channel);
    const visible=()=>Object.values(G).filter(group=>Settings.getGroupVisible(1,group));
    assert.deepEqual(visible(),[G.PRESET]);
    Settings.setParamEnable(1,P.preset,false);
    assert.equal(Settings.getParamWork(1,P.fps_only),true);
    assert.ok(!visible().includes(G.CPU) && !visible().includes(G.GPU));
    Settings.setParamEnable(1,P.fps_only,false);
    assert.deepEqual(visible(),Object.values(G));
    Settings.setParamEnable(1,P.legacy_layout,true);
    assert.deepEqual(visible(),Object.values(G).filter(group=>group!==G.GRAPHS));
    Settings.setParamEnable(1,P.no_display,true);
    assert.deepEqual(visible(),[G.PRESET]);
    assert.equal(Settings.getParamWork(1,P.legacy_layout),false);
  });
}

test("shared levels distinguish explicit profiles from games following the global level",async()=>{
  await start("main",{
    0:{index:2,overwrite:true}, 1:{index:2,overwrite:false}, 2:{index:2,overwrite:true},
    3:{index:0,overwrite:true}, "-13":{index:2,overwrite:true}, 4294967283:{index:2,overwrite:true},
    "04":{index:2,overwrite:true}, 4294967296:{index:2,overwrite:true},
  });
  assert.deepEqual(Settings.levelScope(2),{global:true,apps:["2","4294967283"]});
  assert.deepEqual(Settings.levelScope(0),{global:false,apps:["3"]});
  assert.deepEqual(Settings.levelScope(3),{global:false,apps:[]});
});

test("a file-only sample does not claim to be the global level",async()=>{
  await start("rel",{},false);
  assert.deepEqual(Settings.levelScope(2),{global:undefined,apps:[]});
});

test("same-level overrides refresh the scope immediately and invalidate an open reset",async()=>{
  await start();
  router.MainRunningApp={appid:88};
  const target=Settings.getSettings(2), before=Settings.levelScope(2);
  assert.ok(Settings.canResetLevel(2,target,"88",before));
  let updates=0;
  Settings.settingChangeEventBus.addEventListener("overlay-profiles",()=>updates++,{once:true});
  Settings.setPerAppOverWrite(true,"88");
  assert.equal(updates,1);
  assert.equal(Settings.canResetLevel(2,target,"88",before),false);
  const after=Settings.levelScope(2);
  assert.deepEqual(after,{global:true,apps:["88"]});
  assert.ok(Settings.canResetLevel(2,target,"88",after));
  g.SystemPerfStore.msgSettingsGlobal.perf_overlay_level=3;
  assert.equal(Settings.canResetLevel(2,target,"88",after),false);
  g.SystemPerfStore.msgSettingsGlobal.perf_overlay_level=1;
  router.MainRunningApp={appid:99};
  assert.equal(Settings.canResetLevel(2,target,"88",after),false);
});
