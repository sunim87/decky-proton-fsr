import { language } from "../../locale/language";
import { readWithin } from "../../readDeadline";
import { usePins } from "./GamePins";
import { LIBRARIES_CHANGED } from "./LibraryBrowser";
import { ColumnLabels, LibraryRow, missingIssue, needsAttention } from "./LibraryRows";
import { DialogButton, Focusable, PanelSection, PanelSectionRow, ButtonItem, TextField, GamepadButton } from "@decky/ui";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { MutableRefObject } from "react";
import { FaThLarge, FaList, FaHdd, FaSlidersH, FaSearch, FaSyncAlt, FaTimes } from "react-icons/fa";
import { listAllGames } from "../api";
import { gameSearchText as fold } from "../gameSearch";
import { lastPlayed } from "../hooks/useRunningGame";
import type { Game } from "../types";
import { Centered, Notice } from "./Common";
import { TabStrip } from "./TabStrip";

const PAGE_SIZE = 20;
export interface LibraryView {
  filter: string;
  query: string;
  search: boolean;
  shown: number;
  path?: string;
  options?: boolean;
  order?: string;
  storage?: string;
  showStorage?: boolean;
}

// A direct Steam or Quick Access link has no originating library view.
export function gameReturnView(path: string): LibraryView {
  return { filter: "all", query: "", search: false, shown: PAGE_SIZE, path };
}

const LAYOUT_KEY = "decky-optiscaler.library.layout";
const locations = [
  { id: "internal", title: "내부" }, { id: "sd", title: "SD 카드" },
  { id: "external", title: "외장" }, { id: "custom", title: "사용자" },
  { id: "other", title: "기타" },
];
function locationOf(game: Game) {
  if (game.source === "custom" || game.library === "Non-Steam Games") return "custom";
  if (game.library === "Internal Storage") return "internal";
  if (/^SD Card( |$)/.test(game.library ?? "")) return "sd";
  if (/^External Drive( |$)/.test(game.library ?? "")) return "external";
  return "other";
}

function matchesQuery(game: Game, term: string) {
  return !term || fold(game.name).includes(term) || String(game.appid ?? "").includes(term)
    || fold(game.path.split("/").pop() ?? "").includes(term)
    || (Array.isArray(game.search_names) && game.search_names.some(alias =>
      typeof alias === "string" && fold(alias).includes(term)));
}

function gameTab(list: HTMLElement, active: Element | null) {
  const tab = active?.closest('[role="tab"][aria-selected="true"]');
  const id = tab?.getAttribute("aria-controls");
  return !!id && !!list.ownerDocument.getElementById(id)?.contains(list);
}

function focusGame(list: HTMLElement, path?: string, position = 0) {
  const rows = Array.from(list.querySelectorAll<HTMLElement>("[data-game-path]"));
  const row = rows.find(element => element.dataset.gamePath === path) ?? rows[Math.min(position, rows.length - 1)];
  const control = row?.querySelector<HTMLElement>("[tabindex], button")
    ?? list.querySelector<HTMLElement>('[data-filter][data-active="true"]')
    ?? list.querySelector<HTMLElement>("[data-list-options]");
  control?.focus();
  control?.scrollIntoView?.({ block: "nearest" });
}

const sortOptions = [
  { id: "normal", title: "기본순" },
  { id: "name", title: "이름순" },
  { id: "played", title: "최근순" },
  { id: "size", title: "용량순" },
];

