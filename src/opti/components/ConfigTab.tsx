import { ButtonItem, ConfirmModal, DialogButton, Focusable, PanelSection, PanelSectionRow, TextField, showModal } from "@decky/ui";
import { useLayoutEffect, useRef, useState } from "react";
import { FEATURED, TABS, configOptions, sectionTitle } from "../config/tabs";
import { cardSummary } from "../config/customTab";
import { AUTO, countOverrides, isOverridden, labelFor, optionId, effectiveValue } from "../config/values";
import type { ConfigValues, OptionMeta } from "../types";
import { Notice } from "./Common";
import { CardPicker } from "./CardPicker";
import { FaCheck, FaSearch } from "react-icons/fa";
import { OptionControl, autoLabel } from "./OptionControl";
import { TabStrip } from "./TabStrip";
import { t } from "../../locale";
import { language } from "../../locale/language";

interface Props {
  tabId: string;
  sections: string[];
  blurb?: string;
  values: ConfigValues;
  disabled?: boolean;
  saving?: boolean;
  onChange: (option: OptionMeta, value: string, menuValues?: ConfigValues) => void;
  onResetSection: (section: string) => void;
}

const PAGE_SIZE = 8;
const TAB_TITLES = new Map(TABS.flatMap(tab => tab.sections.map(section => [section, tab.title] as const)));

function optionPath(option: OptionMeta) {
  const title = t(TAB_TITLES.get(option.section) ?? "");
  const heading = sectionTitle(option.section);
  return title && title !== heading ? `${title} › ${heading}` : heading;
}

// Index only static labels and INI keys. Local paths and user-entered values stay out.
function searchText(option: OptionMeta) {
  const choices = (option.options ?? []).map(value => labelFor(option, value));
  return [option.label, optionId(option), optionPath(option), ...choices]
    .map(item => item.toLowerCase().replace(/\s+/g, "")).join(" ");
}

// The module outlives Quick Access. Build search strings only as needed,
// and discard them when the user or Steam changes language.
let indexedLanguage = language();
let index = new WeakMap<OptionMeta, string>();

/** Accept both Section.Key and [Section] Key, with flexible Korean spacing. */
export function filterOptions(
  options: OptionMeta[], values: ConfigValues, query: string, changed: boolean
) {
  const tokens = query.replace(/\[([^\]]+)\]/g, "$1 ").trim().toLowerCase().split(/\s+/);
  if (indexedLanguage !== language()) {
    indexedLanguage = language();
    index = new WeakMap();
  }
  return options.filter((option) => {
    if (changed && !isOverridden(values, option)) return false;
    let search = index.get(option);
    if (search === undefined) {
      search = searchText(option);
      index.set(option, search);
    }
    return tokens.every((word) => search.includes(word));
  });
}

const filterButton = {
  flex: "1 1 0", minWidth: 0, padding: "7px 8px", fontSize: "13px", lineHeight: 1.35,
} as const;

