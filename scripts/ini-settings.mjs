import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

// Run with npm run preview -- --ini-settings. The panels talk to the real
// settings backend, which edits the official INI of each release in a temporary
// folder. No game, download or GitHub request is involved.
const STABLE = "0.9.5";
const EARLIER = "10.0.1-pre1_20261228_43c528c9";
const LATEST = "10.0.1-pre1_20270102_0f89b7d9";

const mock = () => {
  const w = window;
  const version = sessionStorage.getItem("version");
  const game = { name: "Test Game", path: "/games/test", appid: "3489700", source: "steam", size_on_disk: 1,
    installed: true, managed: true, filename: "dxgi.dll", installed_version: version, install_path: "/games/test" };
  localStorage.setItem("decky-optiscaler:advanced", "1");
  w.saves = [];
  w.rpc = {
    // The test release has no real SDK files to recognise, so the page is told.
    read_config: async () => ({ ...await w.iniBackend("read_config"),
      ...(sessionStorage.getItem("sdk") && { fsr4_build: "bundled", fsr4_sdk: sessionStorage.getItem("sdk") }) }),
    write_config: async (_dir, changes, expected) => {
      const reply = await w.iniBackend("write_config", changes, expected);
      w.saves.push(changes);
      return reply;
    },
    list_all_games: async () => [game],
    list_libraries: async () => [],
    get_game: async () => ({ ...game, target: game.path, target_is_saved: true, candidates: [], writable: true, fsr4_sources: [],
      wiki_entry: null, ini_info: { present: true, legacy: false, keys: 9 }, pending_launch: null, anticheat: [],
      gpu: { vendor: "amd", generation: "RDNA2", gfx: "gfx1033", fsr4: "int8", names: ["Steam Deck"], name: "Steam Deck" },
      launch_option: "%command%", reframework: {},
      install: { installed: true, managed: true, path: game.path, filename: "dxgi.dll", version, ini_present: true,
        revision: "r", backed_up: [], extra_proxies: [], fsr4: { ffx: { present: true, version: "4.1.2.2740", fsr4_capable: true } } } }),
    verify_install: async () => ({ ok: true, path: game.path, files: [], problems: [], complete: true, can_restore_sdk: false,
      fsr4_choices: [], fsr4_update: null, fsr4_previous: null }),
    fsr4_update_status: async () => ({ ok: true, eligible: false }),
    fsr4_games: async () => ({ ok: true, games: [] }),
    get_live_status: async () => ({ attached: false, asi_installed: false }),
    config_profiles: async () => ({ ok: true, count: 0, slots: [] }),
    opti_release_status: async () => ({ ok: true, backups: [] }),
    opti_get_status: async () => ({ ready: true, archive_present: true, extracted: true, version: "0.9.5", plugin_version: "0.1.12" }),
    get_auto_plan: async () => ({ plan: null, recommendation: null, auto: false }),
    get_recommendation: async () => null,
    get_pref: async (key, value) => ({ key, value: value ?? null }),
    wiki_status: async () => ({ available: true, entry_count: 1, url: "", source: "cache", age: 1, stale: false }),
    get_optipatcher_status: async () => ({ installed: false, managed: false }),
    find_running_game: async () => ({ found: false }),
  };
};

