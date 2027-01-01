import { Backend } from './backend';
import { Config } from './config';
import { paramList as mainParams, paramOrder as mainOrder } from './config/config_main';
import { ParamGroup, ParamName, ParamPatchType} from './enum';
import { prefStore } from './perfStore';
import { Router } from '@decky/ui';
import { AppOverviewExt } from './interface';


type ActiveAppChangedHandler = (newAppId: string, oldAppId: string) => void;
type UnregisterFn = () => void;
export const DEFAULT_APP = "0";
export type LevelScope = { global: boolean | undefined; apps: string[] };

export function textInputError(name: ParamName, text: string, existing=false): string {
  if (!text.trim() || /[\x00-\x1f\x7f\u0085\u2028\u2029]/.test(text))
    return "빈칸이 아닌 문구를 한 줄로 입력하세요.";
  if (/[\ud800-\udfff]/u.test(text)) return "완성되지 않은 문자가 있습니다. 문구를 다시 입력하세요.";
  if (!existing && text.includes("#")) return "MangoHud는 # 뒤의 내용을 주석으로 처리합니다. #을 빼고 입력하세요.";
  // MangoHud splits gpu_list on comma, colon or plus and converts each
  // trimmed item to an unsigned integer.
  if (name===ParamName.gpu_list && text.split("#",1)[0].split(/[,:+]/).some(item=>
    !/^ *\d+ *$/.test(item) || Number(item)>0xffffffff))
    return "GPU 번호는 0부터 시작합니다. 여러 개는 0,1처럼 입력하세요.";
  return "";
}
export class RunningApps {
  private static listeners: ActiveAppChangedHandler[] = [];
  private static lastAppId: string = DEFAULT_APP;
  private static intervalId: any;

  private static reconnecting = false;

  static pollActive() {
    const next = this.currentId();
    if (next === undefined) {
      this.reconnecting = true;
      return false;
    }
    const previous = this.lastAppId;
    if (previous === next && !this.reconnecting) return false;
    this.reconnecting = false;
    this.lastAppId = next;
    this.listeners.forEach((h) => h(next, previous));
    return true;
  }

  static register() {
    const current = this.currentId();
    this.reconnecting = current === undefined;
    this.lastAppId = current ?? DEFAULT_APP;
    if (this.intervalId == undefined)
      this.intervalId = setInterval(() => this.pollActive(), 100);
  }

  static unregister() {
    if (this.intervalId != undefined)
      clearInterval(this.intervalId);
    this.intervalId=undefined;
    this.lastAppId=DEFAULT_APP;
    this.reconnecting=false;

    this.listeners.splice(0, this.listeners.length);
  }

  static listenActiveChange(fn: ActiveAppChangedHandler): UnregisterFn {
    this.listeners.push(fn);
    return () => {
      this.listeners=this.listeners.filter(listener=>listener!==fn);
    };
  }

  static normalizeId(value: unknown) {
    if (typeof value !== "number" && !(typeof value === "string" && /^(?:0|-?[1-9]\d{0,9})$/.test(value))) return DEFAULT_APP;
    const id=Number(value);
    return Number.isInteger(id) && id>=-2147483648 && id<=4294967295 ? String(id>>>0) : DEFAULT_APP;
  }

  // An unavailable Steam router is different from an explicit game exit.
  static currentId(): string | undefined {
    try {
      if (!Router) return undefined;
      const app=Router.MainRunningApp;
      if (app == null) return DEFAULT_APP;
      const id: unknown = app.appid;
      const normalized=this.normalizeId(id);
      // A partial overview may be published before Steam resolves the ID.
      return normalized !== DEFAULT_APP || id === 0 || id === "0" ? normalized : undefined;
    } catch {
      return undefined;
    }
  }

  static active() {
    return this.currentId() ?? this.lastAppId;
  }

  static activeName(displayedApp:string) {
    try {
      const app=Router?.MainRunningApp as AppOverviewExt | undefined;
      if (!app || this.normalizeId(app.appid)!==displayedApp) return null;
      // The app itself can still exist while its Steam metadata is reloading.
      const title=app.display_name;
      return typeof title==="string" && title.trim() ? title : null;
    } catch {
      return null;
    }
  }
}

export class ParamInfo {
  public paramName: string;
  public paramOrder:number;
  public bEnable: boolean;
  public bVisible: boolean;
  public paramValues!: any[];  //某些参数可能包含多个值
  constructor(paramName: string, bEnable: boolean, paramValue: any[],paramOrder: number) {
    this.paramName = paramName;
    this.bEnable = bEnable;
    this.bVisible = true;
    this.paramOrder = paramOrder;
    this.paramValues = paramValue?.concat();
  }

  public copyParamInfo(newParamInfo: ParamInfo) {
    this.paramName = newParamInfo.paramName;
    this.bEnable = newParamInfo.bEnable;
    this.bVisible = newParamInfo.bVisible;
    this.paramOrder = newParamInfo.paramOrder;
    this.paramValues = newParamInfo.paramValues?.concat();
  }

}

