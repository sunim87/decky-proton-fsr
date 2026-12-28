import { readWithin } from "../readDeadline";
import { gameSearchText } from "../opti/gameSearch";
import { Icon, css } from './EclipseTheme';
import { callable } from '@decky/api';
import { DialogButton, Focusable, ConfirmModal, showModal, TextField } from '@decky/ui';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import {account} from "../steam";
import {eclipseChange,type Recipe} from "../layers";
import { currentLaunchOptions, launchTask, syncLaunch } from './launch';

type Game = {
  appid: string; name: string; build: string; path: string; installed: boolean;
  mod_available: boolean; mod_slug: string | null; mod_title: string | null;
  mod_version: string | null; can_install: boolean; support_reason: string;
  verification_pending?: boolean; blocked_reason?: string | null; variants?: Game[];
  build_mismatch: boolean;
  journal_revision?: string; restore_pending?: boolean;
  launch_spec?:Recipe; launch_required?: boolean; launch_pending?: boolean; notes?: string[]; download_size?: number; source?: string;
};
type Progress = { jobs?: Progress[]; cached?: string[]; slug?:string; token?: string; paused?: boolean; cancelling?: boolean; speed?: number; eta?: number | null; workers?: number; retries?: number; phase: string; message: string; percent: number; appid: string | null };
type Result = { ok: boolean; error?: string };
const catalog = callable<[refresh: boolean], { error?: string; needs_refresh?: boolean }>('eclipse_catalog');
const fetchGames = callable<[], Game[]>('eclipse_games');
export const games = () => readWithin(fetchGames(), 20000, '이클립스 게임 목록');
const downloadOnly = callable<[string,string],Result>("eclipse_download");
const downloadControl = callable<[string, string], boolean>("eclipse_download_control");
const fetchStatus = callable<[], Progress>('eclipse_status');
const status = () => readWithin(fetchStatus(), 6000, '이클립스 진행 상태');
const apply = callable<[slug: string, appid: string, launch_before: string | null, allow_build_mismatch: boolean, owner: number|null], Result>('eclipse_apply');
const restoreFiles = callable<[appid:string,owner:number,revision:string|null],Result>("eclipse_restore");
export const restore = (id:string,revision?:string)=>restoreFiles(id,account(),revision??null);
const active = (p: Progress) => !['idle', 'done', 'cancelled', 'error', 'launch'].includes(p.phase);
const hasLaunch = (p: Progress, g: Game[]) => p.phase === 'launch' && g.some(game => game.appid === p.appid);
let refreshing: ReturnType<typeof catalog> | undefined;
const refreshCatalog = () => refreshing ??= readWithin(catalog(true), 60000, "이클립스 목록 갱신").finally(() => { refreshing = undefined; });
const GREEN = '#72e6a0';
const RED = '#ff8888';
const ORANGE = '#ffb454';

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
function sizeLabel(bytes: number) {
  return bytes >= 1024 ** 3 ? (bytes / 1024 ** 3).toFixed(2) + ' GiB'
    : bytes >= 1024 ** 2 ? (bytes / 1024 ** 2).toFixed(1) + ' MiB' : Math.ceil(bytes / 1024) + ' KiB';
}

export function SupportBadge({ supported, buildMismatch, pending, blocked }: { supported: boolean; buildMismatch: boolean; pending?: boolean; blocked?: string | null }) {
  const mismatch = supported && buildMismatch;
  const tone = blocked ? RED : pending || mismatch ? ORANGE : supported ? GREEN : RED;
  return <span className="badge" style={{color: tone, fontSize: 12, whiteSpace: 'normal', fontWeight: 600}}>
    {blocked ? '● 설치 보류' : pending ? '● 검증 대기' : mismatch ? '● 빌드 다름' : supported ? '● 지원' : '● 지원안함'}
  </span>;
}

