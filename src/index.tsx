import { LanguagePicker, useLanguage } from "./locale/LanguagePicker";
import { syncLanguage, watchLanguage } from "./locale/language";
import { t } from "./locale";
import { LiveStatus, useBuilds } from "./Diagnostics";
import { optionWarnings } from "./commands";
import { definePlugin } from "@decky/api";
import { toaster } from "./locale/toast";
import { DialogButton, Focusable } from "@decky/ui";
import { useEffect, useRef, useState } from "react";
import manifest from "../plugin.json";
import pkg from "../package.json";
import { Btn, Icon, Row, ask } from "./components";
import { Games, Manage, Options } from "./panels";
import {frameStatus,checkComboPreview,comboPlan,commitCombo,discardCombo,reconcile} from "./layers";
import { forProfile, profileWarning, lsfgIssue, parts, settings, type Settings, type Status, type Plan } from "./commands";
import {
  account,
  appPage,
  backup,
  canSet,
  confirmPending,
  copy,
  diskWarning,
  hasPrefs,
  install,
  lastGame,
  library,
  linked,
  matchesApplied,
  prefs,
  read,
  remove,
  running,
  savePrefs,
  selectGame,
  statusFor,
  verifySource,
  type Game,
  type Snapshot,
} from "./steam";
import { OverlayPanel, initOverlay, stopOverlay } from "./overlay/Panel";
import { css } from "./theme";
import { OptiPanel, startOpti } from "./opti";
import { openManager } from "./opti/navigation";
import { Content as EclipsePanel } from "./eclipse/Content";

