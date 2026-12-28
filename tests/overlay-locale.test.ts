import { test } from "node:test";
import assert from "node:assert/strict";
import { languages, selectLanguage, type Language } from "../src/locale/language";
import { LocalizationManager, localizeMap, localizeStrEnum } from "../src/overlay/i18n";
import { paramList as main } from "../src/overlay/util/config/config_main";
import { paramList as rel } from "../src/overlay/util/config/config_rel";
import { ParamGroup, ParamPatchType } from "../src/overlay/util/enum";

const locales = Object.keys(languages) as Language[];
for (const lang of locales) {
  test("overlay locale " + lang + " has native labels for both Steam tables and all value menus", () => {
    selectLanguage(lang);
    const entries = localizeMap[lang].strings as Record<string,string>;
    for (const key of Object.values(localizeStrEnum)) {
      assert.ok(entries[key]?.trim(), lang + " " + key);
      assert.equal(LocalizationManager.getString(key), entries[key]);
      if (lang !== "ko") assert.doesNotMatch(entries[key], /[가-힣]/);
    }
    for (const table of [main, rel]) {
      const rows = Object.values(table);
      assert.deepEqual(new Set(rows.map(row => row.group)), new Set(Object.values(ParamGroup)));
      for (const row of rows) {
        for (const key of [row.toggle.label, row.toggle.description]) {
          if (key) assert.ok(entries[key]?.trim(), lang + " " + row.name + " " + key);
        }
        for (const patch of row.patchs) {
          if (patch.type !== ParamPatchType.dropdown) continue;
          const raw = [...patch.args];
          const labels = raw.map(value => LocalizationManager.optionLabel(value));
          assert.equal(new Set(labels).size, raw.length);
          labels.forEach((label, i) => assert.notEqual(label, raw[i]));
          assert.deepEqual(patch.args, raw);
        }
      }
    }
    assert.equal(LocalizationManager.optionLabel("custom"),"custom");
    assert.equal(LocalizationManager.optionLabel("constructor"),"constructor");
  });
}

test("HUD descriptions preserve the format tokens and the color slider names the hue", () => {
  for (const lang of locales) {
    selectLanguage(lang);
    const entries = localizeMap[lang].strings as Record<string,string>;
    const tokens = [1,2,3,4].flatMap(n =>
      entries["TIME_FORMAT_INPUT_DESCRIPTION" + n].match(/%[a-zA-Z]/g) ?? []);
    assert.deepEqual(tokens, ["%Y","%m","%d","%H","%M","%S","%p","%Z","%s","%A","%a","%B","%b"]);
    assert.deepEqual(LocalizationManager.getString(localizeStrEnum.COLOR_HUE),
      {ko:"색조",en:"Hue",ja:"色相","zh-cn":"色相","zh-tw":"色相"}[lang]);
  }
});

test("game engine labels identify application frame statistics, bitness and refresh rate", () => {
  const frameStats = {
    ko: "앱 프레임 통계", en: "App frame statistics", ja: "アプリのフレーム統計",
    "zh-cn": "应用帧统计", "zh-tw": "應用程式畫格統計",
  };
  for (const lang of locales) {
    selectLanguage(lang);
    const read = LocalizationManager.getString;
    assert.equal(read(localizeStrEnum.DEBUG_LABEL), frameStats[lang]);
    assert.match(read(localizeStrEnum.DEBUG_DESCRIPTION), /gamescope/);
    assert.notEqual(read(localizeStrEnum.ARCH_LABEL), "Arch");
    assert.match(read(localizeStrEnum.ARCH_DESCRIPTION), /32.*64/);
    assert.match(read(localizeStrEnum.REFRESH_RATE_DESCRIPTION), /Hz/);
  }
  selectLanguage("ko");
  assert.equal(LocalizationManager.getString(localizeStrEnum.ARCH_LABEL), "앱 비트 수");
  assert.equal(LocalizationManager.getString(localizeStrEnum.REFRESH_RATE_LABEL), "화면 주사율");
});

test("Traditional Chinese frame rate metrics use the same term as the FPS chart", () => {
  selectLanguage("zh-tw");
  assert.equal(LocalizationManager.optionLabel("avg"), "平均畫格率");
  assert.equal(LocalizationManager.optionLabel("0.01"), "最低 1% 畫格率");
  assert.doesNotMatch(Object.values(localizeMap["zh-tw"].strings).join(" "), /影格/);
});