export async function verifyIniSettings(page, errors) {
  const python = spawn(process.env.PYTHON || (process.platform === "win32" ? "python" : "python3"),
    ["-X", "utf8", "tests/opti_ini_game.py"], { stdio: ["pipe", "pipe", "inherit"] });
  const replies = createInterface({ input: python.stdout })[Symbol.asyncIterator]();
  let queue = Promise.resolve();
  const call = (method, ...args) => queue = queue.then(async () => {
    python.stdin.write(JSON.stringify([method, args]) + "\n");
    const { value, done } = await replies.next();
    assert.ok(!done, "The settings backend stopped at " + method);
    return JSON.parse(value);
  });
  const btn = (name) => page.getByRole("button", { name });
  const section = (name) => page.locator("button[aria-expanded]").filter({ hasText: name });
  const picker = () => page.locator("button[aria-expanded]").filter({ hasText: "사용자 탭 카드" });
  const line = async (key) => (await call("ini")).split(/\r?\n/).filter((l) => l.split("=")[0].trim().toLowerCase() === key.toLowerCase());
  const saves = () => page.evaluate(() => window.saves.length);
  const save = async (action) => {
    const before = await saves();
    await action();
    await page.waitForFunction((n) => window.saves.length > n, before);
  };
  await page.exposeFunction("iniBackend", call);
  await page.addInitScript(`if (location.origin === "http://localhost") (${mock.toString()})();`);
  await page.goto("http://localhost/");
  const open = async (version, ...edits) => {
    if (version) await call("install", version, ...edits);
    await page.evaluate((v) => v && sessionStorage.setItem("version", v), version);
    await page.reload();
    await btn(/^옵티$/).click();
    await page.locator(".optiQuick").waitFor();
    const games = page.locator(".optiStrip button", { hasText: "게임" });
    if (await games.count()) await games.last().click();
    await page.waitForTimeout(260); // a repeated press within 250 ms counts as one
    await page.locator(".optiLibrary [data-game-path] button").first().click();
    await page.evaluate(() => {
      const el = document.createElement("div");
      el.id = "manager";
      document.body.append(el);
      window.hidePanel(true);
      window.showManager();
    });
    await btn(/^설정 검색/).waitFor();
  };
  const tab = (id) => page.evaluate((v) => window.showTab(v), id);
  try {
    for (const [version, key, sep] of [[STABLE, "LoadReshade", "="], [EARLIER, "LoadReshade", "="], [LATEST, "LoadReShade", " = "]]) {
      await open(version);
      await tab("compat");
      await section("ASI 플러그인").click();
      const toggle = btn(/^ReShade 로드/);
      assert.equal(await toggle.count(), 1, version);
      await save(() => toggle.click());
      assert.deepEqual(await line("LoadReshade"), [key + sep + "true"], version);
      await btn("ReShade 로드 •").waitFor();
      // Either spelling finds the same single option.
      for (const spelling of ["LoadReshade", "[Plugins] LoadReShade"]) {
        if (spelling === "LoadReshade") await btn(/^설정 검색/).click();
        await page.locator("input").first().fill(spelling);
        await page.getByText("Plugins.LoadReshade").waitFor();
        assert.equal(await page.locator("[data-option-result]").count(), 1, spelling);
      }
      // Read it back from the file in a new page.
      await open();
      await tab("compat");
      await section("ASI 플러그인").click();
      await save(() => btn("ReShade 로드 •").click());
      assert.deepEqual(await line("LoadReshade"), [key + sep + "false"], version);
      await tab("overlay");
      await section("게임 내 오버레이").click();
      await btn(/^메뉴 배율|^FPS/).first().waitFor().catch(() => {});
      assert.equal(await picker().count(), version === LATEST ? 1 : 0, version);
      assert.equal(await btn(/^사용자 탭 표시/).count(), version === LATEST ? 1 : 0, version);
    }

    // Default, first change, nothing selected, back to default.
    assert.match(await picker().innerText(), /기본 카드 11개/);
    await picker().click();
    await btn("돋보기").waitFor();
    assert.equal(await page.locator("[data-card-group]").count(), 8);
    assert.equal(await page.locator("[data-card-group] button").count(), 38);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
    await page.screenshot({ path: ".run/custom-tab.png", fullPage: true });
    const first = "upscaler,sharpness,magnifier,fg_selection,fg_fsrfg,fg_xefg,fg_dlssg,fg_flipmeter,fg_reprojection,fg_optifg,fg_nvngx,fg_fsrfg_inputs,fg_sl_inputs,framerate";
    await save(() => btn("돋보기").click());
    assert.deepEqual(await line("CustomTabCards"), ["CustomTabCards = " + first]);
    await page.getByText("카드 12개 선택").waitFor();
    await btn("기본 카드로 되돌리기").waitFor();
    await save(() => btn("기본 카드로 되돌리기").click());
    assert.deepEqual(await line("CustomTabCards"), ["CustomTabCards = auto"]);
    await page.getByText("기본 카드 11개").waitFor();
    assert.equal(await btn("기본 카드로 되돌리기").count(), 0);
    await save(() => btn(/^사용자 탭 표시/).click());
    assert.deepEqual(await line("CustomTabEnabled"), ["CustomTabEnabled = false"]);
    await page.getByText(/사용자 탭이 꺼져 있습니다/).waitFor();

    // A note behind a switch makes the game ignore it. The page shows that, and
    // a change writes a value the game accepts with the note on its own line.
    await open(LATEST, ["CustomTabEnabled = auto", "CustomTabEnabled = false ; my tab"],
      ["LoadReShade = auto", "LoadReShade = true ; my shader"]);
    await tab("overlay");
    await section("게임 내 오버레이").click();
    await picker().click();
    await btn("돋보기").waitFor();
    assert.equal(await page.getByText(/사용자 탭이 꺼져 있습니다/).count(), 0);
    await save(() => btn(/^사용자 탭 표시$/).click());
    assert.match(await call("ini"), /\n; my tab\r?\nCustomTabEnabled = false\r?\n/);
    await page.getByText(/사용자 탭이 꺼져 있습니다/).waitFor();
    await tab("compat");
    await section("ASI 플러그인").click();
    await save(() => btn(/^ReShade 로드$/).click());
    assert.match(await call("ini"), /\n; my shader\r?\nLoadReShade = true\r?\n/);
    await btn("ReShade 로드 •").waitFor();

    // Hand-edited spelling, a note, and entries of some other build.
    await open(LATEST, ["CustomTabCards = auto", "customtabcards = Future_Box,logging, vsync ; mine"]);
    await tab("overlay");
    await section("게임 내 오버레이").click();
    await picker().click();
    await page.getByText('Future_Box, " vsync ; mine"', { exact: false }).waitFor();
    assert.match(await picker().innerText(), /카드 1개 선택/);
    await save(() => btn("테마와 색상").click());
    assert.deepEqual(await line("CustomTabCards"), ["customtabcards = Future_Box,theme,logging, vsync ; mine"]);

    // Removing the first card must not select, or reset to default, what follows it.
    for (const [value, left, summary, unknown] of [
      ["upscaler, vsync,Future_Box", ", vsync,Future_Box", "선택한 카드 없음", '" vsync", Future_Box'],
      ["upscaler,auto", ",auto", "선택한 카드 없음", "auto"],
      ["auto", "sharpness,fg_selection,fg_fsrfg,fg_xefg,fg_dlssg,fg_flipmeter,fg_reprojection,fg_optifg,fg_nvngx,fg_fsrfg_inputs,fg_sl_inputs,framerate",
        "카드 10개 선택", "fg_fsrfg_inputs, fg_sl_inputs"],
    ]) {
      await open(LATEST, ["CustomTabCards = auto", "CustomTabCards = " + value]);
      await tab("overlay");
      await section("게임 내 오버레이").click();
      await picker().click();
      await save(() => btn("업스케일러 설정").click());
      const shown = async () => {
        await page.waitForFunction((t) => [...document.querySelectorAll("button[aria-expanded]")].some((b) =>
          b.innerText.includes("사용자 탭 카드") && b.innerText.includes(t)), summary);
        await page.locator("code", { hasText: unknown }).waitFor();
        assert.equal(await page.locator("code", { hasText: unknown }).first().innerText(), unknown);
      };
      await shown();
      assert.deepEqual(await line("CustomTabCards"), ["CustomTabCards = " + left]);
      await open();
      await tab("overlay");
      await section("게임 내 오버레이").click();
      await picker().click();
      await shown();
      // Turning it on again is exact as well.
      await save(() => btn("업스케일러 설정").click());
      assert.match((await line("CustomTabCards"))[0], /^CustomTabCards = .*\bupscaler\b/);
      await page.waitForFunction((n) => [...document.querySelectorAll("button[aria-expanded]")].some((b) =>
        b.innerText.includes(`카드 ${n}개 선택`)), value === "auto" ? 11 : 1);
    }

    // The last card leaves an empty list, which a new page must not show as the default.
    await open(LATEST, ["CustomTabCards = auto", "CustomTabCards = theme"]);
    await tab("overlay");
    await section("게임 내 오버레이").click();
    await picker().click();
    await save(() => btn("테마와 색상").click());
    assert.deepEqual(await line("CustomTabCards"), ["CustomTabCards = "]);
    await open();
    await tab("overlay");
    await section("게임 내 오버레이").click();
    assert.match(await picker().innerText(), /선택한 카드 없음/);

    // Lite turns an option on that 0.9.5 reads as well. Going back undoes that,
    // but not what was picked in the settings or changed by another program.
    const option = "Fsr4DoNotLoadAmdxc64";
    const upgraded = async (before) => {
      await page.evaluate(() => sessionStorage.removeItem("sdk"));
      await open(STABLE, [option + "=auto", option + "=" + before]);
      await call("switch", LATEST);
      await page.evaluate(() => sessionStorage.setItem("sdk", "nightly"));
      await page.evaluate((v) => sessionStorage.setItem("version", v), LATEST);
    };
    const lite = async () => {
      await open();
      await btn(/^기본\s*고급$/).click();
      await tab("basic");
      const list = page.locator("select").filter({ has: page.locator("option", { hasText: "XeSS" }) }).first();
      await save(() => list.selectOption({ label: "XeSS" }));
      await page.waitForTimeout(300);
      await save(() => list.selectOption("fsr4-int8"));
      const sent = (await page.evaluate(() => window.saves.at(-1))).find((c) => c.key === option);
      assert.deepEqual(sent, { section: "FSR", key: option, value: "true", automatic: true });
      assert.deepEqual(await line(option), [option + " = true"]);
    };
    const pick = async () => {
      await open();
      await tab("upscaling");
      await section("FSR").first().click();
      await save(() => btn(/^amdxc64 로드 방지/).click());
      assert.deepEqual(await line(option), [option + " = true"]);
      assert.equal((await page.evaluate(() => window.saves.at(-1)))[0].automatic, undefined);
    };
    const back = async (value) => {
      await call("switch", STABLE);
      assert.deepEqual(await line(option), [option + "=" + value]);
      assert.doesNotMatch(await call("ini"), /Decky set/);
    };
    await upgraded("false");
    await lite();
    assert.match(await call("ini"), /automatically for v10 \(0\.9\.5: false\)/);
    await back("false");
    await upgraded("false");
    await pick();
    await lite();
    await back("true");
    await upgraded("auto");
    await lite();
    await call("edit", option + " = true", option + " = false");
    await back("false");
    await upgraded("auto");
    await lite();
    await back("auto");

    assert.deepEqual(errors, []);
    console.log("Lite defaults and explicit choices across versions, ReShade spelling, Custom tab cards, empty lists, unknown entries and unsupported releases passed with the real INI backend.");
  } finally {
    python.stdin.end();
    python.kill();
  }
}
