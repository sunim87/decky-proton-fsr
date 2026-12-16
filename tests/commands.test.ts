import test from "node:test";
import assert from "node:assert/strict";
import { combine, defaults, forProfile, lsfgIssue, parts, settings, type Settings, type Status } from "../src/commands";

const deck: Status = {
  ok: true,
  state: "installed",
  message: "",
  path: "/home/deck/.local/share/decky-fsr/4.1.2/amdxcffx64.dll",
  makopath: "/home/deck/.local/bin/mako-run",
  mako: true,
  lsfg: true,
  lsfgLayer: true,
  lsfgDll: true,
  lsfgProfile: false,
  protons: [],
};
const upgrade = "PROTON_FSR4_UPGRADE=" + deck.path;
test("Decky LSFG checks its wrapper, layer, configured DLL and per-game profile independently", () => {
  const registered = { ...deck, lsfgProfile: true };
  assert.equal(lsfgIssue("lsfg", registered), undefined);
  for (const [key, message] of [
    ["lsfg", /래퍼/],
    ["lsfgLayer", /레이어/],
    ["lsfgDll", /DLL/],
    ["lsfgProfile", /프로필/],
  ] as const) {
    const issue = lsfgIssue("lsfg", { ...registered, [key]: false });
    assert.equal(issue?.block, true);
    assert.match(issue!.message, message);
  }
  assert.match(lsfgIssue("lsfg", { ...deck, lsfgProfile: null })!.message, /프로필을 확인할 수 없습니다/);
  assert.match(lsfgIssue("lsfg", { ...registered, lsfgDll: null })!.message, /DLL 경로를 확인할 수 없습니다/);
});
test("manual LSFG checks the layer but does not require a wrapper or game profile", () => {
  const manual = { ...deck, lsfg: false, lsfgProfile: false };
  assert.equal(lsfgIssue("manual", manual), undefined);
  assert.match(lsfgIssue("manual", { ...manual, lsfgLayer: false })!.message, /레이어/);
  assert.match(lsfgIssue("manual", { ...manual, lsfgDll: false })!.message, /DLL/);
  assert.equal(lsfgIssue("mako", { ...manual, lsfgLayer: false }), undefined);
  assert.equal(lsfgIssue("keep", { ...manual, lsfgLayer: false }), undefined);
});
test("Proton GPU controls only treat literal 0 as disabled", () => {
  for (const word of [
    "PROTON_USE_OPTISCALER=false",
    "PROTONFIXES_DISABLE_UPSCALERS=off",
    "PROTON_USE_OPTISCALER=no",
  ])
    assert.throws(() => combine(word + " %command%", defaults, deck));
});
const lite = upgrade + " PROTON_FSR4_MODEL=int8_lite";
const plan = (base: string, overrides: Partial<Settings> = {}) => combine(base, settings(overrides), deck);

test("an automatic profile suppresses saved renderers without changing the stored preferences", () => {
  const registered = { ...deck, lsfgProfile: true };
  for (const renderer of ["mako", "lsfg", "manual", "keep"] as const) {
    const saved = settings({ renderer, mlfg: renderer === "keep", hud: true, multiplier: 4 });
    const before = { ...saved };
    assert.equal(forProfile(saved, registered).renderer, "keep");
    assert.equal(parts(saved, registered).standalone, lite + " PROTON_FSR4_INDICATOR=1 %command%");
    assert.deepEqual(forProfile(saved, deck), before);
    assert.deepEqual(forProfile(saved, { ...deck, lsfgProfile: null }), before);
    assert.deepEqual(saved, before);
  }
});

test("automatic LSFG does not need the launch wrapper and keeps explicit opt-outs and game arguments", () => {
  const registered = { ...deck, lsfg: false, lsfgProfile: true };
  const base = "DISABLE_LSFGVK=1 MANGOHUD=1 LSFGVK_ENV=1 LSFGVK_MULTIPLIER=4 " +
    "/home/old/.local/bin/mako-run ~/.lsfg %command% -dx12 ~/.lsfg";
  const clean = combine(base, settings({ renderer: "manual" }), registered);
  assert.equal(clean.text, lite + " DISABLE_LSFGVK=1 MANGOHUD=1 %command% -dx12 ~/.lsfg");
  assert.deepEqual(clean.changes, ["LSFGVK_ENV", "LSFGVK_MULTIPLIER", "MAKO", "LSFG"]);
  assert.deepEqual(combine(base, settings({ renderer: "mako", fsr: false }), registered), {
    text: base, changes: [],
  });
  assert.throws(() => combine("mako-run --profile game %command%", defaults, registered), /래퍼/);
});

