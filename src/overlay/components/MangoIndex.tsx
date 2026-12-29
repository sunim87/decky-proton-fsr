import { Btn, Row, Toggle } from "../../components";
import {useEffect, useState, FC} from "react";
import { DEFAULT_APP, RunningApps, Settings, prefStore } from "../util";

export const MangoIndex: FC = () => {
  const [index, setIndex] = useState(Settings.getSettingsIndex());
  const [disabledSlider, setDisableSlider] = useState<boolean>(prefStore.getSteamIndex()==-1);
  const [override, setOverWrite] = useState<boolean>(Settings.perAppOverWrite());
  const [appId,setAppId] = useState(RunningApps.active());
  const [request, setRequest] = useState<{app:string; target:number|boolean; failed:boolean}>();
  //刷新界面
  const updateEvent=()=>{
    setIndex(Settings.getSettingsIndex());
    setOverWrite(Settings.perAppOverWrite());
    setAppId(RunningApps.active());
    setDisableSlider(prefStore.getSteamIndex()==-1)
  }

  useEffect(()=>{
    //监听overlayLevel
    const detach=RunningApps.listenActiveChange(()=>updateEvent());
    prefStore.registerOverlayLevelListener(updateEvent);
    return ()=>{
      detach();
      prefStore.removeOverlayLevelListener(updateEvent);
    }
  },[])
  const switching = appId !== RunningApps.currentId();
  const confirmed = request?.target === (typeof request?.target === "boolean" ? override : index);
  useEffect(()=>{
    if (!request) return;
    if (confirmed || appId !== request.app) { setRequest(undefined); return; }
    if (request.failed) return;
    // Steam can acknowledge a queued change on its next performance poll.
    const timer = window.setTimeout(()=>{
      setRequest(current=>current===request ? {...request,failed:true} : current);
    }, 1800);
    return ()=>window.clearTimeout(timer);
  },[request,appId,confirmed]);
  const change=(target:number|boolean)=>{
    if (typeof target==="number") Settings.chooseLevel(target,appId);
    else Settings.setPerAppOverWrite(target,appId);
    RunningApps.pollActive();
    updateEvent();
    setRequest({app:appId,target,failed:!prefStore.awaitingLevel});
  };
  const gameName = appId !== DEFAULT_APP ? RunningApps.activeName(appId) : null;
  return <div className="card main stack">
    <div className="h heading"><span className="grow">표시 단계</span>
      <span className="tag">{`${index}단계`}{Settings.isHudHidden(index) ? " · 숨김" : ""}</span>
    </div>
    <Row cls="tabs hudLevels">
      {[0,1,2,3,4].map(n=><Btn key={n} disabled={disabledSlider || switching} pressed={n===index}
        cls={"tab "+(n===index?"active":"flat")}
        onClick={()=>change(n)}>{n===0 && Settings.isHudHidden(0) ? "끔" : n}</Btn>)}
    </Row>
    {!disabledSlider && (switching || (request && request.app===appId && !confirmed)) &&
      <div className="hint warntext hudLevelNotice" role="status">
        {switching || !request?.failed ? "Steam 변경 확인 중…" : "변경을 확인하지 못했습니다. 다시 선택하세요."}
      </div>}
    {disabledSlider ? <div className="hint">Steam 성능 메뉴에서 단계를 변경하세요. 연결되면 게임별 저장을 사용할 수 있습니다.</div> : appId!==DEFAULT_APP ? <Toggle label="이 게임에 단계 저장" icon="pad" disabled={switching}
      sub={gameName ? <span translate="no" style={{display:"block",whiteSpace:"normal",overflowWrap:"anywhere"}}>{gameName}</span> : "Steam 앱 "+appId} checked={override}
      change={change}/> :
      <div className="hint">공통 설정 · 게임 실행 중에는 게임별로 저장할 수 있습니다.</div>}
    {!disabledSlider && appId!==DEFAULT_APP &&
      <div className="hint">단계 번호만 게임별로 저장됩니다. 같은 단계를 쓰는 게임은 표시 설정을 공유합니다.</div>}
  </div>;
};