export class ParamSetting {
  public paramMap: Record<string, ParamInfo> = {};
  private inactiveMetrics?: ParamInfo;

  public resetInactiveMetrics() {
    this.inactiveMetrics = undefined;
  }

  // Keep the main-only field in storage while rel edits this level. It must
  // not enter rel's live map, layout editor or generated MangoApp config.
  public toJSON() {
    return { paramMap: this.inactiveMetrics
      ? { ...this.paramMap, [ParamName.fps_metrics]: this.inactiveMetrics }
      : this.paramMap };
  }

  public getParamEnable(paramName: ParamName) {
    return this.paramMap[paramName]?.bEnable??false;
  }
  public setParamEnable(paramName: ParamName, bEnable: boolean) {
    if(paramName in this.paramMap){
      this.paramMap[paramName]!.bEnable = bEnable;
    }
  }

  public getParamValues(paramName: ParamName) {
    return this.paramMap[paramName]?.paramValues??[];
  }
  public setParamValues(paramName: ParamName, paramValue: any[]) {
    if(paramName in this.paramMap){
      this.paramMap[paramName]!.paramValues = paramValue?.concat();
    }
  }

  public getParamVisible(paramName: ParamName) {
    return this.paramMap[paramName]?.bVisible??false;
  }
  public setParamVisible(paramName: ParamName, visible: boolean) {
    if(paramName in this.paramMap){
      this.paramMap[paramName]!.bVisible = visible;
    }
  }

  public getParamOrder(paramName: ParamName) {
    return this.paramMap[paramName]?.paramOrder??0;
  }
  public setParamOrder(paramName: ParamName, paramOrder: number) {
    if(paramName in this.paramMap){
      //console.log(`name= ${paramName} nowOrder = ${this.paramMap[paramName]!.paramOrder} setOrder = ${paramOrder}`);
      //参与排序的参数不可设置为0
      if (!Number.isInteger(paramOrder) || paramOrder < 0){
        return;
      }
      this.paramMap[paramName]!.paramOrder = paramOrder;
    }
  }

  public getParamWork(paramName: ParamName) {
    const paramEnable = this.getParamEnable(paramName);
    const paramVisible = this.getParamVisible(paramName);
    return paramVisible && paramEnable;
  }

  public reorderVisible(names:ParamName[]) {
    const rows=Object.values(this.paramMap).filter(item=>item.paramOrder>0);
    const visible=rows.filter(row=>row.bEnable && row.bVisible);
    const requested=new Set<string>(names);
    // A move can still arrive from a list rendered before a dependency changed.
    if(!visible.length || names.length!==visible.length || requested.size!==names.length ||
        !visible.every(row=>requested.has(row.paramName))) return false;

    // Break default priority ties in visual order, reserving all hidden slots,
    // including the main-only FPS row while editing on rel.
    if(this.inactiveMetrics) rows.push(this.inactiveMetrics);
    rows.sort((a,b)=>a.paramOrder-b.paramOrder).forEach((item,i)=>item.paramOrder=i+1);
    const slots=visible.map(row=>row.paramOrder).sort((a,b)=>a-b);
    names.forEach((name,i)=>this.setParamOrder(name,slots[i]));
    return true;
  }

  //拷贝另一个配置
  public copyParamSettings(newSetting: ParamSetting) {
    const key = ParamName.fps_metrics;
    const metrics = newSetting.paramMap[key];
    this.inactiveMetrics = undefined;
    if (!this.paramMap[key] && typeof metrics?.bEnable === "boolean" &&
        Array.isArray(metrics.paramValues) && metrics.paramValues.length === 1 &&
        mainParams[key].patchs[0].args.includes(metrics.paramValues[0])) {
      const order = Number.isSafeInteger(metrics.paramOrder) && metrics.paramOrder > 0
        ? metrics.paramOrder : mainOrder[key];
      this.inactiveMetrics = new ParamInfo(key, metrics.bEnable, metrics.paramValues, order);
    }
    for (const name of Object.keys(this.paramMap)) {
      const saved=newSetting.paramMap[name];
      // The layout editor stores order on individual rows. Older versions
      // serialized its empty placeholder as [null], losing the toggle on load.
      if (name===ParamName.legacy_layout && typeof saved?.bEnable==="boolean") {
        this.setParamEnable(name,saved.bEnable);
        continue;
      }
      if (saved && typeof saved.bEnable==="boolean" && Array.isArray(saved.paramValues)
          && saved.paramValues.every(v=>typeof v==="number" || typeof v==="boolean" ||
             (typeof v==="string" && !/[\r\n\0]/.test(v)) || (Array.isArray(v) && !v.length))) {
        this.setParamEnable(name as ParamName, newSetting.getParamEnable(name as ParamName));
        this.setParamValues(name as ParamName, newSetting.getParamValues(name as ParamName));
        // Only real layout rows have a positive default slot.
        if(this.paramMap[name].paramOrder>0 && Number.isSafeInteger(saved.paramOrder) && saved.paramOrder>0)
          this.setParamOrder(name as ParamName,saved.paramOrder);
      }
    }
  }

