import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  confirmPending,verificationClock,backedGames,optionGame,sendOptions,liveOptions,account, appPage, running, lastGame, selectGame, read, library, backup, linked, commit,
  copy, prefs, savePrefs, forget, verifySource, canSet, shortcutsUnanswered,
} from "../src/steam";
import { defaults, parts, type Status } from "../src/commands";
import { resolveGame } from "../src/opti/shortcuts";
import { writeLaunchOptions } from "../src/opti/launchOptions";
import { Router } from "@decky/ui";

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
test("compatibility info belongs to the live game and cannot interfere with launch options",async()=>{
  glob.SteamClient.Apps.RegisterForAppDetails=(id:number,cb:any)=>{
    cb({unAppID:id, strLaunchOptions:"-x", strCompatToolName:"GE-Proton-Latest", strCompatToolDisplayName:"GE-Proton Latest"});
    cb({unAppID:id+1, strLaunchOptions:"-other",strCompatToolName:"proton_experimental"});
  };
  const info=await read(game);
  assert.deepEqual(info?.tool,{name:"GE-Proton-Latest",display:"GE-Proton Latest"});
  glob.SteamClient.Apps.RegisterForAppDetails=(id:number,cb:any)=>
    cb({unAppID:id, strShortcutLaunchOptions:"plain", get strCompatToolName(){throw Error("unavailable");}});
  const shortcut=await read(sc);
  assert.equal(shortcut?.value,"plain");
  assert.equal(shortcut?.tool,undefined);
});
let value = "",
  called = 0,
  released = 0;
