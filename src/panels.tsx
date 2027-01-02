import { gameSearchText } from "./opti/gameSearch";
import { AppliedGames, type RestoreCombo } from "./AppliedGames";
import { LanguagePicker } from "./locale/LanguagePicker";
import { TextField } from "@decky/ui";
import { useLayoutEffect, useRef, useState } from "react";
import { Btn, Icon, Row, Select, Toggle } from "./components";
import { lsfgIssue, models, type Model, type Settings, type Status } from "./commands";
import { backup, usesDll, type Game, type Snapshot } from "./steam";

const modelTargets: Record<Model, string> = {
  int8_lite: "스팀덱 추천 · 경량 모델",
  int8_rdna2: "RDNA 2 GPU용",
  int8: "RDNA 3 GPU용",
  fp8: "RDNA 4 GPU용",
  auto: "Proton과 DLL에 맡김",
};

function ProtonHint({ tool, status }: { tool: Snapshot["tool"] | null; status: Status }) {
  // "Latest" folders can be updated in place. Never pick a build just because it is installed.
  const key = (name: string) => name.toLowerCase().replace(/[ _-]/g, "");
  const matches = tool && status.protons?.filter(p => key(p) === key(tool.name) || key(p) === key(tool.display));
  const folder = matches?.length === 1 ? matches[0] : undefined;
  const version = folder && status.protonVersions?.[folder];
  return <div className="hint protonHint">
    {tool ? <span translate="no">{tool.display}{version && !tool.display.includes(version) && " · " + version}</span>
      : "Steam 호환 도구 미확인"}
    {(!folder || !status.protonFsr?.[folder]) && <span className="detail warntext">FSR 4 지원 확인 필요</span>}
  </div>;
}

export function Options({
  view,
  tool,
  checkingFrame,
  uncertainFrame,
  s,
  update,
  status,
  manage,
  setup,
  checking,
}: {
  view: {advanced:boolean};
  tool?: Snapshot["tool"] | null;
  checkingFrame: boolean;
  uncertainFrame: boolean;
  s: Settings;
  status: Status;
  update: (v: Partial<Settings>) => void;
  manage: () => void;
  setup: () => void;
  checking?: boolean;
}) {
  const [more, setMore] = useState(view.advanced);
  useLayoutEffect(() => { view.advanced = more; }, [more,view]);
  const managed = !!status.externalFrame || status.lsfgProfile === true;
  const needs = s.fsr && !s.builtin && status.state !== "installed";
  return (
    <>
      <div className="card main fsrSettings">
        <Toggle label={s.builtin ? "FSR 4" : "FSR 4.1.2"} icon="mark" cls="title" checked={s.fsr} change={(fsr) => update({ fsr })}
          sub={s.fsr && !needs && <span className="pos">{s.builtin ? "Proton 기본 DLL 사용" : "✓ 공용 DLL 설치됨"}</span>} />
        {s.fsr && (
          <>
            {tool !== undefined && <ProtonHint tool={tool} status={status} />}
            {needs && (
              status.state === "missing" ? (
                <Btn cls="primary download" disabled={checking} onClick={setup}>
                  <Icon name="get" />
                  {checking ? "확인 중…" : "DLL 설치 · 42.8 MiB 다운로드"}
                </Btn>
              ) : (
                <Btn cls="red" onClick={manage}>
                  DLL 상태 확인 <Icon name="right" />
                </Btn>
              )
            )}
            <div className="rule" />
            <Select
              label="업스케일러 모델"
              value={s.model}
              options={models}
              descriptions={modelTargets}
              change={(v) => update({ model: v as Model })}
            />
            {(s.model === "fp8" || s.model === "int8") && (
              <div className="hint warntext">
                {s.model === "fp8" ? "FP8은 RDNA 4용입니다." : "INT8은 RDNA 3용입니다."} 스팀덱은 Lite 또는
                RDNA2를 권장합니다.
              </div>
            )}
            <Toggle label="버전 표시" checked={s.hud} change={(hud) => update({ hud })} />
            <div className="rule" />
            <Btn cls="line thin flat advancedToggle" expanded={more} onClick={() => setMore(!more)}>
              <span className="grow">고급 옵션{s.mlfg ? " · MLFG" : ""}</span>
              <Icon name={more ? "up" : "down"} size={14} />
            </Btn>
            {more && (
              <>
                <Toggle
                  label="Proton 기본 DLL"
                  checked={s.builtin}
                  change={(builtin) => update({ builtin })}
                />
                <div className="hint">
                  {s.builtin
                    ? "DLL 버전은 게임에 지정된 Proton에 따라 달라집니다."
                    : "공용 DLL 경로를 직접 지정합니다."}
                </div>
                {s.model !== "auto" && (
                  <Toggle
                    label="FSR4_MODEL 별칭 사용"
                    checked={s.alias}
                    change={(alias) => update({ alias })}
                  />
                )}
                {s.renderer === "keep" && !managed ? (
                  <>
                    <Toggle label="AMD MLFG 요청" disabled={checkingFrame} checked={s.mlfg} change={(mlfg) => update({ mlfg })} />
                    <div className="hint">게임과 GPU의 프레임 생성 지원이 필요합니다.</div>
                  </>
                ) : (
                  <div className="hint">다른 프레임 생성 도구를 사용 중일 때는 MLFG를 끕니다.</div>
                )}
              </>
            )}
          </>
        )}
      </div>
      <FrameControls s={s} status={status} update={update} checking={checkingFrame} uncertain={uncertainFrame} />
    </>
  );
}