export function GamesList({ onOpenGame, onScan, restoreOnReturn = false, view, runningId, detailed = false }: {
  detailed?: boolean;
  onScan?: (list: Game[]) => void;
  onOpenGame: (game: Game) => void;
  restoreOnReturn?: boolean;
  view?: MutableRefObject<LibraryView | null>;
  runningId?: number;
}) {
  const restored = useRef(view?.current);
  const [games, setGames] = useState<Game[] | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    onScan?.(error ? [] : games ?? []);
  }, [onScan, games, error]);
  // Only when the list goes away. In between, the parent would briefly lose it.
  useEffect(() => () => onScan?.([]), [onScan]);
  const [shown, setShown] = useState(restored.current?.shown ?? PAGE_SIZE);
  const [filter, setFilter] = useState(restored.current?.filter ?? "all");
  const [search, setSearch] = useState(restored.current?.search ?? false);
  const [query, setQuery] = useState(restored.current?.query ?? "");
  const [options, setOptions] = useState(restored.current?.options ?? false);
  const [order, setOrder] = useState(restored.current?.order ?? "normal");
  const [storage, setStorage] = useState(restored.current?.storage ?? "all");
  const [showStorage, setShowStorage] = useState(restored.current?.showStorage ?? false);
  const [cards, setCards] = useState(() => {
    try { return detailed && window.localStorage.getItem(LAYOUT_KEY) === "cards"; }
    catch { return false; }
  });
  const [wide, setWide] = useState(detailed && window.innerWidth >= 760);
  const root = useRef<HTMLDivElement | null>(null);
  const request = useRef(0);
  const focusPath = useRef(restored.current?.path);
  const firstEntry = useRef(detailed && !restored.current?.path);
  const scanFocus = useRef<Element | null>(null);
  const rescannedRow = useRef<{ path: string; position: number } | null>(null);
  const missingControl = useRef<string | null>(null);
  const interaction = useRef(0);
  const returnRow = useRef<string | null>(null);
  const cancelReturn = () => {
    firstEntry.current = false;
    ++interaction.current;
    focusPath.current = undefined;
    returnRow.current = null;
  };
  const input = useRef<HTMLDivElement>(null);
  const toolbar = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<number | null>(null);
  const loaded = useRef(Boolean(restored.current));
  const scanning = useRef(false);
  const knownGames = useRef<Game[]>([]);
  // A pin toggle or rescan can move a card into a different row. Capture the
  // current D-pad selection immediately before changing the displayed list.
  const rememberRow = useCallback(() => {
    const pane = root.current;
    const active = pane?.ownerDocument.activeElement;
    const row = active?.closest<HTMLElement>("[data-game-path]");
    missingControl.current = null;
    if (!focusPath.current && active && pane?.contains(active) && !row) {
      const page = active.closest<HTMLElement>("[data-game-page]")?.dataset.gamePage;
      if (page) {
        // A rescan can remove both pagination controls. Return to the
        // nearest end of the list if the selected button no longer exists.
        rescannedRow.current = { path: "", position: page === "top" ? 0 : Number.MAX_SAFE_INTEGER };
        return;
      }
      if (active.closest("[data-game-order],[data-list-options],[data-game-layout]"))
        missingControl.current = '[data-game-order][data-active="true"]';
      else if (active.closest("[data-storage],[data-storage-toggle]"))
        missingControl.current = '[data-storage][data-active="true"]';
      else if (active.closest("[data-filter]"))
        missingControl.current = '[data-filter][data-active="true"]';
    }
    rescannedRow.current = !focusPath.current && row?.dataset.gamePath && pane?.contains(row)
      ? { path: row.dataset.gamePath, position: Array.from(pane.querySelectorAll("[data-game-path]")).indexOf(row) }
      : null;
  }, []);
  const pins = usePins(rememberRow);
  const latestPins = useRef(pins);
  latestPins.current = pins;

  const showGames = useCallback((list: Game[]) => {
    rememberRow();
    knownGames.current = list;
    const recent = list.some(game => lastPlayed(game.appid) !== null);
    if (!loaded.current && recent && !list.some(g => latestPins.current.has(g.path))) setFilter("recent");
    if (!recent) setFilter(value => value === "recent" ? "all" : value);
    if (!list.some(game => game.installed) && focusPath.current)
      setFilter(value => value === "setup" ? "all" : value);
    const returning = focusPath.current ? list.find(g => g.path === focusPath.current) : undefined;
    if (returning) {
      // A successful install, repair or unpin can move the selected game
      // out of its subset. Keep the row within reach on return.
      setFilter(value => (
        (value === "pins" && !latestPins.current.has(returning.path))
        || (value === "missing" && (returning.installed || missingIssue(returning)))
        || (value === "attention" && !needsAttention(returning))
        || (value === "setup" && !returning.installed)
        || (value === "recent" && lastPlayed(returning.appid) === null)
      ) ? "all" : value);
    }
    if (!recent) setOrder(value => value === "played" ? "normal" : value);
    if (!list.some(g => g.size_on_disk > 0)) setOrder(value => value === "size" ? "normal" : value);
    const available = new Set<string>(list.map(locationOf));
    setStorage(value => available.size > 1 && available.has(value)
      && (!returning || locationOf(returning) === value) ? value : "all");
    loaded.current = true;
    setGames(list);
  }, [rememberRow]);

  const load = useCallback(async (event?: Event) => {
    const id = ++request.current;
    scanning.current = true;
    // Custom libraries contain only their immediate child directories.
    // Keep an unregistered library out of the fallback list even if the
    // next scan fails. Nested registrations and Steam rows are independent.
    const removed = (event as CustomEvent<string | null> | undefined)?.detail;
    if (typeof removed === "string" && removed) {
      const folder = removed.replace(/\/+$/, "");
      const remaining = knownGames.current.filter(game =>
        game.source !== "custom" || game.path.slice(0, game.path.lastIndexOf("/")) !== folder);
      if (remaining.length !== knownGames.current.length) showGames(remaining);
    }
    // A background library notification can extend a pending return. Keep
    // its starting focus so an intervening move to the sidebar still wins.
    if (!event || !focusPath.current) {
      scanFocus.current = (root.current?.ownerDocument ?? document).activeElement;
    }
    setLoading(true);
    setError(false);
    try {
      const found = await readWithin(listAllGames(), 30000, "OptiScaler");
      if (request.current !== id) return;
      if (!Array.isArray(found) || found.some(game => typeof game?.path !== "string" ||
          !game.path || typeof game.name !== "string" ||
          (game.library != null && typeof game.library !== "string"))) throw new Error("Invalid game list");
      showGames(found);
    } catch {
      if (request.current === id) {
        setError(true);
        setGames(previous => previous ?? []);
      }
    } finally {
      if (request.current === id) {
        scanning.current = false;
        setLoading(false);
      }
    }
  }, [showGames]);

  useEffect(() => {
    window.addEventListener(LIBRARIES_CHANGED, load);
    void load();
    return () => {
      ++request.current;
      window.removeEventListener(LIBRARIES_CHANGED, load);
    };
  }, [load]);

  useEffect(() => {
    if (!detailed || !root.current || typeof ResizeObserver === "undefined") return;
    const list = root.current;
    const observer = new ResizeObserver(entries => {
      const width = entries[0].contentRect.width;
      if (!width) return;
      const next = width >= 720;
      if (next === wide) return;
      rememberRow();
      setWide(next);
    });
    observer.observe(list);
    return () => observer.disconnect();
  }, [detailed, games !== null, wide, rememberRow]);

  useEffect(() => {
    if (view) view.current = { filter, query, search, shown, options, order, storage, showStorage, path: focusPath.current };
  }, [view, filter, query, search, shown, options, order, storage, showStorage]);

  const played = useMemo(() => new Map((games ?? []).map(game => [game.path, lastPlayed(game.appid)])), [games]);
  // Always distinguish copies, including when a storage filter currently
  // hides the other copy or when the game is on a later page.
  const duplicateTitles = useMemo(() => {
    const seen = new Set<string>();
    const duplicates = new Set<string>();
    for (const game of games ?? []) {
      const title = fold(game.name);
      if (seen.has(title)) duplicates.add(title);
      seen.add(title);
    }
    return duplicates;
  }, [games]);
  const locale = language();
  const filtered = useMemo(() => {
    const term = fold(query);
    const rows = (games ?? []).filter(game => {
      if (storage !== "all" && locationOf(game) !== storage) return false;
      if (filter === "setup" && !game.installed) return false;
      if (filter === "missing" && (game.installed || missingIssue(game))) return false;
      if (filter === "attention" && !needsAttention(game)) return false;
      if (filter === "pins" && !pins.has(game.path)) return false;
      if (filter === "recent" && played.get(game.path) == null) return false;
      return matchesQuery(game, term);
    });
    const byName = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
    return rows.sort((a, b) => {
      const pinned = Number(pins.has(b.path)) - Number(pins.has(a.path));
      if (pinned) return pinned;
      if (order === "size") return (b.size_on_disk || 0) - (a.size_on_disk || 0);
      if (order === "name") return byName.compare(a.name, b.name);
      if (order === "played" || filter === "recent")
        return (played.get(b.path) ?? 0) - (played.get(a.path) ?? 0);
      return 0; // The backend already puts managed games first.
    });
  }, [games, played, pins, filter, query, order, storage, locale]);

  useLayoutEffect(() => {
    const pane = root.current;
    const prior = rescannedRow.current;
    const selector = missingControl.current;
    rescannedRow.current = null;
    missingControl.current = null;
    if (!pane || pane.ownerDocument.activeElement !== pane.ownerDocument.body) return;
    if (selector) {
      // A vanished drive, sort option or layout control must still leave
      // a D-pad target visible on the same toolbar.
      const current = pane.querySelector<HTMLElement>(selector);
      const next = current ?? pane.querySelector<HTMLElement>("[data-list-options]")
        ?? pane.querySelector<HTMLElement>('[data-filter][data-active="true"]');
      next?.focus();
      return;
    }
    if (!prior) return;
    // A card may move to a different pair or a disconnected drive may
    // remove it. Prefer the same game, then the same position in the list.
    const index = filtered.findIndex(game => game.path === prior.path);
    if (index >= shown) {
      rescannedRow.current = prior;
      setShown(Math.ceil((index + 1) / PAGE_SIZE) * PAGE_SIZE);
      return;
    }
    focusGame(pane, prior.path, prior.position);
  }, [filtered, shown, loading, wide]);

  // The Steam window may own focus while the asynchronous library is loading.
  // Never steal it from a filter, a text field, another tab or Quick Access.
  useEffect(() => {
    const list = root.current;
    if (!firstEntry.current || loading || !games || !list) return;
    const win = list.ownerDocument.defaultView;
    if (!win) return;
    const frame = win.requestAnimationFrame(() => {
      if (!firstEntry.current || !list.isConnected || !list.getClientRects().length) return;
      firstEntry.current = false;
      const doc = list.ownerDocument, active = doc.activeElement;
      if (active && active !== doc.body && !active.classList.contains("WindowFocus")) return;
      focusGame(list);
    });
    return () => win.cancelAnimationFrame(frame);
  }, [games, loading, wide]);

  // Steam dispatches this cancellable event before moving focus spatially.
  // Only intercept Down on the tab that owns this visible list. Up from the
  // first game still reaches the toolbar, filters and then the tab strip.
  useEffect(() => {
    const list = root.current;
    const page = list?.closest(".optiPage");
    if (!detailed || !list || !page) return;
    const enter = (event: Event) => {
      if (event.defaultPrevented || (event as CustomEvent).detail?.button !== GamepadButton.DIR_DOWN ||
          !list.getClientRects().length || !gameTab(list, event.target as Element)) return;
      event.preventDefault();
      event.stopPropagation();
      focusGame(list);
    };
    page.addEventListener("vgp_ondirection", enter, true);
    return () => page.removeEventListener("vgp_ondirection", enter, true);
  }, [detailed, games !== null]);

  useEffect(() => {
    const list = root.current;
    if (!games || loading || error || !focusPath.current || !list) return;
    const path = focusPath.current;
    const doc = list.ownerDocument;
    const before = doc.activeElement;
    // A different tab may already have an active keyboard when this list
    // mounts. Leave typing alone even if focus hasn't moved since the scan.
    if (before && before !== doc.body && !(detailed && gameTab(list,before)) && (before !== scanFocus.current || input.current?.contains(before) ||
        before.closest('input, textarea, [contenteditable="true"], [role="textbox"], [role="searchbox"]'))) {
      focusPath.current = undefined;
      return;
    }
    const index = filtered.findIndex(game => game.path === path);
    if (index < 0 && query) {
      // A title or a wiki alias may have changed while the detail page was open.
      const selected = games.find(game => game.path === path);
      if (selected && !matchesQuery(selected, fold(query))) {
        setQuery("");
        return;
      }
    }
    if (index >= shown) {
      setShown(Math.ceil((index + 1) / PAGE_SIZE) * PAGE_SIZE);
      return;
    }
    // Keep the path until the matching frame. A second library refresh in
    // between cancels this frame, but must still restore the same game.
    const action = interaction.current;
    const scan = request.current;
    const restore = () => {
      if (action !== interaction.current || scan !== request.current ||
          !list.isConnected || focusPath.current !== path) return;
      focusPath.current = undefined;
      if (before === doc.activeElement || (detailed && gameTab(list,doc.activeElement))) focusGame(list, path);
    };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(restore);
    else restore();
  }, [filtered, loading, games, shown, error, query]);

  useEffect(() => {
    if (position === null || !root.current) return;
    focusGame(root.current, filtered[position]?.path);
    setPosition(null);
  }, [position, filtered]);

  const toggleSearch = () => {
    if (search) setQuery("");
    setSearch(!search);
    setShown(PAGE_SIZE);
    const original = root.current?.ownerDocument.activeElement;
    window.setTimeout(() => {
      // Opening the keyboard must not move focus back after another D-pad action.
      const doc = root.current?.ownerDocument;
      if (!doc || (doc.activeElement !== original && doc.activeElement !== doc.body)) return;
      const anchor = search ? toolbar : input;
      anchor.current?.querySelector<HTMLElement>("input, button, [tabindex]")?.focus();
    }, 0);
  };

  if (games === null) return <Centered>게임 목록을 불러오는 중…</Centered>;

  const visible = filtered.slice(0, shown);
  const remaining = filtered.length - visible.length;
  const scoped = storage === "all" ? games : games.filter(game => locationOf(game) === storage);
  const setUpCount = scoped.filter(game => game.installed).length;
  const anyPlayed = Array.from(played.values()).some(value => value !== null);
  const tabs = [
    ...(anyPlayed ? [{ id: "recent", title: "최근 플레이" }] : []),
    { id: "setup", title: "설치됨", badge: setUpCount },
    { id: "all", title: "전체", badge: scoped.length },
  ];
  const extra = [
    { id: "missing", title: "미설치", badge: scoped.filter(g => !g.installed && !missingIssue(g)).length },
    { id: "attention", title: "점검 필요", badge: scoped.filter(needsAttention).length },
    { id: "pins", title: "고정", badge: scoped.filter(g => pins.has(g.path)).length },
  ];
  const allTabs = tabs.concat(extra);
  const activeTitle = allTabs.find(t => t.id === filter)?.title;
  const extraActive = extra.some(t => t.id === filter);
  const orderTabs = sortOptions.filter(t => (t.id !== "played" || anyPlayed)
    && (t.id !== "size" || games.some(g => g.size_on_disk > 0)));
  const currentOrder = orderTabs.find(t => t.id === order) ?? sortOptions[0];
  const changeFilter = (id: string) => { setFilter(id); setShown(PAGE_SIZE); };
  const orderControl = (
    <TabStrip tabs={orderTabs} marker="game-order" active={currentOrder.id}
      onChange={id => { setOrder(id); setShown(PAGE_SIZE); }} />
  );
  const asCards = wide && cards;
  const renderRow = (game: Game) => (
    <LibraryRow key={game.path} game={game} wide={wide} card={asCards} when={played.get(game.path)}
      running={Boolean(runningId && game.appid === String(runningId))}
      pinned={pins.has(game.path)} showPath={duplicateTitles.has(fold(game.name))}
      onClick={() => {
        if (restoreOnReturn) returnRow.current = game.path;
        if (view) view.current = { filter, search, shown, query, options, order, storage, showStorage, path: game.path };
        onOpenGame(game);
      }} />
  );
  const groups = locations.filter(group => games.some(game => locationOf(game) === group.id));
  const storageLabel = groups.find(group => group.id === storage)?.title;
  const stores = [{ id: "all", title: "모두" }, ...groups];
  const sectionSize = wide ? stores.length : 3;
  const iconStyle = { flexShrink: 0, marginRight: 6, verticalAlign: "-1px" };
  const button = { minWidth: 0, flex: wide ? "0 0 92px" : "1 1 0", fontSize: "13px", lineHeight: "28px",
    borderRadius: 4, padding: "1px 4px", whiteSpace: "nowrap" } as const;
  return (
    <div className={wide ? "optiWide" : "optiCompact"} ref={root} onChangeCapture={cancelReturn} onClickCapture={cancelReturn}
      onFocusCapture={event => {
        // Quick Access can stay mounted under the settings page. On return,
        // only restore the old game if the user hasn't already moved on.
        if (returnRow.current && !event.currentTarget.contains(event.relatedTarget)) {
          focusPath.current = returnRow.current;
          returnRow.current = null;
          void load();
        } else if (event.target !== scanFocus.current) {
          cancelReturn();
        }
      }}>
      <TabStrip tabs={wide ? allTabs : tabs} marker="filter" active={filter} onChange={changeFilter} />
      <div className="optiTools" ref={toolbar} style={{ margin: wide ? "0 14px 4px" : "6px 0" }}>
        <Focusable flow-children="horizontal" style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <DialogButton style={button} onClick={toggleSearch} data-game-search="toggle"
            onOKActionDescription={search ? "검색 닫기" : "게임 검색"}>
            {search ? <FaTimes style={iconStyle} /> : <FaSearch style={iconStyle} />}
            {search ? "닫기" : wide ? "게임 검색" : "검색"}
          </DialogButton>
          {wide ? (
            <div style={{ flex: "1 1 0", minWidth: 0, paddingTop: 6 }}>{orderControl}</div>
          ) : (
            <DialogButton style={button} onClick={() => setOptions(value => !value)}
              data-list-options="toggle" onOKActionDescription="필터와 정렬">
              <FaSlidersH style={iconStyle} />{options ? "접기" : extraActive ? activeTitle
                : currentOrder.id !== "normal" ? currentOrder.title : "보기"}
            </DialogButton>
          )}
          {wide && groups.length > 1 && (
            <DialogButton style={button} data-storage-toggle="" onClick={() => setShowStorage(value => !value)}
              onOKActionDescription={showStorage ? "저장소 필터 접기" : "저장소 필터"}>
              <FaHdd style={iconStyle} />{storageLabel ?? "저장소"}
            </DialogButton>
          )}
          {wide && (
            <DialogButton style={button} data-game-layout={asCards ? "cards" : "list"} onClick={() => {
              setCards(!cards);
              try { window.localStorage.setItem(LAYOUT_KEY, cards ? "list" : "cards"); }
              catch { /* Keep the selected layout for this session. */ }
            }}>
              {asCards ? <FaList style={iconStyle} /> : <FaThLarge style={iconStyle} />}
              {asCards ? "목록 보기" : "카드 보기"}
            </DialogButton>
          )}
          <DialogButton style={button} onClick={() => { if (!scanning.current) void load(); }} data-game-reload="true">
            <FaSyncAlt style={iconStyle} />{loading ? "확인 중…" : "새로고침"}
          </DialogButton>
        </Focusable>
      </div>
      {!wide && options && (
        <div style={{ marginTop: 7 }}>
          <TabStrip tabs={extra} marker="filter" active={filter} onChange={changeFilter} />
          {orderControl}
        </div>
      )}
      {groups.length > 1 && (wide ? showStorage : options) && (
        <div data-game-storage="" style={{ marginTop: 6 }}>
          {stores.map((item, index) => index % sectionSize ? null :
            <TabStrip key={item.id} tabs={stores.slice(index, index + sectionSize)} marker="storage"
              active={storage} onChange={id => { setStorage(id); setShown(PAGE_SIZE); }} />)}
        </div>
      )}
      {storageLabel && <div style={{ margin: "4px 14px", color: "#a9dbfa", fontSize: 13 }} aria-live="polite">
        {storageLabel} · {activeTitle} {filtered.length}개
      </div>}
      {search ? (
        <div ref={input} style={{ margin: "5px 14px 8px" }}>
          <TextField label="게임 이름 · 한글 별칭 · 앱 ID" value={query} onChange={event => {
            setQuery(event.target.value);
            setShown(PAGE_SIZE);
          }} />
          <div aria-live="polite" style={{ marginTop: 5, fontSize: 12, color: "#c5d8e8" }}>
            {activeTitle} · {`검색 결과 ${filtered.length}개`}
          </div>
        </div>
      ) : null}
      <PanelSection>
        {error && (
          <PanelSectionRow>
            <Notice tone="warn" title="게임 목록을 갱신하지 못했습니다">
              {games.length ? "이전 목록을 표시합니다. " : ""}새로고침으로 다시 시도하세요.
            </Notice>
          </PanelSectionRow>
        )}
        {!visible.length && (!error || games.length > 0) && (
          <PanelSectionRow>
            <Notice title={query ? "일치하는 게임이 없습니다" : filter === "pins" ? "고정한 게임이 없습니다"
              : filter === "attention" ? "점검 표시가 있는 게임이 없습니다"
              : filter === "missing" ? "미설치 게임이 없습니다"
              : filter === "setup" ? "설치한 게임이 없습니다" : "게임을 찾지 못했습니다"}>
              {storageLabel ? "저장소에서 ‘모두’를 선택하거나 다른 필터를 선택하세요." : query ? "검색어를 바꾸거나 다른 필터를 선택하세요." : filter === "pins"
                ? "게임 설정 상단에서 별 모양의 ‘고정’을 선택하세요."
                : filter === "attention" ? "설치된 게임에서 INI 누락이나 중복 DLL을 감지하지 못했습니다."
                : filter === "missing" ? "‘전체’에서 모든 게임을 볼 수 있습니다." : filter === "setup"
                ? "‘전체’에서 게임을 선택해 OptiScaler를 설치하세요."
                : "‘라이브러리’에서 게임 폴더를 추가한 뒤 새로고침하세요."}
            </Notice>
          </PanelSectionRow>
        )}
        {wide && !asCards && visible.length > 0 && <ColumnLabels />}
        {asCards ? visible.map((game, index) => index % 2 ? null : (
          <Focusable key={game.path} flow-children="horizontal" style={{ display: "grid",
            gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 10, marginTop: 10 }}>
            {renderRow(game)}
            {visible[index + 1] && renderRow(visible[index + 1])}
          </Focusable>
        )) : visible.map(renderRow)}
        {remaining > 0 && (
          <PanelSectionRow>
            <div data-game-page="more" style={{ display: "contents" }}>
              <ButtonItem layout="below" onClick={() => {
                setPosition(shown);
                setShown(value => value + PAGE_SIZE);
              }}>
                {`${remaining}개 중 다음 ${Math.min(PAGE_SIZE, remaining)}개 표시`}
              </ButtonItem>
            </div>
          </PanelSectionRow>
        )}
        {visible.length > PAGE_SIZE && (
          <PanelSectionRow>
            <div data-game-page="top" style={{ display: "contents" }}>
              <ButtonItem layout="below" onClick={() => { setShown(PAGE_SIZE); setPosition(0); }}>
                목록 처음으로
              </ButtonItem>
            </div>
          </PanelSectionRow>
        )}
      </PanelSection>
    </div>
  );
}
