import { definePlugin, toaster } from "@decky/api";
import { useEffect, useRef, useState } from "react";
import manifest from "../plugin.json";
import pkg from "../package.json";
import { Btn, Icon, Row, ask } from "./components";
import { Games, Manage, Options } from "./panels";
import { combine, forProfile, lsfgIssue, parts, settings, type Settings, type Status, type Plan } from "./commands";
import {
  account,
  appPage,
  backup,
  canSet,
  commit,
  copy,
  diskWarning,
  forget,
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
function Panel() {
  const [tab, setTab] = useState(0);
  const [historyPath, setHistoryPath] = useState("");
  const [games, setGames] = useState<Game[]>([]);
  const [game, pick] = useState<Game>();
  const [stored, set] = useState(() => prefs());
  const [st, show] = useState<Status>();
  const s = forProfile(stored, st);
  const [current, received] = useState<Snapshot | null>();
  const [fault, error] = useState("");
  const [busy, setBusy] = useState("");
  const [checking, setChecking] = useState(false);
  const [checked, setChecked] = useState("");
  const [copied, check] = useState(false);
  const [msg, display] = useState("");
  const [see, toggle] = useState(false);
  const [carry, setCarry] = useState(false);
  const gen = useRef(0),
    statusRequest = useRef(0),
    copyRequest = useRef(0),
    lock = useRef(false),
    note = useRef(0),
    copyTimer = useRef(0);
  const id = game?.id || 0;
  const [loadedAccount, setLoadedAccount] = useState(account);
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
  async function load(g?: Game, change = false, draft?: Settings) {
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
    const fetchOptions = g ? read(g) : Promise.resolve(null);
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
      received(owner === account() ? got : null);
    }
  }
  async function refresh(first = false) {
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
  function update(v: Partial<Settings>) {
    if (account() !== loadedAccount) {
      void refresh(true);
      tell("Steam 계정이 바뀌어 설정을 다시 읽습니다.");
      return;
    }
    if (st?.lsfgProfile && (v.renderer !== undefined || v.mlfg !== undefined)) return;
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
  const writable = !!game && canSet(game);
  if (st)
    try {
      preview = parts(s, st).standalone;
      if (game) {
        if (current === null) reason = "Steam 시작 옵션을 읽지 못했습니다. 복사하거나 새로고침하세요.";
        else if (current?.disk) reason = diskWarning;
        else if (current?.launcher) reason = "이 바로가기는 별도 런처에서 설정해 주세요.";
        else if (external) reason = "Steam에서 다른 변경이 감지됐습니다. 기존 백업을 확인하세요.";
        else if (current) {
          plan = combine(prev?.before ?? current.value, s, st);
          if (!writable) reason = "Steam 쓰기 API가 없습니다. 복사를 사용하세요.";
        }
      }
    } catch (e) {
      reason = problem(e);
    }
  const requirement = st ? blocked(s, st) : "";
  const lsfg = st && lsfgIssue(s.renderer, st);
  const merged = plan?.text;
  const canUndo = applied && !current?.disk;
  const unchanged = !!current && merged === current.value;
  async function verifyProfile() {
    const serial = gen.current;
    const request = ++statusRequest.current;
    const fresh = await statusFor(id);
    if (serial !== gen.current || request !== statusRequest.current)
      throw Error("선택한 게임이나 설치 상태가 바뀌었습니다. 다시 확인하세요.");
    if ((fresh.lsfgProfile === true) !== (st?.lsfgProfile === true)) {
      show(fresh);
      check(false);
      throw Error("LSFG-VK 자동 적용 설정이 바뀌었습니다. 시작 옵션을 다시 확인하세요.");
    }
    return fresh;
  }
  function change(undo = false) {
    const next = undo ? prev?.before : merged;
    if (!game || !writable || !current || current.disk || next == null || (!undo && requirement)) return;
    const opened = gen.current;
    ask(
      (undo ? "시작 옵션 복원" : "시작 옵션 적용") + " · " + game.name,
      <>
        <div className="muted">현재 옵션</div>
        <div className="code">{current.value || "비어 있음"}</div>
        <div className="pos">{undo ? "복원할 원본" : "적용할 옵션"}</div>
        <div className="code">{next || "비어 있음"}</div>
        {!undo && plan && plan.changes.length > 0 && (
          <div className="warn">교체되는 기존 항목 · {plan.changes.join(", ")}</div>
        )}
        {!undo && lsfg && <p className="warn">{lsfg.message}</p>}
        <p>
          {undo ? "복원 후 이 게임의 백업을 지웁니다." : "원래 시작 옵션을 이 기기에 백업합니다."} 다음 게임
          실행부터 적용됩니다.
        </p>
      </>,
      undo ? "복원" : "적용",
      () =>
        void work("Steam 저장 확인 중", async () => {
          if (opened !== gen.current) throw Error("선택한 게임이 바뀌었습니다. 다시 확인하세요.");
          try {
            if (!undo) {
              const fresh = await verifyProfile();
              const missing = blocked(s, fresh);
              if (missing) throw Error(missing);
              const newIssue = lsfgIssue(s.renderer, fresh);
              if (newIssue && newIssue.message !== lsfg?.message) throw Error(newIssue.message);
              if (!st || parts(s, fresh).standalone !== preview)
                throw Error("설치 경로가 바뀌었습니다. 다시 확인하세요.");
            }
            await commit(game, current.value, next, undo, loadedAccount, prev);
            tell(game.name + (undo ? " 시작 옵션을 복원했습니다." : " 시작 옵션을 적용했습니다."));
            toggle(false);
          } finally {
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
        <div className="code">{prev.before || "비어 있음"}</div>
        <p>Steam의 현재 옵션은 유지합니다. 이 백업을 지우면 위 값으로 자동 복원할 수 없습니다.</p>
      </>,
      "백업만 삭제",
      () => {
        if (opened !== gen.current) {
          tell("선택한 게임이 바뀌었습니다. 다시 확인하세요.");
          return;
        }
        if (loadedAccount !== account()) {
          tell("Steam 계정이 바뀌었습니다. 게임을 다시 선택하세요.");
          return;
        }
        if (!forget(game, prev)) tell("백업이 변경됐거나 삭제되지 않았습니다. 다시 확인하세요.");
        void load(game);
      },
      true,
    );
  }
  const raw = see && plan ? plan.text : preview;
  async function copyTo() {
    const request = ++copyRequest.current;
    const serial = gen.current;
    const valid = () => request === copyRequest.current && serial === gen.current;
    try {
      if (game) {
        const fresh = await verifyProfile();
        if (!valid()) return;
        if (see && plan && current) await verifySource(game, current.value, loadedAccount, false, prev);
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
    <div className="dfsr">
      <style>{css}</style>
      <Row cls="tabs">
        {(["tune", "pad", "tune", "box"] as const).map((key, i) => (
          <Btn
            key={i}
            cls={"tab " + (tab === i ? "active" : "flat")}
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
            {key !== "tune" && <Icon name={key} size={14} />}
            {["조합", "게임", "오버레이", "관리"][i]}
          </Btn>
        ))}
      </Row>
      <div className="stack">
        {fault && <div className="warn">{fault}</div>}
        {msg && (
          <div role="status" className="hint">
            {msg}
          </div>
        )}
        {busy ? (
          <div className="card heading">{busy}…</div>
        ) : tab === 2 ? (<OverlayPanel/>) : tab === 1 ? (
          <>
            {carry && (
              <div className="hint">현재 조합을 가져올 게임을 선택하세요. 적용 전에 확인할 수 있습니다.</div>
            )}
            <Games key={historyPath} historyPath={historyPath} games={games} selected={game} choose={choose} refresh={() => void refresh()} />
          </>
        ) : !st ? (
          fault ? (
            <Btn onClick={() => void refresh(true)}>다시 연결</Btn>
          ) : (
            <div className="hint">설치 상태를 확인하고 있습니다…</div>
          )
        ) : tab === 3 ? (
          <Manage
            status={st}
            setup={() => manage()}
            erase={() => manage(true)}
            games={() => {setHistoryPath(st.path); setTab(1);}}
            refresh={() => void refreshStatus()}
            checking={checking}
            checked={checked}
          />
        ) : (
          <>
            <Btn cls="game" onClick={() => {cancelCopy();setHistoryPath("");setTab(1);}}>
              <span className="tile">
                <Icon name="pad" size={21} />
              </span>
              <span className="grow">
                <span className="gname">{game?.name || "게임 선택"}</span>
                <span className="detail">
                  {game
                    ? (game.shortcut ? "비 Steam" : "Steam") + " · " + id + (game.running ? " · 실행 중" : "")
                    : "선택 없이도 복사할 수 있어요"}
                </span>
              </span>
              <Icon name="right" size={15} />
            </Btn>
            <Options s={s} status={st} update={update} setup={() => manage()} manage={() => setTab(3)} />
            <div className="card">
              <div className="h heading">
                <Icon name="terminal" />
                <span className="grow">{see && plan ? "병합 결과" : "시작 옵션"}</span>
                {plan && preview !== merged && !empty && (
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
              {current?.disk && <div className="warn">{diskWarning}</div>}
              {empty ? (
                <div className="hint">
                  {st.lsfgProfile ? "FSR을 켜면 시작 옵션을 만들 수 있습니다." : "FSR이나 프레임 생성 도구를 선택하세요."}
                </div>
              ) : (
                <>
                  {preview && <div className="code">{raw}</div>}
                  {reason && !current?.disk && <div className="warn">{reason}</div>}
                  {s.renderer === "manual" && lsfg && <div className="warn">{lsfg.message}</div>}
                  <Row cls="actions">
                    <Btn onClick={() => void copyTo()} disabled={!preview}>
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
                      {!game ? "게임 선택" : unchanged ? (requirement || lsfg ? "설정 확인 필요" : "적용됨") : "게임에 적용"}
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
                    else void load(game);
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
      </div>
    </div>
  );
}

export default definePlugin(() => {
  initOverlay();
  return {onDismount:stopOverlay,
  name: manifest.name,
  titleView: (
    <div
      style={{
        display: "flex",
        gap: 8,
        alignItems: "center",
        whiteSpace: "nowrap",
        fontWeight: 650,
        fontSize: 16,
        color: "#eef6fa",
      }}
    >
      {manifest.name} <span style={{ fontSize: 11, color: "#9bb4c4", fontWeight: 500 }}>v{pkg.version}</span>
    </div>
  ),
  icon: <Icon name="mark" size={21} />,
  content: <Panel />,
};});
