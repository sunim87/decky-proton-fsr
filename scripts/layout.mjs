import assert from "node:assert/strict";

// Exercise the same narrow scrolling container as a quick access panel.
// Focus each control in both directions. The browser may consider a button
// visible while it is fully obscured by a sticky footer.
export async function verifyLayout(page, errors) {
  const button = name => page.getByRole("button", {name, exact:true});
  const dock = page.locator(".launchDock");
  const toggle = page.locator(".launchToggle");
  const options = page.locator(".launchCard .code");
  const settle = () => page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
  const capture = async name => {
    await page.mouse.move(0,0);
    await page.waitForTimeout(180);
    await page.screenshot({path:".run/layout-"+name+".png",animations:"disabled"});
  };
  async function navigation() {
    const failures=await page.locator(".panel").evaluate(async panel=>{
      const failures=[];
      const buttons = Array.from(panel.querySelectorAll(".dfsr button:enabled"));
      const dock = panel.querySelector(".launchDock");
      for (const node of [...buttons,...buttons.reverse()]) {
        node.focus();
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        const r=node.getBoundingClientRect(), bar=dock.getBoundingClientRect();
        if (r.top<0 || r.bottom>innerHeight+1 || (!dock.contains(node)&&r.bottom>bar.top+1) ||
            !node.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))) {
          failures.push([node.innerText.slice(0,28),r.top,r.bottom,bar.top]);
        }
      }
      return failures;
    });
    assert.deepEqual(failures,[]);
  }
  for (const [width,height] of [[300,454],[300,560],[280,420]]) {
    await page.setViewportSize({width,height});
    await page.goto("http://localhost/");
    await page.evaluate(()=>localStorage.clear());
    await page.reload();
    await dock.waitFor();
    await page.addStyleTag({content:".panel{height:100vh;overflow-y:auto;padding-bottom:0}"});
    await page.evaluate(()=>{
      window.statusMock.state="installed";
      window.options[3489700]="~/.lsfg %command% -dx12";
    });
    await button("게임 선택").click();
    await page.getByText("Stellar Blade™",{exact:true}).first().click();
    await page.locator(".frameManaged").waitFor();
    await page.locator(".panel").evaluate(e=>{e.scrollTop=0;e.ownerDocument.activeElement.blur()});
    await settle();
    const rect=await dock.boundingBox();
    assert.ok(Math.abs(rect.y+rect.height-height)<2);
    assert.equal(await options.isVisible(),false);
    await capture(width+"x"+height);
    await navigation();
    assert.match(await toggle.innerText(),/INT8 Lite · LSFG-VK/);
    await toggle.press("Enter");
    await options.waitFor();
    await settle();
    const box = await options.boundingBox();
    const expandedDock=await dock.boundingBox();
    assert.ok(box.y >= 0 && box.y + box.height <= expandedDock.y + 1,
      "Expanded preview hidden under action buttons at "+height+"px");
    await capture("expanded-"+width+"x"+height);
    const command=await options.innerText();
    assert.ok(command.endsWith("~/.lsfg %command% -dx12"));
    await navigation();
    await toggle.press("Enter");
    assert.equal(await options.isVisible(),false);
    await button("병합 복사").press("Enter");
    await button("복사됨").waitFor();
    assert.equal(await page.evaluate(()=>window.copied),command);
    await button("게임에 적용").press("Enter");
    const modal=page.getByRole("dialog");
    await modal.waitFor();
    assert.equal(await modal.locator(".code").last().textContent(),command);
    await button("취소").click();
    await modal.waitFor({state:"detached"});
    // Exercise a command taller than the entire quick access viewport.
    await page.evaluate(()=>window.options[3489700]="~/.lsfg %command% "+Array.from({length:24},(_,i)=>"-testflag"+i+"=testvalue").join(" "));
    await button("시작 옵션 다시 읽기").click();
    await toggle.press("Enter");
    await page.locator(".scrollHint").waitFor();
    await settle();
    assert.equal(await options.getAttribute("tabindex"),"0");
    const longBox=await options.boundingBox();
    assert.ok(longBox.y >= 0 && longBox.y+longBox.height <= (await dock.boundingBox()).y+1, JSON.stringify(longBox));
    await options.focus();
    const step=button=>options.evaluate((el,button)=>!el.dispatchEvent(new CustomEvent("vgp_ondirection",{
      detail:{button},bubbles:true,cancelable:true
    })),button);
    assert.equal(await step(9),false);
    await capture("long-start-"+width+"x"+height);
    for(let n=0;n<32 && await step(10);n++) {}
    assert.equal(await step(10),false);
    assert.ok(await options.evaluate(el=>Math.abs(el.scrollHeight-el.clientHeight-el.scrollTop)<1));
    assert.match(await options.innerText(),/-testflag23=testvalue$/);
    await capture("long-end-"+width+"x"+height);
    await options.press("ArrowUp");
    assert.ok(await options.evaluate(el=>el.scrollTop<el.scrollHeight-el.clientHeight));
    await options.press("Escape");
    assert.equal(await options.isVisible(),false);
    assert.ok(await toggle.evaluate(el=>el===document.activeElement));
    await button("게임에 적용").click();
    const regions=modal.locator(".code,.commandNotes");
    await regions.first().focus();
    const navigate=key=>page.evaluate(key=>document.activeElement.dispatchEvent(new CustomEvent(
      "vgp_ondirection",{detail:{button:key},bubbles:true,cancelable:true})),key);
    for (const index of [0,1]) {
      const region=regions.nth(index);
      assert.ok(await region.evaluate(el=>el===document.activeElement));
      assert.equal(await region.getAttribute("tabindex"),"0");
      for(let n=0;n<48 && await region.evaluate(el=>el.scrollHeight-el.clientHeight-el.scrollTop>1);n++)
        assert.equal(await navigate(10),false);
      assert.ok(await region.evaluate(el=>el.scrollHeight-el.clientHeight-el.scrollTop<=1));
      assert.match(await region.textContent(),/-testflag23=testvalue$/);
      if (index===1) assert.equal(await region.textContent(),await options.textContent());
      assert.equal(await navigate(10),false);
    }
    assert.ok(await regions.last().evaluate(el=>el===document.activeElement));
    await navigate(9);
    assert.ok(await regions.nth(1).evaluate(el=>el===document.activeElement));
    for(let n=0;n<48 && await regions.nth(1).evaluate(el=>el.scrollTop>0);n++) await navigate(9);
    await navigate(9);
    assert.ok(await regions.first().evaluate(el=>el===document.activeElement));
    await button("취소").click();
    await modal.waitFor({state:"detached"});
    assert.ok(await page.evaluate(()=>!window.options[3489700].includes("PROTON_FSR4")));
    await page.evaluate(()=>window.options[3489700]="flatpak run launcher ~/.lsfg %command%");
    await button("시작 옵션 다시 읽기").click();
    await page.getByText(/기존 실행 명령어를 보호하기 위해/).waitFor();
    assert.ok(await button("복사").isDisabled());
    assert.ok(await button("게임에 적용").isDisabled());
    assert.equal(await options.count(),0);
    await page.locator(".panel").evaluate(e=>{e.scrollTop=e.scrollHeight;e.ownerDocument.activeElement.blur()});
    await capture("locked-"+width+"x"+height);
    await page.evaluate(()=>window.options[3489700]="flatpak run launcher %command%");
    await button("시작 옵션 다시 읽기").click();
    await page.getByText(/복사한 명령어에 기존 옵션은 포함되지 않습니다/).waitFor();
    assert.ok(await button("조합 복사").isEnabled());
    assert.ok(await button("게임에 적용").isDisabled());
    await button("조합 복사").click();
    await button("복사됨").waitFor();
    assert.equal(await page.evaluate(()=>window.copied),await options.textContent());
    assert.equal(await page.evaluate(()=>window.options[3489700]),"flatpak run launcher %command%");
    console.log("Focus, merged preview, clipboard, cancel and custom launchers",width,height);
  }
  await page.setViewportSize({width:300,height:454});
  const gear=button("관리");
  const tabs=page.locator(".dfsr > .tabs");
  for (const name of ["옵티","이클립스","오버레이"]) {
    await button(name).click();
    const target=page.locator(".dfsr > .stack button:enabled").last();
    await target.focus();
    await settle();
    const text=await page.evaluate(()=>document.activeElement.innerText);
    const role=await page.evaluate(()=>document.activeElement.className);
    assert.ok(text && role);
    await gear.click();
    await button("새로고침").press("Escape");
    await page.waitForFunction(name=>document.querySelector(".dfsr > .tabs .active")?.innerText===name,name);
    await page.waitForFunction(text=>document.activeElement.innerText===text,text);
    assert.equal(await page.evaluate(()=>document.activeElement.className),role);
    await gear.click();
    await page.locator(".langPicker").waitFor();
    await gear.click();
    await settle();
    assert.equal(await tabs.locator(".active").innerText(),name);
  }
  await button("조합").click();
  await toggle.focus();
  await settle();
  const scrollTop=()=>page.locator(".panel").evaluate(el=>el.scrollTop);
  const saved=await scrollTop();
  await button("옵티").click();
  await button("조합").click();
  await page.waitForFunction(()=>document.activeElement.matches(".launchToggle"));
  assert.ok(Math.abs(saved-await scrollTop())<=1);
  await page.evaluate(()=>{window.delayStatus=true;window.resumeStatus=null;window.options[3489700]="%command% -dx12"});
  await button("시작 옵션 다시 읽기").evaluate(el=>{el.click();el.click()});
  await page.waitForFunction(()=>!!window.resumeStatus);
  await settle();
  assert.ok(await button("읽는 중…").isDisabled());
  assert.equal(await dock.locator("button:enabled").count(),0);
  await page.evaluate(()=>window.resumeStatus());
  await button("기존 옵션 포함").waitFor();
  const before=await page.evaluate(()=>window.modalCount||0);
  await button("게임에 적용").evaluate(el=>{el.click();el.click()});
  await page.getByRole("dialog").waitFor();
  assert.equal(await page.evaluate(()=>window.modalCount),before+1);
  const next=await page.getByRole("dialog").locator(".code").last().textContent();
  assert.match(next,/-dx12$/);
  await button("취소").click();
  await page.evaluate(()=>{window.delayStatus=true;window.resumeStatus=null});
  await button("조합 복사").evaluate(el=>{el.click();el.click()});
  await page.waitForFunction(()=>!!window.resumeStatus);
  await settle();
  assert.ok(await button("복사 중…").isDisabled());
  await page.evaluate(()=>window.resumeStatus());
  await button("복사됨").waitFor();
  assert.doesNotMatch(await page.evaluate(()=>window.copied),/-dx12/);
  await button("기존 옵션 포함").click();
  await button("병합 복사").click();
  await button("복사됨").waitFor();
  assert.equal(await page.evaluate(()=>window.copied),next);
  await page.evaluate(()=>window.testTransfer={phase:"idle",message:"",percent:0,jobs:[
    {appid:"1091500",token:"first",phase:"download",percent:38,message:"다운로드 중"},
    {appid:"3489700",token:"second",phase:"download",percent:71,message:"다운로드 중"}
  ]});
  await button("이클립스").click();
  await page.locator(".transferToggle").focus();
  await settle();
  await page.evaluate(()=>window.testTransfer.jobs.shift());
  await page.waitForFunction(()=>document.activeElement.matches(".transferControl"));
  await page.evaluate(()=>window.testTransfer.jobs=[]);
  await page.waitForFunction(()=>document.activeElement.matches(".eclipse-qam .tabs .active"));
  for(const [phase,color] of [["done","rgb(114, 230, 160)"],["error","rgb(255, 136, 136)"]]) {
    await page.evaluate(phase=>window.testTransfer={phase,message:"test",percent:100,appid:"3489700",jobs:[]},phase);
    await page.waitForFunction(color=>{
      const n=document.querySelector(".transferPercent"),bar=document.querySelector("[role=progressbar] > div");
      return n && bar && getComputedStyle(n).color===color && getComputedStyle(bar).backgroundColor===color;
    },color,{timeout:7000});
  }
  console.log("Tab return, scroll memory, rapid actions, disabled states, copy scope and download focus passed.");
  await button("오버레이").click();
  await button("내장 오버레이 켜기").click();
  await page.locator(".hudLevels").waitFor();
  await page.locator(".hudOption").first().click();
  const title=page.locator(".hudTitle");
  await title.click();
  await page.locator(".hudGrid button").last().press("Escape");
  await page.waitForFunction(()=>!document.querySelector(".hudGrid") && document.activeElement.matches(".hudTitle"));
  await title.click();
  await page.locator(".hudGrid").getByText("배치",{exact:true}).click();
  await page.locator(".hudFields button").first().waitFor();
  await page.locator(".hudCard").evaluate(el=>el.scrollIntoView({block:"start"}));
  await settle();
  const top=await scrollTop();
  await capture("hud-top");
  await page.locator(".hudFields button").last().focus();
  await settle();
  await page.waitForFunction(()=>Math.abs(document.querySelector(".hudPager").getBoundingClientRect().top)<3);
  assert.ok(await page.evaluate(()=>document.activeElement.getBoundingClientRect().top >= document.querySelector(".hudPager").getBoundingClientRect().bottom));
  assert.ok((await scrollTop())-top>180);
  // Align the last visible block to a whole line for the gallery.
  await page.locator(".hudFields button").last().evaluate(el=>el.scrollIntoView({block:"end"}));
  await settle();
  await capture("hud-bottom");
  const previous=await title.innerText();
  await page.keyboard.press("e");
  await page.waitForFunction(text=>document.querySelector(".hudTitle").innerText!==text,previous);
  await settle();
  const head=await page.locator(".hudPager").boundingBox();
  const first=await page.locator(".hudFields button").first().boundingBox();
  assert.ok(first.y>=head.y+head.height-1 && first.y+first.height<=454);
  console.log("Pinned overlay editor, B return and R1 from deep scroll passed.");
  // Delay the backend until after the picker has unmounted. The game
  // must get focus on first render, unless the user has already moved.
  await button("조합").click();
  await page.locator(".launchToggle").waitFor();
  const delayedChoice=async name=>{
    await page.locator(".dfsr > .stack > button.game").click();
    await page.evaluate(()=>{window.delayStatus=true;window.resumeStatus=null});
    await page.getByText(name,{exact:true}).first().click();
    await page.waitForFunction(()=>!!window.resumeStatus);
    await page.waitForTimeout(180);
    assert.equal(await page.locator(".dfsr > .stack > button.game").count(),0);
  };
  await delayedChoice("귀무자");
  await page.evaluate(()=>window.resumeStatus());
  await page.waitForFunction(()=>document.activeElement.matches(".game") && document.activeElement.innerText.includes("귀무자"));
  await delayedChoice("Stellar Blade™");
  await button("옵티").focus();
  await page.evaluate(()=>window.resumeStatus());
  await toggle.waitFor();
  await settle();
  assert.ok(await button("옵티").evaluate(el=>el===document.activeElement));
  console.log("Delayed game selection and user focus priority passed.");
  await page.evaluate(()=>{window.holdInstall=true;window.testTransfer={phase:"idle",message:"",percent:0,jobs:[]}});
  await button("이클립스").click();
  await page.locator('[data-eclipse-id="3489700"] button').first().click();
  await button("모드 다운로드 및 설치").evaluate(el=>{el.click();el.click()});
  await page.locator(".transferControl").waitFor();
  assert.equal(await page.evaluate(()=>window.installCalls),1);
  assert.equal(await page.locator(".transferPercent").innerText(),"42%");
  await page.locator(".transferControl").click();
  await page.waitForFunction(()=>window.testTransfer.paused);
  await page.waitForFunction(()=>document.querySelector(".transferControl")?.innerText.includes("이어받기"));
  await page.evaluate(()=>window.finishInstall());
  await page.waitForFunction(()=>document.querySelector(".transferPercent")?.innerText==="100%");
  console.log("Foreground install, duplicate prevention, live progress and pause passed.");

  // More must transfer focus to the first appended row, including the
  // final page where More itself disappears.
  await page.evaluate(()=>localStorage.clear());
  await page.reload();
  await button("게임 선택").waitFor();
  await page.evaluate(()=>{
    const list=window.collectionStore.localGamesCollection.allApps;
    for (let n=1;n<=33;n++) list.push({
      appid:5000+n,display_name:"Mock Game "+String(n).padStart(2,"0"),rt_last_played:120-n
    });
  });
  await button("게임 선택").click();
  await button("새로고침").click();
  await page.waitForFunction(()=>document.querySelectorAll("button.game").length===15);
  for (const index of [15,30]) {
    await page.getByRole("button",{name:/더 보기/}).click();
    await page.waitForFunction(i=>document.querySelectorAll("button.game")[i]===document.activeElement,index);
  }
  const remembered=await page.locator("button.game:focus [data-picker-id]").getAttribute("data-picker-id");
  await gear.click();
  await page.locator(".appliedHeading button:enabled").waitFor();
  await gear.click();
  await page.waitForFunction(id=>document.querySelector("button.game:focus [data-picker-id]")?.getAttribute("data-picker-id")===id,remembered);
  assert.equal(await page.locator("button.game").count(),37);
  await page.getByText("Stellar Blade™",{exact:true}).first().click();
  await toggle.waitFor();
  await page.locator(".dfsr > .stack > button.game").click();
  await page.waitForFunction(()=>document.activeElement.matches("button.game.active"));
  assert.equal(await page.locator("button.game").count(),37);
  await page.locator("button.game.active").press("Escape");
  await toggle.waitFor();
  const model=page.locator(".card.main button.line:has(.key)").first();
  const previousModals=await page.evaluate(()=>window.modalCount||0);
  await model.evaluate(el=>{el.click();el.click()});
  await page.getByRole("dialog").waitFor();
  assert.equal(await page.evaluate(()=>window.modalCount),previousModals+1);
  await button("닫기").click();
  await model.click();
  await page.getByRole("dialog").waitFor();
  assert.equal(await page.evaluate(()=>window.modalCount),previousModals+2);
  await button("닫기").click();
  console.log("37 games, final page focus, active row and modal reopening passed.");
  assert.deepEqual(errors,[]);
}
