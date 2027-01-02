import assert from "node:assert/strict";

// Run with npm run preview -- --fsr4-updates. The backend is a small model kept
// in the page: no download, GitHub request, game or real notice is involved.
const backend = () => {
  const w = window;
  const TAG = "dll-2026-11-22";
  const id = (variant, tag = TAG) => `cyboman-4.1.2l-${variant}-igpu-rdna2-${tag.slice(4).replaceAll("-", "")}`;
  w.m = {
    calls: [], build: "bundled", previous: null, newest: TAG, eligible: true, notify: true, skipped: false, later: false,
    current: TAG, due: false, found: null, cached: false, fail: "", hold: null, anticheat: [], backend: "fsr31", ini: 1, saves: 0,
  };
  const m = w.m;
  const status = () => {
    const release = m.found ?? m.newest;
    const isNew = !!m.current && release > m.current;
    return {
      ok: true, eligible: m.eligible, supported: true, notify: m.notify, checked: null, current: m.current,
      latest: { release, title: m.found ? "**Title** 다운로드" : "", notes: m.found ? "- faster\n<b>not html</b>" : "",
        url: "https://github.com/example/releases/tag/" + release, installable: release === m.newest },
      new: isNew, skipped: m.skipped, later: m.later,
      announce: m.eligible && m.notify && isNew && !m.skipped && !m.later, due: m.eligible && m.notify && m.due,
    };
  };
  const note = (name, answer) => async (...args) => { m.calls.push([name, ...args]); return answer(...args); };
  const fast = () => m.build.startsWith("cyboman");
  const write = async (next) => {
    if (m.hold) await new Promise((resolve) => { m.release = resolve; });
    if (m.fail) return { ok: false, error: m.fail };
    next();
    ++m.ini;
    if (m.lose) throw Error("reply lost");
    return { ok: true };
  };
  const game = { name: "Stellar Blade™", path: "/games/stellar", appid: "3489700", source: "steam", size_on_disk: 1,
    installed: true, managed: true, filename: "dxgi.dll", installed_version: "0.9.5", install_path: "/games/stellar" };
  w.rpc = {
    fsr4_update_status: note("status", status),
    check_fsr4_updates: note("check", (manual) => {
      if (!manual && !status().due) return status();
      m.due = false;
      if (m.offline) return { ...status(), error: "GitHub에서 FSR 4 고속 빌드 버전을 확인하지 못했습니다." };
      m.found = m.answer ?? m.found;
      return status();
    }),
    set_fsr4_updates: note("set", (action) => {
      if (action === "on" || action === "off") m.notify = action === "on";
      else if (action === "resume") m.skipped = m.later = false;
      else m[action === "skip" ? "skipped" : "later"] = true;
      return status();
    }),
    download_fsr4_update: note("download", () => {
      if (m.fail) return { ok: false, error: m.fail };
      m.current = m.newest;
      m.cached = true;
      return m.unsaved ? { ...status(), error: m.unsaved } : status();
    }),
    fsr4_games: note("games", () => m.gamesFail ? { ok: false, error: "offline", games: [] } : ({ ok: true, games: fast() ? [{ id: m.build, variant: m.build.split("-")[2], release: TAG,
      name: game.name, path: game.path, appid: game.appid, changed: false, update: m.newest > TAG ? m.newest : null }] : [] })),
    list_all_games: async () => [game],
    list_libraries: async () => [],
    get_game: async () => ({ ...game, target: game.path, target_is_saved: true, candidates: [], writable: true, fsr4_sources: [],
      wiki_entry: null, ini_info: { present: true, legacy: false, keys: 9 }, pending_launch: null, anticheat: m.anticheat,
      gpu: { vendor: "amd", generation: "RDNA2", gfx: "gfx1033", fsr4: "int8", names: ["Steam Deck"], name: "Steam Deck" },
      launch_option: "%command%", reframework: {},
      install: { installed: true, managed: true, path: game.path, filename: "dxgi.dll", version: "0.9.5", ini_present: true,
        revision: "r" + m.build, backed_up: [], extra_proxies: [], fsr4: { ffx: { present: true, version: "4.1.2.2740", fsr4_capable: true } } } }),
    verify_install: async () => m.broken ? { ok: false, error: m.broken } : ({ ok: true, path: game.path, files: [], problems: [], complete: true, can_restore_sdk: true,
      sdk_revision: "sdk-" + m.build + "-" + m.ini,
      fsr4_build: { known: true, id: m.build, label: m.build, release: fast() ? (m.build.endsWith("20261122") ? TAG : m.newest) : undefined },
      fsr4_choices: m.unsupported ? [] : ["exact", "lossy"].map((v) => ({ id: id(v, m.newest), variant: v, release: m.newest, cached: m.cached })),
      fsr4_update: fast() && m.newest > TAG && m.build.endsWith("20261122")
        ? { id: id(m.build.split("-")[2], m.newest), variant: m.build.split("-")[2], release: m.newest, cached: m.cached } : null,
      fsr4_previous: m.previous && { ...m.previous, cached: m.cached }, ffx_upscaler: { present: true, version: "4.1.2.2740", fsr4_capable: true } }),
    read_config: async () => ({ ok: true, revision: "c" + m.build, fsr4_build: m.build, fsr4_sdk: "standard", values: {
      Upscalers: { Dx12Upscaler: m.backend, Dx11Upscaler: m.backend === "fsr31" ? "fsr31_12" : "xess_12",
        VulkanUpscaler: m.backend === "fsr31" ? "fsr31_12" : "xess" },
      FSR: { Fsr4Update: "false", Fsr4ForceEnableInt8: fast() ? "1" : "3", UpscalerIndex: "0" },
      FrameGen: { Enabled: "false", FGInput: "auto", FGOutput: "auto" },
      Libraries: { FfxDx12Path: ".\\amd_fidelityfx_dx12.dll", FfxDx12SRPath: ".\\amd_fidelityfx_upscaler_dx12.dll" } } }),
    write_config: async (_dir, changes) => {
      ++m.saves; ++m.ini;
      const picked = changes.find((c) => c.key === "Dx12Upscaler");
      if (picked) m.backend = picked.value;
      return { ok: true, applied: changes, rejected: [] };
    },
    set_fsr4_build: note("apply", (_dir, build, revision, keep) => write(() => {
      if (revision !== "sdk-" + m.build + "-" + m.ini) throw Error("stale revision " + revision);
      if (fast()) m.previous = { id: m.build, variant: m.build.split("-")[2], release: m.build.endsWith("20261122") ? TAG : m.newest };
      m.build = build;
      if (!keep) m.backend = "fsr31";
    })),
    restore_fsr4_build: note("restore", () => write(() => {
      m.previous = { id: m.build, variant: m.build.split("-")[2], release: TAG };
      m.build = "bundled";
      m.backend = "fsr31";
    })),
    get_live_status: async () => ({ attached: false, asi_installed: false }),
    config_profiles: async () => ({ ok: true, count: 0, slots: [] }),
    opti_release_status: async () => ({ ok: true, backups: [] }),
    opti_get_status: async () => ({ ready: true, version: "0.9.5", plugin_version: "0.1.12" }),
    get_auto_plan: async () => ({ plan: null, recommendation: null, auto: false }),
    get_recommendation: async () => null,
    get_pref: async (key, value) => ({ key, value: value ?? null }),
    wiki_status: async () => ({ available: true, entry_count: 1, url: "", source: "cache", age: 1, stale: false }),
    get_optipatcher_status: async () => ({ installed: false, managed: false }),
    find_running_game: async () => ({ found: false }),
  };
};

