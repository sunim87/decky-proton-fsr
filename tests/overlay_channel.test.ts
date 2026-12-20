import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { PluginManager } from "../src/overlay/util/pluginMain";
import { Settings, textInputError } from "../src/overlay/util/settings";
import { ParamName as P } from "../src/overlay/util/enum";

const glob = globalThis as any;
let channel: string, saved: any;

beforeEach(() => {
  channel = "main";
  saved = {};
  glob.window = glob;
  glob.SystemPerfStore = {
    msgSettingsGlobal: { perf_overlay_level: 1 },
    SetPerfOverlayLevel(n: number) { this.msgSettingsGlobal.perf_overlay_level = n; },
  };
  glob.backend = async (method: string, arg: unknown) => {
    if (method === "get_steamChannel") return channel;
    if (method === "get_settings") return structuredClone(saved);
    if (method === "set_settings") saved = structuredClone(arg);
    if (method === "get_steamIndex") return 2;
    return true;
  };
});

afterEach(async () => { await PluginManager.unregister(); });

for (const branch of ["main", "rel"]) {
  test(branch+" keeps custom layout selections through repeated saves, including old null placeholder values", async () => {
    channel=branch;
    const expected=[false,true,true,false,false];
    saved={paramSettings:expected.map(bEnable=>({paramMap:{
      legacy_layout:{bEnable,paramValues:[null]},
    }}))};
    await PluginManager.register();
    for(const [i,enabled] of expected.entries()){
      assert.equal(Settings.getParamEnable(i,P.legacy_layout),enabled);
      Settings.setParamEnable(i,P.preset,false);
      Settings.setParamEnable(i,P.no_display,false);
    }
    const before=Settings.toMangoConfigs();
    for(let cycle=0;cycle<2;cycle++){
      await Settings.saveSettingsToStorage();
      await PluginManager.unregister();
      await PluginManager.register();
      assert.deepEqual(Settings.toMangoConfigs(),before);
      for(const [i,enabled] of expected.entries()){
        assert.equal(Settings.getParamEnable(i,P.legacy_layout),enabled);
        assert.deepEqual(saved.paramSettings[i].paramMap.legacy_layout.paramValues,[]);
      }
    }
  });
}

test("GPU list validation matches MangoHud indices and preserves existing text containing comments",async()=>{
  saved={paramSettings:{2:{paramMap:{
    preset:{bEnable:false,paramValues:[2]},
    gpu_list:{bEnable:true,paramValues:["invalid"]},
    custom_text:{bEnable:true,paramValues:["old #1"]},
  }}}};
  await PluginManager.register();
  assert.match(Settings.toMangoConfig(2),/^gpu_list=0$/m);
  for(const list of ["0,1","0, 1","0:1","0+1","0"]){
    assert.equal(textInputError(P.gpu_list,list),"");
    Settings.setParamValue(2,P.gpu_list,0,list);
    assert.ok(Settings.toMangoConfig(2).includes("gpu_list="+list+"\n"));
  }
  for(const list of ["-1","1.5","1, ,0","abc","4294967296","0,,1","0x01"]){
    assert.ok(textInputError(P.gpu_list,list));
    Settings.setParamValue(2,P.gpu_list,0,list);
    assert.match(Settings.toMangoConfig(2),/^gpu_list=0$/m);
  }
  assert.ok(textInputError(P.custom_text,"new #2"));
  assert.ok(textInputError(P.custom_text,"\ud83c"));
  assert.ok(textInputError(P.custom_text,"\udfae"));
  assert.equal(textInputError(P.custom_text,"게임 🎮"),"");
  Settings.setParamValue(2,P.custom_text,0,"new #2");
  await Settings.saveSettingsToStorage();
  assert.equal(saved.paramSettings[2].paramMap.custom_text.paramValues[0],"old #1");
});

test("invalid picker and slider values never enter a live preset or overwrite its saved fields",async()=>{
  await PluginManager.register();
  Settings.setParamValue(2,P.preset,0,undefined);
  assert.equal(Settings.toMangoConfig(2),"preset=2\n");
  Settings.setParamEnable(2,P.preset,false);
  Settings.setParamEnable(2,P.alpha,true);
  Settings.setParamValue(2,P.alpha,0,0.8);
  Settings.setParamEnable(2,P.position,true);
  for(const n of [Infinity,NaN,9,"0.3"]) Settings.setParamValue(2,P.alpha,0,n);
  Settings.setParamValue(2,P.position,0,"invalid");
  const body=Settings.toMangoConfig(2);
  assert.match(body,/^alpha=0.8$/m);
  assert.match(body,/^position=top-left$/m);
  await Settings.saveSettingsToStorage();
  assert.deepEqual(saved.paramSettings[2].paramMap.alpha.paramValues,[0.8]);
});