export function ConfigTab({
  tabId, sections, blurb, values, disabled: locked, saving, onChange, onResetSection,
}: Props) {
  const disabled = locked || saving;
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  const [changed, setChanged] = useState(false);
  const [acrossTabs, setAcrossTabs] = useState(false);
  const [page, setPage] = useState(0);
  const currentOptions = sections.flatMap(section => configOptions(section, values));
  const allOptions = searching ? Array.from(TAB_TITLES.keys()).flatMap(section => configOptions(section, values)) : [];
  const options = acrossTabs ? allOptions : currentOptions;
  const overrides = countOverrides(values, options);
  const filter = acrossTabs || changed || Boolean(query.trim());
  const hits = filter ? filterOptions(options, values, query, changed) : [];
  const pages = Math.ceil(hits.length / PAGE_SIZE);
  // A per-key reset may remove the last item on a filtered page.
  const activePage = Math.max(0, Math.min(page, pages - 1));
  const visible = hits.slice(activePage * PAGE_SIZE, (activePage + 1) * PAGE_SIZE);
  const panel = useRef<HTMLDivElement>(null);
  const resultFocus = useRef<{ index: number; page: number; control: Element } | null>(null);
  useLayoutEffect(() => {
    // Commit the clamped page so adding an override later cannot reopen a
    // page that disappeared when its last changed item was reset.
    if (page !== activePage) setPage(activePage);
    const saved = resultFocus.current;
    const root = panel.current;
    // Either a reset button or a dropdown can remove its own row.
    if (!saved || saved.control.isConnected) return;
    resultFocus.current = null;
    if (!root || root.ownerDocument.activeElement !== root.ownerDocument.body) return;
    const rows = root.querySelectorAll<HTMLElement>("[data-option-result]");
    const index = saved.page === activePage ? Math.min(saved.index, rows.length - 1) : rows.length - 1;
    const next = rows[index]?.querySelector<HTMLElement>('button:not(:disabled), [tabindex]:not(:disabled):not([aria-disabled="true"])')
      ?? root.querySelector<HTMLElement>("[data-changed-filter]");
    next?.focus();
    next?.scrollIntoView?.({ block: "nearest" });
  }, [page, activePage, values]);
  const closeSearch = () => {
    setQuery("");
    setAcrossTabs(false);
    setPage(0);
    setSearching(false);
  };
  const featured = (FEATURED[tabId] ?? [])
    .map((id) => currentOptions.find(option => optionId(option) === id))
    .filter((option): option is OptionMeta => Boolean(option));
  const featuredSet = new Set(featured.map(optionId));
  const control = (option: OptionMeta) => option.type === "list" ? (
    <CardPicker key={optionId(option)} option={option} values={values} onChange={onChange} disabled={disabled} />
  ) : (
    <PanelSectionRow key={optionId(option)}>
      <OptionControl option={option} values={values} onChange={onChange} disabled={disabled}
        finishDraft={saving && !locked} />
    </PanelSectionRow>
  );

  return (
    <div ref={panel}
      onFocusCapture={event => {
        const row = event.target.closest<HTMLElement>("[data-option-result]");
        const index = row ? visible.findIndex(option => optionId(option) === row.dataset.optionResult) : -1;
        resultFocus.current = index < 0 ? null : { index, page: activePage, control: event.target };
      }}
      onBlurCapture={event => {
        if (event.relatedTarget) resultFocus.current = null;
      }}
    >
      <PanelSection>
        <PanelSectionRow>
          <Focusable flow-children="horizontal" style={{ display: "flex", gap: 6, width: "100%" }}>
            <DialogButton
              onClick={() => {
                if (searching) closeSearch();
                else setSearching(true);
              }}
              onOKActionDescription={searching ? "검색 닫기" : "현재 탭에서 검색"}
              style={filterButton}
              {...({ "data-option-search": tabId } as Record<string, string>)}
            >
              <FaSearch size={11} /> {searching ? "검색 닫기" : `설정 검색 · ${options.length}`}
            </DialogButton>
            <DialogButton
              onClick={() => { setChanged(!changed); setPage(0); }}
              onOKActionDescription={changed ? "자동값 포함" : "직접 지정한 설정만 보기"}
              style={filterButton}
              {...({ "data-changed-filter": tabId, "aria-pressed": changed } as Record<string, unknown>)}
            >
              {changed ? <FaCheck size={11} /> : null} 변경만 보기 · {overrides}
            </DialogButton>
          </Focusable>
        </PanelSectionRow>
        {searching ? (
          <>
            <TabStrip
              marker="option-scope"
              tabs={[
                { id: "current", title: "현재 탭", badge: currentOptions.length },
                { id: "all", title: "전체 탭", badge: allOptions.length },
              ]}
              active={acrossTabs ? "all" : "current"}
              onChange={(id) => { setAcrossTabs(id === "all"); setPage(0); }}
            />
            <PanelSectionRow>
              <TextField
                label={acrossTabs ? "전체 탭에서 검색" : "현재 탭에서 검색"}
                description="한글 이름, INI 항목명 또는 선택지를 입력하세요."
                value={query}
                onChange={(event) => { setQuery(event.target.value); setPage(0); }}
              />
            </PanelSectionRow>
          </>
        ) : null}
        {blurb && !filter && !searching ? (
          <PanelSectionRow>
            <div style={{ fontSize: "13px", lineHeight: 1.4, padding: "4px 0", opacity: 0.85 }}>
              {blurb}
            </div>
          </PanelSectionRow>
        ) : null}
      </PanelSection>

      {filter ? (
        hits.length ? (
          <PanelSection title={`일치하는 설정 ${hits.length}개`}>
            <Pager page={activePage} pages={pages} onChange={setPage} />
            {visible.map((option) => (
              <div key={optionId(option)} data-option-result={optionId(option)} style={{ padding: "5px 0", minWidth: 0 }}>
                <PanelSectionRow>
                  <div style={{ fontSize: 13, color: "#a9c9e2", overflowWrap: "anywhere" }}>
                    {acrossTabs && <span style={{ color: "#8ad6ff" }}>{optionPath(option)} · </span>}
                    <span>{optionId(option)}</span>
                  </div>
                </PanelSectionRow>
                {control(option)}
                {isOverridden(values, option) ? (
                  <PanelSectionRow>
                    <ButtonItem layout="below" disabled={disabled} onClick={() => onChange(option, AUTO)}>
                      이 항목만 자동값으로 복원
                    </ButtonItem>
                  </PanelSectionRow>
                ) : null}
              </div>
            ))}
            <Pager page={activePage} pages={pages} onChange={setPage} />
          </PanelSection>
        ) : (
          <PanelSection>
            <PanelSectionRow>
              <Notice>{query.trim()
                ? `${acrossTabs ? "전체 탭에" : "이 탭에"} 일치하는 설정이 없습니다.${changed ? " 변경만 보기를 해제해 보세요." : ""}`
                : acrossTabs ? "모든 탭이 자동값입니다." : "이 탭은 모두 자동값입니다."}</Notice>
            </PanelSectionRow>
            <PanelSectionRow>
              <ButtonItem layout="below" onClick={() => { closeSearch(); setChanged(false); }}>
                전체 설정 보기
              </ButtonItem>
            </PanelSectionRow>
          </PanelSection>
        )
      ) : (
        <>
          {featured.length > 0 ? (
            <PanelSection title="주요 설정">
              {featured.map(control)}
            </PanelSection>
          ) : null}
          <PanelSection title="세부 설정">
            {sections.map((section) => (
              <CollapsibleSection
                key={section} section={section} values={values} disabled={disabled}
                skip={featuredSet} onResetSection={onResetSection} control={control}
                startOpen={featured.length === 0 && sections.length === 1}
              />
            ))}
          </PanelSection>
        </>
      )}
    </div>
  );
}

