import { language } from "./locale/language";
import { LiveStatus, useBuilds } from "./Diagnostics";
import { reconcile } from "./layers";
import { call } from "@decky/api";
import { t } from "./locale";
import { toaster } from "./locale/toast";
import { Focusable } from "@decky/ui";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ask, Btn, Icon } from "./components";
import { CommandText } from "./CommandText";
import { LaunchChanges } from "./LaunchPreview";
import {
  library,
  account,
  backedGames,
  backup,
  canSet,
  matchesApplied,
  read,
  response,
  running,
  statusFor,
  type Game,
} from "./steam";
import { listAllGames } from "./opti/api";
import { openManager } from "./opti/navigation";
import { available, games as eclipseGames, restore, useRestoreBlocked } from "./eclipse/Content";
import { syncLaunch } from "./eclipse/launch";
import { Settings, RunningApps } from "./overlay/util/settings";
import { inspectOptions, launchChanges, launchLabels, type Status } from "./commands";

type Entry = {
  id: string;
  name: string;
  game?: Game;
  undo?: ReturnType<typeof backup>;
  opti: Awaited<ReturnType<typeof listAllGames>>;
  eclipse?: Awaited<ReturnType<typeof eclipseGames>>[number];
  level?: number;
};
const changed = "dfsr-recovery-changed";
export function notifyRecoveryChange() {
  window.dispatchEvent(new Event(changed));
}
let busy = false;
const conflict = "기록이 바뀌었습니다. 새로고침 후 다시 확인하세요.";
const profiles = async () => {
  if (!await Settings.flushForManagement()) throw Error("오버레이 저장 결과를 확인하지 못했습니다.");
  const saved = await call<[], Record<string, { overwrite: boolean; index: number }>>(
    "overlay_game_profiles",
  );
  const normalized: Record<string, { overwrite: boolean; index: number }> = {};
  // A signed shortcut ID and its unsigned form may both exist in old files.
  // The backend cannot safely delete just one of them.
  const duplicates = new Set<string>();
  for (const [key, profile] of Object.entries(saved)) {
    const id = RunningApps.normalizeId(key);
    if (id === "0") continue;
    if (id in normalized) duplicates.add(id);
    else normalized[id] = profile;
  }
  return { normalized, duplicates };
};
async function scan<T>(request: Promise<T>, ms: number) {
  let timer: number | undefined;
  try {
    return await Promise.race([
      request,
      new Promise<never>((_, fail) => {
        timer = window.setTimeout(() => fail(Error("조회 시간 초과")), ms);
      }),
    ]);
  } finally {
    window.clearTimeout(timer);
  }
}
async function collect(previousGames: Game[]) {
  const owner = account(),
    rows = new Map<string, Entry>(),
    warnings: string[] = [];
  // Steam may finish installing, stop a game, or remove a shortcut while
  // the Decky panel remains open. Do not use the combo tab's stale library.
  const games = await scan(library(false), 3500).catch(() => {
    warnings.push("Steam 게임 목록을 다시 읽지 못했습니다.");
    return previousGames;
  });
  if (owner !== account()) throw Error(conflict);
  function row(id: string, name: string) {
    if (/^-\d+$/.test(id)) id = RunningApps.normalizeId(id);
    let item = rows.get(id);
    if (!item) {
      const game = games.find((g) => String(g.id) === id);
      item = { id, name: game?.name || name, game, opti: [] };
      rows.set(id, item);
    }
    return item;
  }
  try {
    for (const g of backedGames()) {
      const item = row(String(g.id), g.name);
      if (item.game?.shortcut !== g.shortcut) item.game = undefined;
      item.undo = backup(g);
    }
  } catch {
    warnings.push("시작 옵션 기록 확인 실패");
  }
  const [op, ec, hud] = await Promise.allSettled([
    scan(listAllGames(), 30000),
    scan(
      available().then((ok) => (ok ? eclipseGames() : null)),
      15000,
    ),
    scan(profiles(), 6000),
  ]);
  if (op.status === "fulfilled") {
    const failed = op.value.filter(o => o.scan_failed).length;
    if (failed) warnings.push(t("옵티에서 확인할 폴더 읽기 오류") + " · " + failed);
    for (const o of op.value) {
      if (o.scan_failed) continue;
      // A missing proxy is recoverable only when the backend validated its prior install record.
      if (o.managed || o.pending_launch_dir || (o.incomplete_install && o.recorded_version))
        row(o.appid || "path:" + o.path, o.name).opti.push(o);
    }
  } else warnings.push("OptiScaler 확인 실패");
  if (ec.status === "fulfilled") {
    if (!ec.value) warnings.push("이클립스 기록은 단독 플러그인에서 확인하세요.");
    for (const e of ec.value ?? []) if (e.installed || e.launch_pending || e.restore_pending) row(e.appid, e.name).eclipse = e;
  } else warnings.push("이클립스 확인 실패");
  if (hud.status === "fulfilled") {
    if (hud.value.duplicates.size)
      warnings.push(`오버레이 기록이 중복된 게임 ${hud.value.duplicates.size}개는 복구할 수 없습니다. 앱 ID ${[...hud.value.duplicates].slice(0,3).join(", ")}`);
    for (const [id, p] of Object.entries(hud.value.normalized))
      if (
        /^[1-9]\d*$/.test(id) &&
        Number(id) <= 0xffffffff &&
        !hud.value.duplicates.has(id) &&
        p?.overwrite === true &&
        Number.isInteger(p.index) &&
        p.index >= 0 &&
        p.index <= 4
      )
        row(id, "Steam · " + id).level = p.index;
  } else warnings.push("오버레이 확인 실패");
  if (owner !== account()) throw Error(conflict);
  const items = [...rows.values()].sort((a, b) =>
    Number(needsReview(b)) - Number(needsReview(a)) || a.name.localeCompare(b.name, language()));
  return { owner, warnings, items };
}