export function FrameControls({s, status, update, opti = false, checking = false, uncertain = false}: {
  uncertain?: boolean;
  checking?: boolean;
  s: Settings; status: Status; update: (v: Partial<Settings>) => void; opti?: boolean;
}) {
  const { externalFrame, lsfgProfile } = status;
  const managed = !!externalFrame || lsfgProfile === true;
  const conflict = externalFrame === "multiple" || (externalFrame === "mako" && lsfgProfile === true);
  const checkLsfg = (lsfgProfile === true || externalFrame === "lsfg") &&
    (!status.lsfgLayer || status.lsfgDll !== true);
  const issue = lsfgIssue(s.renderer, status);
  return (
    <div className={checking ? "card frameChecking" : managed ? "card frameManaged" : "card"}
      role={checking || managed ? "status" : undefined}>
      <div className="h heading">
        <Icon name="spark" />
        <span className="grow">프레임 생성</span>
        {checking && <span className={uncertain ? "tag buildFlag" : "tag"}>{uncertain ? "확인 필요" : "확인 중"}</span>}
        {!checking && managed && <span className={conflict ? "tag buildFlag" : "tag"}>
          {conflict ? "프레임 생성 중복" : externalFrame === "mako" ? "MAKO 명령 유지" :
            externalFrame === "lsfg" && lsfgProfile ? "LSFG-VK 명령 + 자동 등록" :
            externalFrame === "lsfg" ? "LSFG-VK 명령 유지" : "LSFG-VK 자동 등록"}
        </span>}
      </div>
      {!checking && managed ? (
        <>
          <div className={conflict ? "hint warntext" : "hint"}>
            {conflict
              ? "프레임 생성 설정이 겹칩니다. 기존 명령어를 유지하므로 해당 플러그인에서 하나만 남겨 주세요."
              : externalFrame
                ? "기존 명령어를 유지합니다. 변경하려면 해당 플러그인에서 해제한 뒤 다시 읽으세요."
                : "Decky LSFG-VK 플러그인에서 이 게임에 자동 적용을 설정했습니다."}
            {!externalFrame && !checkLsfg && " 변경하려면 해당 플러그인에서 자동 적용을 해제하세요."}
          </div>
          {checkLsfg && (
            <div className="hint warntext">Decky LSFG-VK에서 레이어와 Lossless Scaling DLL 설치 상태를 확인하세요.</div>
          )}
        </>
      ) : (
        <>
          <Row cls="seg">
            {(["keep", "mako", "lsfg"] as const).map((k, i) => (
              <Btn
                key={k}
                disabled={checking || (opti && k !== "keep" && (
                  (lsfgProfile == null && !(k === "mako" && status.lsfgAbsent)) ||
                  (k === "mako" ? !status.mako : !status.lsfg || !status.lsfgLayer || status.lsfgDll !== true)
                ))}
                cls={!checking && k === s.renderer ? "active" : "flat"}
                pressed={!checking && k === s.renderer}
                onClick={() => update({ renderer: k })}
              >
                {["추가 안 함", "MAKO", "LSFG-VK"][i]}
              </Btn>
            ))}
          </Row>
          {checking && <div className="hint">{uncertain
            ? "기존 프레임 생성 명령어를 확인하려면 시작 옵션을 다시 읽어 주세요."
            : "기존 실행 명령어 확인 중…"}</div>}
          {!checking && s.renderer === "mako" && (
            <div className="hint">
              {status.mako
                ? "mako-run을 사용합니다. 배율과 화질은 MAKO에서 설정하세요."
                : "MAKO 플러그인에서 렌더러를 먼저 설치하세요."}
            </div>
          )}
          {!checking && s.renderer === "lsfg" && <div className={issue ? "hint warntext" : "hint"}>
            {issue?.message || "~/.lsfg %command%"}
          </div>}
        </>
      )}
    </div>
  );
}

