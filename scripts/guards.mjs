import assert from "node:assert/strict";

// Exercise real focus events and the production bundle in the isolated Decky mock.
export async function verifyGuards(page,errors) {
  page.setDefaultTimeout(7000);
  const button=name=>page.getByRole("button",{name,exact:typeof name==="string"});
  const click=async name=>button(name).click();
  const focus=selector=>page.waitForFunction(s=>document.activeElement?.matches(s),selector);
  const frames=()=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
  const shot=async name=>{
    await page.mouse.move(0,0);
    await page.waitForTimeout(180);
    await page.screenshot({path:".run/guard-"+name+".png",animations:"disabled"});
  };
  const manage=async()=>{
    await click("관리");
    await page.locator(".appliedHeading button:enabled").waitFor();
  };
  const back=async()=>page.locator(".appliedHeading button").press("Escape");
  const delay=()=>page.evaluate(()=>{window.delayStatus=true;window.resumeStatus=null;});
  const finish=async()=>{
    await page.waitForFunction(()=>!!window.resumeStatus);
    await page.evaluate(()=>window.resumeStatus());
    await frames();
  };
  const reread=async()=>{
    await click("시작 옵션 다시 읽기");
    await page.locator(".launchRead:enabled").waitFor();
  };
  const goal=page.getByText("Stellar Blade™",{exact:true}).first();
  await page.setViewportSize({width:300,height:454});
  await page.goto("http://localhost/");
  await page.addStyleTag({content:".panel{height:100vh;overflow-y:auto;padding-bottom:0}"});
  await page.locator(".launchToggle").waitFor();
  await page.evaluate(()=>window.statusMock.state="installed");
  await click("게임 선택");
  const search=page.getByPlaceholder("게임 이름 또는 App ID");
  await search.fill("Stellar");
  const row=page.locator("button.game").first();
  await row.focus();
  await manage();
  await back();
  await focus("button.game");
  assert.equal(await search.inputValue(),"Stellar");
  assert.equal(await page.locator("button.game").count(),1);
  await shot("picker");
  await search.fill("");
  await click("비 Steam");
  await row.focus();
  await manage();
  await click("관리");
  await focus("button.game");
  assert.ok(await button("비 Steam").evaluate(el=>el.classList.contains("active")));
  await click("전체");
  await goal.click();
  await button("기존 옵션 포함").waitFor();
  console.log("Picker search, row and filter return via B and gear.");

  const copy=page.locator(".launchCopy");
  await page.evaluate(()=>{window.copied="unchanged";window.options[3489700]="~/.lsfg %command% -dx12"});
  await copy.press("Enter");
  await page.getByText(/시작 옵션이 바뀌었습니다/).first().waitFor();
  assert.equal(await page.evaluate(()=>window.copied),"unchanged");
  await page.locator('[role="status"]').filter({hasText:"시작 옵션이 바뀌었습니다"}).first().evaluate(node=>node.scrollIntoView({block:"start"}));
  await shot("blocked");
  await reread();
  await page.locator(".frameManaged").waitFor();
  await delay();
  await click("시작 옵션 다시 읽기");
  await page.locator(".frameChecking").waitFor();
  assert.equal(await page.locator(".frameChecking button:disabled").count(),3);
  assert.ok(await copy.isDisabled());
  await page.locator(".frameChecking").evaluate(el=>el.scrollIntoView({block:"center"}));
  await shot("reading");
  await page.locator(".frameChecking button").evaluateAll(nodes=>nodes.forEach(b=>b.click()));
  await finish();
  await page.locator(".frameManaged").waitFor();
  await shot("reread");
  await click("병합 복사");
  await button("복사됨").waitFor();
  assert.match(await page.evaluate(()=>window.copied),/~\/.lsfg %command% -dx12$/);
  await page.evaluate(()=>{
    window.previousSubscription=window.SteamClient.Apps.RegisterForAppDetails;
    delete window.SteamClient.Apps.RegisterForAppDetails;
    window.diskOnly="-dx12";
  });
  for (const disk of [true,false]) {
    if (!disk) await page.evaluate(()=>delete window.diskOnly);
    await reread();
    await page.locator(".frameChecking .buildFlag").waitFor();
    assert.ok(await button("MAKO").isDisabled());
    assert.ok(await copy.isDisabled());
    await button("MAKO").evaluate(b=>b.click());
  }
  await page.evaluate(()=>{
    window.SteamClient.Apps.RegisterForAppDetails=window.previousSubscription;
    window.options[3489700]="%command% -dx12";
  });
  await reread();
  assert.doesNotMatch(await page.locator(".launchPreview .code").textContent(),/mako-run|\.lsfg/);
  await click("고급 옵션");
  await delay();
  await click("시작 옵션 다시 읽기");
  await page.locator(".frameChecking").waitFor();
  assert.ok(await button("AMD MLFG 요청").isDisabled());
  await finish();
  await page.locator(".launchRead:enabled").waitFor();
  assert.ok(await button("AMD MLFG 요청").isEnabled());
  const alias=button("FSR4_MODEL 별칭 사용");
  await alias.focus();
  await shot("before-advanced");
  await manage();
  await back();
  await page.waitForFunction(()=>document.activeElement?.matches("button") && document.activeElement.innerText.includes("FSR4_MODEL"));
  assert.ok(await alias.evaluate(el=>el===document.activeElement));
  await shot("advanced");
  console.log("Stale standalone copy rejected, LSFG protected, MLFG locked, advanced focus restored.");

  await page.evaluate(()=>window.options[3489700]="~/.lsfg %command% "+Array.from({length:45},(_,i)=>"-flag"+i+"=value").join(" "));
  await reread();
  const code=page.locator(".launchPreview .code");
  const toggle=page.locator(".launchToggle");
  if (await toggle.getAttribute("aria-expanded")!=="true") await toggle.click();
  await page.locator(".scrollHint").waitFor();
  await code.focus();
  await code.evaluate(n=>n.scrollTop=180);
  await frames();
  await manage();
  await delay();
  await back();
  await page.waitForFunction(()=>!!window.resumeStatus);
  await page.waitForTimeout(1350);
  assert.equal(await page.locator(".dfsr .game:focus").count(),0);
  await finish();
  await focus(".launchPreview .code");
  assert.equal(await code.evaluate(n=>n.scrollTop),180);
  await shot("restored");
  await manage();
  await page.evaluate(()=>window.options[3489700]+=" -changed");
  await click("관리");
  await focus(".launchPreview .code");
  assert.equal(await code.evaluate(n=>n.scrollTop),0);
  assert.match(await code.textContent(),/-changed$/);
  await shot("changed");
  await code.press("Escape");
  await page.locator(".dfsr > .stack > .game").click();
  assert.equal(await search.inputValue(),"");
  await page.getByText("귀무자",{exact:true}).first().click();
  await toggle.waitFor();
  assert.equal(await toggle.getAttribute("aria-expanded"),"false");
  assert.equal(await page.locator(".advancedToggle").getAttribute("aria-expanded"),"false");
  console.log("Unchanged command offset retained, changed command reset, games isolated.");

  await manage();
  const refresh=page.locator(".appliedHeading button");
  for(const move of [false,true]) {
    await delay();
    await refresh.press("Enter");
    await page.waitForFunction(()=>!!window.resumeStatus);
    assert.ok(await refresh.isDisabled());
    if (move) await page.locator(".langPicker button").focus();
    await finish();
    await page.locator(".appliedHeading button:enabled").waitFor();
    await focus(move ? ".langPicker button" : ".appliedHeading button");
    await shot(move ? "moved" : "refresh");
  }
  console.log("Refresh focus restored without overriding a later move.");

  await page.evaluate(()=>{
    window.mockManaged=true;
    window.mockEclipseGames=[
      {appid:"3489700", name:"Stellar Blade™", installed:true, launch_required:true},
      {appid:"1091500", name:"A clear record", installed:true},
      {appid:"4567", name:"Z pending", installed:true, launch_pending:true, restore_pending:true},
    ];
  });
  await refresh.press("Enter");
  const records=page.locator("[data-recovery-id]");
  await page.locator('[data-recovery-id="4567"]').waitFor();
  assert.equal(await records.first().getAttribute("data-recovery-id"),"4567");
  assert.match(await records.first().textContent(),/시작 옵션 복구 대기/);
  await click(/Stellar Blade.*OptiScaler 0\.9\.0/);
  assert.match(await page.locator(".recoverySummary .kept").textContent(),/이클립스/);
  await click("이클립스 원상 복구");
  const summary=page.getByRole("dialog").locator(".recoverySummary");
  assert.match(await summary.locator(".modified").textContent(),/이클립스.*모드 파일.*시작 옵션/);
  assert.match(await summary.locator(".kept").textContent(),/OptiScaler 0\.9\.0/);
  await click("취소");
  await click("‹ 게임 목록");
  await focus('button.game:has([data-recovery-id="3489700"])');
  await page.evaluate(()=>{delete window.mockEclipseGames; delete window.mockManaged;});
  console.log("Pending restores sort first, Opti versions and retained settings survive recovery previews.");

  await click("이클립스");
  await page.locator('[data-eclipse-id="3489700"] button').first().click();
  const download=page.locator(".eclipseDownload");
  await page.evaluate(()=>window.loseStart=true);
  await download.press("Enter");
  await page.waitForFunction(()=>!!window.lateStart);
  await page.evaluate(()=>Object.assign(window.testTransfer.jobs[0],{phase:"error",message:"다운로드 실패"}));
  await page.getByText("다운로드 실패",{exact:true}).first().waitFor();
  await focus(".eclipseDownload:enabled");
  await page.evaluate(()=>{window.loseStart=false;window.testJobCaption="모드 다운로드 중";window.lateStart({ok:false,error:"old request"});});
  await download.press("Enter");
  await focus(".transferControl");
  await page.setViewportSize({width:300,height:518});
  await shot("progress");
  await page.evaluate(()=>window.testTransfer={phase:"idle",message:"",percent:0,jobs:[],cached:["stellar"]});
  await focus(".eclipseInstall:enabled");
  await button("모드 설치").waitFor();
  await shot("ready");
  await page.evaluate(()=>{window.holdInstall=true;window.markInstalled=true;});
  await button("모드 설치").press("Enter");
  await focus(".transferControl");
  await page.evaluate(()=>window.finishInstall());
  await page.locator(".eclipseRestore:enabled").waitFor();
  await focus(".eclipseBack");
  await shot("installed");
  console.log("Eclipse failed start, retry, download, install and safe post-install focus.");
  await click("조합");
  await page.locator(".dfsr > .stack > button.game").click();
  const refreshGames=page.locator(".pickerRefresh");
  await delay();
  await refreshGames.press("Enter");
  await page.waitForFunction(()=>!!window.resumeStatus);
  assert.equal(await refreshGames.getAttribute("aria-disabled"),"true");
  await focus(".pickerRefresh");
  await finish();
  await focus(".pickerRefresh:not([aria-disabled=true])");
  await search.fill("Stellar");
  await click("비 Steam");
  await page.evaluate(()=>{
    window.g_AccountID=43;
    window.collectionStore.localGamesCollection.allApps=[{appid:791,display_name:"Mock Player Two",rt_last_played:40}];
  });
  await refreshGames.press("Enter");
  await page.getByText("Mock Player Two",{exact:true}).first().waitFor();
  assert.equal(await search.inputValue(),"");
  assert.equal(await button("전체").getAttribute("aria-pressed"),"true");
  console.log("Picker refresh stays focused and account switches reset search and filters.");

  await page.clock.install();
  for (const mode of ["clear","read","eclipse"]) {
    await page.goto("http://localhost/");
    await page.locator(".launchToggle").waitFor();
    await page.evaluate(()=>{
      window.ovSettings={perAppSetting:{"999":{overwrite:true,index:3}}};
      window.restoreCalls=0;
      window.testToasts=[];
    });
    await manage();
    const eclipse=mode==="eclipse";
    await click(eclipse?/Cyberpunk 2077/:/Steam · 999/);
    await click(eclipse?"이클립스 원상 복구":"전역 설정으로 복구");
    await page.evaluate(value=>window.holdRecovery=value,mode);
    await click("복구 실행");
    await page.waitForFunction(()=>!!window.lateRecovery);
    await page.clock.fastForward(eclipse?30500:8500);
    await page.locator(".appliedHeading button:enabled").waitFor();
    await page.waitForFunction(()=>window.testToasts.length);
    const message=await page.evaluate(()=>window.testToasts.at(-1));
    if (mode==="clear") assert.match(message,/오버레이 복구 완료/);
    else assert.match(message,/시간 초과|지연/);
    await page.evaluate(()=>window.lateRecovery({ok:true}));
    await frames();
    assert.equal(await page.evaluate(()=>window.testToasts.at(-1)),message);
    assert.equal(await page.evaluate(()=>window.clearCalls||window.restoreCalls),1);
    if (!eclipse) assert.equal(await button(/Steam · 999/).count(),0);
  }
  console.log("Lost overlay delete, profile verification and Eclipse restore replies release Manage without replay.");
  await page.goto("http://localhost/");
  await page.locator(".launchToggle").waitFor();
  await page.evaluate(()=>{window.loseDllReply=true;});
  await click(/DLL 설치/);
  await page.waitForFunction(()=>window.dllChanges===1);
  await page.clock.runFor(8300);
  await page.getByText(/공용 DLL 설치됨/).first().waitFor();
  await page.evaluate(()=>{window.firstDll=window.lateDll;});
  await manage();
  await click("공용 DLL 관리");
  await click("공용 DLL 삭제");
  await click("DLL 삭제");
  await page.waitForFunction(()=>window.dllChanges===2);
  await page.evaluate(()=>window.hidePanel(true));
  await page.evaluate(()=>window.hidePanel(false));
  await page.clock.runFor(8300);
  await page.evaluate(()=>window.firstDll({...window.statusMock,state:"installed",message:"late install"}));
  await click("조합");
  await button(/DLL 설치/).waitFor();
  assert.equal(await page.evaluate(()=>window.dllChanges),2);
  console.log("Lost DLL change replies reconcile from status, including after remount, without replay.");
  assert.deepEqual(errors,[]);
}
