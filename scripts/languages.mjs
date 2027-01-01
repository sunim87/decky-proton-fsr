import assert from "node:assert/strict";
import { mkdirSync, appendFileSync, writeFileSync } from "node:fs";

export async function verifyLanguages(page, errors) {
  const notes=[];
  const languages = [
    ["english","en","Combo","English"],
    ["japanese","ja","組み合わせ","日本語"],
    ["schinese","zh-cn","组合","简体中文"],
    ["tchinese","zh-tw","組合","繁體中文"],
    ["koreana","ko","조합","한국어"],
  ];
  const width = Number(process.env.DFSR_PREVIEW_WIDTH || 320);
  await page.setViewportSize({width,height:800});
  const path=process.env.DFSR_SHOTS || (width===320?".run/languages":".run/languages-"+width);
  mkdirSync(path,{recursive:true});
  writeFileSync(path+"/audit.jsonl","");
  const tabs=page.locator(".dfsr[lang] > .tabs button");
  const gear=page.locator("header button");
  const panel=page.locator(".panel");
  const key="decky-proton-fsr:language:1";
  await page.addInitScript(()=>{
    window.mockLanguage = new URL(location.href).searchParams.get("steam");
  });
  const shot=async (code,view,loc=panel,capture=true)=>{
    if(capture) await page.waitForTimeout(160);
    else await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    await page.mouse.move(0,0);
    const info=await loc.evaluate(el=>{
      const items=[...el.querySelectorAll("button, .tag, .key, .heading, .detail, .hint, .b span")];
      const clips=items.filter(c=>c.clientWidth && !c.matches(".gname") &&
        ((c.scrollWidth>c.clientWidth+2 && getComputedStyle(c).overflowX!=="auto") ||
        (c.scrollHeight>c.clientHeight+2 && getComputedStyle(c).overflowY==="hidden")));
      const clipped=clips.map(c=>[c.className,c.clientWidth,c.scrollWidth,c.textContent.slice(0,58)]);
      // An ellipsis or an overflowing child may be clipped by an ancestor
      // whose own scrollWidth still fits. Measure the glyph boxes too.
      const walker = document.createTreeWalker(el,NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      const annotations = [];
      let runs = 0;
      for(let node=walker.nextNode();node;node=walker.nextNode()){
        if(!node.textContent.trim() || node.parentElement.closest("style,script,option,svg,textarea"))continue;
        range.selectNodeContents(node);
        const rects = [...range.getClientRects()].filter(r=>r.width>1 && r.height>1);
        if (!rects.length) continue;
        runs++;
        for(let parent=node.parentElement;parent && parent!==el.parentElement;parent=parent.parentElement){
          const c=getComputedStyle(parent);
          const button=parent.tagName==="BUTTON";
          const x=button || ["hidden","clip"].includes(c.overflowX);
          const y=button || ["hidden","clip"].includes(c.overflowY);
          if(!x && !y) continue;
          const box=parent.getBoundingClientRect();
          if(rects.some(r=>x && (r.left<box.left-2 || r.right>box.right+2) ||
                            y && (r.top<box.top-2 || r.bottom>box.bottom+2))){
            clipped.push(["cut at "+parent.className,node.textContent.trim().slice(0,90)]);
            break;
          }
        }
      }
      // A single orphaned kana can fit its button without triggering overflow.
      for(const tab of el.querySelectorAll(".dfsr > .tabs > button")){
        range.selectNodeContents(tab);
        const rows = [...range.getClientRects()].filter(r=>r.width>1 && r.height>1);
        if (rows.some(r=>Math.abs(r.top-rows[0].top)>3)) clipped.push(["wrapped main tab",tab.innerText]);
      }
      const metrics=document.createElement("canvas").getContext("2d");
      for(const control of el.querySelectorAll("[placeholder],[aria-label],[title]")){
        if(control.placeholder && control.clientWidth && !control.value){
          const c=getComputedStyle(control);
          const width=control.clientWidth-parseFloat(c.paddingLeft)-parseFloat(c.paddingRight);
          metrics.font=c.font || c.fontSize+" "+c.fontFamily;
          const needed=metrics.measureText(control.placeholder).width;
          if (needed>width+2) clipped.push(["placeholder",width,needed,control.placeholder]);
        }
        if(control.closest("[translate=no]"))continue;
        for(const key of ["placeholder","aria-label","title"]){
          const label=control.getAttribute(key);
          if (label) annotations.push(label);
        }
      }
      const text=[...el.querySelectorAll(".code,[translate=no]")].reduce((text,c)=>text.replace(c.innerText,""),el.innerText);
      return {width:document.documentElement.scrollWidth, text:[text,...annotations].join("\n"),runs,clips:clipped};
    });
    assert.ok(info.width<=page.viewportSize().width,code+" "+view+" page overflow "+info.width);
    const leftovers = code==="ko"?[]:info.text.split("\n").filter(s=>/[가-힣]/.test(s) && !/^(한국어|검은 신화: 오공|귀무자|비 Steam 게임 · 긴 이름 줄임표 확인용 게임)$/.test(s.trim()));
    appendFileSync(path+"/audit.jsonl",JSON.stringify({code,view,width:info.width,runs:info.runs,leftovers,clips:info.clips})+"\n");
    if(leftovers.length||info.clips.length) notes.push({code,view,leftovers,clips:info.clips});
    if(capture || leftovers.length || info.clips.length) await loc.screenshot({path:path+"/"+code+"-"+view+".png",animations:"disabled"});
  };
  for(const [steam,code,tab,name] of languages){
    await page.goto("http://localhost/?steam="+steam);
    await page.locator('.dfsr[lang="'+code+'"] .launchToggle').first().waitFor();
    assert.equal((await tabs.first().innerText()).trim(),tab);
    const original=await page.locator(".code").first().textContent();
    assert.match(original,/PROTON_FSR4_MODEL=int8_lite/);
    await shot(code,"combo");
    assert.equal(await page.locator(".fsrSettings button.title").getAttribute("aria-pressed"),"true");
    const toggle=page.locator(".launchToggle");
    assert.equal(await toggle.getAttribute("aria-expanded"),"false");
    await toggle.click();
    assert.equal(await toggle.getAttribute("aria-expanded"),"true");
    assert.equal(await page.locator(".launchCard .code").innerText(),original);
    await shot(code,"command");
    await toggle.click();
    await page.locator(".card.main button.line:has(.key)").first().click();
    await shot(code,"models",page.getByRole("dialog"));
    await page.locator(".controls button").last().click();
    await page.locator(".card.main .flat").last().click();
    await shot(code,"advanced");
    const frame = page.locator(".dfsr .seg button");
    await frame.nth(1).click();
    await shot(code,"mako");
    await frame.nth(2).click();
    await shot(code,"lsfg");
    await frame.first().click();
    await tabs.nth(1).click();
    await shot(code,"opti");
    await page.locator(".optiLinks button").first().click();
    await page.setViewportSize({width:1280,height:800});
    await page.evaluate(()=>{
      const node=document.createElement("div");
      node.id="manager";
      node.style.cssText="position:fixed;inset:0;background:#192735;z-index:8";
      document.body.append(node);
      window.showManager();
    });
    await page.locator("#manager [data-game-path] button").first().waitFor();
    assert.equal(await page.locator("#manager .optiPage").getAttribute("lang"),code);
    await shot(code,"full-opti",page.locator("#manager"));
    await page.evaluate(()=>{window.closeManager();document.getElementById("manager").remove();});
    await page.setViewportSize({width,height:800});
    await tabs.nth(2).click();
    await page.locator("[data-eclipse-id]").first().waitFor();
    await shot(code,"eclipse");
    await page.locator('[data-eclipse-id="3489700"] button').click();
    await shot(code,"mod");
    await page.locator(".eclipse-qam .stack > button:enabled").last().focus();
    await gear.click();
    await page.locator(".langPicker").waitFor();
    await gear.click();
    await page.locator(".eclipseBack").waitFor();
    await page.waitForFunction(()=>!!document.activeElement.closest(".eclipse-qam"));
    await shot(code,"mod-return");
    await page.locator(".eclipseBack").press("Escape");
    await page.locator(".eclipseBack").waitFor({state:"detached"});
    await tabs.nth(1).click();
    await page.evaluate(()=>{
      window.testEclipseTitle="Cyberpunk2077"+"PhantomLiberty".repeat(5);
      window.testTransfer={phase:"idle",message:"",percent:0,jobs:[
        {appid:"1091500",token:"qa1",slug:"cyberpunk-2077-2",received:10485760,phase:"download",speed:2097152,workers:8,retries:2,percent:45,message:"다운로드 중",eta:null},
        {appid:"3489700",token:"qa2",phase:"download",speed:1048576,workers:4,retries:0,percent:60,message:"다운로드 중",eta:3727},
        {appid:"12345",token:"qa3",phase:"download",paused:true,percent:70,message:"일시정지 · 70.0 / 100.0 MiB"},
      ]};
    });
    await tabs.nth(2).click();
    const transferToggle=page.locator(".transferToggle");
    await transferToggle.waitFor();
    assert.equal(await transferToggle.getAttribute("aria-expanded"),"false");
    assert.equal(await page.locator(".transferBrief").count(),3);
    const transferColors=async()=>page.locator(".transferPercent").evaluateAll(nodes=>nodes.map(n=>{
      const bar=n.parentElement.parentElement.querySelector('[role=progressbar] > div');
      return [getComputedStyle(n).color,getComputedStyle(bar).backgroundColor];
    }));
    const expectedColors=["rgb(97, 228, 213)","rgb(97, 228, 213)","rgb(255, 180, 84)"].map(c=>[c,c]);
    assert.deepEqual(await transferColors(),expectedColors);
    const edges=await page.locator(".transferPercent").evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().right));
    assert.ok(Math.max(...edges)-Math.min(...edges)<1);
    await shot(code,"downloads-compact");
    const singleLine = async selector => {
      for (const el of await page.locator(selector).all()) {
        assert.ok(await el.evaluate(e=>e.getBoundingClientRect().height <= parseFloat(getComputedStyle(e).lineHeight)+8),
          code+" wrapped "+selector+" "+await el.innerText());
      }
    };
    await singleLine(".eclipse-qam .meta .stateTag");
    await transferToggle.click();
    assert.equal(await transferToggle.getAttribute("aria-expanded"),"true");
    await page.locator(".transferDetails").first().waitFor();
    const pausedCard=page.locator(".card").filter({has:page.locator('[data-transfer-token="qa3"]')}).last();
    const pausedLabel={ko:"일시정지됨",en:"Paused",ja:"一時停止中","zh-cn":"已暂停","zh-tw":"已暫停"}[code];
    assert.equal(await pausedCard.getByRole("status").innerText(),pausedLabel+" · 70.0 / 100.0 MiB");
    assert.equal((await pausedCard.innerText()).split(pausedLabel).length,2);
    assert.equal(await page.locator(".transferHint").count(),1);
    assert.deepEqual(await transferColors(),expectedColors);
    await shot(code,"downloads");
    await page.locator(".transferDetails button").nth(1).click();
    assert.match(await page.getByRole("dialog").innerText(),/Cyberpunk2077[\s\S]*10\.0 MiB/);
    await shot(code,"cancel-download",page.getByRole("dialog"));
    await page.locator(".controls button").first().click();
    await page.evaluate(()=>{window.testTransfer=null;window.testEclipseTitle=null;});
    await tabs.nth(3).click();
    await page.locator(".card.main .primary").first().click();
    await page.locator(".hudLevels").waitFor();
    await shot(code,"overlay");
    await page.locator(".hudOption").first().click();
    await page.locator(".hudTrack").waitFor();
    await page.locator(".hudTitle").focus();
    await page.keyboard.press("e");
    await shot(code,"hud-options");
    const groups = await page.locator(".hudTrack i").count();
    assert.equal(groups,14);
    const titles = new Set();
    for(let i=0;i<groups;i++){
      const current=await page.locator(".hudTitle").innerText();
      titles.add(current);
      if(i) await shot(code,"hud-group-"+i,panel,false);
      await page.locator(".hudTitle").focus();
      await page.keyboard.press("e");
      await page.waitForFunction(previous=>document.querySelector(".hudTitle").innerText!==previous,current);
    }
    assert.equal(titles.size,groups);
    await page.locator(".hudTitle").click();
    await shot(code,"hud-menu");
    await page.locator(".hudGrid button").last().press("Escape");
    await page.locator(".hudGrid").waitFor({state:"detached"});
    await page.waitForFunction(()=>document.activeElement.matches(".hudTitle"));
    const secondDetail=page.locator(".hudExpand").nth(1);
    await secondDetail.click();
    await gear.click();
    await page.locator(".langPicker").waitFor();
    await gear.click();
    await page.waitForFunction(()=>document.activeElement===document.querySelectorAll(".hudExpand")[1]);
    assert.equal(await secondDetail.getAttribute("aria-expanded"),"true");
    await shot(code,"hud-return");
    await page.waitForTimeout(700);
    await page.evaluate(()=>window.rejectNextSave=true);
    await page.locator(".hudTitle").press("e");
    await page.locator(".hudRetrySave").waitFor({timeout:9000});
    await shot(code,"overlay-retry");
    await page.locator(".hudRetrySave").click();
    await page.locator(".hudRetrySave").waitFor({state:"detached"});
    await gear.click();
    await page.locator(".langPicker button").waitFor();
    assert.match(await page.locator(".langPicker button").innerText(),new RegExp(name));
    const languageButton=page.locator(".langPicker button");
    const checkManagementOrder=async()=>{
      const lastGame=page.locator("button.game").last();
      await lastGame.waitFor();
      assert.equal(await languageButton.count(),1);
      const follows=await languageButton.evaluate(btn=>{
        const card=btn.closest(".langPicker");
        const game=card.previousElementSibling.querySelector("button.game");
        const dll=card.nextElementSibling;
        return !!game && dll.matches(".card.main") && dll.textContent.includes("FSR 4.1.2 DLL") &&
          game.getBoundingClientRect().bottom<=btn.getBoundingClientRect().top &&
          btn.getBoundingClientRect().bottom<=dll.getBoundingClientRect().top;
      });
      assert.ok(follows,"language picker must follow applied games and precede the DLL");
    };
    await checkManagementOrder();
    await shot(code,"manage");
    const filters=page.locator(".appliedFilters button");
    await filters.nth(1).click();
    await page.locator(".appliedHeading button:enabled").waitFor();
    await shot(code,"manage-filter",panel,false);
    await filters.first().click();
    const appliedSearch=page.locator(".dfsr input").first();
    await appliedSearch.fill("１０９１５００");
    assert.equal(await page.locator("[data-recovery-id]").count(),1);
    await appliedSearch.fill("");
    await page.evaluate(()=>{
      window.overlayRouter.MainRunningApp={appid:1091500,display_name:"Cyberpunk 2077"};
      window.testSnapshot={matched:2,readable:1,loaded:["OptiScaler","LSFG-VK"],configured:[
        "모델 int8_lite","모델 int8","FSR 4 (공용 DLL)","FSR 4 (Proton 기본 DLL)","FSR 4 (외부 DLL)","FSR 4 (DLL 출처 미확인)"]};
    });
    await page.getByText("Cyberpunk 2077",{exact:true}).first().click();
    await page.locator(".recoveryBack").waitFor();
    assert.ok(await page.locator(".dfsr .red").first().isDisabled());
    assert.equal(await languageButton.count(),0);
    await shot(code,"recovery");
    await page.locator(".liveToggle").first().click();
    await page.locator(".liveNote").waitFor();
    assert.equal(await page.locator(".liveCard .warntext").count(),3);
    assert.equal(((await page.locator(".liveCard").innerText()).match(/FSR 4/g)||[]).length,4);
    await shot(code,"live");
    await singleLine(".liveToggle .grow");
    await page.evaluate(()=>{window.overlayRouter.MainRunningApp=null;});
    await page.locator(".recoveryBack").click();
    await page.locator(".langPicker button").click();
    await shot(code,"language",page.getByRole("dialog"));
    await page.locator(".controls button").last().click();
    await gear.click();
    await tabs.first().click();
    assert.equal(await page.locator(".code").first().textContent(),original);
    await page.evaluate(()=>{
      window.statusMock.state = "installed";
      window.testBuilds={3489700:"26348912"};
      localStorage.setItem("decky-proton-fsr.build.3489700","26123819");
      window.dispatchEvent(new Event("dfsr-build-confirmed"));
      window.options[3489700]='WINEDLLOVERRIDES="dxgi=n,b" ~/.lsfg %command% -title "서울 게임"';
      window.lsfgConfig={profile:[{active_in:["3489700"]}]};
    });
    await page.locator(".dfsr button.game").first().click();
    await page.getByText("Stellar Blade™",{exact:true}).first().waitFor();
    await shot(code,"games");
    await page.locator(".dfsr input").first().fill("Stellar");
    await page.locator("button.game").filter({hasText:"Stellar Blade"}).first().focus();
    await gear.click();
    await page.locator(".langPicker").waitFor();
    await gear.click();
    await page.waitForFunction(()=>document.activeElement.matches("button.game")&&document.activeElement.innerText.includes("Stellar"));
    await shot(code,"picker-return");
    await page.getByText("Stellar Blade™",{exact:true}).first().click();
    await page.locator(".dfsr .code").filter({hasText:"~/.lsfg"}).first().waitFor({state:"attached"});
    await page.locator(".buildFlag").first().waitFor();
    await shot(code,"selected");
    await singleLine(".frameManaged .heading .grow, .frameManaged .heading .tag");
    assert.equal(await page.locator(".frameManaged button").count(),0);
    await toggle.click();
    assert.match(await page.locator(".launchCard .code").innerText(),/~\/\.lsfg %command%/);
    await shot(code,"merged");
    await page.locator(".dfsr button.game").first().click();
    await page.getByText(/26123819.*26348912/).first().waitFor();
    await shot(code,"build-info");
    await page.locator(".warn button").first().click();
    await page.waitForFunction(()=>localStorage.getItem("decky-proton-fsr.build.3489700")==="26348912");
    await shot(code,"build-checked");
    await page.locator(".dfsr button.game").filter({hasText:"Stellar Blade"}).first().click();
    await page.locator(".dfsr .code").filter({hasText:"~/.lsfg"}).first().waitFor({state:"attached"});
    await page.locator(".actions .primary").last().click();
    await page.getByRole("dialog").waitFor();
    await shot(code,"confirm",page.getByRole("dialog"));
    const raw=await page.getByRole("dialog").locator(".code").first().textContent();
    assert.match(raw,/~\/.lsfg %command% -title "서울 게임"/);
    await page.locator(".controls button").first().click();
    const reload = page.locator(".launchCard .thin").first();
    await page.evaluate(()=>{window.delayStatus=true;window.resumeStatus=null;});
    await reload.click();
    await page.locator(".frameChecking").waitFor();
    assert.equal(await page.locator(".frameChecking button:disabled").count(),3);
    await shot(code,"frame-check");
    await page.waitForFunction(()=>!!window.resumeStatus);
    await page.evaluate(()=>window.resumeStatus());
    await page.locator(".frameManaged").waitFor();
    await page.evaluate(()=>{
      window.readerBeforeDrop=window.SteamClient.Apps.RegisterForAppDetails;
      delete window.SteamClient.Apps.RegisterForAppDetails;
      window.diskOnly="-dx12";
    });
    await reload.click();
    await page.locator(".frameChecking .buildFlag").waitFor();
    assert.equal(await page.locator(".launchDock button:enabled").count(),0);
    await shot(code,"frame-unverified");
    await page.evaluate(()=>{
      window.SteamClient.Apps.RegisterForAppDetails=window.readerBeforeDrop;
      delete window.diskOnly;
      window.options[3489700]="flatpak run game ~/.lsfg %command%";
    });
    await reload.click();
    await page.locator(".launchDock .dockReason.warntext").waitFor();
    await page.locator(".frameManaged").waitFor();
    assert.equal(await page.locator(".launchDock button:enabled").count(),0);
    await shot(code,"blocked");
    await page.evaluate(()=>window.options[3489700]="flatpak run game %command%");
    await reload.click();
    await page.locator(".launchToggle").waitFor();
    // Removing the launch command does not remove Decky LSFG-VK's auto profile.
    await page.locator(".frameManaged").waitFor();
    assert.equal(await page.locator(".frameManaged button").count(),0);
    await shot(code,"auto-profile");
    await page.evaluate(()=>window.lsfgConfig={profile:[]});
    await reload.click();
    await page.locator(".frameManaged").waitFor({state:"detached"});
    await page.locator(".launchDock button:enabled").first().waitFor();
    assert.equal(await page.locator(".launchDock button:enabled").count(),1);
    await shot(code,"manual");
    await page.evaluate(()=>window.options[3489700]='WINEDLLOVERRIDES="dxgi=n,b" %command% -dx12');
    await reload.click();
    const scope=page.locator(".copyScope button");
    await scope.first().waitFor();
    assert.equal(await scope.first().getAttribute("aria-pressed"),"true");
    if (await toggle.getAttribute("aria-expanded")==="true") await toggle.click();
    await shot(code,"copy-only");
    await scope.last().click();
    assert.equal(await scope.last().getAttribute("aria-pressed"),"true");
    assert.match(await page.locator(".launchCard .code").innerText(),/WINEDLLOVERRIDES.*-dx12/);
    await shot(code,"copy-merged");
    await page.evaluate(()=>window.options[3489700]="~/.lsfg %command% "+Array.from({length:38},(_,i)=>"-testflag"+i+"=testvalue").join(" "));
    await reload.click();
    await page.locator(".frameManaged").waitFor();
    if (await toggle.getAttribute("aria-expanded")!=="true") await toggle.click();
    await page.locator(".scrollHint").waitFor();
    await page.locator(".launchPreview .code").focus();
    await shot(code,"long-command");
    await page.locator(".launchDock .primary").click();
    const comparison=page.getByRole("dialog");
    const commands=comparison.locator(".code");
    await comparison.locator(".scrollHint").first().waitFor();
    await commands.first().focus();
    await shot(code,"compare-current",comparison);
    await commands.last().focus();
    await commands.last().evaluate(el=>el.scrollTop=el.scrollHeight);
    await shot(code,"compare-merged",comparison);
    await comparison.locator(".controls button").first().click();
    await page.evaluate(()=>{
      const write=Storage.prototype.setItem;
      Storage.prototype.setItem=function(key,value){
        if (key.endsWith(":prefs")) {Storage.prototype.setItem=write;throw Error("simulated save error")}
        write.call(this,key,value);
      };
    });
    await page.locator(".fsrSettings button.line:has(.sw):not(.title)").first().click();
    await page.locator(".prefsFailure button").waitFor();
    await shot(code,"save-retry");
    await page.locator(".prefsFailure button").click();
    await page.locator(".prefsFailure").waitFor({state:"detached"});
    // Preview a reversible combo without changing the mocked Steam client.
    await page.evaluate(()=>{
      const before='WINEDLLOVERRIDES="dxgi=n,b" ~/.lsfg %command% -dx12';
      const after='PROTON_FSR4_UPGRADE=1 PROTON_FSR4_MODEL=int8_lite '+before;
      localStorage.setItem("decky-fsr:v1:42:app:3489700:undo",JSON.stringify({name:"Stellar Blade™",before,after}));
      window.options[3489700]=after;
    });
    await reload.click();
    await page.locator(".restoreCombo").waitFor();
    await page.locator(".fsrSettings .title").click();
    await page.locator(".comboRemove").waitFor();
    await shot(code,"remove-combo");
    await page.locator(".comboRemove").click();
    await shot(code,"remove-confirm",page.getByRole("dialog"));
    await page.locator(".controls button").first().click();
    await page.evaluate(()=>localStorage.removeItem("decky-fsr:v1:42:app:3489700:undo"));
    await gear.click();
    const dll=page.locator(".card.main button[aria-expanded]").last();
    await dll.waitFor();
    assert.equal(await dll.getAttribute("aria-expanded"),"false");
    await checkManagementOrder();
    await shot(code,"dll");
    await dll.press("Enter");
    await page.locator(".card.main .red").waitFor();
    await shot(code,"dll-open");
    await dll.press("Enter");
    await page.evaluate(()=>localStorage.clear());
    console.log("Checked",code);
  }
  for(const [,code,,name] of languages) {
    await page.locator(".langPicker button").click();
    await page.getByRole("dialog").getByText(name,{exact:true}).last().click();
    await page.locator('.dfsr[lang="'+code+'"]').waitFor();
    assert.equal(await page.evaluate(k=>localStorage.getItem(k),key),code);
    await shot(code,"override",panel,false);
  }
  await page.goto("http://localhost/?steam=japanese");
  await page.locator('.dfsr[lang="ko"] .launchToggle').first().waitFor();
  await gear.click();
  await page.locator(".langPicker button").click();
  await page.locator(".modal .stack button").first().click();
  await page.locator('.dfsr[lang="ja"]').waitFor();
  assert.equal(await page.evaluate(k=>localStorage.getItem(k),key),"auto");
  await page.evaluate(()=>{
    window.SteamClient.Settings.GetCurrentLanguage=async()=>{throw Error("offline")};
    window.dispatchEvent(new Event("languagechange"));
  });
  await page.waitForTimeout(80);
  assert.equal(await page.locator(".panel .dfsr").first().getAttribute("lang"),"ja");
  await page.reload();
  await page.locator('.dfsr[lang="ja"] .launchToggle').first().waitFor();
  assert.deepEqual(errors,[]);
  if (notes.length) console.log(JSON.stringify(notes));
  assert.deepEqual(notes,[]);
  console.log("Language overrides, auto detection, reload, command integrity and locale layout checks passed.");
}
