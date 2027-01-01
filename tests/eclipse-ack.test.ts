import assert from "node:assert/strict";
import { test } from "node:test";
import { currentLaunchOptions, syncLaunch } from "../src/eclipse/launch";
import { Router } from "@decky/ui";
import { verificationClock } from "../src/steam";

const w=globalThis as any;
test("Eclipse rejects a reused app ID before reading or writing the other type's options", async () => {
  const task = {appid:"291", task_id:"source", phase:"install_launch_pending", owner:32,
    options:"-new", allowed:["-old","-new"]};
  let source:string|null="steam", calls=0;
  w.g_AccountID=32;
  const row = {appid:291, app_type:1073741824};
  w.collectionStore={localGamesCollection:{allApps:[row]}};
  w.SteamClient={Apps:{
    RegisterForAppDetails:()=>{++calls;throw Error("wrong type");},
    SetAppLaunchOptions:()=>{++calls;},
    SetShortcutLaunchOptions:()=>{++calls;},
  }};
  w.backend=(name:string)=>{
    if(name==="eclipse_launch_task")return {...task,source};
    ++calls;
    throw Error(name);
  };
  try {
    await assert.rejects(currentLaunchOptions(task.appid,"steam"),/선택한 게임/);
    await assert.rejects(syncLaunch(task.appid),/선택한 게임/);
    source=null;
    await assert.rejects(syncLaunch(task.appid,false,()=>true,"steam"),/선택한 게임/);
    source="shortcut";
    await assert.rejects(syncLaunch(task.appid,false,()=>true,"steam"),/선택한 게임/);
    row.app_type=1;
    await assert.rejects(syncLaunch(task.appid),/선택한 게임/);
    assert.equal(calls,0);
  } finally {delete w.collectionStore;}
});

test("Eclipse defers automatic Steam restoration when a game starts during the final read", async ctx=>{
  ctx.mock.method(verificationClock,"wait",async()=>{});
  const router=Router as any;
  const task={appid:"291",task_id:"restore",phase:"restore_launch_pending",owner:32,source:"steam",
    options:"%command%",allowed:["%command%","%command% -dx12"]};
  let value=task.allowed[1], writes=0, finishes=0, reads=0, pending=true;
  w.g_AccountID=32;
  Object.defineProperty(w,"localStorage",{configurable:true,value:{getItem:()=>null}});
  w.SteamClient={Apps:{
    GetAppLaunchOptions:()=>{if (++reads===2) router.MainRunningApp={appid:291};return value;},
    SetAppLaunchOptions:(_:number,next:string)=>{++writes;value=next;return true;}
  }};
  w.backend=(name:string)=>{
    if(name==="eclipse_launch_task")return pending ? task : null;
    if(name==="eclipse_finish_launch"){++finishes;pending=false;return {ok:true};}
    throw Error(name);
  };
  try {
    router.MainRunningApp={};
    await assert.rejects(syncLaunch(task.appid),/게임 종료/);
    router.MainRunningApp=null;
    await assert.rejects(syncLaunch(task.appid),/게임 종료/);
    assert.equal(reads,2);
    await assert.rejects(syncLaunch(task.appid,true),/게임 종료/);
    assert.deepEqual([writes,finishes],[0,0]);
    router.MainRunningApp={appid:292};
    await syncLaunch(task.appid);
    await syncLaunch(task.appid);
    assert.deepEqual([value,writes,finishes],["%command%",1,1]);
  } finally {router.MainRunningApp=null;}
});
for (const mode of ["finish","fail"]) {
  test("Eclipse releases the game lock when Decky loses " + mode + " acknowledgement", {timeout:12500}, async()=>{
    const task={appid:"291",task_id:"request",phase:"install_launch_pending",owner:32,
      options:"%command%",allowed:["%command%"]};
    let stale=true, writes=0, finishes=0, failures=0;
    let reply!:(value:unknown)=>void;
    const missing=new Promise(resolve=>{reply=resolve});
    w.g_AccountID=32;
    w.SteamClient={Apps:{
      GetAppLaunchOptions:()=>mode==="fail" && stale?"-edited":"%command%",
      SetAppLaunchOptions:()=>{ ++writes; return false; }
    }};
    Object.defineProperty(w,"localStorage",{configurable:true,value:{getItem:()=>null}});
    w.backend=(name:string)=>{
      if(name==="eclipse_launch_task")return task;
      if(name==="eclipse_finish_launch"){
        ++finishes;
        return stale ? missing : {ok:true};
      }
      if(name==="eclipse_fail_launch"){ ++failures;return missing; }
      throw Error(name);
    };
    await assert.rejects(syncLaunch(task.appid),mode==="finish"?/완료 기록/:/변경되었습니다/);
    assert.equal(finishes,mode==="finish"?1:0);
    assert.equal(failures,mode==="fail"?1:0);
    stale=false;
    // A new explicit sync on the same game must not wait on the dropped RPC.
    await syncLaunch(task.appid);
    reply({ok:true});
    await Promise.resolve();
    assert.equal(finishes,mode==="finish"?2:1);
    assert.equal(writes,0);
  });
}
