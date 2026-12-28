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
  w.showInstalled = () => {
    const install = {installed:true, path:detail.target, filename:plan.filename, backed_up:[], managed:true};
    view = <SetupChecklist key="installed" detail={{...detail,install}} appid="3489700" plan={plan} running={false}/>;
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
    install = page.getByRole("button", { name: /OptiScaler 설치/ });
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

  // Legacy installs have no layer record to catch a stale toggle. A changed
  // command must refresh only, in either direction.
  const original = 'SteamDeck=0 WINEDLLOVERRIDES="dxgi=n,b" %command% -dx12';
  const external = 'SteamDeck=0 WINEDLLOVERRIDES="dxgi=n,b;d3d11=n,b" %command% -another';
  await page.evaluate(() => {
    window.writes = [];
    window.SteamClient.Apps.SetAppLaunchOptions = (id, value) => window.writes.push(value);
    window.showInstalled();
  });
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
    "Opti launch reads, re-enabled step, delayed Steam and status, external wrapper, failed read, retry, MAKO choice and stale override removal passed.",
  );
} finally {
  await browser.close();
}
