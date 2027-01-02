import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CARD_GROUPS, cardSummary, pickedCards, toggleCard } from "../src/opti/config/customTab";
import { configOptions, optionFor } from "../src/opti/config/tabs";
import { AUTO, countOverrides, effectiveValue, isOverridden, labelFor } from "../src/opti/config/values";
import { selectLanguage, selectedLanguage } from "../src/locale/language";
import { t } from "../src/locale";
import type { ConfigValues } from "../src/opti/types";

const v10 = (menu: Record<string, string> = {}): ConfigValues => ({
  FSR: { Fsr4Model: AUTO, Fsr4GpuSupport: AUTO },
  Plugins: { LoadReshade: AUTO },
  Menu: { CustomTabEnabled: AUTO, CustomTabCards: AUTO, ...menu },
});
const cards = optionFor("Menu.CustomTabCards", v10())!;
const OFFICIAL = cards.default.split(",");
const DEFAULTS = ["upscaler", "sharpness", "fg_selection", "fg_fsrfg", "fg_xefg", "fg_dlssg", "fg_flipmeter",
  "fg_reprojection", "fg_optifg", "fg_nvngx", "framerate"];

test("The picker groups list every selectable card once, in OptiScaler's order", () => {
  assert.deepEqual(CARD_GROUPS.flatMap(([, ids]) => ids), cards.options);
});

test("Auto shows the default cards and an empty list shows none", () => {
  assert.deepEqual(pickedCards(cards, "auto"), { cards: DEFAULTS, unknown: [] });
  assert.deepEqual(pickedCards(cards, "AUTO"), pickedCards(cards, "auto"));
  assert.deepEqual(pickedCards(cards, ""), { cards: [], unknown: [] });
  assert.equal(cardSummary(cards, "auto"), "기본 카드 11개");
  assert.equal(cardSummary(cards, ""), "선택한 카드 없음");
  assert.equal(cardSummary(cards, "vsync,theme,theme"), "카드 2개 선택");
  assert.equal(isOverridden(v10(), cards), false);
  assert.equal(isOverridden(v10({ CustomTabCards: "" }), cards), true);
  assert.equal(effectiveValue(v10({ CustomTabCards: "" }), cards), "");
  assert.equal(countOverrides(v10({ CustomTabCards: "" }), configOptions("Menu", v10())), 1);
});

test("Toggling a card keeps the order and the entries of another build", () => {
  assert.equal(toggleCard(cards, "auto", "upscaler", false), OFFICIAL.slice(1).join(","));
  assert.equal(toggleCard(cards, "auto", "vsync", true), OFFICIAL.join(",") + ",vsync");
  assert.equal(toggleCard(cards, "Future_Box,logging, vsync", "theme", true), "Future_Box,theme,logging, vsync");
  assert.equal(toggleCard(cards, "Future_Box,theme,logging,theme", "theme", false), "Future_Box,logging");
  assert.equal(toggleCard(cards, "theme", "theme", true), "theme");
  assert.equal(toggleCard(cards, "theme", "theme", false), "");
  assert.equal(toggleCard(cards, "", "theme", true), "theme");
  // OptiScaler matches ids exactly, so these entries select nothing there either.
  assert.deepEqual(pickedCards(cards, "Upscaler, sharpness,custom_tab,,vsync"),
    { cards: ["vsync"], unknown: ["Upscaler", " sharpness", "custom_tab"] });
});

// What the game would do: SimpleIni trims spaces and tabs around the value,
// readString takes "auto" in any case as unset, and IsBoxPinned compares whole
// ids between commas (OptiScaler 0f89b7d9).
function game(written: string) {
  const value = written.replace(/^[ \t]+|[ \t]+$/g, "");
  const list = (value.toLowerCase() === "auto" ? cards.default : value).split(",");
  return { value, on: cards.options!.filter(id => list.includes(id)), rest: list.filter(id => id && !cards.options!.includes(id)) };
}

