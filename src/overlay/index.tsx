import { Focusable, GamepadButton, PanelSection } from "@decky/ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Btn, Row, Icon, ask } from "../components";
import { MangoIndex, ParamItem } from "./components";
import { ParamGroup, ParamName, Settings } from "./util";
import { Config } from "./util/config";

export function Content({children}:{children:ReactNode}) {
  const [, refresh] = useState(0);
  const [route, select] = useState(Settings.getCurrentTabRoute());
  const [open, expand] = useState(false);
  const pager = useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const update = ()=>refresh(n=>n+1);
    const bus = Settings.settingChangeEventBus;
    const groups = Object.values(ParamGroup);
    groups.forEach(g=>bus.addEventListener(g,update));
    return ()=>groups.forEach(g=>bus.removeEventListener(g,update));
  },[]);
  const level = Settings.getSettingsIndex();
  const target = Settings.getSettings(level);
  const groups = Object.values(ParamGroup).filter(g=>Settings.getGroupVisible(level,g));
  const pos = Math.max(0,groups.findIndex(g=>g===route));
  const group = groups[pos];
  useEffect(()=>expand(false),[level,group,groups.length]);
  const hidden = Settings.getParamWork(level,ParamName.no_display);
  function choose(next:ParamGroup) {
    if (!Settings.canEdit(level,target)) return;
    pager.current?.querySelector<HTMLElement>(".hudTitle")?.focus({preventScroll:true});
    select(next);
    expand(false);
    Settings.setCurrentTabRoute(next);
    requestAnimationFrame(()=>pager.current?.scrollIntoView({block:"nearest"}));
  }
  function move(delta:number) {
    // Several shoulder presses can arrive before React paints the new title.
    const last = groups.findIndex(g=>g===Settings.getCurrentTabRoute());
    if(groups.length>1) choose(groups[((last<0?pos:last)+delta+groups.length)%groups.length]);
  }
  return <Focusable className="stack hudEditor" flow-children="vertical" onButtonDown={event=>{
    if(groups.length<2) return;
    const button = event.detail.button;
    if(button!==GamepadButton.BUMPER_LEFT && button!==GamepadButton.BUMPER_RIGHT) return;
    event.preventDefault();
    event.stopPropagation();
    move(button===GamepadButton.BUMPER_LEFT?-1:1);
  }}>
    {children}
    <MangoIndex/>
    {group && <div className="card stack hudCard">
      <div ref={pager} className="hudPager">
        <div className="h hudLabel"><span className="grow">편집 항목</span>
          <span>{pos+1} / {groups.length}</span>
        </div>
        <Row>
          {groups.length>1 && <Btn cls="hudKey" onClick={()=>move(-1)}>L1</Btn>}
          <Btn cls="active hudTitle" disabled={groups.length===1} onClick={()=>expand(!open)}>
            {labels[group]||group}{groups.length>1 && <Icon name={open?"up":"down"} size={14}/>}
          </Btn>
          {groups.length>1 && <Btn cls="hudKey" onClick={()=>move(1)}>R1</Btn>}
        </Row>
        {groups.length>1 && <div className="hudTrack">{groups.map(g=><i key={g} className={group===g?"current":""}/>)}</div>}
      </div>
      {groups.length===1 && <div className="hint">{hidden ?
        "‘HUD 숨기기’를 끄면 세부 항목을 편집할 수 있습니다." :
        "‘Steam 기본 프리셋 사용’을 끄면 세부 항목을 편집할 수 있습니다."}</div>}
      {open && groups.length>1 && <div className="stack hudGrid">
        {groups.map((g,i)=>i%2===0 && <Row key={g}>{groups.slice(i,i+2).map(entry=>
          <Btn key={entry} cls={entry===group?"active":""} onClick={()=>choose(entry)}>{labels[entry]||entry}</Btn>)}</Row>)}
      </div>}
      <div className="hudFields" key={level+"-"+group}><PanelSection>
        {Object.values(Config.paramList).filter(p=>p.group===group).map(p=>
          <ParamItem key={p.name} paramData={p}/>)}
      </PanelSection></div>
    </div>}
    <Btn cls="flat" onClick={()=>ask("현재 단계를 초기화할까요?", "선택한 단계의 설정만 기본값으로 되돌립니다.", "초기화", ()=>{
      if(Settings.canEdit(level,target))
        Settings.resetAllParamDefault();
    },true)}><Icon name="restore" size={14}/>현재 단계 초기화</Btn>
  </Focusable>;
}
const labels: Record<string,string> = {
  PRESET:"프리셋",LAYOUT:"배치",TITLE:"사용자 문구",CPU:"CPU",GPU:"GPU",IO:"입출력",RAM:"메모리",
  BATT:"배터리",FPS:"프레임",ENGINE:"게임 엔진",GRAPHS:"그래프",ALPHA:"투명도",FONT:"글꼴",COLOR:"색상"
};