export function Pager({ page, pages, onChange }: {
  page: number;
  pages: number;
  onChange: (next: number) => void;
}) {
  const counter = useRef<HTMLSpanElement>(null);
  const boundary = useRef<Element | null>(null);
  const move = (next: number) => {
    const group = counter.current?.parentElement;
    const selected = group?.ownerDocument.activeElement;
    if (selected && group?.contains(selected) &&
        (next === 0 || next === pages - 1)) boundary.current = selected;
    onChange(next);
  };
  useLayoutEffect(() => {
    // At either end the pressed button becomes disabled. Keep the D-pad
    // on the other button of the same pager (top, bottom or preview).
    const before = boundary.current;
    boundary.current = null;
    const group = counter.current?.parentElement;
    if (!before || !group) return;
    const doc = group.ownerDocument;
    if (doc.activeElement !== before && doc.activeElement !== doc.body) return;
    group.querySelector<HTMLElement>(page === 0 ? '[data-option-page="next"]' : '[data-option-page="prev"]')?.focus();
  }, [page]);
  if (pages < 2) return null;
  return (
    <Focusable flow-children="horizontal" style={{ display: "flex", gap: 12, alignItems: "center", margin: "6px 14px" }}>
      <DialogButton data-option-page="prev" style={filterButton} disabled={page === 0}
        onClick={() => move(page - 1)} onOKActionDescription="이전 페이지">이전</DialogButton>
      <span ref={counter} aria-live="polite" style={{ fontSize: 13, fontVariantNumeric: "tabular-nums" }}>{page + 1} / {pages}</span>
      <DialogButton data-option-page="next" style={filterButton} disabled={page + 1 === pages}
        onClick={() => move(page + 1)} onOKActionDescription="다음 페이지">다음</DialogButton>
    </Focusable>
  );
}

function previewValue(option: OptionMeta, values: ConfigValues) {
  const raw = effectiveValue(values, option);
  if (option.type === "list") return cardSummary(option, raw);
  const choice = option.options?.find(value => value.toLowerCase() === raw.toLowerCase());
  if (choice) return labelFor(option, choice);
  if (option.type === "bool" && /^(true|false|1|0)$/i.test(raw))
    return labelFor(option, raw === "1" ? "true" : raw === "0" ? "false" : raw.toLowerCase());
  return raw.length > 56 ? `${raw.slice(0, 23)}…${raw.slice(-32)}` : raw;
}