export type GamePicker = {
  carry: boolean;
  saved?: {search:string; filter:number; limit?:number};
};

export function Games({
  picker,
  names,
  shortcutsMissing,
  buildNotice,
  updates,
  historyPath,
  games,
  selected,
  choose,
  refresh,
}: {
  picker?: GamePicker;
  names: Record<string,string>;
  shortcutsMissing: boolean;
  buildNotice: string;
  updates: (id: string) => boolean;
  historyPath: string;
  games: Game[];
  selected?: Game;
  choose: (g?: Game) => void;
  refresh: () => Promise<void> | void;
}) {
  const [search, query] = useState(picker?.saved?.search ?? "");
  const [limit, page] = useState<number | undefined>(picker?.saved?.limit);
  const list = useRef<HTMLDivElement>(null);
  const nextPage = useRef<number | null>(null);
  const refreshLock = useRef(false);
  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter] = useState(historyPath ? 3 : picker?.saved?.filter ?? 0);
  useLayoutEffect(() => {
    if (picker) picker.saved = {search,filter,limit};
  }, [picker,search,filter,limit]);
  const updated = games.filter(g => !g.shortcut && updates(String(g.id)));
  const term = gameSearchText(search);
  const visible = (filter === 4 ? updated : games).filter(
    (g) =>
      (filter === 3 ? dllHistory(g, historyPath) : filter === 4 || !filter || (filter === 1 ? !!backup(g) : g.shortcut)) &&
      (gameSearchText(g.name).includes(term) || String(g.id).includes(term) ||
        (!g.shortcut && gameSearchText(names[g.id] ?? "").includes(term))),
  );
  const caption = filter === 3 ? "DLL 적용 기록" : filter === 4 ? "업데이트 감지" : filter === 1 ? "백업 있음" : filter === 2 ? "비 Steam" : "설치된 게임";
  // The opener restores focus to .game.active. Include its page on entry,
  // even if the library finished loading after this view mounted.
  const selectedIndex = selected ? visible.findIndex((g) => g.id === selected.id) : -1;
  const shown = limit ?? Math.max(1, Math.ceil((selectedIndex + 1) / 15)) * 15;
  useLayoutEffect(() => {
    const first = nextPage.current;
    nextPage.current = null;
    if (first === null) return;
    const row = list.current?.querySelectorAll<HTMLButtonElement>("button.game")[first];
    row?.focus();
    row?.scrollIntoView({ block: "nearest" });
  }, [shown]);
  const refreshGames = async () => {
    if (refreshLock.current) return;
    refreshLock.current = true;
    setRefreshing(true);
    try {
      await refresh();
    } finally {
      refreshLock.current = false;
      setRefreshing(false);
    }
  };
  return (
    <>
      <Row>
        <div className="heading grow">{caption} · {visible.length}</div>
        <Btn cls="mini pickerRefresh" pending={refreshing} onClick={() => void refreshGames()}>
          <Icon name="refresh" size={14} />
          {refreshing ? "확인 중…" : "새로고침"}
        </Btn>
      </Row>
      {shortcutsMissing && <div className="warn" role="status">비 Steam 게임 목록에 Steam이 응답하지 않았습니다. 마지막으로 읽은 목록을 표시합니다. 새로고침하세요.</div>}
      {buildNotice && <div className="warn">{buildNotice}</div>}
      {filter === 3 && <div className="hint">현재 계정에서 이 공용 DLL을 사용한 설치 게임만 표시합니다. 다른 계정과 삭제한 게임은 제외됩니다.</div>}
      <TextField
        value={search}
        placeholder="게임 이름 또는 App ID"
        bShowClearAction
        onChange={(e) => {
          query(e.target.value);
          page(15);
        }}
      />
      <Row cls="seg">
        {["전체", "백업 있음", "비 Steam"].map((v, i) => (
          <Btn
            key={i}
            cls={filter === i ? "active" : "flat"}
            pressed={filter === i}
            onClick={() => {
              setFilter(i);
              page(15);
            }}
          >
            {v}
          </Btn>
        ))}
      </Row>
      {!historyPath && (updated.length > 0 || filter === 4) && (
        <Btn cls={"line thin " + (filter === 4 ? "active" : "flat")} pressed={filter === 4} onClick={() => {
          setFilter(filter === 4 ? 0 : 4);
          page(15);
        }}>
          <Icon name="refresh" size={15}/>
          <span className="grow">{filter === 4 ? "전체 게임으로 돌아가기" : "업데이트된 게임만 보기"}</span>
          <span className="badge buildFlag">{updated.length}개</span>
        </Btn>
      )}
      <Btn cls="line" onClick={() => choose()}>
        <Icon name="copy" />
        <span className="grow">게임 선택 없이 조합</span>
        <Icon name="right" size={14} />
      </Btn>
      {!!visible.length && (
        <div ref={list} className="stack">
          {visible.slice(0, shown).map((g) => (
            <Btn key={g.id} cls={"game " + (g.id === selected?.id ? "active" : "")} onClick={() => choose(g)}>
              <Icon name={g.id === selected?.id ? "check" : "pad"} />
              <span className="grow">
                <span className="gname" data-picker-id={(g.shortcut ? "shortcut:" : "app:") + g.id}>{g.name}</span>
                <span className="detail">
                  {g.shortcut ? "비 Steam" : "Steam"} · {g.id}
                  {filter === 3 && usesDll(backup(g), historyPath, true) ? " · 백업에만 사용" : backup(g) ? " · 백업 있음" : ""}
                  {!g.shortcut && updates(String(g.id)) && <span className="badge warntext"> · 업데이트</span>}
                </span>
              </span>
              {g.running && <span className="tag">실행 중</span>}
              <Icon name="right" size={13} />
            </Btn>
          ))}
        </div>
      )}
      {!visible.length && (
        !games.length && refreshing ? <div className="hint" role="status">확인 중…</div> :
        <div className="hint">
          {filter === 4 && !updated.length ? buildNotice ? "표시할 업데이트 정보가 없습니다." : "모든 업데이트를 확인했습니다." : games.length ? "일치하는 게임이 없습니다." : "Steam 라이브러리를 연 뒤 새로고침해 주세요."}
        </div>
      )}
      {visible.length > shown && (
        <Btn onClick={() => {
          nextPage.current = shown;
          page(shown + 15);
        }}>더 보기 · {visible.length - shown}개 남음</Btn>
      )}
    </>
  );
}
export function Manage({
  library,
  restoreCombo,
  status: st,
  setup,
  erase,
  refresh,
  checking,
  checked,
  games,
}: {
  library: Game[];
  restoreCombo: RestoreCombo;
  status: Status;
  setup: () => void;
  erase: () => void;
  refresh: (review?: Game) => Promise<void>;
  checking: boolean;
  checked: string;
  games: () => void;
}) {
  return (
    <AppliedGames games={library} restoreCombo={restoreCombo} checked={checked} checking={checking} refresh={refresh} setup={setup}>
      <LanguagePicker />
      <SharedDll key={st.state + st.path} status={st} setup={setup} erase={erase} games={games} checking={checking} library={library} />
    </AppliedGames>
  );
}

