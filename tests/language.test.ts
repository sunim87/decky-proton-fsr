import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {language, languages, systemLanguage, selectLanguage, selectedLanguage, storageKey, syncLanguage, recognizeLanguage} from "../src/locale/language";
import { t } from "../src/locale";
import {jsx} from "../src/locale/jsx-runtime";
import ui from "../src/locale/ui";
import eclipseSpace from "../src/locale/eclipseSpace";
import hudScope from "../src/locale/hudScope";
import optiRollback from "../src/locale/optiRollback";
import opti from "../src/locale/opti";
import options from "../src/locale/options";
import backend from "../src/locale/backend";
import v10 from "../src/locale/v10";

const catalogs = {backend,v10,options,opti,ui,eclipseSpace,hudScope,optiRollback};
import { LocalizationManager, localizeStrEnum } from "../src/overlay/i18n";
const w=globalThis as any;
const db=new Map<string,string>();
Object.defineProperty(w,"localStorage",{configurable:true,value:{
  getItem:(key:string)=>db.get(key) ?? null,
  setItem:(key:string,value:string)=>db.set(key,value)
}});

test("SteamOS locale names, Steam aliases, region tags and script variants",()=>{
  for(const [locale,aliases] of Object.entries({
    ko:["koreana","korean","ko-KR","ko_KR.UTF-8"],
    en:["english","en-US","en_GB"],
    ja:["Japanese","ja-JP","ja"],
    "zh-cn":["schinese","zh-CN","zh","zh-Hans","zh_SG","sc-sc"],
    "zh-tw":["tchinese","zh-TW","zh_HK","zh-Hant-HK","zh-MO"],
  })) for(const alias of aliases) assert.equal(recognizeLanguage(alias),locale);
  for(const value of [null,["ja"],"not-set","constructor","__proto__"]) assert.equal(recognizeLanguage(value),undefined);
});
test("Steam UI language wins over CEF, stale replies and manual selection survive changes",async()=>{
  w.document={documentElement:{lang:"zh-Hant"}};
  selectLanguage("auto");
  let done!:(s:string)=>void;
  w.SteamClient={Settings:{GetCurrentLanguage:()=>new Promise<string>(resolve=>{done=resolve;})}};
  const first=syncLanguage();
  w.SteamClient.Settings.GetCurrentLanguage=async()=>"japanese";
  await syncLanguage();
  done("english");await first;
  assert.equal(language(),"ja");
  selectLanguage("ko");
  assert.equal(db.get(storageKey),"ko");
  w.SteamClient.Settings.GetCurrentLanguage=async()=>"schinese";
  await syncLanguage();
  assert.equal(language(),"ko");
  assert.equal(systemLanguage(),"zh-cn");
  selectLanguage("auto");
  assert.equal(language(),"zh-cn");
  w.SteamClient.Settings.GetCurrentLanguage=async()=>"french";
  await syncLanguage();
  assert.equal(language(),"en");
  w.SteamClient.Settings.GetCurrentLanguage=async()=>{throw Error("offline")};
  await syncLanguage();
  assert.equal(language(),"zh-tw");
  assert.equal(selectedLanguage(),"auto");
  assert.equal(selectLanguage("bad" as any),false);
  assert.equal(language(),"zh-tw");
});
test("storage unavailable uses the chosen session language without losing persisted preference",()=>{
  assert.equal(selectLanguage("auto"),true);
  const store=w.localStorage, original=store.setItem;
  store.setItem=()=>{throw Error("quota")};
  try {
    assert.equal(selectLanguage("ja"),false);
    assert.equal(t("게임 선택"),"ゲームを選択");
    assert.equal(db.get(storageKey),"auto");
  } finally {store.setItem=original;}
});
test("switching all locales updates UI and overlay labels without changing any keys",()=>{
  const translations=new Set();
  for (const lang of Object.keys(languages) as (keyof typeof languages)[]) {
    selectLanguage(lang);
    translations.add(t("게임 선택"));
    const label=LocalizationManager.getString(localizeStrEnum.CPU_TEMP_LABEL);
    assert.ok(label);
    if(lang!=="ko") assert.doesNotMatch(label,/[가-힣]/);
    else assert.equal(t("게임 선택"),"게임 선택");
  }
  assert.equal(translations.size,5);
});
test("localized display props preserve commands, literal game names, paths, callbacks, menu data and routes",()=>{
  selectLanguage("en");
  const onClick=()=>true;
  const raw='CUSTOM=1 ~/.lsfg %command% -title "게임 설정"';
  const item={data:"게임",label:"게임 선택"};
  const tab={id:"게임",title:"게임 선택"};
  const props=(jsx("div",{title:"게임 선택",value:raw,onClick,rgOptions:[item],tabs:[tab]}) as any).props;
  assert.equal(props.title,"Select game");
  assert.equal(props.onClick,onClick);
  assert.equal(props.value,raw);
  assert.equal(props.tabs[0].id,tab.id);
  assert.equal(props.rgOptions[0].data,item.data);
  assert.equal(item.label,"게임 선택");
  for(const text of ["서울 게임","게임 선택","/home/deck/내 게임",raw,"비어 있음"]){
    const literal=(jsx("div",{translate:"no",children:text}) as any).props;
    assert.equal(literal.children,text);
    assert.equal((jsx("span",{className:"code",children:text}) as any).props.children,text);
  }
  assert.equal(t("2시간 42분"),"2h 42m");
  assert.equal(t("3단계"),"Level 3");
  assert.equal(t("1.2 MiB/s · 남은 시간 2분 14초"),"1.2 MiB/s · 2m 14s left");
});
test("language packs provide four non-Korean variants and preserve dynamic placeholders",()=>{
  const fields=(s:string)=>[...new Set(s.match(/\{\d+\}/g) ?? [])].sort();
  for(const entries of [ui,opti,options,backend]) assert.ok(Object.keys(entries).length>300);
  for(const entries of Object.values(catalogs)){
    assert.ok(Object.keys(entries).length);
    for(const [source,values] of Object.entries(entries)){
      assert.equal(values.length,4,source);
      for(const translation of values){
        assert.doesNotMatch(translation,/[가-힣]/,source);
        assert.deepEqual(fields(source),fields(translation),source);
      }
    }
  }
});

