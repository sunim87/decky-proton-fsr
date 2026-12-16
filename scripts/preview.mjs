import { build } from "esbuild";
import { readFileSync, existsSync, mkdirSync } from "node:fs";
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
input{background:#0d1b28;color:white;border:none;border-radius:6px;padding:11px}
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
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/*", (route) => {
    const u = new URL(route.request().url());
    if (u.origin !== "http://localhost") return route.abort();
    return route.fulfill(
      u.pathname === "/mock.js"
        ? { body: bundle, contentType: "application/javascript" }
        : u.pathname === "/plugin.js"
          ? { body: readFileSync("dist/index.js"), contentType: "application/javascript" }
          : { body: html, contentType: "text/html" },
    );
  });
  page.setDefaultTimeout(4500);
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
    for (const mode of ["MAKO", "LSFG"]) assert.ok(await btn(mode).isDisabled(), mode);
    assert.ok(await btn("추가 안 함").evaluate((el) => el.classList.contains("active")));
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
  await shot("start");
  assert.equal(await page.locator("header").textContent(), `${pluginName} v${version}`);
  await page.evaluate(() => (window.failDownload = true));
  await click(/DLL 설치/);
  await page.getByText("다운로드 실패").waitFor();
  await page.evaluate(() => (window.failDownload = false));
  await click(/DLL 설치/);
  await click("LSFG");
  await page
    .getByText(/게임 프로필을 확인할 수 없습니다/)
    .first()
    .waitFor();
  await click("MAKO");
  await click(/버전 표시/);
  await click("게임 선택");
  await click(/Stellar Blade/);
  await page.locator(".dfsr .code").filter({ hasText: "mako-run" }).waitFor();
  await shot("mako");
  await click("복사");
  const standalone = await page.evaluate(() => window.copied);
  assert.match(standalone, /PROTON_FSR4_INDICATOR=1 .*mako-run %command%$/);
  assert.ok(!standalone.includes("WINEDLL"));
  await click("기존 포함");
  const preview = await page.locator(".code").textContent();
  assert.match(preview, /WINEDLLOVERRIDES="dxgi=n,b" .*mako-run %command% -dx12/);
  await click("게임에 적용");
  await click("취소");
  assert.equal(
    await page.evaluate(() => window.options[3489700]),
    'WINEDLLOVERRIDES="dxgi=n,b" %command% -dx12',
  );
  await click("게임에 적용");
  await click("적용");
  await btn(/원래 시작 옵션 복원/).waitFor();
  assert.equal(await page.evaluate(() => window.options[3489700]), preview);
  // Keep the existing backup while Steam is returning only a stale file.
  await page.evaluate(() => {
    const api = window.SteamClient.Apps;
    window.restoreReader = api.RegisterForAppDetails;
    delete api.RegisterForAppDetails;
    window.diskOnly = "-stale";
  });
  await click(/시작 옵션 다시 읽기/);
  await page.getByText(/Steam 설정 파일만 읽을 수 있어/).waitFor();
  assert.ok(await btn("게임에 적용").isDisabled());
  assert.equal(await btn(/원래 시작 옵션 복원|기존 백업 확인|기존 포함/).count(), 0);
  await click("복사");
  assert.equal(await page.evaluate(() => window.copied), standalone);
  await page.evaluate(() => {
    window.SteamClient.Apps.RegisterForAppDetails = window.restoreReader;
    delete window.diskOnly;
  });
  await click(/시작 옵션 다시 읽기/);
  await btn(/원래 시작 옵션 복원/).waitFor();
  assert.equal(await page.evaluate(() => window.options[3489700]), preview);
  await click("LSFG");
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
  await page
    .getByText(/이 게임의 프로필을 Decky/)
    .first()
    .waitFor();
  assert.ok(await btn("게임에 적용").isDisabled());
  await setProfiles(null);
  await refreshTools();
  await page
    .getByText(/게임 프로필을 확인할 수 없습니다/)
    .first()
    .waitFor();
  await click("게임에 적용");
  await page
    .getByRole("dialog")
    .getByText(/게임 프로필을 확인할 수 없습니다/)
    .waitFor();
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
  await click("게임");
  await shot("library");
  await click(/귀무자/);
  await click("LSFG");
  await click("LSFG-VK 2.0 직접 설정");
  await page.locator(".code").filter({ hasText: "LSFGVK_ENV=1" }).waitFor();
  await setProfiles([3489700, 2638890]);
  await click("관리");
  await click("새로고침");
  await page.getByText(/새로고침 완료/).waitFor();
  await click("조합");
  const fsrOnly = await managed();
  await shot("managed");
  await click("복사");
  await btn("복사됨").waitFor();
  assert.equal(await page.evaluate(() => window.copied), fsrOnly);
  await click("게임에 적용");
  await click("적용");
  await btn("적용됨").waitFor();
  assert.equal(await page.evaluate(() => window.options[2638890]), fsrOnly + " -windowed");
  await click(/원래 시작 옵션 복원/);
  await click("복원");
  await btn("게임에 적용").waitFor();
  assert.equal(await page.evaluate(() => window.options[2638890]), "-windowed");

  // Changing games and unlocking must preserve both games' stored choices.
  await setProfiles([]);
  await click("게임");
  await click(/Stellar Blade/);
  await page.locator(".code").filter({ hasText: "mako-run" }).waitFor();
  await click("게임");
  await click(/귀무자/);
  await page.locator(".code").filter({ hasText: "LSFGVK_ENV=1" }).waitFor();
  await setProfiles([2638890]);
  await page.evaluate(() => (window.copied = "unchanged"));
  await click("복사");
  await managed();
  assert.equal(await page.evaluate(() => window.copied), "unchanged");
  await click("게임");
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
  await click(/버전 표시/);
  await click("LSFG");
  await shot("compose");
  await click("LSFG-VK 2.0 직접 설정");
  await shot("manual");
  await click("관리");
  const dw = page.locator(".info").filter({ hasText: "DW-Proton" });
  const ge = page.locator(".info").filter({ hasText: "GE-Proton" });
  assert.match(await dw.textContent(), /미감지/);
  assert.match(await ge.textContent(), /미감지/);
  await page.evaluate(() => {
    window.statusMock.protons = ["Proton-CachyOS Latest", "DW-Proton Latest", "GE-Proton Latest"];
    window.statusMock.protonVersions = {
      ...window.statusMock.protonVersions,
      "DW-Proton Latest": "11.0-18",
      "GE-Proton Latest": "11-16",
    };
  });
  await click("새로고침");
  await dw.getByText("11.0-18").waitFor();
  assert.match(await dw.textContent(), /감지됨/);
  await ge.getByText("11-16").waitFor();
  assert.match(await ge.textContent(), /감지됨/);
  await page.evaluate(() => {
    window.statusMock.protons = [...window.statusMock.protons, "GE-Proton11-19-x86_64"];
    window.statusMock.protonVersions = {
      ...window.statusMock.protonVersions,
      "DW-Proton Latest": "11.0-19",
      "GE-Proton Latest": "11-19",
      "GE-Proton11-19-x86_64": "11-19",
    };
  });
  await click("새로고침");
  await dw.getByText("11.0-19").waitFor();
  assert.doesNotMatch(await dw.textContent(), /11\.0-18/);
  assert.equal(await ge.locator(".buildVersion").textContent(), "11-19");
  await page.getByText(/새로고침 완료 · \d\d:\d\d:\d\d/).waitFor();
  assert.ok(await page.getByRole("status").evaluate((el) => el.getBoundingClientRect().bottom < 425));
  await page.getByText("11.0-20261203-slr").waitFor();
  await shot("manage");
  await page.setViewportSize({ width: 320, height: 390 });
  await btn("새로고침").focus();
  await page.keyboard.press("Tab");
  const guide = btn(/사용 방법/);
  await page.waitForFunction(() => {
    const el = document.querySelector(".guide");
    const box = el.getBoundingClientRect();
    return document.activeElement === el && box.top >= 0 && box.bottom <= window.innerHeight;
  });
  assert.match(await guide.textContent(), /MAKO와 LSFG/);
  assert.match(await guide.textContent(), /GE-Proton.*11-16.*INT8 Lite.*11-19/);
  await page.keyboard.press("Shift+Tab");
  assert.ok(await btn("새로고침").evaluate((el) => el === document.activeElement));
  await page.setViewportSize({ width: 320, height: 800 });
  await click(/사용 방법/);
  await page
    .getByRole("dialog")
    .getByText(/MAKO와 LSFG/)
    .waitFor();
  await click("닫기");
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
} finally {
  await browser.close();
}