function dllHistory(g: Game, path: string) {
  const record = backup(g);
  return usesDll(record, path) || usesDll(record, path, true);
}

function SharedDll({ status: st, setup, erase, games, checking, library }: {
  library: Game[];
  status: Status;
  setup: () => void;
  erase: () => void;
  games: () => void;
  checking: boolean;
}) {
  const [open, setOpen] = useState(false);
  const installed = st.state === "installed";
  const details = !installed || open;
  const refs = details ? library.filter(g => dllHistory(g, st.path)) : [];
  return (
    <div className="card main stack">
      <div className="h heading">
        <Icon name="box" />
        <span className="grow">FSR 4.1.2 DLL</span>
        <span className="tag">
          {installed ? "설치됨" : st.state === "missing" ? "미설치" : "확인 필요"}
        </span>
      </div>
      {installed && (
        <>
          <div className="muted">SHA-256 검증 완료 · 81.7 MiB</div>
          <Btn cls="line" expanded={open} onClick={() => setOpen(v => !v)}>
            <span className="grow">공용 DLL 관리</span>
            <Icon name={open ? "up" : "down"} size={14} />
          </Btn>
        </>
      )}
      {details && <>
        <div className="mono">{st.path}</div>
        {!installed && <div className="muted">
          {st.state === "missing"
            ? "설치할 때 AMD 서버에서 42.8 MiB를 받아 검증합니다. 설치 후 크기는 81.7 MiB입니다."
            : st.message}
        </div>}
        {refs.length > 0 && (
          <Btn cls="mini" onClick={games}>
            이 DLL을 사용한 게임 · {refs.length}개 <Icon name="right" size={14} />
          </Btn>
        )}
        {installed ? (
          <Btn cls="red" disabled={checking} onClick={erase}>
            <Icon name="trash" />
            {checking ? "확인 중…" : "공용 DLL 삭제"}
          </Btn>
        ) : st.state === "missing" ? (
          <Btn cls="primary download" disabled={checking} onClick={setup}>
            <Icon name="get" />
            {checking ? "확인 중…" : "공용 DLL 설치"}
          </Btn>
        ) : null}
      </>}
    </div>
  );
}