type OptiEntry = Entry["opti"][number];
type RecoveryTarget = "combo" | "eclipse" | "overlay" | OptiEntry;

function needsReview(item: Entry) {
  return !!(item.undo?.pending || item.eclipse?.launch_pending || item.eclipse?.restore_pending ||
    item.opti.some(o => o.pending_launch_dir || o.incomplete_install || o.needs_attention));
}

function optiLabel(o: OptiEntry) {
  if (o.proxy_changed) return "OptiScaler · " + t("DLL 변경 감지");
  if (o.incomplete_install && o.recorded_version)
    return t("OptiScaler 설치 기록") + " " + o.recorded_version + " · " + t("설치 불완전");
  const version = o.installed !== false && !o.incomplete_install && o.installed_version;
  const name = version ? "OptiScaler " + version : "OptiScaler";
  if (o.pending_launch_dir) return name + " " + t("· 시작 옵션 복구 대기");
  const issue = o.incomplete_install ? "설치 불완전" : o.missing_ini ? "INI 누락" : o.invalid_ini ? "INI 읽기 오류"
    : o.extra_proxies ? "DLL 중복" : o.needs_attention ? "확인 필요" : "";
  return issue ? name + " · " + t(issue) : name;
}

function labels(item: Entry, except?: RecoveryTarget) {
  const b = item.undo,
    result: string[] = [];
  if (b && except !== "combo") {
    if (b.pending) result.push("시작 옵션 저장 확인 필요");
    else result.push(...launchLabels(b.before,b.after));
    if (!result.length) result.push("시작 옵션");
  }
  for (const o of item.opti) if (o !== except) result.push(optiLabel(o));
  if (item.eclipse && except !== "eclipse") {
    result.push(t("이클립스") + (item.eclipse.restore_pending ? " " + t("· 시작 옵션 복구 대기")
      : item.eclipse.launch_pending ? " · " + t("시작 옵션 미완료") : ""));
  }
  if (item.level !== undefined && except !== "overlay") result.push("오버레이");
  return result.map(t).join(" · ");
}