  //转换为mangoapp的配置字符串格式
  public toMangoConfig() {
    let config = "";
    //参数排序规则，order越小越靠前，0代表该参数先后顺序不影响效果，放置到后面
    const paramReSort = (a: ParamInfo, b: ParamInfo) => {
      const aParamOrder = this.getParamOrder(a.paramName as ParamName);
      const bParamOrder = this.getParamOrder(b.paramName as ParamName);
      if(aParamOrder == 0||bParamOrder == 0){
        return bParamOrder - aParamOrder;
      }
      return aParamOrder - bParamOrder;
    }
    //排序后针对每个参数一一转换
    for (const paramInfo of Object.values(this.paramMap).sort(paramReSort)) {
      if (this.getParamWork(paramInfo.paramName as ParamName)) {
        //图表类参数需要特殊处理
        if(paramInfo.paramName.startsWith("graphs_")){
          config += `graphs=${paramInfo.paramName.substring("graphs_".length)}`
        }else{
          config += paramInfo.paramName;
        }
        const valueList = this.getParamValues(paramInfo.paramName as ParamName);
        if (valueList.length > 0) {
          switch (paramInfo.paramName) {
            case ParamName.legacy_layout:
              config += `=1`;
              break;
            default:
              config += "=";
              for (const [index, value] of valueList.entries()) {
                if (index != 0) {
                  config += ",";
                }
                config += `${value}`;
              }
              break;
          }
        }
        config += "\n";
      }
      //一些特殊的参数 未开启时也要写入param=xxx
      else{
        if((this.getParamWork(ParamName.preset))){
          continue;
        }
        switch (paramInfo.paramName) {
          case ParamName.legacy_layout:
            config += `${ParamName.legacy_layout}=0\n`;
            break;
          case ParamName.frametime:
            config += `${ParamName.frametime}=0\n`;
            break;
          case ParamName.text_outline_thickness:
            config += `${ParamName.text_outline_thickness}=0\n`;
            break;
        }
      }
    }
    return config;
  }
}

export class perAppSetting{
  overwrite:boolean;
  index:number;

  constructor(overwrite?:boolean,index?:number){
    this.overwrite=overwrite??false;
    this.index=index??0;
  }
}


export class Settings {
  private static _instance = new Settings();
  private static editing = false;
  private static _steamIndex = -1;
  private static _dependencyGraph: Record<string, string[]>[] = [];
  public static settingChangeEventBus = new EventTarget();

  public enabled = true;
  public currentTabRoute: string = "";
  public paramSettings: Record<number, ParamSetting> = {};
  public perAppSetting: { [appId: string]: perAppSetting} = {};

  public static overlayLevelUpdate(level:number, reconnected=false) {
    // The level and active game are polled on different schedules. A sample
    // taken during a switch must never be saved against the incoming game.
    const switched=RunningApps.pollActive();
    // File-only samples are display state, independent of the active app.
    // A repeated sample is deduplicated, so show it even during a switch.
    if (prefStore.getSteamIndex() === -1) {
      Settings.setSettingsIndex(level,false);
      return;
    }
    if (switched || RunningApps.currentId() === undefined) return;
    if(reconnected && (Settings.hasGlobalLevel || Settings.perAppOverWrite())) {
      Settings.applyProfile();
      return;
    }
    if (!Settings.perAppOverWrite() && level>=0 && level<=4) Settings.rememberGlobal(level);
    Settings.setSettingsIndex(level);
  }

  private static hasGlobalLevel=false;
  // Older configs can contain both forms of a shortcut ID. Preserve the
  // original unsigned entry while editing the same signed entry as before.
  private static shortcutConflicts = new Map<string,perAppSetting>();
  private static pendingClears = new Map<string,perAppSetting>();
  private static rememberGlobal(current:number) {
    if (this.hasGlobalLevel || current === -1) return;
    this._instance.perAppSetting[DEFAULT_APP].index = current;
    this.hasGlobalLevel = true;
    this.settingChangeEventBus.dispatchEvent(new Event("overlay-profiles"));
  }

  private static applyProfile() {
    const current = prefStore.getSteamIndex();
    prefStore.supersedeDeferred(current);
    if (current === -1 || RunningApps.currentId() === undefined) return;
    this.rememberGlobal(current);
    const target=this.perAppIndex();
    this.setSettingsIndex(target===current || prefStore.setSteamIndex(target) ? target : current, false);
  }

