import assert from "node:assert/strict";

// Use the actual panel timeouts. A lost RPC response must never cause
// another automatic toggle or take focus away from a later user choice.
export async function verifyOverlay(page, errors) {
  const button = name => page.getByRole("button", {name, exact:true});
  const focus = label => page.waitForFunction(text => document.activeElement?.innerText === text,
    label, {timeout:17000});
  const ready = () => page.waitForFunction(() => !document.querySelector(".dfsr > .stack")?.innerText.includes("준비 중"),
    null, {timeout:17000});
  const on="내장 오버레이 켜기", off="내장 오버레이 끄기";
  await page.goto("http://localhost/");
  await button("오버레이").click();
  await button(on).press("Enter");
  await focus("2");
  await page.evaluate(()=>{window.SystemPerfStore.SetPerfOverlayLevel=()=>false;});
  await button("3").click();
  const feedback=page.locator(".hudLevelNotice");
  await feedback.filter({hasText:"변경을 확인하지 못했습니다"}).waitFor();
  assert.equal(await button("2").getAttribute("aria-pressed"),"true");
  await page.evaluate(()=>{window.SystemPerfStore.SetPerfOverlayLevel=()=>{};});
  await button("4").click();
  await feedback.filter({hasText:"Steam 변경 확인 중"}).waitFor();
  await feedback.filter({hasText:"변경을 확인하지 못했습니다"}).waitFor();
  await page.evaluate(()=>{window.SystemPerfStore.SetPerfOverlayLevel=function(v){this.msgSettingsGlobal.perf_overlay_level=v};});
  const writes = await page.evaluate(()=>{window.loseNextSave=true;return window.settingWrites||0;});
  await button("3").click();
  await feedback.waitFor({state:"hidden"});
  assert.equal(await button("3").getAttribute("aria-pressed"),"true");
  await page.getByText(/오버레이 저장 응답이 늦어/).waitFor({timeout:6200});
  await page.waitForFunction(()=>window.overlayChecks===1,null,{timeout:11000});
  await page.getByText(/오버레이 저장 응답이 늦어/).waitFor({state:"hidden"});
  assert.equal(await page.evaluate(()=>window.settingWrites),writes+1);
  assert.equal(await page.locator(".hudRetrySave").count(),0);
  console.log("Steam refusal, delayed level change and saved value verification without replay passed.");
  await page.goto("http://localhost/");
  await button("오버레이").click();
  await button(on).press("Enter");
  await focus("2");
  const field=page.locator(".hudOption").first();
  await field.focus();
  await page.evaluate(()=>window.overlayRouter.MainRunningApp={appid:888,display_name:"Next game"});
  await page.getByText("Next game").waitFor();
  await focus("2");
  await field.focus();
  await page.evaluate(()=>window.SystemPerfStore.msgSettingsGlobal.perf_overlay_level=2);
  await focus("3");
  await field.focus();
  await page.evaluate(()=>window.overlayRouter.MainRunningApp=null);
  await page.getByText("Next game").waitFor({state:"hidden"});
  await focus("3");
  const header=page.locator(".hudHeader");
  for (const waiting of ["runtime",""]) {
    await button(off).focus();
    await page.evaluate(value=>window.waiting=value,waiting);
    await header.waitFor({state:waiting?"hidden":"visible"});
    await focus("3");
  }
  await button("조합").focus();
  await page.evaluate(()=>window.SystemPerfStore.msgSettingsGlobal.perf_overlay_level=1);
  await page.locator(".hudLevels .active").filter({hasText:"2"}).waitFor();
  assert.equal(await page.evaluate(()=>document.activeElement.innerText),"조합");
  await field.focus();
  await page.evaluate(()=>{
    document.querySelector(".hudEditor > button:last-child").click();
    window.overlayRouter.MainRunningApp={appid:999,display_name:"Modal game"};
  });
  await page.getByRole("dialog").waitFor();
  await page.getByText("Modal game").waitFor();
  assert.equal(await page.evaluate(()=>!!document.activeElement.closest(".hudEditor")),false);
  console.log("Overlay app, level and status changes preserve controller focus without interrupting a tab or dialog.");
  for (const mode of ["normal","before","after","follow","moved","disableBefore","disableAfter","restart"]) {
    await page.goto("http://localhost/");
    await button("오버레이").click();
    await button(on).waitFor();
    await page.evaluate(m=>{
      if (m==="follow") window.waiting="initial";
      window.holdOverlay=m==="moved" ? "after" : m;
    },mode);
    await button(on).press("Enter");
    if(mode==="moved") await button("조합").focus();
    if(mode==="normal" || mode.startsWith("disable")) {
      await focus("2");
      await page.evaluate(m=>window.holdOverlay=m==="disableBefore"?"before":m==="disableAfter"?"after":null,mode);
      await button(off).press("Enter");
    } else if(mode==="restart") {
      await focus("2");
      await page.evaluate(()=>{window.service=false;window.holdOverlay="before";});
      await page.waitForFunction(()=>window.switchCalls===2,null,{timeout:8500});
    } else if(mode==="follow") {
      await button("호환 모드로 연결").press("Enter");
    }
    const label = mode==="moved" ? "조합" : mode==="restart" ? "오버레이 다시 연결"
      : ["after","disableBefore","follow"].includes(mode) ? "2" : on;
    await ready();
    await focus(label);
    await page.waitForTimeout(200);
    assert.equal(await page.evaluate(()=>window.switchCalls),mode==="restart" || mode==="normal" || mode.startsWith("disable") ? 2 : 1);
    assert.equal(await page.evaluate(()=>document.activeElement.innerText),label);
    console.log("Overlay", mode, "focus and switch count verified.");
  }
  assert.deepEqual(errors,[]);
}