test("the default clipboard command and an empty game's options agree", () => {
  const expected = lite + " %command%";
  assert.equal(parts(defaults, deck).standalone, expected);
  assert.deepEqual(plan(""), { text: expected, changes: [] });
});

test("each explicit model supports both variable names without doubling them", () => {
  for (const model of ["int8_lite", "int8_rdna2", "int8", "fp8"] as const) {
    for (const alias of [true, false]) {
      const key = alias ? "FSR4_MODEL" : "PROTON_FSR4_MODEL";
      assert.equal(
        plan("", { model, alias, hud: true }).text,
        upgrade + " " + key + "=" + model + " PROTON_FSR4_INDICATOR=1 %command%",
      );
    }
  }
});

test("버전 표시 emits one indicator only when FSR and the HUD are enabled", () => {
  const stale = "PROTON_FSR4_INDICATOR=0 FSR4_INDICATOR=1 PROTON_FSR4_INDICATOR=1 %command%";
  for (const model of ["auto", "int8_lite"] as const) {
    const prefix = model === "auto" ? upgrade : lite;
    const expected = prefix + " PROTON_FSR4_INDICATOR=1 %command%";
    assert.equal(parts(settings({ model, hud: true }), deck).standalone, expected);
    assert.equal(plan(stale, { model, hud: true }).text, expected);
    assert.equal(plan(stale, { model, hud: false }).text, prefix + " %command%");
  }
  assert.equal(parts(settings({ fsr: false, hud: true }), deck).standalone, "%command%");
});

test("automatic model and built-in source clear the prior alias and path", () => {
  const base = "FSR4_MODEL=int8 PROTON_FSR4_UPGRADE='/old path/test.dll' %command%";
  assert.equal(plan(base, { model: "auto", builtin: true }).text, "PROTON_FSR4_UPGRADE=1 %command%");
});

test("stale managed aliases are replaced once and reported separately from game arguments", () => {
  const args = "FSR4_MODEL=fp8 --label 'FSR4_MODEL=saved'";
  const stale = ["FSR4_MODEL", "PROTON_FSR4_MODEL", "FSR4_UPGRADE", "FSR_WATERMARK", "PROTON_MLFG_UPGRADE"];
  const base =
    "FSR4_MODEL=fp8 PROTON_FSR4_MODEL=int8 FSR4_MODEL=int8 FSR4_UPGRADE=0 " +
    "FSR_WATERMARK=1 PROTON_MLFG_UPGRADE=1 %command% " +
    args;
  const result = plan(base);
  assert.equal(result.text, lite + " %command% " + args);
  assert.deepEqual(result.changes.sort(), stale.sort());
});

test("argument-only launch options stay after the inserted Steam placeholder", () => {
  const args = "-dx12 -windowed --name \"공 백\" --empty '' --path save\\ slot";
  assert.equal(plan(args).text, lite + " %command% " + args);
});

test("quoting, escaped spaces, existing wrappers and game arguments survive a merge", () => {
  const prefix = "WINEDLLOVERRIDES=\"dxgi=n,b;winmm=n,b\" TITLE='a & b' gamemoderun";
  const suffix = '--path \'게임 폴더\' --other a\\ b --name "a\\"b"';
  assert.equal(
    plan(prefix + " %command% " + suffix, { renderer: "lsfg" }).text,
    lite + " " + prefix + " ~/.lsfg %command% " + suffix,
  );
});

test("FSR-only edits preserve a previously configured frame generator", () => {
  for (const base of [
    deck.makopath + " %command% -dx12",
    "~/.lsfg %command%",
    "LSFGVK_ENV=1 LSFGVK_MULTIPLIER=3 %command%",
  ])
    assert.equal(plan(base).text, lite + " " + base);
});

test("no selected feature means an exact no-op even on an opaque command", () => {
  const base = "  bash -c 'echo custom && exit'  %command% ";
  assert.deepEqual(plan(base, { fsr: false }), { text: base, changes: [] });
});