test("imported priorities cannot remove FPS from layout or introduce non-display options",async()=>{
  saved={paramSettings:{2:{paramMap:{
    preset:{bEnable:false,paramValues:[2]},
    fps:{bEnable:true,paramValues:[],paramOrder:0},
    cpu_power:{bEnable:true,paramValues:[],paramOrder:1},
    alpha:{bEnable:true,paramValues:[0.8],paramOrder:2},
  }}}};
  await PluginManager.register();
  const names=Settings.getSortParamList(2).map(p=>p.name);
  assert.ok(names.includes(P.fps));
  assert.ok(!names.includes(P.alpha)&&!names.includes(P.cpu_power));
  Settings.setParamOrder(2,names.slice().reverse());
  await Settings.saveSettingsToStorage();
  await PluginManager.unregister();
  await PluginManager.register();
  assert.deepEqual(Settings.getSortParamList(2).map(p=>p.name),names.slice().reverse());
});

test("resetting one rel level also clears its saved main-only metrics, preserving other levels",async()=>{
  channel="rel";
  const metrics={ bEnable:true, paramValues:["avg,0.01"], paramOrder:9 };
  saved={paramSettings:{2:{paramMap:{fps_metrics:metrics}},3:{paramMap:{fps_metrics:metrics}}}};
  await PluginManager.register();
  Settings.resetAllParamDefault();
  await Settings.saveSettingsToStorage();
  assert.equal(saved.paramSettings[2].paramMap.fps_metrics,undefined);
  assert.equal(saved.paramSettings[3].paramMap.fps_metrics.bEnable,true);
  await PluginManager.unregister();
  channel="main";
  await PluginManager.register();
  assert.equal(Settings.getParamEnable(2,P.fps_metrics),false);
  assert.equal(Settings.getParamEnable(3,P.fps_metrics),true);
});

test("main FPS metrics survive editing other fields on rel without entering its MangoApp config", async () => {
  await PluginManager.register();
  const choices = ["avg", "0.01", "avg,0.01", "avg", "0.01"];
  for (const [i, choice] of choices.entries()) {
    Settings.setParamEnable(i, P.preset, false);
    Settings.setParamEnable(i, P.no_display, false);
    Settings.setParamEnable(i, P.fps_metrics, i !== 1);
    Settings.setParamValue(i, P.fps_metrics, 0, choice);
    Settings.getSettings(i).setParamOrder(P.fps_metrics, 10 + i);
  }
  await Settings.saveSettingsToStorage();
  const original = choices.map((_, i) => saved.paramSettings[i].paramMap.fps_metrics);
  await PluginManager.unregister();

  channel = "rel";
  await PluginManager.register();
  for (const [i] of choices.entries()) {
    assert.equal(Settings.getSettings(i).paramMap.fps_metrics, undefined);
    assert.doesNotMatch(Settings.toMangoConfig(i), /fps_metrics/);
  }
  Settings.setParamEnable(2, P.alpha, true);
  Settings.setParamValue(2, P.alpha, 0, 0.7);
  await Settings.saveSettingsToStorage();
  assert.deepEqual(choices.map((_, i) => saved.paramSettings[i].paramMap.fps_metrics), original);
  await PluginManager.unregister();

  channel = "main";
  await PluginManager.register();
  for (const [i, choice] of choices.entries()) {
    assert.equal(Settings.getParamValue(i, P.fps_metrics, 0), choice);
    assert.equal(Settings.getSettings(i).getParamOrder(P.fps_metrics), 10 + i);
    assert.equal(Settings.getParamEnable(i, P.fps_metrics), i !== 1);
    assert.equal(Settings.toMangoConfig(i).includes("fps_metrics=" + choice + "\n"), i !== 1);
  }
  assert.match(Settings.toMangoConfig(2), /^alpha=0\.7$/m);
});