  public static async init(currentSession:()=>boolean=()=>true): Promise<void> {
    this.editing=false;
    this._instance = new Settings();
    const current=prefStore.getSteamIndex();
    // Unless storage supplies a global profile, use the live level *after*
    // the async read. The user may change it while the editor is loading.
    this.hasGlobalLevel=false;
    this.shortcutConflicts.clear();
    this.pendingClears.clear();
    // A failed first probe should not prevent the polling listener from
    // reconnecting once Steam and MangoApp finish starting.
    const initial=current===-1 ? await Backend.getSteamIndex().catch(()=>-1) : current;
    if (!currentSession()) return;
    this._steamIndex=Number.isInteger(initial) && initial>=0 && initial<=4 ? initial : 0;
    this._instance.perAppSetting[DEFAULT_APP]=new perAppSetting(false,this._steamIndex);
    this._dependencyGraph=[];
    this.initSettingsFromConfig();
    await this.loadSettingsFromStorage(currentSession);
    if (!currentSession()) return;
    this.applyProfile();
    RunningApps.register();
    prefStore.registerOverlayLevelListener(this.overlayLevelUpdate);
    RunningApps.listenActiveChange(()=>this.applyProfile());
    this.editing=true;
  }

  public static unregister() {
    this.editing=false;
    this.settingChangeEventBus.dispatchEvent(new Event("overlay-closed"));
    prefStore.supersedeDeferred(prefStore.getSteamIndex());
    // A reset can't be confirmed once this editor closes. Queue its rollback
    // before Backend.finish drains (or retries) the last settings snapshot.
    const profiles=this._instance.perAppSetting;
    let restored=false;
    for(const [id,entry] of this.pendingClears) {
      if(Object.prototype.hasOwnProperty.call(profiles,id)) continue;
      profiles[id]=entry;
      restored=true;
    }
    this.pendingClears.clear();
    if(restored || this.saveTimer!==undefined) void this.saveSettingsToStorage();
    RunningApps.unregister();
    prefStore.removeOverlayLevelListener(this.overlayLevelUpdate);
  }

  public static ensurePerAppSetting(): perAppSetting {
    const profiles=this._instance.perAppSetting;
    const profile=profiles[RunningApps.active()];
    return profile?.overwrite ? profile : profiles[DEFAULT_APP];
  }

  public static perAppOverWrite():boolean {
    return RunningApps.active()!==DEFAULT_APP && this.ensurePerAppSetting().overwrite===true;
  }

  public static perAppIndex():number {
    return this.ensurePerAppSetting().index;
  }

  public static levelScope(level:number): LevelScope {
    const profiles=this._instance.perAppSetting;
    // A disabled override can retain its previous level for the next toggle.
    const apps=Object.keys(profiles).filter(id=>id!==DEFAULT_APP &&
      profiles[id].overwrite && profiles[id].index===level);
    return {global:this.hasGlobalLevel ? profiles[DEFAULT_APP].index===level : undefined, apps};
  }

  public static canResetLevel(level:number, target:ParamSetting, app:string, expected:LevelScope) {
    if (!this.canEdit(level,target) || app!==RunningApps.currentId() ||
        prefStore.awaitingLevel || this.pendingClears.size) return false;
    const live=prefStore.getSteamIndex();
    if (live!==-1 && live!==level) return false;
    const current=this.levelScope(level);
    return expected.global===current.global && expected.apps.length===current.apps.length &&
      expected.apps.every((id,i)=>id===current.apps[i]);
  }

  public static setPerAppIndex(index:number){
    if(this.perAppIndex()!==index){
      if (!this.perAppOverWrite()) this.hasGlobalLevel=true;
      this.ensurePerAppSetting().index=index;
      this.settingChangeEventBus.dispatchEvent(new Event("overlay-profiles"));
      void this.saveSettingsToStorage();
    }
  }

  public static chooseLevel(index:number, displayedApp:string) {
    if (!this.editing) return;
    const live=prefStore.getSteamIndex();
    if (displayedApp !== RunningApps.currentId() || live === -1) return;
    this.rememberGlobal(live);
    const profile=this.ensurePerAppSetting();
    const confirmed=()=>{
      if (!this.editing || displayedApp!==RunningApps.currentId() || profile!==this.ensurePerAppSetting()) return;
      // Commit an acknowledged click before a reconnect can reload the old
      // profile, including a press of the level already visible in the editor.
      this.setSettingsIndex(index,false);
      this.setPerAppIndex(index);
    };
    if (prefStore.setSteamIndex(index,confirmed)) confirmed();
  }

  public static setPerAppOverWrite(overwrite:boolean, displayedApp=RunningApps.active()){
    if (!this.editing) return;
    const id=RunningApps.currentId();
    if (id === undefined || id !== displayedApp) return;
    const live=prefStore.getSteamIndex();
    if(id===DEFAULT_APP || this.perAppOverWrite()===overwrite || live===-1) return;
    const profiles=this._instance.perAppSetting;
    // The Steam store may have returned since the last fallback sample.
    this.rememberGlobal(live);
    const entry=profiles[id] ?? new perAppSetting(false,live);
    const target=overwrite ? entry.index : profiles[DEFAULT_APP].index;
    const confirmed=()=>{
      if (!this.editing || profiles!==this._instance.perAppSetting || RunningApps.currentId()!==id) return;
      entry.overwrite=overwrite;
      profiles[id]=entry;
      this.setSettingsIndex(target,false);
      this.settingChangeEventBus.dispatchEvent(new Event("overlay-profiles"));
      void this.saveSettingsToStorage();
    };
    if (target===live) {
      prefStore.supersedeDeferred(live);
      confirmed();
    } else if (prefStore.setSteamIndex(target,confirmed)) confirmed();
  }

