import { language } from "../../locale/language";
import { ButtonItem, DialogButton, Focusable, PanelSection, PanelSectionRow, TextField } from "@decky/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { compatibilityCatalog, compatibilityDetail } from "../api";
import { gameSearchText as fold } from "../gameSearch";
import type { CompatibilityCatalog, CompatibilityDetail, CompatibilityRow } from "../types";
import { Centered, KeyValue, Mono, Notice, Pill, RowButton } from "./Common";
import { launchForInstalledProxy } from "../launchOptions";
import { WikiNotes } from "./SetupChecklist";
import { TabStrip } from "./TabStrip";

const PAGE = 12;
const status = {
  working: { title: "위키 작동", color: "#236342" },
  conditional: { title: "환경별 차이", color: "#78521c" },
  bridge: { title: "브리지 필요", color: "#74531e" },
  blocked: { title: "자동 설치 제외", color: "#873b40" },
};

// Match the actual note, not the title. A changed wiki entry must never inherit an old warning.
const localNotes: Record<string, string> = {
  "OptiScaler cannot hook this game's FSR2 inputs in DX12 or Vulkan.":
    "DX12와 Vulkan에서 이 게임의 FSR2 입력을 OptiScaler로 연결할 수 없습니다.",
  "EA Anti-cheat blocks unknown .dlls":
    "EA 안티치트가 인식하지 못하는 DLL을 차단합니다.",
  "EAC. Game has FSR3.1, but no FSR dll.":
    "Easy Anti-Cheat가 적용된 게임입니다. FSR 3.1이 포함되어 있지만 별도의 FSR DLL이 없습니다.",
  "Linux: ✅. Incompatible with AMD/Intel on Windows as DLSS and RT options cannot be exposed, Nvidia should be fine.":
    "위키에 따르면 Linux에서는 작동합니다. Windows에서 AMD·Intel GPU를 사용하면 DLSS와 레이 트레이싱 옵션이 표시되지 않습니다.",
};

