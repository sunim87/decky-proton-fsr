import assert from "node:assert/strict";

// Run with npm run preview -- --old-downloads. The mock has no installed games.
export async function verifyOldDownloads(page, errors) {
  await page.goto("http://localhost/");
  await page.locator(".launchToggle").waitFor();
  await page.evaluate(()=>{
    window.mockEclipseGames=[];
    window.oldDownloads=[
      {revision:"old",name:"a".repeat(64)+".ready",reason:"old",size:2*1024**3},
      {revision:"unused",name:"Stellar Blade",version:"1.2",reason:"uninstalled",size:512*1024**2},
    ];
  });
  await page.getByRole("button",{name:"이클립스",exact:true}).click();
  const panel=page.locator(".oldDownloads");
  const toggle=panel.locator(".oldToggle:enabled");
  const refresh=panel.locator(".oldRefresh");
  const files=panel.locator(".oldFile");
  const modal=page.getByRole("dialog");
  const accept=modal.getByText("다운로드 파일만 삭제",{exact:true});
  await toggle.waitFor();
  assert.equal(await page.evaluate(()=>window.oldReads||0),0);
  await toggle.click();
  await panel.getByText("2.50 GiB").waitFor();
  assert.equal(await files.count(),2);
  assert.match(await files.last().innerText(),/Stellar Blade · 1\.2/);
  assert.ok(await files.first().evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await files.first().press("Escape");
  await page.waitForFunction(()=>document.activeElement?.matches('.oldToggle[aria-expanded=false]'));
  await page.evaluate(()=>window.loseOldRead=true);
  await toggle.click();
  await panel.getByText(/다운로드 목록을 읽지/).waitFor();
  assert.equal(await files.count(),0);
  await page.evaluate(()=>{window.loseOldRead=false;window.oldBusy=true;});
  await refresh.click();
  await panel.getByText(/다운로드 또는 설치 중/).waitFor();
  assert.equal(await files.count(),0);
  await page.evaluate(()=>window.oldBusy=false);
  await refresh.click();
  await files.first().evaluate(el=>{el.focus();el.click();el.click();});
  await page.waitForFunction(()=>document.activeElement?.matches('.modal button:first-child'));
  assert.equal(await page.evaluate(()=>window.modalCount),1);
  assert.match(await modal.innerText(),/\.ready/);
  assert.match(await modal.innerText(),/2\.00 GiB/);
  assert.match(await modal.innerText(),/복구 백업/);
  await page.keyboard.press("Enter");
  await modal.waitFor({state:"hidden"});
  assert.equal(await page.evaluate(()=>window.oldDeletes?.length||0),0);

  // A background download started after the inventory was shown.
  await files.first().click();
  await accept.waitFor();
  await page.evaluate(()=>window.testTransfer={phase:"idle",message:"",percent:0,appid:null,
    jobs:[{appid:"3489700",token:"active",phase:"download",message:"모드 다운로드",percent:20}]});
  await modal.waitFor({state:"hidden"});
  await page.waitForFunction(()=>document.activeElement?.matches('.oldRefresh'));
  assert.equal(await files.first().getAttribute("aria-disabled"),"true");
  await files.first().evaluate(el=>{el.focus();el.click();});
  assert.equal(await modal.count(),0);
  await page.evaluate(()=>window.testTransfer.jobs=[]);
  await panel.locator(".oldFile[aria-disabled=false]").first().waitFor();
  assert.ok(await files.first().evaluate(el=>el===document.activeElement));

  await files.first().click();
  await page.evaluate(()=>window.oldDownloads[0].revision="changed");
  await accept.click();
  await panel.getByText(/파일이 변경되었습니다/).waitFor();
  assert.equal(await files.count(),2);
  await page.evaluate(()=>window.loseOldReply=true);
  await files.first().click();
  await accept.click();
  await panel.getByText(/삭제 결과를 확인하지 못했습니다/).waitFor();
  assert.equal(await files.count(),1);
  assert.deepEqual(await page.evaluate(()=>window.oldDeletes),["old","changed"]);
  assert.ok(await refresh.evaluate(el=>el===document.activeElement));
  await page.evaluate(()=>{window.loseOldReply=false;window.loseOldRead=true;});
  await files.first().click();
  await accept.click();
  await panel.getByText("다운로드 파일을 삭제했습니다.").waitFor();
  await panel.getByRole("alert").waitFor();
  assert.equal(await files.count(),0);
  await page.evaluate(()=>window.loseOldRead=false);
  await refresh.click();
  await panel.getByText("정리할 다운로드가 없습니다.").waitFor();
  assert.deepEqual(await page.evaluate(()=>window.oldDeletes),["old","changed","unused"]);
  await page.evaluate(()=>window.oldDownloads=[{revision:"other",name:"Different game",reason:"old",size:2048}]);
  await refresh.click();
  await files.first().click();
  await accept.evaluate(el=>{window.g_AccountID=43;el.click();});
  assert.equal(await page.evaluate(()=>window.oldDeletes.length),3);
  await page.setViewportSize({width:280,height:720});
  for(const lang of ["en","ja","zh-cn","zh-tw","ko"]){
    await page.evaluate(lang=>localStorage.setItem("decky-proton-fsr:language:1",lang),lang);
    await page.reload();
    await page.locator(".launchToggle").waitFor();
    await page.evaluate(()=>window.oldDownloads=[
      {revision:"old",name:"b".repeat(64)+".ready",reason:"old",size:1000000},
      {revision:"unused",name:"Stellar Blade",version:"1.2",reason:"uninstalled",size:2000000},
    ]);
    await page.locator(`.dfsr[lang="${lang}"] > .tabs button`).nth(2).click();
    await toggle.click();
    await files.first().click();
    await modal.waitFor();
    for(const surface of [panel,modal]){
      assert.ok(await surface.evaluate(el=>el.scrollWidth<=el.clientWidth+1),lang);
      if(lang!=="ko") assert.doesNotMatch(await surface.innerText(),/[가-힣]/,lang);
    }
  }
  assert.deepEqual(errors,[]);
  console.log("Old downloads: on demand, busy state, focus, cancellation, stale files, lost replies, account switch, 5 languages at 280px.");
}