function problem(err: unknown) {
  return err instanceof Error ? err.message : "다시 시도해 주세요.";
}
function blocked(s: Settings, d: Status) {
  if (s.fsr && !s.builtin && d.state !== "installed") return "공용 DLL 설치가 필요합니다.";
  if (s.renderer === "mako" && !d.mako) return "MAKO 렌더러가 설치되지 않았습니다.";
  const issue = lsfgIssue(s.renderer, d);
  if (issue?.block) return issue.message;
  return "";
}
// Steam may unmount the quick access panel while its confirmation stays open.
let selectionRevision = 0;
// Decky can recreate the panel while the modal's Steam write is still pending.
const writes = new Map<string, Promise<void>>();
let recentWrite: { key: string; value: string; until: number } | undefined;
const writeKey = (owner: number, game: Game) => owner + ":" + !!game.shortcut + ":" + game.id;
async function panelOptions(g: Game, owner: number, manual = false) {
  const key = writeKey(owner, g);
  const pending = writes.get(key);
  if (pending) await pending.catch(() => {});
  if (owner !== account()) return null;
  let result = await read(g);
  // A new Steam subscription may initially replay the pre-save value.
  for (const delay of [120, 300, 600]) {
    if (recentWrite?.key !== key || recentWrite.until < Date.now() ||
        (result && !result.disk && result.value === recentWrite.value)) break;
    await new Promise(resolve => setTimeout(resolve, delay));
    if (owner !== account()) return null;
    result = await read(g);
  }
  if(owner===account() && result && !result.disk){
    try {
      const prior = backup(g);
      if (manual && prior?.pending && prior.after === result.value && !result.launcher) {
        if (!await confirmPending(g, result.value, owner)) return owner === account() ? read(g) : null;
      }
      if (owner !== account()) return null;
      reconcile(g,result.value);
    } catch { return null; }
  }
  return result;
}
let toggleManagement: (() => void) | undefined;
function Panel() {
  const lang = useLanguage();
  useEffect(() => { void syncLanguage(); }, []);
  const [tab, setTab] = useState(0);
  const content = useRef<HTMLDivElement>(null);
  const previousTab = useRef(0);
  const reloadCombo = useRef(false);
  useEffect(() => {
    const old = previousTab.current;
    previousTab.current = tab;
    if(tab===4 || tab===5) reloadCombo.current=true;
    if(tab===0 && (reloadCombo.current || old===3)){
      const reloadPrefs=reloadCombo.current;
      reloadCombo.current=false;
      if(account()!==loadedAccount) void refresh(true);
      else if(game) void load(game,reloadPrefs);
    }
    if (old === tab || (old !== 1 && old !== 3 && tab !== 1 && tab !== 3)) return;
    const root = content.current;
    const win = root?.ownerDocument.defaultView;
    if (!root || !win) return;
    const frame = win.requestAnimationFrame(() => {
      if (!root.isConnected || root.contains(root.ownerDocument.activeElement)) return;
      const target = tab === 1 ? ".game.active, .game" : tab === 0 ? ".game" : "button:not(:disabled)";
      const item = (tab === 1 && root.querySelector<HTMLElement>(".game.active")) ||
        root.querySelector<HTMLElement>(target) || root.querySelector<HTMLElement>("button:not(:disabled)");
      item?.focus();
      item?.scrollIntoView({block:"nearest"});
    });
    return () => win.cancelAnimationFrame(frame);
  }, [tab]);
  const [historyPath, setHistoryPath] = useState("");
  const [games, setGames] = useState<Game[]>([]);
  const [game, pick] = useState<Game>();
  const [stored, set] = useState(() => prefs());
  const [deviceStatus, show] = useState<Status>();
  const [current, received] = useState<Snapshot | null>();
  const st = game && current && deviceStatus ? frameStatus(game, current.value, deviceStatus) : deviceStatus;
  const s = forProfile(stored.renderer === "manual" ? {...stored,renderer:"lsfg"} : stored, st);
  const [fault, error] = useState("");
  const [busy, setBusy] = useState("");
  const [checking, setChecking] = useState(false);
  const [checked, setChecked] = useState("");
  const [copied, check] = useState(false);
  const [saveFailure, setSaveFailure] = useState<{key:string; undo:boolean; message:string}>();
  const [msg, display] = useState("");
  const [see, toggle] = useState(false);
  const [carry, setCarry] = useState(false);
  const gen = useRef(0),
    statusRequest = useRef(0),
    copyRequest = useRef(0),
    lock = useRef(false),
    note = useRef(0),
    copyTimer = useRef(0);
  const builds = useBuilds(games, tab === 0 || tab === 1);
  const id = game?.id || 0;
  const [loadedAccount, setLoadedAccount] = useState(account);
  const failure = game && loadedAccount === account() && saveFailure?.key === writeKey(loadedAccount, game) ? saveFailure : undefined;
  const prev = game && loadedAccount === account() ? backup(game) : null;
  function cancelCopy() {
    copyRequest.current++;
    check(false);
    clearTimeout(copyTimer.current);
  }
  function tell(body: string) {
    display(body);
    clearTimeout(note.current);
    note.current = window.setTimeout(() => display(""), 5300);
    try {
      toaster.toast({ title: manifest.name, body });
    } catch {}
  }
  async function load(g?: Game, change = false, draft?: Settings, manual = false) {
    selectionRevision++;
    const k = ++gen.current;
    const request = ++statusRequest.current;
    const owner = account();
    cancelCopy();
    setChecked("");
    pick(g);
    if (change || owner !== loadedAccount) {
      show(undefined);
      setLoadedAccount(owner);
      set(draft ?? prefs(g));
      // A partially loaded library must not erase the last explicit selection.
      if (g) selectGame(g.id);
      toggle(false);
      display("");
    }
    received(undefined);
    error("");
    const fetchOptions = g ? panelOptions(g, owner, manual) : Promise.resolve(null);
    try {
      const data = await statusFor(g?.id || 0);
      if (k === gen.current && request === statusRequest.current) show(data);
    } catch {
      if (k === gen.current && request === statusRequest.current) {
        show(undefined);
        error("Decky 백엔드에 연결하지 못했습니다.");
      }
    }
    const got = await fetchOptions;
    if (k === gen.current) {
      if (manual && g && owner === account() && got && !got.disk && !got.launcher) {
        const key = writeKey(owner, g);
        setSaveFailure(old => old?.key === key ? undefined : old);
      }
      received(owner === account() ? got : null);
    }
  }
  async function refresh(first = false) {
    selectionRevision++;
    const k = ++gen.current;
    try {
      const all = await library();
      if (k !== gen.current) return;
      setGames(all);
      const newSession = first || loadedAccount !== account();
      const want = newSession ? running() || appPage() || lastGame() : id || lastGame();
      const selected = all.find((g) => g.id === want);
      await load(selected, newSession || id !== (selected?.id || 0));
    } catch {
      if (k === gen.current) {
        // Keep both the selected game and its LSFG status when only the library failed.
        const retry = gen.current + 1;
        await load(game);
        if (gen.current === retry)
          error("게임 목록을 읽을 수 없습니다. Steam에서 라이브러리를 열어 주세요.");
      }
    }
  }
  useEffect(() => {
    void refresh(true);
    return () => {
      gen.current++;
      clearTimeout(note.current);
      clearTimeout(copyTimer.current);
    };
  }, []);
  useEffect(() => {
    const open = () => {
      if (lock.current) return;
      cancelCopy();
      setCarry(false);
      setHistoryPath("");
      display("");
      setTab(current => current === 3 ? 0 : 3);
    };
    toggleManagement = open;
    return () => { if (toggleManagement === open) toggleManagement = undefined; };
  }, []);
  function update(v: Partial<Settings>) {
    if (account() !== loadedAccount) {
      void refresh(true);
      tell("Steam 계정이 바뀌어 설정을 다시 읽습니다.");
      return;
    }
    if ((st?.externalFrame || st?.lsfgProfile) && (v.renderer !== undefined || v.mlfg !== undefined)) return;
    const next = settings({ ...stored, ...v });
    set(next);
    cancelCopy();
    if (savePrefs(next, game)) display("");
    else tell("조합을 저장하지 못했습니다. 기기 저장 공간을 확인하세요.");
  }
  function choose(g?: Game) {
    if (lock.current) return;
    if (loadedAccount !== account()) {
      setCarry(false);
      setHistoryPath("");
      void refresh(true);
      tell("Steam 계정이 바뀌어 게임 목록을 다시 읽습니다.");
      return;
    }
    reloadCombo.current=false;
    if (!g) selectGame(0);
    const draft = g && !game && (carry || !hasPrefs(g)) ? s : undefined;
    setCarry(false);
    setTab(0);
    void load(g, true, draft);
    if (draft && !savePrefs(draft, g))
      tell("조합을 게임에 저장하지 못했습니다. 기기 저장 공간을 확인하세요.");
  }
  async function work(name: string, task: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(name);
    cancelCopy();
    display("");
    try {
      await task();
    } catch (err) {
      tell(problem(err));
    } finally {
      lock.current = false;
      setBusy("");
    }
  }
  async function refreshStatus() {
    if (lock.current) return;
    lock.current = true;
    setChecking(true);
    setChecked("");
    display("");
    const k = gen.current;
    const request = ++statusRequest.current;
    try {
      const data = await statusFor(id);
      if (k !== gen.current || request !== statusRequest.current) return;
      show(data);
      const time = new Date().toTimeString().slice(0, 8);
      setChecked(data.ok ? "새로고침 완료 · " + time : data.message);
    } catch {
      if (k === gen.current && request === statusRequest.current)
        setChecked("새로고침 실패 · 이전 상태를 표시합니다.");
    } finally {
      lock.current = false;
      setChecking(false);
    }
  }
  function manage(erase = false) {
    if (lock.current) return;
    const operation = () =>
      void work(erase ? "DLL 삭제 중" : "AMD 드라이버 다운로드 및 DLL 검증 중", async () => {
        const request = ++statusRequest.current;
        const data = await (erase ? remove : install)(id);
        // After a network failure, restore the install button if the path is still empty.
        const latest = !erase && data.state === "error" ? await statusFor(id).catch(() => data) : data;
        if (request === statusRequest.current) show(latest);
        tell(data.message);
      });
    if (!erase) return operation();
    const opened = gen.current;
    const path = st?.path || "";
    const users = linked(path).sort();
    ask(
      "FSR 4.1.2 DLL을 삭제할까요?",
      <>
        <p>
          {manifest.name}이 설치한 공용 DLL만 삭제합니다. 게임 폴더와 Proton이 관리하는 사본은 유지됩니다.
        </p>
        {users.length > 0 && <div className="warn">적용 기록 · {users.join(", ")}</div>}
        <p>
          이 경로를 사용하는 게임은 시작 옵션을 먼저 복원하세요. 직접 붙여 넣은 옵션은 목록에 표시되지
          않습니다.
        </p>
      </>,
      "DLL 삭제",
      () => {
        if (opened !== gen.current || loadedAccount !== account() ||
            JSON.stringify(users) !== JSON.stringify(linked(path).sort())) {
          tell("DLL 사용 기록이 바뀌었습니다. 적용한 게임을 다시 확인하세요.");
          return;
        }
        operation();
      },
      true,
    );
  }
  const empty = !s.fsr && s.renderer === "keep";
  let preview = "",
    plan: Plan | undefined,
    reason = "";
  const applied = prev && current && matchesApplied(prev, current.value);
  const external = prev && current && !applied && current.value !== prev.before;
  const writable = !!game && !!loadedAccount && loadedAccount===account() && canSet(game);
  if (st)
    try {
      preview = parts(s, st).standalone;
      if (game) {
        if (!loadedAccount || loadedAccount!==account()) reason = "Steam 계정을 확인한 뒤 시작 옵션을 다시 읽으세요.";
        else if (current === null) reason = "Steam 시작 옵션을 읽지 못했습니다. 복사하거나 새로고침하세요.";
        else if (current?.disk) reason = diskWarning;
        else if (current?.launcher) reason = "이 바로가기는 별도 런처에서 설정해 주세요.";
        else if (external) reason = "Steam에서 다른 변경이 감지됐습니다. 기존 백업을 확인하세요.";
        else if (current) {
          plan = comboPlan(game,current.value,prev?.before ?? current.value,s,st);
          if (!writable) reason = "Steam 쓰기 API가 없습니다. 복사를 사용하세요.";
        }
      }
    } catch (e) {
      reason = problem(e);
    }
  const unknownFrame = game && st ? profileWarning(s,st) : "";
  const requirement = st ? blocked(s, st) || unknownFrame : "";
  const lsfg = st && lsfgIssue(s.renderer, st);
  const merged = plan?.text;
  const warnings = st && current ? optionWarnings(current.value,st) : [];
  const pending = st && merged ? optionWarnings(merged,st) : [];
  const retained = warnings.filter(w => pending.includes(w));
  const beforeOnly = warnings.filter(w => !pending.includes(w));
  const afterOnly = pending.filter(w => !warnings.includes(w));
  const canUndo = applied && !current?.disk;
  const unchanged = !!current && merged === current.value;
  async function verifyProfile(confirmation?: number) {
    const serial = gen.current;
    const request = ++statusRequest.current;
    const fresh = await statusFor(id);
    if ((confirmation === undefined ? serial !== gen.current : confirmation !== selectionRevision) ||
        request !== statusRequest.current)
      throw Error("선택한 게임이나 설치 상태가 바뀌었습니다. 다시 확인하세요.");
    if (fresh.lsfgProfile !== st?.lsfgProfile || !!fresh.lsfgAbsent !== !!st?.lsfgAbsent) {
      show(fresh);
      check(false);
      throw Error("LSFG-VK 자동 적용 설정이 바뀌었습니다. 시작 옵션을 다시 확인하세요.");
    }
    const warning = profileWarning(s, fresh);
    if (warning) throw Error(warning);
    return fresh;
  }
  function change(undo = false) {
    const next = undo ? prev?.before : merged;
    if (!game || !writable || !current || current.disk || next == null || (!undo && requirement)) return;
    const opened = gen.current;
    const selection = selectionRevision;
    ask(
      (undo ? "시작 옵션 복원" : "시작 옵션 적용") + " · " + game.name,
      <>
        <div className="muted">현재 옵션</div>
        <div className="code">{current.value || t("비어 있음")}</div>
        <div className="pos">{undo ? "복원할 원본" : "적용할 옵션"}</div>
        <div className="code">{next || t("비어 있음")}</div>
        {!undo && plan && plan.changes.length > 0 && (
          <div className="warn">교체되는 기존 항목 · {plan.changes.join(", ")}</div>
        )}
        {!undo && pending.length > 0 && <div className="warn">적용 후 주의 · {pending.join(" / ")}</div>}
        {!undo && lsfg && <p className="warn">{lsfg.message}</p>}
        <p>
          {undo ? "복원 후 이 게임의 백업을 지웁니다." : "원래 시작 옵션을 이 기기에 백업합니다."} 다음 게임
          실행부터 적용됩니다.
        </p>
      </>,
      undo ? "복원" : "적용",
      () =>
        void work("Steam 시작 옵션 저장 확인 중 · 보통 3~5초", async () => {
          if (selection !== selectionRevision || account() !== loadedAccount)
            throw Error("선택한 게임이나 Steam 계정이 바뀌었습니다. 다시 확인하세요.");
          const key = writeKey(loadedAccount, game);
          if (writes.has(key)) throw Error("이미 변경 중입니다.");
          setSaveFailure(undefined);
          let submitted = false;
          const saving = (async () => {
            if (!undo) {
              const fresh = await verifyProfile(selection);
              const missing = blocked(s, fresh);
              if (missing) throw Error(missing);
              const newIssue = lsfgIssue(s.renderer, fresh);
              if (newIssue && newIssue.message !== lsfg?.message) throw Error(newIssue.message);
              if (!st || parts(s, fresh).standalone !== preview)
                throw Error("설치 경로가 바뀌었습니다. 다시 확인하세요.");
            }
            submitted = true;
            await commitCombo(game, current.value, next, undo, loadedAccount, prev,plan);
            recentWrite = { key, value: next, until: Date.now() + 10000 };
          })();
          writes.set(key, saving);
          try {
            await saving;
            tell(game.name + (undo ? " 시작 옵션을 복원했습니다." : " 시작 옵션을 적용했습니다."));
            toggle(false);
          } catch (err) {
            if (submitted && loadedAccount === account()) {
              setSaveFailure({key, undo, message: problem(err)});
              if (!undo) toggle(true);
            }
            throw err;
          } finally {
            writes.delete(key);
            if (opened === gen.current) {
              if (loadedAccount !== account()) await refresh(true);
              else await load(game);
            }
          }
        }),
    );
  }
  function discard() {
    if (!prev || !game) return;
    const opened = gen.current;
    ask(
      "기존 백업을 지울까요?",
      <>
        <div className="code">{prev.before || t("비어 있음")}</div>
        {external && <p>외부에서 수정한 시작 옵션을 새 기준으로 사용합니다. 기존 옵티·이클립스 옵션 병합 기록도 초기화됩니다.</p>}
        <p>Steam의 현재 옵션은 유지합니다. 이 백업을 지우면 위 값으로 자동 복원할 수 없습니다.</p>
      </>,
      "백업만 삭제",
      async () => {
        const latest=await panelOptions(game,loadedAccount).catch(()=>null);
        if (opened !== gen.current) {
          tell("선택한 게임이 바뀌었습니다. 다시 확인하세요.");
          return;
        }
        if (loadedAccount !== account()) {
          tell("Steam 계정이 바뀌었습니다. 게임을 다시 선택하세요.");
          return;
        }
        if (!latest || latest.disk || latest.launcher || latest.value!==current?.value ||
            !discardCombo(game,prev,latest.value,!!external))
          tell("현재 시작 옵션이나 복구 기록을 확인하지 못해 백업을 유지했습니다.");
        void load(game);
      },
      true,
    );
  }
  const includeExisting = !!plan && (see || !!st?.externalFrame);
  const raw = includeExisting && plan ? plan.text : st?.externalFrame ? "" : preview;
  async function copyTo() {
    const request = ++copyRequest.current;
    const serial = gen.current;
    const valid = () => request === copyRequest.current && serial === gen.current;
    try {
      if (!raw) return;
      if (game) {
        const fresh = await verifyProfile();
        if (!valid()) return;
        if (includeExisting && plan && current) {
          await verifySource(game, current.value, loadedAccount, false, prev);
          checkComboPreview(game,plan);
        }
        if (!valid()) return;
        if (parts(s, fresh).standalone !== preview) {
          show(fresh);
          throw Error("설치 경로가 바뀌었습니다. 다시 확인하세요.");
        }
      }
      if (loadedAccount !== account()) throw Error("Steam 계정이 바뀌었습니다. 설정을 다시 읽으세요.");
      await copy(raw);
      if (!valid()) return;
      check(true);
      clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => check(false), 1900);
      tell("시작 옵션을 복사했습니다.");
    } catch (err) {
      if (valid()) tell(problem(err));
    }
  }
  return (
    <div className="dfsr" lang={lang}>
      <style>{css}</style>
      <Row cls="tabs">
        {[0, 4, 5, 2].map(i => (
          <Btn
            key={i}
            cls={"tab " + (tab === i || (tab === 1 && i === 0) ? "active" : "flat")}
            onClick={() => {
              if (!lock.current) {
                cancelCopy();
                display("");
                setCarry(false);
                setHistoryPath("");
                setTab(i);
              }
            }}
            disabled={!!busy}
          >
            {["조합", "게임", "오버레이", "관리", "옵티", "이클립스"][i]}
          </Btn>
        ))}
      </Row>
      <Focusable className="stack" ref={content} flow-children="vertical"
        onCancel={tab === 1 || tab === 3 ? event => {
          if (event.defaultPrevented || lock.current || (event.target as HTMLElement)?.closest?.("input,textarea")) return;
          event.preventDefault();
          event.stopPropagation();
          setTab(tab === 1 && historyPath ? 3 : 0);
          setCarry(false);
          setHistoryPath("");
        } : undefined}>
        {tab === 3 && <LanguagePicker />}
        {fault && <div className="warn">{fault}</div>}
        {msg && (
          <div role="status" className="hint">
            {msg}
          </div>
        )}
        {busy ? (
          <div className="card heading">{busy}…</div>
        ) : tab === 5 ? <EclipsePanel preferred={game?.id.toString()} /> : tab === 4 ? (
          <>
            {game && <Btn cls="game" onClick={() => openManager({ appid: String(game.id), name: game.name })}>
              <span className="tile"><Icon name="pad" size={21} /></span>
              <span className="grow"><span className="gname">{game.name}</span>
                <span className="detail">{game.shortcut ? "비 Steam" : "Steam"} · {game.id} · 설정 열기</span>
              </span>
              <Icon name="right" size={15} />
            </Btn>}
            <OptiPanel />
          </>
        ) : tab === 2 ? (<OverlayPanel/>) : tab === 1 ? (
          <>
            {carry && (
              <div className="hint">현재 조합을 가져올 게임을 선택하세요. 적용 전에 확인할 수 있습니다.</div>
            )}
            {!historyPath && game && builds.changed(String(id)) && <div className="card">
              <div className="gname">{game.name}</div>
              {builds.info(String(id))}
            </div>}
            <Games names={builds.names} buildNotice={historyPath ? "" : builds.notice} updates={builds.changed} key={historyPath} historyPath={historyPath} games={games} selected={game} choose={choose} refresh={() => void refresh()} />
          </>
        ) : !st ? (
          fault ? (
            <Btn onClick={() => void refresh(true)}>다시 연결</Btn>
          ) : (
            <div className="hint">설치 상태를 확인하고 있습니다…</div>
          )
        ) : tab === 3 ? (
          <><div className="heading">관리 · 적용 및 복구</div><Manage library={games}
            status={st}
            setup={() => manage()}
            erase={() => manage(true)}
            games={() => {setHistoryPath(st.path); setTab(1);}}
            refresh={() => void refreshStatus()}
            checking={checking}
            checked={checked}
          /></>
        ) : (
          <>
            <Btn cls="game" onClick={() => {cancelCopy();setHistoryPath("");setTab(1);}}>
              <span className="tile">
                <Icon name="pad" size={21} />
              </span>
              <span className="grow">
                <span className="gname">{game?.name || t("게임 선택")}</span>
                <span className="detail">
                  {game
                    ? (game.shortcut ? "비 Steam" : "Steam") + " · " + id
                    : "선택 없이도 복사할 수 있어요"}
                </span>
              </span>
              {game && builds.changed(String(id)) && <span className="badge buildFlag">업데이트</span>}
              <Icon name="right" size={15} />
            </Btn>
            {game && <LiveStatus key={id} id={id} />}
            <Options s={s} status={st} update={update} setup={() => manage()} manage={() => setTab(3)} />
            <div className="card">
              <div className="h heading">
                <Icon name="terminal" />
                <span className="grow">{includeExisting ? "병합 결과" : "시작 옵션"}</span>
                {!st.externalFrame && plan && preview !== merged && !empty && (
                  <Btn
                    cls="flat mini"
                    onClick={() => {
                      toggle(!see);
                      cancelCopy();
                    }}
                  >
                    {see ? "조합만" : "기존 포함"}
                  </Btn>
                )}
              </div>
              {game && (warnings.length > 0 || pending.length > 0) && <div className="warn launchIssues">
                {beforeOnly.length > 0 && <div><strong>현재 시작 옵션</strong> · {beforeOnly.join(" / ")}</div>}
                {retained.length > 0 && <div><strong>{unchanged ? "현재 시작 옵션" : "적용 후에도 남는 문제"}</strong> · {retained.join(" / ")}</div>}
                {afterOnly.length > 0 && <div><strong>적용 예정</strong> · {afterOnly.join(" / ")}</div>}
              </div>}
              {current?.disk && <div className="warn">{diskWarning}</div>}
              {failure && <div role="alert" className="warn">
                <strong>{failure.undo ? "복원 확인 필요" : "적용 확인 필요"}</strong> · {failure.message}
                <div>Steam 게임 속성 → 일반 → 시작 옵션을 다시 열어 확인하세요.</div>
                {!failure.undo && <div>{includeExisting
                  ? "비어 있다면 아래 병합 결과를 확인하고 ‘복사’ 후 직접 붙여 넣으세요."
                  : "기존 옵션을 따로 보관하고 ‘복사’한 명령과 비교하세요. 기존 값을 덮어쓰지 마세요."}</div>}
              </div>}
              {empty ? (
                <div className="hint">
                  {st.externalFrame || st.lsfgProfile ? "FSR을 켜면 시작 옵션을 만들 수 있습니다." : "FSR이나 프레임 생성 도구를 선택하세요."}
                </div>
              ) : (
                <>
                  {raw && <div className="code">{raw}</div>}
                  {reason && !current?.disk && <div className="warn">{reason}</div>}
                  <Row cls="actions">
                    <Btn onClick={() => void copyTo()} disabled={!raw || !!unknownFrame}>
                      <Icon name={copied ? "apply" : "copy"} />
                      {copied ? "복사됨" : "복사"}
                    </Btn>
                    <Btn
                      cls="primary"
                      disabled={!!game && (!writable || !plan || !!requirement || unchanged)}
                      onClick={() => {
                        if (game) change();
                        else {
                          setHistoryPath("");
                          setCarry(true);
                          setTab(1);
                        }
                      }}
                    >
                      <Icon name={game ? "apply" : "pad"} />
                      {!game ? "게임 선택" : unchanged ? (failure || (prev?.pending && prev.after === current?.value) ? "저장 확인 필요" : requirement || lsfg ? "설정 확인 필요" : "적용됨") : "게임에 적용"}
                    </Btn>
                  </Row>
                  {game && !!requirement && !reason && (
                    <div className="hint">
                      {lsfg?.block && requirement === lsfg.message
                        ? "LSFG 설정을 확인한 뒤 다시 읽으세요."
                        : requirement}
                    </div>
                  )}
                </>
              )}
              {game && (
                <>
                  <div className="rule" />
                  <Btn cls="line thin flat" onClick={() => {
                    if (loadedAccount !== account()) void refresh(true);
                    else void load(game, false, undefined, true);
                  }}>
                    <Icon name="refresh" size={14} />
                    <span className="grow">{current === undefined ? "읽는 중…" : "시작 옵션 다시 읽기"}</span>
                  </Btn>
                  {canUndo ? (
                    <Btn cls="line thin" disabled={!writable} onClick={() => change(true)}>
                      <Icon name="restore" size={14} />
                      <span className="grow">원래 시작 옵션 복원</span>
                    </Btn>
                  ) : prev && current && !current.disk ? (
                    <Btn cls="line thin" onClick={discard}>
                      <Icon name="box" size={14} />
                      기존 백업 확인
                    </Btn>
                  ) : null}
                </>
              )}
            </div>
          </>
        )}
      </Focusable>
    </div>
  );
}

