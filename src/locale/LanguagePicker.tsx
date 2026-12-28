import { useEffect, useState } from "react";
import { t } from "./index";
import { Select } from "../components";
import {
  language, languages, type Preference, selectLanguage, selectedLanguage,
  subscribeLanguage, systemLanguage, syncLanguage,
} from "./language";

export function useLanguage() {
  const [, refresh] = useState(0);
  useEffect(() => {
    const update = () => refresh(v => v + 1);
    const unsubscribe = subscribeLanguage(update);
    update();
    return unsubscribe;
  }, []);
  return language();
}

export function LanguagePicker() {
  const [failed, setFailed] = useState(false);
  useEffect(() => { void syncLanguage(); }, []);
  return <div className="card langPicker">
    <Select label="언어" value={selectedLanguage()} options={{
      auto: t("Steam 자동") + " · " + languages[systemLanguage()],
      ...languages
    }} change={value => setFailed(!selectLanguage(value as Preference))} />
    {failed && <div className="warn" role="alert">선택한 언어를 이번에만 사용합니다. 저장 공간을 확인하세요.</div>}
  </div>;
}
