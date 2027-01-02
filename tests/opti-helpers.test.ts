import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { Navigation } from "@decky/ui";
import { gameSearchText } from "../src/opti/gameSearch";
import {
  forget, isRemembering, PREF_INSTALL_LAUNCH, PREF_REMEMBER, PREFERENCES_CHANGED, recall, recallLaunchAction, remember,
  REMEMBERED_QUESTIONS, setRemembering,
} from "../src/opti/prefs";
import { openManager, ROUTE, subscribeManagerTarget, takePendingTarget, targetFromUrl } from "../src/opti/navigation";

const w = globalThis as any;
let now = 0;
let events: string[];
beforeEach(() => {
  events = [];
  w.window = {
    dispatchEvent: (event: Event) => { events.push(event.type); return true; }, Event,
    setTimeout: (...args: Parameters<typeof setTimeout>) => setTimeout(...args),
    location: { search: "", hash: "" },
  };
  takePendingTarget();
  // Every test starts long after the last navigation.
  now += 10_000;
  Object.defineProperty(w, "performance", { configurable: true, value: { now: () => now } });
});

test("game search ignores spacing, marks, width and case but keeps every script", () => {
  for (const [title, query] of [
    ["Stellar Blade™", "stellarblade"], ["STAR WARS Jedi: Survivor™", "star wars jedi survivor"], ["ＦＩＮＡＬ ＦＡＮＴＡＳＹ Ⅶ", "final fantasy vii"],
    ["붉은사막", "붉은 사막"], ["原神", "原神"], ["S.T.A.L.K.E.R. 2", "stalker2"], ["NieR:Automata®", "nier automata"],
  ]) assert.equal(gameSearchText(title), gameSearchText(query), title);
  assert.equal(gameSearchText("Trine 4™"), "trine4"); // Never "trine4tm".
  assert.equal(gameSearchText(" -–:™ "), "");
  assert.notEqual(gameSearchText("Portal"), gameSearchText("Portal 2"));
});

test("remembered answers are used only while remembering is known to be on", async () => {
  const stored: Record<string, unknown> = { [PREF_INSTALL_LAUNCH]: "always", remove: "clear", bad: "erase" };
  const calls: unknown[][] = [];
  let broken: string | undefined;
  w.backend = async (method: string, key: string, value: unknown) => {
    calls.push([method, key, value]);
    if (key === broken) throw Error("offline");
    if (method === "set_pref") { stored[key] = value; return { ok: true }; }
    return { value: stored[key] ?? value };
  };
  assert.equal(await isRemembering(), true);
  assert.equal(await recall(PREF_INSTALL_LAUNCH), "always");
  assert.equal(await recall("unknown"), null);
  assert.equal(await recallLaunchAction("remove"), "clear");
  assert.equal(await recallLaunchAction("bad"), null);
  await remember("answer", "keep");
  assert.equal(stored.answer, "keep");
  assert.deepEqual(events, [PREFERENCES_CHANGED]);
  await forget("answer");
  assert.equal(stored.answer, null);

  await setRemembering(false);
  assert.equal(stored[PREF_REMEMBER], false);
  assert.equal(await recall(PREF_INSTALL_LAUNCH), null);
  calls.length = 0;
  await remember("answer", "keep");
  assert.ok(calls.every(([method]) => method !== "set_pref"));
  // An unreadable setting must never apply a stored action silently.
  stored[PREF_REMEMBER] = true;
  broken = PREF_REMEMBER;
  assert.equal(await isRemembering(), false);
  assert.equal(await recall(PREF_INSTALL_LAUNCH), null);
  broken = PREF_INSTALL_LAUNCH;
  assert.equal(await recall(PREF_INSTALL_LAUNCH), null);
});

test("a refused preference is reported and not announced", async () => {
  w.backend = async () => ({ ok: false, error: "full" });
  await assert.rejects(forget("answer"), /full/);
  await assert.rejects(setRemembering(false), /full/);
  assert.deepEqual(events, []);
  for (const question of REMEMBERED_QUESTIONS)
    assert.equal(question.describe("something else"), "지원하지 않는 응답입니다. 다음에 다시 묻습니다.");
});

test("the page opens at the requested game once, also when it is already open", async (ctx) => {
  const routes: string[] = [];
  ctx.mock.method(Navigation, "Navigate", (route: string) => { routes.push(route); });
  openManager({ path: "/games/A & B", name: "가?", appid: "42" });
  openManager({ path: "/games/A & B", name: "가?", appid: "42" }); // The same press, twice.
  assert.equal(routes.length, 1);
  assert.ok(routes[0].startsWith(ROUTE + "?"));
  w.window.location.search = routes[0].slice(routes[0].indexOf("?"));
  const read = targetFromUrl()!;
  assert.deepEqual([read.path, read.name, read.appid], ["/games/A & B", "가?", "42"]);
  assert.deepEqual(takePendingTarget(), { path: "/games/A & B", name: "가?", appid: "42" });
  assert.equal(takePendingTarget(), null);

  const seen: unknown[] = [];
  const leave = subscribeManagerTarget((target) => seen.push(target));
  openManager({ appid: "7" });
  assert.deepEqual(seen, [{ appid: "7" }]);
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(takePendingTarget(), null);
  leave();
  openManager();
  assert.equal(seen.length, 1);
  assert.deepEqual(takePendingTarget(), {});
});

test("a failed navigation leaves no request behind and can be repeated", (ctx) => {
  const navigate = ctx.mock.method(Navigation, "Navigate", () => { throw Error("busy"); });
  assert.throws(() => openManager({ appid: "9" }), /busy/);
  assert.equal(takePendingTarget(), null);
  assert.throws(() => openManager({ appid: "9" }), /busy/);
  assert.equal(navigate.mock.callCount(), 2);
});

test("the plugin's own hash route wins over Steam's outer query", () => {
  w.window.location = { search: "?appid=1", hash: "#" + ROUTE + "?appid=2" };
  assert.equal(targetFromUrl()?.appid, "2");
  w.window.location = { search: "?appid=1", hash: "#/other?appid=2" };
  assert.equal(targetFromUrl()?.appid, "1");
  w.window.location = { search: "?path=/only", hash: "" };
  assert.equal(targetFromUrl(), null);
  w.window.location = { search: "", hash: "#" + ROUTE + "?section=compatibility" };
  assert.equal(targetFromUrl()?.section, "compatibility");
});