  //获取该参数的依赖关系
  public static getDependence(index:number,paramName:ParamName,){
    if(!(index in this._dependencyGraph)){
      this._dependencyGraph[index] = {} as Record<string, string[]>
    }
    if(paramName in this._dependencyGraph[index]){
      return this._dependencyGraph[index][paramName];
    }
    var dependenceList=Object.values(Config.paramList).filter((paramData) => {
      var bmatch = false;
      paramData.preCondition?.forEach((targetState)=>{
          targetState.enable?.forEach(name => {
            if(paramName==name)
              bmatch=true;
          });
          targetState.disable?.forEach(name=>{
            if(paramName==name)
              bmatch=true;
          })
      });
      return bmatch;
    }).map((paramData)=>{
      return paramData.name;
    });
    this._dependencyGraph[index][paramName]=dependenceList;
    return this._dependencyGraph[index][paramName];
  }

  //获取指定下标对应配置文件，默认为当前下标
  public static getSettings(index:number): ParamSetting {
    return this._instance.paramSettings[index??this._steamIndex];
  }

  public static getSettingsIndex():number{
    return this._steamIndex;
  }

  public static canEdit(level:number, target:ParamSetting) {
    return this.editing && level===this._steamIndex && this.getSettings(level)===target;
  }

  public static getCurrentTabRoute(): string {
    return this._instance.currentTabRoute || "";
  }

  public static setCurrentTabRoute(route: string) {
    if (this._instance.currentTabRoute !== route) {
      this._instance.currentTabRoute = route;
      this.saveSettingsToStorage();
    }
  }

  public static setSettingsIndex(index:number, remember=true){
    if(Number.isInteger(index) && index>=0 && index<=4 && this._steamIndex!=index){
      this._steamIndex=index;
      if(remember) this.setPerAppIndex(index);
      //延迟1帧刷新，防止一些逻辑还没跑完就刷新界面
      const instance=this._instance;
      setTimeout(() => {
        if(instance!==this._instance || index!==this._steamIndex) return;
        // Direct clicks and game profiles may already have been acknowledged
        // by Steam, so a later store poll will not repeat this change.
        this.settingChangeEventBus.dispatchEvent(new Event("overlay-level"));
        //刷新整个界面
        for (const data of Object.values(Config.paramList)) {
          this.updateParamVisible(index,data.name as ParamName);
          this.settingChangeEventBus.dispatchEvent(new Event(data.name));
        }
        //刷新组标题
        for(const groupName of Object.values(ParamGroup)){
          this.settingChangeEventBus.dispatchEvent(new Event(groupName));
        }
      }, 0);
    }
  }

  public static getParamEnable(index:number,paramName:ParamName){
    return this.getSettings(index).getParamEnable(paramName);
  }
  public static setParamEnable(index:number,paramName:ParamName,bEnable:boolean){
    if(bEnable!=this.getParamEnable(index,paramName)){
      this.getSettings(index).setParamEnable(paramName,bEnable);
      var updateParamList=this.updateParamVisible(index,paramName);
      var updateGroupList:ParamGroup[]=[];
      //刷新前置参数包含此参数的组件
      updateParamList.forEach((paramName)=>{
        //刷新组件
        this.settingChangeEventBus.dispatchEvent(new Event(paramName));
        if(updateGroupList.indexOf(Config.paramList[paramName].group)==-1){
          updateGroupList.push(Config.paramList[paramName].group);
        }
      })
      //刷新对应的参数组标题
      updateGroupList.forEach((groupName)=>{
        this.settingChangeEventBus.dispatchEvent(new Event(groupName));
      })
      //刷新排序信息
      if(!updateParamList.includes(ParamName.legacy_layout) &&
          updateParamList.some(name=>this.getSettings(index).getParamOrder(name)>0)){
        this.settingChangeEventBus.dispatchEvent(new Event(ParamName.legacy_layout));
      }
      Settings.saveSettingsToStorage();
      Backend.applyConfig(index,this.toMangoConfig(index));
    }
  }

  public static getParamValue(index:number,paramName:ParamName,patchIndex:number){
    if(Config.paramList[paramName]?.patchs[patchIndex]?.type===ParamPatchType.resortableList) return;
    var paramValues=this.getSettings(index).getParamValues(paramName);
    //参数值无效时，重设置为默认值
    if(!this.isValidParamValue(index,paramValues,paramName,patchIndex,true)){
      const defaults=this.getDefaultParam(index,paramName).paramValues;
      if(!Array.isArray(paramValues) || paramValues.length!==defaults.length) paramValues=defaults;
      else paramValues[patchIndex]=defaults[patchIndex];
      this.getSettings(index).setParamValues(paramName,paramValues);
    }
    return paramValues[patchIndex];
  }

