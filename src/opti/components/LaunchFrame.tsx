import { t as displayText } from "../../locale";
import {useLayoutEffect, useState} from "react";
import {account, prefs, savePrefs, statusFor} from "../../steam";
import {defaults, forProfile, settings, type Status, type Settings} from "../../commands";
import {FrameControls} from "../../panels";
import {DialogButton} from "@decky/ui";
import {css} from "../../theme";
import {frameStatus, previewOpti} from "../../layers";

export function useLaunchFrame(appid: string | null, current: string | null, wanted: string) {
  const id = Number(appid) >>> 0;
  const owner = account();
  const game = {id, shortcut:id >= 0x80000000, name:"",last:0};
  const key = owner + ":" + id;
  const [data,set] = useState<{key:string;status:Status;choice:Settings}>();
  const [error,fail] = useState("");
  const [retry,reload] = useState(0);
  useLayoutEffect(()=>{
    let live = true;
    set(undefined);
    fail("");
    if (id) statusFor(id).then(status=>{
      if (live && owner === account()) set({key,status,choice:prefs(game)});
    }).catch(()=>{if(live) fail("설치 상태를 읽지 못했습니다.");});
    return ()=>{live=false};
  },[key,retry]);
  const ready = data?.key === key ? data : undefined;
  const status = ready && current !== null ? frameStatus(game,current,ready.status) : ready?.status;
  const raw = ready?.choice ?? defaults;
  const choice = forProfile(raw.renderer === "manual" ? {...raw,renderer:"lsfg"} : raw,status);
  function update(delta: Partial<Settings>) {
    if (!ready || current === null || owner !== account() || status?.externalFrame || ready.status.lsfgProfile === true) return;
    const next = settings({...prefs(game),renderer:choice.renderer,...delta});
    if (!savePrefs(next,game)) return fail("게임별 설정을 저장하지 못했습니다.");
    set({...ready,choice:next});
    fail("");
  }
  let preview = "", problem = error;
  if (appid && status && current !== null) {
    try { preview = previewOpti(appid,current,{wanted,frame:{choice,status}},owner); }
    catch (e) { problem = String(e instanceof Error ? e.message : e); }
  }
  async function verify(original:string, request:string) {
    if (!appid || !status || owner !== account() || original !== current || request !== wanted || !preview || problem)
      throw Error("시작 옵션 또는 게임 상태가 바뀌었습니다. 다시 확인하세요.");
    const fresh = frameStatus(game,original,await statusFor(id));
    if (owner !== account() || fresh.externalFrame !== status.externalFrame || fresh.lsfgProfile !== status.lsfgProfile ||
        JSON.stringify(prefs(game)) !== JSON.stringify(raw) ||
        previewOpti(appid,original,{wanted:request,frame:{choice,status:fresh}},owner) !== preview)
      throw Error("프레임 생성 설정이 바뀌었습니다. 다시 확인하세요.");
    return preview;
  }
  return {status,choice,update,problem,preview,verify,readable:current !== null,refresh:()=>reload(n=>n+1)};
}

export function LaunchFrame({frame,busy,reading}: {frame:ReturnType<typeof useLaunchFrame>; busy:boolean; reading:boolean}) {
  const {status,choice,update,preview,problem}=frame;
  return <div className="dfsr" style={{padding:"4px 12px 10px",fontSize:15}}>
    <style>{css}</style>
    <div className="stack">
      <div className="h"><span className="grow">SteamDeck=0</span><span className="tag">전역 적용</span></div>
      {status && (reading || frame.readable) && <div>
        <FrameControls s={choice} status={status} opti checking={reading} update={v=>{if(!busy && !reading) update(v)}}/>
      </div>}
      {status && frame.readable && status.lsfgProfile !== true && <div className="hint">
        {status.lsfgProfile == null && !status.lsfgAbsent ? "LSFG-VK 자동 적용 상태 확인 필요" :
          [!status.mako && "MAKO 미설치", (!status.lsfg || !status.lsfgLayer || status.lsfgDll !== true) && "LSFG-VK 설치 확인 필요"].filter(Boolean).join(" · ")}
      </div>}
      <div className="h"><span className="grow">시작 옵션 미리보기</span>
        <DialogButton style={{width:"auto"}} className="b" disabled={busy} aria-disabled={busy || reading} onClick={()=>{if (!busy && !reading) frame.refresh();}}>새로고침</DialogButton>
      </div>
      {problem ? <div className="warn">{problem}</div> : <div className="code">{preview || displayText(reading ? "Steam 시작 옵션 확인 중…" : status ? "Steam 시작 옵션을 확인할 수 없습니다." : "설치 상태 확인 중…")}</div>}
    </div>
  </div>;
}