function PluginTitle() {
  useLanguage();
  return (
    <div
      style={{
        display: "flex",
        gap: 8,
        alignItems: "center",
        whiteSpace: "nowrap",
        fontWeight: 650,
        fontSize: 16,
        width: "100%",
        color: "#eef6fa",
      }}
    >
      {manifest.name} <span style={{ fontSize: 11, color: "#9bb4c4", fontWeight: 500 }}>v{pkg.version}</span>
      <DialogButton aria-label="관리" onOKActionDescription="관리" onClick={()=>toggleManagement?.()}
        style={{display:"flex",alignItems:"center",justifyContent:"center",marginLeft:"auto",minWidth:32,width:32,height:32,padding:0,borderRadius:7}}>
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
          <path d="M10 2h4l.7 2.6 2.1 1.2 2.6-.7 2 3.5-1.9 2v2.8l1.9 2-2 3.5-2.6-.7-2.1 1.2L14 22h-4l-.7-2.6-2.1-1.2-2.6.7-2-3.5 1.9-2v-2.8l-1.9-2 2-3.5 2.6.7 2.1-1.2Z"/>
          <circle cx="12" cy="12" r="3.3"/>
        </svg>
      </DialogButton>
    </div>
  );
}

export default definePlugin(() => {
  const stopLanguage = watchLanguage();
  initOverlay();
  const stopOpti = startOpti();
  return {onDismount:() => { stopLanguage(); try { stopOpti(); } finally { stopOverlay(); } },
  name: manifest.name,
  titleView: <PluginTitle />,
  icon: <Icon name="mark" size={21} />,
  content: <Panel />,
};});
