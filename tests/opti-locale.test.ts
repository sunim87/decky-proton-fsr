import { test } from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { t } from "../src/locale";
import { jsx } from "../src/locale/jsx-runtime";
import { selectLanguage, selectedLanguage } from "../src/locale/language";
import { LITE_LABELS } from "../src/opti/config/basic";
import { curatedLabel } from "../src/opti/config/labels";
import { wikiErrorText, wikiSource } from "../src/opti/wikiDisplay";
import { optionById, optionFor } from "../src/opti/config/tabs";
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

test("Every v10 option, anti-cheat and FSR 4 build message is translated", () => {
  const saved = selectedLanguage();
  const rows = JSON.parse(readFileSync("opti/py_modules/optiscaler/v10_options.json", "utf8")) as { section: string; key: string }[];
  const values = { FSR: { Fsr4Model: "auto", Fsr4GpuSupport: "auto" }, Upscalers: { Dx12Upscaler: "ffx" } };
  for (const { section, key } of rows) (values as any)[section] = { ...(values as any)[section], [key]: "auto" };
  const texts = [
    "안티치트가 있는 게임입니다", "그래도 설치", "안티치트 파일 발견: Easy Anti-Cheat, BattlEye",
    "FSR 4 고속 빌드를 적용할까요?", "화질 동일 빌드 적용", "속도 우선 빌드 적용", "현재 사용 중",
    "이 GPU에서는 선택한 FSR 4 빌드를 사용할 수 없습니다.",
  ];
  try {
    for (const code of locales) {
      selectLanguage(code);
      if (code === "ko") continue;
      for (const text of texts) assert.doesNotMatch(t(text), /[가-힣]/, code + " " + text);
      for (const { section, key } of rows) {
        const option = optionFor(section + "." + key, values);
        assert.ok(option, section + "." + key);
        const shown = [option.label, option.description ?? "", ...(option.options ?? []).map(value => labelFor(option, value))];
        for (const text of shown) assert.doesNotMatch(t(text), /[가-힣]/, code + " " + section + "." + key + " " + text);
      }
    }
  } finally {
    selectLanguage(saved);
  }
});

test("Faster FSR 4.1.2 Lite screens, questions and errors are translated", () => {
  const saved = selectedLanguage();
  const texts = new Set<string>();
  for (const file of ["src/opti/components/Fsr4UpdateCard.tsx", "src/opti/components/LiteSettings.tsx",
    "src/opti/hooks/useFastLite.tsx", "src/opti/hooks/useFsr4Updates.ts", "opti/py_modules/optiscaler/fsr4updates.py"]) {
    const source = readFileSync(file, "utf8").replace(/^\s*(?:\/\/|\*|\/\*).*$/gm, "");
    for (const [, text] of source.matchAll(/"([^"\n]*[가-힣][^"\n]*)"/g)) texts.add(text);
    for (const [, text] of source.matchAll(/>([^<>{}"]*[가-힣][^<>{}"]*)</g)) texts.add(text);
  }
  for (const label of Object.values(LITE_LABELS)) texts.add(label);
  // Joined from two literals in the source.
  const joined = [...texts].filter(text => /^(직접 넣은 빌드를|업스케일러는 FSR 4\.1\.2)/.test(text.trim()));
  assert.equal(joined.length, 2);
  joined.forEach(text => texts.delete(text));
  texts.add(joined.sort((a) => a.startsWith("직접") ? -1 : 1).join(""));
  assert.ok(texts.size > 40, String(texts.size));
  try {
    for (const code of locales) {
      selectLanguage(code);
      if (code === "ko") continue;
      for (const text of texts) assert.doesNotMatch(t(text), /[가-힣]/, code + " " + text);
      assert.match(t("속도 우선 · 2026-11-22 · 업데이트 가능"), /2026-11-22/);
    }
  } finally {
    selectLanguage(saved);
  }
});
