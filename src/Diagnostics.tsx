import { t } from "./locale";
import { models, type Model } from "./commands";
import { callable } from "@decky/api";
import { useEffect, useState } from "react";
import { Btn, Icon } from "./components";
import { running } from "./steam";

function describeSetting(value:string) {
  const key = value.slice(3);
  return value.startsWith("모델 ") && Object.prototype.hasOwnProperty.call(models,key)
    ? t("모델") + " " + t(models[key as Model]) : t(value);
}

type Build = { old: string; now: string; failed?: boolean };
type Report = { matched:number; readable:number; loaded:string[]; configured:string[] };
const fetchBuilds = callable<[boolean],{builds:Record<string,string>; names:Record<string,string>}>("game_builds");
const snapshot = callable<[number],Report>("game_snapshot");
const key = (id:string) => "decky-proton-fsr.build." + id;

function saveBuild(id:string, value:string) {
  localStorage.setItem(key(id), value);
  if (localStorage.getItem(key(id)) !== value) throw Error("빌드 저장 실패");
}

export function useBuilds(trigger: unknown, enabled = true) {
  const [names, setNames] = useState<Record<string,string>>({});
  const [rows, set] = useState<Record<string,Build>>({});
  const [error, fail] = useState(false);
  const [pending, setPending] = useState(enabled);
  const [tick, retry] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    setPending(true);
    const timeout = setTimeout(() => {
      active = false;
      set({});
      fail(true);
      setPending(false);
    }, 12000);
    void fetchBuilds(true).then(({builds:values,names}) => {
      if (!active) return;
      setNames(names ?? {});
      const next:Record<string,Build> = {};
      for (const [id,now] of Object.entries(values)) {
        if (!/^[1-9]\d*$/.test(id) || typeof now !== "string" || !/^[1-9]\d*$/.test(now)) continue;
        // Storage may be full for a new app while earlier records remain readable.
        try {
          const saved = localStorage.getItem(key(id));
          const old = saved && /^[1-9]\d*$/.test(saved) ? saved : null;
          if (!old) saveBuild(id,now);
          next[id] = {old:old || now, now};
        } catch { next[id] = {old:now,now,failed:true}; }
      }
      set(next);
      fail(false);
    }).catch(() => { if (active) { set({}); fail(true); } }).finally(() => {
      clearTimeout(timeout);
      if (active) setPending(false);
    });
    return () => { active = false; clearTimeout(timeout); };
  }, [tick,trigger,enabled]);
  useEffect(() => {
    const sync = () => retry(n => n+1);
    window.addEventListener("dfsr-build-confirmed",sync);
    return () => window.removeEventListener("dfsr-build-confirmed",sync);
  }, []);
  function changed(id:string) { return !pending && !error && !!rows[id] && rows[id].old !== rows[id].now; }
  function issue(id:string) {
    if (pending || error || changed(id)) return;
    if (!rows[id]) return "빌드 미확인";
    if (rows[id].failed) return "기록 저장 실패";
  }
  function info(id:string) {
    const row = rows[id];
    if (pending) return <div className="hint" role="status">업데이트 확인 중…</div>;
    if (error) return <div className="warn">빌드 기록을 확인할 수 없습니다.</div>;
    if (!row) return <div className="warn">{names[id]
      ? "Steam 설치 정보에 유효한 빌드 번호가 없습니다. 게임 업데이트 후 새로고침하세요."
      : "Steam 설치 정보를 읽지 못했습니다. 게임 설치 여부와 저장 장치 연결을 확인한 뒤 새로고침하세요."}</div>;
    if (row.failed && !changed(id)) return <div className="warn">빌드 기록을 저장하지 못했습니다. 저장 공간을 확인하세요.</div>;
    if (!changed(id)) return <div className="detail">Steam 빌드 {row.now}</div>;
    return <div className="warn">게임 업데이트 감지 · {row.old} → {row.now}
      <div>옵티 설치 파일과 이클립스 지원 빌드를 확인하세요.</div>
      <Btn cls="mini" onClick={() => {
        try {
          // Do not overwrite a confirmation made in another window.
          if (localStorage.getItem(key(id)) === row.old) saveBuild(id,row.now);
          window.dispatchEvent(new Event("dfsr-build-confirmed"));
        } catch {
          set(prev => ({...prev,[id]:{...row,failed:true}}));
        }
      }}>이 빌드 확인 완료</Btn>
      {row.failed && <div>확인 결과를 저장하지 못했습니다. 다시 시도하세요.</div>}
    </div>;
  }
  const failures = Object.values(rows).filter(row => row.failed && row.old === row.now).length;
  const notice = error ? "업데이트 확인에 실패했습니다. 새로고침해 주세요."
    : failures ? `게임 ${failures}개의 빌드 기록을 저장할 수 없습니다. 저장 공간을 확인하세요.` : "";
  return { changed, info, notice, names, pending, error, issue, known: (id: string) => !!rows[id] || !!names[id] };
}

