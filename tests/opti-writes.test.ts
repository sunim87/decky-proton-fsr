import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { upscalerPresets } from "../src/opti/config/basic";
import { flushWrites, queueWrites } from "../src/opti/config/writeRecord";
import type { OptionChange } from "../src/opti/types";

const w = globalThis as any;
const key = "Fsr4DoNotLoadAmdxc64";
const option = (value: string): OptionChange => ({ section: "FSR", key, value });
const lite = upscalerPresets({}, true).find(p => p.id === "fsr4-int8")!.changes;
let sent: OptionChange[][];
beforeEach(() => {
  sent = [];
  w.window = { setTimeout: (...args: Parameters<typeof setTimeout>) => setTimeout(...args), clearTimeout };
  w.backend = async (method: string, _dir: string, changes: OptionChange[]) => {
    assert.equal(method, "write_config");
    sent.push(changes);
    return { ok: true, applied: changes, rejected: [] };
  };
});
const settle = () => new Promise(resolve => setTimeout(resolve, 20));
const picked = (batch: OptionChange[]) => batch.filter(c => c.key === key);

test("only the v10 Lite preset marks a value as brought along", () => {
  for (const nightly of [true, false]) {
    for (const preset of upscalerPresets({}, nightly)) {
      const marked = preset.changes.filter(c => c.automatic).map(c => c.key);
      assert.deepEqual(marked, nightly && preset.id === "fsr4-int8" ? [key] : [], preset.id);
    }
  }
});

test("a choice of the same option is saved before Lite, not hidden by it", async () => {
  for (const value of ["true", "false"]) {
    sent = [];
    const owner = {};
    queueWrites("/games/" + value, owner, [option(value)]);
    queueWrites("/games/" + value, owner, lite, true);
    await settle();
    assert.equal(sent.length, 2);
    assert.deepEqual(sent[0], [option(value)]);
    assert.deepEqual(picked(sent[1]), [{ ...option("true"), automatic: true }]);
  }
});

test("other waiting edits still go out together with Lite", async () => {
  const owner = {};
  queueWrites("/games/b", owner, [{ section: "Plugins", key: "LoadReshade", value: "true" }]);
  queueWrites("/games/b", owner, lite, true);
  await settle();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].length, lite.length + 1);
  assert.equal(picked(sent[0])[0].automatic, true);
});

test("editing the same values one by one never looks like the preset", async () => {
  const owner = {};
  for (const { section, key: name, value } of lite) queueWrites("/games/c", owner, [{ section, key: name, value }]);
  queueWrites("/games/c", owner, [{ section: "Upscalers", key: "Dx12Upscaler", value: "xess" }]);
  flushWrites("/games/c", owner);
  await settle();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].some(c => "automatic" in c), false);
});