function RecoverySummary({ item, target, live }: { item: Entry; target: RecoveryTarget; live?: string }) {
  const changes = [];
  const kept = [labels(item, target)];
  if (target === "combo") {
    const diff = item.undo && live !== undefined && launchChanges(live, item.undo.before);
    changes.push(t("조합"));
    if (diff) {
      changes.push(...[...diff.added, ...diff.modified, ...diff.removed].map(t));
      kept.push(...diff.kept.map(t));
    }
  } else if (target === "overlay") {
    changes.push(t("오버레이 · 레벨") + " " + item.level);
  } else if (target === "eclipse") {
    changes.push(t("이클립스"));
    if (!item.eclipse?.restore_pending) changes.push(t("모드 파일"));
    if (item.eclipse?.launch_required || item.eclipse?.launch_pending || item.eclipse?.restore_pending)
      changes.push(t("시작 옵션"));
  } else {
    changes.push(target.pending_launch_dir ? "OptiScaler · " + t("시작 옵션") : optiLabel(target));
  }
  return <div className="launchChanges recoverySummary">
    <div className="modified"><strong>변경</strong><span translate="no">{changes.join(" · ")}</span></div>
    <div className="kept"><strong>유지</strong><span translate="no">{kept.filter(Boolean).join(" · ") || t("다른 게임의 설정")}</span></div>
  </div>;
}

type RecordEntry = NonNullable<ReturnType<typeof backup>>;
export type RestoreCombo = (g: Game, owner: number, current: string, record: RecordEntry, status: Status) => Promise<void>;

function RecoveryCommands({ record, live }: { record: RecordEntry; live?: string }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  return <Focusable ref={root} className="launchPreview" flow-children="vertical"
    onCancel={open ? event => {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      root.current?.querySelector("button")?.focus();
    } : undefined}>
    <LaunchChanges before={live ?? record.after} after={record.before} />
    {record.pending && !open && <div className="detail warntext">마지막 저장 요청 · 미확인</div>}
    <Btn cls="line recoveryToggle" expanded={open} onClick={() => setOpen(!open)}>
      <span className="grow">{open ? "전체 명령어 접기" : "전체 명령어 보기"}</span>
      <Icon name={open ? "up" : "down"} size={14} />
    </Btn>
    {open && <>
      <div className="detail">{record.pending ? "마지막 저장 요청 · 미확인" : "적용 기록"}</div>
      <CommandText>{record.after || t("없음")}</CommandText>
      {live !== undefined && live !== record.after && <>
        <div className="detail">현재 옵션</div>
        <CommandText>{live || t("없음")}</CommandText>
      </>}
      <div className="detail">조합 복구 후</div>
      <CommandText>{record.before || t("없음")}</CommandText>
    </>}
  </Focusable>;
}