  public static setParamValue(index:number,paramName:ParamName,patchIndex:number,paramValue:any){
    // Validate the candidate before mutating live values or scheduling writes.
    var paramValues=this.getSettings(index).getParamValues(paramName).slice();
    if(patchIndex>=paramValues.length){
      paramValues=this.getDefaultParam(index,paramName).paramValues;
    }
    if(patchIndex>=0&&patchIndex<paramValues.length&&paramValue!==paramValues[patchIndex]){
      paramValues[patchIndex]=paramValue;
      if(!this.isValidParamValue(index,paramValues,paramName,patchIndex)) return;
      this.getSettings(index).setParamValues(paramName,paramValues);
      window.clearTimeout(this.saveTimer);
      this.saveTimer=window.setTimeout(()=>void this.saveSettingsToStorage(),180);
      Backend.applyConfig(index,this.toMangoConfig(index));
      if (paramName===ParamName.preset)
        this.settingChangeEventBus.dispatchEvent(new Event(ParamGroup.PRESET));
    }
  }

  public static isHudHidden(index:number) {
    return this.getParamWork(index,ParamName.preset)
      ? this.getParamValue(index,ParamName.preset,0)===0
      : this.getParamWork(index,ParamName.no_display);
  }

  public static getParamWork(index:number,paramName:ParamName){
    return this.getSettings(index).getParamWork(paramName);
  }

  public static getParamVisible(index:number,paramName:ParamName){
    return this.getSettings(index).getParamVisible(paramName);
  }

  public static updateParamVisible(index:number,paramName:ParamName){
    function topologicalOrderDFS(paramName:ParamName,index:number,onVisited:ParamName[],onUpdated:ParamName[]){
      if(onVisited.indexOf(paramName)!=-1){
        console.error(`存在循环依赖 paramName=${paramName} onVisited:${onVisited}`);
        return [];
      }
      onVisited.push(paramName);
      var paramVisible=false;
      //未配置前置参数时默认可见
      if(Config.paramList[paramName]?.preCondition==undefined||Config.paramList[paramName]?.preCondition?.length==0){
        paramVisible=true;
      }else{
        //配置前置参数时，有一组满足条件即为可见
        for(var targetState of Config.paramList[paramName].preCondition!){
          paramVisible=true;
          targetState.enable?.forEach(name => {
            var paramEnable=Settings.getParamWork(index,name);
            if(paramEnable!=true)
              paramVisible=false;
          });
          targetState.disable?.forEach(name => {
            var paramEnable=Settings.getParamWork(index,name);
            if(paramEnable!=false)
              paramVisible=false;
          });
          if(paramVisible)
            break;
        }
      }
      if(onUpdated.indexOf(paramName)==-1){
        onUpdated.push(paramName);
      }
      Settings.getSettings(index).setParamVisible(paramName,paramVisible);
      var updateList=Settings.getDependence(index,paramName);
      for(var neighbor of updateList){
        topologicalOrderDFS(neighbor as ParamName,index,onVisited,onUpdated);
      }
      onVisited.splice(onVisited.indexOf(paramName),1);
      return onUpdated;
    }
    return topologicalOrderDFS(paramName,index,[],[]);
  }

  public static getGroupVisible(index:number,groupName:ParamGroup){
    return Object.entries(Config.paramList).filter(([_paramName,paramData])=>{
        return paramData.group==groupName&&this.getParamVisible(index,paramData.name);
      }).length > 0;
  }

  //重置所有参数的默认值
  public static resetAllParamDefault(){
    const index=this.getSettingsIndex();
    this.loadLevelDefaults(index);
    // Notify only once all dependent fields and layout slots are consistent.
    for(const data of Object.values(Config.paramList))
      this.settingChangeEventBus.dispatchEvent(new Event(data.name));
    for(const group of Object.values(ParamGroup))
      this.settingChangeEventBus.dispatchEvent(new Event(group));
    Settings.saveSettingsToStorage();
    Backend.applyConfig(index,this.toMangoConfig(index));
  }

  //重置单一参数的默认值
  public static resetParamValueDefault(index:number,paramName:ParamName,patchIndex:number){
    var defaultParam = this.getDefaultParam(index,paramName);
    this.setParamValue(index,paramName,patchIndex,defaultParam.paramValues[patchIndex])
    this.updateParamVisible(index,paramName as ParamName);
    this.settingChangeEventBus.dispatchEvent(new Event(paramName));
  }


  //获取参数配置的默认值
  public static getDefaultParam(index:number,paramName:ParamName){
    //查找steam是否配置了默认值
    if(index>=0&&index<Config.steamParamDefault.length&&paramName in Config.steamParamDefault[index]){
      return new ParamInfo(paramName,Config.steamParamDefault[index][paramName].enable,Config.steamParamDefault[index][paramName].values??[],Config.steamParamDefault[index][paramName].order??0);
    }
    //查找插件配置的默认值
    if(paramName in Config.paramList){
      return new ParamInfo(paramName,Config.paramList[paramName].toggle.defaultEnable,Config.paramList[paramName].patchs.map((value)=>{
        return value.defaultValue??[];
      }),Config.paramOrder[paramName]??0);
    }
    else{
      console.error(`参数${paramName}未找到默认值配置`);
      return new ParamInfo(paramName,false,[],0);
    }
  }

