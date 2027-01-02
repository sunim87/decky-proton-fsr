import { build } from "esbuild";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const version = JSON.parse(readFileSync("package.json", "utf8")).version;
const pluginName = JSON.parse(readFileSync("plugin.json", "utf8")).name;
mkdirSync(".run", { recursive: true });
const exe = [
  process.env.CHROME_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/usr/bin/chromium",
  "/usr/bin/google-chrome",
].find((p) => p && existsSync(p));
const bundle = (
  await build({
    entryPoints: ["tests/preview.tsx"],
    jsxImportSource: "react",
    bundle: true,
    write: false,
    format: "iife",
    define: { "process.env.NODE_ENV": '"production"' },
  })
).outputFiles[0].text;
const html = `<!doctype html><html lang=ko><meta charset=utf-8><style>
body{background:#141e28;margin:0;font-family:'Malgun Gothic',sans-serif;color:#dce8f2}
.panel{background:#192735;width:100%;padding-bottom:8px}
header{display:flex;align-items:center;gap:9px;padding:12px}
header>span{display:flex;color:#70e2da}
.dfsr button:not(.b){background:#293e50;color:inherit;border:0;font-family:inherit}
input{background:#0d1b28;color:white;border:none;border-radius:6px;padding:11px}
.previewSlider{padding:9px 0}
.previewSlider input{appearance:none;display:block;background:#41586b;width:100%;height:7px;margin:15px 0 10px;padding:0}
.previewSlider input::-webkit-slider-thumb{appearance:none;width:20px;height:20px;border-radius:50%;background:white;box-shadow:0 0 4px #0009}
.shade{position:fixed;inset:0;background:#0a192480;display:flex;align-items:center;justify-content:center;z-index:10}
.modal{border-radius:10px;background:#172939;width:min(530px,92vw);max-height:90vh;overflow:auto}
h3{padding:8px 16px}
.controls{display:flex;justify-content:flex-end;padding:14px;gap:10px}
.controls button{padding:10px;font:inherit;color:white;background:#246173;border-radius:5px;border:none}
</style><div id=root></div><script src="/mock.js"></script><script type=module>import init from "/plugin.js"; window.start(init)</script></html>`;
const browser = await chromium.launch({
  executablePath: exe,
  headless: true,
  args: ["--disable-background-networking", "--disable-component-update"],
});
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 800 } });
  const errors = [];
  page.on("pageerror", (e) => {console.error(e.stack); errors.push(e.message)});
  await page.route("**/*", (route) => {
    const u = new URL(route.request().url());
    if (u.origin !== "http://localhost") return route.abort();
    return route.fulfill(
      u.pathname === "/mock.js"
        ? { body: bundle, contentType: "application/javascript" }
        : u.pathname === "/plugin.js"
          ? { body: readFileSync(process.env.DFSR_PREVIEW_BUILD || "dist/index.js"), contentType: "application/javascript" }
          : { body: html, contentType: "text/html" },
    );
  });
  page.setDefaultTimeout(4500);
  if (process.argv.includes("--combo-close")) {
    const { verifyComboClose } = await import("./combo-close.mjs");
    await verifyComboClose(page, errors);
  } else if (process.argv.includes("--guards")) {
    const { verifyGuards } = await import("./guards.mjs");
    await verifyGuards(page, errors);
  } else if (process.argv.includes("--fsr4-updates")) {
    const { verifyFsr4Updates } = await import("./fsr4-updates.mjs");
    await verifyFsr4Updates(page, errors);
  } else if (process.argv.includes("--ini-settings")) {
    const { verifyIniSettings } = await import("./ini-settings.mjs");
    await verifyIniSettings(page, errors);
  } else if (process.argv.includes("--old-downloads")) {
    const { verifyOldDownloads } = await import("./old-downloads.mjs");
    await verifyOldDownloads(page, errors);
  } else if (process.argv.includes("--eclipse-recovery")) {
    const { verifyEclipseRecovery } = await import("./eclipse-recovery.mjs");
    await verifyEclipseRecovery(page,errors);
  } else if (process.argv.includes("--eclipse-audit")) {
    const { verifyEclipse } = await import("./eclipse-audit.mjs");
    await verifyEclipse(page, errors);
  } else if (process.argv.includes("--overlay-audit")) {
    const { verifyOverlay } = await import("./overlay-audit.mjs");
    await verifyOverlay(page, errors);
  } else if (process.argv.includes("--return")) {
    const { verifyReturn } = await import("./return.mjs");
    await verifyReturn(page, errors);
  } else if (process.argv.includes("--layout")) {
    const { verifyLayout } = await import("./layout.mjs");
    await verifyLayout(page, errors);
  } else if (process.argv.includes("--languages")) {
    const { verifyLanguages } = await import("./languages.mjs");
    await verifyLanguages(page, errors);
  } else {
  await page.goto("http://localhost/");
  const btn = (name) => page.getByRole("button", { name, exact: typeof name === "string" });
  const click = async (name) => {
    await btn(name).click();
  };
  const setProfiles = (ids) =>
    page.evaluate((ids) => {
      window.lsfgConfig = ids === null ? null : { profile: [{ active_in: ids.map(String) }] };
    }, ids);
  const managed = async () => {
    await page.getByText(/Decky LSFG-VK 플러그인에서/).first().waitFor();
    await page.locator(".frameManaged").waitFor();
    for (const mode of ["MAKO", "LSFG-VK", "추가 안 함"]) assert.equal(await btn(mode).count(),0,mode);
    assert.equal(await btn(/LSFG-VK 2.0 직접 설정|프레임 배율|플로 스케일/).count(), 0);
    const text = await page.locator(".dfsr .code").textContent();
    assert.match(text, /PROTON_FSR4_MODEL=int8_lite/);
    assert.doesNotMatch(text, /mako|lsfg|ENABLE_GAMESCOPE_WSI/i);
    return text;
  };
  const panels = {};
  const shot = async (name) => {
    await page.mouse.move(0, 0);
    await page.evaluate(() => document.activeElement?.blur());
    await page.waitForTimeout(175);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
    panels[name] = await page.locator(".panel").evaluate((el) => el.outerHTML);
    await page.locator(".panel").screenshot({ path: ".run/" + name + ".png" });
  };
  // An updated game with no applied records can still acknowledge its build.
  await btn("게임 선택").waitFor();
  await page.evaluate(() => {
    window.testBuilds = {3489700:"101", 2358720:"202"};
    const save = Storage.prototype.setItem;
    Storage.prototype.setItem = function(k,v) {
      if (k === "decky-proton-fsr.build.2358720") throw Error("quota");
      if (k === "decky-proton-fsr.build.3489700" && v === "101" && !window.retryBuild) return;
      return save.call(this,k,v);
    };
    localStorage.setItem("decky-proton-fsr.build.3489700","100");
    window.testSnapshot = {matched:1,readable:1,loaded:["D3D12"],configured:["FSR4","모델 fp8","모델 int8_lite"]};
    window.overlayRouter.MainRunningApp = {appid:3489700};
  });
  await click("게임 선택");
  await click("새로고침");
  await click(/업데이트된 게임만 보기/);
  await page.getByText("업데이트 감지 · 1",{exact:true}).waitFor();
  assert.equal(await btn(/귀무자/).count(),0);
  await page.getByText(/게임 1개의 빌드 기록/).waitFor();
  await page.evaluate(()=>window.failBuilds=true);
  await click("새로고침");
  await page.getByText(/업데이트 확인에 실패/).waitFor();
  assert.equal(await page.getByText("모든 업데이트를 확인했습니다.").count(),0);
  await page.evaluate(()=>window.failBuilds=false);
  await click("새로고침");
  await page.getByText("업데이트 감지 · 1",{exact:true}).waitFor();
  await click(/전체 게임으로 돌아가기/);
  const librarySearch=page.getByPlaceholder("게임 이름 또는 App ID");
  await librarySearch.fill("StellarBlade");
  await btn(/Stellar Blade/).waitFor();
  assert.equal(await btn(/귀무자/).count(),0);
  await librarySearch.fill("Onimusha");
  await btn(/귀무자/).waitFor();
  assert.equal(await btn(/Stellar Blade/).count(),0);
  await librarySearch.fill("");
  await btn(/귀무자/).waitFor();
  await click(/Stellar Blade/);
  await page.locator(".buildFlag").waitFor();
  await click(/실시간 적용 상태/);
  await page.locator(".liveCard").getByText("D3D12").waitFor();
  await page.locator(".liveCard").getByText(/모델 FP8.*모델 INT8 Lite/).waitFor();
  await page.locator(".liveCard").getByText(/여러 모델이 감지/).waitFor();
  await shot("live-status");
  await page.evaluate(() => window.overlayRouter.MainRunningApp = null);
  await page.locator(".liveCard").waitFor({state:"detached"});
  await click(/Stellar Blade/);
  await click("이 빌드 확인 완료");
  await page.getByText(/확인 결과를 저장하지 못했습니다/).waitFor();
  await page.evaluate(()=>window.retryBuild=true);
  await click("이 빌드 확인 완료");
  await btn("이 빌드 확인 완료").waitFor({state:"detached"});
  assert.equal(await page.evaluate(()=>localStorage.getItem("decky-proton-fsr.build.3489700")), "101");
  await page.evaluate(()=>localStorage.clear());
  await page.reload();
  await btn("게임 선택").waitFor();
  await shot("start");
  assert.deepEqual(await page.locator(".dfsr>.tabs .tab").allTextContents(),["조합","옵티","이클립스","오버레이"]);
  await page.evaluate(()=>window.standaloneEclipse=true);
  await click("이클립스");
  await page.getByText(/독립형 Decky Eclipse/).waitFor();
  await page.evaluate(()=>window.standaloneEclipse=false);
  await click("조합");
  await click("이클립스");
  await btn(/Cyberpunk 2077/).waitFor();
  await shot("eclipse");
  await page.evaluate(()=>window.stallEclipse=true);
  await page.waitForFunction(()=>!!window.releaseEclipse);

  const modSearch=page.getByPlaceholder("게임 이름 또는 App ID");
  await modSearch.fill("３４８９７００");
  await btn(/Stellar Blade/).first().waitFor();
  assert.equal(await btn(/Cyberpunk 2077/).count(),0);
  await page.getByText("검색 결과 1개 게임",{exact:true}).waitFor();
  await modSearch.fill("cyberpunk2077");
  await btn(/Cyberpunk 2077/).waitFor();
  assert.equal(await btn(/Stellar Blade/).count(),0);
  await modSearch.fill("");
  await page.evaluate(()=>window.testTransfer={phase:"download",message:"다운로드 중 · 77 / 423 MiB",percent:14,token:"sample",workers:6,speed:131072,eta:2768,appid:"3489700"});
  await page.getByText(/128.0 KiB.*46분/).waitFor({timeout:10000});
  await page.evaluate(()=>window.releaseEclipse({phase:"idle",percent:0,message:"stale",appid:null}));
  await page.waitForTimeout(100);
  assert.equal(await page.getByText(/128.0 KiB.*46분/).count(),1);
  await shot("eclipse-transfer");
  await page.getByText("다운로드 작업 1/3").waitFor();
  await page.evaluate(()=>window.losePause=true);
  await click("일시정지");
  await page.getByText("일시정지 1개").waitFor();
  await click("이어받기");
  await btn("일시정지").waitFor();
  await page.evaluate(()=>{window.losePause=false;window.latePause(false);});
  await page.waitForTimeout(100);
  assert.equal(await page.getByText("다운로드 상태가 변경되었습니다.").count(),0);
  await page.evaluate(()=>window.testTransfer={phase:"cancelled",message:"다운로드를 취소했습니다.",percent:0,appid:"3489700"});
  await page.getByText("다운로드를 취소했습니다.").waitFor();
  assert.equal(await page.getByRole("progressbar").count(),0);
  assert.ok(await btn(/새로고침/).isEnabled());
  await page.evaluate(()=>window.testTransfer=null);
  await page.getByText("다운로드를 취소했습니다.").waitFor({state:"detached"});
  await btn("일시정지").waitFor({state:"detached"});
  await click(/적용됨 1/);
  assert.equal(await btn(/Stellar Blade/).count(),0);
  await click(/Cyberpunk 2077/);
  await btn("원상 복구").waitFor();
  await shot("eclipse-detail");
  await click(/설치된 게임 목록/);
  await click("옵티");
  assert.equal(await page.evaluate(()=>window.optiRoute.path),"/decky-proton-fsr/optiscaler");
  await btn("전체 설정").waitFor();
  await shot("optiscaler");
  await click("전체 설정");
  assert.equal(await page.evaluate(()=>window.visited),"/decky-proton-fsr/optiscaler");
  await page.evaluate(()=>{
    const node=document.createElement("div");
    node.id="manager";
    document.body.append(node);
    window.showManager();
  });
  await page.locator("#manager [data-game-path] button").first().waitFor();
  await page.waitForFunction(()=>{
    const tab=document.querySelector('#manager [role="tab"]');
    tab.focus();
    tab.dispatchEvent(new CustomEvent("vgp_ondirection",{detail:{button:10},bubbles:true,cancelable:true}));
    return !!document.activeElement.closest("#manager [data-game-path]");
  });
  assert.ok(await page.evaluate(()=>document.activeElement.dispatchEvent(
    new CustomEvent("vgp_ondirection",{detail:{button:10},bubbles:true,cancelable:true}))));
  assert.equal(await page.evaluate(()=>document.activeElement.dispatchEvent(
    new CustomEvent("vgp_oncancel",{detail:{button:2},bubbles:true,cancelable:true}))),false);
  assert.equal(await page.evaluate(()=>window.qaBack),1);
  await page.locator('#manager [role="tab"]').focus();
  await page.keyboard.press("Escape");
  assert.equal(await page.evaluate(()=>window.qaBack),2);
  await page.evaluate(()=>{window.closeManager();document.getElementById("manager").remove()});
  await click("호환성");
  assert.match(await page.evaluate(()=>window.visited),/section=compatibility/);
  await click("오버레이");
  await click("내장 오버레이 켜기");
  await page.waitForFunction(()=>window.presets?.length===5);
  assert.deepEqual(await page.evaluate(()=>window.presets.map(c=>c.trim())),[0,1,2,3,4].map(x=>"preset="+x));
  await shot("overlay");
  const levelButton = n=>page.locator(".hudLevels button").nth(n);
  await levelButton(0).click();
  await page.waitForFunction(()=>document.querySelector(".hudLevels .active")?.innerText==="끔");
  await page.getByText("0단계 · 숨김",{exact:true}).waitFor();
  await page.locator(".hudExpand").first().click();
  const presetSlider=page.locator(".hudFields input[type=range]").first();
  await presetSlider.focus();
  await page.keyboard.press("End");
  await page.getByText("0단계",{exact:true}).waitFor();
  assert.equal(await levelButton(0).innerText(),"0");
  await page.keyboard.press("Home");
  await page.getByText("0단계 · 숨김",{exact:true}).waitFor();
  await page.locator(".hudOption").first().click();
  await page.getByText(/‘HUD 숨기기’를 끄면/).waitFor();
  await page.locator(".hudOption").filter({hasText:"HUD 숨기기"}).click();
  await page.waitForFunction(()=>document.querySelectorAll(".hudTrack i").length>1);
  assert.equal(await levelButton(0).innerText(),"0");
  await page.getByText("0단계",{exact:true}).waitFor();
  await levelButton(2).click();
  await page.waitForFunction(()=>document.querySelector(".hudTrack")===null);
  await page.getByText("공통 편집 · 2단계",{exact:true}).waitFor();
  assert.equal(await levelButton(2).getAttribute("aria-pressed"),"true");
  assert.equal(await page.locator(".hudLevels [aria-pressed=true]").count(),1);
  await page.locator(".hudOption").filter({hasText:"Steam 기본 프리셋 사용"}).first().click();
  await page.waitForTimeout(600);
  assert.ok(await page.evaluate(()=>!!window.ovSettings));
  const title = page.locator(".hudTitle");
  assert.equal(await page.locator(".hudTrack i").count(),14);
  await title.click();
  await page.locator(".hudGrid button").last().press("Escape");
  await page.locator(".hudGrid").waitFor({state:"detached"});
  await page.waitForFunction(()=>document.activeElement.matches(".hudTitle"));
  await title.focus();
  await page.keyboard.press("q");
  assert.equal(await title.innerText(),"색상");
  await page.keyboard.press("e");
  assert.equal(await title.innerText(),"프리셋");
  const visited = new Set();
  for (let i=0;i<14;i++){
    visited.add(await title.innerText());
    await page.keyboard.press("e");
  }
  assert.equal(visited.size,14);
  await title.click();
  const alphaCount=Number(await page.locator(".hudGrid button").filter({hasText:"투명도"}).locator(".hudCount").innerText());
  await page.locator(".hudGrid").getByText("투명도",{exact:true}).click();
  const activeCount=page.locator(".hudLabel .hudCount");
  assert.equal(await activeCount.innerText(),`사용 중 ${alphaCount}개`);
  await page.locator(".hudOption").first().click();
  assert.equal(await activeCount.innerText(),`사용 중 ${alphaCount+1}개`);
  await page.locator(".hudExpand").first().click();
  const range=page.locator('.hudFields input[type=range]').first();
  await range.focus();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("e");
  assert.equal(await title.innerText(),"글꼴");
  await page.waitForFunction(()=>window.ovSettings.paramSettings[2].paramMap.alpha.paramValues[0]===0.99);
  await page.waitForFunction(()=>window.presets[2].includes("alpha=0.99"));
  await title.click();
  await page.locator(".hudGrid").getByText("사용자 문구",{exact:true}).click();
  await page.locator(".hudOption").first().click();
  await page.locator(".hudExpand").first().click();
  await click("STEAM DECK");
  const modalText=page.getByRole("dialog").locator("input");
  await modalText.fill(" ");
  assert.ok(await btn("저장").isDisabled());
  await modalText.fill("test #1");
  await page.getByText(/주석으로 처리/).waitFor();
  assert.ok(await btn("저장").isDisabled());
  await modalText.fill("가".repeat(16000));
  await page.getByText(/글자 수 제한/).waitFor();
  assert.ok(await btn("저장").isDisabled());
  // Use an unbroken value to catch intrinsic button sizing on a narrow panel.
  const longText="A".repeat(700);
  await modalText.fill(longText);
  await click("저장");
  await page.waitForFunction(text=>window.presets[2].includes(text),longText);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320);
  const textPreview=page.locator(".hudTextPreview").filter({hasText:longText});
  assert.ok(await textPreview.evaluate(el=>el.offsetHeight <= 2*parseFloat(getComputedStyle(el).lineHeight)+2));
  await page.locator(".hudTextCount").filter({hasText:"700"}).waitFor();
  await textPreview.click();
  assert.equal(await modalText.inputValue(),longText);
  await modalText.fill("오버레이 테스트");
  await page.evaluate(()=>window.dropRequests=new Set(["set_settings","SetOverwriteConfig"]));
  await click("저장");
  await page.waitForFunction(()=>window.dropRequests.size===0);
  await page.waitForFunction(()=>window.presets[2].includes("오버레이 테스트") &&
    window.ovSettings.paramSettings[2].paramMap.custom_text_center.paramValues[0]==="오버레이 테스트");
  // An open edit dialog outlives the underlying panel on a Steam level change.
  await click("오버레이 테스트");
  await modalText.fill("stale text");
  await page.evaluate(()=>window.SystemPerfStore.msgSettingsGlobal.perf_overlay_level=2);
  await page.getByText("3단계",{exact:true}).waitFor();
  await page.getByText(/편집하던 단계가 바뀌었습니다/).waitFor();
  assert.ok(await btn("저장").isDisabled());
  await btn("저장").evaluate(button=>button.click());
  await page.waitForTimeout(350);
  assert.equal(await page.evaluate(()=>window.ovSettings.paramSettings[2].paramMap.custom_text_center.paramValues[0]),"오버레이 테스트");
  if(await btn("취소").count())await click("취소");
  await levelButton(2).click();
  await page.waitForFunction(()=>document.querySelectorAll(".hudTrack i").length===14);
  await title.click();
  await page.locator(".hudGrid").getByText("색상",{exact:true}).click();
  await page.locator(".hudOption").filter({hasText:"배경 색상"}).first().click();
  await page.locator(".hudExpand").first().click();
  const color=page.locator("[data-hud-color]").first();
  await color.locator('input[type=range]').nth(2).focus();
  await page.keyboard.press("ArrowRight");
  await page.waitForFunction(()=>/background_color=[A-F0-9]{6}/.test(window.presets[2]) &&
    !window.presets[2].includes("background_color=020202"));
  const outlineOption=page.locator(".hudOption").filter({hasText:"텍스트 윤곽선 색상"});
  if (await outlineOption.getAttribute("aria-pressed")==="false") await outlineOption.click();
  await outlineOption.evaluate(el=>el.nextElementSibling.click());
  const outline=page.locator('[data-hud-color="text_outline_color-0"]');
  await outline.locator(".hudHex").filter({hasText:"#000000"}).waitFor();
  assert.equal(await outline.locator(".hudSwatch").evaluate(el=>getComputedStyle(el).borderTopWidth),"1px");
  const tracks=outline.locator('input[type=range]');
  const gradients=()=>tracks.evaluateAll(nodes=>nodes.map(el=>getComputedStyle(el).backgroundImage));
  const baseColors=await gradients();
  assert.ok(baseColors.every(bg=>bg.startsWith("linear-gradient(")));
  assert.equal(new Set(baseColors).size,3);
  assert.ok(baseColors[0].includes("rgb(0, 0, 255)"));
  assert.ok(baseColors[1].includes("rgb(255, 0, 0)"));
  assert.ok(baseColors[2].includes("rgb(255, 255, 255)"));
  assert.ok(await outline.evaluate(el=>[...el.querySelectorAll('[role=slider]')].every(
    input=>input.getBoundingClientRect().right<=el.getBoundingClientRect().right+0.1)));
  // Check the actual class style on Deck and the older generated variants.
  await tracks.nth(0).evaluate(el=>el.className="new_hash SliderTrack");
  await tracks.nth(1).evaluate(el=>el.className="gamepadslider_SliderTrack_Changed");
  assert.deepEqual(await gradients(),baseColors);
  const otherPreview=await color.locator(".hudHex").innerText();
  const moveChannel=async(i,key)=>{
    await tracks.nth(i).focus();
    await page.keyboard.press(key);
  };
  await moveChannel(0,"End");
  await moveChannel(1,"End");
  assert.equal(await outline.locator(".hudHex").innerText(),"#000000");
  assert.equal(await outline.locator(".hudColorLabel span").first().innerText(),"359°");
  await moveChannel(2,"End");
  assert.equal(await outline.locator(".hudHex").innerText(),"#FFFFFF");
  assert.deepEqual((await gradients()).slice(0,1),baseColors.slice(0,1));
  await moveChannel(2,"ArrowLeft");
  const changedHex=(await outline.locator(".hudHex").innerText()).slice(1);
  assert.match(changedHex,/^FFFAF[A-B]$/);
  await page.waitForFunction(hex=>window.presets[2].includes("text_outline_color="+hex),changedHex);
  assert.equal(await color.locator(".hudHex").innerText(),otherPreview);
  for(const i of [0,1,2])await moveChannel(i,"Home");
  await page.waitForFunction(()=>window.presets[2].includes("text_outline_color=000000"));
  await title.click();
  await page.locator(".hudGrid").getByText("프리셋",{exact:true}).click();
  await click("R1");
  assert.equal(await title.innerText(),"배치");
  await page.locator(".hudExpand").first().click();
  const rows=page.locator("[data-reorder]");
  await rows.first().waitFor();
  const order=await rows.allInnerTexts();
  assert.ok(order.length>=3);
  const storedLayout=()=>page.evaluate(()=>[JSON.stringify(window.ovSettings.paramSettings[2]),window.presets[2]]);
  const beforeMove=await storedLayout();
  await rows.first().click();
  await page.getByText("A 확정 · B 취소",{exact:true}).waitFor();
  // Reverse direction immediately. The first blur must not cancel the
  // selection after focus has already returned to the first row.
  await page.evaluate(()=>{
    const items=document.querySelectorAll("[data-reorder]");
    window.flushSync(()=>items[1].focus());
    window.flushSync(()=>items[0].focus());
  });
  await page.waitForTimeout(90);
  assert.deepEqual(await rows.allInnerTexts(),order);
  await rows.nth(1).focus();
  assert.deepEqual((await rows.allInnerTexts()).slice(0,2),[order[1],order[0]]);
  // Give both queued persistence and MangoApp's 200 ms debounce time to fire.
  await page.waitForTimeout(250);
  assert.deepEqual(await storedLayout(),beforeMove);
  await rows.nth(1).press("Escape");
  await page.waitForFunction(()=>document.activeElement===document.querySelector("[data-reorder]"));
  assert.deepEqual(await rows.allInnerTexts(),order);
  assert.deepEqual(await storedLayout(),beforeMove);
  // Leaving the section discards a move that was never confirmed.
  await rows.first().click();
  await rows.nth(1).focus();
  await page.keyboard.press("e");
  await rows.first().waitFor({state:"detached"});
  await page.keyboard.press("q");
  await page.locator(".hudExpand").first().click();
  assert.deepEqual(await rows.allInnerTexts(),order);
  assert.deepEqual(await storedLayout(),beforeMove);
  await rows.first().click();
  await rows.nth(1).focus();
  await rows.nth(1).click();
  await page.waitForFunction(([saved,live])=>JSON.stringify(window.ovSettings.paramSettings[2])!==saved &&
    window.presets[2]!==live,beforeMove);
  assert.deepEqual((await rows.allInnerTexts()).slice(0,2),[order[1],order[0]]);
  await click("L1");
  await title.click();
  await page.locator(".hudGrid").getByText("CPU",{exact:true}).click();
  assert.equal(await title.innerText(),"CPU");
  const rapidPress=async key=>title.evaluate((el,key)=>{
    for(let n=0;n<2;n++)el.dispatchEvent(new KeyboardEvent("keydown",{key,bubbles:true,cancelable:true}));
  },key);
  await rapidPress("e");
  await page.locator(".hudTitle").filter({hasText:"입출력"}).waitFor();
  await rapidPress("q");
  await page.locator(".hudTitle").filter({hasText:"CPU"}).waitFor();
  await shot("overlay-cpu");
  await page.evaluate(()=>window.overlayRouter.MainRunningApp={
    appid:987,get display_name(){throw Error("reloading game title");}
  });
  await page.getByText("Steam 앱 987",{exact:true}).waitFor();
  await page.getByText("단계 번호만 게임별로 저장됩니다. 같은 단계를 쓰는 게임은 표시 설정을 공유합니다.",{exact:true}).waitFor();
  const saveLevel=page.locator(".hudLevels + .line");
  await saveLevel.click();
  await page.waitForFunction(()=>window.ovSettings.perAppSetting["987"]?.overwrite);
  await levelButton(3).click();
  await page.getByText("공통 편집 · 3단계",{exact:true}).waitFor();
  await page.waitForFunction(()=>window.ovSettings.perAppSetting["987"]?.index===3);
  assert.equal(await page.evaluate(()=>window.ovSettings.perAppSetting["0"].index),2);
  await saveLevel.click();
  await page.waitForFunction(()=>window.ovSettings.perAppSetting["987"].overwrite===false);
  await page.getByText("공통 편집 · 2단계",{exact:true}).waitFor();
  await page.evaluate(()=>window.overlayRouter.MainRunningApp={appid:999,display_name:"Test".repeat(80)});
  await page.getByText("Test".repeat(80),{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320);
  // Simulate two clicks from the outgoing game before the 100 ms app poll.
  await page.evaluate(()=>{
    const row=document.querySelector(".hudLevels").parentElement;
    const level=row.querySelector(".hudLevels button");
    const storage=row.querySelector(".line");
    window.overlayRouter.MainRunningApp={appid:888,display_name:"Next game"};
    level.click();
    storage.click();
  });
  await page.getByText("Next game").waitFor();
  assert.equal(await page.evaluate(()=>window.SystemPerfStore.msgSettingsGlobal.perf_overlay_level),1);
  assert.equal(await page.evaluate(()=>window.ovSettings.perAppSetting["888"]?.overwrite),undefined);
  await page.evaluate(()=>window.overlayRouter.MainRunningApp=null);
  await page.getByText("이 게임에 단계 저장").waitFor({state:"hidden"});
  // Steam can temporarily expose a throwing getter while Decky reconnects.
  // A stale fallback must not overwrite the live level after both are back.
  await page.evaluate(()=>{
    window.returningStore=window.SystemPerfStore;
    window.dropRequests=new Set(["get_steamIndex"]);
    Object.defineProperty(window,"SystemPerfStore",{
      configurable:true,get(){throw Error("simulated Steam restart");}
    });
  });
  await page.getByText(/연결되면 게임별 저장/).waitFor();
  assert.ok(await levelButton(2).isDisabled());
  await page.evaluate(()=>{
    window.returningStore.msgSettingsGlobal.perf_overlay_level=4;
    Object.defineProperty(window,"SystemPerfStore",{
      configurable:true,writable:true,value:window.returningStore
    });
  });
  await page.waitForFunction(()=>window.SystemPerfStore.msgSettingsGlobal.perf_overlay_level===1 &&
    !document.querySelector(".hudLevels button").disabled);
  await page.locator(".hudOption").first().focus();
  await page.keyboard.press("e");
  assert.equal(await title.innerText(),"GPU");
  const gpuList=page.locator(".hudOption").filter({hasText:"GPU 목록"});
  await gpuList.click();
  await gpuList.evaluate(el=>el.nextElementSibling.click());
  await page.locator(".hudFields button").filter({hasText:/^0$/}).first().click();
  await modalText.fill("0,bad");
  await page.getByText(/GPU 번호는/).waitFor();
  assert.ok(await btn("저장").isDisabled());
  await modalText.fill("0,1");
  assert.ok(await btn("저장").isEnabled());
  await click("취소");
  await gpuList.click();
  // Simulate one failed write, followed immediately by disabling the editor.
  await page.evaluate(()=>window.rejectNextSave=true);
  await page.keyboard.press("q");
  assert.equal(await title.innerText(),"CPU");
  await page.waitForFunction(()=>window.rejectNextSave===false);
  await click("내장 오버레이 끄기");
  await click("내장 오버레이 켜기");
  await title.waitFor();
  assert.equal(await title.innerText(),"CPU");
  await page.waitForFunction(()=>document.querySelectorAll(".hudTrack i").length===14);
  await page.evaluate(()=>{
    window.changedLevels=[];
    document.querySelector(".hudOption").click();
  });
  const cpuBefore=await page.evaluate(()=>window.ovSettings.paramSettings[3].paramMap.cpu_stats.bEnable);
  await title.click();
  await page.locator(".hudGrid").waitFor();
  await page.evaluate(()=>{
    const previous=document.querySelector(".hudOption");
    document.querySelectorAll(".hudLevels button")[3].click();
    previous.click();
  });
  await page.waitForFunction(()=>document.querySelector(".hudTrack")===null);
  assert.equal(await page.evaluate(()=>window.ovSettings.paramSettings[3].paramMap.cpu_stats.bEnable),cpuBefore);
  await page.locator(".hudOption").first().evaluate(el=>el.click());
  await page.waitForFunction(()=>[2,3].every(i=>window.changedLevels.includes(i)));
  assert.equal(await page.locator(".hudGrid").count(),0);
  await click("현재 단계 초기화");
  await page.getByRole("dialog").getByText("3단계를 사용하는 모든 게임의 표시 설정을 기본값으로 되돌립니다.",{exact:true}).waitFor();
  await click("취소");
  await click("현재 단계 초기화");
  await click("초기화");
  await page.waitForFunction(()=>window.presets[3].trim()==="preset=3");
  assert.ok(await page.evaluate(()=>window.presets[2].includes("alpha=0.99")));
  const snapshot = await page.evaluate(() => ({settings:window.ovSettings, configs:window.presets}));
  assert.match(snapshot.configs[2], /오버레이 테스트/);
  writeFileSync(".run/overlay-fixture.json", JSON.stringify(snapshot));
  // A newly installed standalone plugin must also suspend the Steam level
  // listener while the panel is closed. Removing it resumes the saved editor.
  await click("조합");
  const beforeConflict=await page.evaluate(()=>{
    window.neo=true;
    return {reads:window.statusReads, starts:window.initialized, prefs:JSON.stringify(window.ovSettings)};
  });
  await page.waitForFunction(reads=>window.statusReads>reads,beforeConflict.reads);
  await page.evaluate(()=>window.SystemPerfStore.msgSettingsGlobal.perf_overlay_level=4);
  await page.waitForTimeout(450);
  assert.equal(await page.evaluate(()=>JSON.stringify(window.ovSettings)),beforeConflict.prefs);
  await click("오버레이");
  await page.getByText("외부 관리").waitFor();
  assert.equal(await title.count(),0);
  await page.evaluate(()=>{window.neo=false;window.pluginAccessDenied=true;});
  await page.getByText(/폴더의 읽기 권한/).waitFor();
  assert.equal(await page.getByText("외부 관리").count(),0);
  await page.evaluate(()=>window.pluginAccessDenied=false);
  await page.waitForFunction(starts=>window.initialized>starts,beforeConflict.starts);
  await btn("내장 오버레이 끄기").waitFor();
  assert.equal(await page.evaluate(()=>window.SystemPerfStore.msgSettingsGlobal.perf_overlay_level),2);
  const starts=await page.evaluate(()=>{
    window.service=false;
    // A just-failed save must leave a warning but must not prevent recovery
    // or overwrite a newer setting in the replacement service.
    document.querySelector(".hudOption").click();
    window.failNextHudStatus=true;
    window.presets=[];
    window.ovSettings.currentTabRoute="COLOR";
    window.ovSettings.perAppSetting["0"].index=2;
    return window.initialized;
  });
  await page.waitForFunction(n=>window.initialized>n,starts,{timeout:6200});
  assert.deepEqual(await page.evaluate(()=>window.presets),snapshot.configs);
  await page.locator(".hudTitle").filter({hasText:"색상"}).waitFor();
  await page.getByText(/최근 오버레이 변경 사항을 저장하지 못했습니다/).waitFor();
  assert.equal(await page.evaluate(()=>window.ovSettings.currentTabRoute),"COLOR");
  await page.evaluate(()=>window.overlayRouter.MainRunningApp={appid:777,display_name:"Reconnected game"});
  await page.getByText("이 게임에 단계 저장").waitFor();
  await page.getByText("Reconnected game").waitFor();
  await page.evaluate(()=>window.overlayRouter.MainRunningApp=null);
  await page.getByText("이 게임에 단계 저장").waitFor({state:"hidden"});
  await levelButton(3).click();
  await page.waitForFunction(()=>window.ovSettings.perAppSetting["0"].index===3);
  // When the disable RPC never reaches Decky, keep following Steam. Do not
  // send a second enable or present the running watcher as an inactive one.
  await page.evaluate(()=>window.dropRequests=new Set(["overlay_enable"]));
  await click("내장 오버레이 끄기");
  await page.getByText(/오버레이 상태가 변경되지 않았습니다/).waitFor();
  await page.locator(".hudLevels .active").filter({hasText:"3"}).waitFor();
  assert.equal(await page.evaluate(()=>window.service),true);
  await page.evaluate(()=>window.SystemPerfStore.msgSettingsGlobal.perf_overlay_level=3);
  await page.waitForFunction(()=>window.ovSettings.perAppSetting["0"].index===4);
  await levelButton(3).click();
  await page.waitForFunction(()=>window.ovSettings.perAppSetting["0"].index===3);
  // If that same interruption leaves the service offline, never turn it
  // back on just because its previous preference still says "enabled".
  await btn("내장 오버레이 끄기").evaluate(button=>{
    window.service=false;
    window.dropRequests=new Set(["overlay_enable"]);
    button.click();
  });
  await page.getByText(/오버레이 상태가 변경되지 않았습니다/).waitFor();
  await btn("오버레이 다시 연결").waitFor();
  const reads=await page.evaluate(()=>window.statusReads);
  await page.waitForFunction(n=>window.statusReads>n,reads);
  assert.equal(await page.evaluate(()=>window.service),false);
  await click("내장 오버레이 끄기");
  // A successful enable followed by a lost status response must recover
  // without requiring the user to keep the overlay tab open.
  const priorStarts=await page.evaluate(()=>{
    window.loseEnableStatus=true;
    return window.initialized;
  });
  await click("내장 오버레이 켜기");
  await click("조합");
  await page.waitForFunction(n=>window.initialized>n,priorStarts);
  await click("오버레이");
  await page.evaluate(()=>window.waiting="unknown");
  await page.getByText(/알 수 없는 설정을 보호/).waitFor();
  assert.equal(await btn("호환 모드로 연결").count(),0);
  await page.evaluate(()=>window.waiting="initial");
  await btn("호환 모드로 연결").waitFor();
  await page.getByText("대기 중",{exact:true}).waitFor();
  await shot("overlay-waiting");
  await click("호환 모드로 연결");
  await page.getByText("호환 모드",{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>window.followLevel),3);
  await levelButton(4).click();
  await page.waitForFunction(()=>window.followLevel===4);
  await click("조합");
  await page.evaluate(()=>window.SystemPerfStore.msgSettingsGlobal.perf_overlay_level=0);
  await page.waitForFunction(()=>window.followLevel===0);
  await page.evaluate(()=>window.SystemPerfStore.msgSettingsGlobal.perf_overlay_level=1);
  await page.waitForFunction(()=>window.followLevel===2);
  await click("오버레이");
  // Even if the old follow RPC fails, read the new service's real status.
  await page.evaluate(()=>{
    window.failFollow=true;
    window.following=false;
    window.mangoLevel=2;
    window.SystemPerfStore.msgSettingsGlobal.perf_overlay_level=2;
  });
  await page.getByText(/Steam은 3단계, MangoApp은 2단계/).waitFor();
  await page.getByText("대기 중",{exact:true}).waitFor();
  await page.evaluate(()=>{window.failFollow=false;window.mangoLevel=3;});
  await page.getByText("사용 중",{exact:true}).first().waitFor();
  await click("내장 오버레이 끄기");
  // Even if loading the editor fails, the user can stop the backend watcher.
  await page.evaluate(()=>window.dropRequests=new Set(["get_settings"]));
  await click("내장 오버레이 켜기");
  await page.getByText(/오버레이를 불러오지 못했습니다/).waitFor();
  await btn("오버레이 다시 연결").waitFor();
  await click("내장 오버레이 끄기");
  await btn("내장 오버레이 켜기").waitFor();
  assert.equal(await page.evaluate(()=>window.service),false);
  await click("조합");
  assert.equal(await page.locator("header").textContent(), `${pluginName} v${version}`);
  await page.evaluate(() => (window.failDownload = true));
  await click(/DLL 설치/);
  await page.getByText("다운로드 실패").waitFor();
  await page.evaluate(() => (window.failDownload = false));
  await click(/DLL 설치/);
  await click("LSFG-VK");
  await page
    .getByText(/게임 프로필을 확인할 수 없습니다/)
    .first()
    .waitFor();
  await click("MAKO");
  await click("버전 표시");
  await click("게임 선택");
  // Clicking a row left behind by the previous session must refresh the
  // list, without changing the new account's stored game or preferences.
  await page.evaluate(()=>{
    window.g_AccountID=52;
    const local=window.collectionStore.localGamesCollection;
    window.oldLibrary=local.allApps;
    local.allApps=[{appid:9999,display_name:"Second account"}];
  });
  await click(/Stellar Blade/);
  await btn(/Second account/).waitFor();
  assert.equal(await page.evaluate(()=>localStorage.getItem("decky-fsr:v1:52:selected")),null);
  assert.equal(await page.evaluate(()=>localStorage.getItem("decky-fsr:v1:52:app:3489700:prefs")),null);
  await page.evaluate(()=>{
    window.g_AccountID=42;
    window.collectionStore.localGamesCollection.allApps=window.oldLibrary;
  });
  await click("새로고침");
  await click(/Stellar Blade/);
  await page.locator(".dfsr .code").filter({ hasText: "mako-run" }).waitFor({state:"attached"});
  await shot("mako");
  await click("이클립스");
  await click(/조합에서 선택한 게임/);
  await btn("모드 다운로드 및 설치").waitFor();
  await page.evaluate(()=>window.testTransfer={phase:"download",appid:"2358720",message:"오공",percent:30});
  await page.waitForFunction(()=>Array.from(document.querySelectorAll("button")).some(el=>el.textContent.includes("모드 다운로드 및 설치")&&el.disabled));
  await page.evaluate(()=>window.loseStart=true);
  await click("모드 다운로드");
  await page.getByText("다른 게임 다운로드").waitFor();
  await page.evaluate(()=>window.testTransfer={phase:"idle",percent:0,message:"",jobs:["1","2","3"].map(appid=>({appid,phase:"download",percent:1,message:"test"}))});
  await page.getByText(/다운로드 3개가 진행 중/).waitFor();
  assert.ok(await btn("모드 다운로드").isDisabled());
  assert.ok(await btn("모드 다운로드 및 설치").isDisabled());
  await page.evaluate(()=>window.testTransfer.cached=["stellar"]);
  await btn("모드 설치").waitFor();
  assert.ok(await btn("모드 설치").isEnabled());
  await page.evaluate(()=>{window.loseStart=false;window.lateStart({ok:false,error:"오래된 응답"});});
  await page.waitForTimeout(100);
  assert.equal(await page.getByText("오래된 응답").count(),0);
  await page.evaluate(()=>window.testTransfer=null);
  await btn("모드 다운로드 및 설치").waitFor();
  await click(/설치된 게임 목록/);
  const stellarRows=page.locator('[data-eclipse-id="3489700"] button');
  await stellarRows.nth(1).click();
  await click(/설치된 게임 목록/);
  assert.ok(await stellarRows.nth(1).evaluate(el=>el===document.activeElement),"restore the original Eclipse list row");
  await click("옵티");
  await shot("opti-selected");
  await click(/Stellar Blade.*설정 열기/);
  assert.match(await page.evaluate(()=>window.visited),/appid=3489700/);
  await click("조합");
  await click(/^(조합 |병합 )?복사$/);
  await btn("복사됨").waitFor();
  const standalone = await page.evaluate(() => window.copied);
  assert.match(standalone, /PROTON_FSR4_INDICATOR=1 .*mako-run %command%$/);
  assert.ok(!standalone.includes("WINEDLL"));
  await click("기존 옵션 포함");
  const preview = await page.locator(".code").textContent();
  assert.match(preview, /WINEDLLOVERRIDES="dxgi=n,b" .*mako-run %command% -dx12/);
  await click("게임에 적용");
  await click("취소");
  assert.equal(
    await page.evaluate(() => window.options[3489700]),
    'WINEDLLOVERRIDES="dxgi=n,b" %command% -dx12',
  );
  // A beta client may echo the option before reverting it.
  await page.evaluate(()=>{
    const a=window.SteamClient.Apps, setter=a.SetAppLaunchOptions;
    a.SetAppLaunchOptions=(id,v)=>{
      const old=window.options[id];
      a.SetAppLaunchOptions=setter;
      setter(id,v);
      setTimeout(()=>setter(id,old),450);
    };
  });
  await click("게임에 적용");
  await click("적용");
  await page.getByRole("alert").filter({hasText:"원래 값으로 돌아갔습니다"}).waitFor();
  assert.equal(await btn("적용됨").count(),0);
  assert.ok(await page.getByRole("alert").getByText(/붙여 넣으세요/).count());
  await click(/^(조합 |병합 )?복사$/);
  await page.waitForFunction(v=>window.copied===v,preview);
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem("decky-fsr:v1:42:app:3489700:undo")).pending),true);
  await click("게임에 적용");
  await page.evaluate(() => window.hidePanel(true));
  await page.evaluate(() => {
    const apps = window.SteamClient.Apps;
    const setter = apps.SetAppLaunchOptions;
    apps.SetAppLaunchOptions = (...args) => {
      apps.SetAppLaunchOptions = setter;
      window.hidePanel(false);
      return new Promise(resolve => setTimeout(() => { setter(...args); resolve(true); }, 350));
    };
  });
  await click("적용");
  await page.waitForFunction(value => window.options[3489700] === value &&
    JSON.parse(localStorage.getItem("decky-fsr:v1:42:app:3489700:undo"))?.pending === false, preview);
  await btn("적용됨").waitFor();
  await btn(/원래 시작 옵션 복원/).waitFor();
  assert.equal(await page.evaluate(() => window.options[3489700]), preview);
  // After a lost acknowledgement, a manual refresh can confirm the late
  // value without touching Steam again or losing the recovery record.
  const pendingKey="decky-fsr:v1:42:app:3489700:undo";
  const originalRecord=await page.evaluate(key=>{
    const record=JSON.parse(localStorage.getItem(key));
    localStorage.setItem(key,JSON.stringify({...record,pending:true}));
    const apps=window.SteamClient.Apps;
    window.probeSetter=apps.SetAppLaunchOptions;
    window.probeWrites=0;
    apps.SetAppLaunchOptions=()=>{window.probeWrites++;return false};
    return record;
  },pendingKey);
  await click(/시작 옵션 다시 읽기/);
  await page.waitForFunction(key=>JSON.parse(localStorage.getItem(key))?.pending===false,pendingKey,{timeout:7500});
  await btn("적용됨").waitFor();
  assert.deepEqual(await page.evaluate(key=>{
    window.SteamClient.Apps.SetAppLaunchOptions=window.probeSetter;
    return [window.probeWrites,JSON.parse(localStorage.getItem(key))];
  },pendingKey),[0,originalRecord]);
  // Replacing a backup while the confirmation is open must cancel the write.
  await click(/원래 시작 옵션 복원/);
  const undoKey="decky-fsr:v1:42:app:3489700:undo";
  const oldBackup=await page.evaluate(key=>{
    const prior=localStorage.getItem(key);
    localStorage.setItem(key,JSON.stringify({...JSON.parse(prior),before:"-different"}));
    return prior;
  },undoKey);
  await click("복원");
  await page.getByRole("alert").filter({hasText:/확인 중에 백업이 바뀌었습니다/}).waitFor();
  assert.equal(await page.evaluate(()=>window.options[3489700]),preview);
  assert.equal(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)).before,undoKey),"-different");
  await page.evaluate(([key,raw])=>localStorage.setItem(key,raw),[undoKey,oldBackup]);
  await click(/시작 옵션 다시 읽기/);
  await btn(/원래 시작 옵션 복원/).waitFor();
  // Live read access is sufficient for a merged clipboard preview. With no
  // writer Steam actions remain disabled, even when a backup is available.
  await page.evaluate(()=>{
    const apps=window.SteamClient.Apps;
    window.restoreWriter=apps.SetAppLaunchOptions;
    delete apps.SetAppLaunchOptions;
    window.copied="";
  });
  await click(/시작 옵션 다시 읽기/);
  await page.getByText(/Steam 쓰기 API가 없습니다/).waitFor();
  // Change the draft first, so "already applied" is not the reason it is disabled.
  await click("버전 표시");
  assert.ok(await btn("게임에 적용").isDisabled());
  assert.ok(await btn(/원래 시작 옵션 복원/).isDisabled());
  await click("기존 옵션 포함");
  await click(/^(조합 |병합 )?복사$/);
  await btn("복사됨").waitFor();
  assert.equal(await page.evaluate(()=>window.copied),preview.replace("PROTON_FSR4_INDICATOR=1 ",""));
  assert.equal(await page.evaluate(()=>window.options[3489700]),preview);
  await click("조합만");
  await click("버전 표시");
  await page.evaluate(()=>window.SteamClient.Apps.SetAppLaunchOptions=window.restoreWriter);
  await click(/시작 옵션 다시 읽기/);
  await btn(/원래 시작 옵션 복원/).waitFor();
  assert.equal(await btn(/원래 시작 옵션 복원/).isDisabled(),false);
  // The DLL history link must exclude unrelated games, including games
  // that have a backup for an entirely different option.
  await page.evaluate(()=>localStorage.setItem("decky-fsr:v1:42:app:2358720:undo",
    JSON.stringify({name:"검은 신화",before:"",after:"mako-run %command%"})));
  await click("관리");
  await click(/검은 신화/);
  await page.getByText(/적용 이후 옵션이 변경/).waitFor();
  assert.equal(await btn("시작 옵션 원상 복구").isDisabled(),true);
  await click("‹ 게임 목록");
  await click(/Stellar Blade/);
  await page.waitForFunction(()=>Array.from(document.querySelectorAll("button")).some(x=>x.textContent.includes("시작 옵션 원상 복구")&&!x.disabled));
  await click("시작 옵션 원상 복구");
  await click("취소");
  await click("‹ 게임 목록");
  assert.equal(await btn("공용 DLL 삭제").count(),0);
  await click("공용 DLL 관리");
  await click(/이 DLL을 사용한 게임/);
  assert.equal(await btn(/Stellar Blade/).count(),1);
  assert.equal(await btn(/검은 신화|귀무자/).count(),0);
  await click("전체");
  assert.equal(await btn(/검은 신화|귀무자/).count(),2);
  await page.evaluate(()=>localStorage.removeItem("decky-fsr:v1:42:app:2358720:undo"));
  await click("조합");
  // Keep the existing backup while Steam is returning only a stale file.
  await page.evaluate(() => {
    const api = window.SteamClient.Apps;
    window.restoreReader = api.RegisterForAppDetails;
    delete api.RegisterForAppDetails;
    window.diskOnly = "-stale";
  });
  await click(/시작 옵션 다시 읽기/);
  await page.getByText(/Steam 설정 파일이나 캐시만 읽을 수 있어/).waitFor();
  assert.ok(await btn("게임에 적용").isDisabled());
  assert.equal(await btn(/원래 시작 옵션 복원|기존 백업 확인|기존 옵션 포함/).count(), 0);
  await click(/^(조합 |병합 )?복사$/);
  await btn("복사됨").waitFor();
  assert.equal(await page.evaluate(() => window.copied), standalone);
  await page.evaluate(() => {
    window.SteamClient.Apps.RegisterForAppDetails = window.restoreReader;
    delete window.diskOnly;
  });
  await click(/시작 옵션 다시 읽기/);
  await btn(/원래 시작 옵션 복원/).waitFor();
  assert.equal(await page.evaluate(() => window.options[3489700]), preview);
  await click("LSFG-VK");
  const refreshTools = async (state = {}) => {
    await page.evaluate((data) => Object.assign(window.statusMock, data), state);
    await click(/시작 옵션 다시 읽기/);
    await btn(/시작 옵션 다시 읽기/).waitFor();
  };
  await refreshTools({ lsfgLayer: false });
  await page
    .getByText(/LSFG-VK 레이어를 확인하지 못했습니다/)
    .first()
    .waitFor();
  assert.ok(await btn("게임에 적용").isDisabled());
  await refreshTools({ lsfgLayer: true, lsfgDll: false });
  await page
    .getByText(/LSFG-VK에 지정한 DLL/)
    .first()
    .waitFor();
  assert.ok(await btn("게임에 적용").isDisabled());
  await refreshTools({ lsfgDll: true });
  assert.ok(await btn("게임에 적용").isEnabled());
  assert.match(await page.locator(".code").textContent(), /~\/\.lsfg %command%/);
  const beforeUnknownProfile=await page.evaluate(() => window.options[3489700]);
  assert.match(beforeUnknownProfile,/mako-run/);
  await setProfiles(null);
  await refreshTools();
  await page
    .getByText(/게임 프로필을 확인할 수 없습니다/)
    .first()
    .waitFor();
  // Unknown LSFG automation cannot authorize a second renderer.
  assert.ok(await btn("게임에 적용").isDisabled());
  assert.equal(await page.evaluate(() => window.options[3489700]), beforeUnknownProfile);
  assert.ok(await btn(/^(조합 |병합 )?복사$/).isDisabled());
  await click("MAKO");
  assert.ok(await btn(/^(조합 |병합 )?복사$/).isDisabled());
  assert.ok(await btn("설정 확인 필요").isDisabled());
  await click("추가 안 함");
  assert.ok(await btn(/^(조합 |병합 )?복사$/).isEnabled());
  await click("LSFG-VK");
  await setProfiles([]);
  await refreshTools();
  assert.ok(await btn("게임에 적용").isEnabled());
  await click("게임에 적용");
  await click("취소");
  await click("게임에 적용");
  await click("적용");
  await btn(/원래 시작 옵션 복원/).waitFor();
  assert.match(await page.evaluate(() => window.options[3489700]), / ~\/\.lsfg %command% -dx12$/);
  await click(/원래 시작 옵션 복원/);
  await click("복원");
  await btn("게임에 적용").waitFor();
  assert.equal(
    await page.evaluate(() => window.options[3489700]),
    'WINEDLLOVERRIDES="dxgi=n,b" %command% -dx12',
  );

  // Steam reverted the combo only. Preserve the still-live Opti layer
  // through another apply and restore using the panel.
  const baseline=await page.evaluate(()=>{
    const before=window.options[3489700];
    localStorage.setItem("decky-fsr:layers:1:42:3489700",JSON.stringify({
      base:"-dx12",combo:"-dx12 -old",opti:{wanted:'WINEDLLOVERRIDES="dxgi=n,b" %command%'}
    }));
    localStorage.setItem("decky-fsr:v1:42:app:3489700:undo",JSON.stringify({
      name:"Stellar Blade",before,after:before+" -old",pending:false
    }));
    return before;
  });
  await refreshTools();
  await click("게임에 적용");
  await click("적용");
  await btn(/원래 시작 옵션 복원/).waitFor();
  const reapplied=await page.evaluate(()=>window.options[3489700]);
  assert.equal(reapplied.split("dxgi=n,b").length,2);
  assert.ok(reapplied.includes("~/.lsfg %command% -dx12")&&!reapplied.includes("-old"));
  await click(/원래 시작 옵션 복원/);
  await click("복원");
  await btn("게임에 적용").waitFor();
  assert.equal(await page.evaluate(()=>window.options[3489700]),baseline);
  await page.evaluate(()=>localStorage.removeItem("decky-fsr:layers:1:42:3489700"));

  // A wrapper present before our first write belongs to the user.
  for (const [wrapper, label] of [["~/.lsfg","LSFG-VK"],["/home/deck/.local/bin/mako-run","MAKO"]]) {
    await setProfiles(label === "MAKO" ? [] : [3489700]);
    await page.evaluate(w => { window.options[3489700] = w+" %command% -dx12"; },wrapper);
    await refreshTools();
    await page.getByText(label === "MAKO" ? "MAKO 명령 유지" : "LSFG-VK 명령 + 자동 등록",{exact:true}).waitFor();
    await page.locator(".frameManaged").waitFor();
    for (const k of ["LSFG-VK","MAKO","추가 안 함"]) assert.equal(await btn(k).count(),0);
    assert.ok((await page.locator(".code").textContent()).includes(wrapper+" %command% -dx12"));
    await click(/^(조합 |병합 )?복사$/);
    await btn("복사됨").waitFor();
    assert.ok((await page.evaluate(()=>window.copied)).includes(wrapper+" %command% -dx12"));
  }
  await page.evaluate(()=>{window.options[3489700]='WINEDLLOVERRIDES="dxgi=n,b" %command% -dx12'});
  // Registration while the confirmation dialog is open must cancel the old MAKO write.
  await setProfiles([]);
  await refreshTools();
  await click("MAKO");
  await click("게임에 적용");
  await setProfiles([3489700]);
  await click("적용");
  await managed();
  assert.equal(
    await page.evaluate(() => window.options[3489700]),
    'WINEDLLOVERRIDES="dxgi=n,b" %command% -dx12',
  );
  assert.equal(await btn(/원래 시작 옵션 복원|기존 백업 확인/).count(), 0);

  // A different AppID is still editable. Register it after storing manual LSFG preferences.
  await page.locator(".dfsr .b.game").first().click();
  await shot("library");
  await click(/귀무자/);
  await click("LSFG-VK");
  assert.equal(await btn(/직접 설정|프레임 배율|플로 스케일/).count(),0);
  await page.locator(".code").filter({ hasText: "~/.lsfg" }).waitFor({state:"attached"});
  await setProfiles([3489700, 2638890]);
  await click("관리");
  await click("새로고침");
  await page.getByText(/새로고침 완료/).waitFor();
  await click("조합");
  const fsrOnly = await managed();
  await shot("managed");
  await click(/^(조합 |병합 )?복사$/);
  await btn("복사됨").waitFor();
  assert.equal(await page.evaluate(() => window.copied), fsrOnly);
  // Steam accepts both operations but drops the RPC acknowledgements.
  await page.evaluate(()=>{
    const apps=window.SteamClient.Apps;
    window.realLaunchSetter=apps.SetAppLaunchOptions;
    window.requests=[];
    apps.SetAppLaunchOptions=async(id,v)=>{
      window.requests.push([id,v]);
      await window.realLaunchSetter(id,v);
      throw Error("reply lost");
    };
  });
  await click("게임에 적용");
  // Simulate a silent Steam subscription during the final preflight.
  await page.evaluate(()=>{
    const api=window.SteamClient.Apps, register=api.RegisterForAppDetails;
    window.droppedPreflight=0;
    api.RegisterForAppDetails=(id,cb)=>{
      if(id!==2638890) return register.call(api,id,cb);
      api.RegisterForAppDetails=register;
      return {unregister(){window.droppedPreflight++}};
    };
  });
  await click("적용");
  await btn("적용됨").waitFor({timeout:8500});
  assert.equal(await page.evaluate(()=>window.droppedPreflight),1);
  assert.equal(await page.evaluate(() => window.options[2638890]), fsrOnly + " -windowed");
  await click(/원래 시작 옵션 복원/);
  await click("복원");
  await btn("게임에 적용").waitFor();
  assert.equal(await page.evaluate(() => window.options[2638890]), "-windowed");

  assert.deepEqual(await page.evaluate(()=>{
    window.SteamClient.Apps.SetAppLaunchOptions=window.realLaunchSetter;
    return window.requests;
  }),[[2638890,fsrOnly+" -windowed"],[2638890,"-windowed"]]);
  await page.getByRole("alert").filter({hasText:"복원 확인 필요"}).waitFor({state:"detached"});

  // Changing games and unlocking must preserve both games' stored choices.
  await setProfiles([]);
  await page.locator(".dfsr .b.game").first().click();
  await click(/Stellar Blade/);
  await page.locator(".code").filter({ hasText: "mako-run" }).waitFor({state:"attached"});
  await page.locator(".dfsr .b.game").first().click();
  await click(/귀무자/);
  await page.locator(".code").filter({ hasText: "~/.lsfg" }).waitFor({state:"attached"});
  await setProfiles([2638890]);
  await page.evaluate(() => (window.copied = "unchanged"));
  await click(/^(조합 |병합 )?복사$/);
  await managed();
  assert.equal(await page.evaluate(() => window.copied), "unchanged");
  await page.locator(".dfsr .b.game").first().click();
  await page.getByPlaceholder(/게임 이름/).fill("오공");
  await click(/검은 신화/);
  await click(/업스케일러 모델/);
  const choices = page.getByRole("dialog").locator(".modelChoice");
  assert.deepEqual(
    await choices.evaluateAll((rows) => rows.map((row) => [...row.children].map((c) => c.textContent))),
    [
      ["INT8 Lite", "스팀덱 추천 · 경량 모델"],
      ["INT8 RDNA2", "RDNA 2 GPU용"],
      ["INT8", "RDNA 3 GPU용"],
      ["FP8", "RDNA 4 GPU용"],
      ["자동", "Proton과 DLL에 맡김"],
    ],
  );
  assert.ok(await choices.evaluateAll((rows) => rows.every((row) => row.scrollWidth <= row.clientWidth + 1)));
  await page.getByRole("dialog").screenshot({ path: ".run/models.png" });
  await page.getByRole("dialog").getByText("INT8 RDNA2").click();
  assert.match(await page.locator(".code").textContent(), /int8_rdna2/);
  await click(/업스케일러 모델/);
  await page.getByRole("dialog").getByText("INT8 Lite").click();
  await click("버전 표시");
  await click("LSFG-VK");
  await shot("compose");
  assert.equal(await btn(/직접 설정|프레임 배율|플로 스케일/).count(),0);
  await shot("manual");
  // Returning through another tab must still reload live launch options.
  await click("옵티");
  await page.evaluate(()=>window.options[2358720]="-refresh-probe");
  await click("오버레이");
  await click("조합");
  await click("게임에 적용");
  await page.getByRole("dialog").getByText("-refresh-probe",{exact:true}).waitFor();
  await click("취소");
  await page.evaluate(()=>window.options[2358720]="");
  await page.evaluate(key=>{
    const before=window.options[3489700],after="PROTON_FSR4_MODEL=int8_lite /home/deck/.local/bin/mako-run %command%";
    window.options[3489700]=after;
    localStorage.setItem(key,JSON.stringify({name:"Stellar Blade™",before,after}));
    window.ovSettings={perAppSetting:{"0":{overwrite:false,index:2},"2638890":{overwrite:true,index:3}}};
    window.mockManaged=true;
  },undoKey);
  await click("관리");
  await btn(/Cyberpunk 2077/).waitFor();
  await shot("manage");
  assert.equal(await btn("공용 DLL 삭제").count(),0);
  await btn("공용 DLL 관리").press("Enter");
  await btn("공용 DLL 삭제").waitFor();
  await shot("dll-open");
  await btn("공용 DLL 관리").press("Enter");
  assert.equal(await btn("공용 DLL 삭제").count(),0);
  const setPending=async pending=>{
    await page.evaluate(([key,flag])=>{
      const record=JSON.parse(localStorage.getItem(key));
      localStorage.setItem(key,JSON.stringify({...record,pending:flag}));
    },[undoKey,pending]);
    await click("새로고침");
    await btn(/Stellar Blade/).waitFor();
  };
  await setPending(true);
  await btn(/Stellar Blade.*시작 옵션 저장 확인 필요/).waitFor();
  assert.doesNotMatch(await btn(/Stellar Blade/).innerText(),/MAKO/);
  await click(/Stellar Blade/);
  await page.getByText("마지막 저장 요청 · 미확인",{exact:true}).waitFor();
  await click("‹ 게임 목록");
  await setPending(false);
  await btn(/Stellar Blade.*MAKO/).waitFor();

  await page.evaluate(()=>{
    const profiles=window.ovSettings.perAppSetting;
    profiles["-123"]={overwrite:true,index:2};
    profiles["4294967173"]={overwrite:true,index:4};
  });
  await click("새로고침");
  await page.getByText(/오버레이 기록이 중복된 게임 1개.*4294967173/).waitFor();
  assert.equal(await btn(/4294967173/).count(),0);
  await page.evaluate(()=>{
    delete window.ovSettings.perAppSetting["-123"];
    delete window.ovSettings.perAppSetting["4294967173"];
  });
  await click("새로고침");
  await page.getByText(/오버레이 기록이 중복된 게임/).waitFor({state:"detached"});
  await click(/Stellar Blade/);
  await page.waitForFunction(()=>Array.from(document.querySelectorAll("button")).some(x=>x.textContent.includes("시작 옵션 원상 복구")&&!x.disabled));
  await btn("제거 및 백업 복원 화면 열기").waitFor();
  assert.equal(await page.getByText("FSR 4.1.2 DLL",{exact:true}).count(),0);
  assert.equal(await btn(/공용 DLL 삭제|공용 DLL 설치|이 DLL을 사용한 게임/).count(),0);
  await shot("recovery");
  await click("시작 옵션 원상 복구");
  await click("복구 실행");
  await page.waitForFunction(key=>localStorage.getItem(key)===null,undoKey);
  assert.equal(await page.evaluate(()=>window.options[3489700]),'WINEDLLOVERRIDES="dxgi=n,b" %command% -dx12');
  await btn("제거 및 백업 복원 화면 열기").waitFor();
  await click("‹ 게임 목록");
  assert.ok(await btn(/Stellar Blade/).evaluate(el=>el===document.activeElement));
  assert.equal(await btn("공용 DLL 관리").getAttribute("aria-expanded"),"false");
  await click("공용 DLL 관리");
  await btn("공용 DLL 삭제").waitFor();
  await page.evaluate(()=>window.delayStatus=true);
  await click("새로고침");
  await page.getByText(/새로고침 실패/).waitFor({timeout:15000});
  await page.evaluate(()=>{
    window.resumeStatus();window.mockPending=true;
    window.collectionStore.localGamesCollection.allApps.push({appid:4567,display_name:"New Library Entry"+"A".repeat(140)});
  });
  await click("새로고침");
  await click(/New Library Entry/);
  await btn("시작 옵션 백업 복구 화면 열기").waitFor();
  assert.ok(await page.locator(".dfsr .heading").filter({hasText:"New Library Entry"}).evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await page.evaluate(()=>{window.collectionStore.localGamesCollection.allApps.pop()});
  assert.equal(await btn("공용 DLL 삭제").count(),0);
  await click("‹ 게임 목록");
  await click(/귀무자/);
  await click("전역 설정으로 복구");
  await click("복구 실행");
  await btn(/귀무자/).waitFor({state:"detached"});
  await page.waitForFunction(()=>!window.ovSettings.perAppSetting["2638890"]);
  assert.equal(await page.evaluate(()=>window.ovSettings.perAppSetting["0"].index),2);
  await click(/Cyberpunk 2077/);
  await btn("이클립스 원상 복구").waitFor();
  await page.evaluate(()=>{window.restoreCalls=0;window.startDuringCheck=true;window.overlayRouter.MainRunningApp=null;});
  await click("이클립스 원상 복구");
  await click("복구 실행");
  await page.waitForFunction(()=>window.startDuringCheck===false);
  await btn("이클립스 원상 복구").waitFor();
  assert.equal(await page.evaluate(()=>window.restoreCalls),0);
  await page.evaluate(()=>{window.overlayRouter.MainRunningApp=null;});
  await click("‹ 게임 목록");
  if (!await btn("공용 DLL 삭제").count()) await click("공용 DLL 관리");
  await click(/공용 DLL 삭제/);
  await page.evaluate(key=>localStorage.setItem(key,JSON.stringify({
    name:"New game",before:"",after:"PROTON_FSR4_UPGRADE="+window.statusMock.path+" %command%"
  })),undoKey);
  await click("DLL 삭제");
  await page.getByText(/DLL 사용 기록이 바뀌었습니다/).waitFor();
  assert.equal(await page.evaluate(()=>window.statusMock.state),"installed");
  await page.evaluate(key=>localStorage.removeItem(key),undoKey);
  if (!await btn("공용 DLL 삭제").count()) await click("공용 DLL 관리");
  await click(/공용 DLL 삭제/);
  await click("DLL 삭제");
  await btn(/공용 DLL 설치/).waitFor();
  assert.equal(await page.evaluate(() => window.statusMock.state), "missing");
  await click("조합");
  assert.equal(await btn("게임에 적용").isDisabled(), true);
  await page.setViewportSize({ width: 1040, height: 900 });
  await page.evaluate((panels) => {
    const area = document.createElement("article");
    area.style.cssText = "display:flex;gap:16px;padding:24px;background:#09141f;align-items:stretch";
    for (const name of ["mako", "managed", "manage"]) {
      const div = document.createElement("div");
      div.style.cssText =
        "width:320px;border:1px solid #33495c;background:#192735;border-radius:14px;overflow:hidden;box-sizing:border-box";
      div.innerHTML = panels[name];
      area.append(div);
    }
    document.body.replaceChildren(area);
  }, panels);
  const stem = pluginName.replaceAll(" ", "-");
  await page.locator("article").screenshot({ path: `dist/${stem}-v${version}-preview.png` });
  assert.deepEqual(errors, []);
  console.log("Production ESM smoke test passed with mocked Decky and Steam.");
  }
} finally {
  await browser.close();
}
