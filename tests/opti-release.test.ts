import { test } from "node:test";
import assert from "node:assert/strict";
import { selectLanguage, selectedLanguage } from "../src/locale/language";
import { t } from "../src/locale";
import { configOptions, fp8Conflict, isNightlyConfig } from "../src/opti/config/tabs";
import { labelFor } from "../src/opti/config/values";
import { activeFgPreset, activeUpscalerPreset, enableFrameGenChanges, fgPresets, isFastLite, isFfxBackend, liteLayout, liteVariant, requestsLite, upscalerPresets } from "../src/opti/config/basic";
import { optionFor } from "../src/opti/config/tabs";
import type { ConfigValues } from "../src/opti/types";

function lite(nightly: boolean, vulkan?: string) {
  const values: ConfigValues = { Upscalers: { VulkanUpscaler: vulkan ?? "auto" } };
  const preset = upscalerPresets(values, nightly).find(p => p.id === "fsr4-int8")!;
  for (const {section, key, value} of preset.changes) (values[section] ??= {})[key] = value;
  return values;
}

test("Nightly Lite selects the v10 SDK without writing stable INI keys", () => {
  const stable = lite(false), nightly = lite(true), native = lite(true, "ffx");
  assert.equal(liteLayout(stable), "standard");
  assert.equal(liteLayout(nightly), "nightly");
  assert.equal(liteLayout(native), "nightly");
  assert.equal(isNightlyConfig(stable), false);
  assert.equal(isNightlyConfig(nightly), true);
  assert.equal(native.Upscalers.VulkanUpscaler, "ffx");
  assert.equal(nightly.Upscalers.VulkanUpscaler, "ffx_12");
  for (const config of [native, nightly]) {
    const fsr3 = upscalerPresets(config, true).find(p => p.id === "fsr31")!;
    assert.equal(fsr3.changes.find(c => c.key === "VulkanUpscaler")?.value, config.Upscalers.VulkanUpscaler);
    assert.equal(fsr3.changes.some(c => c.key === "Fsr4Update"), false);
  }
  assert.equal(isFfxBackend(nightly.Upscalers.Dx12Upscaler), true);
  assert.equal(requestsLite(nightly), true);
  assert.equal(requestsLite(stable), true);
  assert.equal(nightly.FSR.Fsr4ForceEnableInt8, undefined);
  assert.equal(nightly.FSR.Fsr4Update, undefined);
  assert.equal(stable.FSR.Fsr4GpuSupport, undefined);
  assert.equal(activeUpscalerPreset(nightly)?.id, "fsr4-int8");
  assert.equal(activeUpscalerPreset(stable)?.id, "fsr4-int8");
  nightly.Libraries.FfxDx12Path = stable.Libraries.FfxDx12Path;
  assert.equal(liteLayout(nightly), null);
  assert.equal(activeUpscalerPreset(nightly), undefined);
  nightly.FSR.Fsr4Model = "1";
  assert.equal(requestsLite(nightly), false);
});

test("FP8 and INT8-only restrictions cannot be combined in either edit order", () => {
  const ini = lite(true);
  const fields = configOptions("FSR", ini);
  const gpu = fields.find(o => o.key === "Fsr4GpuSupport")!;
  const model = fields.find(o => o.key === "Fsr4Model")!;
  for (const support of ["auto", "0", "1", "2", "3", "4"]) {
    const blocked = ["2", "3", "4"].includes(support);
    ini.FSR.Fsr4GpuSupport = support;
    assert.equal(fp8Conflict(ini, model, "0"), blocked);
    assert.equal(fp8Conflict(ini, model, "auto"), false);
    ini.FSR.Fsr4Model = "0";
    assert.equal(fp8Conflict(ini, gpu, support), blocked);
    ini.FSR.Fsr4Model = "auto";
    assert.equal(fp8Conflict(ini, gpu, support), false);
  }
});

test("Advanced settings retain DX11 fsr31 and use v10 model IDs on the nightly only", () => {
  const nightly = lite(true), stable = lite(false);
  const options = configOptions("Upscalers", nightly);
  assert.ok(options.find(o => o.key === "Dx11Upscaler")?.options?.includes("fsr31"));
  assert.ok(options.find(o => o.key === "Dx11Upscaler")?.options?.includes("ffx_12"));
  assert.ok(options.find(o => o.key === "Dx12Upscaler")?.options?.includes("ffx"));
  assert.ok(!options.find(o => o.key === "Dx12Upscaler")?.options?.includes("fsr31"));
  assert.ok(!configOptions("Upscalers", stable).find(o => o.key === "Dx12Upscaler")?.options?.includes("ffx"));
  const fsr = configOptions("FSR", nightly);
  assert.ok(!fsr.find(o => o.key === "Fsr4ForceEnableInt8"));
  assert.equal(labelFor(fsr.find(o => o.key === "Fsr4GpuSupport")!, "4"), "INT8 Lite");
  assert.equal(labelFor(fsr.find(o => o.key === "Fsr4Model")!, "3"), "INT8 Lite");
  assert.equal(labelFor(fsr.find(o => o.key === "Fsr4Model")!, "0"), "FP8");
  assert.ok(!configOptions("FSR", stable).find(o => o.key === "Fsr4Model"));
});