  //获取配置转化mango格式
  public static toMangoConfig(index:number){
    return this.getSettings(index).toMangoConfig()??""
  }

  //获取所有配置转化mango格式
  public static toMangoConfigs(){
    var configs:string[]=[];
    for(var index = 0;index<5;index++) {
      var config = this.getSettings(index).toMangoConfig()
      configs.push(config);

    }
    return configs;
  }

  //判断是否为合法的参数值
  public static isValidParamValue(index:number,paramValues:any,paramName:ParamName,patchIndex:number,existing=false){
    var defaultValues=this.getDefaultParam(index,paramName).paramValues;
    //长度和配置的默认值不一致，判定不合法
    if(paramValues.length!=defaultValues.length){
      return false;
    }
    var paramValue=paramValues[patchIndex];
    var paramPatch = Config.paramList[paramName]?.patchs?.[patchIndex];
    if(paramValue==null)
      return false;
    //判断是否在config.ts里面配置过这个参数
    if(!paramPatch)
      return false;
    //判断取到的param值是否在config.ts配置的参数范围内
    switch(paramPatch.type){
      case(ParamPatchType.dropdown):
        if(paramPatch.args.indexOf(paramValue) == -1){
          return false;
        }
        break;
      case(ParamPatchType.slider):
        var min = paramPatch.args[0];
        var max = paramPatch.args[1];
        if(!Number.isFinite(paramValue)||paramValue<min||paramValue>max)
          return false;
        break;
      case(ParamPatchType.notchSlider):
        if(paramPatch.args.indexOf(paramValue) == -1){
          return false;
        }
        break;
      case(ParamPatchType.colorPicker):
        return typeof paramValue==="string" && /^[0-9a-f]{6}$/i.test(paramValue);
      case(ParamPatchType.textInput):
        return typeof paramValue==="string" && !textInputError(paramName,paramValue,existing);
      case(ParamPatchType.resortableList):
        break;
      case(ParamPatchType.none):
        return false;
    }
    return true;
  }

  //获取排序参数列表
  public static getSortParamList(index:number){
    //参数排序规则，order越小越靠前，0代表该参数先后顺序不影响效果，放置到后面
    const paramReSort = (a: ParamInfo, b: ParamInfo) => {
      const aParamOrder = this.getSettings(index).getParamOrder(a.paramName as ParamName);
      const bParamOrder = this.getSettings(index).getParamOrder(b.paramName as ParamName);
      return aParamOrder - bParamOrder;
    }
    return Object.values(this.getSettings(index).paramMap).filter((paramInfo)=>{
      return paramInfo.paramOrder!=0 && this.getParamWork(index,paramInfo.paramName as ParamName)
    }).sort(paramReSort).map((value)=>{
      return Config.paramList[value.paramName];
    })
  }

  //获取当前生效的排序参数个数
  public static getSortParamCount(index:number){
    return Object.values(this.getSettings(index).paramMap).filter((paramInfo)=>{
      return paramInfo.paramOrder!=0 && this.getParamWork(index,paramInfo.paramName as ParamName)
    }).length;
  }

  //设置排序参数列表
  public static setParamOrder(index:number,names:ParamName[]){
    if(!this.getSettings(index).reorderVisible(names)){
      this.settingChangeEventBus.dispatchEvent(new Event(ParamName.legacy_layout));
      return;
    }
    this.saveSettingsToStorage();
    Backend.applyConfig(index,this.toMangoConfig(index));
  }

  private static loadLevelDefaults(index:number){
    const settings=this.getSettings(index);
    settings.resetInactiveMetrics();
    const fields=Object.values(Config.paramList);
    for(const data of fields) settings.paramMap[data.name]=this.getDefaultParam(index,data.name);
    for(const data of fields) this.updateParamVisible(index,data.name);
  }

  public static initSettingsFromConfig(){
    for(var index=0;index<5;index++){
      if(!(index in this._instance.paramSettings)){
        this._instance.paramSettings[index]=new ParamSetting();
      }
      this.loadLevelDefaults(index);
    }
  }

  private static hasStoredSettings(settings: unknown): settings is Record<string, unknown> {
    return typeof settings === "object"
      && settings !== null
      && !Array.isArray(settings)
      && Object.keys(settings).length > 0;
  }

  /// 旧形式のHUD位置を現在のハイフン区切り表記へ移行する。
  private static normalizeLegacyPositionValues(): boolean {
    let hasMigrated = false;

    for (const setting of Object.values(this._instance.paramSettings)) {
      const paramValues = setting.getParamValues(ParamName.position);
      if (paramValues[0] === "bottom_center") {
        paramValues[0] = "bottom-center";
        setting.setParamValues(ParamName.position, paramValues);
        hasMigrated = true;
      }
    }

    return hasMigrated;
  }

