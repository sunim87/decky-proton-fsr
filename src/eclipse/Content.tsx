import { sizeLabel, focusCancel, useConfirmation } from './controls';
import { OldDownloads } from './OldDownloads';
import { readWithin } from "../readDeadline";
import { gameSearchText } from "../opti/gameSearch";
import { Icon, css } from './EclipseTheme';
import { callable } from '@decky/api';
import { DialogButton, Focusable, ConfirmModal, TextField } from '@decky/ui';
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {account, optionGame} from "../steam";
import { t } from "../locale";
import {eclipseChange,type Recipe} from "../layers";
import { currentLaunchOptions, restoreBlocked, syncLaunch } from './launch';
import { useGameActionFocus } from './useGameActionFocus';

type Game = {
  appid: string; name: string; build: string; path: string; installed: boolean;
  mod_available: boolean; mod_slug: string | null; mod_title: string | null;
  mod_version: string | null; can_install: boolean; support_reason: string;
  verification_pending?: boolean; pending_reason?: "link" | "rules" | null; blocked_reason?: string | null; variants?: Game[];
  build_mismatch: boolean;
  journal_revision?: string; restore_pending?: boolean;
  launch_spec?:Recipe; launch_required?: boolean; launch_pending?: boolean; notes?: string[]; download_size?: number; source?: string;
};
type Progress = { failure_event?:string; jobs?: Progress[]; cached?: string[]; verifying?: string[]; verification_waiting?: string[]; slug?:string; token?: string; paused?: boolean; cancelling?: boolean; received?: number; speed?: number; eta?: number | null; workers?: number; retries?: number; phase: string; message: string; percent: number; appid: string | null };
type Result = { ok: boolean; error?: string };
const volumeLabels = {runtime:"작업 폴더", game:"게임 폴더", backup:"백업 폴더", prefix:"Proton 프리픽스"};
type Space = {
  prepare:number; backup:number; reserved:number;
  volumes:{scope:keyof typeof volumeLabels; required:number; free:number}[];
};
const fetchSpace = callable<[string,string,string,string,number],Space|null>("eclipse_space");
type DownloadFiles = {size:number; count:number; shared:number; revision:string; busy:boolean};
const fetchFiles = callable<[string,string,number], DownloadFiles|null>("eclipse_download_files");
const deleteFiles = callable<[string,string,string,number], Result>("eclipse_delete_download");
const catalog = callable<[refresh: boolean], { error?: string; needs_refresh?: boolean }>('eclipse_catalog');
const fetchGames = callable<[number], Game[]>('eclipse_games');
export async function games(owner:number) {
  if (owner !== account()) throw Error("Steam 계정이 변경되었습니다.");
  const rows = await readWithin(fetchGames(owner), 20000, '이클립스 게임 목록');
  if (owner !== account()) throw Error("Steam 계정이 변경되었습니다.");
  return rows;
}
const downloadOnly = callable<[string,string,number],Result>("eclipse_download");
const downloadControl = callable<[string, string,number], boolean>("eclipse_download_control");
const fetchStatus = callable<[number], Progress & {file_busy?:boolean}>('eclipse_status');
const fetchCount = callable<[number], {count:number; active:boolean}>('eclipse_transfer_count');
const prioritize = callable<[string|null],boolean>('eclipse_prioritize');
type PendingGame = {appid:string; title:string|null; restore:boolean};
const fetchPendingGames = callable<[number],PendingGame[]>('eclipse_pending_launch_games');
const apply = callable<[slug: string, appid: string, launch_before: string | null, allow_build_mismatch: boolean, owner: number, expected_build: string, expected_path: string], Result>('eclipse_apply');
const restoreFiles = callable<[appid:string,owner:number,revision:string|null],Result>("eclipse_restore");
export const restore = (id:string,revision?:string)=>restoreFiles(id,account(),revision??null);
const active = (p: Progress) => !['idle', 'done', 'cancelled', 'error', 'launch'].includes(p.phase);
const filesBusy = (p: Progress & {file_busy?:boolean}) => active(p) || !!p.file_busy;
const transferListeners = new Set<(count:number)=>void>();

