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
}
