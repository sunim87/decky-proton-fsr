import test from "node:test";
import assert from "node:assert/strict";
import { frameEdit, launchChanges, launchLabels, profileWarning, optionWarnings, inspectOptions, combine, defaults, forProfile, lsfgIssue, parts, settings, type Settings, type Status } from "../src/commands";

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
test("restoring actual MAKO and LSFG options checks conflicts without treating arguments as wrappers", () => {
  const profile = {...deck, lsfgProfile:true};
  assert.match(inspectOptions(deck.makopath+" %command%",profile).restoreBlock,/MAKO.*LSFG/);
  assert.match(inspectOptions('mako-run "%command%"',profile).restoreBlock,/MAKO/);
  assert.match(inspectOptions("MLFG_UPGRADE=1 %command%",profile).restoreBlock,/프레임 생성/);
  assert.match(inspectOptions("~/.lsfg mako-run %command%",deck).restoreBlock,/프레임 생성/);
  assert.match(inspectOptions("mako-run %command%",{...deck,lsfgProfile:null}).restoreBlock,/프로필/);
  assert.equal(inspectOptions("~/.lsfg %command%",profile).restoreBlock,"");
  assert.equal(inspectOptions("mako-run %command%",deck).restoreBlock,"");
  assert.equal(inspectOptions("env --chdir mako-run %command% --title mako-run",profile).restoreBlock,"");
});
test("only a specific MAKO auto-profile alert covers the duplicate warning", () => {
  const profile = {...deck,lsfgProfile:true};
  const warning = "MAKO와 LSFG-VK 동시 지정";
  const restored = inspectOptions("mako-run %command% -dx11 -dx12",profile);
  assert.equal(restored.coveredWarning,warning);
  assert.deepEqual(restored.warnings,[warning,"DX11 · DX12 동시 지정"]);
  assert.equal(inspectOptions("mako-run ~/.lsfg %command%",deck).coveredWarning,undefined);
  const missing = inspectOptions(upgrade+" mako-run %command%",{...profile,state:"missing"});
  assert.equal(missing.coveredWarning,undefined);
  assert.deepEqual(missing.warnings,[warning]);
});
test("only an exact missing shared DLL reference blocks restoration", () => {
  const missing: Status = {...deck, state:"missing"};
  assert.equal(inspectOptions(upgrade+" %command%",deck).restoreBlock,"");
  assert.match(inspectOptions(upgrade+" %command%",missing).restoreBlock,/공용 DLL/);
  assert.match(inspectOptions('FSR4_UPGRADE="'+deck.path+'" %command%',missing).restoreBlock,/공용 DLL/);
  assert.equal(inspectOptions(upgrade+".user %command%",missing).restoreBlock,"");
  assert.equal(inspectOptions("%command% --title "+upgrade,missing).restoreBlock,"");
});
test("DeckyHubFix2 shared DLL restore checks SteamOS home aliases without expanding literal text", () => {
  const missing: Status = {...deck, state:"missing"};
  for (const home of ["~", "$HOME", '"${HOME}"', "/var/home/deck", "/home/deck/."]) {
    const source = upgrade.replace("/home/deck", home) + " %command%";
    assert.equal(inspectOptions(source,missing).missingDll,true,source);
  }
  for (const home of ["'~'", "'$HOME'", "/home/other", "/tmp/../home/deck"])
    assert.equal(inspectOptions(upgrade.replace("/home/deck", home)+" %command%",missing).missingDll,false,home);
});
test("DeckyHubFix2 quoted Steam placeholders separate applied features from game arguments", () => {
  for (const pivot of ['"%command%"', "'%command%'"]) {
    const original = pivot + " --title mako-run";
    const after = "PROTON_FSR4_MODEL=int8_lite ~/.lsfg " + original;
    assert.deepEqual(launchLabels(original,after), ["FSR 4 · INT8 Lite","LSFG-VK"]);
    assert.deepEqual(launchChanges(original,after), {
      added:["업스케일러 모델","LSFG-VK"], removed:[], modified:[], kept:["게임 인수"],
    });
    assert.throws(() => combine(after,defaults,deck), /따옴표/);
  }
});
test("compare actual launch prefixes and preserve mod and external wrapper labels", () => {
  const original = 'WINEDLLOVERRIDES="dxgi=n,b" ~/.lsfg %command% -title "MAKO"';
  const target = upgrade + " PROTON_FSR4_MODEL=int8_lite " + original;
  const kept = ["DLL 우선순위", "LSFG-VK", "게임 인수"];
  assert.deepEqual(launchChanges(original,target), {
    added:["FSR 4","업스케일러 모델"], removed:[], modified:[], kept,
  });
  assert.deepEqual(launchChanges(target,original), {
    added:[], removed:["FSR 4","업스케일러 모델"], modified:[], kept,
  });
  assert.deepEqual(launchChanges(target, target.replace("int8_lite","int8"))?.modified, ["업스케일러 모델"]);
  assert.deepEqual(launchChanges("-dx12", "env -C ~/.lsfg mako-run %command% -dx12"), {
    added:["기타 옵션","MAKO"], removed:[], modified:[], kept:["게임 인수"],
  });
  assert.equal(launchChanges('bad="open',target),null);
});
test("Decky LSFG checks its wrapper, layer, configured DLL and per-game profile independently", () => {
  const registered = { ...deck, lsfgProfile: true };
  assert.equal(lsfgIssue("lsfg", registered), undefined);
  assert.equal(lsfgIssue("lsfg", deck), undefined);
  assert.equal(lsfgIssue("lsfg",{...deck,lsfgDll:null})?.block,true);
  assert.equal(lsfgIssue("lsfg",{...deck,lsfgProfile:null})?.block,true);
  for (const [key, message] of [
    ["lsfg", /래퍼/],
    ["lsfgLayer", /레이어/],
    ["lsfgDll", /DLL/],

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

test("ComboFix3 no placeholder must not silently turn a launcher into a game argument", () => {
  for (const original of ["gamescope -f", "gamemoderun", "/usr/bin/mangohud --dlsym",
      "bash -c run", "'/path with spaces/wrapper' --verbose", "custom-wrapper"]) {
    assert.throws(() => plan(original), /%command%/, original);
  }
  for (const base of ["gamescope -f -- %command% -dx12","gamemoderun %command%","/usr/bin/mangohud --dlsym %command%"])
    assert.equal(plan(base).text,lite+" "+base);
  for (const args of ["+fps_max 60",'"My save.sav" -windowed',"42 -fullscreen",'"-dx12"'])
    assert.equal(plan(args).text,lite+" %command% "+args);
});

test("external renderer changes keep quoted switches and +commands on the game side", () => {
  for (const wrapper of ["~/.lsfg", deck.makopath]) {
    for (const args of ['+fps_max 60', '"-windowed" -lang ko', "'+exec' autoexec.cfg", '"My save.sav" -windowed', "42 -fullscreen"]) {
      const before = plan(args).text;
      const change = frameEdit(before, before.replace("%command%", wrapper + " %command%"));
      assert.equal(change?.(args), wrapper + " %command% " + args);
    }
    const add = frameEdit("F=1 %command%", "F=1 " + wrapper + " %command%");
    for (const ambiguous of ["env A=1", "FOO=1", "gamescope -f", "mako-run", "~/.lsfg", "--file *.sav", "'-broken"])
      assert.equal(add?.(ambiguous), undefined, ambiguous);
  }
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

test("env abbreviations and a bare dash after -- cannot clear generated options", () => {
  for (const prefix of [
    "env -- -",
    "gamemoderun env -C /tmp -- -",
    "/usr/bin/env --ignore-e",
    "env --uns=PROTON_FSR4_MODEL",
    "env --un PROTON_FSR4_UPGRADE",
    "env --sp='PROTON_FSR4_MODEL=fp8'",
    "env --split LSFGVK_ENV=0",
  ])
    assert.throws(() => plan(prefix + " %command%", { renderer: "manual" }), /env/, prefix);
  for (const prefix of [
    "env --ignore-signal=TERM",
    "env -a --ignore-e",
    "env -- gamescope -f --",
    "env -- TITLE='-- -' gamemoderun",
  ]) {
    const base = prefix + " %command% --ignore-e --uns=FSR4_MODEL";
    assert.equal(plan(base).text, lite + " " + base);
  }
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

test("MLFG sees old home wrappers but does not mistake explicit disable flags for activation", () => {
  for (const wrapper of ["/var/home/old/.local/bin/mako-run", "/home/old/.lsfg", "/home/old/.local/bin/lsfg"]) {
    assert.throws(() => combine(wrapper+" %command%", {...defaults,mlfg:true},deck), /MLFG/);
  }
  assert.match(combine("DISABLE_LSFGVK=1 %command%", {...defaults,mlfg:true},deck).text,/DISABLE_LSFGVK=1/);
});

test("assignment values ending in executable names never move behind a wrapper", () => {
  for (const assignment of ["SHELL=/bin/sh", "FILE=/tmp/env", "FILE='/tmp/games/flatpak'"]) {
    const expected = lite + " " + assignment + " " + deck.makopath + " %command%";
    const first = plan(assignment + " %command%", { renderer: "mako" });
    assert.equal(first.text, expected);
    assert.equal(plan(first.text, { renderer: "mako" }).text, expected);
  }
});

test("option arguments resembling launchers or Proton settings are not silently removed", () => {
  for (const arg of ["~/.lsfg", "$HOME/.lsfg", "mako-run", "FSR4_MODEL=fp8"]) {
    assert.throws(() => plan("tool --config " + arg + " %command%", { renderer: "manual" }), /래퍼/);
  }
  assert.equal(plan("gamescope -f -- ~/.lsfg %command%", { renderer: "mako" }).text,
    lite + " gamescope -f -- " + deck.makopath + " %command%");
});

test("inline environment options and env split strings cannot bypass conflict checks", () => {
  for (const prefix of [
    "gamescope --env=PROTON_FSR4_MODEL=fp8 --",
    "wrapper --setenv FSR4_MODEL fp8",
    "wrapper -eLSFGVK_ENV=1",
    "env -S 'PROTON_FSR4_MODEL=fp8'",
    "env --split-string=PROTON_FSR4_MODEL=fp8",
    "env -C /tmp -u FSR4_MODEL",
  ]) {
    assert.throws(() => plan(prefix + " %command%", { renderer: "mako" }));
  }
  const base = "tool --env=TITLE=abc -- %command% --env=PROTON_FSR4_MODEL=fp8";
  assert.equal(plan(base).text, lite + " " + base);
  const gamescope = "gamescope -S fit -- env TITLE=abc %command%";
  assert.equal(plan(gamescope).text, lite + " " + gamescope);
});

test("nonbreaking spaces in a game argument remain part of the argument", () => {
  const suffix = "--name 한글\u00a0이름 --title A\u3000B";
  assert.equal(plan(suffix).text, lite + " %command% " + suffix);
});

test("literal game arguments with quoted or escaped wildcard characters stay intact", () => {
  for (const suffix of [
    '--url "https://example.invalid/play?x=4"',
    "--title '한글 ~ $5 *?'",
    "--name a\\*b --pattern \\? --text \\$HOME",
  ]) {
    const first = plan(suffix).text;
    assert.equal(first, lite + " %command% " + suffix);
    assert.equal(plan(first).text, first);
  }
  for (const suffix of ["--glob *.txt", "--path ~/Documents", '--path "$HOME/foo"'])
    assert.throws(() => plan(suffix), /%command%/);
});

test("env option checks end at the program and restart at nested env", () => {
  for (const base of [
    "env LIMIT=5 gamescope -S fit -- %command%",
    "/usr/bin/env -C /tmp gamescope -S stretch -- %command%",
    "env -- gamescope -S integer -- %command%",
  ]) {
    assert.equal(plan(base).text, lite + " " + base);
  }
  for (const prefix of ["env -vi", "env -C /tmp -u FSR4_MODEL", "env LIMIT=5 env -S 'FSR4_MODEL=int8'"])
    assert.throws(() => plan(prefix + " %command%"), /env/);
});

test("generated wrappers are replaceable after standalone launcher switches", () => {
  for (const prefix of [
    "gamescope -f", "/usr/bin/gamescope --fullscreen", "gamescope -W 1280 -H 800 -b",
    "gamescope --env=TITLE=abc", "mangohud --dlsym", "env -v"
  ]) {
    const base = prefix + " %command% -dx12";
    const first = plan(base, { renderer: "mako" }).text;
    assert.equal(plan(first, { renderer: "mako" }).text, first);
    const second = plan(first, { renderer: "lsfg" }).text;
    assert.equal(second, plan(base, { renderer: "lsfg" }).text);
    assert.equal(plan(second, { renderer: "lsfg" }).text, second);
  }
  assert.throws(() => plan("tool -f ~/.lsfg %command%", { renderer: "mako" }), /래퍼/);
  assert.throws(() => plan("gamescope -- tool -f ~/.lsfg %command%", { renderer: "mako" }), /래퍼/);
});

test("gamescope scaling and filtering arguments do not prevent renderer reapplication", () => {
  for (const prefix of [
    "gamescope -S fit -f",
    "gamescope -F fsr -b",
    "gamescope -W 1280 -H 800 -S integer -f",
    "gamescope --scaler fit --filter fsr --fullscreen",
  ]) {
    const base = prefix + " %command% -dx12";
    for (const renderer of ["mako", "lsfg"] as const) {
      const first = plan(base, { renderer }).text;
      assert.equal(plan(first, { renderer }).text, first);
      assert.equal(plan(first, { renderer: "manual" }).text, plan(base, { renderer: "manual" }).text);
    }
  }
});

test("combined Gamescope switches and fractional options keep launchers replaceable", () => {
  for (const prefix of [
    "gamescope -ef",
    "/usr/bin/gamescope -W 1280 -H 800 -be",
    "gamescope --mouse-sensitivity 1.25 -f",
    "gamescope -r 59.94 -fe",
  ]) {
    const base = prefix + " %command% -dx12";
    const mako = plan(base, { renderer: "mako" }).text;
    assert.equal(plan(mako, { renderer: "mako" }).text, mako);
    const lsfg = plan(mako, { renderer: "lsfg" }).text;
    assert.equal(lsfg, plan(base, { renderer: "lsfg" }).text);
    assert.equal(combine(lsfg, defaults, { ...deck, lsfgProfile: true }).text, lite + " " + base);
  }
  for (const prefix of ["tool -ef", "gamescope -- tool -be", "gamescope -- tool 1.25 -f"])
    assert.throws(() => plan(prefix + " ~/.lsfg %command%", { renderer: "mako" }), /래퍼/);
});

test("wrapper environment values are never consumed as executables or assignments", () => {
  for (const prefix of [
    "tool --setenv TITLE ~/.lsfg",
    "tool --setenv TITLE 'FSR4_MODEL=fp8'",
    "tool --setenv TITLE '/tmp/my folder/env'",
    "tool --setenv TITLE /bin/bash",
    "gamescope --env=TITLE=/tmp/env",
    "gamescope --env=TITLE=/bin/sh",
  ]) {
    const result = plan(prefix + " %command%", { renderer: "mako" });
    assert.equal(result.text, lite + " " + prefix + " " + deck.makopath + " %command%");
    assert.deepEqual(result.changes, []);
    assert.equal(plan(result.text, { renderer: "mako" }).text, result.text);
  }
  assert.throws(() => plan("tool --setenv PROTON_FSR4_MODEL fp8 %command%"), /래퍼/);
});

test("env directories and argv0 values never become launchers during renderer replacement", () => {
  for (const prefix of [
    "env -C '/home/deck/my game/env' X=1",
    "/usr/bin/env --chdir /home/deck/flatpak",
    "env -a env",
    "env --argv0 bash",
    "env -a ~/.lsfg",
    "env -C/home/deck/game",
    "env --chdir /tmp --debug",
  ]) {
    const command = prefix + " %command% -dx12";
    const first = plan(command, { renderer: "mako" });
    assert.equal(first.text, lite + " " + prefix + " " + deck.makopath + " %command% -dx12");
    assert.deepEqual(first.changes, []);
    assert.equal(plan(first.text, { renderer: "mako" }).text, first.text);
    assert.equal(plan(first.text, { renderer: "lsfg" }).text, lite + " " + prefix + " ~/.lsfg %command% -dx12");
  }
  assert.throws(() => plan("env -C /tmp/env -u FSR4_MODEL %command%"), /env/);
});

test("explicit opt-outs have the same meaning in a wrapper and in plain assignments", () => {
  for (const setting of [
    "--setenv PROTON_USE_OPTISCALER 0",
    "--env=PROTONFIXES_DISABLE_UPSCALERS=0",
    "--env=DISABLE_LSFGVK=1",
    "--setenv LSFGVK_ENV 0",
    "-eENABLE_LSFG=0",
  ]) {
    const base = "wrapper " + setting + " -- %command%";
    assert.equal(plan(base, { mlfg: true }).text, lite + " PROTON_MLFG_UPGRADE=1 " + base);
  }
  for (const setting of [
    "--setenv PROTON_USE_OPTISCALER off",
    "--env=PROTONFIXES_DISABLE_UPSCALERS=false",
    "--env=LSFGVK_ENV=1",
    "--setenv LSFGVK_MULTIPLIER 2",
    "--env=PROTON_FSR4_UPGRADE=0",
  ])
    assert.throws(() => plan("wrapper " + setting + " -- %command%", { mlfg: true }), /래퍼/);
});

test("equivalent SteamOS renderer paths cannot stack with another renderer", () => {
  const registered = { ...deck, lsfgProfile: true };
  for (const [old, next] of [
    ["lsfg", "mako"],
    ["lsfg-vk-experimental", "mako"],
    ["/home/old//.lsfg", "mako"],
    ["'/var/home/old user/./.local//bin/lsfg'", "mako"],
    ["~/.local/bin/./mako-launch", "lsfg"],
    ["/home/old//.local/./bin/mako-run", "lsfg"],
  ] as const) {
    const suffix = " %command% --file " + old;
    const input = "gamemoderun " + old + suffix;
    const clean = "gamemoderun" + suffix;
    assert.equal(plan(input, { renderer: next }).text, plan(clean, { renderer: next }).text);
    assert.equal(combine(input, defaults, registered).text, lite + " " + clean);
    assert.throws(() => plan(input, { mlfg: true }), /MLFG/);
    assert.equal(plan(input).text, lite + " " + input);
  }
  const unknown = "/home/old/link/../.lsfg %command%";
  assert.equal(plan(unknown, { renderer: "mako" }).changes.length, 0);
});

test("braced HOME references work without evaluating shell expressions or changing unrelated paths", () => {
  const prefix = 'MANGOHUD_CONFIGFILE="${HOME}/Game HUD/config" ';
  const input = prefix + '"${HOME}/.lsfg" %command% -dx12';
  assert.equal(plan(input).text, lite + " " + input);
  assert.equal(plan(input, { renderer: "mako" }).text, lite + " " + prefix + deck.makopath + " %command% -dx12");
  assert.throws(() => plan(input, { mlfg: true }), /MLFG/);
  assert.throws(() => plan('${HOME:-/tmp}/.lsfg %command%'), /셸/);
  assert.throws(() => plan('--file "${HOME}/config"'), /%command%/);
});

test("gamescope HDR, adaptive sync and MangoApp switches support reapplying a renderer", () => {
  for (const switches of ["--hdr-enabled", "--mangoapp", "--adaptive-sync -f --hdr-enabled", "--expose-wayland", "-e"]) {
    const base = "gamescope " + switches + " %command% -dx12";
    const first = plan(base, { renderer: "mako" });
    assert.equal(plan(first.text, { renderer: "mako" }).text, first.text);
    assert.equal(plan(first.text, { renderer: "lsfg" }).text, plan(base, { renderer: "lsfg" }).text);
  }
  assert.throws(() => plan("tool --mangoapp ~/.lsfg %command%", { renderer: "mako" }), /래퍼/);
});

test("MAKO preserves explicit LSFG opt-outs while removing active LSFG controls", () => {
  for (const optOut of ["DISABLE_LSFGVK=1", "DISABLE_LSFG=1", "ENABLE_LSFG=0"]) {
    const base = optOut + " LSFGVK_ENV=1 ~/.lsfg %command% -dx12";
    const result = plan(base, {renderer: "mako"});
    assert.equal(result.text, lite + " " + optOut + " " + deck.makopath + " %command% -dx12");
    assert.deepEqual(result.changes, ["LSFGVK_ENV", "LSFG"]);
    assert.equal(plan(result.text, {renderer: "manual"}).text, plan("%command% -dx12", {renderer: "manual"}).text);
    const wrapped = "gamescope --env=" + optOut + " -- %command%";
    assert.equal(plan(wrapped, {renderer: "mako"}).text,
      lite + " gamescope --env=" + optOut + " -- " + deck.makopath + " %command%");
  }
  assert.equal(plan("ENABLE_LSFG=1 %command%", {renderer: "mako"}).text, lite + " " + deck.makopath + " %command%");
});

test("gamescope backend and environment operands do not break replacing a generated renderer", () => {
  for (const prefix of [
    "gamescope --backend sdl -f",
    "gamescope --backend wayland -W 1280 -H 800 --fullscreen",
    "gamescope --env MANGOHUD=1 --hdr-enabled",
  ]) {
    const base = prefix + " %command% -dx12";
    const mako = plan(base, {renderer:"mako"}).text;
    assert.equal(plan(mako, {renderer:"mako"}).text, mako);
    const lsfg = plan(mako, {renderer:"lsfg"}).text;
    assert.equal(lsfg, plan(base, {renderer:"lsfg"}).text);
    assert.equal(plan(lsfg, {renderer:"manual"}).text, plan(base, {renderer:"manual"}).text);
  }
  assert.throws(()=>plan("other --backend sdl -f ~/.lsfg %command%", {renderer:"mako"}), /래퍼/);
});

test("env's end-of-options marker keeps a preceding MAKO wrapper replaceable", () => {
  const env = "/usr/bin/env -- TITLE='My Game'";
  const base = "gamescope -f -- " + env + " %command% -dx12";
  const old = "gamescope -f -- /home/old/.local/bin/mako-run " + env + " %command% -dx12";
  for (const renderer of ["mako","lsfg","manual"] as const) {
    const replaced = plan(old, {renderer});
    assert.deepEqual(replaced.changes, ["MAKO"]);
    assert.equal(replaced.text, plan(base,{renderer}).text);
    assert.equal(plan(replaced.text, {renderer}).text, replaced.text);
  }
  assert.throws(()=>plan("mako-run --profile other -- %command%", {renderer:"lsfg"}),/래퍼/);
});

test("Audit4 reapplying a wrapper after env signal switches preserves those switches", () => {
  for (const value of ["--ignore-signal", "--default-signal", "--block-signal", "--list-signal-handling"]) {
    const base = "env " + value + " %command%";
    const old = plan(base, {renderer:"mako"}).text;
    assert.equal(plan(old, {renderer:"lsfg"}).text, plan(base, {renderer:"lsfg"}).text);
  }
});
test("option diagnostics distinguish conflicts from normal launch arguments", () => {
  assert.deepEqual(optionWarnings("-windowed -dx12",deck),[]);
  assert.deepEqual(optionWarnings('WINEDLLOVERRIDES="dxgi=n,b;d3d12=n,b" %command% -dx12',deck),[]);
  for (const [args, expected] of [
    ["SteamDeck=0 SteamDeck=1 %command%", "SteamDeck"],
    ['%command% "-dx12" -force-d3d11', "DX11"],
    ["%command% %command%", "중복"],
    ["PROTON_FSR4_MODEL=int8 FSR4_MODEL=fp8 %command%", "충돌"],
    ["SteamDeck=0", "누락"],
    ['WINEDLLOVERRIDES="dxgi=n,b;DXGI=b" %command%', "DLL"],
    ["/home/old/.local/bin/mako-run ~/.lsfg %command%", "MAKO"],
  ]) assert.ok(optionWarnings(args,deck).join().includes(expected), args);
  assert.match(optionWarnings("mako-run %command%",{...deck,lsfgProfile:true}).join(),/LSFG/);
});

test("diagnostics handle API aliases, command case and plain arguments", () => {
  assert.match(optionWarnings("-use-d3d11 -force-vulkan",deck).join(),/Vulkan/);
  assert.match(optionWarnings("%command% -directx12 -d3d11",deck).join(),/DX12/);
  assert.match(optionWarnings("%COMMAND% %command%",deck).join(),/중복/);
  assert.deepEqual(optionWarnings("-profile name=test -windowed",deck),[]);
  assert.deepEqual(optionWarnings("-dx12 -use-d3d12",deck),[]);
});

test("wrapper environment assignments and operands are distinguished", () => {
  assert.match(optionWarnings("SteamDeck=0 flatpak run --env=SteamDeck=1 %command%",deck).join(),/SteamDeck/);
  assert.match(optionWarnings("SteamDeck=0 bwrap --setenv SteamDeck 1 %command%",deck).join(),/SteamDeck/);
  assert.deepEqual(optionWarnings("env --chdir ~/.lsfg mako-run %command%",deck),[]);
  assert.deepEqual(optionWarnings("bwrap --setenv DIR ~/.lsfg mako-run %command%",deck),[]);
});
test("Fix3 missing command after an absolute env path is detected",()=>{
  assert.match(optionWarnings("/usr/bin/env SteamDeck=0 -dx12",deck).join(),/누락/);
  assert.throws(()=>plan("/usr/bin/env SteamDeck=0 -dx12",{}),/%command%/);
});
test("Fix4 ignore literal titles and arguments beyond the game separator",()=>{
  for (const input of ['%command% -title "-dx11" -dx12','%command% -dx11 -- -force-vulkan','-note -dx12 -dx11'])
    assert.deepEqual(optionWarnings(input,deck),[]);
  assert.match(optionWarnings("%command% --name -- -dx11 -dx12",deck).join(),/DX11/);
});

test("Fix5 unavailable LSFG profiles gate other frame generators, not FSR alone",()=>{
  const unreadable={...deck,lsfgProfile:null};
  for(const input of [{renderer:"mako" as const},{renderer:"lsfg" as const},{mlfg:true}])
    assert.match(profileWarning(settings(input),unreadable),/LSFG-VK/);
  assert.equal(profileWarning(defaults,unreadable),"");
  assert.equal(profileWarning(settings({fsr:false,mlfg:true}),unreadable),"");
  assert.equal(profileWarning(settings({renderer:"mako"}),{...unreadable,lsfgAbsent:true}),"");
  assert.equal(profileWarning(settings({renderer:"mako"}),deck),"");
});

test("Fix5 missing env operand must not consume the game or a new wrapper",()=>{
  for(const opt of ["-C","--chdir","-va","--argv0","--chdir="]) {
    const line="env "+opt+" %command%";
    assert.throws(()=>plan(line,{renderer:"mako"}),/env/);
    assert.match(optionWarnings(line,deck).join(),/env/);
  }
  assert.deepEqual(optionWarnings("env -C /tmp -- %command%",deck),[]);
});
test("Fix5 recognize MLFG aliases and equivalent Wine modes",()=>{
  assert.match(optionWarnings("MLFG_UPGRADE=1 PROTON_MLFG_UPGRADE=0 %command%",deck).join(),/MLFG_UPGRADE 값 충돌/);
  assert.match(optionWarnings('WINEDLLOVERRIDES="dxgi=n,b; DXGI = n, b" %command%',deck).join(),/재정의 중복/);
});

test("audit automatic profile removes direct ENABLE_LSFG without removing opt-outs",()=>{
  const status={...deck,lsfgProfile:true};
  const merged=combine('ENABLE_LSFG=1 %command% -note ENABLE_LSFG=1',defaults,status);
  assert.equal(merged.text,lite+' %command% -note ENABLE_LSFG=1');
  assert.deepEqual(optionWarnings(merged.text,status),[]);
  assert.match(combine('ENABLE_LSFG=0 %command%',defaults,status).text,/ENABLE_LSFG=0/);
});

test("audit management reports only actual additions before the game command",()=>{
  assert.deepEqual(launchLabels("",'PROTON_FSR4_MODEL="int8_lite" DISABLE_LSFG=1 PROTON_MLFG_UPGRADE=0 %command% --note mako-run'),["FSR 4 · INT8 Lite"]);
  assert.deepEqual(launchLabels("","ENABLE_LSFG=1 %command%"),["LSFG-VK"]);
  assert.deepEqual(launchLabels("","'/home/My Deck/.local/bin/mako-run' %command%"),["MAKO"]);
  assert.deepEqual(launchLabels("~/.lsfg %command%","PROTON_FSR4_INDICATOR=1 ~/.lsfg %command%"),["FSR 4","버전 표시"]);
});

test("Full audit env operands and disabled flags do not appear as applied features",()=>{
  assert.deepEqual(launchLabels("", "env -C ~/.lsfg --argv0 mako-run %command%"),[]);
  assert.deepEqual(launchLabels("", "PROTON_FSR4_UPGRADE=0 FSR4_INDICATOR=0 %command%"),[]);
  assert.deepEqual(launchLabels("", "env -a LSFGVK_ENV=1 %command%"),[]);
  assert.deepEqual(launchLabels("", "env -C /tmp -- ~/.lsfg %command%"),["LSFG-VK"]);
});
test("Full audit missing nested env arguments match merge checks",()=>{
  for(const prefix of ["env -v -C", "env --debug --chdir=", "env -C /tmp --argv0"]) {
    assert.throws(()=>plan(prefix+" %command%",{renderer:"mako"}),/env/);
    assert.match(optionWarnings(prefix+" %command%",deck).join(),/env/);
  }
  assert.deepEqual(optionWarnings("env -C /tmp -- ./game -C %command%",deck),[]);
});

test("FullSweep 5 diagnostics report LSFG opt-outs with an active wrapper or profile",()=>{
  for(const key of ["DISABLE_LSFGVK=1","DISABLE_LSFG=1","ENABLE_LSFG=0"]){
    assert.match(optionWarnings(key+" ~/.lsfg %command%",deck).join(),/비활성/);
    assert.match(optionWarnings(key+" %command%",{...deck,lsfgProfile:true}).join(),/비활성/);
    assert.deepEqual(optionWarnings(key+" mako-run %command%",deck),[]);
    assert.deepEqual(optionWarnings("~/.lsfg %command% "+key,deck),[]);
  }
});
