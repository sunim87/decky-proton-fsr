import assert from "node:assert/strict";

// Keep latency, focus transitions and state isolation deterministic. Nothing
// here writes to a live Steam account, downloads a mod or launches a game.
export async function verifyReturn(page,errors) {
  const b=name=>page.getByRole("button",{name,exact:typeof name==="string"});
  const click=name=>b(name).click();
  const wait=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const active=async selector=>page.waitForFunction(s=>document.activeElement?.matches(s),selector);
  const back=async()=>{
    await click("관리");
    await page.locator(".langPicker").waitFor();
    await b("새로고침").press("Escape");
  };
  const choice=page.locator(".copyScope .active");
  const select=async name=>{
    await page.locator(".dfsr > .stack > button.game").click();
    await page.getByText(name,{exact:true}).first().click();
    await page.locator(".launchToggle").waitFor();
  };
  const preview=page.locator(".launchPreview .code");
  await page.setViewportSize({width:300,height:454});
  await page.goto("http://localhost/");
  await page.addStyleTag({content:".panel{height:100vh;overflow-y:auto;padding-bottom:0}"});
  await page.locator(".launchToggle").waitFor();
  await page.evaluate(()=>window.statusMock.state="installed");
  await select("Stellar Blade™");
  await click("기존 옵션 포함");
  for(const name of ["옵티","이클립스","오버레이","관리"]) {
    await click(name);
    if(name==="이클립스") await page.locator("[data-eclipse-id]").first().waitFor();
    await click(name==="관리"?"관리":"조합");
    await b("병합 복사").waitFor();
    assert.equal(await choice.innerText(),"기존 옵션 포함");
    await click("병합 복사");
    await b("복사됨").waitFor();
    const command=await page.evaluate(()=>window.copied);
    assert.equal(command,await preview.textContent());
    assert.match(command,/WINEDLLOVERRIDES=.*%command% -dx12$/);
  }
  await select("귀무자");
  await b("조합 복사").waitFor();
  assert.doesNotMatch(await preview.textContent(),/WINEDLLOVERRIDES/);
  await select("Stellar Blade™");
  assert.equal(await choice.innerText(),"조합만");
  console.log("Correct copy scope on four returns and clean state across games.");

  const delay=async()=>{
    await page.evaluate(()=>{window.resumeStatus=null;window.delayStatus=true;});
  };
  const resume=async()=>{
    await page.waitForFunction(()=>!!window.resumeStatus);
    await page.evaluate(()=>window.resumeStatus());
    await wait();
  };
  for (const [selector,move] of [[".launchRead",false],[".launchCopy",false],[".launchRead",true],[".launchCopy",true]]) {
    await delay();
    const action=page.locator(selector);
    await page.waitForFunction(s=>document.querySelector(s)?.matches(":enabled"),selector);
    await action.press("Enter");
    await page.waitForFunction(()=>!!window.resumeStatus);
    assert.ok(await action.isDisabled());
    if (move) await b("옵티").focus();
    await resume();
    await page.waitForFunction(s=>document.querySelector(s)?.matches(":enabled"),selector);
    if (!move) await active(selector);
    else assert.ok(await b("옵티").evaluate(el=>document.activeElement===el));
  }
  await delay();
  await page.locator(".launchCopy").press("Enter");
  await page.waitForFunction(()=>!!window.resumeStatus);
  await click("오버레이");
  await resume();
  assert.equal(await page.locator(".dfsr > .tabs .active").innerText(),"오버레이");
  await click("조합");
  console.log("Read and copy restore focus unless the user moved or switched panels.");

  await click("이클립스");
  const rows=page.locator('[data-eclipse-id="3489700"] button');
  await rows.nth(1).waitFor();
  await rows.nth(1).focus();
  await back();
  await active("[data-eclipse-id]:not([data-preferred]) button");
  assert.ok(await rows.nth(1).evaluate(el=>el===document.activeElement));
  await page.locator(".eclipse-qam .tabs button").nth(1).click();
  const search=page.locator(".eclipse-qam input");
  await search.fill("Stellar");
  await rows.last().click();
  await b("모드 다운로드 및 설치").focus();
  await back();
  await page.waitForFunction(()=>document.activeElement.innerText==="모드 다운로드 및 설치" || document.activeElement.innerText?.trim()==="모드 다운로드 및 설치");
  await page.locator(".eclipseBack").press("Escape");
  assert.equal(await search.inputValue(),"Stellar");
  assert.ok(await page.locator(".eclipse-qam .tabs button").nth(1).evaluate(el=>el.classList.contains("active")));
  await search.fill("");
  await page.evaluate(()=>window.testTransfer={phase:"idle",percent:0,message:"",jobs:[
    {appid:"1091500",token:"job1",phase:"download",percent:33,message:"다운로드 중"},
    {appid:"3489700",token:"job2",phase:"download",percent:51,message:"다운로드 중"}
  ]});
  await page.locator(".transferToggle").click();
  const second=page.locator('[data-transfer-token="job2"] .transferControl');
  await second.focus();
  await click("옵티");
  await page.evaluate(()=>window.testTransfer.jobs.reverse());
  await click("이클립스");
  await active('[data-transfer-token="job2"] .transferControl');
  await click("관리");
  await page.evaluate(()=>window.testTransfer.jobs=window.testTransfer.jobs.filter(n=>n.token==="job1"));
  await click("관리");
  await active('[data-transfer-token="job1"] .transferControl');
  await page.evaluate(()=>window.testTransfer.jobs=[]);
  await active(".eclipse-qam .tabs .tab.active");
  console.log("Eclipse list, detail, search, filter, reordered and completed downloads.");

  await click("오버레이");
  await click("내장 오버레이 켜기");
  await page.locator(".hudLevels").waitFor();
  await page.locator(".hudOption").first().click();
  const title=page.locator(".hudTitle");
  await title.click();
  await page.locator(".hudGrid").getByText("배치",{exact:true}).click();
  const expand=page.locator(".hudExpand").nth(1);
  await expand.click();
  const group=await expand.evaluate(el=>el.closest("[data-hud-param]").dataset.hudParam);
  await back();
  await active(".hudExpand");
  assert.equal(await expand.getAttribute("aria-expanded"),"true");
  assert.ok(await expand.evaluate((el,group)=>el===document.activeElement && el.closest("[data-hud-param]").dataset.hudParam===group,group));
  await page.waitForTimeout(750);
  await page.evaluate(()=>window.rejectNextSave=true);
  await title.press("e");
  await page.locator(".hudRetrySave").waitFor();
  await page.locator(".hudRetrySave").click();
  await page.locator(".hudRetrySave").waitFor({state:"detached"});
  await page.waitForFunction(()=>window.ovSettings?.currentTabRoute==="TITLE");
  console.log("Overlay second detail control, expansion and save retry.");

  await click("조합");
  await b("기존 옵션 포함").waitFor();
  await page.evaluate(()=>{
    const write=Storage.prototype.setItem;
    window.blockPrefs=true;
    Storage.prototype.setItem=function(k,v){
      if(window.blockPrefs && k.endsWith(":prefs")) throw Error("test: full");
      write.call(this,k,v);
    };
  });
  await click("버전 표시");
  await page.locator(".prefsFailure").waitFor();
  await click("옵티");
  await click("조합");
  await page.locator(".prefsFailure").waitFor();
  assert.match(await preview.textContent(),/PROTON_FSR4_INDICATOR=1/);
  await page.evaluate(()=>window.blockPrefs=false);
  await click("저장 다시 시도");
  await page.locator(".prefsFailure").waitFor({state:"detached"});
  await active(".fsrSettings .title");
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem("decky-fsr:v1:42:app:3489700:prefs")).hud),true);
  await click("기존 옵션 포함");
  await delay();
  await page.evaluate(()=>window.copied="unchanged");
  await page.locator(".launchCopy").press("Enter");
  await page.waitForFunction(()=>!!window.resumeStatus);
  await page.evaluate(()=>{window.g_AccountID=777;localStorage.setItem("decky-fsr:v1:777:selected","3489700")});
  await resume();
  await b("조합 복사").waitFor();
  assert.equal(await choice.innerText(),"조합만");
  assert.doesNotMatch(await preview.textContent(),/PROTON_FSR4_INDICATOR/);
  assert.equal(await page.evaluate(()=>window.copied),"unchanged");
  assert.equal(await page.evaluate(()=>localStorage.getItem("decky-fsr:v1:777:app:3489700:prefs")),null);
  console.log("Failed draft retry and account switch during a delayed copy.");
  assert.deepEqual(errors,[]);
}
