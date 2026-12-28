import test from "node:test";
import assert from "node:assert/strict";
import {hasDeckOverride, launchForInstalledProxy, mergeLaunchOptions} from "../src/opti/launchOptions";
import type {AutoPlan} from "../src/opti/types";
import {framePlan} from "../src/opti/framePlan";
import {defaults, type Status} from "../src/commands";

const status: Status = {ok:true, message:"", state:"missing", path:"", mako:true,
  makopath:"/home/deck/.local/bin/mako-run", lsfg:true, lsfgLayer:true, lsfgDll:true,
  lsfgProfile:false, protons:[]};
const wanted = launchForInstalledProxy("dxgi.dll",null);
test("OptiScaler keeps existing options and swaps only frame generation",()=>{
  const base = 'PROTON_FSR4_MODEL=int8_lite %command% -dx12';
  const mako = framePlan(base,wanted,{...defaults,renderer:"mako"},status).text;
  assert.ok(mako.includes("mako-run %command% -dx12"));
  const manual = framePlan(mako,wanted,{...defaults,renderer:"manual", multiplier:3, scale:70},status).text;
  assert.ok(manual.endsWith("~/.lsfg %command% -dx12"));
  assert.doesNotMatch(manual,/LSFGVK_|ENABLE_GAMESCOPE_WSI|mako-run|PROTON_FSR4_UPGRADE/);
  assert.ok(manual.includes("PROTON_FSR4_MODEL=int8_lite"));
  assert.equal(framePlan(manual,wanted,defaults,status).text,manual);
  const auto = framePlan(manual,wanted,{...defaults,renderer:"mako"},{...status,lsfgProfile:true}).text;
  assert.doesNotMatch(auto,/LSFGVK_|mako-run/);
  assert.match(auto,/PROTON_FSR4_MODEL=int8_lite %command% -dx12/);
});
test("OptiScaler blocks absent renderers and unknown automation states",()=>{
  for (const patch of [{lsfg:false},{lsfgLayer:false},{lsfgDll:null},{lsfgProfile:null}])
    assert.throws(()=>framePlan("",wanted,{...defaults,renderer:"lsfg"},{...status,...patch}));
  assert.throws(()=>framePlan("",wanted,{...defaults,renderer:"mako"},{...status,mako:false}));
});

test("OptiScaler applies the global SteamDeck setting to DLL and ASI plans", () => {
  for (const filename of ["dxgi.dll","version.dll","OptiScaler.asi"]) {
    const wanted = launchForInstalledProxy(filename,null);
    assert.ok(hasDeckOverride(wanted));
    const original = 'SteamDeck=1 FOO=bar mako-run %command% -windowed';
    const merged = mergeLaunchOptions(original,wanted);
    assert.ok(hasDeckOverride(merged));
    assert.ok(merged.includes("FOO=bar mako-run %command% -windowed"));
    assert.equal(mergeLaunchOptions(merged,wanted),merged);
  }
});
test("OptiScaler preserves wiki arguments and distinguishes game arguments from the environment", () => {
  const plan = {filename:"dxgi.dll",launch_options:'WINEDLLOVERRIDES="dxgi=n,b;dinput8=n,b" %command% -dx12'} as AutoPlan;
  for (const filename of ["dxgi.dll","version.dll"]) {
    const value = launchForInstalledProxy(filename,plan);
    assert.ok(hasDeckOverride(value));
    assert.ok(value.includes("dinput8=n,b"));
    assert.ok(value.endsWith("%command% -dx12"));
  }
  assert.equal(hasDeckOverride("%command% SteamDeck=0"),false);
  assert.equal(hasDeckOverride("SteamDeck=0 SteamDeck=1 %command%"),false);
});

import {hasLaunchFlags,hasOverride} from "../src/opti/launchOptions";
import {zenlessCommand,zenlessLauncherCommand,zenlessMode} from "../src/zenless";
import {spawnSync} from "node:child_process";
import {existsSync} from "node:fs";

