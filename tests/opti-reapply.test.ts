import { test } from "node:test";
import assert from "node:assert/strict";
import { comboPlan, commitCombo, eclipseChange, previewOpti, saveOpti, withoutOpti } from "../src/layers";
import { launchOptionFor, mergeLaunchOptions } from "../src/opti/launchOptions";
import { backup, verificationClock } from "../src/steam";
import { defaults, type Status } from "../src/commands";
import { wrapZenless, zenlessMode } from "../src/zenless";

const id = "123", owner = 15;
const g = {id:123,name:"Game",last:0,shortcut:false};
const base = 'CUSTOM=1 WINEDLLOVERRIDES="winmm=b" %command% -windowed';
const status: Status = {
  ok:true, state:"installed", message:"", path:"/home/deck/fsr.dll",
  makopath:"/home/deck/.local/bin/mako-run", mako:true,
  lsfg:true, lsfgLayer:true, lsfgDll:true, lsfgProfile:false, protons:[],
};
const dxgi = launchOptionFor("dxgi.dll"), d3d = launchOptionFor("d3d12.dll");
const frame = (renderer: "lsfg" | "mako" | "keep") => ({choice:{...defaults,renderer},status});

function setup(initial = base) {
  const w = globalThis as any, db = new Map<string,string>();
  let live = initial, calls = 0;
  Object.defineProperty(w,"localStorage",{configurable:true,value:{
    getItem:(key:string)=>db.get(key) ?? null,
    setItem:(key:string,value:string)=>db.set(key,value),
    removeItem:(key:string)=>db.delete(key),
  }});
  w.g_AccountID=owner;
  w.SteamClient={Apps:{
    GetAppLaunchOptions:()=>live,
    SetAppLaunchOptions:(_:number,value:string)=>{calls++;live=value;return true;},
  }};
  async function apply(opti: Parameters<typeof previewOpti>[2]) {
    const previous = Array.from(db), count = calls;
    const text = previewOpti(id, live, opti, owner);
    assert.deepEqual(Array.from(db), previous);
    assert.equal(calls, count);
    const result = await saveOpti(id,live,text,()=>true,opti,owner,true);
    assert.equal(result.state,"confirmed");
    assert.equal(live,text);
    return text;
  }
  return {apply,db,read:()=>live,set:(next:string)=>{live=next;},count:()=>calls};
}

for (const mode of ["keep","mako","lsfg"] as const) test("Opti proxy replacement preview matches Steam with "+mode,async ctx=>{
  ctx.mock.method(verificationClock,"wait",async()=>{});
  const t=setup(), renderer=frame(mode);
  await t.apply({wanted:dxgi,frame:renderer});
  const old=mergeLaunchOptions(t.read(),d3d);
  await assert.rejects(saveOpti(id,t.read(),old,()=>true,{wanted:d3d,frame:renderer},owner,true),/적용 기록/);
  assert.equal(t.count(),1);
  const next=await t.apply({wanted:d3d,frame:renderer});
  assert.match(next,/winmm=b;d3d12=n,b/);
  assert.doesNotMatch(next,/dxgi=n,b/);
  assert.equal(next.match(/mako-run|~\/.lsfg/g)?.length ?? 0,mode==="keep"?0:1);
  assert.equal(withoutOpti(id,next),base);
});

test("Opti replacement preview preserves external frame edits without writing during render",async ctx=>{
  ctx.mock.method(verificationClock,"wait",async()=>{});
  const t=setup();
  await t.apply({wanted:dxgi});
  t.set(t.read().replace("%command%","~/.lsfg %command%"));
  const next=await t.apply({wanted:d3d,frame:frame("mako")});
  assert.match(next,/~\/.lsfg %command%/);
  assert.doesNotMatch(next,/mako-run|dxgi=n,b/);
  assert.equal(withoutOpti(id,next),base.replace("%command%","~/.lsfg %command%"));
});

test("Opti preview retains Combo precedence and Eclipse overrides through a proxy switch",async ctx=>{
  ctx.mock.method(verificationClock,"wait",async()=>{});
  const t=setup();
  await t.apply({wanted:dxgi,frame:frame("lsfg")});
  const plan=comboPlan(g,t.read(),t.read(),frame("mako").choice,status);
  await commitCombo(g,t.read(),plan.text,false,owner,null,plan);
  const e=eclipseChange(id,t.read(),{env:{WINEDLLOVERRIDES:"version=n,b"}},false,[t.read()])!;
  e.stage(); t.set(e.value); e.finish();
  const next=await t.apply({wanted:d3d});
  assert.match(next,/winmm=b;d3d12=n,b;version=n,b/);
  assert.match(next,/mako-run/);
  assert.doesNotMatch(next,/\.lsfg|dxgi=n,b/);
  await commitCombo(g,next,backup(g)!.before,true,owner,backup(g));
  assert.match(t.read(),/\.lsfg/);
  assert.doesNotMatch(t.read(),/mako-run/);
});

test("Opti replacement preserves Zenless mode and explicit frame transitions",async ctx=>{
  ctx.mock.method(verificationClock,"wait",async()=>{});
  const t=setup();
  const off=wrapZenless(dxgi+" -use-d3d12",false), on=wrapZenless(d3d+" -use-d3d12",true);
  await t.apply({wanted:off,frame:frame("lsfg")});
  const active=await t.apply({wanted:on,frame:frame("mako")});
  assert.equal(zenlessMode(active),true);
  assert.match(active,/mako-run/);
  assert.doesNotMatch(active,/\.lsfg|dxgi=n,b/);
  const reverted=await t.apply({wanted:off});
  assert.equal(zenlessMode(reverted),false);
  assert.match(reverted,/mako-run/);
  assert.equal(withoutOpti(id,reverted),base);
});

test("Matching Steam options still record a reversible Opti layer without a duplicate write",async ctx=>{
  ctx.mock.method(verificationClock,"wait",async()=>{});
  const initial=mergeLaunchOptions(base,dxgi);
  const t=setup(initial);
  await t.apply({wanted:dxgi});
  assert.equal(t.count(),0);
  assert.equal(withoutOpti(id,initial),initial);
  t.set(initial+" -edited");
  assert.throws(()=>previewOpti(id,t.read(),{wanted:d3d}),/적용 기록/);
  assert.throws(()=>previewOpti(id,initial,{wanted:d3d},42),/계정/);
  assert.equal(t.count(),0);
});
