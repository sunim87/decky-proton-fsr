import { test } from "node:test";
import assert from "node:assert/strict";
import { t } from "../src/locale";
import { jsx } from "../src/locale/jsx-runtime";
import { selectLanguage, selectedLanguage } from "../src/locale/language";
import { curatedLabel } from "../src/opti/config/labels";
import { wikiErrorText, wikiSource } from "../src/opti/wikiDisplay";
import { optionById } from "../src/opti/config/tabs";
import { GENERATED_OPTIONS } from "../src/opti/config/generatedSchema";
import { labelFor, rawValue } from "../src/opti/config/values";

const locales = ["ko", "en", "ja", "zh-cn", "zh-tw"] as const;

test("Opti navigation markers, module identification and FPS terminology follow the display locale", () => {
  const saved = selectedLanguage();
  try {
    for (const code of locales) {
      selectLanguage(code);
      assert.ok(t("‹ 뒤로").startsWith("‹ "), code);
      assert.ok(t("Decky OptiScaler 모듈").startsWith("Decky OptiScaler "), code);
      if (code !== "ko") assert.doesNotMatch(t("Decky OptiScaler 모듈"), /[가-힣]/);
    }
    selectLanguage("zh-tw");
    assert.equal(t("‹ 뒤로"), "‹ 返回");
    assert.equal(t("프레임 제한"), "FPS 限制");
    assert.match(t("화질과 프레임 제한 등"), /FPS 限制/);
    assert.equal(t("고급"), "進階");
  } finally {
    selectLanguage(saved);
  }
});

test("Non-preset frame generation pairs keep the full localized label and untouched selection ID", () => {
  const saved = selectedLanguage();
  const data = "dlssg → nofg";
  const label = curatedLabel("FrameGen.FGInput", "dlssg") + " → " + curatedLabel("FrameGen.FGOutput", "nofg");
  const output = ["프레임 생성 사용 안 함", "Disable frame generation", "フレーム生成なし", "禁用帧生成", "停用畫格生成"];
  try {
    for (const [i, code] of locales.entries()) {
      selectLanguage(code);
      const entry = (jsx("div", { rgOptions: [{ data, label }], selectedOption: data }) as any).props;
      assert.equal(entry.selectedOption, data);
      assert.equal(entry.rgOptions[0].data, data);
      assert.equal(entry.rgOptions[0].label, "DLSSG via Streamline → " + output[i]);
    }
  } finally {
    selectLanguage(saved);
  }
});

test("OptiScaler wiki status follows the selected language and keeps diagnostics intact", () => {
  const saved = selectedLanguage();
  try {
    const labels = ["위키 항목", "Wiki entry", "Wiki項目", "Wiki 条目", "Wiki 項目"];
    const url = "https://example.test/OptiScaler.md";
    const unavailable = "compatibility list downloaded but parsed to zero rows";
    const incomplete = "incomplete compatibility list; retained previous snapshot";
    for (const [i, code] of locales.entries()) {
      selectLanguage(code);
      assert.equal(wikiSource("wiki entry"), labels[i]);
      assert.notEqual(wikiSource("default"), "default");
      assert.notEqual(wikiSource("compatibility list notes"), "compatibility list notes");
      assert.equal(wikiSource("my-custom-source"), "my-custom-source");
      assert.notEqual(wikiErrorText(unavailable), unavailable);
      assert.notEqual(wikiErrorText(incomplete), incomplete);
      assert.ok(wikiErrorText("ValueError: empty response from " + url).endsWith(" " + url));
      assert.equal(wikiErrorText("HTTPError: 404"), "HTTPError: 404");
      if (code !== "ko") {
        for (const value of [wikiSource("위키 Linux 설치 안내"), wikiErrorText(unavailable), wikiErrorText(incomplete)]) {
          assert.doesNotMatch(value, /[가-힣]/);
        }
      }
    }
  } finally {
    selectLanguage(saved);
  }
});

test("Cached OptiScaler labels and dropdowns switch languages without changing INI values", () => {
  const saved = selectedLanguage();
  const rows = GENERATED_OPTIONS.map(({section, key}) => optionById(section + "." + key)!);
  try {
    for (const code of locales) {
      selectLanguage(code);
      for (const option of rows) {
        const values = { [option.section]: { [option.key]: option.default } };
        assert.equal(rawValue(values, option), option.default);
        const labels = [option.label, option.description, ...(option.options ?? []).map(value => labelFor(option, value))];
        if (code !== "ko") {
          for (const label of labels) assert.doesNotMatch(label, /[가-힣]/, code + " " + option.section + "." + option.key + " " + label);
        }
      }
    }
  } finally {
    selectLanguage(saved);
  }
});

test("Unknown profile values remain printable when their names match object properties", () => {
  for (const option of GENERATED_OPTIONS) {
    for (const value of ["constructor", "toString", "__proto__"]) {
      assert.equal(labelFor(option, value), value);
    }
  }
});
