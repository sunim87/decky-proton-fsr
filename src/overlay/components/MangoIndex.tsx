import { Btn, Row, Toggle } from "../../components";
import {useEffect, useState, FC} from "react";
import { DEFAULT_APP, RunningApps, Settings, prefStore } from "../util";

export const MangoIndex: FC = () => {
  const [index, setIndex] = useState(Settings.getSettingsIndex());
  const [disabledSlider, setDisableSlider] = useState<boolean>(prefStore.getSteamIndex()==-1);
  const [override, setOverWrite] = useState<boolean>(Settings.perAppOverWrite());
  const [appId,setAppId] = useState(RunningApps.active());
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
  const gameName = appId !== DEFAULT_APP ? RunningApps.activeName(appId) : null;
  return <div className="card main stack">
    <div className="h heading"><span className="grow">표시 단계</span>
      <span className="tag">{`${index}단계`}{Settings.isHudHidden(index) ? " · 숨김" : ""}</span>
    </div>
    <Row cls="tabs hudLevels">
      {[0,1,2,3,4].map(n=><Btn key={n} disabled={disabledSlider}
        cls={"tab "+(n===index?"active":"flat")}
        onClick={()=>{Settings.chooseLevel(n,appId); RunningApps.pollActive(); updateEvent();}}>{n===0 && Settings.isHudHidden(0) ? "끔" : n}</Btn>)}
    </Row>
    {disabledSlider ? <div className="hint">Steam 성능 메뉴에서 단계를 변경하세요. 연결되면 게임별 저장을 사용할 수 있습니다.</div> : appId!==DEFAULT_APP ? <Toggle label="이 게임에 단계 저장" icon="pad"
      sub={gameName ? <span translate="no" style={{display:"block",whiteSpace:"normal",overflowWrap:"anywhere"}}>{gameName}</span> : "Steam 앱 "+appId} checked={override}
      change={v=>{Settings.setPerAppOverWrite(v,appId); RunningApps.pollActive(); updateEvent()}}/> :
      <div className="hint">공통 설정 · 게임 실행 중에는 게임별로 저장할 수 있습니다.</div>}
  </div>;
};