export function ResetPreview({ section, values, featured }: {
  section: string;
  values: ConfigValues;
  featured: Set<string>;
}) {
  const [page, setPage] = useState(0);
  const changed = configOptions(section, values).filter(option => isOverridden(values, option));
  const pageSize = 5;
  return (
    <div style={{ fontSize: 14, lineHeight: 1.45, overflowWrap: "anywhere" }}>
      이 섹션에서 변경한 설정 {changed.length}개를 자동값으로 되돌립니다.
      {changed.some(option => featured.has(optionId(option))) && " 상단 주요 설정도 포함됩니다."}
      <div style={{ background: "rgba(0,0,0,0.18)", padding: "6px 12px", marginTop: 10, borderRadius: 5 }}>
        {changed.slice(page * pageSize, (page + 1) * pageSize).map(option => (
          <div key={optionId(option)} data-reset-key={optionId(option)} style={{ padding: "4px 0" }}>
            <div>{option.label}</div>
            <div style={{ color: "#badbfa", fontSize: 13 }}>{previewValue(option, values)} → {autoLabel(option)}</div>
          </div>
        ))}
      </div>
      <Pager page={page} pages={Math.ceil(changed.length / pageSize)} onChange={setPage} />
    </div>
  );
}

function CollapsibleSection({
  section, values, disabled, skip, onResetSection, startOpen, control,
}: {
  section: string;
  values: ConfigValues;
  disabled?: boolean;
  skip: Set<string>;
  onResetSection: (section: string) => void;
  startOpen?: boolean;
  control: (option: OptionMeta) => React.ReactNode;
}) {
  const all = configOptions(section, values);
  const options = all.filter((option) => !skip.has(optionId(option)));
  const [open, setOpen] = useState(Boolean(startOpen));
  const overrides = countOverrides(values, all);
  const heading = sectionTitle(section);
  const pending = useRef<ReturnType<typeof showModal> | null>(null);
  // A Decky modal can outlive the tab, a save or the values it previewed.
  useLayoutEffect(() => () => {
    const modal = pending.current;
    pending.current = null;
    modal?.Close();
  }, [section, values[section], disabled, open]);

  if (!options.length && !overrides) return null;
  const confirmReset = () => {
    if (disabled || !open || !overrides || pending.current) return;
    const modal = showModal(
      <ConfirmModal
        strTitle={`${heading} 초기화`}
        strOKButtonText="자동값으로 초기화"
        strCancelButtonText="취소"
        onCancel={() => { if (pending.current === modal) pending.current = null; }}
        onOK={() => {
          if (pending.current !== modal) return;
          pending.current = null;
          onResetSection(section);
        }}
      >
        <ResetPreview section={section} values={values} featured={skip} />
      </ConfirmModal>,
      undefined, { fnOnClose: () => { if (pending.current === modal) pending.current = null; } }
    );
    pending.current = modal;
  };
  const summary = `${all.length}개 옵션${overrides ? ` · ${overrides}개 변경됨` : ""}`;
  return (
    <>
      <PanelSectionRow>
        <DialogButton
          onClick={() => setOpen((value) => !value)}
          onOKActionDescription={open ? "섹션 접기" : "섹션 펼치기"}
          {...({ "aria-expanded": open, "data-section": section } as Record<string, unknown>)}
          style={{
            width: "100%", minWidth: 0, display: "flex", gap: 6, alignItems: "center",
            justifyContent: "space-between", padding: "10px 12px", margin: "2px 0", whiteSpace: "normal",
            fontSize: 14, lineHeight: 1.35, textAlign: "left",
          }}
        >
          <span>{open ? "▾" : "▸"} {heading}</span>{" "}
          <span style={{ fontSize: 12, fontWeight: 400, textAlign: "right" }}>{summary}</span>
        </DialogButton>
      </PanelSectionRow>
      {open ? (
        <>
          {options.map(control)}
          {overrides > 0 ? (
            <PanelSectionRow>
              <ButtonItem layout="below" disabled={disabled} onClick={confirmReset}>
                이 섹션을 자동값으로 초기화
              </ButtonItem>
            </PanelSectionRow>
          ) : null}
        </>
      ) : null}
    </>
  );
}