const zzzPlan = {
  game:"Zenless Zone Zero",filename:"d3d12.dll",launch_flags:["-use-d3d12"],
  launch_options:'SteamDeck=0 WINEDLLOVERRIDES="d3d12=n,b" %command% -use-d3d12',
} as AutoPlan;
const zzz = launchForInstalledProxy("d3d12.dll", zzzPlan);
const viaLauncher = launchForInstalledProxy("d3d12.dll", zzzPlan, false);
test("Zenless launcher switch preserves DX12, custom arguments and toolkit wrappers",()=>{
  for(const base of ['FOO=bar %command% -lang ko','~/.lsfg %command%', '/home/deck/.local/bin/mako-run %command%']){
    const on = mergeLaunchOptions(base,zzz);
    const off = mergeLaunchOptions(on,viaLauncher);
    assert.equal(zenlessMode(off),false);
    assert.equal(off,on.replace(zenlessCommand,()=>zenlessLauncherCommand));
    assert.ok(hasLaunchFlags(off,["-use-d3d12"]));
    assert.equal(mergeLaunchOptions(off,viaLauncher),off);
    assert.equal(mergeLaunchOptions(off,zzz),on);
    assert.doesNotMatch(off,/ZenlessZoneZero.exe/);
  }
});
test("Zenless skips launcher, merges overrides, checks DX12 and preserves other arguments",()=>{
  const base='WINEDLLOVERRIDES="foo=b" %command% -dx11 -force-vulkan -lang ko';
  const result=mergeLaunchOptions(base,zzz);
  assert.ok(result.includes(zenlessCommand));
  assert.ok(result.includes("foo=b;d3d12=n,b"));
  assert.ok(result.includes("-lang ko"));
  assert.doesNotMatch(result,/-dx11|-force-vulkan/);
  assert.equal(mergeLaunchOptions(result,zzz),result);
  assert.ok(hasOverride(result,"d3d12.dll") && hasDeckOverride(result));
  assert.ok(hasLaunchFlags(result,["-use-d3d12"]));
  assert.ok(!hasLaunchFlags("%command% -use-d3d12",["-use-d3d12"]));
  assert.throws(()=>mergeLaunchOptions("bash -c 'exec \"$@\"' -- %command%",zzz));
  for(const renderer of ["mako","lsfg"] as const){
    const cmd=framePlan(base,zzz,{...defaults,renderer},{...status,lsfgDll:true}).text;
    assert.ok(cmd.includes(zenlessCommand));
    assert.equal(cmd.split("%command%").length,2);
    assert.match(cmd,renderer==="mako"?/mako-run bash/:/\.lsfg bash/);
  }
});
const bash=process.platform==="win32"?"C:/Program Files/Git/bin/bash.exe":"/bin/bash";
test("Zenless real bash preserves Proton argv and launch environment",{skip:!existsSync(bash) || process.env.SKIP_GIT_BASH === "1"},()=>{
  const mock="bash -c 'printf \"%s\\n\" \"$DXVK_CONFIG\" \"$WINEDLLOVERRIDES\" \"$@\"' -- proton run";
  for(const option of [zzz,viaLauncher]) for(const entry of ["HYP.exe","games/ZenlessZoneZero Game/ZenlessZoneZero.exe"]){
    const cmd=option.replace("%command%",()=>mock+' "/steam library/'+entry+'" "two words"');
    const p=spawnSync(bash,["-c",cmd],{encoding:"utf8",env:{...process.env,DXVK_CONFIG:"dxgi.syncInterval=0"}});
    assert.equal(p.status,0,p.stderr);
    const [config,...args]=p.stdout.trim().split(/\r?\n/);
    assert.ok(config.startsWith("dxgi.syncInterval=0;dxgi.customVendorId=10DE;"));
    assert.ok(config.endsWith('dxgi.customDeviceDesc="NVIDIA GeForce RTX 4070"'));
    assert.deepEqual(args,["d3d12=n,b","proton","run","/steam library/"+(option===zzz?"games/ZenlessZoneZero Game/ZenlessZoneZero.exe":entry),"two words","-use-d3d12"]);
  }
});

test("MAKO-only Opti install does not require an LSFG config, unreadable profiles remain blocked",()=>{
  const only={...status,lsfg:false,lsfgLayer:false,lsfgProfile:null,lsfgDll:null,lsfgAbsent:true};
  const choice={...defaults,renderer:"mako" as const};
  assert.match(framePlan("",wanted,choice,only).text,/mako-run/);
  assert.throws(()=>framePlan("",wanted,choice,{...only,lsfgAbsent:false}),/자동 적용/);
});