test("Release selector, progress, game warnings and model controls follow all five languages", () => {
  const before = selectedLanguage();
  const options = configOptions("FSR", lite(true)).filter(o => ["Fsr4GpuSupport", "Fsr4Model"].includes(o.key));
  try {
    for (const code of ["en", "ja", "zh-cn", "zh-tw", "ko"] as const) {
      selectLanguage(code);
      const texts = [
        "OptiScaler 버전", "0.9.5 · 내장", "v10 · 최신 개발판", "v10 다운로드 및 설치 중…",
        "저장된 파일로 설치", "이어받기 및 설치", "남은 용량", "다운로드 초기화",
        "게임 드라이브 여유 공간", "임시 저장소 여유 공간",
        "기존 다운로드에 다시 연결했습니다.", "저장된 파일이 최신 빌드와 일치하면 이어받습니다.",
        "파일 설치를 확인했습니다. 위키 설정과 Steam 시작 옵션도 확인하세요.",
        "설치할 때 공식 GitHub에서 최신 v10을 다운로드합니다. 개발판의 디지털 서명과 게임 호환성은 보장되지 않습니다.",
        "위키에서는 dxgi.dll을 권장합니다. 다른 파일명은 부정행위로 감지될 수 있습니다.",
        "게임 업데이트 이후 OptiScaler 0.9.5 호환 문제가 보고됐습니다. 위키는 서명된 v10을 권장합니다. 최신 개발판이 서명됐는지는 확인되지 않았습니다.",
        "위키의 테스트 버전은 v10입니다. Linux에서 version.dll을 쓰면 dxvk.conf는 선택 사항입니다.",
        "OptiScaler 설치 · v10 · 세 단계 모두 실행",
      ].map(t);
      texts.push(...options.flatMap(o => [o.label, o.description]));
      for (const text of texts) assert.equal(/[가-힣]/.test(text), code === "ko", text);
    }
  } finally {
    selectLanguage(before);
  }
});

test("The faster Lite DLL uses its only INT8 model instead of the stock preset's", () => {
  assert.equal(isFastLite("cyboman-4.1.2l-exact-igpu-rdna2-20261122"), true);
  for (const id of ["bundled", "", null, undefined]) assert.equal(isFastLite(id), false);
  assert.deepEqual(["cyboman-4.1.2l-exact-igpu-rdna2-20261122", "cyboman-4.1.2l-lossy-rx7000-20990101", "cyboman-4.1.2l-other-x",
    "bundled", "4.1.1b", null, undefined].map(liteVariant), ["exact", "lossy", null, null, null, null, null]);
  const stock = lite(false);
  const presets = upscalerPresets({}, false, true);
  const values: ConfigValues = {};
  for (const { section, key, value } of presets.find(p => p.id === "fsr4-int8")!.changes) (values[section] ??= {})[key] = value;
  assert.equal(values.FSR.Fsr4ForceEnableInt8, "1");
  assert.equal(values.FSR.Fsr4Update, "false");
  assert.equal(activeUpscalerPreset(values, presets)?.id, "fsr4-int8");
  assert.equal(activeUpscalerPreset(stock, presets), undefined);
  assert.equal(activeUpscalerPreset(values), undefined);
  assert.equal(lite(false).FSR.Fsr4ForceEnableInt8, "3");
});

test("v10 shows its own options and keeps Nukem's preset working", () => {
  const stable = lite(false), nightly = lite(true);
  const apply = (values: ConfigValues) => {
    const preset = fgPresets(values).find(p => p.id === "nukems")!;
    const next = structuredClone(values);
    for (const { section, key, value } of preset.changes) (next[section] ??= {})[key] = value;
    assert.equal(activeFgPreset(next)?.id, "nukems");
    return next.FrameGen;
  };
  assert.deepEqual([apply(stable).FGInput, apply(stable).FGOutput], ["nukems", "nukems"]);
  assert.deepEqual([apply(nightly).FGInput, apply(nightly).FGOutput], ["nvngxfg", "auto"]);
  assert.ok(!optionFor("FrameGen.FGInput", nightly)!.options!.includes("nukems"));
  assert.equal(configOptions("Upscalers", nightly).find(o => o.key === "Dx12Upscaler")!.default, "auto");
  assert.ok(optionFor("FrameGen.FGInput", stable)!.options!.includes("nukems"));
  // Turning frame generation back on must not replace a working nvngx input.
  nightly.FrameGen = { FGInput: "nvngxfg", FGOutput: "auto" };
  assert.deepEqual(enableFrameGenChanges(nightly).map(c => c.key), ["Enabled"]);
});
