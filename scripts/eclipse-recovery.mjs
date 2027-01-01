import assert from "node:assert/strict";

// Run with npm run preview -- --eclipse-recovery. Use the built plugin and mock Steam only.
export async function verifyEclipseRecovery(page,errors) {
  const tab=page.getByRole("button",{name:"이클립스",exact:true});
  const game=page.locator('[data-eclipse-id="3489700"] button').first();
  const setup=async flags=>{
    await page.goto("http://localhost/");
    await page.locator(".launchToggle").waitFor();
    await page.evaluate(flags=>{
      const appid="3489700", before=window.options[appid], options=before+" -test";
      window.mockEclipseGames=[{appid, name:"Stellar Blade", mod_slug:"stellar", installed:true,
        mod_available:true, launch_pending:true}];
      window.pendingTask={appid,owner:42,task_id:"abc",phase:"install_launch_pending",options,allowed:[before,options]};
      window.writes=0;
      const apps=window.SteamClient.Apps;
      const set=apps.SetAppLaunchOptions;
      apps.SetAppLaunchOptions=(id,value)=>{window.writes++;return set(id,value);};
      Object.assign(window,flags);
    },flags);
    await tab.click();
  };
  await page.clock.install();
  await setup({holdGameRead:true,holdTaskRead:true,loseGameTask:true});
  await page.waitForFunction(()=>!!window.lateGames);
  await page.clock.runFor(20100);
  await page.getByText(/게임 목록을 읽지 못했습니다/).waitFor();
  await page.clock.runFor(1200);
  await game.waitFor();
  await page.waitForFunction(()=>!!window.lateTask);
  await page.clock.runFor(8100);
  await page.getByText(/시작 옵션 기록을 읽지 못했습니다/).waitFor();
  assert.ok(await page.locator(".eclipseRefresh").isDisabled());
  assert.equal(await page.evaluate(()=>window.writes),0);
  await page.clock.runFor(2500);
  await page.waitForFunction(()=>window.writes===1);
  await page.clock.runFor(4000);
  await page.locator(".eclipseRefresh:enabled").waitFor();
  await page.evaluate(()=>{window.lateGames([]);window.lateTask([{appid:"999"}]);});
  await page.clock.runFor(4000);
  assert.deepEqual(await page.evaluate(()=>[window.writes,window.finishedTasks,window.installCalls||0]),
    [1,[["3489700","abc","install_launch_pending"]],0]);
  assert.ok(await game.isVisible());
  assert.equal(await page.getByText(/999/).count(),0);
  console.log("Game list and launch journal timeouts recovered once in idle, ignoring stale replies.");

  await setup({loseTaskReply:true,testTransfer:{phase:"idle",file_busy:true,appid:null,percent:0}});
  await game.waitFor();
  await page.clock.runFor(1200);
  assert.equal(await page.evaluate(()=>window.writes),0);
  await page.evaluate(()=>window.testTransfer.file_busy=false);
  await page.clock.runFor(1000);
  await page.waitForFunction(()=>window.writes===1);
  await page.clock.runFor(18000);
  await page.locator(".eclipseRefresh:enabled").waitFor();
  assert.deepEqual(await page.evaluate(()=>[window.writes,window.finishedTasks.length]),[1,1]);
  console.log("A busy worker defers recovery. A lost acknowledgement never resends a write.");

  await setup({holdTaskRead:true});
  await page.waitForFunction(()=>!!window.lateTask);
  await page.getByRole("button",{name:"조합",exact:true}).click();
  await page.clock.runFor(12000);
  assert.equal(await page.evaluate(()=>window.writes),0);

  await page.goto("http://localhost/");
  await page.locator(".launchToggle").waitFor();
  await page.evaluate(()=>{
    window.testTransfer={phase:"idle",verifying:["stellar","second"],verification_waiting:["stellar"],appid:null,percent:0};
    window.mockEclipseGames=["stellar","other"].map((mod_slug,i)=>({
      appid:i?"1091500":"3489700", name:mod_slug, mod_slug, installed:false, mod_available:true, can_install:true
    }));
  });
  await tab.click();
  await game.getByText("검증 대기",{exact:true}).waitFor();
  await game.click();
  await page.waitForFunction(()=>window.priorities.at(-1)==="stellar");
  await page.getByText("다운로드 파일 검증 대기",{exact:true}).waitFor();
  assert.ok(await page.locator(".eclipseInstall").isDisabled());
  assert.equal(await page.locator(".eclipseDownload,.eclipseSpace").count(),0);
  await page.evaluate(()=>Object.assign(window.testTransfer,{verification_waiting:[],verifying:["stellar"]}));
  await page.clock.runFor(900);
  await page.getByText("다운로드 파일 검증 중…").waitFor();
  assert.ok(await page.locator(".eclipseInstall").isDisabled());
  assert.equal(await page.locator(".eclipseDownload,.eclipseSpace").count(),0);
  await page.locator(".eclipseBack").click();
  await page.waitForFunction(()=>window.priorities.at(-1)===null);
  await game.getByText("검증 중",{exact:true}).waitFor();
  await page.locator('[data-eclipse-id="1091500"] button').first().click();
  await page.waitForFunction(()=>window.priorities.at(-1)==="other");
  await page.locator(".eclipseDownload:enabled").waitFor();
  await page.locator(".eclipseBack").click();
  await game.click();
  await page.evaluate(()=>Object.assign(window.testTransfer,{verifying:[],cached:["stellar"]}));
  await page.clock.runFor(900);
  await page.locator(".eclipseInstall:enabled").filter({hasText:"모드 설치"}).waitFor();
  assert.equal(await page.locator(".eclipseDownload").count(),0);
  await page.evaluate(()=>window.testTransfer.cached=[]);
  await page.clock.runFor(900);
  await page.locator(".eclipseDownload:enabled").waitFor();
  assert.deepEqual(errors,[]);
  console.log("Closing cancels read retries. Background verification blocks only the affected release.");

  await page.goto("http://localhost/");
  await page.locator(".launchToggle").waitFor();
  await page.evaluate(()=>{
    window.pendingGames=[{appid:"11111",title:"Disconnected Game",restore:true},
      {appid:"22222",title:null,restore:false},{appid:"3489700",title:"Stellar Blade",restore:true}];
    window.testTransfer={phase:"prepare",jobs:[]};
  });
  await page.clock.runFor(900);
  await page.evaluate(()=>window.testTransfer={phase:"idle",jobs:[{phase:"download",paused:true}]});
  await page.clock.runFor(4300);
  await page.locator(".transferCount").filter({hasText:"1"}).waitFor();
  assert.equal(await page.evaluate(()=>window.fullReads||0),0);
  assert.ok(await page.evaluate(()=>window.countReads>=2));
  await page.evaluate(()=>window.testTransfer={phase:"idle",jobs:[]});
  await tab.click();
  const missing=page.locator(".pendingDrives .tag");
  await missing.nth(1).waitFor();
  assert.deepEqual(await missing.allTextContents(),["Steam · 11111","Steam · 22222"]);
  assert.match(await page.locator(".pendingDrives").innerText(),/Disconnected Game[\s\S]*복구 대기[\s\S]*설정 대기/);
  assert.deepEqual(await page.evaluate(()=>window.pendingOwners),[42]);
  assert.deepEqual(await page.evaluate(()=>window.taskReads||[]),[]);
  await page.evaluate(()=>window.mockEclipseGames=["11111","3489700"].map(appid=>({appid,name:appid})));
  await page.locator(".eclipseRefresh:enabled").click();
  await missing.nth(1).waitFor({state:"detached"});
  assert.deepEqual(await missing.allTextContents(),["Steam · 22222"]);
  await page.evaluate(()=>window.pendingGames=[]);
  await page.locator(".eclipseRefresh:enabled").click();
  await page.locator(".pendingDrives").waitFor({state:"detached"});
  assert.deepEqual(await page.evaluate(()=>window.taskReads||[]),[]);
  const reads=await page.evaluate(()=>window.fullReads);
  await page.getByRole("button",{name:"조합",exact:true}).click();
  await page.clock.runFor(5500);
  assert.equal(await page.evaluate(()=>window.fullReads),reads);
  assert.deepEqual(errors,[]);
  console.log("All disconnected games shown, reconnected games cleared, off-tab polling never scans archives.");

  await page.goto("http://localhost/");
  await page.locator(".launchToggle").waitFor();
  await page.evaluate(()=>{
    window.eclipseCalls=[];
    window.holdGameRead=true;
    const row={appid:"3147483751",source:"shortcut",mod_slug:"test",mod_available:true,can_install:true};
    window.gamesByOwner={
      42:[{...row,name:"First library",path:"/first"}],
      43:[{...row,name:"Second library",path:"/second"}],
    };
  });
  await tab.click();
  await page.waitForFunction(()=>!!window.lateGames);
  await page.evaluate(()=>window.g_AccountID=43);
  await page.clock.runFor(900);
  const first=page.getByText("First library",{exact:true});
  const second=page.getByText("Second library",{exact:true});
  await second.waitFor();
  await page.evaluate(()=>window.lateGames(window.gamesByOwner[42]));
  await page.clock.runFor(900);
  assert.equal(await first.count(),0);
  await second.click();
  await page.locator(".eclipseBack").waitFor();
  await page.waitForFunction(()=>window.eclipseCalls.some(([m])=>m==="eclipse_space"));
  await page.evaluate(()=>window.g_AccountID=42);
  await page.clock.runFor(900);
  await first.waitFor();
  assert.equal(await second.count(),0);
  assert.equal(await page.locator(".eclipseBack").count(),0);
  await page.evaluate(()=>window.g_AccountID=0);
  await page.clock.runFor(1500);
  assert.equal(await first.count(),0);
  assert.equal(await second.count(),0);
  assert.equal(await page.locator("[data-eclipse-id]").count(),0);
  const calls=await page.evaluate(()=>window.eclipseCalls);
  assert.deepEqual(calls.filter(([m])=>m==="eclipse_games").map(([,id])=>id),[42,43,42]);
  assert.ok(calls.filter(([m])=>m==="eclipse_space").every(c=>c[4]==="/second" && c[5]===43));
  assert.ok(calls.filter(([m])=>m==="eclipse_status").every(c=>[42,43].includes(c[1])));
  assert.equal(calls.some(([m])=>["eclipse_restore","eclipse_apply","eclipse_download","eclipse_finish_launch"].includes(m)),false);
  assert.deepEqual(errors,[]);
  console.log("Same-ID shortcuts follow the active account. Stale lists and details never cross owners.");
}
