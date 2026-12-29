import assert from "node:assert/strict";

// Unmount the actual production panel, leaving the plugin and Steam running.
export async function verifyComboClose(page, errors) {
  page.setDefaultTimeout(8000);
  await page.addInitScript(() => localStorage.clear());
  const id = 3489700;
  const undo = "decky-fsr:v1:42:app:" + id + ":undo";
  const button = name => page.getByRole("button", {name, exact:typeof name === "string"});
  const click = name => button(name).click();
  const hide = () => page.evaluate(() => window.hidePanel(true));
  const show = () => page.evaluate(() => window.hidePanel(false));
  const resume = () => page.evaluate(() => window.resumeStatus());
  const state = () => page.evaluate(([id, key]) => ({
    calls: window.saveCalls, value: window.options[id], backup: JSON.parse(localStorage.getItem(key))
  }), [id, undo]);
  async function setup() {
    await page.goto("http://localhost/");
    await button("게임 선택").waitFor();
    await page.evaluate(() => {
      window.statusMock.state = "installed";
      window.saveCalls = [];
      const api = window.SteamClient.Apps, setter = api.SetAppLaunchOptions;
      api.SetAppLaunchOptions = (id, value) => {
        window.saveCalls.push([id,value]);
        return setter(id,value);
      };
    });
    await click("게임 선택");
    await click(/Stellar Blade/);
    await click("기존 옵션 포함");
    const target = await page.locator(".launchPreview .code").textContent();
    assert.match(target,/PROTON_FSR4_MODEL=int8_lite/);
    assert.match(target,/%command% -dx12$/);
    return {target, before:(await state()).value};
  }
  async function holdApply() {
    await click("게임에 적용");
    await page.evaluate(() => {window.delayStatus=true; window.resumeStatus=null;});
    await click("적용");
    await page.waitForFunction(() => !!window.resumeStatus);
    await hide();
  }

  async function managedRestore(disconnect) {
    const values = await setup();
    await page.evaluate(([id,key,{before,target},disconnect]) => {
      window.options[id]=target;
      localStorage.setItem(key,JSON.stringify({name:"Stellar Blade™",before,after:target,pending:false}));
      const apps=window.SteamClient.Apps, set=apps.SetAppLaunchOptions;
      apps.SetAppLaunchOptions=disconnect
        ? (...args)=>{set(...args);throw Error("Disconnected after restore");}
        : (...args)=>new Promise(resolve=>{window.finishRecovery=()=>{set(...args);resolve(true)};});
    },[id,undo,values,disconnect]);
    await click("관리");
    await click(/Stellar Blade/);
    await click("시작 옵션 원상 복구");
    await click("복구 실행");
    return values;
  }
  // The stored Opti wrapper can become incompatible with a newly enabled
  // automatic LSFG profile. Both restore paths must keep the original backup.
  for (const fromManage of [false, true]) {
    await setup();
    await page.evaluate(([id,key]) => {
      const args = " -dx12" + " -testoption".repeat(43);
      const before = "/home/deck/.local/bin/mako-run %command%" + args;
      const after = "PROTON_FSR4_UPGRADE=1 %command%" + args;
      localStorage.setItem(key,JSON.stringify({name:"Stellar Blade™",before,after}));
      window.options[id] = after;
      window.lsfgConfig = { profile:[{active_in:[String(id)]}] };
    },[id,undo]);
    if (fromManage) {
      await click("관리");
      await click(/Stellar Blade/);
      await page.locator(".recoveryToggle").click();
      const section = page.locator(".launchPreview .code").first();
      await section.press("ArrowDown");
      assert.ok(await section.evaluate(n=>n.scrollTop>0 && n.clientHeight<=196));
      await section.press("Escape");
      assert.equal(await page.locator(".recoveryToggle").getAttribute("aria-expanded"),"false");
      assert.equal(await page.locator(".recoveryToggle:focus").count(),1);
    } else {
      await click("시작 옵션 다시 읽기");
      await page.locator(".frameManaged").waitFor();
      await page.locator(".fsrSettings .title").click();
    }
    const restore = fromManage ? button("시작 옵션 원상 복구") : page.locator(".comboRemove");
    await page.getByText(/복원하면 MAKO/).first().waitFor();
    if (!fromManage) {
      assert.equal(await page.locator(".launchIssues").count(),0);
      assert.equal(await page.locator(".launchCard [role=alert]").filter({hasText:"복원하면 MAKO"}).count(),1);
      assert.match(await page.locator(".frameManaged").innerText(),/LSFG-VK 자동 등록/);
    }
    assert.ok(await restore.isDisabled());
    await page.evaluate(()=>{window.lsfgConfig={profile:[]};window.delayStatus=true;window.resumeStatus=null;});
    await page.locator(fromManage ? ".appliedHeading button" : ".launchRead").click();
    await page.waitForFunction(()=>!!window.resumeStatus);
    if (fromManage) {
      assert.equal(await page.locator(".recoveryToggle").count(),1);
      assert.ok(await restore.isDisabled());
    }
    await resume();
    await restore.click();
    await page.evaluate(id=>{window.lsfgConfig={profile:[{active_in:[String(id)]}]};window.testToasts=[];},id);
    await page.getByRole("dialog").getByRole("button",{name:fromManage ? "복구 실행" : "조합 해제"}).click();
    await page.waitForFunction(()=>window.testToasts.some(s=>s.includes("복원하면 MAKO")));
    assert.deepEqual((await state()).calls,[]);
    assert.match((await state()).backup.before,/mako-run/);
  }
  console.log("Management scroll and refresh, Combo and Management blocked restores before and after confirmation.");
  await setup();
  await page.evaluate(([id,key])=>{
    const before="PROTON_FSR4_UPGRADE="+window.statusMock.path+" %command%";
    const after="PROTON_FSR4_UPGRADE=1 %command%";
    localStorage.setItem(key,JSON.stringify({name:"Stellar Blade™",before,after}));
    window.options[id]=after;
  },[id,undo]);
  await click("관리");
  await click("공용 DLL 관리");
  await click("공용 DLL 삭제");
  await page.getByRole("dialog").getByText(/백업에만 사용.*Stellar Blade/).waitFor();
  await click("DLL 삭제");
  await click(/Stellar Blade/);
  await page.getByText(/백업에 필요한 공용 DLL/).waitFor();
  assert.ok(await button("시작 옵션 원상 복구").isDisabled());
  assert.equal((await state()).calls.length,0);
  await click("공용 DLL 설치");
  await click(/Stellar Blade/);
  await click("시작 옵션 원상 복구");
  await page.evaluate(()=>{window.statusMock.state="missing";window.testToasts=[];});
  await click("복구 실행");
  await page.waitForFunction(()=>window.testToasts.some(s=>s.includes("백업에 필요한 공용 DLL")));
  assert.equal((await state()).calls.length,0);
  assert.ok((await state()).backup);
  console.log("Backups depending on a shared DLL survive removal and a second disappearance after confirmation.");
  // A restore started from Management must survive switching straight to Combo.
  const managed = await managedRestore(false);
  await page.waitForFunction(()=>!!window.finishRecovery);
  await click("조합");
  await page.waitForFunction(()=>document.querySelector(".launchRead:enabled") ||
    document.querySelector(".launchCard [role=status]"));
  await page.evaluate(()=>window.finishRecovery());
  await page.waitForFunction(key=>!localStorage.getItem(key),undo);
  assert.deepEqual((await state()).calls,[[id,managed.before]]);
  await page.locator(".launchRead:enabled").waitFor();
  assert.equal(await button("적용됨").count(),0,"Combo still shows the pre-restore Steam value");
  assert.equal(await button(/원래 시작 옵션 복원/).count(),0);
  console.log("Switching tabs during a management restore waits for Steam before showing Combo.");

  // Management's explicit refresh must also settle a lost reply without a second write.
  const disconnected = await managedRestore(true);
  await page.getByText(/적용 이후 옵션이 변경/).waitFor();
  await page.evaluate(id=>{
    window.diskOnly=window.options[id];
    window.liveDetails=window.SteamClient.Apps.RegisterForAppDetails;
    delete window.SteamClient.Apps.RegisterForAppDetails;
  },id);
  await page.locator(".appliedHeading button:enabled").click();
  await page.getByRole("status").filter({hasText:/Steam에서 시작 옵션을 확인할 수 없습니다/}).waitFor();
  assert.equal((await state()).backup.before,disconnected.before);
  await page.evaluate(()=>{window.SteamClient.Apps.RegisterForAppDetails=window.liveDetails;});
  await page.locator(".appliedHeading button:enabled").click();
  await page.waitForFunction(key=>!localStorage.getItem(key),undo);
  await page.locator(".appliedHeading button:enabled").waitFor();
  assert.equal(await button("시작 옵션 원상 복구").count(),0);
  await click("조합");
  await page.locator(".launchRead:enabled").waitFor();
  assert.equal(await page.getByRole("alert").count(),0);
  assert.deepEqual((await state()).calls,[[id,disconnected.before]]);
  console.log("An explicit management refresh settles a disconnected restore without sending it twice.");

  // A plugin reload keeps the pending restore but loses its in-memory error.
  await page.goto("http://localhost/");
  await button("게임 선택").waitFor();
  const shortcut = 2147483751, savedKey = "decky-fsr:v1:42:shortcut:"+shortcut+":undo";
  await page.evaluate(([id,key])=>{
    const undo={name:"비 Steam 게임",before:"--game",after:"mako-run %command% --game",pending:false};
    localStorage.setItem(key,JSON.stringify(undo));
    localStorage.setItem("decky-fsr:layers:1:42:"+id+":saving",JSON.stringify({
      raw:null,undo,combo:true,next:{base:undo.before,skipFrame:false}
    }));
    const apps=window.SteamClient.Apps;
    apps.RegisterForAppDetails=(_,cb)=>cb({strShortcutLaunchOptions:undo.before,strShortcutExe:"flatpak"});
    window.shortcutWrites=0;
    apps.SetShortcutLaunchOptions=()=>{window.shortcutWrites++;};
  },[shortcut,savedKey]);
  await click("관리");
  await click(/비 Steam 게임/);
  await page.getByText(/적용 이후 옵션이 변경/).waitFor();
  await page.locator(".appliedHeading button:enabled").click();
  await page.waitForFunction(key=>!localStorage.getItem(key),savedKey);
  await page.locator(".appliedHeading button:enabled").waitFor();
  assert.equal(await page.evaluate(()=>window.shortcutWrites),0);
  assert.equal(await page.getByText(/Steam에서 시작 옵션을 확인할 수 없습니다/).count(),0);
  console.log("A restored shortcut with a separate launcher is verified after plugin reload, without a write.");

  await setup();
  await page.evaluate(() => { window.options[3489700] = "~/.lsfg %command% -dx12"; });
  await click("시작 옵션 다시 읽기");
  await page.locator(".frameManaged").waitFor();
  await hide();
  await page.evaluate(() => {
    const api = window.SteamClient.Apps;
    window.restoreReader = api.RegisterForAppDetails;
    delete api.RegisterForAppDetails;
    window.diskOnly = "-stale";
  });
  await show();
  await page.locator(".launchRead:enabled").waitFor();
  assert.ok(await page.locator(".launchCopy").isDisabled(), "a remount must not lose known external wrappers");
  assert.ok(await page.locator(".launchDock .primary").isDisabled());
  await page.evaluate(() => {
    window.SteamClient.Apps.RegisterForAppDetails = window.restoreReader;
    delete window.diskOnly;
  });
  await click("시작 옵션 다시 읽기");
  await page.locator(".frameManaged").waitFor();
  await page.locator(".launchCopy:enabled").click();
  await button("복사됨").waitFor();
  assert.match(await page.evaluate(() => window.copied), /~\/.lsfg %command% -dx12$/);
  console.log("An external wrapper stays protected across remount and cached-only fallback.");

  await setup();
  await click("MAKO");
  await holdApply();
  await page.evaluate(() => {window.lsfgConfig = {profile:[{active_in:["3489700"]}]};});
  await show();
  await button(/Stellar Blade/).waitFor();
  await resume();
  await page.getByRole("alert").filter({hasText:/LSFG-VK 자동 적용 설정이 바뀌었습니다/}).waitFor();
  assert.deepEqual((await state()).calls, []);
  assert.equal((await state()).backup, null);
  console.log("A newer profile on remount supersedes a delayed MAKO check without a write.");

  const {target,before} = await setup();
  await holdApply();
  await show();
  // The new panel has already issued its own status read when this row appears.
  await button(/Stellar Blade/).waitFor();
  assert.deepEqual((await state()).calls, []);
  await resume();
  await page.waitForFunction(() => window.saveCalls.length || document.querySelector(".launchRead:enabled"));
  assert.deepEqual((await state()).calls, [[id,target]], "remount during profile check must not cancel the write");
  await button("적용됨").waitFor();
  assert.deepEqual(await state(), {calls:[[id,target]], value:target,
    backup:{name:"Stellar Blade™",before,after:target,pending:false}});
  console.log("Confirmed combo survives immediate close and remount during profile check.");

  // The undo request can also outlive the panel, even if Steam delays the setter.
  await click(/원래 시작 옵션 복원/);
  await page.evaluate(() => {
    const apps = window.SteamClient.Apps, set = apps.SetAppLaunchOptions;
    apps.SetAppLaunchOptions = (...args) => new Promise(resolve => {
      window.finishUndo = () => { set(...args); resolve(true); };
    });
  });
  await click("복원");
  await hide();
  await page.waitForFunction(() => !!window.finishUndo);
  await show();
  const saving = page.getByRole("status").filter({hasText:/Steam 시작 옵션 저장 확인 중/});
  await saving.waitFor();
  await page.evaluate(() => window.finishUndo());
  await page.waitForFunction(key => !localStorage.getItem(key), undo);
  await page.locator(".launchDock .primary:enabled").waitFor();
  assert.deepEqual(await state(), {calls:[[id,target],[id,before]], value:before, backup:null});
  console.log("Delayed restore survives closing before the Steam reply.");

  await setup();
  await click("게임에 적용");
  await click("적용");
  await button("적용됨").waitFor();
  await click(/원래 시작 옵션 복원/);
  await page.evaluate(() => {
    const apps = window.SteamClient.Apps, set = apps.SetAppLaunchOptions;
    apps.SetAppLaunchOptions = (...args) => {
      set(...args);
      throw Error("Disconnected after sending");
    };
  });
  await click("복원");
  await hide();
  await show();
  await page.getByRole("alert").filter({hasText:/Disconnected/}).waitFor();
  await page.locator(".launchRead:enabled").waitFor();
  assert.equal((await state()).backup.before,before);
  await click("시작 옵션 다시 읽기");
  await page.getByRole("alert").waitFor({state:"detached"});
  assert.deepEqual(await state(), {calls:[[id,target],[id,before]], value:before, backup:null});
  console.log("A disconnected restore keeps undo until a stable reread and never resends.");

  await setup();
  await holdApply();
  await resume();
  await page.waitForFunction(key => JSON.parse(localStorage.getItem(key))?.pending === false, undo);
  assert.equal(await page.locator(".panel").count(), 0);
  await show();
  await button("적용됨").waitFor();
  assert.deepEqual((await state()).calls, [[id,target]]);
  console.log("Save and verification finish with the panel closed.");

  // A transient success notification can be followed by a rollback. The
  // detached panel must not confirm that write or retry it on the next mount.
  await setup();
  await page.evaluate(() => {
    const apps = window.SteamClient.Apps, set = apps.SetAppLaunchOptions;
    apps.SetAppLaunchOptions = (id, value) => {
      const old = window.options[id];
      set(id, value);
      setTimeout(() => {window.options[id] = old;}, 450);
    };
  });
  await holdApply();
  await resume();
  await page.waitForFunction(() => window.saveCalls.length === 1);
  await show();
  await saving.waitFor();
  await hide();
  await show();
  await page.getByRole("alert").filter({hasText:/원래 값으로 돌아갔습니다/}).waitFor();
  assert.match(await page.getByRole("alert").innerText(), /Steam 게임 속성 → 일반/);
  const reverted = await state();
  assert.equal(reverted.value, before);
  assert.equal(reverted.backup.pending, true);
  assert.deepEqual(reverted.calls, [[id,target]]);
  assert.equal(await button("적용됨").count(), 0);
  console.log("A Steam rollback is reported after two remounts, without retrying the setter.");

  // A running game can change while the previous save is in flight.
  await setup();
  await holdApply();
  await page.evaluate(() => {window.overlayRouter.MainRunningApp = {appid:2638890};});
  await show();
  await button(/귀무자/).waitFor();
  await resume();
  await page.waitForFunction(key => JSON.parse(localStorage.getItem(key))?.pending === false, undo);
  assert.deepEqual((await state()).calls, [[id,target]]);
  assert.equal(await page.evaluate(() => window.options[2638890]), "-windowed");
  assert.equal(await button(/귀무자/).count(), 1);
  console.log("Reopening on another game never redirects the confirmed write.");

  // Save a second game before the first game's cached subscription expires.
  await click("게임에 적용");
  await click("적용");
  await button("적용됨").waitFor();
  await hide();
  await page.evaluate(([id, old]) => {
    window.overlayRouter.MainRunningApp = {appid: id};
    const apps = window.SteamClient.Apps, read = apps.RegisterForAppDetails;
    window.reads = 0;
    apps.RegisterForAppDetails = (app, cb) => {
      if (app === id && ++window.reads === 1) {
        cb({strLaunchOptions:old});
        return {unregister() {}};
      }
      return read(app,cb);
    };
  }, [id,before]);
  await show();
  await button("적용됨").waitFor();
  assert.ok(await page.evaluate(() => window.reads >= 2));
  assert.deepEqual((await state()).calls.map(c=>c[0]), [id,2638890]);
  console.log("Two recently saved games each tolerate a stale first Steam notification.");

  await setup();
  await holdApply();
  await show();
  await button(/Stellar Blade/).waitFor();
  await click("관리");
  await click("공용 DLL 관리");
  await click("공용 DLL 삭제");
  await page.getByText("이미 변경 중입니다.",{exact:true}).first().waitFor();
  assert.equal(await button("DLL 삭제").count(), 0);
  await resume();
  await page.waitForFunction(key => JSON.parse(localStorage.getItem(key))?.pending === false, undo);
  assert.equal(await page.evaluate(() => window.statusMock.state), "installed");
  await page.locator(`[data-recovery-id="${id}"]`).waitFor();
  console.log("A remounted management panel blocks DLL removal and lists the newly saved game.");

  await setup();
  await click("게임에 적용");
  await hide();
  await show();
  await page.locator(".launchRead:enabled").waitFor();
  await click("적용");
  await button("적용됨").waitFor();
  assert.deepEqual((await state()).calls, [[id,target]]);
  console.log("A surviving confirmation for the same selection updates the new panel.");

  await setup();
  await click("게임에 적용");
  await hide();
  await page.evaluate(() => {window.overlayRouter.MainRunningApp = {appid:2638890};});
  await show();
  await button(/귀무자/).waitFor();
  await click("적용");
  await page.locator(".launchRead:enabled").waitFor();
  assert.deepEqual((await state()).calls, []);
  console.log("A surviving confirmation for a different game remains invalid.");

  await setup();
  await holdApply();
  await page.evaluate(() => {window.options[3489700] = "-manual";});
  await show();
  await saving.waitFor();
  await resume();
  await page.getByRole("alert").filter({hasText:/시작 옵션이 바뀌었습니다/}).waitFor();
  assert.doesNotMatch(await page.getByRole("alert").innerText(), /Steam 게임 속성 → 일반|직접 붙여/);
  assert.deepEqual(await state(), {calls:[], value:"-manual", backup:null});
  await click("시작 옵션 다시 읽기");
  await page.getByRole("alert").waitFor({state:"detached"});
  console.log("An external edit is retained, the failed save is visible on reopen.");

  await setup();
  await holdApply();
  await page.evaluate(() => {window.testToasts = []; window.g_AccountID = 43;});
  await resume();
  await show();
  await button("게임 선택").waitFor();
  assert.deepEqual(await state(), {calls:[], value:before, backup:null});
  assert.equal(await page.getByRole("alert").count(), 0);
  assert.deepEqual(await page.evaluate(() => window.testToasts), []);
  console.log("Switching account prevents writes and keeps messages isolated.");

  await setup();
  await click("게임에 적용");
  await page.evaluate(() => {window.lsfgConfig = {profile:[{active_in:["3489700"]}]};});
  await click("적용");
  await hide();
  await show();
  await page.getByRole("alert").filter({hasText:/LSFG-VK 자동 적용 설정이 바뀌었습니다/}).waitFor();
  assert.deepEqual(await state(), {calls:[], value:before, backup:null});
  console.log("LSFG automatic-profile changes still cancel the pending apply.");

  await setup();
  await holdApply();
  await page.evaluate(key => localStorage.setItem(key, JSON.stringify({
    name:"Stellar Blade™", before:"-old", after:"-other", pending:false
  })), undo);
  await resume();
  await show();
  await page.getByRole("alert").filter({hasText:/백업이 바뀌었습니다/}).waitFor();
  assert.doesNotMatch(await page.getByRole("alert").innerText(), /Steam 게임 속성 → 일반|직접 붙여/);
  assert.deepEqual((await state()).calls, []);
  assert.equal((await state()).backup.before, "-old");
  console.log("Replacing the backup after confirmation prevents an outdated save.");

  await setup();
  await page.evaluate(() => {
    window.SteamClient.Apps.SetAppLaunchOptions = () => false;
  });
  await holdApply();
  await resume();
  await show();
  await page.getByRole("alert").filter({hasText:/변경을 거절/}).waitFor();
  assert.doesNotMatch(await page.getByRole("alert").innerText(), /Steam 게임 속성 → 일반|직접 붙여/);
  assert.equal((await state()).backup, null);
  assert.equal((await state()).value, before);
  console.log("Definitive refusal rolls back without recommending a manual overwrite.");

  await setup();
  await click("게임에 적용");
  await hide();
  await click("취소");
  await show();
  await page.locator(".launchDock .primary:enabled").waitFor();
  assert.deepEqual(await state(), {calls:[], value:before, backup:null});
  assert.deepEqual(errors, []);
  console.log("Closing without confirming never applies launch options.");

  // Removing only the combo must preserve the exact external wrapper, DLL and game arguments.
  for (const renderer of ["~/.lsfg", "/home/deck/.local/bin/mako-run"]) {
    await setup();
    const base = 'WINEDLLOVERRIDES="dxgi=n,b" ' + renderer + ' %command% -dx12';
    await page.evaluate(s=>window.options[3489700]=s,base);
    await click("시작 옵션 다시 읽기");
    await page.locator(".frameManaged").waitFor();
    await click("게임에 적용");
    const modal=page.getByRole("dialog");
    assert.match(await modal.locator(".added").innerText(),/FSR 4/);
    assert.match(await modal.locator(".kept").innerText(),renderer==="~/.lsfg" ? /LSFG-VK/ : /MAKO/);
    await click("적용");
    await button(/원래 시작 옵션 복원/).waitFor();
    await page.locator(".fsrSettings .title").click();
    await page.locator(".comboRemove").click();
    assert.match(await modal.locator(".removed").innerText(),/FSR 4/);
    await modal.getByRole("button",{name:"취소"}).click();
    assert.match((await state()).value,/PROTON_FSR4/);
    await page.locator(".comboRemove").click();
    await modal.getByRole("button",{name:"조합 해제"}).click();
    await hide(); await show();
    await page.locator(".frameManaged").waitFor();
    const result=await state();
    assert.equal(result.value,base);
    assert.equal(result.backup,null);
    assert.equal(result.calls.length,2);
  }
  console.log("Remove combo keeps MAKO / LSFG-VK and Wine overrides after closing the panel.");
  await setup();
  await click("버전 표시");
  const key="decky-fsr:v1:42:app:3489700:prefs";
  const saved=()=>page.evaluate(k=>JSON.parse(localStorage.getItem(k)),key);
  assert.equal((await saved()).hud,true);
  await page.locator("button.game").first().click();
  await click("게임 선택 없이 조합");
  await click("이 조합 가져가기");
  await click(/Stellar Blade/);
  await click("취소");
  assert.equal((await saved()).hud,true);
  await click(/Stellar Blade/);
  await click("이 조합 사용");
  await button("게임에 적용").waitFor();
  assert.equal((await saved()).hud,false);
  assert.deepEqual((await state()).calls,[]);
  assert.deepEqual(errors,[]);
  console.log("Replacing saved preferences requires explicit approval and never writes Steam.");
}