test("renderer-only mode leaves existing FSR and unrelated assignments intact", () => {
  const base = "PROTON_FSR4_MODEL=fp8 DXVK_HDR=0 mangohud %command% -skip";
  assert.equal(
    plan(base, { fsr: false, renderer: "mako" }).text,
    "PROTON_FSR4_MODEL=fp8 DXVK_HDR=0 mangohud " + deck.makopath + " %command% -skip",
  );
});

test("profile wrappers replace one another without stacking or touching suffix tokens", () => {
  const mako = plan("MANGOHUD=1 ~/.lsfg %command% ~/.lsfg", { renderer: "mako" });
  assert.equal(mako.text, lite + " MANGOHUD=1 " + deck.makopath + " %command% ~/.lsfg");
  assert.ok(mako.changes.includes("LSFG"));
  const lsfg = plan(mako.text, { renderer: "lsfg" });
  assert.equal(lsfg.text, lite + " MANGOHUD=1 ~/.lsfg %command% ~/.lsfg");
  assert.ok(lsfg.changes.includes("MAKO"));
});

test("legacy and absolute wrapper spellings are identified before changing generators", () => {
  for (const wrapper of [
    "~/lsfg",
    "~/.local/bin/lsfg-vk-experimental",
    "$HOME/.lsfg",
    "/home/deck/.lsfg",
    "/home/deck/lsfg",
    "/home/deck/.local/bin/lsfg",
    "/home/deck/.local/bin/lsfg-vk-experimental",
  ]) {
    const result = plan(wrapper + " %command%", { renderer: "mako" });
    assert.equal(result.text, lite + " " + deck.makopath + " %command%", wrapper);
  }
  for (const wrapper of [
    "mako-run",
    "mako-launch",
    "~/.local/bin/mako-run",
    "$HOME/.local/bin/mako-launch",
    "/home/deck/.local/bin/mako-launch",
  ]) {
    const result = plan(wrapper + " %command%", { renderer: "lsfg" });
    assert.equal(result.text, lite + " ~/.lsfg %command%", wrapper);
  }
});

test("LSFG replaces MAKO copied from another device's home, including quoted paths", () => {
  const other = {
    ...deck,
    path: "/var/home/alice/.local/share/decky-fsr/4.1.2/amdxcffx64.dll",
    makopath: "/var/home/alice/.local/bin/mako-run",
  };
  for (const old of [
    "/home/deck/.local/bin/mako-run",
    "'/var/home/이전 사용자/.local/bin/mako-launch'",
    '"/home/old user/.local/bin/mako-run"',
  ]) {
    const base = "MANGOHUD=1 gamemoderun " + old + " %command% --file " + old;
    const result = combine(base, settings({ renderer: "lsfg" }), other);
    assert.equal(
      result.text,
      "PROTON_FSR4_UPGRADE=" +
        other.path +
        " PROTON_FSR4_MODEL=int8_lite MANGOHUD=1 gamemoderun ~/.lsfg %command% --file " +
        old,
    );
    assert.deepEqual(result.changes, ["MAKO"]);
  }
});

test("an inherited MAKO wrapper is preserved for FSR only and removed for manual LSFG", () => {
  const old = "/var/home/other/.local/bin/mako-run";
  const base = old + " env LIMIT=5 %command% -dx12";
  assert.equal(plan(base).text, lite + " " + base);
  const manual = settings({ renderer: "manual" });
  assert.deepEqual(plan(base, manual), {
    text: parts(manual, deck).flags.join(" ") + " env LIMIT=5 %command% -dx12",
    changes: ["MAKO"],
  });
});

test("an old MAKO path must be an unambiguous wrapper before replacement", () => {
  const old = "/home/old/.local/bin/mako-launch";
  const swap = (base: string) => plan(base, { renderer: "lsfg" });
  assert.throws(() => swap(old + " -dx12"), /%command%/);
  assert.throws(() => swap(old + " --profile game %command%"), /래퍼/);
  assert.throws(() => swap("tool --config " + old + " %command%"), /래퍼/);
  for (const value of ["FILE=" + old, old + "-custom", "/opt/tools/mako-run", "/home/old/bin/mako-run"]) {
    assert.deepEqual(swap(value + " %command%"), {
      text: lite + " " + value + " ~/.lsfg %command%",
      changes: [],
    });
  }
});