export function WorkProgress({ progress }: { progress: Progress }) {
  const [problem, setProblem] = useState("");
  const [sending, setSending] = useState(false);
  const controlRequest = useRef(0);
  useEffect(()=>{
    // A status poll can confirm a pause/resume before the RPC replies.
    ++controlRequest.current;
    setSending(false);
    setProblem("");
    return ()=>{++controlRequest.current;};
  },[progress.token,progress.phase,!!progress.paused,!!progress.cancelling]);
  const control = async (action:string) => {
    if (!progress.token || sending || progress.cancelling) return;
    const request=++controlRequest.current;
    setSending(true);
    try {
      const ok=await downloadControl(progress.token, action);
      if(request===controlRequest.current) setProblem(ok ? "" : "다운로드 상태가 변경되었습니다.");
    } catch {
      if(request===controlRequest.current) setProblem("연결을 확인하고 다시 시도하세요.");
    } finally {
      if(request===controlRequest.current) setSending(false);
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
  const percent = Math.max(0, Math.min(100, Math.floor(progress.percent)));
  return <div className="card" style={{ fontVariantNumeric: 'tabular-nums', fontSize: 13 }}>
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
      <span style={{alignSelf: 'center'}}>전체 진행률</span>
      <strong style={{fontSize: 19, color: progress.phase === 'error' ? RED : '#61e4d5'}}>{percent}%</strong>
    </div>
    <div role="progressbar" aria-label="전체 작업 진행률" aria-valuemin={0} aria-valuemax={100}
      aria-valuenow={percent} style={{ height: 10, margin: '8px 0 10px', background: '#303b49', borderRadius: 5, overflow: 'hidden' }}>
      <div style={{ height: '100%', width: `${percent}%`, background: progress.phase === 'error' ? RED : progress.phase === 'done' ? GREEN : 'linear-gradient(90deg,#148da2,#61e4d5)',
        transition: 'width .25s ease' }} />
    </div>
    <div role="status" aria-live="polite" style={{ overflowWrap: 'anywhere', color: progress.phase === 'error' ? RED : undefined }}>
      {progress.message}
    </div>
    {progress.phase==="download" && progress.token && <div className="stack transferDetails" style={{marginTop:6}}>
      {progress.message !== transferStatus && <div>{transferStatus}</div>}
      <div className="detail">{progress.workers ? "최대 " + progress.workers + "개 연결 · " : ""}재시도 {progress.retries ?? 0}회</div>
      <Focusable flow-children="horizontal" className="h">
        <DialogButton className="b grow" disabled={sending || progress.cancelling} onClick={()=>void control(progress.paused?"resume":"pause")}>
          {progress.paused ? "이어받기" : "일시정지"}
        </DialogButton>
        <DialogButton className="b grow" disabled={sending || progress.cancelling} onClick={()=>showModal(<ConfirmModal
          strTitle="다운로드 취소" strDescription="현재 파일의 다운로드 조각을 삭제합니다. 진행 상황을 유지하려면 일시정지를 선택하세요."
          strOKButtonText="다운로드 취소" strCancelButtonText="돌아가기" onOK={()=>void control("cancel")} />)}>취소</DialogButton>
      </Focusable>
      {problem && <div className="warn">{problem}</div>}
      <div className="detail">재시작 후 같은 모드의 설치를 다시 누르면 이어받습니다.</div>
    </div>}
  </div>;
}

const checkAvailable = callable<[], boolean>('eclipse_available');
export const available = () => readWithin(checkAvailable(), 8000, '이클립스 연결');
export function Content({preferred}: {preferred?:string}) {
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
  return <EclipseGames preferred={preferred}/>;
}

function EclipseGames({preferred}: {preferred?:string}) {
  const [local, setLocal] = useState<Game[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const lastRow = useRef<string | null>(null);
  const fromPreferred = useRef(false);
  function open(id:string, shortcut=false) {
    fromPreferred.current=shortcut;
    lastRow.current=id;
    setVariant(null);
    setSelectedId(id);
  }
  useEffect(()=>{
    const root=panel.current;
    if (!root || !lastRow.current) return;
    const rows=Array.from(root.querySelectorAll<HTMLElement>("[data-eclipse-id]"))
      .filter(n=>n.dataset.eclipseId===lastRow.current);
    const origin=rows.find(n=>n.hasAttribute("data-preferred")===fromPreferred.current) ?? rows[0];
    const button=selectedId ? root.querySelector<HTMLElement>(".eclipseBack") :
      origin?.querySelector("button") ?? root.querySelector<HTMLElement>(".tabs button[aria-pressed=true]");
    button?.focus();
    button?.scrollIntoView({block:"nearest"});
  },[selectedId]);
  const [search, setSearch] = useState('');
  const [variant, setVariant] = useState<string | null>(null);
  const [working, setWorking] = useState(true);
  const [unavailable, setUnavailable] = useState<string | null>(null);
  const inFlight = useRef(true);
  const setBusy = (value: boolean) => { inFlight.current = value; setWorking(value); };
  const [backendBusy, setBackendBusy] = useState(false);
  const [message, setMessage] = useState('설치된 게임을 불러오는 중…');
  const [starting,setStarting] = useState<string|null>(null);
  const opening = useRef<{appid:string;slug:string}|null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [ready, setReady] = useState(false);
  const hadActiveWork = useRef(false);
  const lastLaunch = useRef<string | null>(null);
  const busy = working || backendBusy;
  const game = local.find(g => g.appid === selectedId);
  const selected = game?.variants?.find(v => v.mod_slug === variant) ?? game;
  const [filter, setFilter] = useState(0);
  const query = gameSearchText(search);
  const matches = query ? local.filter(g => gameSearchText(g.name).includes(query) || String(g.appid).includes(query)) : local;
  const displayed = matches.filter(filters[filter].match);
  const mismatches = displayed.filter(g => listed(g) && g.build_mismatch).length;

  // A slow background RPC must not replace a newer action result.
  const statusRevision = useRef(0);
  const showStatus = (p: Progress) => {
    statusRevision.current++;
    const request=opening.current;
    if (request && (p.cached?.includes(request.slug) ||
        p.jobs?.some(j=>j.appid===request.appid && j.slug===request.slug && active(j)))) {
      opening.current=null;
      setStarting(null);
    }
    setProgress(p); setBackendBusy(active(p));
    hadActiveWork.current = active(p);
    lastLaunch.current = p.phase === 'launch' ? p.appid : null;
  };

  useEffect(() => {
    let live = true;
    let polling = false;
    let initial = true;
    const resume = async (g: Game[], p: Progress) => {
      if (active(p)) return;
      const pending = g.filter(item => item.launch_pending || (p.phase === 'launch' && p.appid === item.appid));
      if (!pending.length) return;
      let error: string | undefined;
      for (const item of pending) {
        if (!live) break;
        try { await syncLaunch(item.appid, !!item.blocked_reason); }
        catch (e) { error = String(e); }
      }
      const [updated, state] = await Promise.all([games(), status()]);
      if (live) { setLocal(updated); showStatus(state); }
      return error;
    };
    const load = async () => {
      try {
        const [g, p] = await Promise.all([games(), status()]);
        if (!live) return;
        setLocal(g); showStatus(p); setReady(true); setMessage('');
        const missing = await readWithin(launchTask(null), 8000, "시작 옵션 기록");
        if (!live) return;
        if (missing && !g.some(item => item.appid === missing.appid)) setUnavailable(missing.appid);
        if (active(p)) return;
        const error = await resume(g, p);
        if (!live) return;
        if (error) setMessage(error);
        const current = await readWithin(catalog(false), 15000, "이클립스 목록");
        if (!live) return;
        if (current.needs_refresh) {
          if (!error) setMessage('최신 배포 목록과 설치 규칙을 확인하는 중…');
          const c = await refreshCatalog();
          const updated = await games();
          if (live) { setLocal(updated); setMessage(error || c.error || ''); }
        } else if (!error && current.error) setMessage(current.error);
      } catch (e) { if (live) setMessage(String(e)); }
      finally { initial = false; if (live) setBusy(false); }
    };
    void load();
    const timer = setInterval(async () => {
      if (initial || polling || inFlight.current) return;
      polling = true;
      try {
        const revision = statusRevision.current;
        const p = await status();
        if (!live || inFlight.current || revision !== statusRevision.current) return;
        const finished = hadActiveWork.current && !active(p);
        const startedLaunch = p.phase === 'launch' && p.appid !== lastLaunch.current;
        showStatus(p);
        if (!inFlight.current && (finished || startedLaunch)) {
          setBusy(true);
          try {
            const g = await games();
            if (!live) return;
            setLocal(g);
            if (hasLaunch(p, g)) {
              setUnavailable(null);
              const error = await resume(g, p);
              if (live && error) setMessage(error);
            } else if (p.phase === 'launch') setUnavailable(p.appid);
          } catch (e) {
            hadActiveWork.current = true;
            if (live) setMessage(String(e));
          } finally { if (live) setBusy(false); }
        }
      } catch { /* Reconnect on the next poll. */ }
      finally { polling = false; }
    }, 500);
    return () => { live = false; clearInterval(timer); };
  }, []);

  const refresh = async () => {
    if (inFlight.current) return;
    statusRevision.current++;
    setBusy(true); setMessage('게임 및 배포 목록을 새로고침하는 중…');
    try {
      const c = await refreshCatalog();
      const updated = await games();
      setLocal(updated); setReady(true);
      const pending = await readWithin(launchTask(null), 8000, "시작 옵션 기록");
      setUnavailable(pending && !updated.some(g => g.appid === pending.appid) ? pending.appid : null);
      setMessage(c.error || '게임, 배포 목록 및 설치 규칙을 갱신했습니다.');
    } catch (e) { setMessage(String(e)); }
    finally { setBusy(false); }
  };

  const run = async (game: Game, action?: () => Promise<Result>) => {
    if (inFlight.current || backendBusy) return;
    setBusy(true); setMessage('작업을 시작합니다…');
    statusRevision.current++;
    setProgress(p=>({ jobs:p?.jobs, cached:p?.cached, phase: 'prepare', message: '작업 준비 중', percent: 0, appid: game.appid }));
    try {
      const r = action ? await action() : { ok: true };
      if (r.ok) await syncLaunch(game.appid, !!game.blocked_reason);
      setMessage(r.ok ? '작업이 완료되었습니다.' : r.error || '작업에 실패했습니다.');
    } catch (e) { setMessage(String(e)); }
    finally {
      // The file transaction can finish before the first poll, even if Steam options fail.
      try {
        const [g, p] = await Promise.all([games(), status()]);
        setLocal(g); showStatus(p);
      } catch (e) { hadActiveWork.current = true; setMessage(String(e)); }
      setBusy(false);
    }
  };

  const jobs = progress?.jobs ?? [];
  const own = jobs.find(j=>j.appid===selected?.appid);
  const downloading = !!(own && active(own)) || (backendBusy && progress?.appid===selected?.appid);
  const cached = !!selected?.mod_slug && progress?.cached?.includes(selected.mod_slug);
  const transfers = jobs.filter(active);
  if (progress?.phase === "download") transfers.push(progress);
  const paused = transfers.filter(job=>job.paused && !job.cancelling).length;
  const full = transfers.length >= 3;
  function transferLabel(id: string) {
    const job = transfers.find(t=>t.appid===id);
    if (!job) return null;
    if (job.cancelling) return "취소 중";
    if (job.paused) return "일시정지됨";
    if (job.phase==="verify") return "검증 중";
    return "다운로드 중";
  }
  const startDownload = async (g:Game) => {
    if (!g.mod_slug || opening.current || starting || downloading || full) return;
    const request={appid:g.appid,slug:g.mod_slug};
    opening.current=request;
    statusRevision.current++;
    setStarting(g.appid);
    setMessage("");
    try {
      const result=await downloadOnly(g.mod_slug,g.appid);
      if (opening.current!==request) return;
      if (!result.ok) setMessage(result.error || "다운로드를 시작하지 못했습니다.");
      const revision = statusRevision.current;
      const latest = await status();
      if (revision === statusRevision.current && !inFlight.current) showStatus(latest);
    } catch (e) {
      if (opening.current===request) setMessage(String(e));
    } finally {
      if (opening.current===request) { opening.current=null; setStarting(null); }
    }
  };
  const showProgress = progress && progress.phase !== 'idle' &&
    (!selected || progress.appid === selected.appid);
  const progressTitle = !selected && showProgress ? local.find(g => g.appid === progress.appid)?.name : undefined;
  const requestInstall = (game: Game) => {
    if (busy || game.blocked_reason || !game.can_install || game.installed || !game.mod_slug) return;
    const install = (confirmed: boolean) => run(game, async () => {
      const owner=account();
      const before = game.launch_required ? await currentLaunchOptions(game.appid) : null;
      if(before!==null && game.launch_spec) eclipseChange(game.appid,before,game.launch_spec,false,[before]);
      if(before!==null && (!owner||owner!==account()))throw Error("Steam 계정이 바뀌었습니다. 다시 확인하세요.");
      return apply(game.mod_slug!, game.appid, before, confirmed,before===null?null:owner);
    });
    if (!game.build_mismatch) { void install(false); return; }
    let decided = false;
    const modal = showModal(<ConfirmModal
      strTitle="빌드 다름"
      strDescription={<div>
        <div>설치된 게임 버전과 모드 지원 버전이 다릅니다. 설치하시겠습니까?</div>
        <div style={{ marginTop: 12, fontSize: 14, overflowWrap: "anywhere" }}>
          설치된 Steam 빌드: <span translate="no">{game.build}</span><br />
          모드 지원 버전: <span translate="no">{game.mod_version}</span>
        </div>
      </div>}
      strOKButtonText="예" strCancelButtonText="아니오"
      onOK={() => { if (decided) return; decided = true; modal.Close(); void install(true); }}
      onCancel={() => { decided = true; modal.Close(); }}
    />);
  };
  const work = <>
    {!selected && transfers.length > 0 && <div className="h heading">
      <span className="grow">다운로드 작업 {transfers.length}/3</span>
      {paused > 0 && <span className="tag">{`일시정지 ${paused}개`}</span>}
    </div>}
    {jobs.filter(j=>selected ? j.appid===selected.appid && j.phase!=="done" && (active(j) || j.slug===selected.mod_slug) : active(j)).map(j=>
      <div key={j.appid} className="stack">
        {!selected && <strong className="transferTitle" translate="no">{local.find(g=>g.appid===j.appid)?.name ?? j.appid}</strong>}
        <WorkProgress key={j.token ?? j.phase} progress={j}/>
      </div>)}
    {showProgress && (
    <div style={{width: '100%', minWidth: 0}}>
      {!selected && <div style={{fontSize: 13, marginBottom: 5, overflowWrap: 'anywhere'}}>
        {progressTitle ? <span translate="no">{progressTitle}</span> : '게임 작업'}
      </div>}
      <WorkProgress key={progress.token ?? progress.phase} progress={progress} />
    </div>
  )}</>;
  const notice = message && !(showProgress && (message === progress.message ||
    (progress.phase === 'done' && message === '작업이 완료되었습니다.'))) &&
    (!showProgress || !backendBusy) &&
      <div role="status" style={{fontSize: 13, lineHeight: 1.5, overflowWrap: 'anywhere'}}>{message}</div>;
  return <Focusable ref={panel} className="eclipse-qam" flow-children="vertical" onCancel={selected ? e=>{
    if(e.defaultPrevented)return;
    e.preventDefault();e.stopPropagation();setSelectedId(null);
  }:undefined}>
    <style>{css}</style>
    {selected ? <div className="stack">
      <div className="spread">
        <DialogButton className="b flat eclipseBack" style={{width:'auto'}} onClick={() => setSelectedId(null)}>← 설치된 게임 목록</DialogButton>
        <span className="muted">게임 설정</span>
      </div>
      <div className="card main" style={{fontSize:13, overflowWrap:"anywhere"}}>
        <div translate="no" style={{fontSize: 16, fontWeight: 700, lineHeight: 1.35}}>{selected.name}</div>
        <div style={{display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', margin: '8px 0', paddingBottom: 9, borderBottom: '1px solid #ffffff21'}}>
          <SupportBadge supported={selected.mod_available} buildMismatch={selected.build_mismatch} pending={selected.verification_pending} blocked={selected.blocked_reason} />
          <span style={{color: selected.launch_pending ? ORANGE : selected.installed ? GREEN : '#afc4d6'}}>
            {selected.launch_pending ? '시작 옵션 미완료' : selected.installed ? '적용됨' : '미적용'}
          </span>
        </div>
        <Info label={selected.source === 'shortcut' ? '등록 방식' : 'Steam 빌드'}
          value={selected.source === 'shortcut' ? '비 Steam 바로가기' : selected.build || '확인 불가'} />
        {selected.mod_version && <Info label="모드 지원 버전" value={<span translate="no">{selected.mod_version}</span>} />}
        {!!selected.download_size && <Info label="다운로드" value={sizeLabel(selected.download_size)} />}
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
        {game.variants.map(v => <DialogButton key={v.mod_slug} className={selected.mod_slug === v.mod_slug ? 'b active' : 'b'}
          disabled={downloading || starting === selected.appid || selected.mod_slug === v.mod_slug} onClick={() => setVariant(v.mod_slug)}>
          <span className="variantName" translate="no">{selected.mod_slug === v.mod_slug ? '✓ ' : ''}{v.mod_version || v.mod_title}</span>
        </DialogButton>)}
      </>}
      <div style={{fontSize: 13, lineHeight: 1.5, overflowWrap: 'anywhere'}}>
        {selected.notes?.map(note => <div key={note} style={{marginBottom: 6, color: '#d6e3ed'}}>{note}</div>)}
        {(selected.can_install || selected.installed) && <strong>설치·복구 전 게임을 완전히 종료하세요.</strong>}
      </div>
      {!selected.installed && selected.can_install && !selected.blocked_reason && !cached && <>
        <DialogButton className="b primary" disabled={!!starting || downloading || full} onClick={()=>void startDownload(selected)}>
          <Icon name="get" />{downloading ? "다운로드 진행 중" : starting===selected.appid ? "준비 중…" : "모드 다운로드"}
        </DialogButton>
        <div className="hint">{full ? "다운로드 3개가 진행 중입니다. 하나가 끝나면 추가할 수 있습니다." : "최대 3개 게임의 모드를 동시에 받을 수 있습니다. 다운로드만 하면 게임 파일은 바뀌지 않습니다."}</div>
      </>}
      {cached && !selected.installed && !downloading && <div className="hint">다운로드 완료 · 설치 전 파일을 다시 검증합니다.</div>}
      <DialogButton className={cached ? "b primary" : "b"} disabled={busy || downloading || (!cached && full) || !!starting || !!selected.blocked_reason || !selected.can_install || selected.installed}
        onClick={() => requestInstall(selected)}>
        {selected.installed ? <><Icon name="check" /> 설치됨</> : <><Icon name="get" /> {cached ? "모드 설치" : "모드 다운로드 및 설치"}</>}
      </DialogButton>
      <DialogButton className={selected.installed ? "b primary" : "b"} disabled={busy || !selected.installed}
        onClick={() => run(selected, selected.restore_pending ? undefined : () => restore(selected.appid,selected.journal_revision))}> <Icon name="restore" /> {selected.restore_pending ? "시작 옵션 복구 재시도" : "원상 복구"}</DialogButton>
      {selected.launch_pending && <DialogButton className="b" disabled={busy}
        onClick={() => run(selected)}>
        시작 옵션 설정 다시 시도
      </DialogButton>}
    </div> : <div className="stack">
      {!query && preferred && local.some(g=>g.appid===preferred) && <div data-eclipse-id={preferred} data-preferred="true">
        <DialogButton className="b game" onClick={()=>open(preferred,true)}>
          <span className="tile"><Icon name="pad" size={21}/></span>
          <span className="grow"><span className="gname">{local.find(g=>g.appid===preferred)?.name}</span>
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
      {unavailable && <div style={{fontSize: 13, color: ORANGE}}>
        {`Steam 앱 ${unavailable}의 시작 옵션이 미완료입니다. 게임 저장 장치를 다시 연결하고 목록을 새로고침하세요.`}
      </div>}
      <DialogButton className="b primary" disabled={busy} onClick={refresh}>
        <Icon name="refresh" /> 게임 및 배포 목록 새로고침
      </DialogButton>
      <TextField aria-label="설치된 게임 검색" placeholder="게임 이름 또는 App ID" value={search}
        onChange={e => setSearch(e.target.value)} />
      {displayed.map(game => <div key={game.appid} data-eclipse-id={game.appid}><DialogButton className="b game"
        onClick={() => open(game.appid)}>
        <span className="pos"><Icon name={game.installed ? 'check' : 'pad'} size={19} /></span>
        <div className="grow">
          <div translate="no" className="name">{game.name}</div>
          <div className="meta">
            <SupportBadge supported={game.mod_available} buildMismatch={game.build_mismatch} pending={game.verification_pending} blocked={game.blocked_reason} />
            {transferLabel(game.appid) ? <span className="tag">{transferLabel(game.appid)}</span>
              : !game.installed && game.mod_slug && progress?.cached?.includes(game.mod_slug) ? <span className="tag">다운로드 완료</span>
              : game.launch_pending ? <span className="tag">시작 옵션 미완료</span>
              : game.installed ? <span className="tag">적용됨</span>
              : !!game.variants?.length ? <span className="muted">배포본 {game.variants.length}개</span> : null}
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