import { mergeRecipeArgs } from "../src/opti/launchOptions";
import { wrapZenless } from "../src/zenless";

test("Opti and Eclipse place standalone Steam arguments after the game", () => {
  for (const original of ['+fps_max 60', '"-windowed"', "'+exec' autoexec.cfg", '"My save.sav" -windowed', "42 -fullscreen", "demo.dem"]) {
    const combined = mergeLaunchOptions(original, wanted);
    assert.equal(combined, wanted + " " + original);
    assert.equal(mergeLaunchOptions(combined, wanted), combined);
    const eclipse = mergeLaunchOptions(original, "%command%");
    assert.equal(mergeRecipeArgs(eclipse, "-dx12"), "%command% " + original + " -dx12");
  }
});
test("Opti refuses ambiguous missing placeholders and retains explicit wrapper scope", () => {
  for (const original of ["env A=1", "FOO=1", "gamescope -f", "mako-run", "~/.lsfg", "custom-wrapper", "--file *.sav", "ENV=1 %COMMAND%"])
    assert.throws(() => mergeLaunchOptions(original, wanted), Error, original);
  const explicit = "FOO=1 gamescope -f -- ~/.lsfg %command% -windowed";
  assert.ok(mergeLaunchOptions(explicit, wanted).endsWith(explicit));
});

test("Audit4 rejects env reset after the env delimiter", () => {
  for (const prefix of ["env -- -", "/usr/bin/env '--' '-'"]) {
    assert.throws(() => mergeLaunchOptions(prefix + " %command%", wanted));
    assert.throws(() => mergeRecipeArgs(prefix + " %command%", "-dx12"));
  }
  assert.match(mergeLaunchOptions("env -- gamescope -- %command%", wanted), /gamescope/);
});

test("Audit4 renderer detection uses the complete quoted argument", () => {
  for (const arg of ['-dx"11"', "'-dx'11", "-dx\\11"]) {
    const original = "%command% --title " + arg + " " + arg;
    assert.throws(() => mergeRecipeArgs(original, "-dx12"));
    assert.equal(mergeLaunchOptions(original, "%command% -dx12"), "%command% --title " + arg + " -dx12");
    assert.equal(hasLaunchFlags(original + " -dx12", ["-dx12"]), false);
  }
});

test("Audit4 Zenless must never replace a placeholder inside a wrapper argument", () => {
  assert.throws(() => wrapZenless('gamescope --title="see %command% here" -- %command%'));
});

test("Fix5 env working directories and assignments stay separate during Opti and Eclipse merges",()=>{
  for (const dir of ["-C /tmp","--chdir 'My Games'", "--chdir=/tmp", "-v -C SteamDeck=1 --", "-vC /tmp -v --", "-vC/tmp", "-C/tmp"]) {
    const head = "env " + dir + " FOO=bar ";
    const base = head + 'SteamDeck=1 WINEDLLOVERRIDES="version=n,b" %command% -quality 2';
    const merged = mergeLaunchOptions(base,wanted);
    assert.ok(merged.startsWith(head+"SteamDeck=0"));
    assert.ok(merged.includes("version=n,b;dxgi=n,b"));
    assert.equal(mergeLaunchOptions(merged,wanted),merged);
    assert.ok(hasDeckOverride(merged));
    assert.equal(mergeRecipeArgs(merged,"-dx12"),merged+" -dx12");
  }
});
test("Fix5 broken env prefixes and resets after chdir stay manual",()=>{
  for(const args of ["-C", "-vC", "-vC /tmp -i", "--chdir", "--chdir=", "-C /tmp -i", "-C /tmp -- -", "-v -S x", "--debug --unset=SteamDeck"]) {
    assert.throws(()=>mergeLaunchOptions("env "+args+" %command%",wanted));
  }
});

test("Full audit Opti and Eclipse handle the same renderer spellings as diagnostics",()=>{
  for(const sw of ["-directx11","--dx11","--force-d3d11","-use-dx11","--vulkan","--force-vulkan"]){
    const line="%command% --title "+sw+" "+sw+" -- "+sw;
    assert.equal(mergeLaunchOptions(line,"%command% -dx12"),"%command% --title "+sw+" -dx12 -- "+sw);
    assert.throws(()=>mergeRecipeArgs(line,"-dx12"),/충돌/);
    assert.equal(hasLaunchFlags("%command% "+sw+" -dx12",["-dx12"]),false);
    for (const option of [zzz,viaLauncher]){
      const merged=mergeLaunchOptions("%command% "+sw,option);
      assert.ok(!merged.includes(" "+sw+" "));
      assert.ok(hasLaunchFlags(merged,["-use-d3d12"]));
    }
  }
});