export function AppliedGames({
  children,
  games,
  restoreCombo,
  checked,
  checking,
  refresh,
  setup,
}: {
  children: ReactNode;
  games: Game[];
  restoreCombo: RestoreCombo;
  checked: string;
  checking: boolean;
  refresh: (review?: Game) => Promise<void>;
  setup: () => void;
}) {
  const root = useRef<HTMLDivElement>(null),
    previous = useRef(""),
    lastIndex = useRef(0),
    refreshing = useRef<{ owner: number; button: HTMLElement | null } | null>(null);
  const [records, setData] = useState<Awaited<ReturnType<typeof collect>>>();
  const data = records?.owner === account() ? records : undefined;
  const [loading, setLoading] = useState(true);
  const [id, select] = useState(""),
    [error, report] = useState(""),
    [recovering, setRecovering] = useState(busy),
    [tick, reload] = useState(0);
  const builds = useBuilds(tick);
  const [snap, setSnap] = useState<{ row: Entry; value?: string; status?: Status }>();
  const item = data?.items.find((i) => i.id === id),
    game = item?.game,
    b = item?.undo,
    e = item?.eclipse;
  const waitForExit = useRestoreBlocked(e?.appid);
  useEffect(() => {
    const panel = root.current;
    if (!data || !panel) return;
    const doc = panel.ownerDocument;
    const active = doc.activeElement;
    const old = previous.current;
    previous.current = id;
    if (id) lastIndex.current = data.items.findIndex((i) => i.id === id);
    // A refresh can remove the selected record. Keep its neighbour reachable
    // without pulling focus back from the tabs, language picker or a modal.
    if (refreshing.current?.button || (active && active !== doc.body && !panel.contains(active))) return;
    if (old === id && (!id || (active && panel.contains(active)))) return;
    const rows = panel.querySelectorAll<HTMLButtonElement>("button.game");
    const index = data.items.findIndex((i) => i.id === old);
    const target = id
      ? panel.querySelector<HTMLButtonElement>("button.recoveryBack")
      : (rows[index >= 0 ? index : Math.min(lastIndex.current, rows.length - 1)] ??
        panel.querySelector<HTMLButtonElement>("button:not(:disabled)"));
    target?.focus();
    target?.scrollIntoView({ block: "nearest" });
  }, [data, id]);
  const live = snap?.row === item ? snap?.value : undefined;
  useEffect(() => {
    const update = () => {
      setRecovering(busy);
      if (!busy) reload((v) => v + 1);
    };
    window.addEventListener(changed, update);
    return () => window.removeEventListener(changed, update);
  }, []);
  useEffect(() => {
    let current = true;
    report("");
    setLoading(true);
    collect(games)
      .then((result) => {
        if (current) {
          setLoading(false);
          setData(result);
          select((old) => (result.items.some((i) => i.id === old) ? old : ""));
        }
      })
      .catch((err) => {
        if (current) {
          setLoading(false);
          setData(undefined);
          select("");
          report(String(err));
        }
      });
    return () => {
      current = false;
    };
  }, [games, tick]);
  useEffect(() => {
    let current = true;
    if (item && game && b)
      void Promise.all([read(game),statusFor(game.id).catch(() => undefined)])
        .then(([s,status]) => {
          if (!current) return;
          if (s && !s.disk && data?.owner === account() && reconcile(game, s.value)) {
            reload((v) => v + 1);
            return;
          }
          setSnap({ row: item, value: s && !s.disk ? s.value : undefined, status });
        })
        .catch(() => {
          if (current) setSnap({ row: item });
        });
    return () => {
      current = false;
    };
  }, [item]);
  function confirm(label: string, message: ReactNode, action: () => Promise<void>) {
    if (!item || !data || busy || refreshing.current || waiting) return;
    ask(
      item.name + " · " + label,
      <div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{message}</div>,
      "복구 실행",
      async () => {
        if (busy || refreshing.current) return;
        busy = true;
        notifyRecoveryChange();
        let body = label + " 완료";
        try {
          if (data.owner !== account()) throw Error(conflict);
          if (running() === Number(id)) throw Error("게임을 종료한 후 다시 시도하세요.");
          await action();
        } catch (err) {
          body = err instanceof Error ? err.message : String(err);
        } finally {
          busy = false;
          notifyRecoveryChange();
        }
        if (data.owner === account()) toaster.toast({ title: item.name, body }, true);
      },
      true,
    );
  }
  const status = snap?.row === item ? snap?.status : undefined;
  const restoreCheck = b && status ? inspectOptions(b.before, status) : undefined;
  const safe = data?.owner === account() && game && b && live !== undefined &&
    matchesApplied(b, live) && canSet(game) && status && !restoreCheck?.restoreBlock;
  const checkingRecords = checking || loading;
  // The DLL check and the records scan can finish in either order. Keep the
  // refresh lock until both finish, even when one of them fails.
  const waiting = checkingRecords || recovering;
  useLayoutEffect(() => {
    const request = refreshing.current;
    if (!request?.button || !waiting) return;
    const doc = request.button.ownerDocument;
    const cancel = () => { request.button = null; };
    const events = ["focusin", "pointerdown", "wheel", "vgp_ondirection"];
    for (const event of events) doc.addEventListener(event, cancel, true);
    return () => {
      for (const event of events) doc.removeEventListener(event, cancel, true);
    };
  }, [waiting]);
  useEffect(() => {
    if (waiting || !refreshing.current) return;
    const { owner, button } = refreshing.current;
    refreshing.current = null;
    if (!button?.isConnected || owner !== account() || !root.current?.contains(button)) return;
    if (button.ownerDocument.activeElement !== button.ownerDocument.body) return;
    button.focus({ preventScroll: true });
    button.scrollIntoView({ block: "nearest" });
  }, [waiting]);
  const back = () => {
    select("");
    setSnap(undefined);
  };
  return (
    <>
      <Focusable
        ref={root}
        flow-children="vertical"
        className="card stack"
        onCancel={
          id
            ? (ev) => {
                ev.preventDefault();
                ev.stopPropagation();
                back();
              }
            : undefined
        }
      >
        <div className="h heading appliedHeading">
          <Icon name="pad" size={16} />
          <span className="grow">적용한 게임</span>
          {data && <span className="tag">{data.items.length}{language() === "ko" && "개"}</span>}
          <Btn
            cls="mini flat"
            disabled={waiting}
            onClick={() => {
              if (busy || refreshing.current || waiting) return;
              const button = root.current?.querySelector<HTMLElement>(".appliedHeading .mini");
              refreshing.current = {
                owner: account(),
                button: button && button.ownerDocument.activeElement === button ? button : null,
              };
              report("");
              setLoading(true);
              const review = b && data?.owner === account() ? game : undefined;
              void refresh(review).finally(() => reload((v) => v + 1));
            }}
          >
            <Icon name="refresh" size={14} />
            {checkingRecords ? "확인 중…" : "새로고침"}
          </Btn>
        </div>
        {recovering && <div className="hint" role="status">원본 복구 중</div>}
        {checked && !checkingRecords && !recovering && (
          <div className="detail" role="status">
            {checked}
          </div>
        )}
        {error && <div className="warn">{error}</div>}
        {data?.warnings.map((w) => (
          <div key={w} className="hint">
            {w}
          </div>
        ))}
        {loading && <div className="hint" role="status">적용 기록 확인 중…</div>}
        {!loading && data?.items.length === 0 && <div className="hint">확인된 적용 기록이 없습니다.</div>}
        {!item ? (
          data?.items.map((i) => (
            <Btn key={i.id} cls="game" onClick={() => select(i.id)}>
              <Icon name={needsReview(i) ? "restore" : "pad"} />
              <span className="grow">
                <span className="gname">{i.name}</span>
                <span className={needsReview(i) ? "detail warntext" : "detail"} data-recovery-id={i.id}
                  style={{ overflowWrap: "anywhere" }}>{labels(i)}{builds.changed(i.id) && " · 업데이트 감지"}</span>
              </span>
              <Icon name="right" />
            </Btn>
          ))
        ) : (
          <>
            <Btn cls="mini recoveryBack" onClick={back}>
              ‹ 게임 목록
            </Btn>
            <div className="heading" translate="no" style={{ overflowWrap: "anywhere" }}>
              {item.name}
            </div>
            <div className="hint" style={{ overflowWrap: "anywhere" }}>{labels(item)}</div>
            {builds.info(item.id)}
            <LiveStatus key={item.id} id={Number(item.id)} />
            {b && (
              <>
                <div className="rule" />
                <div className="heading">Steam 시작 옵션</div>
                <RecoveryCommands key={item.id} record={b} live={live} />
                {!safe && (
                  <div className={restoreCheck?.restoreBlock ? "warn" : "hint"}>
                    {!game
                      ? "Steam 라이브러리에서 게임을 찾지 못했습니다."
                      : snap?.row !== item
                        ? "현재 옵션 확인 중…"
                        : live !== undefined && !matchesApplied(b, live)
                          ? "적용 이후 옵션이 변경되어 복구를 중단했습니다."
                          : restoreCheck?.restoreBlock || (!status ? "Decky 백엔드에 연결하지 못했습니다." : "Steam에서 시작 옵션을 확인할 수 없습니다.")}
                  </div>
                )}
                {restoreCheck?.missingDll && status?.state === "missing" && (
                  <Btn cls="primary download" disabled={waiting} onClick={setup}>
                    <Icon name="get" />공용 DLL 설치
                  </Btn>
                )}
                <Btn
                  cls="red"
                  disabled={!safe || waiting}
                  onClick={() =>
                    safe && status &&
                    confirm(
                      "시작 옵션 복구",
                      <><RecoverySummary item={item} target="combo" live={live} />
                        {!!restoreCheck?.warnings.length && <div className="warn">{restoreCheck.warnings.join(" / ")}</div>}
                        조합 탭의 변경을 되돌립니다. 복구할 시작 옵션을 확인하세요.{"\n"}
                        <CommandText>{b.before || t("시작 옵션 없음")}</CommandText></>,
                      () => restoreCombo(game, data!.owner, live!, b, status),
                    )
                  }
                >
                  시작 옵션 원상 복구
                </Btn>
              </>
            )}
            {item.opti.map((o) => (
              <div className="stack" key={o.path}>
                <div className="rule" />
                <div className="heading" style={{ overflowWrap: "anywhere" }}>{optiLabel(o)}</div>
                <div className="mono">
                  {o.pending_launch_dir || o.install_path || o.path}
                  {o.filename && " · " + o.filename}
                </div>
                {!o.incomplete_install && <RecoverySummary item={item} target={o} />}
                <Btn
                  disabled={waiting || data?.owner !== account()}
                  onClick={() => {
                    if (data?.owner !== account() || busy || refreshing.current) return;
                    openManager({ path: o.path, name: o.name, appid: o.appid ?? undefined, recovery: true });
                  }}
                >
                  {o.pending_launch_dir ? "시작 옵션 백업 복구 화면 열기" :
                    o.incomplete_install ? "게임 설정 열기" : "제거 및 백업 복원 화면 열기"}
                </Btn>
              </div>
            ))}
            {e && (
              <>
                <div className="rule" />
                <div className="heading">이클립스</div>
                <div className="detail">
                  {e.mod_title || e.mod_slug || "모드 파일"} {e.restore_pending && " · 시작 옵션 복구 대기"}
                </div>
                {waitForExit && <div className="hint warntext">게임 종료 후 복구 가능</div>}
                <Btn
                  cls="red"
                  disabled={waiting || waitForExit}
                  onClick={() =>
                    confirm(
                      "이클립스 복구",
                      <><RecoverySummary item={item} target="eclipse" />
                        {e.restore_pending ? "시작 옵션 복구 재시도" : "모드 파일 및 관련 시작 옵션을 백업에서 복구합니다."}</>,
                      async () => {
                        const now = (await eclipseGames()).find((g) => g.appid === e.appid);
                        if (
                          !now ||
                          now.journal_revision !== e.journal_revision ||
                          now.path !== e.path ||
                          now.mod_slug !== e.mod_slug ||
                          now.mod_version !== e.mod_version ||
                          now.installed !== e.installed ||
                          now.launch_pending !== e.launch_pending ||
                          now.restore_pending !== e.restore_pending ||
                          account() !== data!.owner
                        )
                          throw Error(conflict);
                        const ensureStopped = () => {
                          const runningId = RunningApps.currentId();
                          if (runningId === undefined || runningId === id || account() !== data!.owner)
                            throw Error("Steam 계정과 게임 종료 상태를 다시 확인하세요.");
                        };
                        ensureStopped();
                        if (now.installed && !now.restore_pending) {
                          // A late file restore must not trigger a launch edit after this dialog expires.
                          const r = await response(restore(e.appid, now.journal_revision), 30000);
                          if (!r) throw Error("상태 조회가 지연되고 있습니다. 잠시 후 새로고침하세요.");
                          if (!r.ok) throw Error(r.error || "복구 실패");
                        }
                        ensureStopped();
                        await syncLaunch(e.appid, true);
                      },
                    )
                  }
                >
                  이클립스 원상 복구
                </Btn>
              </>
            )}
            {item.level !== undefined && (
              <>
                <div className="rule" />
                <div className="heading">오버레이 · 레벨 {item.level}</div>
                <Btn
                  cls="red"
                  disabled={waiting}
                  onClick={() =>
                    confirm(
                      "오버레이 복구",
                      <><RecoverySummary item={item} target="overlay" />
                        이 게임의 개별 레벨 설정을 삭제하고 전역 설정을 따릅니다.</>,
                      async () => {
                        let ok: boolean | null | undefined = await Settings.clearGame(id, item.level!);
                        if (ok === null) {
                          const runningId = RunningApps.currentId();
                          if (runningId === undefined || runningId === id || account() !== data!.owner)
                            throw Error("Steam 계정과 게임 종료 상태를 다시 확인하세요.");
                          // A missing acknowledgement can still mean the file was updated.
                          ok = await response(call<[string, number], boolean>("overlay_clear_game", id, item.level!), 8000);
                        }
                        if (ok === false || account() !== data!.owner) throw Error(conflict);
                        const after = await scan(profiles(), 6000);
                        if (after.duplicates.has(id) || after.normalized[id]?.overwrite) throw Error(conflict);
                      },
                    )
                  }
                >
                  전역 설정으로 복구
                </Btn>
              </>
            )}
          </>
        )}
      </Focusable>
      {!id && children}
    </>
  );
}
