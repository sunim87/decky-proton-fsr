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
    await page.locator('.dfsr[lang="'+code+'"] .code').first().waitFor();
    assert.equal((await tabs.first().innerText()).trim(),tab);
    const original=await page.locator(".code").first().innerText();
    assert.match(original,/PROTON_FSR4_MODEL=int8_lite/);
    await shot(code,"combo");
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
    await tabs.nth(1).click();
    await page.evaluate(()=>{
      window.testEclipseTitle="Cyberpunk2077"+"PhantomLiberty".repeat(5);
      window.testTransfer={phase:"idle",message:"",percent:0,jobs:[
        {appid:"1091500",token:"qa1",phase:"download",speed:2097152,workers:8,retries:2,percent:45,message:"다운로드 중",eta:null},
        {appid:"3489700",token:"qa2",phase:"download",speed:1048576,workers:4,retries:0,percent:60,message:"다운로드 중",eta:3727},
        {appid:"12345",token:"qa3",phase:"download",paused:true,percent:70,message:"일시정지됨"},
      ]};
    });
    await tabs.nth(2).click();
    await page.locator(".transferDetails").first().waitFor();
    await shot(code,"downloads");
    await page.locator(".transferDetails button").nth(1).click();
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
    await page.locator(".hudTitle").click();
    await gear.click();
    await page.locator(".langPicker button").waitFor();
    assert.match(await page.locator(".langPicker button").innerText(),new RegExp(name));
    await shot(code,"manage");
    await page.evaluate(()=>{
      window.overlayRouter.MainRunningApp={appid:1091500,display_name:"Cyberpunk 2077"};
      window.testSnapshot={matched:2,readable:1,loaded:["OptiScaler","LSFG-VK"],configured:["모델 int8_lite","모델 int8","FSR 4.1.2"]};
    });
    await page.getByText("Cyberpunk 2077",{exact:true}).first().click();
    await page.locator(".recoveryBack").waitFor();
    await shot(code,"recovery");
    await page.locator(".liveToggle").first().click();
    await page.locator(".liveNote").waitFor();
    await shot(code,"live");
    await page.evaluate(()=>{window.overlayRouter.MainRunningApp=null;});
    await page.locator(".recoveryBack").click();
    await page.locator(".langPicker button").click();
    await shot(code,"language",page.getByRole("dialog"));
    await page.locator(".controls button").last().click();
    await gear.click();
    await tabs.first().click();
    assert.equal(await page.locator(".code").first().innerText(),original);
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
    await page.getByText("Stellar Blade™",{exact:true}).first().click();
    await page.locator(".dfsr .code").filter({hasText:"~/.lsfg"}).first().waitFor();
    await page.locator(".buildFlag").first().waitFor();
    await shot(code,"selected");
    await page.locator(".dfsr button.game").first().click();
    await page.getByText(/26123819.*26348912/).first().waitFor();
    await shot(code,"build-info");
    await page.locator(".warn button").first().click();
    await page.waitForFunction(()=>localStorage.getItem("decky-proton-fsr.build.3489700")==="26348912");
    await shot(code,"build-checked");
    await page.locator(".dfsr button.game").filter({hasText:"Stellar Blade"}).first().click();
    await page.locator(".dfsr .code").filter({hasText:"~/.lsfg"}).first().waitFor();
    await page.locator(".actions .primary").last().click();
    await page.getByRole("dialog").waitFor();
    await shot(code,"confirm",page.getByRole("dialog"));
    const raw=await page.getByRole("dialog").locator(".code").first().textContent();
    assert.match(raw,/~\/.lsfg %command% -title "서울 게임"/);
    await page.locator(".controls button").first().click();
    await page.evaluate(()=>localStorage.clear());
    console.log("Checked",code);
  }
  await gear.click();
  for(const [,code,,name] of languages) {
    await page.locator(".langPicker button").click();
    await page.getByRole("dialog").getByText(name,{exact:true}).last().click();
    await page.locator('.dfsr[lang="'+code+'"]').waitFor();
    assert.equal(await page.evaluate(k=>localStorage.getItem(k),key),code);
    await shot(code,"override",panel,false);
  }
  await page.goto("http://localhost/?steam=japanese");
  await page.locator('.dfsr[lang="ko"] .code').first().waitFor();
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
  await page.locator('.dfsr[lang="ja"] .code').first().waitFor();
  assert.deepEqual(errors,[]);
  if (notes.length) console.log(JSON.stringify(notes));
  assert.deepEqual(notes,[]);
  console.log("Language overrides, auto detection, reload, command integrity and locale layout checks passed.");
}