export function LiveStatus({id}:{id:number}) {
  const [opened, toggle] = useState(false);
  const [data, set] = useState<Report|null>();
  const [playing, play] = useState(() => running() === id);
  useEffect(() => {
    const timer = setInterval(() => {
      const active = running() === id;
      play(active);
      if (!active) { toggle(false); set(undefined); }
    }, 1500);
    return () => clearInterval(timer);
  }, [id]);
  useEffect(() => {
    if (!opened || !playing) return;
    let active = true;
    let timer:ReturnType<typeof setTimeout>;
    let deadline:ReturnType<typeof setTimeout>;
    async function poll() {
      if (!active) return;
      if (running() !== id) {
        play(false);
        toggle(false);
        set(undefined);
        return;
      }
      try {
        const value = await Promise.race([
          snapshot(id),
          new Promise<null>(resolve => { deadline = setTimeout(() => resolve(null), 8000); }),
        ]);
        if (active && running() === id)
          set(value && Array.isArray(value.configured) && Array.isArray(value.loaded) ? value : null);
      } catch { if (active) set(null); }
      clearTimeout(deadline);
      if (active) timer = setTimeout(poll,5000);
    }
    void poll();
    return () => { active = false; clearTimeout(timer); clearTimeout(deadline); };
  },[id,opened,playing]);
  if (!playing) return null;
  return <div className="card liveCard">
    <Btn cls="flat liveToggle" onClick={()=>{set(undefined);toggle(!opened);}}>
      <Icon name="eye" /><span className="grow">실시간 적용 상태</span>
      <span className="pos">{opened ? "5초마다 확인" : "실행 중"}</span>
      <Icon name={opened ? "up" : "down"} size={14}/>
    </Btn>
    {opened && <div className="hint">
      {data === undefined ? "실행 정보 확인 중…" :
        !data?.matched ? "실행 중 · 프로세스 정보 확인 불가" :
        <>
          <div className="h liveLabel"><Icon name="tune" size={15}/>환경 설정</div>
          <div>{data.configured.map(describeSetting).join(" · ") || "감지 안 됨"}</div>
          {data.configured.filter(v => v.startsWith("FSR 4 (")).length > 1 &&
            <div className="warntext">FSR DLL 설정이 여러 개입니다. 시작 옵션을 확인하세요.</div>}
          {new Set(data.configured.filter(v => v.startsWith("모델 "))).size > 1 &&
            <div className="warntext">여러 모델이 감지됐습니다. 시작 옵션의 모델 설정을 확인하세요.</div>}
          <div className="h liveLabel pos"><Icon name="box" size={15}/>실행 중 모듈 감지</div>
          <div>{data.loaded.join(" · ") || "확인 불가"}</div>
          {data.readable < data.matched && <div className="warntext">일부 프로세스 정보 확인 불가</div>}
          <div className="liveNote">모듈 로드만으로 업스케일링과 프레임 생성 작동 여부는 알 수 없습니다.</div>
        </>}
    </div>}
  </div>;
}