test("every catalog is merged, and no two of them disagree about one message",()=>{
  const index=readFileSync("src/locale/index.ts","utf8");
  const merged=/const source[^=]*= \{([^}]*)\}/.exec(index)![1].match(/\w+/g);
  assert.deepEqual([...merged!].sort(),Object.keys(catalogs).sort());
  const owner=new Map<string,string>();
  for (const [name,entries] of Object.entries(catalogs)) for (const key of Object.keys(entries)) {
    // Rendering ignores surrounding and repeated spaces.
    const normal=key.trim().replace(/\s+/g," ");
    assert.equal(owner.get(normal),undefined,name+" repeats "+normal);
    owner.set(normal,name);
  }
});

test("all plugin-owned source messages localize while preserving dynamic values",()=>{
  const catalog = Object.assign({},...Object.values(catalogs));
  for (const code of ["en","ja","zh-cn","zh-tw"] as const) {
    selectLanguage(code);
    for (const key of Object.keys(catalog)) {
      const text = key.replace(/\{(\d+)\}/g,(_,i)=>"_V"+i+"_");
      const result = t(text);
      assert.doesNotMatch(result,/[가-힣]/,code+" "+key);
      for (const field of text.matchAll(/_V\d+_/g)) assert.ok(result.includes(field[0]),code+" "+key);
    }
    assert.equal(t('TITLE="서울 게임" %command% -title "게임 선택"'),'TITLE="서울 게임" %command% -title "게임 선택"');
  }
});

test("paths, filenames and current launch options are literal even inside localized messages",()=>{
  const file="/home/deck/내  게임 · 설정";
  const launch='CUSTOM="게임  선택" ~/.lsfg %command% -title "번역 · 게임"';
  for(const code of ["ko","en","ja","zh-cn","zh-tw"] as const){
    selectLanguage(code);
    for(const [message,data] of [["이전 백업이 이미 있습니다. "+file,file],["복사 중 · 게임","게임"],["남길 시작 옵션 · "+launch,launch]]){
      const rendered=t(message);
      assert.ok(rendered.includes(data),rendered);
      if (code!=="ko") assert.notEqual(rendered,message);
    }
  }
});

test("localized launch and restore dialogs keep the game title verbatim",()=>{
  const name="서울  게임 · 설정 $&";
  for (const lang of ["ko","en","ja","zh-cn","zh-tw"] as const) {
    selectLanguage(lang);
    for(const text of ["시작 옵션 적용 · "+name, name+" · 이클립스 복구",name+" 시작 옵션을 적용했습니다."]){
      const result=t(text);
      assert.ok(result.includes(name),result);
      if(lang!=="ko") assert.notEqual(result,text);
    }
  }
});

test("opening settings during a Steam reconnect must not switch a known UI language back to CEF",async()=>{
  w.document={documentElement:{lang:"ko"}};
  const read=w.SteamClient={Settings:{GetCurrentLanguage:async()=>"japanese"}};
  selectLanguage("auto");
  await syncLanguage();
  assert.equal(language(),"ja");
  read.Settings.GetCurrentLanguage=async()=>{throw Error("reconnecting")};
  await syncLanguage();
  assert.equal(language(),"ja");
  w.document.documentElement.lang="zh-Hant";
  await syncLanguage();
  assert.equal(language(),"zh-tw");
});

test("known English backend errors are localized without changing unknown system output",()=>{
  const message="Install OptiScaler with this plugin first.";
  for(const code of ["ko","en","ja","zh-cn","zh-tw"] as const) {
    selectLanguage(code);
    const result=t("Error: "+message);
    if(code==="en") assert.equal(result,message);
    else assert.doesNotMatch(result,/Install OptiScaler/);
    assert.equal(t("Unexpected raw OS code 27"),"Unexpected raw OS code 27");
    const props=(jsx("div",{role:"alert",children:message}) as any).props;
    assert.equal(props.children,result);
  }
});

test("Traditional Chinese keeps application names distinct from applying settings", () => {
  const previous = selectedLanguage();
  try {
    selectLanguage("zh-tw");
    assert.equal(t("적용"), "套用");
    assert.equal(t("미적용"), "未套用");
    assert.equal(t("Steam 앱"), "Steam 應用");
    assert.equal(t("프레임"), "畫格");
    assert.equal(t("고급 옵션"), "進階選項");
    assert.equal(t("병합 결과"), "合併結果");
  } finally {
    selectLanguage(previous);
  }
});
