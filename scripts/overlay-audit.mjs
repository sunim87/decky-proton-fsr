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
