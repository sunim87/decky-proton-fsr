// Run from the plugin root using node tests/opti-frame.mjs. This exercises
// the full setup checklist without an installation or a live Steam account.
import { build } from "esbuild";
import { chromium } from "playwright-core";
import { existsSync, readFileSync } from "node:fs";
import assert from "node:assert/strict";
const exe = [
  process.env.CHROME_PATH,
  "/usr/bin/chromium",
  "/usr/bin/google-chrome",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
].find((p) => p && existsSync(p));
const app = (
  await build({
    stdin: {
      contents:
        readFileSync("tests/preview.tsx", "utf8") +
        `
w.api = api;
const mockCall = api.callable;
api.callable = method => method === "record_launch_options"
  ? async (_path, value, _appid, expected) => { w.backup = {value, expected}; return {ok:true, recorded:true, value}; }
  : method === "get_game" ? async () => w.recoverableGame
  : method === "preview_config_change" ? async () => ({ok:true, revision:"r1", ini_revision:"ini1", recorded:w.original})
  : method === "uninstall" ? async (_dir,_remove,backup) => { w.retainedBackup = backup; return {ok:true}; }
  : method === "finish_launch_restore" ? async () => { ++w.cleanups; return {ok:true}; }
  : mockCall(method);
w.DFL.ButtonItem = ({children,disabled,onClick}) => <button disabled={disabled} onClick={onClick}>{children}</button>;
const Toggle = w.DFL.ToggleField;
w.DFL.ToggleField = props => <><Toggle {...props}/><div>{props.description}</div></>;
w.DFL.Field = ({children,label,description,onClick}) => <button onClick={onClick}>{label}{description}{children}</button>;
w.hold = () => {
  w.SteamClient.Apps.RegisterForAppDetails = (id, cb) => {
    w.respond = value => cb({strLaunchOptions:value});
    return {unregister(){}};
  };
};
w.hold();
void import("../src/opti/components/SetupChecklist").then(({SetupChecklist}) => {
  const detail = {name:"Game", path:"/games/test", target:"/games/test", install:{installed:false}, writable:true};
  const plan = {available:true, game:"Game", filename:"dxgi.dll", settings:[]};
  w.cleanups = 0;
  w.recoverableGame = {...detail,pending_launch:{target:detail.target,value:"%command% -backup"}};
  w.showRecovery = running => {
    view = <SetupChecklist key="recover" detail={w.recoverableGame} appid="3489700" plan={plan}
      running={running} onChanged={()=>{}}/>;
    render();
  };
  w.showManual = async () => {
    const {InstallPanel} = await import("../src/opti/components/InstallPanel");
    const install = {installed:true, path:detail.target, filename:plan.filename, backed_up:[], extra_proxies:[], managed:true};
    const candidates = [{path:detail.target, relative:".", executables:[], writable:true}];
    view = <InstallPanel detail={{...detail,install,candidates}} appid="3489700" wiki={{plan,loading:false}} onChanged={()=>{}}/>;
    render();
  };
  w.showInstalled = (managed=true) => {
    const install = {installed:true, path:detail.target, filename:plan.filename, revision:"r1", backed_up:[], managed};
    view = <SetupChecklist key={String(managed)} detail={{...detail,install}} appid="3489700" plan={plan} running={false}
      onChanged={()=>{w.changed=true}}/>;
    render();
  };
  view = <SetupChecklist detail={detail} appid="3489700" plan={plan} running={false}/>;
  render();
});
`,
      resolveDir: process.cwd() + "/tests",
      loader: "tsx",
    },
    jsx: "automatic",
    jsxImportSource: "react",
    bundle: true,
    write: false,
    format: "iife",
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [
      {
        name: "decky",
        setup(b) {
          b.onResolve({ filter: /^@decky\// }, ({ path }) => ({ path, namespace: "decky" }));
          b.onLoad({ filter: /.*/, namespace: "decky" }, ({ path }) => ({
            contents: path === "@decky/ui" ? "module.exports=window.DFL;" : "module.exports=window.api;",
          }));
        },
      },
    ],
  })
).outputFiles[0].text;
const browser = await chromium.launch({
  executablePath: exe,
  headless: true,
  args: ["--disable-background-networking"],
});
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(3500);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/*", (r) =>
    new URL(r.request().url()).origin !== "http://localhost"
      ? r.abort()
      : r.fulfill({ contentType: "text/html", body: '<div id="root"></div>' }),
  );
  await page.goto("http://localhost/");
  await page.addScriptTag({ content: app });
  const btn = (name) => page.getByRole("button", { name, exact: true });
  const mako = btn("MAKO"),
    reload = btn("새로고침"),
    install = page.getByRole("button", { name: /^OptiScaler 설치/ });
  const ready = () => page.waitForFunction(() => !!window.respond);
  const finish = (value) =>
    page.evaluate((v) => {
      const cb = window.respond;
      window.respond = null;
      cb(v);
    }, value);
  const locked = async () => {
    await ready();
    await page.locator(".frameChecking").waitFor();
    assert.equal(await page.locator(".frameChecking button:disabled").count(), 3);
    assert.equal(await install.isDisabled(), true);
    assert.equal(await page.locator(".code").innerText(), "Steam 시작 옵션 확인 중…");
    await mako.evaluate((e) => e.click());
    assert.equal(await page.evaluate(() => localStorage.getItem("decky-fsr:v1:42:app:3489700:prefs")), null);
  };
  await locked();
  await finish("%command% -dx12");
  await page.locator(".code").filter({ hasText: "-dx12" }).waitFor();
  assert.ok(await mako.isEnabled());
  assert.ok(await install.isEnabled());
  const toggle = page.getByRole("button", { name: /Steam 시작 옵션 설정/ });
  await toggle.click();
  await toggle.click();
  await locked();
  await finish("~/.lsfg %command%");
  await page.locator(".frameManaged").waitFor();
  await reload.click();
  await locked();
  await finish("~/.lsfg %command%");
  await page.locator(".frameManaged").waitFor();
  assert.match(await page.locator(".code").innerText(), /~\/\.lsfg %command%/);
  assert.ok(await install.isEnabled());
  await page.evaluate(() => delete window.SteamClient.Apps.RegisterForAppDetails);
  await reload.click();
  await page.getByText("Steam 시작 옵션을 확인할 수 없습니다.", { exact: true }).waitFor();
  assert.equal(await mako.count(), 0);
  assert.ok(await install.isDisabled());
  await page.evaluate(() => window.hold());
  await reload.click();
  await locked();
  await finish("");
  await page.locator(".code").filter({ hasText: "SteamDeck=0" }).waitFor();
  assert.ok(await mako.isEnabled());
  assert.ok(await install.isEnabled());
  await page.evaluate(() => (window.delayStatus = true));
  await reload.click();
  await ready();
  await finish("-new");
  await page.waitForFunction(() => !!window.resumeStatus);
  await page.locator(".code").filter({ hasText: "설치 상태 확인 중…" }).waitFor();
  assert.ok(await install.isDisabled());
  assert.equal(await mako.count(), 0);
  await page.evaluate(() => window.resumeStatus());
  await page.locator(".code").filter({ hasText: "-new" }).waitFor();
  await mako.click();
  await page.locator(".code").filter({ hasText: "mako-run" }).waitFor();
  assert.equal(
    await page.evaluate(() => JSON.parse(localStorage.getItem("decky-fsr:v1:42:app:3489700:prefs")).renderer),
    "mako",
  );

  // Manual setup must not apply a command that has never been shown.
  await page.evaluate(async () => {
    window.writes = [];
    window.SteamClient.Apps.SetAppLaunchOptions = (id, value) => window.writes.push(value);
    await window.showManual();
  });
  const apply = btn("시작 옵션 자동 설정");
  await ready();
  assert.ok(await apply.isDisabled());
  await finish("%command% -old");
  await page.getByText("%command% -old", { exact: true }).waitFor();
  await apply.click();
  await ready();
  await finish("~/.lsfg %command% -new");
  await ready();
  await finish("~/.lsfg %command% -new");
  await page.getByText("~/.lsfg %command% -new", { exact: true }).waitFor();
  await page.getByText(/SteamDeck=0 .*~\/\.lsfg %command% -new/).first().waitFor();
  await page.evaluate(async () => {
    delete window.SteamClient.Apps.RegisterForAppDetails;
    window.g_AccountID = 43;
    await window.showManual();
  });
  const retry = btn("시작 옵션 다시 읽기");
  await retry.waitFor();
  assert.equal(await page.getByText(/-new/).count(), 0);
  await page.evaluate(() => window.hold());
  await retry.click();
  await ready();
  assert.ok(await apply.isDisabled());
  const invalid = 'WINEDLLOVERRIDES="missing-value" %command%';
  const conflict = page.getByText(/기존 시작 옵션을 안전하게 병합할 수 없습니다/);
  await finish(invalid);
  await conflict.waitFor();
  await retry.click();
  await ready();
  await finish("%command% -account43");
  await page.getByText("%command% -account43", { exact: true }).waitFor();
  assert.ok(await apply.isEnabled());
  assert.deepEqual(await page.evaluate(() => window.writes), []);

  // The game can start during the final Steam read before backup cleanup.
  await page.evaluate(() => window.showRecovery(false));
  await ready();
  await finish("%command% -existing");
  const keep = btn("현재 옵션 유지");
  await keep.click();
  await ready();
  await finish("%command% -existing");
  await btn("백업만 삭제").click();
  await ready();
  await page.evaluate(() => window.flushSync(() => window.showRecovery(true)));
  await page.evaluate(() => window.flushSync(() => window.showRecovery(false)));
  await finish("%command% -existing");
  await keep.and(page.locator(":enabled")).waitFor();
  assert.equal(await page.evaluate(() => window.cleanups), 0);
  // A fresh confirmation without intervening changes should still work.
  await keep.click();
  await ready();
  await finish("%command% -existing");
  await btn("백업만 삭제").click();
  await ready();
  await finish("%command% -existing");
  await ready();
  await finish("%command% -existing");
  await keep.and(page.locator(":enabled")).waitFor();
  assert.equal(await page.evaluate(() => window.cleanups), 1);

  // The backup is ours even when the original DLL was installed by hand.
  await page.evaluate(() => {
    window.original = "~/.lsfg %command% -keep";
    window.now = 'WINEDLLOVERRIDES="dxgi=n,b" ' + window.original;
    window.cleanups = 0;
    window.SteamClient.Apps.RegisterForAppDetails = (_id, cb) => {
      cb({strLaunchOptions:window.now});
      return {unregister(){}};
    };
    window.SteamClient.Apps.SetAppLaunchOptions = () => false;
    window.showInstalled(false);
  });
  const removeExternal = async () => {
    await btn("제거").click();
    await page.getByRole("dialog").getByRole("button", {name:"제거",exact:true}).click();
    await page.waitForFunction(() => window.changed, null, {timeout:7000});
  };
  await removeExternal();
  assert.deepEqual(await page.evaluate(() => [window.retainedBackup, window.cleanups]), ["~/.lsfg %command% -keep", 0]);
  await page.evaluate(() => {
    window.changed = false;
    window.SteamClient.Apps.SetAppLaunchOptions = (_id,value) => {window.now=value};
  });
  await removeExternal();
  assert.deepEqual(await page.evaluate(() => [window.now, window.retainedBackup, window.cleanups]),
    ["~/.lsfg %command% -keep", "~/.lsfg %command% -keep", 1]);

  // Legacy installs have no layer record to catch a stale toggle. A changed
  // command must refresh only, in either direction.
  const original = 'SteamDeck=0 WINEDLLOVERRIDES="dxgi=n,b" %command% -dx12';
  const external = 'SteamDeck=0 WINEDLLOVERRIDES="dxgi=n,b;d3d11=n,b" %command% -another';
  await page.evaluate(() => {
    window.hold();
    window.SteamClient.Apps.SetAppLaunchOptions = (id, value) => window.writes.push(value);
    window.g_AccountID = 42;
    window.showInstalled();
  });
  await ready();
  await finish(invalid);
  await conflict.waitFor();
  assert.equal(await page.getByRole("button", { name: /시작 옵션 미설정/ }).count(), 0);
  await page.getByRole("button", { name: /Steam 시작 옵션.*다시 확인/ }).click();
  await ready();
  await finish(original);
  const toggleInstalled = page.getByRole("button", { name: /시작 옵션 설정 완료/ });
  await toggleInstalled.click();
  await ready();
  await finish(external);
  await ready();
  await finish(external);
  await toggleInstalled.waitFor();
  assert.deepEqual(await page.evaluate(() => window.writes), []);
  await toggleInstalled.click();
  await ready();
  await finish("%command% -dx12");
  await ready();
  await finish("%command% -dx12");
  const toggleMissing = page.getByRole("button", { name: /시작 옵션 미설정/ });
  // A Steam properties edit can arrive after the toggle check, during backup.
  await toggleMissing.click();
  await ready();
  await finish("%command% -dx12");
  await ready();
  assert.deepEqual(await page.evaluate(() => window.backup), {
    value:"%command% -dx12", expected:{filename:"dxgi.dll", revision:"r1"},
  });
  await finish("~/.lsfg %command% -changed-during-backup");
  await ready();
  await finish("~/.lsfg %command% -changed-during-backup");
  await page.getByText(/SteamDeck=0 .*~\/\.lsfg %command% -changed-during-backup/).first().waitFor();
  assert.deepEqual(await page.evaluate(() => window.writes), []);
  await toggleMissing.click();
  await ready();
  await finish(external);
  await ready();
  await finish(external);
  await toggleInstalled.waitFor();
  assert.deepEqual(await page.evaluate(() => window.writes), []);

  // With an unchanged command, only dxgi should be removed.
  await toggleInstalled.click();
  await ready();
  await finish(external);
  await ready();
  await finish(external);
  await page.waitForFunction(() => window.writes.length > 0);
  assert.deepEqual(await page.evaluate(() => window.writes), [
    'SteamDeck=0 WINEDLLOVERRIDES="d3d11=n,b" %command% -another',
  ]);
  assert.deepEqual(errors, []);
  console.log(
    "Opti launch reads, re-enabled step, delayed Steam and status, external wrapper, failed read, retry, MAKO choice, manual preview, account switch, merge conflicts, backup races, recovery and stale override removal passed.",
  );
} finally {
  await browser.close();
}