export function useRestoreBlocked(appid?: string) {
  const [, redraw] = useState(0);
  const blocked = !!appid && restoreBlocked(appid);
  useEffect(() => {
    if (!appid) return;
    const timer = setInterval(() => {
      if (restoreBlocked(appid) !== blocked) redraw(n => n + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [appid, blocked]);
  return blocked;
}

// The open panel already polls for controls. Elsewhere take one snapshot,
// then poll slowly only while a job is alive, never loading the library.
export function useEclipseTransferCount(onEclipseTab: boolean) {
  const [count,setCount] = useState(0);
  const owner = account();
  useEffect(() => {
    setCount(0);
    if (!owner) return;
    if (onEclipseTab) {
      transferListeners.add(setCount);
      return () => { transferListeners.delete(setCount); };
    }
    let live = true;
    let failures = 0;
    const check = async () => {
      try {
        const summary = await readWithin(fetchCount(owner), 6000, '이클립스 진행 상태');
        if (!live || owner !== account()) return;
        failures = 0;
        setCount(summary.count);
        if (!summary.active) return;
      } catch {
        if (!live || ++failures >= 2) {
          if (live) setCount(0);
          return;
        }
      }
      timer = setTimeout(check, 4000);
    };
    let timer = setTimeout(check, 450);
    return () => { live = false; clearTimeout(timer); };
  }, [onEclipseTab, owner]);
  return count;
}
const jobState = (job?: Progress) => job && JSON.stringify([job.appid,job.token,job.phase,job.percent,job.message,job.failure_event]);
const hasLaunch = (p: Progress, g: Game[]) => p.phase === 'launch' && g.some(game => game.appid === p.appid);
let refreshing: ReturnType<typeof catalog> | undefined;
const refreshCatalog = () => refreshing ??= readWithin(catalog(true), 60000, "이클립스 목록 갱신").finally(() => { refreshing = undefined; });
const GREEN = '#72e6a0';
const RED = '#ff8888';
const ORANGE = '#ffb454';
const MINT = '#61e4d5';
const transferTone = (job: Progress) => job.phase === 'error' ? RED : job.phase === 'done' ? GREEN :
  job.paused || job.cancelling ? ORANGE : MINT;

const listed = (g: Game) => g.mod_available && !g.blocked_reason && !g.verification_pending;
const filters = [
  { label: '전체', match: () => true },
  { label: '지원', match: (g: Game) => listed(g) && !g.build_mismatch },
  { label: '적용됨', match: (g: Game) => g.installed },
];
function Info({ label, value }: { label: string; value: ReactNode }) {
  return <div style={{display: 'flex', justifyContent: 'space-between', gap: 8, marginTop: 4}}>
    <span style={{color: '#afc4d6', flexShrink: 0}}>{label}</span>
    <strong style={{textAlign: 'right', minWidth: 0}}>{value}</strong>
  </div>;
}
function InstallSpace({ game, jobs, owner }: { game:Game; jobs:string; owner:number }) {
  const [attempt, retry] = useState(0);
  const [space, setSpace] = useState<Space|null>();
  useEffect(() => {
    let live = true;
    setSpace(undefined);
    void readWithin(fetchSpace(game.mod_slug!, game.appid, game.build, game.path, owner), 12000, "설치 공간")
      .then(data => {
        if (live) setSpace(data?.volumes?.length ? data : null);
      }).catch(() => { if (live) setSpace(null); });
    return () => { live = false; };
  }, [game,jobs,attempt,owner]);
  const low = space?.volumes.some(v => v.free < v.required);
  return <div className="eclipseSpace">
    <div className="h">
      <strong className="grow">설치 공간</strong>
      <DialogButton className="b flat mini" aria-disabled={space === undefined}
        onClick={()=>{if (space !== undefined) retry(n=>n+1);}}>
        <Icon name="refresh" size={14}/>{space === undefined ? "공간 확인 중…" : "다시 확인"}
      </DialogButton>
    </div>
    {space === null && <div className="warntext">예상 용량을 확인하지 못했습니다. 설치 시 공간을 다시 확인합니다.</div>}
    {space && <>
      <Info label="설치 준비 공간" value={sizeLabel(space.prepare)} />
      <Info label="원본 백업" value={sizeLabel(space.backup)} />
      {space.reserved > 0 && <Info label="다른 작업 예약분" value={sizeLabel(space.reserved)} />}
      <div className="spaceCaption">예상 필요 공간 / 사용 가능</div>
      {space.volumes.map(v => <div className="spaceVolume" key={v.scope}>
        <span>{space.volumes.length === 1 ? "합계" : volumeLabels[v.scope]}</span>
        <strong style={{color:v.required > v.free ? ORANGE : MINT}}>
          {sizeLabel(v.required)} / {sizeLabel(v.free)}
        </strong>
      </div>)}
      {low && <div className="warntext" role="alert">설치 공간이 부족할 수 있습니다. 공간을 확보하고 다시 확인하세요.</div>}
    </>}
  </div>;
}

function releaseWait(g: Game) {
  return g.pending_reason === "link" ? "다운로드 링크 대기" : g.pending_reason === "rules" ? "설치 규칙 대기" : null;
}

function SupportBadge({game}: {game: Game}) {
  const {mod_available:supported, verification_pending:pending, blocked_reason:blocked} = game;
  const mismatch = supported && game.build_mismatch;
  const tone = blocked ? RED : pending || mismatch ? ORANGE : supported ? GREEN : RED;
  const label = blocked ? '● 설치 보류' : pending ? releaseWait(game) ?? '● 검증 대기' : mismatch ? '● 빌드 다름' : supported ? '● 지원' : '● 지원안함';
  return <span className="badge" style={{color: tone, fontSize: 12, whiteSpace: 'normal', fontWeight: 600}}>
    <Icon name={blocked || !supported ? "stop" : pending ? "clock" : mismatch ? "warn" : "check"} size={14} />
    {t(label).replace(/^●\s*/, "")}
  </span>;
}

function SavedFiles({game, remove, owner}: {game:Game; remove:(game:Game, revision:string)=>void; owner:number}) {
  const [attempt, retry] = useState(0);
  const [files, setFiles] = useState<DownloadFiles|null|"error">(null);
  useEffect(()=>{
    let live=true;
    setFiles(null);
    void readWithin(fetchFiles(game.mod_slug!,game.appid,owner),20000,"이클립스")
      .then(result=>{if (live) setFiles(result);})
      .catch(()=>{if (live) setFiles("error");});
    return ()=>{ live=false; };
  },[game,attempt,owner]);
  const available=files && files!=="error" && !files.busy && files.count>0 && files.revision;
  const confirm=useConfirmation(available ? {game,files} : null);
  if (!files) return null;
  if (files==="error") return <DialogButton className="b flat" onClick={()=>retry(n=>n+1)}>다운로드 파일 다시 확인</DialogButton>;
  const shared=files.shared>0 && <span>{t("공유 파일 유지")} · {sizeLabel(files.shared)}</span>;
  return <>
    {available && <DialogButton className="b flat eclipseCleanup" onClick={()=>confirm((ok,cancel)=>
      <ConfirmModal strTitle="다운로드 파일을 삭제할까요?" bDestructiveWarning
        strCancelButtonText={<span ref={focusCancel}>취소</span>} strOKButtonText="다운로드 파일만 삭제" onOK={ok} onCancel={cancel}>
        <div style={{overflowWrap:"anywhere",lineHeight:1.5}}>
          <strong translate="no">{game.name}</strong>
          <div translate="no">{[game.mod_title || game.mod_slug,game.mod_version].filter(Boolean).join(" · ")}</div>
          <div>{t("삭제할 용량")} · {sizeLabel(files.size)}</div>
          {shared}
          <div>설치한 모드와 복구 백업, 이어받기 파일은 유지합니다.</div>
        </div>
      </ConfirmModal>,()=>remove(game,files.revision))}>
      <span className="grow">다운로드 파일만 삭제
        {game.installed && <span className="detail" style={{display:"block",overflowWrap:"anywhere"}} translate="no">{game.mod_version || game.mod_slug}</span>}
      </span><span className="tag">{sizeLabel(files.size)}</span>
    </DialogButton>}
    {shared && <div className="hint">{shared}</div>}
    {files.busy && <div className="hint">다운로드 또는 설치 중에는 삭제할 수 없습니다.</div>}
  </>;
}

export function WorkProgress({ progress, compactTitle, game, owner }: { progress: Progress; compactTitle?: string; game?: Game; owner:number }) {
  const [problem, setProblem] = useState("");
  const [sending, setSending] = useState(false);
  const controlRequest = useRef(0);
  const pendingControl = useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const confirmCancel=useConfirmation(!progress.cancelling && progress.phase==='download' ? progress.token ?? null : null);
  useEffect(()=>{
    // A status poll can confirm a pause/resume before the RPC replies.
    ++controlRequest.current;
    setSending(false);
    setProblem("");
    return ()=>{
      ++controlRequest.current;
      clearTimeout(pendingControl.current);
      pendingControl.current=undefined;
    };
  },[progress.token,progress.phase,!!progress.paused,!!progress.cancelling]);
  const control = async (action:string) => {
    if (!owner || owner !== account()) return;
    if (!progress.token || pendingControl.current || progress.cancelling) return;
    const request=++controlRequest.current;
    setSending(true);
    setProblem("");
    // Keep the command locked until a poll confirms the change. Never replay
    // a command on timeout, even when its RPC reply was lost.
    const release = (problem: string) => {
      if (request!==controlRequest.current) return;
      ++controlRequest.current;
      clearTimeout(pendingControl.current);
      pendingControl.current=undefined;
      setSending(false);
      setProblem(problem);
    };
    pendingControl.current=setTimeout(()=>release("연결을 확인하고 다시 시도하세요."),8000);
    try {
      const ok=await downloadControl(progress.token, action, owner);
      if (!ok) release("다운로드 상태가 변경되었습니다.");
    } catch {
      release("연결을 확인하고 다시 시도하세요.");
    }
  };
  if (progress.phase === 'cancelled')
    return <div className="card hint" role="status">{progress.message}</div>;
  const rate=progress.speed ?? 0, seconds=progress.eta;
  const speed=rate>=1048576 ? (rate/1048576).toFixed(2)+" MiB/s" : (rate/1024).toFixed(1)+" KiB/s";
  const eta=seconds==null ? "계산 중" : seconds>=3600 ? Math.floor(seconds/3600)+"시간 "+Math.floor(seconds%3600/60)+"분" :
    seconds>=60 ? Math.floor(seconds/60)+"분 "+seconds%60+"초" : seconds+"초";
  const transferStatus = progress.cancelling ? "취소 처리 중" : progress.paused ? "일시정지됨" :
    rate ? speed+" · 남은 시간 "+eta : "속도 측정 중";
  // Use the translated state, not the pause button label, beside the byte count.
  const caption = progress.message ?? "";
  const message = progress.paused && !progress.cancelling
    ? caption.replace(/^일시정지(?= · |$)/, "일시정지됨") : caption;
  const percent = Number.isFinite(progress.percent) ? Math.max(0, Math.min(100, Math.floor(progress.percent))) : 0;
  const tone = transferTone(progress);
  const value = <strong className="transferPercent" style={{color:tone}}>{percent}%</strong>;
  // Keep the same component mounted while folded so a pending control response
  // still reaches the correct game and any control error remains visible.
  if (compactTitle !== undefined) {
    const state = progress.cancelling ? "취소 중" : progress.paused ? "일시정지됨" :
      progress.phase === "verify" ? "검증 중" : progress.phase === "prepare" ? "준비 중…" : "";
    return <div className="transferBrief">
      <div className="h">
        <span className="grow transferTitle" translate="no">{compactTitle}</span>
        {state && <span className="detail" style={{color:tone}}>{state}</span>}
        {value}
      </div>
      <div className="transferTrack" role="progressbar" aria-label={compactTitle} translate="no"
        aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
        <div style={{width: `${percent}%`, background:tone}} />
      </div>
      {problem && <div className="warn">{problem}</div>}
    </div>;
  }
  const version = game?.variants?.find(v=>v.mod_slug===progress.slug)
    ?? (game?.mod_slug===progress.slug || (!progress.slug && !game?.variants?.length) ? game : undefined);
  const release = [version?.mod_title || progress.slug || version?.mod_slug, version?.mod_version].filter(Boolean).join(" · ");
  return <div className="card" style={{ fontVariantNumeric: 'tabular-nums', fontSize: 13 }}>
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
      <span style={{alignSelf: 'center'}}>전체 진행률</span>
      {value}
    </div>
    <div role="progressbar" aria-label="전체 작업 진행률" aria-valuemin={0} aria-valuemax={100}
      aria-valuenow={percent} style={{ height: 10, margin: '8px 0 10px', background: '#303b49', borderRadius: 5, overflow: 'hidden' }}>
      <div style={{ height: '100%', width: `${percent}%`, background:tone,
        transition: 'width .25s ease' }} />
    </div>
    <div role="status" aria-live="polite" style={{ overflowWrap: 'anywhere', color: tone === MINT ? undefined : tone }}>
      {message}
    </div>
    {progress.phase==="download" && progress.token && <div className="stack transferDetails" style={{marginTop:6}}
      data-transfer-appid={progress.appid} data-transfer-token={progress.token}>
      {sending ? <div role="status">처리 중…</div> : !message.startsWith(transferStatus) && <div>{transferStatus}</div>}
      <div className="detail">{progress.workers ? "최대 " + progress.workers + "개 연결 · " : ""}재시도 {progress.retries ?? 0}회</div>
      <Focusable flow-children="horizontal" className="h">
        <DialogButton className="b grow transferControl" disabled={progress.cancelling} aria-disabled={sending || progress.cancelling} onClick={()=>void control(progress.paused?"resume":"pause")}>
          {progress.paused ? "이어받기" : "일시정지"}
        </DialogButton>
        <DialogButton className="b grow transferCancel" disabled={progress.cancelling} aria-disabled={sending || progress.cancelling} onClick={()=>!pendingControl.current && confirmCancel((ok,cancel)=><ConfirmModal
          strTitle="다운로드 취소" bDestructiveWarning
          strOKButtonText="다운로드 취소" strCancelButtonText={<span ref={focusCancel}>돌아가기</span>} onOK={ok} onCancel={cancel}>
          <div style={{paddingInline:12,overflowWrap:"anywhere",lineHeight:1.5}}>
            <div style={{padding:10,borderRadius:8,background:"#101d29"}}>
              <strong translate="no">{game?.name || progress.appid || progress.slug}</strong>
              {release && <div translate="no" style={{fontSize:13,color:"#b7cbd9"}}>{release}</div>}
              {progress.received !== undefined && progress.received > 0 && <div style={{color:ORANGE,fontSize:14}}>현재 받은 용량 · {sizeLabel(progress.received)}</div>}
            </div>
            <p style={{fontSize:14,wordBreak:"keep-all"}}>현재 파일의 다운로드 조각을 삭제합니다. 진행 상황을 유지하려면 일시정지를 선택하세요.</p>
          </div>
        </ConfirmModal>,()=>void control("cancel"))}>취소</DialogButton>
      </Focusable>
      {problem && <div className="warn">{problem}</div>}
    </div>}
  </div>;
}

const checkAvailable = callable<[], boolean>('eclipse_available');
export const available = () => readWithin(checkAvailable(), 8000, '이클립스 연결');
type Detail = { id:string; path:string; source?:string; shortcut:boolean; listTop:number; variant:string|null };
// Only navigation belongs to the parent panel. Games, permissions, transfer
// status and installation data must be read again each time the tab opens.
export type EclipseView = {
  owner:number; preferred?:string; search:string; filter:number;
  detail:Detail|null; downloadsExpanded:boolean;
};
type EclipseProps = { preferred?:string; preferredShortcut?:boolean; view?:{current:EclipseView|null} };

function scrollContainer(node:HTMLElement) {
  const doc=node.ownerDocument;
  for(let parent=node.parentElement;parent;parent=parent.parentElement) {
    if (/auto|scroll/.test(doc.defaultView?.getComputedStyle(parent).overflowY ?? "")) return parent;
  }
  return doc.scrollingElement;
}

export function Content(props: EclipseProps) {
  const [enabled, setEnabled] = useState<boolean>();
  const [error, setError] = useState("");
  useEffect(()=>{
    let live=true;
    available().then(ok=>{if(live)setEnabled(ok)}).catch(()=>{if(live)setError("이클립스 연결을 확인하세요.")});
    return ()=>{live=false};
  },[]);
  if (!enabled) return <div className="card hint">{error || (enabled === false
    ? "독립형 Decky Eclipse가 설치되어 있습니다. 기존 설정과 복구 기록을 백업하고 독립형을 제거한 뒤 이 탭을 다시 여세요."
    : "이클립스 확인 중…")}</div>;
  if (!account()) return <div className="card hint">{t("Steam 계정을 확인한 뒤 다시 시도하세요.")}</div>;
  return <EclipseGames {...props}/>;
}

function EclipseGames({preferred,preferredShortcut,view}: EclipseProps) {
  const currentOwner=account();
  const [owner] = useState(currentOwner);
  const status = () => readWithin(fetchStatus(owner), 6000, '이클립스 진행 상태');
  const [saved] = useState(()=>{
    const s=view?.current;
    return owner && s?.owner===owner && s.preferred===preferred ? s : null;
  });
  const [local, setLocal] = useState<Game[]>([]);
  const preferredGame = preferred && local.find(g => g.appid === preferred &&
    (preferredShortcut === undefined || !g.source || g.source === (preferredShortcut ? "shortcut" : "steam")));
  const [detail,setDetail]=useState<Detail|null>(saved?.detail ?? null);
  const selectedId=detail?.id;
  const panel = useRef<HTMLDivElement>(null);
  const previousDetail=useRef(detail);
  function open(id:string, shortcut=false) {
    const row=local.find(g=>g.appid===id);
    if (!row || !panel.current) return;
    const listTop=scrollContainer(panel.current)?.scrollTop ?? 0;
    setDetail({id,path:row.path,source:row.source,shortcut,listTop,variant:null});
  }
  useLayoutEffect(()=>{
    const previous=previousDetail.current;
    previousDetail.current=detail;
    // The outer panel restores focus across tab changes. Only handle
    // transitions between the list and detail inside this mounted tab.
    if (previous?.id===detail?.id) return;
    const root=panel.current;
    if (!root) return;
    let button=root.querySelector<HTMLElement>(".eclipseBack");
    if (previous && !detail) {
      const activeElement=root.ownerDocument.activeElement;
      if (activeElement && activeElement!==root.ownerDocument.body && !root.contains(activeElement)) return;
      const rows=Array.from(root.querySelectorAll<HTMLElement>("[data-eclipse-id]"))
        .filter(n=>n.dataset.eclipseId===previous.id);
      const origin=rows.find(n=>n.hasAttribute("data-preferred")===previous.shortcut) ?? rows[0];
      button=origin?.querySelector("button") ?? root.querySelector<HTMLElement>(".tabs .tab.active");
      const scroller=scrollContainer(root);
      if (origin && scroller) scroller.scrollTop=previous.listTop;
    }
    button?.focus({preventScroll:true});
    button?.scrollIntoView({block:"nearest",behavior:"instant"});
  },[detail]);
  const [search, setSearch] = useState(saved?.search ?? "");
  const [working, setWorking] = useState(true);
  const [pending, setPending] = useState<{owner:number; games:PendingGame[]}>();
  const unavailable = pending?.owner === currentOwner
    ? pending.games.filter(item=>!local.some(g=>g.appid===item.appid)) : [];
  const readPending = async () => {
    if (!owner || owner !== account()) return;
    const games = await readWithin(fetchPendingGames(owner), 8000, "시작 옵션 기록");
    if (panel.current && owner === account()) setPending({owner,games});
  };
  const inFlight = useRef(true);
  // An installer RPC can lose its reply while the status channel is still
  // live. An old terminal record alone never identifies a new request.
  const foreground = useRef<{game:Game; seen:boolean; previous?:string; nextCheck?:number; complete:(p:Progress)=>void}|null>(null);
  const [registration, setRegistration] = useState<""|"unknown"|"checking"|"busy"|"offline">("");
  const registrationTimer = useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  // Reset on receipt, even if React defers a render or the percentage is unchanged.
  function observeFileJob() {
    clearTimeout(registrationTimer.current);
    const op=foreground.current;
    setRegistration("");
    registrationTimer.current=setTimeout(()=>{
      if (op && foreground.current===op) {
        rememberListFocus();
        setRegistration("unknown");
      }
    },8000);
  }
  const setBusy = (value: boolean) => { inFlight.current = value; setWorking(value); };
  const [backendBusy, setBackendBusy] = useState(false);
  const [message, setMessage] = useState('설치된 게임을 불러오는 중…');
  const [starting,setStarting] = useState<string|null>(null);
  const opening = useRef<{appid:string;slug:string;previous?:string;release:()=>void}|null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [downloadsExpanded, setDownloadsExpanded] = useState(saved?.downloadsExpanded ?? false);
  const [ready, setReady] = useState(false);
  const hadActiveWork = useRef(false);
  const lastLaunch = useRef<string | null>(null);
  const busy = working || backendBusy || (ready && !progress);
  const game = local.find(g => g.appid === selectedId && g.path === detail?.path && g.source === detail?.source);
  const jobs = progress?.jobs ?? [];
  const own = jobs.find(j=>j.appid===game?.appid);
  const transfer = own && active(own) ? own :
    progress && progress.appid===game?.appid && active(progress) ? progress : undefined;
  const requested = starting===selectedId ? opening.current?.slug :
    foreground.current?.game.appid===selectedId ? foreground.current?.game.mod_slug : undefined;
  const slug = transfer?.slug ?? requested ?? detail?.variant;
  const variant = slug && !game?.installed ?
    game?.variants?.find(v => v.appid===game.appid && v.mod_slug===slug) : undefined;
  const selected = variant ?? game;
  const priority = owner === currentOwner ? selected?.mod_slug ?? null : null;
  useEffect(()=>{
    // A selection change should not wait for the next library refresh or start a new scan.
    void prioritize(priority).catch(()=>{});
  },[priority]);
  const waitForExit = useRestoreBlocked(selected?.installed ? selected.appid : undefined);
  const [filter, setFilter] = useState(saved?.filter ?? 0);
  useLayoutEffect(()=>{
    // The Steam account can change while the initial game list is pending.
    if (owner!==currentOwner) {
      if (view) view.current=null;
      return;
    }
    if (view) view.current = owner ? {owner,preferred,search,filter,detail,downloadsExpanded} : null;
  },[view,owner,currentOwner,preferred,search,filter,detail,downloadsExpanded]);
  useLayoutEffect(()=>{
    if (!ready || !detail || owner!==currentOwner) return;
    if (!game) setDetail(null);
    // Keep the release selected when a paused or active job finishes after re-entry.
    else if (detail.variant !== (variant?.mod_slug ?? null))
      setDetail({...detail,variant:variant?.mod_slug ?? null});
  },[ready,detail,game,variant,owner,currentOwner]);
  const query = gameSearchText(search);
  const matches = query ? local.filter(g => gameSearchText(g.name).includes(query) || String(g.appid).includes(query)) : local;
  const displayed = matches.filter(filters[filter].match);
  const mismatches = displayed.filter(g => listed(g) && g.build_mismatch).length;

  // Polls may remove the focused toggle (two jobs becoming one), a finished
  // task's buttons or a game row. Respect focus moved to search or a modal.
  const beforePoll = useRef<HTMLElement|null>(null);
  function rememberListFocus() {
    const root=panel.current;
    const focused=root?.ownerDocument.activeElement;
    beforePoll.current=root && focused && root.contains(focused) ?
      focused.closest<HTMLElement>(".eclipseRecheck,.transferToggle,.transferDetails button,[data-eclipse-id] button") : null;
  }
  useLayoutEffect(()=>{
    const root=panel.current;
    const previous=beforePoll.current;
    beforePoll.current=null;
    if (selectedId || !root || !previous || (previous.isConnected && !previous.matches(':disabled'))) return;
    const doc=root.ownerDocument;
    if (doc.activeElement!==doc.body && doc.activeElement!==previous) return;
    const fallback=root.querySelector<HTMLElement>(".eclipseRecheck,.transferControl:not(:disabled),.transferToggle") ??
      root.querySelector<HTMLElement>(".eclipseBack,.tabs .tab.active");
    fallback?.focus();
    fallback?.scrollIntoView({block:"nearest"});
  },[progress,ready,selectedId,game,registration]);

  // A slow background RPC must not replace a newer action result.
  const statusRevision = useRef(0);
  const showDownloads = (p: Progress) => {
    rememberListFocus();
    const request=opening.current;
    // A failed or cancelled job may already be terminal at the first poll.
    // Ignore stale records from an earlier attempt and every other game.
    const job=request && p.jobs?.find(j=>j.appid===request.appid && j.slug===request.slug);
    if (request && (p.cached?.includes(request.slug) ||
        (job && (active(job) || (["error","cancelled","done"].includes(job.phase) && jobState(job)!==request.previous))))) {
      request.release();
      opening.current=null;
      setStarting(null);
    }
  };
  const showStatus = (p: Progress) => {
    statusRevision.current++;
    showDownloads(p);
    setProgress(p); setBackendBusy(filesBusy(p));
    hadActiveWork.current = filesBusy(p);
    lastLaunch.current = p.phase === 'launch' ? p.appid : null;
  };
  // Keep a confirmed install/restore result even if one read times out.
  const readBack = async () => {
    const [list, state] = await Promise.allSettled([games(owner), status()]);
    if (!panel.current) return;
    if (list.status === "fulfilled") setLocal(list.value);
    if (state.status === "fulfilled") showStatus(state.value);
    if (list.status === "rejected") throw list.reason;
    if (state.status === "rejected") throw state.reason;
  };

  useEffect(() => {
    let live = true;
    let polling = false;
    let initial = true;
    let checkPending = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const resume = async (g: Game[], p: Progress) => {
      if (filesBusy(p)) return;
      const pending = g.filter(item => item.launch_pending || (p.phase === 'launch' && p.appid === item.appid));
      if (!pending.length) return;
      let error: string | undefined;
      for (const item of pending) {
        if (!live || !owner || owner !== account()) break;
        if (item.restore_pending && restoreBlocked(item.appid)) continue;
        try { await syncLaunch(item.appid, !!item.blocked_reason, () => live && owner === account(), item.source); }
        catch (e) { error = String(e); }
      }
      if (live) await readBack();
      return error;
    };
    // Retry only the initial reads. A failed Steam write or a lost acknowledgement
    // must never restart an installation or a launch-option transaction.
    const initialState = async () => {
      for (let delay = 1000; live; delay = Math.min(8000, delay * 2)) {
        let error = "게임 목록을 읽지 못했습니다. 자동으로 다시 확인합니다.";
        const first = status().catch(() => null);
        try {
          const g = await games(owner);
          if (!live) return;
          setLocal(g); setReady(true); setMessage("이클립스 작업 상태를 확인하는 중…");
          const p = await first;
          if (!live) return;
          if (p) {
            showStatus(p); setMessage("");
            if (filesBusy(p)) return;
            error = "시작 옵션 기록을 읽지 못했습니다. 자동으로 다시 확인합니다.";
            await readPending();
            if (!live) return;
            checkPending = false;
            return {g, p};
          }
          error = "작업 상태 확인이 늦어지고 있습니다. 자동으로 다시 확인합니다.";
        } catch {
          if (!live) return;
        }
        setMessage(error);
        await new Promise<void>(resolve => { retry = setTimeout(resolve, delay); });
      }
    };
    const load = async () => {
      initial = true;
      setBusy(true);
      try {
        const state = await initialState();
        if (!state || !live) return;
        const error = await resume(state.g, state.p);
        if (!live) return;
        if (error) setMessage(error);
        const current = await readWithin(catalog(false), 15000, "이클립스 목록");
        if (!live) return;
        if (current.needs_refresh) {
          if (!error) setMessage('최신 배포 목록과 설치 규칙을 확인하는 중…');
          const c = await refreshCatalog();
          const updated = await games(owner);
          if (live) { setLocal(updated); setMessage(error || c.error || ''); }
        } else if (!error && current.error) setMessage(current.error);
      } catch (e) { if (live) setMessage(String(e)); }
      finally { initial = false; if (live) setBusy(false); }
    };
    void load();
    const timer = setInterval(async () => {
      if (initial || polling || (inFlight.current && !foreground.current)) return;
      polling = true;
      try {
        const revision = statusRevision.current;
        const p = await status();
        if (!live || revision !== statusRevision.current) return;
        if (inFlight.current) {
          // The install RPC includes the download. Show its live controls
          // without starting another installer or resuming launch options.
          const operation=foreground.current;
          // Other games' downloads stay controllable while this install is
          // unconfirmed. They cannot acknowledge or prolong the install.
          if (operation && (p.appid!==operation.game.appid || !active(p))) {
            showDownloads(p);
            setProgress(old=>old && {...old,jobs:p.jobs,cached:p.cached,verifying:p.verifying,verification_waiting:p.verification_waiting});
          }
          if (operation && p.appid===operation.game.appid) {
            if (active(p)) {
              observeFileJob();
              operation.seen=true;
              showStatus(p);
            } else if (p.phase==="error" || p.phase==="cancelled") {
              // Preflight may fail before a single active poll. A repeated
              // poll of the previous attempt is not a new failure.
              if (operation.seen || jobState(p)!==operation.previous) operation.complete(p);
            } else if (operation.seen && (p.phase==="done" || p.phase==="launch")) {
              operation.complete(p);
            } else if ((p.phase==="done" || p.phase==="launch") && (operation.nextCheck??0)<=Date.now()) {
              // Cached installs may finish between polls. Require a changed
              // installation record for the same game before trusting that
              // result; status may still describe an earlier operation.
              const before=operation.game;
              const after=(await games(owner)).find(g=>g.appid===before.appid && g.path===before.path);
              if (!live || foreground.current!==operation || revision!==statusRevision.current) return;
              operation.nextCheck=Date.now()+3000;
              if (after && (after.installed!==before.installed ||
                  (!!after.launch_pending && !before.launch_pending))) operation.complete(p);
            }
          }
          return;
        }
        if (checkPending && !filesBusy(p)) {
          await load();
          return;
        }
        const finished = hadActiveWork.current && !filesBusy(p);
        const startedLaunch = !p.file_busy && p.phase === 'launch' && p.appid !== lastLaunch.current;
        showStatus(p);
        if (!inFlight.current && (finished || startedLaunch)) {
          setBusy(true);
          try {
            const g = await games(owner);
            if (!live) return;
            setLocal(g);
            await readPending();
            if (live && hasLaunch(p, g)) {
              const error = await resume(g, p);
              if (live && error) setMessage(error);
            }
          } catch (e) {
            hadActiveWork.current = true;
            if (live) setMessage(String(e));
          } finally { if (live) setBusy(false); }
        }
      } catch { /* Reconnect on the next poll. */ }
      finally { polling = false; }
    }, 500);
    return () => {
      live = false;
      clearInterval(timer);
      clearTimeout(retry);
      clearTimeout(registrationTimer.current);
      opening.current?.release();
      opening.current=null;
    };
  }, []);

  const refreshFocus = useRef<{button:HTMLElement;owner:number}|null>(null);
  useLayoutEffect(()=>{
    const saved=refreshFocus.current;
    if (!saved) return;
    const doc=saved.button.ownerDocument;
    if (!working) {
      refreshFocus.current=null;
      if (saved.owner===account() && saved.button.isConnected && !saved.button.matches(":disabled")
          && doc.activeElement===doc.body) {
        saved.button.focus({preventScroll:true});
        saved.button.scrollIntoView({block:"nearest"});
      }
      return;
    }
    const cancel=()=>{refreshFocus.current=null;};
    const events=["focusin","pointerdown","wheel","keydown","vgp_ondirection","vgp_onbuttondown"];
    for (const event of events) doc.addEventListener(event,cancel,true);
    return ()=>{for (const event of events) doc.removeEventListener(event,cancel,true);};
  },[working]);
  const refresh = async () => {
    if (inFlight.current || busy) return;
    const button=panel.current?.querySelector<HTMLElement>(".eclipseRefresh");
    refreshFocus.current=button && button.ownerDocument.activeElement===button ? {button,owner:account()} : null;
    statusRevision.current++;
    setBusy(true); setMessage('게임 및 배포 목록을 새로고침하는 중…');
    try {
      const c = await refreshCatalog();
      const updated = await games(owner);
      setLocal(updated); setReady(true);
      await readPending();
      setMessage(c.error || '게임, 배포 목록 및 설치 규칙을 갱신했습니다.');
    } catch (e) { setMessage(String(e)); }
    finally { setBusy(false); }
  };

  const activeSelection = useRef<Game | undefined>(undefined);
  useLayoutEffect(() => {
    activeSelection.current = selected;
    return () => { activeSelection.current = undefined; };
  }, [selected, currentOwner]);
  const checkRegistration = async () => {
    const op = foreground.current;
    if (!op || !registration || registration==="checking") return;
    const revision = statusRevision.current;
    setRegistration("checking");
    try {
      const p = await status();
      if (foreground.current!==op || revision!==statusRevision.current) return;
      if (filesBusy(p)) {
        setRegistration("busy");
      } else if (p.file_busy===false) {
        // Drop the unconfirmed wait only. The normal final read refreshes the
        // journal without replaying the file operation or writing Steam options.
        op.complete({phase:"idle", appid:op.game.appid, percent:0,
          message:"진행 중인 파일 작업이 없습니다. 설치 상태를 확인하세요."});
      } else setRegistration("offline");
    } catch {
      if (foreground.current===op && revision===statusRevision.current) setRegistration("offline");
    } finally {
      // A concurrent download can invalidate this read without resolving the install.
      if (foreground.current===op && revision!==statusRevision.current)
        setRegistration(state=>state==="checking" ? "unknown" : state);
    }
  };
  const run = async (game: Game, action?: (sent:()=>void) => Promise<Result>, restoring = false) => {
    if (inFlight.current || busy) return;
    if (!owner || owner!==account()) { setMessage("Steam 계정이 변경되었습니다."); return; }
    setBusy(true); setMessage('작업을 시작합니다…');
    statusRevision.current++;
    const caller=account();
    try {
      if (restoring) {
        const fresh = (await games(owner)).find(g=>g.appid===game.appid);
        if (!fresh?.installed || activeSelection.current!==game || fresh.path!==game.path || fresh.source!==game.source ||
            fresh.build!==game.build || fresh.journal_revision!==game.journal_revision ||
            fresh.mod_slug!==game.mod_slug || fresh.mod_version!==game.mod_version ||
            fresh.launch_pending!==game.launch_pending || fresh.restore_pending!==game.restore_pending)
          throw Error("선택한 게임이나 설치 상태가 바뀌었습니다. 다시 확인하세요.");
        if (restoreBlocked(game.appid) || caller!==account())
          throw Error("Steam 계정과 게임 종료 상태를 다시 확인하세요.");
        if (game.launch_required || game.launch_pending) optionGame(game.appid, game.source);
      }
      let finish!: (p:Progress)=>void;
      const terminal = new Promise<Progress>(resolve=>{ finish=resolve; });
      const sent = () => {
        foreground.current={game, seen:false, previous:jobState(progress ?? undefined), complete:finish};
        observeFileJob();
        setProgress(p=>({ jobs:p?.jobs?.filter(j=>j.appid!==game.appid), cached:p?.cached, verifying:p?.verifying, verification_waiting:p?.verification_waiting, phase: 'prepare', message: '작업 준비 중', percent: 0, appid: game.appid }));
      };
      let result: Result | Progress;
      try {
        result = action ? await Promise.race([action(sent),terminal]) : {ok:true};
      } finally {
        clearTimeout(registrationTimer.current);
        foreground.current=null;
        rememberListFocus();
        setRegistration("");
      }
      if (caller!==account()) throw Error("Steam 계정이 변경되었습니다.");
      // File operations are never resent. Only a pending launch transaction
      // needs the same account- and task-checked follow-up as a normal reply.
      if ("phase" in result && result.phase!=="launch") {
        setMessage(result.message);
      } else if ("ok" in result && !result.ok) {
        setMessage(result.error || '작업에 실패했습니다.');
      } else {
        if (restoring && restoreBlocked(game.appid)) throw Error("게임 종료 후 복구 가능");
        await syncLaunch(game.appid, restoring || !!game.blocked_reason, undefined, game.source);
        setMessage('작업이 완료되었습니다.');
      }
    } catch (e) { setMessage(String(e)); }
    finally {
      statusRevision.current++;
      // The file transaction can finish before the first poll, even if Steam options fail.
      try {
        await readBack();
      } catch (e) { hadActiveWork.current = true; setMessage(String(e)); }
      setBusy(false);
    }
  };

  const downloading = !!transfer;
  const removeDownload = async (g:Game, revision:string) => {
    if (!g.mod_slug || selected!==activeSelection.current || !owner || owner!==account() ||
        inFlight.current || opening.current || downloading || backendBusy || starting) return;
    statusRevision.current++;
    setBusy(true);
    setStarting(g.appid);
    setMessage("다운로드 파일 삭제 중…");
    let result:Result|undefined;
    try {
      result=await readWithin(deleteFiles(g.mod_slug,g.appid,revision,owner),15000,"이클립스");
    } catch { /* A lost reply is not permission to repeat the deletion. */ }
    try {
      showStatus(await status());
    } catch {
      setProgress(p=>p && {...p,cached:p.cached?.filter(slug=>slug!==g.mod_slug)});
    } finally {
      setStarting(null);
      setBusy(false);
      setMessage(selected!==activeSelection.current || owner!==account() ? "" : result?.ok ? "다운로드 파일을 삭제했습니다."
        : result?.error || "다운로드 파일 삭제 결과를 확인하지 못했습니다. 파일 목록을 다시 확인하세요.");
    }
  };
  const verifying = (g:Game) => !!g.mod_slug && !!progress?.verifying?.includes(g.mod_slug);
  const queued = (g:Game) => !!g.mod_slug && !!progress?.verification_waiting?.includes(g.mod_slug);
  const checkingFile = !!selected && !selected.installed && verifying(selected);
  useGameActionFocus(panel, selected?.appid, currentOwner,
    downloading || checkingFile || (!!selected && (starting===selected.appid || foreground.current?.game.appid===selected.appid)));
  const cached = !!selected?.mod_slug && progress?.cached?.includes(selected.mod_slug);
  const transfers = jobs.filter(active);
  // Reserve the slot until the file job is resolved, but never count its
  // stale snapshot as a live download on the list or the tab.
  const full = transfers.length + Number(progress?.phase==="download") >= 3;
  if (!registration && progress?.phase==="download") transfers.push(progress);
  useEffect(()=>{
    if (owner===account()) transferListeners.forEach(update=>update(transfers.length));
  },[owner,transfers.length]);
  const paused = transfers.filter(job=>job.paused && !job.cancelling).length;
  const multiple = transfers.length > 1;
  const folded = !selected && multiple && !downloadsExpanded;
  const transfersReady=progress!==null;
  useEffect(() => {
    if (transfersReady && !multiple) setDownloadsExpanded(false);
  }, [multiple,transfersReady]);
  function transferBadge(id: string) {
    const job = transfers.find(t=>t.appid===id);
    if (!job) return null;
    const label=job.cancelling ? "취소 중" : job.paused ? "일시정지됨" :
      job.phase==="verify" ? "검증 중" : "다운로드 중";
    return <span className="tag stateTag" style={{color:transferTone(job)}}><Icon name={job.paused || job.cancelling ? "clock" : "get"} size={13}/>{label}</span>;
  }
  function cachedBadge(game: Game, variant = false) {
    if (game.installed) return null;
    const variants = (!variant && game.variants?.length ? game.variants : [game]).filter(listed);
    const cached = variants.filter(v=>v.mod_slug && progress?.cached?.includes(v.mod_slug));
    if (!cached.length) {
      const pending = variants.filter(verifying);
      if (!pending.length) return null;
      return <span className="tag stateTag"><Icon name="clock" size={13}/>{pending.every(queued) ? "검증 대기" : "검증 중"}</span>;
    }
    return <span className="tag stateTag" style={{color:GREEN}}>
      <Icon name="check" size={13}/><span>
        {!variant && !!game.variants?.length && <span translate="no">{cached.map(v=>v.mod_version || v.mod_title || v.mod_slug).join(", ")} · </span>}
        다운로드 완료
      </span>
    </span>;
  }
  const startDownload = async (g:Game) => {
    if (!progress || verifying(g) || (inFlight.current && !foreground.current) || !owner || owner!==account() ||
        !g.mod_slug || !g.can_install || g.installed || g.blocked_reason || opening.current ||
        foreground.current?.game.appid===g.appid || starting || downloading || full) return;
    // Never replay the write. An acknowledgement can come from status()
    // before the start RPC, or the RPC may be lost altogether.
    let release!:()=>void;
    const observed = new Promise<undefined>(resolve=>{release=()=>resolve(undefined);});
    const request={appid:g.appid,slug:g.mod_slug,previous:jobState(own?.slug===g.mod_slug ? own : undefined),release};
    opening.current=request;
    statusRevision.current++;
    setStarting(g.appid);
    setMessage("");
    const timer=setTimeout(release,8000);
    try {
      const result=await Promise.race([downloadOnly(g.mod_slug,g.appid,owner),observed]);
      if (opening.current!==request) return;
      if (result && !result.ok) setMessage(result.error || "다운로드를 시작하지 못했습니다.");
      const revision = statusRevision.current;
      const latest = await status();
      if (opening.current!==request) return;
      if (revision === statusRevision.current && !inFlight.current) showStatus(latest);
      if (!result && opening.current===request) setMessage("연결을 확인하고 다시 시도하세요.");
    } catch (e) {
      if (opening.current===request) setMessage(String(e));
    } finally {
      clearTimeout(timer);
      if (opening.current===request) { opening.current=null; setStarting(null); }
    }
  };
  const showProgress = progress && progress.phase !== 'idle' &&
    (!selected || progress.appid === selected.appid);
  const progressGame = showProgress ? local.find(g => g.appid === progress.appid) : undefined;
  const progressTitle = progressGame?.name;
  const visibleDownloads = folded ? [] : transfers.filter(j=>j.phase==="download" && j.token && !j.cancelling &&
    (!selected || j.appid===selected.appid));
  const confirmInstall=useConfirmation(!busy && !checkingFile && !downloading && !starting && (cached || !full) ? selected ?? null : null);
  const confirmRestore=useConfirmation(!busy && !downloading && !waitForExit && selected?.installed && owner===currentOwner ? selected : null);
  const requestRestore = (g: Game) => confirmRestore((ok,cancel)=>
    <ConfirmModal strTitle="이클립스 복구" bDestructiveWarning
      strOKButtonText="복구 실행" strCancelButtonText={<span ref={focusCancel}>취소</span>} onOK={ok} onCancel={cancel}>
      <div style={{overflowWrap:"anywhere", lineHeight:1.5}}>
        <strong translate="no">{g.name}</strong>
        <div translate="no">{[g.mod_title || g.mod_slug,g.mod_version].filter(Boolean).join(" · ")}</div>
        <div>{g.restore_pending ? "시작 옵션 복구 재시도" : "모드 파일 및 관련 시작 옵션을 백업에서 복구합니다."}</div>
      </div>
    </ConfirmModal>,()=>void run(g, g.restore_pending ? undefined : sent => {
      sent();
      return restore(g.appid,g.journal_revision);
    }, true));
  const requestInstall = (game: Game) => {
    if (busy || verifying(game) || inFlight.current || opening.current || downloading || (!cached && full) ||
      game.blocked_reason || !game.can_install || game.installed || !game.mod_slug) return;
    const install = (confirmed: boolean) => run(game, async sent => {
      const before = game.launch_required ? await currentLaunchOptions(game.appid, game.source) : null;
      if (owner!==account()) throw Error("Steam 계정이 바뀌었습니다. 다시 확인하세요.");
      if(before!==null && game.launch_spec) eclipseChange(game.appid,before,game.launch_spec,false,[before]);
      sent();
      return apply(game.mod_slug!, game.appid, before, confirmed,owner,game.build,game.path);
    });
    if (!game.build_mismatch) { void install(false); return; }
    confirmInstall((ok,cancel)=><ConfirmModal
      strTitle="빌드 다름"
      strDescription={<div>
        <div>설치된 게임 버전과 모드 지원 버전이 다릅니다. 설치하시겠습니까?</div>
        <div style={{ marginTop: 12, fontSize: 14, overflowWrap: "anywhere" }}>
          설치된 Steam 빌드: <span translate="no">{game.build}</span><br />
          모드 지원 버전: <span translate="no">{game.mod_version}</span>
        </div>
      </div>}
      strOKButtonText="예" strCancelButtonText="아니오"
      onOK={ok} onCancel={cancel}
    />,()=>void install(true));
  };
  const transferHeading = <>
      <span className="grow">다운로드 작업 {transfers.length}/3</span>
      {paused > 0 && <span className="tag" style={{color:ORANGE}}>{`일시정지 ${paused}개`}</span>}
  </>;
  const work = <>
    {!selected && transfers.length > 0 && (multiple ?
      <DialogButton className="b transferToggle" aria-expanded={downloadsExpanded}
        onClick={()=>setDownloadsExpanded(value=>!value)}>
        <Icon name="get" size={16}/>{transferHeading}<Icon name="down" size={16}/>
      </DialogButton> :
      <div className="h heading">{transferHeading}</div>)}
    {jobs.filter(j=>selected ? j.appid===selected.appid && j.phase!=="done" && (active(j) || j.slug===selected.mod_slug) : active(j) || j.phase==="error").map(j=>{
      const target = local.find(g=>g.appid===j.appid);
      const title = target?.name || j.appid || "—";
      if (!selected && j.phase === "error") return <div key={j.appid} className="warn" style={{color:RED,overflowWrap:"anywhere"}} role="status">
        <strong translate="no">{title}</strong> · {j.message || "작업에 실패했습니다."}
      </div>;
      return <div key={j.appid} className="stack">
        {!selected && !folded && <strong className="transferTitle" translate="no">{title}</strong>}
        <WorkProgress key={j.token ?? j.phase} owner={owner} progress={j} game={target} compactTitle={folded ? title : undefined}/>
      </div>;
    })}
    {showProgress && (
    <div style={{width: '100%', minWidth: 0}}>
      {!selected && (registration || !folded || progress.phase!=="download") && <div style={{fontSize: 13, marginBottom: 5, overflowWrap: 'anywhere'}}>
        {progressTitle ? <span translate="no">{progressTitle}</span> : '게임 작업'}
      </div>}
      {registration ? <div className="card stack">
        <div className="hint warntext" role="status">{registration==="offline" ? "연결을 확인하고 다시 시도하세요."
          : registration==="busy" ? "파일 작업이 진행 중입니다. 완료될 때까지 기다려 주세요."
          : "작업 등록을 확인하지 못했습니다. 요청을 다시 보내지 않고 상태만 확인합니다."}</div>
        <DialogButton className="b eclipseRecheck" aria-disabled={registration==="checking"} onClick={()=>void checkRegistration()}>
          <Icon name="refresh"/>{registration==="checking" ? "확인 중…" : "작업 상태 다시 확인"}
        </DialogButton>
      </div> : <WorkProgress key={progress.token ?? progress.phase} owner={owner} progress={progress} game={progressGame}
        compactTitle={folded && progress.phase==="download" ? progressTitle || progress.appid || "—" : undefined} />}
    </div>
  )}
    {visibleDownloads.length>0 && <div className="hint transferHint">
      {visibleDownloads.some(j=>!j.paused) && <div>재시작하면 진행 중이던 다운로드만 자동 재개합니다.</div>}
      {visibleDownloads.some(j=>j.paused) && <div>일시정지한 파일은 재시작 후 같은 배포본에서 모드 다운로드를 선택하세요.</div>}
    </div>}
  </>;
  const notice = message && !registration && !(showProgress && (message === progress.message ||
    (progress.phase === 'done' && message === '작업이 완료되었습니다.'))) &&
    (!showProgress || !backendBusy || folded) &&
      <div role="status" style={{fontSize: 13, lineHeight: 1.5, overflowWrap: 'anywhere'}}>{message}</div>;
  if (owner !== currentOwner) return <div className="card hint">{t("Steam 계정을 확인한 뒤 다시 시도하세요.")}</div>;
  return <Focusable ref={panel} className="eclipse-qam" flow-children="vertical" onCancel={detail ? e=>{
    if(e.defaultPrevented)return;
    e.preventDefault();e.stopPropagation();setDetail(null);
  }:undefined}>
    <style>{css}</style>
    {!ready && working ? <div className="hint" role="status" data-eclipse-loading="true">{message}</div> :
    selected ? <div className="stack">
      <div className="spread">
        <DialogButton className="b flat eclipseBack" style={{width:'auto'}} onClick={() => setDetail(null)}>← 설치된 게임 목록</DialogButton>
        <span className="muted">게임 설정</span>
      </div>
      <div className="card main" style={{fontSize:13, overflowWrap:"anywhere"}}>
        <div className="h eclipseGameTitle">
          <span className="tile"><Icon name="pad" size={21}/></span>
          <div className="grow">
            <div className="gname" translate="no">{selected.name}</div>
            <span className="detail">{selected.source === "shortcut" ? "비 Steam" : "Steam"} · {selected.appid}</span>
          </div>
        </div>
        <div style={{display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', margin: '8px 0', paddingBottom: 9, borderBottom: '1px solid #ffffff21'}}>
          <SupportBadge game={selected} />
          <span style={{color: selected.launch_pending ? ORANGE : selected.installed ? GREEN : '#afc4d6'}}>
            {selected.restore_pending ? '시작 옵션 복구 대기' : selected.launch_pending ? '시작 옵션 미완료' : selected.installed ? '적용됨' : '미적용'}
          </span>
        </div>
        <Info label={selected.source === 'shortcut' ? '등록 방식' : 'Steam 빌드'}
          value={selected.source === 'shortcut' ? '비 Steam 바로가기' : selected.build || '확인 불가'} />
        {selected.mod_version && <Info label="모드 지원 버전" value={<span translate="no">{selected.mod_version}</span>} />}
        {!!selected.download_size && <Info label="다운로드" value={sizeLabel(selected.download_size)} />}
        {selected.can_install && !selected.installed && !selected.blocked_reason && selected.mod_slug &&
          !downloading && !checkingFile && !working && starting !== selected.appid && owner === currentOwner &&
          <InstallSpace key={selected.mod_slug} game={selected} owner={owner}
            jobs={JSON.stringify([cached,backendBusy,transfers.map(j=>j.appid)])} />}
        {(!selected.can_install || selected.build_mismatch || selected.blocked_reason) &&
          <div style={{color: selected.blocked_reason ? RED : ORANGE, marginTop: 8}}>
            {selected.blocked_reason || selected.support_reason}
          </div>}
      </div>
      {work}
      {notice}
      {selected.launch_required && !selected.installed && <div className="hint">조합·옵티 탭의 시작 옵션을 유지하고 이클립스에 필요한 설정을 병합합니다.</div>}
      {!selected.installed && !!game?.variants?.length && <>
        <div style={{fontSize: 13}}>설치할 배포본 선택</div>
        {game.variants.map(v => <DialogButton key={v.mod_slug} className={selected.mod_slug === v.mod_slug ? 'b variantChoice active' : 'b variantChoice'}
          disabled={downloading || starting === selected.appid}
          aria-pressed={selected.mod_slug === v.mod_slug}
          onClick={() => {
            if (selected.mod_slug!==v.mod_slug)
              setDetail(current=>current?.id===v.appid ? {...current,variant:v.mod_slug} : current);
          }}>
          <span className="variantName" translate="no">{selected.mod_slug === v.mod_slug ? '✓ ' : ''}{v.mod_version || v.mod_title}</span>
          {v.verification_pending || v.blocked_reason ? <SupportBadge game={v}/> : cachedBadge(v,true)}
        </DialogButton>)}
      </>}
      <div style={{fontSize: 13, lineHeight: 1.5, overflowWrap: 'anywhere'}}>
        {selected.notes?.map(note => <div key={note} style={{marginBottom: 6, color: '#d6e3ed'}}>{note}</div>)}
        {waitForExit ? <strong role="status" className="warntext">게임 종료 후 복구 가능</strong>
          : (selected.can_install || selected.installed) && <strong>설치·복구 전 게임을 완전히 종료하세요.</strong>}
      </div>
      {!selected.installed && selected.can_install && !selected.blocked_reason && !cached && !checkingFile && <>
        <DialogButton className="b primary download eclipseDownload" disabled={!progress || (working && !foreground.current) || owner!==currentOwner || !!starting || downloading || full} onClick={()=>void startDownload(selected)}>
          <Icon name="get" />{downloading && !(registration && showProgress) ? "다운로드 진행 중" : starting===selected.appid ? "준비 중…" : "모드 다운로드"}
        </DialogButton>
        <div className="hint">{transfers.length>=3 ? "다운로드 3개가 진행 중입니다. 하나가 끝나면 추가할 수 있습니다." : "최대 3개 게임의 모드를 동시에 받을 수 있습니다. 다운로드만 하면 게임 파일은 바뀌지 않습니다."}</div>
      </>}
      {cached && !selected.installed && !downloading && <div className="hint" style={{color:GREEN}}>다운로드 완료 · 설치 전 파일을 다시 검증합니다.</div>}
      {((backendBusy && !showProgress) || (starting && starting !== selected.appid && !selected.installed)) &&
        <div className="hint" role="status" style={{color:ORANGE}}>다른 작업이 진행 중입니다.</div>}
      <DialogButton className={selected.installed ? "b eclipseInstall" : "b primary eclipseInstall"} disabled={busy || checkingFile || downloading || (!cached && full) || !!starting || !!selected.blocked_reason || !selected.can_install || selected.installed}
        onClick={() => requestInstall(selected)}>
        {selected.installed ? <><Icon name="check" /> 설치됨</> : selected.pending_reason ?
          <span role="status">{releaseWait(selected)}</span> : checkingFile ?
          <span role="status">{queued(selected) ? "다운로드 파일 검증 대기" : "다운로드 파일 검증 중…"}</span> :
          <><Icon name="get" /> {cached ? "모드 설치" : "모드 다운로드 및 설치"}</>}
      </DialogButton>
      <DialogButton className="b red eclipseRestore" disabled={busy || downloading || waitForExit || !selected.installed}
        onClick={() => requestRestore(selected)}> <Icon name="restore" /> {selected.restore_pending ? "시작 옵션 복구 재시도" : "원상 복구"}</DialogButton>
      {selected.launch_pending && !selected.restore_pending && <DialogButton className="b eclipseRestore" disabled={busy}
        onClick={() => run(selected)}>
        시작 옵션 설정 다시 시도
      </DialogButton>}
      {!busy && !downloading && !starting && owner===currentOwner && !!owner &&
        (selected.installed && selected.variants?.length ? selected.variants : [selected]).map(v=>v.mod_slug && !verifying(v) &&
          <SavedFiles owner={owner} key={JSON.stringify([v.mod_slug,progress?.cached?.includes(v.mod_slug),transfers.map(j=>j.appid)])}
            game={v} remove={removeDownload}/> )}
    </div> : <div className="stack">
      {!query && preferredGame && <div data-eclipse-id={preferredGame.appid} data-preferred="true">
        <DialogButton className="b game" onClick={()=>open(preferredGame.appid,true)}>
          <span className="tile"><Icon name="pad" size={21}/></span>
          <span className="grow"><span className="gname" translate="no">{preferredGame.name}</span>
          <span className="detail">조합에서 선택한 게임 · 모드 설정</span></span><Icon name="right"/>
        </DialogButton></div>}
      {work}
      {notice}
      <Focusable flow-children="horizontal" className="h tabs">
        {filters.map(({label, match}, index) => <DialogButton key={label}
          className={'b tab ' + (index === filter ? 'active' : 'flat')}
          aria-pressed={index === filter} onClick={() => setFilter(index)}>
          <Icon name={(['pad','check','box'] as const)[index]} size={15} />
          {label} <span className="count">{matches.filter(match).length}</span>
        </DialogButton>)}
      </Focusable>
      <div className="card main spread">
        <div className="h heading"><Icon name="mark" />{query ? "검색 결과 " : ""}{`${displayed.length}개 게임`}</div>
        <span className="tag" style={{color: mismatches ? ORANGE : undefined}}>빌드 다름 {mismatches}개</span>
      </div>
      {!!unavailable.length && <div className="card stack pendingDrives" role="status">
        <div className="spread warntext"><strong>시작 옵션 미완료</strong><strong>{unavailable.length}</strong></div>
        <div className="hint">게임 저장 장치를 다시 연결하고 목록을 새로고침하세요.</div>
        {unavailable.map(item=><div key={item.appid} style={{overflowWrap:"anywhere"}}>
          {item.title && <strong translate="no">{item.title}</strong>}
          <div className="h" style={{flexWrap:"wrap"}}>
            <span className="tag" translate="no">Steam · {item.appid}</span>
            <span className="detail">{item.restore ? "복구 대기" : "설정 대기"}</span>
          </div>
        </div>)}
      </div>}
      <DialogButton className="b primary eclipseRefresh" disabled={busy} onClick={refresh}>
        <Icon name="refresh" /> 게임 및 배포 목록 새로고침
      </DialogButton>
      <OldDownloads key={owner} disabled={busy || jobs.some(active) || !!starting || !ready || !owner || owner!==currentOwner} />
      <TextField aria-label="설치된 게임 검색" placeholder="게임 이름 또는 App ID" value={search}
        onChange={e => setSearch(e.target.value)} />
      {displayed.map(game => <div key={game.appid} data-eclipse-id={game.appid}><DialogButton className="b game"
        onClick={() => open(game.appid)}>
        <span className="pos"><Icon name={game.installed ? 'check' : 'pad'} size={19} /></span>
        <div className="grow">
          <div translate="no" className="name">{game.name}</div>
          <div className="meta">
            <SupportBadge game={game} />
            {transferBadge(game.appid) ?? cachedBadge(game) ?? (game.launch_pending ? <span className="tag stateTag" style={{color:ORANGE}}><Icon name="warn" size={13}/>{game.restore_pending ? "시작 옵션 복구 대기" : "시작 옵션 미완료"}</span>
              : game.installed ? <span className="tag stateTag" style={{color:GREEN}}><Icon name="check" size={13}/>적용됨</span>
              : !!game.variants?.length ? <span className="muted">배포본 {game.variants.length}개</span> : null)}
          </div>
        </div>
        <Icon name="right" size={15} />
      </DialogButton></div>)}
      {ready && !displayed.length && <div style={{ fontSize: 13 }}>
        {!local.length ? '설치된 Steam 게임을 찾지 못했습니다.' : query ? '검색 결과가 없습니다.' : '이 항목에 해당하는 게임이 없습니다.'}
      </div>}
    </div>}
  </Focusable>;
}