beforeEach(async () => {
  // The last shortcut list outlives one test. Another account discards it.
  glob.SteamClient = glob.App = glob.libraryUIStore = undefined;
  glob.g_AccountID = 99;
  await library();
  map.clear();
  value = "";
  called = released = 0;
  Object.defineProperty(globalThis, "localStorage", { value: disk, configurable: true });
  glob.g_AccountID = 15;
  glob.App = undefined;
  glob.libraryUIStore = undefined;
  glob.collectionStore = undefined;
  glob.appStore = undefined;
  glob.location = { pathname: "/" };
  (Router as any).MainRunningApp = undefined;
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
test("an unavailable Steam user getter does not strand a valid account's undo record", async () => {
  await commit(game, "", "saved");
  glob.App = { get m_CurrentUser() { throw Error("reloading"); } };
  assert.equal(account(), 15);
  assert.equal(backup(game)?.after, "saved");
  glob.g_AccountID = 0;
  glob.libraryUIStore = { currentUserSteamID: { GetAccountID: () => 15 } };
  assert.equal(account(), 15);
  await commit(game,"saved","",true);
  assert.equal(value,"");
  assert.equal(map.size,0);
});
test("invalid or rounded Steam IDs do not override a valid account ID", () => {
  glob.App = { m_CurrentUser: { strSteamID: Number(76561197960265728n + 15n), accountid: 15 } };
  assert.equal(account(), 15);
  glob.App = { m_CurrentUser: { accountid: "0" } };
  assert.equal(account(), 15);
  glob.App = { m_CurrentUser: { get strSteamID() { throw Error("loading"); }, accountid: 17 } };
  assert.equal(account(), 17);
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
  glob.backend = (name: string, id: number, user: number) => {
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
  let diskReads = 0;
  glob.SteamClient.Apps.SetAppLaunchOptions = () => {
    called++;
    delete glob.SteamClient.Apps.RegisterForAppDetails;
    glob.backend = () => { diskReads++; return "requested"; };
    setTimeout(() => {
      value = "-user-edit";
      glob.SteamClient.Apps.RegisterForAppDetails = register;
    }, 150);
  };
  await assert.rejects(commit(game, "", "requested"), /저장 결과/);
  assert.equal(diskReads, 0);
  assert.equal(called, 1);
  assert.equal(backup(game)?.pending, true);
  assert.equal(value, "-user-edit");
});
test("failure to back up prevents write", async () => {
  Object.defineProperty(globalThis, "localStorage", {
    value: {
      ...disk,
      setItem() {
        throw new DOMException("full","QuotaExceededError");
      },
    },
    configurable: true,
  });
  await assert.rejects(commit(game, "", "new"), /저장할 공간이 부족/);
  assert.equal(called, 0);
});
test("a dropped storage write cannot permit Steam to change options without a backup", async () => {
  Object.defineProperty(globalThis, "localStorage", {
    value: { ...disk, setItem() {} },
    configurable: true,
  });
  value = "-original";
  await assert.rejects(commit(game, value, "new"), /백업/);
  assert.equal(called, 0);
  assert.equal(value, "-original");
  assert.equal(backup(game), null);
  assert.equal(savePrefs({ ...defaults, hud: true }, game), false);
});
test("a silently dropped backup deletion is reported as a failure", async () => {
  await commit(game, "", "first");
  Object.defineProperty(globalThis, "localStorage", {
    value: { ...disk, removeItem() {} },
    configurable: true,
  });
  assert.equal(forget(game), false);
  assert.equal(backup(game)?.after, "first");
  await assert.rejects(commit(game, "first", "", true), /복원했지만/);
  assert.equal(value, "");
  assert.equal(backup(game)?.after, "first");
});
test("the live Steam value can confirm a write when the setter never acknowledges it", {timeout: 6500}, async () => {
  glob.SteamClient.Apps.SetAppLaunchOptions = (_: number, next: string) => {
    called++;
    value = next;
    return new Promise(() => {});
  };
  await commit(game, "", "new");
  assert.equal(called, 1);
  assert.equal(backup(game)?.pending, false);
  assert.equal(backup(game)?.after, "new");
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

test("an explicit Steam rejection leaves no phantom backup on first apply", async () => {
  glob.SteamClient.Apps.SetAppLaunchOptions=()=>false;
  await assert.rejects(commit(game, "", "declined"), /거절/);
  assert.equal(backup(game),null);
});
test("verification cannot clear another account's restore record", async () => {
  await commit(game,"","first");
  glob.SteamClient.Apps.SetAppLaunchOptions=()=>{glob.g_AccountID=16;value="";};
  await assert.rejects(commit(game,"first","",true), /계정/);
  glob.g_AccountID=15;
  assert.equal(backup(game)?.after,"first");
});

test("an account switch while the confirmation dialog is open prevents writing", async () => {
  glob.g_AccountID=16;
  await assert.rejects(commit(game,"","other",false,15), /계정/);
  assert.equal(called,0);
  assert.equal(backup(game),null);
});

test("a partial collection is supplemented even after three games have loaded", async () => {
  const rows = [2, 3, 4].map(appid => ({ appid, app_type: 1 }));
  glob.collectionStore = { localGamesCollection: { allApps: rows } };
  glob.appStore = { allApps: [
    ...rows,
    { appid: 5, BIsInstalled: () => true },
    { appid: 6, BIsInstalled: () => false },
    { appid: 7, local_per_client_data: { installed: true } },
    { appid: 4294967304, BIsInstalled: () => true },
  ] };
  assert.deepEqual((await library()).map(g => g.id).sort(), [2,3,4,5,7]);
});

test("an explicit rejection preserves the original undo record across an account switch", async () => {
  await commit(game, "", "first");
  const previous = backup(game);
  glob.SteamClient.Apps.SetAppLaunchOptions = () => {
    glob.g_AccountID = 16;
    return false;
  };
  await assert.rejects(commit(game, "first", "second"), /거절/);
  assert.equal(backup(game), null);
  glob.g_AccountID = 15;
  assert.deepEqual(backup(game), previous);
  assert.equal(value, "first");
});

test("a stale disk result cannot validate a merged copy even when the options match", async () => {
  delete glob.SteamClient.Apps.RegisterForAppDetails;
  glob.backend = () => "-old";
  await assert.rejects(verifySource(game, "-old", 15), /설정 파일/);
});

test("merged copy checks account and launcher after reading Steam", async () => {
  glob.SteamClient.Apps.RegisterForAppDetails = (_: number, cb: any) => {
    glob.g_AccountID = 16;
    cb({ strLaunchOptions: "" });
  };
  await assert.rejects(verifySource(game, "", 15), /계정/);
  glob.SteamClient.Apps.RegisterForAppDetails = (_: number, cb: any) => {
    cb({ strShortcutLaunchOptions: "", strShortcutExe: "flatpak" });
  };
  await assert.rejects(verifySource(sc, "", 16), /런처/);
});

test("malformed backup rows cannot hide a valid shared DLL reference", async () => {
  map.set("decky-fsr:v1:15:app:10:undo", JSON.stringify({ after: 1 }));
  await commit(game, "", "PROTON_FSR4_UPGRADE=" + path + " %command%");
  assert.deepEqual(linked(path), [game.name]);
});

test("DeckyHubFix2 DLL history uses the same home aliases and command boundaries as restoration", () => {
  const ref = "FSR4_UPGRADE=" + path.replace("/home/deck", "$HOME");
  const key = "decky-fsr:v1:15:app:10:undo";
  for (const after of [ref + " %command%", "env " + ref + ' "%command%"',
    "bash -c 'FSR4_UPGRADE=" + path + " exec \"$@\"' -- %command%"]) {
    map.set(key,JSON.stringify({name:game.name,before:"",after}));
    assert.deepEqual(linked(path),[game.name]);
  }
  for (const after of ["%command% --note "+path, "env -C "+ref+" %command%", ref+".bak %command%"]) {
    map.set(key,JSON.stringify({name:game.name,before:ref+" %command%",after}));
    assert.deepEqual(linked(path),[]);
    assert.deepEqual(linked(path,true),[game.name]);
  }
});
test("shared DLL removal distinguishes backup-only references across accounts", () => {
  const before = "PROTON_FSR4_UPGRADE="+path+" %command%";
  const after = "PROTON_FSR4_UPGRADE=1 %command%";
  map.set("decky-fsr:v1:15:app:10:undo",JSON.stringify({name:game.name,before,after}));
  map.set("decky-fsr:v1:16:app:11:undo",JSON.stringify({name:"private",before,after}));
  map.set("decky-fsr:v1:15:app:12:undo",JSON.stringify({name:"Active",before,after:before}));
  assert.deepEqual(linked(path),["Active"]);
  assert.deepEqual(linked(path,true).sort(),[game.name,"다른 Steam 계정"].sort());
});

test("preference save failures are reported to the panel", () => {
  Object.defineProperty(globalThis, "localStorage", {
    value: { ...disk, setItem() { throw Error("quota"); } }, configurable: true,
  });
  assert.equal(savePrefs(defaults, game), false);
});

test("signed shortcut IDs on a library detail page use the same ID as installed shortcuts", async () => {
  glob.location.pathname = "/library/app/" + (sc.id - 4294967296);
  glob.SteamClient.Apps.GetAllShortcuts = () => [{ appid: sc.id, data: { strAppName: sc.name } }];
  assert.equal(appPage(), sc.id);
  assert.equal((await library())[0].id, appPage());
});

test("invalid app IDs cannot wrap around and select an unrelated app", () => {
  (Router as any).MainRunningApp = { appid: 4294967296 + game.id };
  assert.equal(running(), 0);
  for (const path of ["/library/app/4294967299", "/library/app/42xx", "/library/app/-2147483649"]) {
    glob.location.pathname = path;
    assert.equal(appPage(), 0);
  }
});

test("remembered signed shortcuts resolve to the installed ID and explicit deselection persists", () => {
  map.set("decky-fsr:v1:15:selected", String(sc.id - 4294967296));
  assert.equal(lastGame([sc]), sc);
  selectGame();
  assert.equal(lastGame([sc]), undefined);
});

test("LocalFix7 a low-ID shortcut owns its name and play time in either collection order",async()=>{
  const store={appid:1441,app_type:1,display_name:"Steam title",rt_last_played:999};
  const entry={appid:1441,app_type:1073741824,display_name:"Shortcut title",rt_last_played:11};
  for (const allApps of [[store,entry],[entry,store]]) {
    glob.collectionStore={localGamesCollection:{allApps}};
    const list=await library();
    assert.deepEqual(list,[{id:1441,shortcut:true,name:"Shortcut title",last:11,running:false}]);
    assert.equal(optionGame("1441").shortcut,list[0].shortcut);
  }
  glob.collectionStore={localGamesCollection:{allApps:[store]}};
  glob.SteamClient.Apps.GetAllShortcuts=async()=>[{appid:1441,data:{strAppName:"Non-Steam title"}}];
  (Router as any).MainRunningApp=store;
  const [shortcut]=await library();
  assert.deepEqual(shortcut,{id:1441,shortcut:true,name:"Non-Steam title",last:0,running:false});
  assert.equal(lastGame([shortcut]),undefined);
  (Router as any).MainRunningApp=undefined;
  glob.location.pathname="/library/app/1441";
  glob.appStore={GetAppOverviewByAppID:()=>store};
  assert.equal(lastGame([shortcut]),undefined);
  glob.SteamClient.Apps.GetAllShortcuts=async()=>[{appid:1441}];
  assert.equal((await library())[0].name,"App 1441");
});

test("LocalFix7 OptiScaler cannot open a same-ID Steam folder for a shortcut",async()=>{
  glob.collectionStore={localGamesCollection:{allApps:[{appid:1443,app_type:1073741824}]}};
  const result={found:true,source:"steam",appid:"1443",path:"/games/steam"};
  glob.backend=(method:string)=>{assert.equal(method,"find_running_game");return Promise.resolve(result);};
  await assert.rejects(resolveGame(1443),/선택한 게임/);
  result.source="shortcut";
  assert.equal(await resolveGame(1443),result);
  result.appid="1444";
  await assert.rejects(resolveGame(1443),/게임 ID/);
  assert.equal(called,0);
});

test("LocalFix7 a remembered game must keep its account and kind even across refresh",async()=>{
  const id=1442, key="decky-fsr:v1:15:selected";
  const list=async(shortcut:boolean)=>{
    glob.collectionStore={localGamesCollection:{allApps:[{appid:id,app_type:shortcut?1073741824:1}]}};
    return library();
  };
  for(const shortcut of [true,false]){
    const first=await list(shortcut);
    selectGame(first[0]);
    assert.deepEqual(JSON.parse(map.get(key)!),{id,shortcut});
    assert.equal(lastGame(first),first[0]);
    glob.g_AccountID=16;
    assert.equal(lastGame(first),undefined);
    glob.g_AccountID=15;
    const other=await list(!shortcut);
    assert.equal(lastGame(other),undefined);
    assert.equal(lastGame(other,first[0]),undefined);
    assert.equal(lastGame(await list(shortcut))?.shortcut,shortcut);
  }
  map.set(key,String(id));
  assert.equal(lastGame(await list(true)),undefined);
  assert.equal(lastGame(await list(false))?.shortcut,false);
  map.set(key,JSON.stringify({id,shortcut:"false"}));
  assert.equal(lastGame(await list(false)),undefined);
});

test("incomplete running-app data is enriched by the actual shortcut", async () => {
  (Router as any).MainRunningApp = { appid: sc.id - 4294967296 };
  glob.SteamClient.Apps.GetAllShortcuts = () => [null, { appid: sc.id, data: { strAppName: sc.name } }];
  assert.deepEqual(await library(), [{ ...sc, running: true }]);
});

test("a collection loading error does not hide shortcuts and other available games", async () => {
  glob.collectionStore = {
    get localGamesCollection() { throw Error("loading"); },
    deckDesktopApps: { allApps: [{ appid: game.id, display_name: game.name }] },
  };
  glob.SteamClient.Apps.GetAllShortcuts = () => [{ appid: sc.id, data: { strAppName: sc.name } }];
  assert.deepEqual((await library()).map(g => g.id).sort(), [sc.id, game.id].sort());
});

test("a foreground switch while loading shortcuts updates the running badge and order", async () => {
  (Router as any).MainRunningApp = { appid: game.id, display_name: game.name };
  glob.SteamClient.Apps.GetAllShortcuts = async () => {
    (Router as any).MainRunningApp = { appid: sc.id, display_name: sc.name };
    return [];
  };
  const apps = await library();
  assert.equal(apps[0].id, sc.id);
  assert.deepEqual(apps.filter(a => a.running).map(g => g.id), [sc.id]);
});

test("an older restore cannot erase a newer backup during Steam verification", async () => {
  await commit(game, "", "first");
  const replacement = { name: game.name, before: "manual", after: "later" };
  glob.SteamClient.Apps.SetAppLaunchOptions = () => {
    value = "";
    map.set("decky-fsr:v1:15:app:"+game.id+":undo", JSON.stringify(replacement));
  };
  await assert.rejects(commit(game, "first", "", true), /백업/);
  assert.deepEqual(backup(game), replacement);
});

test("discarding an older backup cannot remove a new record", async () => {
  await commit(game, "", "first");
  const old = backup(game)!;
  await commit(game, "first", "later");
  assert.equal(forget(game, old), false);
  assert.equal(backup(game)?.after, "later");
});

test("a detail notification for a different app cannot replace the requested options", async () => {
  glob.SteamClient.Apps.RegisterForAppDetails = (_: number, cb: any) => {
    cb({ unAppID: 4, strLaunchOptions: "other" });
    cb({ unAppID: game.id, strLaunchOptions: "this" });
    return { unregister() { released++; } };
  };
  assert.equal((await read(game))?.value, "this");
  assert.equal(released, 1);
  await assert.rejects(commit(game, "other", "new"), /다시 읽/);
  assert.equal(called, 0);
});

test("store fallback rejects stale details but accepts the signed form of the requested shortcut", async () => {
  delete glob.SteamClient.Apps.RegisterForAppDetails;
  glob.appDetailsStore = { GetAppDetails: () => ({
    unAppID: sc.id - 4294967296, strLaunchOptions: "foreign", strShortcutLaunchOptions: "mine"
  }) };
  assert.equal(await read(game), null);
  assert.equal((await read(sc))?.value, "mine");
});

test("an interrupted reapply can restore the last confirmed value when Steam reconnects", async () => {
  const original = value = "-dx12";
  const first = "PROTON_FSR4_UPGRADE=" + path + " %command% -dx12";
  await commit(game, original, first);
  const apps = glob.SteamClient.Apps;
  const register = apps.RegisterForAppDetails;
  const setter = apps.SetAppLaunchOptions;
  apps.SetAppLaunchOptions = () => {
    delete apps.RegisterForAppDetails;
    throw Error("offline");
  };
  await assert.rejects(commit(game, first, "second"), /offline/);
  assert.deepEqual(linked(path), [game.name]);
  apps.RegisterForAppDetails = register;
  apps.SetAppLaunchOptions = setter;
  value = "manual";
  await assert.rejects(commit(game, "manual", original, true), /복원/);
  value = first;
  await commit(game, first, original, true);
  assert.equal(value, original);
  assert.equal(backup(game), null);
});

test("a delayed accepted reapply remains restorable after a lost response", async () => {
  const original = value = "-dx12";
  await commit(game, original, "first");
  const apps = glob.SteamClient.Apps;
  const setter = apps.SetAppLaunchOptions;
  apps.SetAppLaunchOptions = () => { throw Error("lost response"); };
  await assert.rejects(commit(game, "first", "second"), /lost response/);
  value = "second";
  apps.SetAppLaunchOptions = setter;
  await commit(game, "second", original, true);
  assert.equal(value, original);
});

test("the previous value is no longer accepted after a confirmed reapply", async () => {
  await commit(game, "", path);
  await commit(game, path, "second");
  value = path;
  await assert.rejects(commit(game, path, "", true), /복원/);
  assert.deepEqual(linked(path), []);
  assert.equal(value, path);
});

test("a replaced backup cannot change the merge baseline while Steam is rechecking the options", async () => {
  await commit(game, "", "first");
  const changed = { name: game.name, before: "another base", after: "first" };
  glob.SteamClient.Apps.RegisterForAppDetails = (_: number, cb: any) => {
    map.set("decky-fsr:v1:15:app:"+game.id+":undo", JSON.stringify(changed));
    cb({ strLaunchOptions: value });
  };
  await assert.rejects(commit(game, "first", "second"), /백업/);
  assert.equal(called, 1);
  assert.deepEqual(backup(game), changed);
});

test("an apply confirmation based on a deleted backup cannot recreate it using the wrong original", async () => {
  await commit(game, "", "first");
  const shown = backup(game);
  forget(game);
  await assert.rejects(commit(game, "first", "second", false, 15, shown), /백업/);
  assert.equal(called, 1);
  assert.equal(backup(game), null);
});

test("an account change during shortcut lookup discards the old account's library and shortcut response", async () => {
  glob.collectionStore = { localGamesCollection: { allApps: [{ appid: game.id }] } };
  glob.SteamClient.Apps.GetAllShortcuts = async () => {
    if (glob.g_AccountID === 16) return [];
    glob.g_AccountID = 16;
    glob.collectionStore.localGamesCollection.allApps = [{ appid: 42 }];
    return [{ appid: sc.id }];
  };
  assert.deepEqual((await library()).map(g => g.id), [42]);
});

test("temporary Steam client getter failures use the safe read-only fallback", async () => {
  glob.SteamClient = { get Apps() { throw Error("client still loading"); } };
  glob.backend = () => "-dx12";
  assert.deepEqual(await read(game), { value: "-dx12", disk: true });
  assert.equal(canSet(game), false);
});

test("launch options resolving during a different account's session never reach the view", async () => {
  glob.SteamClient.Apps.RegisterForAppDetails = (_: number, cb: any) => {
    glob.g_AccountID = 16;
    cb({ strLaunchOptions: "-previous user" });
  };
  assert.equal(await read(game), null);
});

test("the DLL usage warning includes a quoted home path containing an apostrophe",async()=>{
  const special=path.replace("deck/","O'Neil Deck/");
  const generated=parts(defaults,{path:special} as Status).standalone;
  await commit(game, value, generated);
  assert.deepEqual(linked(special),[game.name]);
});

test("when Steam sends cached and refreshed details together the latest matching snapshot wins", async () => {
  glob.SteamClient.Apps.RegisterForAppDetails = (_: number, cb: any) => {
    cb({ unAppID: game.id, strLaunchOptions: "-stale" });
    queueMicrotask(() => cb({ unAppID: game.id, strLaunchOptions: "-live" }));
    return { unregister() { released++; } };
  };
  assert.equal((await read(game))?.value, "-live");
  await assert.rejects(commit(game, "-stale", "new"), /다시 읽/);
  assert.equal(released, 2);
  assert.equal(called, 0);
});

test("a queued detail refresh supersedes the cached value before apply or merged copy",async()=>{
  value = "-fresh";
  glob.SteamClient.Apps.RegisterForAppDetails = (_:number, cb:any) => {
    cb({unAppID:game.id, strLaunchOptions:"-cached"});
    const update = setTimeout(()=>cb({unAppID:game.id, strLaunchOptions:value}),0);
    return {unregister(){clearTimeout(update);released++;}};
  };
  await assert.rejects(commit(game, "-cached", "new"), /다시 읽/);
  await assert.rejects(verifySource(game,"-cached",15), /다시 읽/);
  assert.equal((await read(game))?.value,"-fresh");
  assert.equal(backup(game),null);
  assert.equal(called,0);
  assert.equal(released,3);
});

test("conflicting Steam APIs cannot confirm stale options or authorize a restore",async()=>{
  await commit(game,"","first");
  const original = backup(game);
  glob.SteamClient.Apps.GetAppLaunchOptions = async () => "-manually-edited";
  await assert.rejects(commit(game,"first","",true),/다시 읽/);
  await assert.rejects(verifySource(game,"first",15),/다시 읽/);
  assert.deepEqual(backup(game),original);
  assert.equal(called,1);
  glob.SteamClient.Apps.GetAppLaunchOptions = async () => value;
  await commit(game,"first","",true);
  assert.equal(backup(game),null);
});

test("a broken optional launch-options getter keeps working detail notifications usable",async()=>{
  glob.SteamClient.Apps.GetAppLaunchOptions = async () => { throw Error("temporarily unavailable"); };
  await commit(game,"","applied");
  assert.equal(backup(game)?.after,"applied");
  assert.equal((await read(game))?.value,"applied");
});

test("a Steam setter that disappears while checking the preview must not be reused", async () => {
  glob.SteamClient.Apps.RegisterForAppDetails = (_: number, cb: any) => {
    delete glob.SteamClient.Apps.SetAppLaunchOptions;
    cb({ strLaunchOptions: value });
  };
  await assert.rejects(commit(game, "", "requested"), /쓰기/);
  assert.equal(called, 0);
  assert.equal(backup(game), null);
});

test("a non-callable shortcut setter cannot leave a pending backup", async () => {
  glob.SteamClient.Apps.SetShortcutLaunchOptions = {};
  await assert.rejects(commit(sc, "", "requested"), /쓰기/);
  assert.equal(backup(sc), null);
});

test("copying merged options rechecks the original even if Steam's current value is unchanged", async () => {
  await commit(game, "", "first");
  const shown = backup(game);
  forget(game);
  await assert.rejects(verifySource(game, "first", 15, false, shown), /백업/);
});

test("a detached focus target must not turn a successful clipboard copy into an error", async () => {
  let copied = false, removed = false;
  glob.document = {
    activeElement: { isConnected: false, focus() { throw Error("detached"); } },
    createElement: () => ({ style: {}, focus() {}, select() {}, remove() { removed = true; } }),
    body: { append() {} },
    execCommand: () => { copied = true; return true; }
  };
  await copy("text");
  assert.ok(copied && removed);
});

test("a failed text selection still uses the clipboard API and cleans up its temporary field",async()=>{
  let copied="", removed=false;
  glob.document = {
    activeElement: null,
    createElement: () => ({
      style: {}, focus() {}, select() { throw Error("not selectable"); }, remove() { removed=true; },
    }),
    body: { append() {} },
    execCommand: () => true,
  };
  Object.defineProperty(globalThis, "navigator", {
    value: { clipboard: { async writeText(text:string) { copied=text; } } }, configurable: true,
  });
  await copy("actual launch options");
  assert.equal(copied,"actual launch options");
  assert.equal(removed,true);
});

test("fallback clipboard completion does not steal focus from a newly selected control", async () => {
  let stolen = false;
  glob.document = {
    activeElement: { focus() { stolen = true; } },
    createElement: () => ({ style: {}, focus() {}, select() {}, remove() {} }),
    body: { append() {} },
    execCommand: () => false
  };
  Object.defineProperty(globalThis, "navigator", {
    value: { clipboard: { async writeText() { glob.document.activeElement = {}; } } },
    configurable: true
  });
  await copy("text");
  assert.equal(stolen, false);
});
test("mod options reject non-decimal Steam app ids before choosing a setter",()=>{
 for (const item of ["1e2","0x10"," 9","23.0","0012","+4","-0","4294967296"])assert.throws(()=>optionGame(item));
 assert.equal(optionGame("-123").id,4294967173);
});
test("mod writes use Steam's shortcut designation even with a low numeric ID",async()=>{
 const id=1234;
 glob.appStore={GetAppOverviewByAppID:(app:number)=>({appid:app,BIsShortcut:()=>true})};
 glob.SteamClient.Apps.SetShortcutLaunchOptions=(actual:number,next:string)=>{assert.equal(actual,id);value=next};
 assert.equal(await liveOptions(String(id)),"");
 await sendOptions(String(id),"%command% -dx12");
 assert.equal(await liveOptions(String(id)),"%command% -dx12");
});
test("a missing account cannot leave an anonymous undo that disappears after reload",async()=>{
 glob.g_AccountID=0;
 await assert.rejects(commit(game,"","-dx12",false,0,null),/계정/);
 assert.equal(called,0);
});

test("Audit5 management ignores noncanonical or out-of-range backup keys",()=>{
  for (const id of ["0", "123", "0123", "4294967296", "4294967295"]) {
    map.set("decky-fsr:v1:15:app:"+id+":undo",JSON.stringify({before:"",after:"test"}));
  }
  assert.deepEqual(backedGames().map(g=>g.id),[123,4294967295]);
});

test("a low-ID shortcut cannot be restored after its matching Steam app takes over", async () => {
  const shortcut={id:1234,name:"Shortcut",last:0,shortcut:true};
  const record={name:"Shortcut",before:"-shortcut",after:"-same"};
  const regular={name:"Steam",before:"-steam",after:"-same"};
  map.set("decky-fsr:v1:15:shortcut:1234:undo",JSON.stringify(record));
  map.set("decky-fsr:v1:15:app:1234:undo",JSON.stringify(regular));
  assert.equal(backedGames().length,2);
  glob.collectionStore={localGamesCollection:{allApps:[{appid:1234,app_type:1}]}};
  glob.backend=()=>({});
  glob.SteamClient.Apps.RegisterForAppDetails=(_:number,cb:Function)=>cb({
    strLaunchOptions:"-same", strShortcutLaunchOptions:"-same",
  });
  const dispatch={submitted:false,checkStatus:()=>{}};
  await assert.rejects(commit(shortcut,"-same","-shortcut",true,15,record,undefined,dispatch),/바뀌었습니다/);
  assert.equal(dispatch.submitted,false);
  assert.deepEqual(backup(shortcut),record);
  assert.deepEqual(backup({...shortcut,shortcut:false}),regular);
});

test("LocalFix8 denied storage access is distinct from malformed history",async()=>{
  const key="decky-fsr:v1:15:app:"+game.id+":undo";
  const raw=JSON.stringify({name:game.name,before:"",after:"test"});
  map.set(key,raw);
  Object.defineProperty(globalThis,"localStorage",{value:{...disk,getItem(){throw new DOMException("blocked","SecurityError");}},configurable:true});
  await assert.rejects(commit(game,"","new"),/저장소에 접근할 수 없습니다/);
  assert.equal(map.get(key),raw);
  assert.equal(called,0);
});
test("a corrupt recovery record must survive a new launch option request", async () => {
  const k = "decky-fsr:v1:15:app:2358720:undo";
  for (const broken of ["{", "null", '{"before":0,"after":"saved"}']) {
    map.set(k,broken);
    await assert.rejects(commit(game, "", "new"), /백업.*손상/);
    assert.equal(map.get(k),broken);
    assert.equal(called,0);
  }
});

test("Steam short-lived echo must not confirm an apply or erase the original",async()=>{
  const apps=glob.SteamClient.Apps;
  const times:number[]=[];
  let sent=0;
  value="-old";
  apps.RegisterForAppDetails=undefined;
  apps.GetAppLaunchOptions=async()=>{if(sent)times.push(performance.now()-sent);return value;};
  apps.SetAppLaunchOptions=(_:number,v:string)=>{
    sent=performance.now();called++;value=v;
    setTimeout(()=>{value="-old"},450);
  };
  await assert.rejects(commit(game,"-old","new"),/돌아갔/);
  assert.equal(called,1);
  assert.ok(times.length===3 && times[1]>=970 && times[2]>=2970);
  assert.equal(backup(game)?.before,"-old");
  assert.equal(backup(game)?.pending,true);
});
test("Steam restore reverting after one second keeps the confirmed backup",async()=>{
  await commit(game,"","first");
  const prior=backup(game);
  glob.SteamClient.Apps.SetAppLaunchOptions=()=>{
    value="";setTimeout(()=>{value="first"},1500);
  };
  await assert.rejects(commit(game,"first","",true),/돌아갔/);
  assert.deepEqual(backup(game),prior);
});
test("Steam external change between samples is preserved without retry",async()=>{
  glob.SteamClient.Apps.SetAppLaunchOptions=()=>{
    called++;value="new";setTimeout(()=>{value="user change"},300);
  };
  await assert.rejects(commit(game,"","new"),/저장 결과/);
  assert.equal(value,"user change");
  assert.equal(called,1);
  assert.equal(backup(game)?.pending,true);
});
test("Steam subscription-only shortcut must retain the value across samples",async()=>{
  await commit(sc,"","shortcut argument");
  assert.equal(backup(sc)?.pending,false);
  assert.equal(called,1);
});

for (const mode of ["late", "missed", "cached", "disconnected", "unchanged"]) {
  test("Steam verification handles " + mode + " without repeating the write",async ctx=>{
    const apps=glob.SteamClient.Apps;
    delete apps.RegisterForAppDetails;
    let n=0;
    const slots:number[]=[];
    ctx.mock.method(verificationClock,"wait",async (_:number,offset:number)=>{slots.push(offset);});
    apps.GetAppLaunchOptions=()=>{
      if (!called) return "";
      n++;
      if (mode==="disconnected") delete apps.GetAppLaunchOptions;
      if (mode==="cached" || (mode==="missed" && n===3)) throw Error("offline");
      if (mode==="unchanged" || (mode==="late" && n<=3)) return "";
      return value;
    };
    glob.appDetailsStore={GetAppDetails:()=>({strLaunchOptions:value})};
    if (mode==="cached" || mode==="disconnected" || mode==="unchanged") {
      await assert.rejects(commit(game,"","new"),/저장 결과/);
      assert.equal(backup(game)?.pending,true);
      assert.equal(n,mode==="disconnected"?1:4);
    } else {
      await commit(game,"","new");
      assert.equal(backup(game)?.pending,false);
      assert.equal(n,5);
      assert.deepEqual(slots,[0,1000,3000,4000,5000]);
    }
    assert.equal(called,1);
  });
}
test("a broken live callback cannot authorize a write from stale cache",async()=>{
  glob.appDetailsStore={GetAppDetails:()=>({strLaunchOptions:""})};
  glob.SteamClient.Apps.RegisterForAppDetails=()=>{throw Error("offline")};
  await assert.rejects(commit(game,"","new"),/캐시/);
  assert.equal(called,0);
  assert.equal(backup(game),null);
});

test("preflight retries a dropped reader before falling back to stale disk",async()=>{
  const apps=glob.SteamClient.Apps, register=apps.RegisterForAppDetails;
  glob.backend=()=>"-disk";
  apps.RegisterForAppDetails=()=>{apps.RegisterForAppDetails=register;throw Error("reconnecting")};
  await commit(game,"","wanted");
  assert.equal(called,1);
  assert.equal(backup(game)?.after,"wanted");
});
test("preflight waits for delayed details before overwriting cached options",async()=>{
  glob.SteamClient.Apps.RegisterForAppDetails=(_:number,cb:any)=>{
    cb({strLaunchOptions:""});
    const timer=setTimeout(()=>cb({strLaunchOptions:"-private"}),65);
    return {unregister(){clearTimeout(timer)}};
  };
  await assert.rejects(commit(game,"","wanted"),/다시 읽/);
  assert.equal(called,0);
  assert.equal(backup(game),null);
});
test("preflight retries a conflict only with agreement from both readers",async()=>{
  const apps=glob.SteamClient.Apps;
  let n=0;
  apps.GetAppLaunchOptions=()=>++n===1?"-cached":value;
  assert.equal((await read(game))?.value,"");
  assert.equal(n,2);
  apps.GetAppLaunchOptions=()=>{delete apps.GetAppLaunchOptions;return "-other"};
  await assert.rejects(commit(game,"","wanted"),/다시 읽/);
  assert.equal(called,0);
});
test("preflight reconnect never crosses accounts",async()=>{
  const apps=glob.SteamClient.Apps;
  apps.RegisterForAppDetails=()=>{setTimeout(()=>glob.g_AccountID=32,40);throw Error("offline")};
  await assert.rejects(commit(game,"","wanted"),/계정/);
  assert.equal(called,0);
});
for (const restore of [false,true]) test("ComboFix2 conflicting API cannot disappear to confirm "+(restore?"restore":"apply"),async ctx=>{
  ctx.mock.method(verificationClock,"wait",async()=>{});
  const apps=glob.SteamClient.Apps;
  value="-original";
  if (restore) await commit(game,value,"applied");
  const old=value, prior=backup(game);
  let echo=old, samples=0;
  apps.RegisterForAppDetails=(_:number,cb:any)=>cb({strLaunchOptions:echo});
  apps.SetAppLaunchOptions=(_:number,next:string)=>{echo=next;return true};
  apps.GetAppLaunchOptions=()=>{
    if (echo!==old && ++samples>1) throw Error("offline");
    return value;
  };
  await assert.rejects(commit(game,value,restore?"-original":"applied",restore),/저장 결과/);
  assert.equal(value,old);
  if (restore) assert.deepEqual(backup(game),prior);
  else assert.equal(backup(game)?.pending,true);
});
test("ComboFix2 late return to baseline clears the empty undo record",async ctx=>{
  ctx.mock.method(verificationClock,"wait",async()=>{});
  value="-original";
  await commit(game,value,"applied");
  glob.SteamClient.Apps.SetAppLaunchOptions=()=>true;
  await assert.rejects(commit(game,value,"-original"),/저장 결과/);
  value="-original";
  assert.equal(await confirmPending(game,value,15),true);
  assert.equal(backup(game),null);
});

test("manual reread confirms a delayed write without resending or losing undo",async ctx=>{
  ctx.mock.method(verificationClock,"wait",async()=>{});
  value="-original";
  glob.SteamClient.Apps.SetAppLaunchOptions=()=>{called++};
  await assert.rejects(commit(game,value,"wanted"),/저장 결과/);
  value="wanted";
  assert.equal(await confirmPending(game,value,15),true);
  assert.equal(backup(game)?.pending,false);
  assert.equal(backup(game)?.before,"-original");
  assert.equal(called,1);
});
test("manual reread cannot confirm an edit or replace newer undo",async ctx=>{
  const k="decky-fsr:v1:15:app:2358720:undo";
  const prior={name:game.name,before:"-old",after:"wanted",pending:true};
  map.set(k,JSON.stringify(prior));
  ctx.mock.method(verificationClock,"wait",async()=>{});
  value="-edited";
  assert.equal(await confirmPending(game,"wanted",15),false);
  assert.deepEqual(backup(game),prior);
  value="wanted";
  const register=glob.SteamClient.Apps.RegisterForAppDetails;
  glob.SteamClient.Apps.RegisterForAppDetails=(...args:any[])=>{
    map.set(k,JSON.stringify({...prior,before:"newer"}));return register(...args);
  };
  assert.equal(await confirmPending(game,"wanted",15),false);
  assert.equal(backup(game)?.before,"newer");
  assert.equal(called,0);
});

test("async reply lost without applying must keep backup and never resend",async ctx=>{
  ctx.mock.method(verificationClock,"wait",async()=>{});
  value="original";
  glob.SteamClient.Apps.SetAppLaunchOptions=async()=>{called++;throw Error("lost")};
  await assert.rejects(commit(game,value,"wanted"),/저장 결과/);
  assert.equal(called,1);
  assert.equal(backup(game)?.pending,true);
  assert.equal(backup(game)?.before,"original");
});
test("async reply lost during shortcut edit still requires live verification",async ctx=>{
  ctx.mock.method(verificationClock,"wait",async()=>{});
  glob.SteamClient.Apps.SetShortcutLaunchOptions=async(_:number,v:string)=>{
    called++;value=v;throw Error("reply lost");
  };
  await commit(sc,"","wanted");
  assert.equal(called,1);
  assert.equal(backup(sc)?.pending,false);
});
test("async explicit refusal cannot be masked by a matching cached echo",async()=>{
  glob.SteamClient.Apps.SetAppLaunchOptions=async(_:number,v:string)=>{
    called++;value=v;return false;
  };
  await assert.rejects(commit(game,"","wanted"),/거절/);
  assert.equal(called,1);
  assert.equal(backup(game),null);
});

test("silent first subscription reconnects before using the disk fallback",async ctx=>{
  ctx.mock.method(verificationClock,"wait",async()=>{});
  const apps=glob.SteamClient.Apps, register=apps.RegisterForAppDetails;
  let dropped=0,diskReads=0;
  glob.backend=()=>{diskReads++;return "-stale"};
  apps.RegisterForAppDetails=()=>{
    apps.RegisterForAppDetails=register;
    return {unregister(){dropped++}};
  };
  await commit(game,"","wanted");
  assert.equal(diskReads,0);
  assert.equal(dropped,1);
  assert.equal(called,1);
  assert.equal(backup(game)?.pending,false);
});
test("late details get their full settle window before falling back",async()=>{
  let subscriptions=0;
  glob.SteamClient.Apps.RegisterForAppDetails=(_:number,cb:any)=>{
    subscriptions++;
    const a=setTimeout(()=>cb({strLaunchOptions:"-cached"}),1440);
    const b=setTimeout(()=>cb({strLaunchOptions:"-fresh"}),1515);
    return {unregister(){clearTimeout(a);clearTimeout(b);released++}};
  };
  assert.deepEqual(await read(game),{value:"-fresh",launcher:false});
  assert.equal(subscriptions,1);
  assert.equal(released,1);
});
test("two silent subscriptions release both handles and cannot authorize a cached write",async()=>{
  glob.SteamClient.Apps.RegisterForAppDetails=()=>({unregister(){released++}});
  glob.backend=()=>"";
  await assert.rejects(commit(game,"","wanted"),/설정 파일/);
  assert.equal(released,2);
  assert.equal(called,0);
  assert.equal(backup(game),null);
});
test("silent reader reconnect cannot overwrite a newer manual edit",async()=>{
  const apps=glob.SteamClient.Apps, register=apps.RegisterForAppDetails;
  apps.RegisterForAppDetails=()=>{
    apps.RegisterForAppDetails=register;
    return {unregister(){value="-manual";released++}};
  };
  await assert.rejects(commit(game,"","wanted"),/다시 읽/);
  assert.equal(called,0);
  assert.equal(value,"-manual");
  assert.equal(released,2);
});

import {checkedBackup} from "../src/steam";
test("FullSweep 1 malformed transaction metadata never authorizes Steam writes",()=>{
  const key="decky-fsr:v1:15:app:"+game.id+":undo";
  for (const extra of [{pending:"false"},{pending:1},{pending:true,previousAfter:34}]){
    map.set(key,JSON.stringify({name:"old",before:"",after:"test",...extra}));
    assert.throws(()=>checkedBackup(game),/백업/);
  }
});
test("FullSweep 1 unconfirmed first write still references original DLL",()=>{
  map.set("decky-fsr:v1:15:app:"+game.id+":undo",JSON.stringify({
    name:game.name,before:"PROTON_FSR4_UPGRADE="+path+" %command%",after:"%command%",pending:true
  }));
  assert.deepEqual(linked(path),[game.name]);
});

test("Audit4 stale shortcut list cannot replace a newer list after two overlapping refreshes", async()=>{
  const apps=glob.SteamClient.Apps;
  let done!: (list:unknown[])=>void;
  apps.GetAllShortcuts=()=>new Promise(resolve=>{done=resolve;});
  const first=library();
  apps.GetAllShortcuts=async()=>[{appid:2345}];
  await library();
  done([{appid:5678}]);
  await first;
  assert.equal(optionGame("2345").shortcut,true);
  assert.equal(optionGame("5678").shortcut,false);
});

test("Audit4 a shortcut discovered during a live read must not receive the normal app setter",async ctx=>{
  ctx.mock.method(verificationClock,"wait",async()=>{});
  const apps=glob.SteamClient.Apps;
  apps.RegisterForAppDetails=(_:number,cb:Function)=>{
    glob.collectionStore={deckDesktopApps:{allApps:[{appid:game.id,app_type:1073741824}]}};
    cb({strLaunchOptions:value,strShortcutLaunchOptions:"-mine"});
  };
  await assert.rejects(commit(game,"","-new"));
  assert.equal(called,0);
  assert.equal(backup(game),null);
});

test("Audit4 a shortcut that becomes a normal app during verification keeps both fields",async ctx=>{
  ctx.mock.method(verificationClock,"wait",async()=>{});
  const entry={appid:1234,app_type:1073741824};
  const shortcut={...game,id:1234,shortcut:true};
  glob.collectionStore={localGamesCollection:{allApps:[entry]}};
  glob.SteamClient.Apps.RegisterForAppDetails=(_:number,cb:Function)=>{
    entry.app_type=1;
    cb({strLaunchOptions:"-mine",strShortcutLaunchOptions:value});
  };
  glob.SteamClient.Apps.SetShortcutLaunchOptions=(_:number,next:string)=>{called++;value=next};
  await assert.rejects(commit(shortcut,"","-new"));
  assert.equal(called,0);
  assert.equal(backup(shortcut),null);
});

for (const wasShortcut of [true,false]) test("Audit4 do not mix Steam fields across a type change "+wasShortcut,async()=>{
  const entry={appid:1234,app_type:wasShortcut?1073741824:1};
  glob.collectionStore={localGamesCollection:{allApps:[entry]}};
  glob.SteamClient.Apps.RegisterForAppDetails=(_:number,cb:Function)=>{
    entry.app_type=wasShortcut?1:1073741824;
    cb({strLaunchOptions:"-normal",strShortcutLaunchOptions:"-mine"});
  };
  assert.equal(await liveOptions("1234"),null);
});

for (const source of ["collection","installed","running","shortcuts"]) {
  test("Audit4 mod tabs read and edit the same low-ID shortcut as Combo via "+source, async()=>{
    const row={appid:1234,display_name:"Example",app_type:1073741824};
    glob.appStore={GetAppOverviewByAppID:()=>({appid:1234,app_type:1})};
    const apps=glob.SteamClient.Apps;
    if (source==="collection") glob.collectionStore={localGamesCollection:{allApps:[row]}};
    if (source==="installed") glob.appStore.allApps=[{...row,BIsInstalled:()=>true}];
    if (source==="running") (Router as any).MainRunningApp=row;
    if (source==="shortcuts") apps.GetAllShortcuts=async()=>[{appid:1234,data:{strAppName:row.display_name}}];
    apps.RegisterForAppDetails=(_:number,cb:Function)=>cb({strLaunchOptions:"",strShortcutLaunchOptions:"-saved"});
    apps.SetShortcutLaunchOptions=(id:number,v:string)=>{assert.equal(id,1234);value=v;};
    const [game]=await library();
    assert.equal(game.shortcut,true);
    assert.equal(await liveOptions("1234"),"-saved");
    await sendOptions("1234","-updated");
    assert.equal(value,"-updated");
    assert.equal(called,0);
    if (source==="shortcuts") {
      glob.g_AccountID=16;
      assert.equal(optionGame("1234").shortcut,false);
      glob.g_AccountID=15;
      apps.GetAllShortcuts=async()=>[];
      await library();
      assert.equal(optionGame("1234").shortcut,false);
    }
  });
}

test("FrameFix4 collection and mod tabs agree on low shortcut IDs while appStore reconnects", async()=>{
  const entry={appid:1234, display_name:"Custom", app_type:1073741824};
  glob.collectionStore={deckDesktopApps:{allApps:[entry]}};
  glob.appStore={GetAppOverviewByAppID(){throw Error("loading")}};
  assert.equal((await library())[0].shortcut,true);
  assert.equal(optionGame("1234").shortcut,true);
  assert.equal(optionGame("1235").shortcut,false);
  let writes=0;
  glob.SteamClient.Apps.SetShortcutLaunchOptions=(id:number)=>{assert.equal(id,1234);writes++};
  await sendOptions("1234","%command%");
  assert.equal(writes,1);
  assert.equal(called,0);
});
test("FrameFix4 incomplete collection metadata is enriched by installed shortcut overview",async()=>{
  const entry={appid:1234,display_name:"Custom",rt_last_time_played:42};
  glob.collectionStore={localGamesCollection:{allApps:[entry]}};
  glob.appStore={allApps:[{...entry,BIsShortcut:()=>true,BIsInstalled:()=>true}]};
  assert.equal((await library())[0].shortcut,true);
});

const id64 = (n: number) => String(76561197960265728n + BigInt(n));
test("no launch options are written while Steam's stores name different accounts", async ctx => {
  ctx.mock.method(verificationClock, "wait", async () => {});
  const refused = /계정 정보가 서로 달라/;
  glob.App = { m_CurrentUser: { strSteamID: id64(15), accountid: 15 } };
  glob.g_AccountID = 16;
  glob.libraryUIStore = { currentUserSteamID: { GetAccountID: () => 16 } };
  assert.equal(account(), 15);
  await assert.rejects(commit(game, "", "-new", false, 15), refused);
  await assert.rejects(verifySource(game, "", 15), refused);
  await assert.rejects(sendOptions(String(game.id), "-new"), refused);
  let staged = 0;
  await assert.rejects(writeLaunchOptions(String(game.id), "", "-new", () => true, () => { staged++; return () => {}; }), refused);
  assert.deepEqual([called, staged, map.size], [0, 0, 0]);
  // A store that is not available yet is no conflict.
  glob.g_AccountID = undefined;
  glob.libraryUIStore = { get currentUserSteamID() { throw Error("loading"); } };
  await commit(game, "", "-new", false, 15);
  assert.equal(value, "-new");
});

test("an account switch that starts during the last reading prevents the write", async () => {
  glob.App = { m_CurrentUser: { strSteamID: id64(15) } };
  glob.SteamClient.Apps.RegisterForAppDetails = (_: number, cb: any) => {
    glob.g_AccountID = 16;
    cb({ strLaunchOptions: value });
  };
  await assert.rejects(commit(game, "", "-new", false, 15), /계정 정보가 서로 달라/);
  assert.equal(called, 0);
  assert.equal(backup(game), null);
});

test("a switch right after the write leaves the undo record unconfirmed", async ctx => {
  ctx.mock.method(verificationClock, "wait", async () => {});
  glob.App = { m_CurrentUser: { strSteamID: id64(15) } };
  glob.SteamClient.Apps.SetAppLaunchOptions = (_: number, v: string) => { value = v; glob.g_AccountID = 16; };
  await assert.rejects(commit(game, "", "-new", false, 15), /원래 계정에서/);
  assert.equal(backup(game)?.pending, true);
});

test("a silent shortcut query keeps the last list, agrees with optionGame and recovers", async () => {
  const apps = glob.SteamClient.Apps;
  apps.GetAllShortcuts = async () => [{ appid: 1234, data: { strAppName: "Mine" } }, { appid: sc.id, data: { strAppName: sc.name } }];
  glob.collectionStore = { localGamesCollection: { allApps: [] } };
  await library();
  assert.equal(shortcutsUnanswered(), false);
  const late: ((rows: unknown[]) => void)[] = [];
  apps.GetAllShortcuts = () => new Promise(resolve => late.push(resolve));
  await library();
  assert.equal(shortcutsUnanswered(), true);
  // Steam installs a game which reuses the number of the shortcut.
  glob.collectionStore.localGamesCollection.allApps = [{ appid: 1234, app_type: 1, display_name: "Steam Game" }];
  const start = performance.now();
  const games = await library();
  assert.ok(performance.now() - start < 700, "later readings do not wait as long");
  assert.deepEqual(games.map(g => [g.id, g.shortcut, g.name]).sort(), [[1234, true, "Mine"], [sc.id, true, sc.name]]);
  assert.equal(optionGame("1234").shortcut, true);
  apps.RegisterForAppDetails = (_: number, cb: any) => cb({ strLaunchOptions: "-steam", strShortcutLaunchOptions: "-mine" });
  apps.SetShortcutLaunchOptions = apps.SetAppLaunchOptions = () => assert.fail("uncertain target");
  const shown = games.find(g => g.id === 1234)!;
  await assert.rejects(commit(shown, "-mine", "-new"), /비 Steam 게임 목록/);
  await assert.rejects(sendOptions("1234", "-new"), /비 Steam 게임 목록/);
  // The reply comes after the deadline. The next reading uses it at once.
  late[late.length - 1]([]);
  await Promise.resolve(); await Promise.resolve();
  assert.equal(shortcutsUnanswered(), false);
  assert.equal(optionGame("1234").shortcut, false);
  apps.GetAllShortcuts = async () => [];
  assert.deepEqual((await library()).map(g => [g.id, g.shortcut]), [[1234, false]]);
});

test("a failed shortcut query is not passed on to another account", async () => {
  const apps = glob.SteamClient.Apps;
  apps.GetAllShortcuts = async () => [{ appid: 1234 }];
  await library();
  apps.GetAllShortcuts = async () => { throw Error("offline"); };
  assert.deepEqual((await library()).map(g => g.id), [1234]);
  assert.equal(shortcutsUnanswered(), true);
  glob.g_AccountID = 16;
  assert.equal(shortcutsUnanswered(), false);
  assert.deepEqual(await library(), []);
});