test("Removing the first or last card never changes what the remaining entries mean", () => {
  assert.equal(toggleCard(cards, "upscaler, vsync,Future_Box", "upscaler", false), ", vsync,Future_Box");
  assert.equal(toggleCard(cards, "upscaler,auto", "upscaler", false), ",auto");
  assert.equal(toggleCard(cards, "vsync ,upscaler", "upscaler", false), "vsync ,");
  assert.equal(toggleCard(cards, ",auto", "theme", true), ",auto,theme");
  assert.equal(toggleCard(cards, ",auto,theme", "theme", false), ",auto");
  assert.deepEqual(pickedCards(cards, ",auto"), { cards: [], unknown: ["auto"] });
  assert.equal(cardSummary(cards, ",auto"), "선택한 카드 없음");
});

test("Any sequence of edits changes only the edited card for the game", () => {
  const words = ["upscaler", "vsync", "theme", " vsync", "theme ", "\tlogging", "auto", "AUTO", " auto ", "Future_Box",
    "fg_sl_inputs", "custom_tab", "", " ", "theme ; note", "; note", "\u00a0vsync"];
  let seed = 7;
  const next = (n: number) => (seed = seed * 48271 % 2147483647) % n;
  for (let round = 0; round < 4000; ++round) {
    const start = round % 9 ? Array.from({ length: next(5) }, () => words[next(words.length)]).join(",") : "auto";
    let now = game(start);
    for (let step = 0; step < 6; ++step) {
      const id = cards.options![[0, 16, 28, 37, next(38)][next(5)]];
      const on = !now.on.includes(id);
      assert.deepEqual(pickedCards(cards, now.value).cards.slice().sort(), now.on.slice().sort());
      const saved = toggleCard(cards, now.value, id, on);
      const after = game(saved);
      const label = JSON.stringify([now.value, id, on, saved]);
      assert.equal(after.value, saved, label);
      assert.deepEqual(after.on, cards.options!.filter(x => x === id ? on : now.on.includes(x)), label);
      assert.deepEqual(after.rest, now.rest, label);
      now = after;
    }
  }
});

test("Both versions offer one ReShade option, and only a build with the Custom tab offers that", () => {
  const stable: ConfigValues = { Plugins: { LoadReshade: AUTO }, Menu: { CustomTabCards: "theme" } };
  for (const values of [stable, v10()]) {
    const plugins = configOptions("Plugins", values);
    assert.deepEqual(plugins.filter(o => /^loadreshade$/i.test(o.key)).map(o => o.key), ["LoadReshade"]);
  }
  const keys = (values: ConfigValues) => configOptions("Menu", values).map(o => o.key).filter(k => k.startsWith("CustomTab"));
  assert.deepEqual(keys(stable), []);
  assert.deepEqual(keys({ FSR: v10().FSR, Menu: { Scale: AUTO } }), []);
  assert.deepEqual(keys(v10()), ["CustomTabEnabled", "CustomTabCards"]);
});

test("Every text of the card picker is translated", () => {
  const saved = selectedLanguage();
  const source = readFileSync("src/opti/components/CardPicker.tsx", "utf8").replace(/^\s*(?:\/\/|\*|\/\*).*$/gm, "");
  const texts = [
    ...Array.from(source.matchAll(/"([^"\n]*[가-힣][^"\n]*)"/g), m => m[1]),
    ...Array.from(source.matchAll(/>([^<>{}"]*[가-힣][^<>{}"]*)</g), m => m[1]),
    ...CARD_GROUPS.map(([title]) => title),
    ...["auto", "", "theme,vsync"].map(raw => cardSummary(cards, raw)),
  ];
  assert.ok(texts.length > 14);
  try {
    for (const code of ["en", "ja", "zh-cn", "zh-tw"] as const) {
      selectLanguage(code);
      for (const text of texts) assert.doesNotMatch(t(text), /[가-힣]/, code + " " + text);
      const names = cards.options!.map(id => labelFor(cards, id));
      assert.equal(new Set(names).size, names.length, code);
    }
  } finally {
    selectLanguage(saved);
  }
});