test("rel only retains validated main metrics for the current saved profile", async () => {
  channel = "rel";
  saved = { paramSettings: {
    1: { paramMap: { fps_metrics: { bEnable: true, paramValues: ["avg\nextra"] } } },
    2: { paramMap: { fps_metrics: { bEnable: true, paramValues: ["avg"] }, unknown: { bEnable: true } } },
  } };
  await PluginManager.register();
  await Settings.saveSettingsToStorage();
  assert.equal(saved.paramSettings[1].paramMap.fps_metrics, undefined);
  assert.equal(saved.paramSettings[2].paramMap.unknown, undefined);
  assert.deepEqual(saved.paramSettings[2].paramMap.fps_metrics.paramValues, ["avg"]);
  await PluginManager.unregister();

  saved = {};
  await PluginManager.register();
  await Settings.saveSettingsToStorage();
  assert.equal(saved.paramSettings[2].paramMap.fps_metrics, undefined);
});

for (const branch of ["main", "rel"]) {
  test(branch+" refreshes layout when full mode hides a dependent row and ignores stale moves",async()=>{
    channel=branch;
    await PluginManager.register();
    Settings.setParamEnable(2,P.preset,false);
    Settings.setParamEnable(2,P.core_load,true);
    const rows=()=>Settings.getSortParamList(2).map(p=>p.name);
    const original=rows();
    assert.ok(original.includes(P.core_load));
    const updates:P[][]=[];
    const changed=()=>updates.push(rows());
    const bus=Settings.settingChangeEventBus;
    bus.addEventListener(P.legacy_layout,changed);
    try {
      Settings.setParamEnable(2,P.full,true);
      const remaining=original.filter(name=>name!==P.core_load);
      assert.deepEqual(updates,[remaining]);
      Settings.setParamOrder(2,original.slice().reverse());
      assert.deepEqual(rows(),remaining);
      Settings.setParamEnable(2,P.full,false);
      assert.deepEqual(updates.at(-1),original);
      assert.match(Settings.toMangoConfig(2),/^core_load$/m);
    } finally {
      bus.removeEventListener(P.legacy_layout,changed);
    }
  });

  test(branch+" reset publishes complete defaults for just the selected level",async()=>{
    channel=branch;
    await PluginManager.register();
    const snapshot=(level:number)=>JSON.stringify(Settings.getSettings(level));
    const initial=[0,1,2,3,4].map(snapshot);
    for(let i=0;i<5;i++){
      Settings.setParamEnable(i,P.preset,false);
      Settings.setParamEnable(i,P.no_display,false);
      Settings.setParamEnable(i,P.legacy_layout,false);
      Settings.setParamEnable(i,P.custom_text,true);
      Settings.setParamValue(i,P.custom_text,0,"Custom "+i);
    }
    const expected=[0,1,2,3,4].map(snapshot);
    for(let i=0;i<5;i++){
      Settings.setSettingsIndex(i,false);
      let observed="";
      Settings.settingChangeEventBus.addEventListener(P.preset,()=>{ observed=snapshot(i); },{once:true});
      Settings.resetAllParamDefault();
      expected[i]=initial[i];
      assert.ok(observed===initial[i],"preset listener read a partly reset level "+i);
      assert.deepEqual([0,1,2,3,4].map(snapshot),expected);
      assert.equal(Settings.toMangoConfig(i),"preset="+i+"\n");
    }
  });
}

test("reordering rel rows reserves the hidden main FPS metrics slot",async()=>{
  await PluginManager.register();
  Settings.setParamEnable(2,P.preset,false);
  Settings.setParamEnable(2,P.fps_metrics,true);
  const order=[P.fps,P.frame_timing,P.cpu_stats,P.fps_metrics,P.gpu_stats,P.ram,P.vram,P.battery];
  const rows=()=>Settings.getSortParamList(2).map(p=>p.name);
  Settings.setParamOrder(2,order);
  assert.deepEqual(rows(),order);
  await Settings.saveSettingsToStorage();
  await PluginManager.unregister();
  channel="rel";
  await PluginManager.register();
  const reversed=order.filter(name=>name!==P.fps_metrics).reverse();
  Settings.setParamOrder(2,reversed);
  assert.deepEqual(rows(),reversed);
  assert.doesNotMatch(Settings.toMangoConfig(2),/fps_metrics/);
  await Settings.saveSettingsToStorage();
  await PluginManager.unregister();
  channel="main";
  await PluginManager.register();
  const expected:P[]=[...reversed];
  expected.splice(order.indexOf(P.fps_metrics),0,P.fps_metrics);
  assert.deepEqual(rows(),expected);
});
