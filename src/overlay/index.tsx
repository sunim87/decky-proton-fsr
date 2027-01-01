import { Focusable, GamepadButton, PanelSection } from "@decky/ui";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Btn, Row, Icon, ask } from "../components";
import type { Game } from "../steam";
import { MangoIndex, ParamItem } from "./components";
import { ParamGroup, ParamName, RunningApps, Settings } from "./util";
import { Config } from "./util/config";
import { editorStyle } from "./editorStyle";

export type OverlayView = {
  fields?: {
    target: ReturnType<typeof Settings.getSettings>;
    app: string;
    group: ParamGroup;
    expanded: Set<ParamName>;
  };
};

export function canRestoreOverlayFocus(root:Element) {
  const doc=root.ownerDocument;
  return root.isConnected && doc.activeElement===doc.body &&
    !Array.from(doc.querySelectorAll('[role="dialog"],[aria-modal="true"],dialog[open]'))
      .some(dialog=>!dialog.contains(root) && dialog.getClientRects().length);
}

export function Content({children,view,games=[]}:{children:ReactNode;view?:OverlayView;games?:Game[]}) {
  const [, refresh] = useState(0);
  const [route, select] = useState(Settings.getCurrentTabRoute());
  const [open, expand] = useState(false);
  const [resetBlocked, blockReset] = useState(false);
  const pager = useRef<HTMLDivElement>(null);
  const previousField = useRef<Element|null>(null);
  useEffect(()=>{
    const update = ()=>{
      const editor=pager.current?.closest(".hudEditor");
      const focused=editor?.ownerDocument.activeElement;
      previousField.current=focused && editor?.contains(focused) ? focused : null;
      refresh(n=>n+1);
    };
    const bus = Settings.settingChangeEventBus;
    const unsubscribe = RunningApps.listenActiveChange(update);
    const groups = [...Object.values(ParamGroup),"overlay-profiles"];
    groups.forEach(g=>bus.addEventListener(g,update));
    return ()=>{
      unsubscribe();
      groups.forEach(g=>bus.removeEventListener(g,update));
    };
  },[]);
  const level = Settings.getSettingsIndex();
  const target = Settings.getSettings(level);
  const scope = Settings.levelScope(level);
  const assigned = `개별 지정 게임 ${scope.apps.length}개`;
  const counts = new Map<ParamGroup,number>();
  for (const {group,name} of Object.values(Config.paramList)) {
    if (Settings.getParamVisible(level,name))
      counts.set(group,(counts.get(group) ?? 0) + Number(Settings.getParamWork(level,name)));
  }
  const groups = Object.values(ParamGroup).filter(g=>counts.has(g));
  const pos = Math.max(0,groups.findIndex(g=>g===route));
  const group = groups[pos];
  // Keep only expanded controls in the parent panel. The actual settings
  // are always read from the live session, even after a fast reconnect.
  const app = RunningApps.active();
  const expanded = useMemo(() => {
    const previous = view?.fields;
    return previous && previous.target === target && previous.app === app && previous.group === group
      ? previous.expanded : new Set<ParamName>();
  }, [view, target, app, group]);
  useLayoutEffect(() => {
    if (view) view.fields = { target, app, group, expanded };
  }, [view, target, app, group, expanded]);
  useLayoutEffect(()=>{
    // A game switch or a Steam level change remounts the keyed fields.
    const previous=previousField.current;
    previousField.current=null;
    const editor=pager.current?.closest<HTMLElement>(".hudEditor");
    if (!previous || previous.isConnected || !editor || !canRestoreOverlayFocus(editor)) return;
    const target=editor.querySelector<HTMLElement>(".hudLevels .active:enabled,.hudTitle:enabled,.hudOption:enabled");
    target?.focus({preventScroll:true});
    target?.scrollIntoView({block:"nearest"});
  });
  useEffect(()=>expand(false),[level,group,groups.length]);
  const hidden = Settings.getParamWork(level,ParamName.no_display);
  const fpsOnly = Settings.getParamWork(level,ParamName.fps_only);
  const restricted = fpsOnly || (Settings.getParamWork(level,ParamName.legacy_layout) && !counts.has(ParamGroup.GRAPHS));
  const destination = fpsOnly ? ParamGroup.PRESET : ParamGroup.LAYOUT;
  function focusTitle() {
    const bar = pager.current;
    if (!bar) return;
    bar.querySelector<HTMLElement>(".hudTitle")?.focus({preventScroll:true});
    // Scrolling a pinned bar into view is a no-op. Reveal the first row of
    // the new group using the card's original (non-sticky) position instead.
    const card = bar.parentElement;
    if (card && bar.getBoundingClientRect().top > card.getBoundingClientRect().top + 8)
      card.scrollIntoView({block:"start",behavior:"instant"});
    else bar.scrollIntoView({block:"nearest",behavior:"instant"});
  }
  function revealField(field:HTMLElement) {
    const bar = pager.current;
    if (!bar || bar.contains(field)) return;
    // Some Steam clients align D-pad focus to the very top of the scroll
    // area. Recheck after their scroll and ignore stale focus events.
    field.ownerDocument.defaultView?.requestAnimationFrame(()=>{
      if (!field.isConnected || field.ownerDocument.activeElement!==field || pager.current!==bar) return;
      if (field.getBoundingClientRect().top < bar.getBoundingClientRect().bottom + 3)
        field.scrollIntoView({block:"start",behavior:"instant"});
    });
  }
  function choose(next:ParamGroup) {
    if (!Settings.canEdit(level,target) || !Settings.getGroupVisible(level,next)) return;
    focusTitle();
    select(next);
    expand(false);
    Settings.setCurrentTabRoute(next);
  }
  function move(delta:number) {
    // Several shoulder presses can arrive before React paints the new title.
    const last = groups.findIndex(g=>g===Settings.getCurrentTabRoute());
    if(groups.length>1) choose(groups[((last<0?pos:last)+delta+groups.length)%groups.length]);
  }
  function revealRestriction() {
    choose(destination);
    const pagerNode=pager.current;
    pagerNode?.ownerDocument.defaultView?.requestAnimationFrame(()=>{
      if (pager.current!==pagerNode || !Settings.canEdit(level,target) ||
          !pagerNode.querySelector(".hudTitle")?.matches(":focus")) return;
      const setting=fpsOnly ? ParamName.fps_only : ParamName.legacy_layout;
      pagerNode.parentElement?.querySelector<HTMLElement>(`[data-hud-param="${level}:${setting}"] .hudOption`)?.focus();
    });
  }
  function confirmReset() {
    blockReset(false);
    const names=new Map(games.map(g=>[String(g.id),g.name]));
    ask("현재 단계를 초기화할까요?", <>
      <p>{`${level}단계를 사용하는 모든 게임의 표시 설정을 기본값으로 되돌립니다.`}</p>
      <p>{scope.global===undefined ? "전역 단계 확인 불가" : scope.global ?
        "전역 설정을 따르는 게임에도 적용됩니다." : "전역 설정을 따르는 게임은 그대로 유지됩니다."}</p>
      <strong>{assigned}</strong>
      {scope.apps.length>0 && <ul>{scope.apps.map(id=>
        <li key={id} translate="no">{names.get(id) || RunningApps.activeName(id) || "Steam"} · {id}</li>)}</ul>}
    </>, "초기화", ()=>{
      if (pager.current?.isConnected && Settings.canResetLevel(level,target,app,scope))
        Settings.resetAllParamDefault();
      else blockReset(true);
    },true);
  }
  return <Focusable className="stack hudEditor" flow-children="vertical" onCancel={open && groups.length>1 ? event=>{
    if (event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    focusTitle();
    expand(false);
  } : undefined} onButtonDown={event=>{
    if(groups.length<2 || event.defaultPrevented) return;
    const button = event.detail.button;
    if(button!==GamepadButton.BUMPER_LEFT && button!==GamepadButton.BUMPER_RIGHT) return;
    event.preventDefault();
    event.stopPropagation();
    move(button===GamepadButton.BUMPER_LEFT?-1:1);
  }}>
    <style>{editorStyle}</style>
    {children}
    <MangoIndex/>
    {group && <div className="card stack hudCard" onFocusCapture={event=>revealField(event.target)}>
      <div className="hudScope" role="status">
        <span>{scope.global===undefined ? "전역 단계 확인 불가" : scope.global ? "전역 적용" : "전역 미적용"}</span>
        <span>{assigned}</span>
      </div>
      <div ref={pager} className="hudPager">
        <div className="h hudLabel"><span className="grow">{`공통 편집 · ${level}단계`}</span>
          <span className="hudCount" aria-live="polite">{`사용 중 ${counts.get(group)}개`}</span>
          <span>{pos+1} / {groups.length}</span>
        </div>
        <Row>
          {groups.length>1 && <Btn cls="hudKey" onClick={()=>move(-1)}>L1</Btn>}
          <Btn cls="active hudTitle" expanded={groups.length>1 ? open : undefined} disabled={groups.length===1} onClick={()=>{
            if (!Settings.canEdit(level,target)) return;
            focusTitle();
            expand(current=>!current);
          }}>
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
          <Btn key={entry} pressed={entry===group} cls={entry===group?"active":""} onClick={()=>choose(entry)}>
            <span>{labels[entry]||entry}</span>
            <span className="hudCount" aria-label={`사용 중 ${counts.get(entry)}개`}>{counts.get(entry)}</span>
          </Btn>)}</Row>)}
      </div>}
      {restricted && <div className="hint hudRestriction">
        {fpsOnly ? "‘FPS만 표시’를 끄면 CPU·GPU 등 숨겨진 항목이 나타납니다." :
          "‘기존 레이아웃’을 끄면 그래프를 편집할 수 있습니다."}
        {(group!==destination || open) && <Btn cls="mini" onClick={revealRestriction}>
          {fpsOnly ? "프리셋으로 이동" : "배치로 이동"} <Icon name="right" size={12}/>
        </Btn>}
      </div>}
      <div className="hudFields" key={app+":"+level+":"+group}><PanelSection>
        {Object.values(Config.paramList).filter(p=>p.group===group).map(p=>
          <ParamItem key={p.name} paramData={p} expanded={expanded}/>)}
      </PanelSection></div>
    </div>}
    {resetBlocked && <div className="hint warntext" role="alert">적용 범위를 확인하지 못해 초기화를 중단했습니다. 다시 확인하세요.</div>}
    <Btn cls="flat" onClick={confirmReset}><Icon name="restore" size={14}/>현재 단계 초기화</Btn>
  </Focusable>;
}
const labels: Record<string,string> = {
  PRESET:"프리셋",LAYOUT:"배치",TITLE:"사용자 문구",CPU:"CPU",GPU:"GPU",IO:"입출력",RAM:"메모리",
  BATT:"배터리",FPS:"프레임",ENGINE:"게임 엔진",GRAPHS:"그래프",ALPHA:"투명도",FONT:"글꼴",COLOR:"색상"
};