export async function verifyFsr4Updates(page, errors) {
  const btn = (name) => page.getByRole("button", { name, exact: typeof name === "string" });
  const set = (values) => page.evaluate((v) => Object.assign(window.m, v), values);
  const calls = (...names) => page.evaluate((n) => window.m.calls.filter((c) => !n.length || n.includes(c[0])), names);
  const clear = () => page.evaluate(() => { window.m.calls.length = 0; });
  const modal = page.getByRole("dialog");
  await page.addInitScript(`if (location.origin === "http://localhost") {
    window.testToasts = [];
    (${backend.toString()})();
    Object.assign(window.m, JSON.parse(sessionStorage.getItem("fsr4") || "{}"));
    if (window.m.language) window.mockLanguage = window.m.language;
  }`);
  await page.goto("http://localhost/");
  const open = async (values = {}) => {
    await page.evaluate((v) => sessionStorage.setItem("fsr4", v), JSON.stringify(values));
    await page.reload();
  };
  const card = page.locator(".fsr4Update");

  // Someone who never downloaded a faster build: no check, nothing on screen.
  await open({ eligible: false, current: null, due: true, answer: "dll-2099-01-02" });
  await btn("게임 선택").waitFor();
  await page.waitForTimeout(150);
  assert.deepEqual(await calls("check", "games"), []);
  await btn("옵티").click();
  await btn("전체 설정").waitFor();
  assert.equal(await card.count(), 0);

  // A release this plugin has not verified: announced, never installable.
  await open({ due: true, answer: "dll-2099-01-02" });
  await card.getByText(/아직 검증되지 않아/).waitFor();
  assert.deepEqual((await calls("check")).map((c) => c[1]), [false]);
  assert.match(await card.innerText(), /2026-11-22[\s\S]*2099-01-02/);
  assert.equal(await btn("다운로드").count(), 0);
  await btn("변경사항 보기").click();
  await card.getByText("**Title** 다운로드").waitFor();
  assert.match(await card.innerText(), /<b>not html<\/b>/);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
  await page.screenshot({ path: ".run/fsr4-notice.png" });
  await btn("나중에").click();
  await card.waitFor({ state: "detached" });
  assert.deepEqual((await calls("set")).map((c) => c.slice(1, 3)), [["later", "dll-2099-01-02"]]);

  for (const language of ["english", "japanese", "schinese", "tchinese"]) {
    await open({ due: true, answer: "dll-2099-01-02", language });
    await card.locator("button").first().click();
    await card.locator(".fsr4Notes").waitFor();
    assert.doesNotMatch((await card.innerText()).replace("**Title** 다운로드", ""), /[가-힣]/, language);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320, language);
    assert.ok(await card.evaluate((el) => [...el.querySelectorAll("button")].every((b) => b.scrollWidth <= b.clientWidth + 1)), language);
  }

  // Offline on opening is silent; the same failure by hand is explained.
  await open({ due: true, offline: true });
  await page.waitForFunction(() => window.m.calls.some((c) => c[0] === "check"));
  await page.waitForTimeout(100);
  assert.equal(await card.count(), 0);
  await btn("옵티").click();
  await card.getByText("검증된 최신 빌드를 받았습니다.").waitFor();
  await card.getByText("고속 빌드를 사용하는 게임이 없습니다.").waitFor();
  await btn("업데이트 확인").click();
  await card.getByRole("alert").getByText(/확인하지 못했습니다/).waitFor();
  assert.deepEqual((await calls("check")).map((c) => c[1]), [false, true]);

  // Only part of it arrived: the failure is told and the download stays offered.
  const toast = (text) => page.waitForFunction((t) => window.testToasts.some((x) => JSON.stringify(x).includes(t)), text);
  await open({ newest: "dll-2099-01-02", fail: "disk full" });
  await btn("다운로드").click();
  await toast("disk full");
  await card.getByRole("alert").getByText("disk full").waitFor();
  assert.equal(await page.evaluate(() => window.testToasts.some((t) => /게임은 바뀌지 않았습니다/.test(JSON.stringify(t)))), false);
  await set({ fail: "" });
  await btn("다운로드").click();
  await toast("게임은 바뀌지 않았습니다");
  await card.waitFor({ state: "detached" });

  // All of it arrived but was not noted: the notice is gone, so a message says it.
  await open({ newest: "dll-2099-01-02", unsaved: "기록 저장 실패 시험" });
  await btn("다운로드").click();
  await toast("기록 저장 실패 시험");
  await card.waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => window.testToasts.some((t) => /게임은 바뀌지 않았습니다/.test(JSON.stringify(t)))), false);

  // The list of games failed on its own and is read again on its own.
  await open({ build: "cyboman-4.1.2l-lossy-igpu-rdna2-20261122", gamesFail: true });
  await btn("옵티").click();
  await card.getByText("게임별 상태를 읽지 못했습니다.").waitFor();
  await btn("게임별 상태 다시 읽기").click();
  await page.waitForFunction(() => window.m.calls.filter((c) => c[0] === "games").length === 2);
  await card.getByText("게임별 상태를 읽지 못했습니다.").waitFor();
  await set({ gamesFail: false });
  await btn("게임별 상태 다시 읽기").click();
  await card.getByText(/속도 우선 · 2026-11-22 · 최신 빌드/).waitFor();
  assert.equal(await btn("게임별 상태 다시 읽기").count(), 0);
  assert.deepEqual(await calls("check"), []);

  // A verified release: download by hand, and only then update one game.
  await open({ newest: "dll-2099-01-02", build: "cyboman-4.1.2l-lossy-igpu-rdna2-20261122", backend: "xess" });
  await card.getByText("FSR 4.1.2 Lite 고속 빌드 업데이트").waitFor();
  assert.deepEqual(await calls("check", "download"), []);
  await set({ fail: "offline" });
  await btn("다운로드").click();
  await card.getByRole("alert").waitFor();
  await set({ fail: "" });
  await btn("게임별 상태 보기").click();
  await card.getByText(/속도 우선 · 2026-11-22 · 업데이트 가능/).waitFor();
  await btn("이 버전 건너뛰기").click();
  await btn("다시 알림 받기").click();
  await btn("다운로드").click();
  await card.getByText("검증된 최신 빌드를 받았습니다.").waitFor();
  assert.deepEqual(await calls("apply", "restore"), []);
  await page.screenshot({ path: ".run/fsr4-card.png" });
  await card.getByRole("button", { name: /Stellar Blade/ }).click();
  assert.match(await page.evaluate(() => window.visited), /stellar/);

  // The same game on the full page.
  const manager = async () => {
    await page.evaluate(() => {
      window.closeManager?.();
      document.getElementById("manager")?.remove();
      window.hidePanel(false);
    });
    // Open the page the way a user does, from the game list.
    await btn("옵티").click();
    const games = page.locator(".optiStrip button", { hasText: "게임" });
    await page.locator(".optiQuick").waitFor();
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
    await page.getByLabel("업스케일러 강제 지정").waitFor();
  };
  // From the panel's own game list, which leaves the panel open beside the page.
  const openStellar = async () => {
    const games = page.locator(".optiStrip button", { hasText: "게임" });
    await page.locator(".optiQuick").waitFor();
    if (await games.count()) await games.last().click();
    await page.waitForTimeout(260);
    await page.locator(".optiLibrary [data-game-path] button").first().click();
  };
  const list = page.getByLabel("업스케일러 강제 지정");
  const shown = () => list.evaluate((el) => el.selectedOptions[0].textContent);
  const settled = (text) => page.waitForFunction((t) =>
    [...document.querySelectorAll("select")].some((s) => s.selectedOptions[0]?.textContent === t), text);
  const ready = (text) => page.getByText(text, { exact: true }).first().waitFor();
  await manager();
  await settled("XeSS");
  await btn(/최신 고속 빌드로 업데이트/).click();
  await modal.getByText("속도 우선", { exact: true }).waitFor();
  await modal.getByText(/이미 받은 파일을 사용/).waitFor(); // downloaded from the card above
  await btn("적용").click();
  await page.waitForFunction(() => window.m.build.endsWith("20990102"));
  assert.deepEqual((await calls("apply")).map((c) => [c[2], c[4]]), [["cyboman-4.1.2l-lossy-igpu-rdna2-20990102", true]]);
  await ready("검증된 최신 빌드");
  assert.equal(await shown(), "XeSS");
  await btn("이전 고속 빌드로 되돌리기").click();
  await modal.getByText(/이미 받은 파일을 사용/).waitFor();
  await btn("적용").click();
  await page.waitForFunction(() => window.m.build.endsWith("20261122"));
  await btn(/최신 고속 빌드로 업데이트/).waitFor();

  // Choosing in the list: cancel, failure, success and the way back.
  await open({ anticheat: [{ name: "BattlEye", path: "BEClient.dll" }] });
  await manager();
  await ready("AMD 기본 DLL");
  assert.deepEqual(await list.locator("option").allTextContents(),
    ["자동", "FSR 4.1.2 Lite 기본", "FSR 4.1.2 Lite 화질 동일", "FSR 4.1.2 Lite 속도 우선", "FSR 3.X", "FSR 2.2.1", "XeSS"]);
  assert.equal(await shown(), "FSR 4.1.2 Lite 기본");
  await list.selectOption({ label: "FSR 4.1.2 Lite 화질 동일" });
  await modal.getByText("안티치트 파일 발견: BattlEye").waitFor();
  await page.screenshot({ path: ".run/fsr4-confirm.png" });
  await btn("취소").click();
  assert.equal(await shown(), "FSR 4.1.2 Lite 기본");
  assert.deepEqual(await calls("apply"), []);
  await set({ fail: "다운로드 실패", cached: true });
  await list.selectOption({ label: "FSR 4.1.2 Lite 속도 우선" });
  await btn("다운로드 및 적용").click();
  await page.waitForFunction(() => window.testToasts.some((t) => /다운로드 실패/.test(t)));
  assert.equal(await shown(), "FSR 4.1.2 Lite 기본");
  await set({ fail: "" });
  // An ordinary backend still saves at once and asks nothing.
  await page.waitForFunction(() => !document.querySelector("select").disabled);
  await list.selectOption({ label: "XeSS" });
  await page.waitForFunction(() => window.m.saves === 1);
  assert.equal(await modal.count(), 0);
  await page.waitForTimeout(250); // the files are checked again after the save
  await list.selectOption({ label: "FSR 4.1.2 Lite 화질 동일" });
  await modal.getByText(/이미 받은 파일을 사용/).waitFor();
  await btn("적용").click();
  await settled("FSR 4.1.2 Lite 화질 동일");
  await ready("화질 동일 · 2026-11-22");
  await page.screenshot({ path: ".run/fsr4-settings.png", fullPage: true });
  await list.selectOption({ label: "FSR 4.1.2 Lite 기본" });
  await modal.getByText(/SDK 파일 6개를 교체/).waitFor();
  await btn("복원").click();
  await settled("FSR 4.1.2 Lite 기본");
  await ready("AMD 기본 DLL");
  await btn("이전 고속 빌드로 되돌리기").waitFor();

  // The change went through and only its answer was lost: show the real state.
  await set({ lose: true, cached: false });
  await manager();
  await ready("AMD 기본 DLL");
  await list.selectOption({ label: "FSR 4.1.2 Lite 속도 우선" });
  await btn("다운로드 및 적용").click();
  await settled("FSR 4.1.2 Lite 속도 우선");
  await ready("속도 우선 · 2026-11-22");
  await ready("Lite 사용");
  await page.waitForFunction(() => window.testToasts.some((t) => /reply lost/.test(t)));
  await page.waitForTimeout(150);
  await list.selectOption({ label: "FSR 4.1.2 Lite 기본" });
  await btn("복원").click();
  await settled("FSR 4.1.2 Lite 기본");
  await ready("AMD 기본 DLL");
  await set({ lose: false });

  // A failed file check stays visible together with the way to repeat it.
  await set({ broken: "검사 오류 시험" });
  await manager();
  await page.getByText("검사 오류 시험").waitFor();
  await set({ broken: "" });
  await btn("설치된 파일 다시 검사").click();
  await ready("AMD 기본 DLL");
  assert.equal(await page.getByText("검사 오류 시험").count(), 0);

  // The manual installer and the list describe the same file.
  const applied = (await calls("apply")).length;
  await page.evaluate(() => { window.m.build = "cyboman-4.1.2l-lossy-igpu-rdna2-20261122"; });
  await manager();
  await settled("FSR 4.1.2 Lite 속도 우선");
  // No faster build for this GPU: the list is what it always was.
  await set({ unsupported: true, build: "bundled", previous: null });
  await manager();
  await settled("FSR 4.1.2 INT8 Lite");
  await page.waitForTimeout(150);
  assert.equal(await list.locator("option").count(), 5);
  assert.equal((await calls("apply")).length, applied);

  // While the game runs its DLL cannot be replaced.
  await set({ unsupported: false });
  await page.evaluate(() => { window.overlayRouter.MainRunningApp = { appid: 3489700, display_name: "Stellar Blade™" }; });
  await manager();
  await page.getByText("DLL은 게임을 종료한 뒤에만 바꿀 수 있습니다.").waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll("option")].some((o) => /속도 우선/.test(o.textContent)));
  await list.selectOption({ label: "FSR 4.1.2 Lite 속도 우선" });
  await page.waitForFunction(() => window.testToasts.some((t) => /게임을 종료한 뒤 다시 선택/.test(t)));
  assert.equal(await modal.count(), 0);
  assert.equal(await shown(), "FSR 4.1.2 Lite 기본");
  assert.equal((await calls("apply")).length, applied);

  // Two screens at once: a choice or a file change in one reaches the other.
  const settings = async () => {
    await page.evaluate(() => {
      const el = document.createElement("div");
      el.id = "manager";
      document.body.append(el);
      window.showManager();
    });
    await page.waitForFunction(() => !!window.showTab);
    await page.evaluate(() => window.showTab("settings"));
    await page.getByText("새 버전 알림", { exact: true }).waitFor();
  };
  const full = page.locator("#manager");
  await open({ eligible: false, current: null });
  await settings();
  await full.getByText(/받은 고속 빌드가 없습니다/).waitFor();
  assert.equal(await full.getByText(/아직 검증되지 않아/).count(), 0);
  await set({ answer: "dll-2099-01-02" });
  await full.getByRole("button", { name: "업데이트 확인" }).click();
  await full.getByText(/아직 검증되지 않아/).waitFor();
  await full.getByText(/받은 고속 빌드가 없습니다/).waitFor();
  await full.getByText("**Title** 다운로드").waitFor();
  assert.equal(await card.count(), 0);

  await open({ found: "dll-2099-01-02" });
  await card.waitFor();
  await settings();
  await full.getByText("새 버전 알림", { exact: true }).click();
  await card.waitFor({ state: "detached" });
  await full.getByText("새 버전 알림", { exact: true }).click();
  await card.waitFor();
  await page.locator(".panel").getByRole("button", { name: "나중에", exact: true }).click();
  await full.getByRole("button", { name: "다시 알림 받기" }).click();
  await card.waitFor();
  await btn("옵티").click();
  await card.getByText("고속 빌드를 사용하는 게임이 없습니다.").waitFor();
  const quiet = (await calls("check")).length;
  await openStellar();
  await settled("FSR 4.1.2 Lite 기본");
  await ready("AMD 기본 DLL");
  await set({ lose: true });
  await list.selectOption({ label: "FSR 4.1.2 Lite 화질 동일" });
  await btn("다운로드 및 적용").click();
  await card.getByText(/화질 동일 · 2026-11-22 · 최신 빌드/).waitFor();
  assert.equal((await calls("check")).length, quiet);

  // Downloaded from the card while the game's own page is open.
  await open({ newest: "dll-2099-01-02", build: "cyboman-4.1.2l-lossy-igpu-rdna2-20261122" });
  await btn("옵티").click();
  await openStellar();
  await page.evaluate(() => {
    const el = document.createElement("div");
    el.id = "manager";
    document.body.append(el);
    window.showManager();
  });
  await btn(/최신 고속 빌드로 업데이트/).waitFor();
  await btn("다운로드").click();
  await page.waitForTimeout(200);
  await btn(/최신 고속 빌드로 업데이트/).click();
  await modal.getByText(/이미 받은 파일을 사용/).waitFor();
  await btn("취소").click();
  // A change belongs to the game, not to the tab it was started on.
  const EXACT = "FSR 4.1.2 Lite 화질 동일", LOSSY = "FSR 4.1.2 Lite 속도 우선";
  const held = async (values) => {
    await open({ backend: "xess", hold: true, ...values });
    await page.evaluate(() => {
      // A second game beside the first, and a count of every read of either.
      const first = window.rpc.list_all_games;
      const path = "/games/two";
      window.rpc.list_all_games = async () => {
        const [game] = await first();
        return [game, { ...game, name: "Second Title", path, install_path: path, appid: "2358720" }];
      };
      for (const name of ["get_game", "read_config"]) {
        const read = window.rpc[name];
        window.rpc[name] = async (dir, ...rest) => {
          window.m.calls.push([name, dir]);
          const value = await read(dir, ...rest);
          if (dir !== path) return value;
          if (name === "get_game") return { ...value, name: "Second Title", path, target: path, appid: "2358720",
            install: { ...value.install, path, revision: "second" } };
          return { ...value, revision: "second", values: { ...value.values,
            Upscalers: { Dx12Upscaler: "fsr22", Dx11Upscaler: "fsr22", VulkanUpscaler: "fsr22" } } };
        };
      }
    });
    await manager();
    await settled("XeSS");
    await ready("AMD 기본 DLL");
  };
  const tab = (name) => page.evaluate((id) => window.showTab(id), name);
  const accept = async () => {
    await btn("다운로드 및 적용").click();
    await page.waitForFunction(() => !!window.m.release);
  };
  const applies = async () => (await calls("apply")).map((c) => [c[1], c[3]]);
  const openManual = async () => {
    await tab("install");
    await btn(/버전 변경/).click();
    await btn("화질 동일 빌드 적용").waitFor();
    await page.waitForTimeout(150);
  };
  // Every control that could start another change, tried while one is running.
  const refused = async () => {
    await page.waitForTimeout(150);
    await list.selectOption({ label: LOSSY });
    await list.selectOption({ label: "FSR 2.2.1" });
    await page.waitForTimeout(100);
    assert.equal(await modal.count(), 0);
    assert.equal(await shown(), "XeSS");
    assert.equal(await page.evaluate(() => window.m.saves), 0);
    assert.deepEqual(await applies(), [["/games/stellar", "sdk-bundled-1"]]);
  };
  const finish = () => page.evaluate(() => window.m.release());

  // From the Quick Access panel, as when it is pulled up over the page.
  const pickGame = async (path) => {
    if (await page.locator(".optiLibrary").count() === 0) {
      await page.evaluate(() => window.hidePanel(false));
      await btn("옵티").click();
      const games = page.locator(".optiStrip button", { hasText: "게임" });
      await page.locator(".optiQuick").waitFor();
      if (await games.count()) await games.last().click();
    }
    await page.waitForTimeout(260);
    await page.locator(`.optiLibrary [data-game-path="${path}"] button`).first().click();
  };
  for (const lose of [false, true]) {
    // Started in the manual installer, finished while the settings are open.
    await held({ lose });
    await openManual();
    await btn("화질 동일 빌드 적용").click();
    await accept();
    await tab("basic");
    await list.waitFor();
    await refused();
    await finish();
    await settled(EXACT);
    await ready("화질 동일 · 2026-11-22");
    // The lock ends with the change.
    await page.waitForTimeout(200);
    await list.selectOption({ label: LOSSY });
    await modal.waitFor();
    await btn("취소").click();

    // Started in the settings, finished while another tab is open.
    await held({ lose });
    await list.selectOption({ label: EXACT });
    await accept();
    await openManual();
    await btn("속도 우선 빌드 적용").click();
    assert.equal(await modal.count(), 0);
    await tab("basic");
    await refused();
    await tab("install");
    await list.waitFor({ state: "detached" });
    await clear();
    await finish();
    await page.waitForFunction(() => window.m.calls.some((c) => c[0] === "read_config"));
    await page.waitForTimeout(150);
    assert.deepEqual(await calls("get_game", "read_config"),
      [["get_game", "/games/stellar"], ["read_config", "/games/stellar"]]);
    await tab("basic");
    await settled(EXACT);
    await ready("화질 동일 · 2026-11-22");

    // Another game opened meanwhile is neither locked nor read again.
    await held({ lose });
    await list.selectOption({ label: EXACT });
    await accept();
    await pickGame("/games/two");
    await settled("FSR 2.2.1");
    await ready("AMD 기본 DLL");
    await page.waitForTimeout(200);
    await list.selectOption({ label: LOSSY });
    await modal.waitFor();
    await btn("취소").click();
    await clear();
    await finish();
    await page.waitForTimeout(300);
    assert.deepEqual(await calls("get_game", "read_config"), []);
    assert.equal(await shown(), "FSR 2.2.1");

    // Back on the first game before its change ended: still locked there, also
    // after a second round trip, while the other game stays free.
    await held({ lose });
    await list.selectOption({ label: EXACT });
    await accept();
    for (let visit = 0; visit < 2; visit++) {
      await pickGame("/games/two");
      await settled("FSR 2.2.1");
      await ready("AMD 기본 DLL");
      await page.waitForTimeout(200);
      await list.selectOption({ label: LOSSY });
      await modal.waitFor();
      await btn("취소").click();
      await pickGame("/games/stellar");
      await settled("XeSS");
      await ready("AMD 기본 DLL");
      await refused();
    }
    await openManual();
    await btn("속도 우선 빌드 적용").click();
    assert.equal(await modal.count(), 0);
    await tab("basic");
    await finish();
    // Its new page is told, and the lock ends with the change.
    await settled(EXACT);
    await ready("화질 동일 · 2026-11-22");
    await page.waitForTimeout(200);
    await set({ hold: false, lose: false });
    await list.selectOption({ label: LOSSY });
    await btn("다운로드 및 적용").click();
    await settled(LOSSY);
    assert.equal((await applies()).length, 2);
  }
  // A reply that never came is given up. The retry owns the lock from then on,
  // on a new page and, by the timer, on the page that was never left.
  for (const left of [true, false]) {
    await held({});
    const saving = page.getByText("저장 중…", { exact: true });
    const pass = (ms) => page.evaluate((n) => window.passTime(n), ms);
    await page.evaluate(() => {
      const now = Date.now, timers = [];
      const start = window.setTimeout;
      let ahead = 0;
      window.setTimeout = (run, ms, ...rest) => {
        if (ms < 600000) return start(run, ms, ...rest);
        const id = start(() => {}, 0);
        timers.push({ run, at: now() + ahead + ms, id });
        return id;
      };
      const stop = window.clearTimeout;
      window.clearTimeout = (id) => {
        const at = timers.findIndex((t) => t.id === id);
        if (at >= 0) timers.splice(at, 1);
        stop(id);
      };
      Date.now = () => now() + ahead;
      window.sleepTime = (ms) => { ahead += ms; };
      window.passTime = (ms) => {
        ahead += ms;
        for (const t of [...timers]) if (t.at <= now() + ahead) { timers.splice(timers.indexOf(t), 1); t.run(); }
      };
    });
    await list.selectOption({ label: EXACT });
    await accept();
    const old = await page.evaluateHandle(() => window.m.release);
    await saving.waitFor();
    if (left) {
      // The clock alone must do: timers stand still while the device sleeps.
      await pickGame("/games/two");
      await settled("FSR 2.2.1");
      await page.evaluate(() => window.sleepTime(610000));
      await pickGame("/games/stellar");
    } else {
      await pass(590000);
      assert.equal(await saving.count(), 1);
      await clear();
      await pass(20000);
      // What the lost request did is read from the files.
      await page.waitForFunction(() => ["get_game", "read_config"].every((n) => window.m.calls.some((c) => c[0] === n)));
    }
    await settled("XeSS");
    await ready("AMD 기본 DLL");
    await page.waitForTimeout(300);
    assert.equal(await saving.count(), 0);
    await clear();
    await list.selectOption({ label: LOSSY });
    await page.evaluate(() => { window.m.release = null; });
    await accept();
    // The late answer to the first request, while the retry is running. The
    // files it was meant for have not changed in this model, so it succeeds.
    await page.evaluate((reply) => {
      const m = window.m, build = m.build, ini = m.ini;
      window.testToasts.length = 0;
      const second = m.release;
      reply();
      return new Promise((done) => setTimeout(done, 300)).then(() => {
        Object.assign(m, { build, ini, previous: null, backend: "xess", release: second });
      });
    }, old);
    const toasts = () => page.evaluate(() => JSON.stringify(window.testToasts));
    assert.equal(await toasts(), JSON.stringify(["게임 화면에서 현재 적용된 빌드를 확인하세요."]));
    assert.equal(await saving.count(), 1, "the retry is still running");
    await list.selectOption({ label: EXACT });
    await page.waitForTimeout(100);
    assert.equal(await modal.count(), 0);
    await set({ hold: false });
    await finish();
    await settled(LOSSY);
    await ready("속도 우선 · 2026-11-22");
    await page.waitForTimeout(300);
    assert.match(await toasts(), /다음 게임 실행부터 적용됩니다/);
    assert.equal(await saving.count(), 0);
    await pickGame("/games/two");
    await settled("FSR 2.2.1");
    await pickGame("/games/stellar");
    await settled(LOSSY);
    await ready("속도 우선 · 2026-11-22");
    await page.waitForTimeout(300);
    assert.equal(await saving.count(), 0);
    await list.selectOption({ label: EXACT });
    await modal.waitFor();
    await btn("취소").click();
  }

  // A profile being restored locks its game the same way.
  await held({ hold: false });
  await page.evaluate(() => {
    const row = (slot, saved) => ({ slot, saved, changes: saved ? [{ id: "FSR.UpscalerIndex", before: "0", after: "1" }] : [] });
    window.rpc.config_profiles = async (_dir, _path, _name, action) => {
      window.m.calls.push(["profile", action]);
      if (action === "restore") {
        await new Promise((resolve) => { window.m.release = resolve; });
        window.m.backend = "fsr22";
      }
      return { ok: true, revision: "p", count: 1, slots: [row("A", true), row("B", false)] };
    };
  });
  await btn("화질·FPS 프로필 A/B").click();
  await btn("비교 · 1개").click();
  await btn("A 적용").click();
  await page.waitForFunction(() => !!window.m.release);
  await pickGame("/games/two");
  await settled("FSR 2.2.1");
  await pickGame("/games/stellar");
  await settled("XeSS");
  await page.waitForTimeout(200);
  await list.selectOption({ label: EXACT });
  await page.waitForTimeout(100);
  assert.equal(await modal.count(), 0);
  await finish();
  await settled("FSR 2.2.1");
  await ready("AMD 기본 DLL");
  await page.waitForTimeout(200);
  await list.selectOption({ label: EXACT });
  await modal.waitFor();
  await btn("취소").click();
  assert.equal((await calls("profile")).filter((c) => c[1] === "restore").length, 1);
  assert.deepEqual(errors, []);
  console.log("FSR 4 Lite modes, update notices, download, skip, later, offline, running game, cancel, failure and changes across tabs and games passed.");
}
