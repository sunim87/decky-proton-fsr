import assert from "node:assert/strict";
import { test } from "node:test";
import { syncLaunch } from "../src/eclipse/launch";

const w=globalThis as any;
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