  public static async loadSettingsFromStorage(currentSession:()=>boolean) {
    try {
      const saved = await Backend.getSettings();
      if (!currentSession() || !this.hasStoredSettings(saved)) return;
      const loadSetting = saved as Partial<Settings>;
      this._instance.enabled = loadSetting?.enabled ?? false;
      this._instance.currentTabRoute = loadSetting?.currentTabRoute ?? "";
      for(const [id,item] of Object.entries(loadSetting.perAppSetting ?? {})){
        if(!/^-?\d+$/.test(id) || !item || !Number.isInteger(item.index) ||
           item.index < 0 || item.index > 4) continue;
        const app=RunningApps.normalizeId(id);
        if(app===DEFAULT_APP && id!==DEFAULT_APP) continue;
        if(app===DEFAULT_APP) this.hasGlobalLevel=true;
        // Object.entries visits the unsigned array-index key before its
        // negative alias, except 0xffffffff, which is not an array index.
        if(id.startsWith("-")){
          const original=loadSetting.perAppSetting?.[app];
          if(original && Number.isInteger(original.index) && original.index>=0 && original.index<=4)
            this.shortcutConflicts.set(app,new perAppSetting(original.overwrite===true,original.index));
        } else if(this.shortcutConflicts.has(app)) continue;
        this._instance.perAppSetting[app]=new perAppSetting(app!==DEFAULT_APP && item.overwrite===true,item.index);
      }

      for (var index = 0; index < 5; index++) {
        if (loadSetting?.paramSettings?.[index]?.paramMap && typeof loadSetting.paramSettings[index].paramMap==="object") {
          this._instance.paramSettings[index].copyParamSettings(
            Object.assign(new ParamSetting(), { paramMap: loadSetting.paramSettings[index].paramMap })
          );
        }
        for (const data of Object.values(Config.paramList)) {
          this.updateParamVisible(index, data.name);
        }
      }

      const migrated=this.normalizeLegacyPositionValues();
      // Validate imported fields before generating the first configuration,
      // including categories the user never opens in the editor.
      for(let level=0;level<5;level++){
        for(const def of Object.values(Config.paramList)){
          const params=this.getSettings(level);
          const values=params.getParamValues(def.name);
          if(!def.patchs.length){
            if(values.length) params.setParamValues(def.name,[]);
            continue;
          }
          def.patchs.forEach((_,j)=>this.getParamValue(level,def.name,j));
        }
      }
      if(migrated) await this.saveSettingsToStorage();
    } catch (error) {
      throw error;
    }
  }

  /// 現在の設定をバックエンドへ保存する。
  private static saveTimer?:number;
  public static async flushForManagement() {
    if (this.editing && this.saveTimer !== undefined) await this.saveSettingsToStorage();
    const saved = await Backend.flush();
    return saved || !this.editing;
  }

  public static async clearGame(id:string, index:number) {
    // null authorizes the management tab to fall back to a direct file edit.
    const running=RunningApps.currentId();
    if(running===undefined || id==="0" || RunningApps.normalizeId(id)!==id || running===id) return false;
    if(!this.editing) return null;
    if(this.shortcutConflicts.has(id)) return false;
    const profiles=this._instance.perAppSetting, entry=profiles[id];
    if(!entry?.overwrite || entry.index!==index) return false;
    this.pendingClears.set(id,entry);
    delete profiles[id];
    this.settingChangeEventBus.dispatchEvent(new Event("overlay-profiles"));
    const saved=await this.saveSettingsToStorage();
    if(this.pendingClears.get(id)!==entry) return false;
    this.pendingClears.delete(id);
    // Both success and failure belong to the editor and profile that started this write.
    if(!this.editing || profiles!==this._instance.perAppSetting || Object.prototype.hasOwnProperty.call(profiles,id)) return false;
    // Steam can start the game while the delete RPC is in flight. Restore
    // the profile only in the same editor and only if nobody replaced it.
    const now=RunningApps.currentId();
    if(saved && now!==undefined && now!==id) return true;
    profiles[id]=entry;
    this.settingChangeEventBus.dispatchEvent(new Event("overlay-profiles"));
    if(now===id) this.applyProfile();
    await this.saveSettingsToStorage();
    return false;
  }

  public static async saveSettingsToStorage() {
    window.clearTimeout(this.saveTimer);
    this.saveTimer=undefined;
    try {
      const settingsJson = JSON.parse(JSON.stringify(this._instance, (key,value) => key === "bVisible" ? undefined : value));
      if (!this.hasGlobalLevel) delete settingsJson.perAppSetting[DEFAULT_APP];
      for (const [id,original] of this.shortcutConflicts) {
        settingsJson.perAppSetting[String(Number(id) | 0)] = settingsJson.perAppSetting[id];
        settingsJson.perAppSetting[id] = original;
      }
      return await Backend.setSettings(settingsJson);
    } catch (error) {
      console.error("오버레이 설정 저장 실패", error);
    }
  }

}
