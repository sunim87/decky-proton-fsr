import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { read, library, backup, linked, commit, copy, prefs, savePrefs, forget } from "../src/steam";
import { defaults } from "../src/commands";

const game = { id: 2358720, name: "오공", shortcut: false, last: 0 };
const sc = { id: 3012345678, name: "다른 게임", shortcut: true, last: 0 };
const glob = globalThis as any;
const map = new Map<string, string>();
const disk = {
  getItem: (k: string) => map.get(k) ?? null,
  setItem: (k: string, v: string) => map.set(k, v),
  removeItem: (k: string) => map.delete(k),
  key: (i: number) => [...map.keys()][i],
  get length() {
    return map.size;
  },
};
const path = "/home/deck/.local/share/decky-fsr/4.1.2/amdxcffx64.dll";
let value = "",
  called = 0,
  released = 0;
beforeEach(() => {
  map.clear();
  value = "";
  called = released = 0;
  Object.defineProperty(globalThis, "localStorage", { value: disk, configurable: true });
  glob.g_AccountID = 15;
  glob.App = undefined;
  glob.SteamClient = {
    Apps: {
      RegisterForAppDetails(id: number, cb: any) {
        cb(id === game.id ? { strLaunchOptions: value } : { strShortcutLaunchOptions: value });
        return {
          unregister() {
            released++;
          },
        };
      },
      SetAppLaunchOptions(id: number, v: string) {
        assert.equal(id, game.id);
        called++;
        value = v;
      },
      SetShortcutLaunchOptions(id: number, v: string) {
        assert.equal(id, sc.id);
        called++;
        value = v;
      },
    },
  };
  glob.backend = () => null;
  glob.appDetailsStore = undefined;
});
test("sync callback unsubscribes and empty launch options are a known value", async () => {
  assert.equal((await read(game))?.value, "");
  assert.equal(released, 1);
});
test("Steam 64-bit ID uses exact low 32 bits for the current profile", async () => {
  glob.g_AccountID = undefined;
  glob.App = { m_CurrentUser: { strSteamID: String(76561197960265728n + 345678901n) } };
  await commit(game, "", "saved");
  glob.App = undefined;
  glob.g_AccountID = 345678901;
  assert.equal(backup(game)?.after, "saved");
  glob.g_AccountID++;
  assert.equal(backup(game), null);
});
test("per-game, per-account selections and undo of first original across two applications", async () => {
  const initial = (value = 'WINEDLLOVERRIDES="dxgi=n,b" %command% -DX12');
  const first = "PROTON_FSR4_UPGRADE=" + path + " " + initial;
  await commit(game, initial, first);
  assert.equal(value, first);
  assert.deepEqual(linked(path), [game.name]);
  const next = "PROTON_FSR4_INDICATOR=1 " + first;
  await commit(game, first, next);
  assert.equal(backup(game)?.before, initial);
  assert.equal(backup(sc), null);
  savePrefs({ ...defaults, hud: true }, game);
  assert.equal(prefs(game).hud, true);
  assert.equal(prefs(sc).hud, false);
  glob.g_AccountID = 16;
  assert.equal(backup(game), null);
  assert.equal(prefs(game).hud, false);
  glob.g_AccountID = 15;
  await commit(game, next, initial, true);
  assert.equal(value, initial);
  assert.equal(backup(game), null);
  assert.equal(called, 3);
});
test("shortcut uses dedicated setter, undo restores an empty field", async () => {
  await commit(sc, "", "~/.lsfg %command%");
  await commit(sc, value, "", true);
  assert.equal(value, "");
  assert.equal(called, 2);
});
test("manual concurrent change cannot be clobbered", async () => {
  await commit(game, "", "first");
  value = "user changed";
  await assert.rejects(commit(game, "first", "overwrite"));
  await assert.rejects(commit(game, "user changed", "overwrite"));
  await assert.rejects(commit(game, "user changed", "", true));
  assert.equal(value, "user changed");
  assert.equal(called, 1);
  forget(game);
  assert.equal(backup(game), null);
});
test("missing Steam APIs never mean empty options", async () => {
  glob.SteamClient = { Apps: {} };
  assert.equal(await read(game), null);
  await assert.rejects(commit(game, "", "new"));
  glob.backend = (name, id, user) => {
    assert.equal(user, 15);
    assert.equal(id, game.id);
    return "-dx12";
  };
  assert.deepEqual(await read(game), { value: "-dx12", disk: true });
  assert.equal(await read(sc), null);
});
test("a disk-only read can never authorize a write, even if the setter is available", async () => {
  value = "-latest";
  delete glob.SteamClient.Apps.RegisterForAppDetails;
  glob.backend = () => "-old";
  assert.deepEqual(await read(game), { value: "-old", disk: true });
  await assert.rejects(commit(game, "-old", "%command% -old"), /설정 파일/);
  assert.equal(called, 0);
  assert.equal(value, "-latest");
  assert.equal(backup(game), null);
});
test("if Steam stops responding after preview, disk cannot authorize apply or restore", async () => {
  const initial = (value = "-dx12");
  await commit(game, initial, "saved");
  const before = backup(game);
  const preview = (await read(game))!;
  const register = glob.SteamClient.Apps.RegisterForAppDetails;
  delete glob.SteamClient.Apps.RegisterForAppDetails;
  glob.backend = () => preview.value;
  value = "-new";
  await assert.rejects(commit(game, preview.value, "other"), /설정 파일/);
  await assert.rejects(commit(game, preview.value, initial, true), /설정 파일/);
  assert.equal(called, 1);
  assert.equal(value, "-new");
  assert.deepEqual(backup(game), before);
  glob.SteamClient.Apps.RegisterForAppDetails = register;
  value = "saved";
  await commit(game, preview.value, initial, true);
  assert.equal(value, initial);
  assert.equal(backup(game), null);
});
test("a stale disk match cannot verify a write before Steam returns the actual result", async () => {
  const register = glob.SteamClient.Apps.RegisterForAppDetails;
  glob.SteamClient.Apps.SetAppLaunchOptions = () => {
    delete glob.SteamClient.Apps.RegisterForAppDetails;
    glob.backend = () => {
      value = "-user-edit";
      glob.SteamClient.Apps.RegisterForAppDetails = register;
      return "requested";
    };
  };
  await assert.rejects(commit(game, "", "requested"), /저장 결과/);
  assert.equal(backup(game)?.pending, true);
  assert.equal(value, "-user-edit");
});
test("failure to back up prevents write", async () => {
  Object.defineProperty(globalThis, "localStorage", {
    value: {
      ...disk,
      setItem() {
        throw Error("quota");
      },
    },
    configurable: true,
  });
  await assert.rejects(commit(game, "", "new"), /quota/);
  assert.equal(called, 0);
});
test("ignores duplicates and non games, includes shortcuts", async () => {
  const app = { appid: game.id, display_name: game.name, app_type: 1 };
  glob.collectionStore = { localGamesCollection: { allApps: [app, app, { appid: 2, app_type: 4 }] } };
  glob.SteamClient.Apps.GetAllShortcuts = () => [
    { appid: sc.id - 4294967296, data: { strAppName: sc.name } },
  ];
  assert.deepEqual((await library()).map((g) => g.id).sort(), [game.id, sc.id].sort());
});
test("two concurrent operations result in only one write", async () => {
  const r = await Promise.allSettled([commit(game, "", "one"), commit(game, "", "two")]);
  assert.equal(called, 1);
  assert.equal(r[1].status, "rejected");
});
test("fallback clipboard handles false from execCommand and restores focus", async () => {
  let restored = false,
    gone = false,
    clipboard = "";
  glob.document = {
    activeElement: {
      focus() {
        restored = true;
      },
    },
    createElement: () => ({
      style: {},
      focus() {},
      select() {},
      remove() {
        gone = true;
      },
    }),
    body: { append() {} },
    execCommand: () => false,
  };
  Object.defineProperty(globalThis, "navigator", {
    value: {
      clipboard: {
        writeText(v: string) {
          clipboard = v;
        },
      },
    },
    configurable: true,
  });
  await copy("expected");
  assert.equal(clipboard, "expected");
  assert.ok(restored && gone);
});