test("MAKO replaces copied LSFG home paths and leaves matching game arguments alone", () => {
  for (const old of [
    "/home/alice/.lsfg",
    '"/var/home/이전 사용자/lsfg"',
    "'/home/이전 사용자/.local/bin/lsfg'",
    "/var/home/alice/.local/bin/lsfg-vk-experimental",
  ]) {
    const base = "gamemoderun " + old + " env LIMIT=5 %command% --file " + old;
    const expected = lite + " gamemoderun " + deck.makopath + " env LIMIT=5 %command% --file " + old;
    assert.deepEqual(plan(base, { renderer: "mako" }), { text: expected, changes: ["LSFG"] });
    assert.equal(plan(base).text, lite + " " + base);
    assert.equal(plan(expected, { renderer: "mako" }).text, expected);
  }
});

test("MAKO refuses ambiguous LSFG arguments and preserves unrecognized paths", () => {
  const swap = (base: string) => plan(base, { renderer: "mako" });
  assert.throws(() => swap("/home/old/.lsfg --profile game %command%"), /래퍼/);
  assert.throws(() => swap("tool --config '/var/home/이전 사용자/.lsfg' %command%"), /래퍼/);
  for (const value of [
    "FILE=/home/old/.lsfg",
    "/home/old/.lsfg-custom",
    "/home/old/game/.lsfg",
    "/var/home/old/bin/lsfg",
    "/opt/tools/.lsfg",
  ]) {
    assert.deepEqual(swap(value + " %command%"), {
      text: lite + " " + value + " " + deck.makopath + " %command%",
      changes: [],
    });
  }
});

test("previously stacked launchers are collapsed in either order without removing other commands", () => {
  const mako = "'/var/home/old device/.local/bin/mako-run'";
  const lsfg = "/home/old/.lsfg";
  for (const pair of [mako + " " + lsfg, lsfg + " " + mako]) {
    const base = "gamemoderun " + pair + " %command% -dx12";
    for (const renderer of ["mako", "lsfg", "manual"] as const) {
      const result = plan(base, { renderer });
      assert.equal(result.text, plan("gamemoderun %command% -dx12", { renderer }).text);
      assert.deepEqual(result.changes.sort(), ["LSFG", "MAKO"]);
    }
    assert.equal(plan(base).text, lite + " " + base);
  }
  assert.throws(() => plan(mako + " --arg " + lsfg + " %command%", { renderer: "mako" }), /래퍼/);
});

test("manual LSFG uses fractional flow scale and replaces prior WSI, profile and wrapper", () => {
  const base = "ENABLE_GAMESCOPE_WSI=1 LSFGVK_PROFILE='My game' ~/.lsfg %command%";
  const result = plan(base, { renderer: "manual", scale: 75, multiplier: 3, noFP16: true });
  assert.equal(
    result.text,
    lite +
      " LSFGVK_ENV=1 LSFGVK_MULTIPLIER=3 LSFGVK_FLOW_SCALE=0.75 " +
      "LSFGVK_PERFORMANCE_MODE=1 LSFGVK_NO_FP16=1 ENABLE_GAMESCOPE_WSI=0 %command%",
  );
  for (const key of ["LSFGVK_PROFILE", "LSFG", "ENABLE_GAMESCOPE_WSI"])
    assert.ok(result.changes.includes(key));
});

test("opting out of the WSI workaround retains the user's WSI override", () => {
  const base = "ENABLE_GAMESCOPE_WSI=1 LSFGVK_MULTIPLIER=5 %command%";
  const result = plan(base, { fsr: false, renderer: "manual", performance: false, wsi: false });
  assert.equal(
    result.text,
    "LSFGVK_ENV=1 LSFGVK_MULTIPLIER=2 LSFGVK_FLOW_SCALE=0.8 ENABLE_GAMESCOPE_WSI=1 %command%",
  );
});

test("applying the same options again produces no additional wrappers or flags", () => {
  for (const renderer of ["keep", "mako", "lsfg", "manual"] as const) {
    const options = { renderer, alias: true, hud: true };
    const once = plan("FOO='one two' gamemoderun %command% -log", options).text;
    assert.equal(plan(once, options).text, once);
  }
});