test("FullSweep 2 Eclipse accepts static quoted values after Opti merging without duplicating flags",()=>{
  for(const token of ['-job_thread_count="7"', "'-job_thread_count'=7", '-job_"thread"_count=7']){
    const line=mergeLaunchOptions('~/.lsfg %command% '+token+' -- -job_thread_count=5',wanted);
    assert.equal(mergeRecipeArgs(line,"-job_thread_count=7"),line);
    assert.throws(()=>mergeRecipeArgs(line,"-job_thread_count=8"),/충돌/);
  }
});
test("FullSweep 2 preserve exact API switches required by different games",()=>{
  const cmd=mergeLaunchOptions("mako-run %command%","%command% -use-d3d12");
  const merged=mergeRecipeArgs(cmd,"-dx12");
  assert.equal(merged,cmd+" -dx12");
  assert.equal(mergeRecipeArgs(merged,"-dx12"),merged);
  assert.throws(()=>mergeRecipeArgs(cmd,"-dx11"),/충돌/);
});

import {launchChoices, resolveChoice} from "../src/opti/launchOptions";
test("FrameFix4 removal offers only keep when Steam launch options are unreadable",()=>{
  for(const recorded of [null,"","mako-run %command%"]) {
    const choices=launchChoices({current:null,recorded,filename:"dxgi.dll"});
    assert.deepEqual(choices.map(c=>c.action),["keep"]);
    assert.equal(resolveChoice(choices,"restore")?.value,null);
  }
});
test("FrameFix4 removal never offers legacy writes that would discard or revive external wrappers",()=>{
  const filename="dxgi.dll";
  for(const recorded of ["","mako-run %command%","%command%"]) {
    const current='WINEDLLOVERRIDES="dxgi=n,b" ~/.lsfg %command%';
    const choices=launchChoices({current,recorded,filename});
    assert.deepEqual(choices.map(c=>c.value),["~/.lsfg %command%",null]);
    assert.equal(launchChoices({current:"~/.lsfg %command%",recorded,filename}).length,1);
  }
  const layered=launchChoices({current:"mako-run %command%",recorded:"",layered:"",filename});
  assert.equal(layered[0].action,"restore");
  const same=launchChoices({current:'WINEDLLOVERRIDES="dxgi=n,b" ~/.lsfg %command%',recorded:"~/.lsfg %command%",filename});
  assert.equal(same[0].action,"restore");
});

import {protectFrame,checkLegacyFrames} from "../src/commands";
test("FrameFix4 quoted placeholders preserve external frame wrappers in legacy Opti and Eclipse",()=>{
  for(const placeholder of ['"%command%"',"'%command%'"]){
    for (const wrapper of ['~/.lsfg','mako-run']){
      const base=wrapper+" "+placeholder+" -dx12";
      const info=protectFrame(base,{...status,lsfgProfile:wrapper==="~/.lsfg"});
      assert.ok(info.externalFrame);
      assert.throws(()=>checkLegacyFrames(base,placeholder+" -dx12"),/프레임 생성/);
      const merged=framePlan(base,wanted,defaults,info).text;
      assert.ok(merged.endsWith(base));
      assert.doesNotThrow(()=>checkLegacyFrames(base,merged));
    }
  }
});
test("FrameFix4 env argv0 values are not launch options or wrapper commands",()=>{
  for(const arg of ["--argv0 ~/.lsfg","-a mako-run","-va SteamDeck=1","--argv0=SteamDeck=1"]){
    const base="env "+arg+" SteamDeck=1 %command%";
    const merged=mergeLaunchOptions(base,wanted);
    assert.ok(merged.includes("env "+arg+" SteamDeck=0 %command%"));
    assert.equal(mergeRecipeArgs(merged,"-dx12"),merged+" -dx12");
    assert.equal(protectFrame(merged,status).externalFrame,undefined);
  }
  assert.throws(()=>mergeLaunchOptions("env -a %command%",wanted));
});
