import assert from "node:assert/strict";

// Run with npm run preview -- --eclipse-audit. No Steam files are touched.
export async function verifyEclipse(page, errors) {
  const focus=selector=>page.waitForFunction(s=>document.activeElement?.matches(s),selector);
  const detail=page.locator('[data-eclipse-id="3489700"] button').first();
  const start=async(pending=null)=>{
    await page.goto("http://localhost/");
    await page.locator(".launchToggle").waitFor();
    await page.evaluate(pending=>{
      const base={appid:"3489700",name:"Stellar Blade",build:"123",path:"/mock/game",
        mod_available:true,installed:false,mod_slug:"stellar",mod_version:"1",can_install:true};
      window.mockEclipseGames=[pending
        ? {...base,installed:true,launch_pending:true,restore_pending:pending==="restore"}
        : {...base,variants:[base,{...base,mod_slug:"second",mod_version:"2"}]}];
      window.holdEclipseCatalog=true;
      window.holdInstall=true;
    },pending);
    await page.getByRole("button",{name:"이클립스",exact:true}).click();
    await detail.waitFor();
  };
  const install=page.locator(".eclipseInstall");
  const complete=()=>page.evaluate(()=>{
    window.mockEclipseGames[0].installed=true;
    window.testTransfer={appid:"3489700",phase:"done",message:"모드 적용 완료",percent:100};
  });
  await start();
  for (const move of [false,true]) {
    const refresh=page.locator(".eclipseRefresh");
    await refresh.press("Enter");
    await page.locator(".eclipseRefresh:disabled").waitFor();
    if (move) await detail.focus();
    await page.evaluate(()=>window.resumeEclipseCatalog());
    await page.locator(".eclipseRefresh:enabled").waitFor();
    await focus(move ? "[data-eclipse-id] button" : ".eclipseRefresh");
  }
  await detail.click();
  const choice=page.locator(".variantName").nth(1).locator("..");
  await choice.press("Enter");
  await focus('button[aria-pressed="true"]:has(.variantName)');
  assert.equal(await choice.getAttribute("aria-pressed"),"true");
  console.log("Eclipse delayed refresh, manual focus and variant selection.");

  // Make the prior terminal record appear immediately after submitting a new
  // request. The game is not installed yet, so the lock must be retained.
  await install.evaluate(el=>{
    el.focus();
    el.click();
    window.testTransfer={appid:"3489700",phase:"done",message:"이전 작업",percent:100};
  });
  await page.waitForTimeout(800);
  assert.ok(await install.isDisabled());
  await page.evaluate(()=>window.testTransfer={appid:"3489700",phase:"download",message:"모드 다운로드",percent:42,token:"mock-install"});
  await focus(".transferControl");
  await page.evaluate(()=>window.testTransfer={appid:"1091500",phase:"done",message:"다른 게임",percent:100});
  await page.waitForTimeout(800);
  assert.ok(await install.isDisabled());
  await complete();
  await page.locator(".eclipseRestore:enabled").waitFor();
  await focus(".eclipseBack");
  assert.equal(await page.locator(".transferPercent").innerText(),"100%");
  await page.evaluate(()=>window.finishInstall());
  await page.waitForTimeout(180);
  assert.equal(await page.evaluate(()=>window.installCalls),1);
  assert.equal(await page.locator(".transferPercent").innerText(),"100%");
  console.log("Lost install reply, same-game stale result, unrelated terminal result and late reply.");

  await start();
  await detail.click();
  await install.evaluate(el=>{
    el.focus();
    el.click();
    window.mockEclipseGames[0].installed=true;
    window.testTransfer={appid:"3489700",phase:"done",message:"모드 적용 완료",percent:100};
  });
  await page.locator(".eclipseRestore:enabled").waitFor();
  await focus(".eclipseBack");
  assert.equal(await page.evaluate(()=>window.installCalls),1);
  console.log("Cached install confirmed by journal change before first progress poll.");
  // The original install and its revision must still match after the user
  // confirms. A second A press initially lands on Cancel, never on Restore.
  const restore=page.locator(".eclipseRestore:enabled");
  const modal=page.getByRole("dialog");
  await page.evaluate(()=>{window.restoreCalls=0;});
  await restore.evaluate(el=>{el.focus();el.click();el.click()});
  await focus('.modal button:first-child');
  assert.equal(await modal.getByText("Stellar Blade",{exact:true}).count(),1);
  assert.equal(await page.evaluate(()=>document.activeElement.innerText),"취소");
  await page.keyboard.press("Enter");
  assert.equal(await page.evaluate(()=>window.restoreCalls),0);
  await restore.click();
  await modal.waitFor();
  await page.evaluate(()=>{window.mockEclipseGames[0].journal_revision="changed";});
  await modal.getByText("복구 실행",{exact:true}).click();
  await page.getByText(/선택한 게임이나 설치 상태가 바뀌었습니다/).waitFor();
  assert.equal(await page.evaluate(()=>window.restoreCalls),0);
  await restore.click();
  await modal.getByText("복구 실행",{exact:true}).click();
  await page.waitForFunction(()=>window.restoreCalls===1);
  console.log("Restore defaults to Cancel, refuses a stale journal and accepts a fresh confirmation.");
  await start();
  await page.evaluate(()=>{window.testTransfer={phase:"idle",cached:["second"]};});
  await detail.locator(".stateTag").filter({hasText:/2 · 다운로드 완료/}).waitFor();
  await detail.click();
  await choice.getByText("다운로드 완료",{exact:true}).waitFor();
  assert.equal(await page.locator(".variantChoice.active .stateTag").count(),0);
  await choice.click();
  await page.getByRole("button",{name:"모드 설치",exact:true}).waitFor();
  assert.equal(await page.locator(".eclipseDownload").count(),0);
  await page.evaluate(()=>{window.testTransfer={phase:"idle",jobs:[{appid:"3489700",slug:"second",phase:"download",percent:2,received:2097152,token:"second-download"}]};});
  await page.locator(".transferCount").filter({hasText:"1"}).waitFor();
  await page.getByRole("button",{name:/이클립스.*다운로드 작업 1개/}).waitFor();
  await page.locator(".eclipseBack").click();
  await page.evaluate(()=>{window.testTransfer.jobs[0].paused=true;});
  await detail.click();
  await page.locator(".transferControl").filter({hasText:"이어받기"}).waitFor();
  assert.equal(await choice.getAttribute("aria-pressed"),"true");
  assert.ok(await choice.isDisabled());
  await page.locator(".transferCancel").click();
  await focus('.modal button:first-child');
  assert.match(await modal.innerText(),/Stellar Blade[\s\S]*second · 2[\s\S]*2\.0 MiB/);
  assert.equal(await page.evaluate(()=>document.activeElement.innerText),"돌아가기");
  await page.keyboard.press("Enter");
  await modal.waitFor({state:"detached"});
  await page.evaluate(()=>{window.testTransfer={phase:"idle",cached:["second"],jobs:[]};});
  await page.getByRole("button",{name:"모드 설치",exact:true}).waitFor();
  assert.equal(await choice.getAttribute("aria-pressed"),"true");
  await page.locator(".variantChoice").first().click();
  await page.evaluate(()=>{window.testTransfer={appid:"3489700",slug:"second",phase:"download",percent:3,token:"second-install"};});
  await page.locator('[data-transfer-token="second-install"]').waitFor();
  assert.equal(await choice.getAttribute("aria-pressed"),"true");
  await page.evaluate(()=>{window.testTransfer={phase:"idle",jobs:[{appid:"1091500",slug:"stellar",phase:"download",percent:7,token:"other-download"}]};});
  await page.locator(".transferControl").waitFor({state:"detached"});
  assert.equal(await choice.getAttribute("aria-pressed"),"true");
  await page.getByRole("button",{name:"조합",exact:true}).click();
  await page.locator(".transferCount").filter({hasText:"1"}).waitFor();
  await page.evaluate(()=>{window.testTransfer={phase:"idle",jobs:[]};});
  await page.locator(".transferCount").waitFor({state:"hidden",timeout:7000});
  console.log("Per-variant cache and background download count verified.");
  await start();
  await detail.click();
  for (const phase of ["error","error","cancelled"]) {
    await install.evaluate(el=>{
      const old=window.testTransfer;
      el.focus();
      el.click();
      window.testTransfer=old || {phase:"idle",percent:0};
    });
    await page.waitForTimeout(720);
    assert.ok(await install.isDisabled());
    await page.evaluate(phase=>{
      window.testTransfer={appid:"3489700",phase,percent:0,message:"설치 중단",failure_event:String(window.installCalls)};
    },phase);
    await page.locator(".eclipseInstall:enabled").waitFor();
    await focus(".eclipseDownload:enabled");
  }
  assert.equal(await page.evaluate(()=>window.installCalls),3);
  assert.deepEqual(errors,[]);
  console.log("Preflight failure, identical retry and cancellation release controls without resubmitting.");
  for (const pending of ["install","restore"]) {
    await start(pending);
    await detail.click();
    const retry=page.locator(".eclipseRestore").filter({hasText:/시작 옵션/});
    await retry.first().waitFor();
    assert.equal(await retry.count(),1);
    assert.match(await retry.innerText(),pending==="restore"?/복구 재시도/:/설정 다시 시도/);
  }
  assert.deepEqual(errors,[]);
  console.log("Installation and restoration each show only their own pending launch retry.");
  await start("restore");
  await page.evaluate(()=>{window.overlayRouter.MainRunningApp={appid:3489700};});
  await detail.click();
  await page.locator(".eclipseRestore:disabled").waitFor();
  await page.getByText("게임 종료 후 복구 가능",{exact:true}).waitFor();
  await page.evaluate(()=>{window.overlayRouter.MainRunningApp={};});
  await page.waitForTimeout(1050);
  assert.equal(await page.locator(".eclipseRestore").isDisabled(),true);
  await page.evaluate(()=>{window.overlayRouter.MainRunningApp={appid:1091500};});
  await page.locator(".eclipseRestore:enabled").waitFor();
  console.log("Running target and unknown app block restore, other running apps do not.");

  // No install acknowledgement. An idle progress snapshot does not prove that
  // the file worker is idle, and checking status must not submit a second RPC.
  await page.clock.install();
  await start();
  await detail.click();
  const recheck=page.locator(".eclipseRecheck");
  const loseReply=async()=>{
    await install.evaluate(el=>{
      el.focus();el.click();
      window.testTransfer={appid:null,phase:"idle",percent:0,message:""};
    });
    await page.clock.runFor(8200);
    await recheck.waitFor();
    assert.ok(await install.isDisabled());
  };
  await loseReply();
  await focus(".eclipseRecheck");
  await recheck.click();
  await page.getByText("연결을 확인하고 다시 시도하세요.",{exact:true}).waitFor();
  await page.evaluate(()=>{window.testTransfer.file_busy=true;});
  await recheck.click();
  await page.getByText(/파일 작업이 진행 중입니다/).waitFor();
  assert.ok(await install.isDisabled());
  await page.evaluate(()=>{window.testTransfer.file_busy=false;});
  await recheck.click();
  await page.locator(".eclipseInstall:enabled").waitFor();
  await page.getByText(/진행 중인 파일 작업이 없습니다/).waitFor();
  assert.equal(await page.evaluate(()=>window.installCalls),1);
  await page.evaluate(()=>{window.oldReply=window.finishInstall;});
  await loseReply();
  await page.evaluate(()=>{
    window.oldReply();
    window.testTransfer={appid:"3489700",phase:"download",percent:21,token:"late-job",message:"다운로드 중"};
  });
  await page.clock.runFor(900);
  await page.locator(".transferControl").waitFor();
  assert.equal(await recheck.count(),0);
  assert.ok(await install.isDisabled());
  assert.equal(await page.evaluate(()=>window.installCalls),2);
  await page.clock.runFor(9000);
  assert.equal(await recheck.count(),0,"Unchanged progress is not a lost worker");
  await page.evaluate(()=>{window.testTransfer={phase:"idle",file_busy:false,appid:null,percent:0};});
  await page.clock.runFor(8800);
  await recheck.waitFor();
  await page.locator(".eclipseBack").click();
  await recheck.press("Enter");
  await focus(".eclipse-qam .tabs .tab.active");
  await detail.click();
  await page.locator(".eclipseInstall:enabled").waitFor();
  assert.equal(await page.evaluate(()=>window.installCalls),2);
  // B can start while the recheck of A is pending. Its progress must neither
  // reset A's timer nor leave the stale recheck permanently disabled.
  await start();
  await page.evaluate(()=>{
    window.mockEclipseGames.push({...window.mockEclipseGames[0],appid:"1091500",
      name:"Cyberpunk",path:"/other",mod_slug:"punk",variants:[]});
    window.holdEclipseCatalog=false;
  });
  await page.locator(".eclipseRefresh").click();
  const other=page.locator('[data-eclipse-id="1091500"] button').first();
  await other.waitFor();
  await detail.click();
  await loseReply();
  await recheck.evaluate(el=>{window.stallEclipse=true;el.click();});
  await page.locator(".eclipseBack").click();
  await other.click();
  await page.evaluate(()=>{window.loseStart=true;});
  await page.locator(".eclipseDownload").click();
  await page.evaluate(()=>window.releaseEclipse({phase:"idle",appid:null,file_busy:false}));
  await page.clock.runFor(900);
  await page.locator('[data-transfer-appid="1091500"] .transferControl').waitFor();
  await page.locator(".eclipseBack").click();
  await page.clock.runFor(9000);
  assert.notEqual(await recheck.getAttribute("aria-disabled"),"true");
  assert.equal(await page.evaluate(()=>window.mockJobNumber),1);
  await recheck.evaluate(el=>{window.stallEclipse=true;el.click();});
  await page.evaluate(()=>Object.assign(window.testTransfer,
    {appid:"3489700",phase:"download",percent:21,token:"live-job",message:"다운로드 중"}));
  await page.clock.runFor(900);
  await page.evaluate(()=>window.releaseEclipse({phase:"idle",appid:null,file_busy:false}));
  await detail.click();
  await page.locator('[data-transfer-token="live-job"]').waitFor();
  assert.equal(await recheck.count(),0);
  assert.ok(await install.isDisabled());
  assert.equal(await page.evaluate(()=>window.installCalls),1);
  await page.evaluate(()=>{window.testTransfer={phase:"idle",appid:null,jobs:window.testTransfer.jobs};});
  await page.clock.runFor(8800);
  await recheck.waitFor();
  assert.ok(await install.isDisabled());
  await page.locator(".eclipseBack").click();
  await page.getByText("다운로드 작업 1/3",{exact:true}).waitFor();
  assert.equal(await page.locator(".transferCount").innerText(),"1");
  await page.locator('[data-transfer-appid="1091500"] .transferControl').waitFor();
  assert.equal(await detail.locator(".stateTag").count(),0);
  assert.deepEqual(errors,[]);
  console.log("Unconfirmed installation, busy worker, read-only recheck and late replies passed.");
}