test("MLFG works alone and rejects existing or forced frame generation conflicts", () => {
  assert.equal(plan("", { mlfg: true }).text, lite + " PROTON_MLFG_UPGRADE=1 %command%");
  for (const prefix of [deck.makopath, "~/.lsfg", "LSFGVK_ENV=1"])
    assert.throws(() => plan(prefix + " %command%", { mlfg: true }), /MLFG/);
  for (const renderer of ["lsfg", "manual", "mako"] as const) {
    assert.equal(settings({ renderer, mlfg: true }).mlfg, false);
    assert.throws(() => parts({ ...defaults, renderer, mlfg: true }, deck), /MLFG/);
  }
});

test("enabled incompatible Proton features block an FSR merge", () => {
  for (const key of ["PROTONFIXES_DISABLE_UPSCALERS", "PROTON_USE_OPTISCALER"]) {
    assert.throws(() => plan(key + "=1 %command%"), new RegExp(key));
    assert.equal(plan(key + "=0 %command%").text, lite + " " + key + "=0 %command%");
  }
});

test("ambiguous Steam placeholders and bare environment assignments fail closed", () => {
  for (const base of [
    "%command% %command%",
    "'%command%'",
    "prefix%command%",
    "EXTRA=1 -dx12",
    "~/.lsfg -dx12",
  ])
    assert.throws(() => plan(base), /%command%/);
});

test("nested shells, shell syntax, broken quoting and wrapper arguments are refused", () => {
  for (const base of [
    "bash -c %command%",
    "flatpak run %command%",
    "mako-run --profile x %command%",
    "echo test && %command%",
    "FOO=$(id) %command%",
    'X="\x60id\x60" %command%',
    "%command% > log",
    "FOO=1\n%command%",
    "%command% 'open",
    "%command% a\\",
  ])
    assert.throws(() => plan(base, { renderer: "lsfg" }), Error, base);
});

test("env resets and unsets cannot silently cancel the generated flags", () => {
  for (const prefix of [
    "env -i",
    "env --ignore-environment",
    "env -u PROTON_FSR4_MODEL",
    "env --unset=FSR4_MODEL",
    "env --unset PROTON_FSR4_UPGRADE",
  ])
    assert.throws(() => plan(prefix + " %command%"), Error, prefix);
});

test("ordinary env assignments remain valid and env-like game arguments are untouched", () => {
  const base = "env TITLE='two words' %command% -i -u username --unset=flag";
  assert.equal(plan(base).text, lite + " " + base);
});

test("MAKO respects an explicit env closer to the game, and complex wrapper arguments stop automatic edits", () => {
  const v = plan("mangohud env LIMIT=5 %command%", { renderer: "mako" });
  assert.equal(v.text, lite + " mangohud " + deck.makopath + " env LIMIT=5 %command%");
  assert.equal(plan(v.text, { renderer: "mako" }).text, v.text);
  assert.throws(() => plan("gamescope --env PROTON_FSR4_MODEL=fp8 -- %command%"));
  assert.throws(() => plan("mako-run /custom/script %command%", { renderer: "lsfg" }));
});

test("DLL and wrapper paths are quoted for the shell and survive reapplication", () => {
  const custom = {
    ...deck,
    path: "/home/O'Neil/my folder/amdxcffx64.dll",
    makopath: "/home/테스트 계정/.local/bin/mako-run",
  };
  const opts = settings({ renderer: "mako" });
  const expected =
    "PROTON_FSR4_UPGRADE='/home/O'\\''Neil/my folder/amdxcffx64.dll' " +
    "PROTON_FSR4_MODEL=int8_lite '/home/테스트 계정/.local/bin/mako-run' %command%";
  assert.equal(parts(opts, custom).standalone, expected);
  assert.equal(combine(expected, opts, custom).text, expected);
});

test("invalid paths cannot inject placeholders or break the generated command", () => {
  for (const path of ["", "relative.dll", "/x:%command%", "/x\ncmd", "/x\0bad", "/%command%"]) {
    assert.throws(() => parts(defaults, { ...deck, path }));
    assert.throws(() => parts(settings({ renderer: "mako" }), { ...deck, makopath: path }));
  }
});

test("invalid stored values never become executable tokens or mutate defaults", () => {
  const raw = JSON.parse(
    '{"model":"constructor","renderer":"__proto__","scale":999,' +
      '"multiplier":"2; other","hud":"true","fsr":0,"extra":"evil"}',
  );
  const sanitized = settings(raw);
  assert.deepEqual(sanitized, defaults);
  sanitized.hud = true;
  assert.equal(defaults.hud, false);
});