function Overview({ result, row }: {
  result: Extract<CompatibilityDetail, { ok: true }>;
  row: CompatibilityRow;
}) {
  const { plan, recommendation: rec } = result;
  const [more, setMore] = useState(false);
  const ref = plan.reframework;
  const note = rec.notes && Object.prototype.hasOwnProperty.call(localNotes, rec.notes) ? localNotes[rec.notes] : null;
  const notes = [rec.notes, rec.detail["Known Issues"], rec.detail.Notes]
    .filter((text): text is string => !!text && !text.startsWith("Click the compatibility entry link"))
    .map(text => text.replace(/<br\s*\/?>/gi, "\n").replace(/\*\*|`/g, ""));
  return (
    <PanelSection {...{translate:"no"}} title={row.name}>
      <PanelSectionRow>
        <Pill color={status[row.status].color}>{status[row.status].title}</Pill>
        {rec.detail["Last Tested Version"] && <Pill>위키 테스트 {rec.detail["Last Tested Version"]}</Pill>}
        {rec.detail.OS && <Pill>{rec.detail.OS}</Pill>}
        {rec.detail.GPU && <Pill>{rec.detail.GPU}</Pill>}
        <KeyValue label="업스케일러 입력" value={rec.inputs || "기록 없음"} />
        {row.directory && <KeyValue label="게임 폴더 기준 경로" value={<Mono>{row.directory}</Mono>} />}
      </PanelSectionRow>
      {note && <PanelSectionRow><Notice tone="warn">{note}</Notice></PanelSectionRow>}
      {plan.blocked_reason ? (
        <PanelSectionRow><Notice tone={row.status === "bridge" ? "warn" : "error"}>{plan.blocked_reason}</Notice></PanelSectionRow>
      ) : (
        <>
          <PanelSectionRow>
            <KeyValue label={plan.filename_source === "default" ? "기본 DLL" : "권장 DLL"}
              value={<Mono>{plan.filename}</Mono>} />
            {rec.alternatives.length > 0 && <KeyValue label="대체 DLL" value={rec.alternatives.join(" · ")} />}
            {plan.optipatcher && <KeyValue label="추가 구성" value="OptiPatcher" />}
            {ref && <KeyValue label="REFramework" value={[ref.dll, ref.plugin_name].filter(Boolean).join(" · ")} />}
            {plan.launch_options && <KeyValue label="실행 옵션 예시" value={<Mono>{launchForInstalledProxy(plan.filename, plan)}</Mono>} />}
          </PanelSectionRow>
          {plan.settings.length > 0 && (
            <PanelSectionRow>
              <Notice title="위키 권장 설정">
                {plan.settings.map((setting, index) => (
                  <KeyValue key={index} label={setting.key} value={<Mono>{setting.value}</Mono>} />
                ))}
              </Notice>
            </PanelSectionRow>
          )}
          <WikiNotes plan={plan} />
        </>
      )}
      {rec.detail_pending && (
        <PanelSectionRow><Notice>이 기기에 상세 페이지가 없어 목록에 있는 정보만 표시합니다.</Notice></PanelSectionRow>
      )}
      {notes.length > 0 && (
        <PanelSectionRow>
          <ButtonItem layout="below" onClick={() => setMore(!more)}>
            {more ? "위키 원문 접기" : "위키 주의사항 원문 보기"}
          </ButtonItem>
          {more && <Notice><div translate="no" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{notes.join("\n\n")}</div></Notice>}
        </PanelSectionRow>
      )}
    </PanelSection>
  );
}

/** Offline, read-only list. Only the selected entry requests an installation preview. */
export function CompatibilityTab() {
  const [catalog, setCatalog] = useState<CompatibilityCatalog>();
  const [retry, setRetry] = useState(0);
  const [selected, setSelected] = useState<CompatibilityRow>();
  const [detail, setDetail] = useState<CompatibilityDetail>();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [page, setPage] = useState(0);
  const container = useRef<HTMLDivElement>(null);
  const restore = useRef<string | undefined>(undefined);

  useEffect(() => {
    let active = true;
    compatibilityCatalog().then(
      result => { if (active) setCatalog(result); },
      error => { if (active) setCatalog({ ok: false, error: String(error) }); },
    );
    return () => { active = false; };
  }, [retry]);

  useEffect(() => {
    if (!selected || !catalog?.ok) return;
    let active = true;
    compatibilityDetail(selected.name, catalog.revision).then(
      result => { if (active) setDetail(result); },
      error => { if (active) setDetail({ ok: false, error: String(error) }); },
    );
    return () => { active = false; };
  }, [selected, catalog]);

  const matches = useMemo(() => {
    const needle = fold(query);
    if (!catalog?.ok) return [];
    return catalog.entries.filter(row => !needle ||
      [row.name, ...row.aliases].some(name => fold(name).includes(needle)));
  }, [catalog, query]);
  const rows = matches.filter(row => filter === "all" ||
    (filter === "path" ? !!row.directory : row.status === filter));
  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE));
  const clear = () => {
    restore.current = catalog?.ok ? catalog.entries[0]?.name : undefined;
    setQuery("");
    setFilter("all");
    setPage(0);
  };
  const reload = () => {
    setSelected(undefined);
    setDetail(undefined);
    setCatalog(undefined);
    if (selected) restore.current = selected.name;
    setPage(0);
    setRetry(value => value + 1);
  };

  useEffect(() => {
    const root = container.current;
    if (!root || !restore.current) return;
    // A catalog refresh can move the selected title across page boundaries.
    const index = selected ? -1 : rows.findIndex(row => row.name === restore.current);
    if (index >= 0 && Math.floor(index / PAGE) !== page) {
      setPage(Math.floor(index / PAGE));
      return;
    }
    const name = index >= 0 ? restore.current : rows[page * PAGE]?.name;
    restore.current = undefined;
    const area = selected ? root.querySelector("[data-compat-back]") :
      Array.from(root.querySelectorAll<HTMLElement>("[data-compat-row]"))
        .find(element => element.dataset.compatRow === name);
    const before = root.ownerDocument.activeElement;
    // A reload may finish while the user is already on another surface.
    if (before && before !== root.ownerDocument.body && !root.contains(before)) return;
    const focus = () => {
      if (!root.isConnected || root.ownerDocument.activeElement !== before) return;
      const control = area ? area.querySelector<HTMLElement>("[tabindex],button") : root.querySelector("input");
      control?.focus();
      control?.scrollIntoView?.({ block: "nearest" });
    };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(focus);
    else focus();
  }, [selected, page, catalog, filter, query]);

  if (!catalog) return <Centered>호환성 목록을 읽는 중…</Centered>;
  if (!catalog.ok) return (
    <PanelSection>
      <PanelSectionRow><Notice tone="error">{catalog.error}</Notice></PanelSectionRow>
      <PanelSectionRow><ButtonItem layout="below" onClick={reload}>다시 불러오기</ButtonItem></PanelSectionRow>
    </PanelSection>
  );
  if (selected) {
    const back = () => { restore.current = selected.name; setSelected(undefined); setDetail(undefined); };
    return (
      <div ref={container}>
        <Focusable onCancel={event => { event.stopPropagation(); event.preventDefault(); back(); }}>
          <div data-compat-back>
            <PanelSection><PanelSectionRow>
              <ButtonItem layout="below" onClick={back}>목록으로 돌아가기</ButtonItem>
            </PanelSectionRow></PanelSection>
          </div>
          {!detail ? <Centered>위키 정보를 읽는 중…</Centered> : detail.ok ?
            <Overview result={detail} row={selected} /> : (
              <PanelSection>
                <PanelSectionRow><Notice tone="error">{detail.error}</Notice></PanelSectionRow>
                <PanelSectionRow><ButtonItem layout="below" onClick={reload}>목록 다시 불러오기</ButtonItem></PanelSectionRow>
              </PanelSection>
            )}
        </Focusable>
      </div>
    );
  }
  const tabs = [
    { id: "all", title: "전체", badge: matches.length },
    ...Object.entries(status).map(([id, info]) => ({
      id, title: info.title, badge: matches.filter(row => row.status === id).length,
    })),
    { id: "path", title: "특수 경로", badge: matches.filter(row => row.directory).length },
  ];
  const turn = (target: number) => {
    if (target < 0 || target >= pageCount) return;
    restore.current = rows[target * PAGE].name;
    setPage(target);
  };
  return (
    <div ref={container}>
      <PanelSection>
        <PanelSectionRow>
          <TextField label="게임명 또는 별칭 검색 · 팬텀 블레이드 제로, RDR2 등"
            value={query} onChange={event => { setQuery(event.target.value); setPage(0); }} />
        </PanelSectionRow>
        <PanelSectionRow>
          <div style={{ color: "#becbd7", fontSize: 13, lineHeight: 1.5, margin: "8px 0" }}>
            {catalog.source === "cache" ? "저장한 위키" : "기본 제공 위키"} · {`전체 ${catalog.entries.length}개`}
            {" · "}위키에서 작동해도 SteamOS와 기기에 따라 결과가 다를 수 있습니다.
          </div>
        </PanelSectionRow>
      </PanelSection>
      <TabStrip tabs={tabs} marker="compat-filter" active={filter}
        onChange={id => { setFilter(id); setPage(0); }} />
      <PanelSection>
        <PanelSectionRow>
          <Focusable flow-children="horizontal" style={{ display: "flex", gap: 8, alignItems: "center", margin: "4px 0 6px" }}>
            <span style={{ flex: 1, fontSize: 14 }}>{`검색 결과 ${rows.length}개`}{pageCount > 1 && ` · ${page + 1} / ${pageCount}쪽`}</span>
            {pageCount > 1 && <>
              <DialogButton style={{ width: "auto" }} disabled={page === 0} onClick={() => turn(page - 1)}>이전</DialogButton>
              <DialogButton style={{ width: "auto" }} disabled={page + 1 >= pageCount} onClick={() => turn(page + 1)}>다음</DialogButton>
            </>}
            {(query || filter !== "all") && <DialogButton style={{ width: "auto" }} onClick={clear}>검색 초기화</DialogButton>}
          </Focusable>
        </PanelSectionRow>
        {!rows.length && <PanelSectionRow><Notice>검색어나 필터와 일치하는 게임이 없습니다.</Notice></PanelSectionRow>}
        {rows.slice(page * PAGE, (page + 1) * PAGE).map(row => (
          <div key={row.name} data-compat-row={row.name}>
            <RowButton label={<span translate="no">{row.name}</span>}
              description={[language() === "ko" && row.aliases.find(alias => /[가-힣]/.test(alias)), row.inputs].filter(Boolean).join(" · ")}
              right={<span style={{ display: "flex", alignItems: "center", color: "#fff", whiteSpace: "nowrap" }}>
                {row.directory && <Pill color="#285777">특수 경로</Pill>}
                <Pill color={status[row.status].color}>{status[row.status].title}</Pill>
              </span>}
              onClick={() => { restore.current = row.name; setSelected(row); }} />
          </div>
        ))}
      </PanelSection>
    </div>
  );
}
