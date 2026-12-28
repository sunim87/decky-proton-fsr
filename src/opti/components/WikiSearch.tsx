import { wikiErrorText } from "../wikiDisplay";
import { ButtonItem, PanelSectionRow, TextField } from "@decky/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { searchWiki } from "../api";
import type { WikiSearchResult } from "../types";
import { Notice, Pill, RowButton } from "./Common";

interface Props {
  initialQuery: string;
  current: string | null;
  onPick: (entryName: string) => void | Promise<void>;
}

/** A pending pick belongs only to the game and pin that initiated it. */
export function WikiSearch(props: Props) {
  return <WikiPicker key={JSON.stringify([props.initialQuery, props.current])} {...props} />;
}

function WikiPicker({ initialQuery, current, onPick }: Props) {
  const [query, setQuery] = useState(initialQuery);
  const [results, setResults] = useState<WikiSearchResult[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const pending = useRef(false);
  const [count, setCount] = useState(0);

  const request = useRef(0);
  const searching = useRef(false);
  const [loading, setLoading] = useState(false);
  async function select(name: string) {
    if (pending.current) return;
    pending.current = true;
    setSaving(true);
    setSaveError("");
    try {
      await onPick(name);
    } catch (exc) {
      setSaveError(exc instanceof Error ? exc.message : "위키 항목을 저장하지 못했습니다. 다시 시도하세요.");
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }
  const run = useCallback(async (text: string) => {
    if (searching.current || pending.current) return;
    const id = ++request.current;
    setResults(null);
    setSaveError("");
    setCount(0);
    setError(null);
    setLoading(!!text.trim());
    if (!text.trim()) return;
    searching.current = true;
    try {
      const response = await searchWiki(text.trim(), 25);
      if (id !== request.current) return;
      setResults(response.results);
      setCount(response.match_count ?? response.results.length);
      setError(response.meta?.error ?? null);
    } catch (exc) {
      if (id === request.current) setError(String(exc));
    } finally {
      if (id === request.current) {
        searching.current = false;
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void run(initialQuery);
    return () => { ++request.current; searching.current = false; };
  }, [run, initialQuery]);

  return (
    <>
      <PanelSectionRow>
        <TextField
          disabled={saving}
          label="호환성 목록 검색"
          value={query}
          onChange={(event) => {
            ++request.current;
            searching.current = false;
            setSaveError("");
            setQuery(event.target.value);
            setResults(null);
            setError(null);
            setLoading(false);
          }}
        />
      </PanelSectionRow>
      <PanelSectionRow>
        <ButtonItem layout="below" disabled={saving || loading || !query.trim()} onClick={() => void run(query)}>
          {loading ? "검색 중…" : "검색"}
        </ButtonItem>
        {results && results.length > 0 && (
          <div style={{ fontSize: 13, opacity: 0.8 }}>
            검색 결과 {count}개{count > results.length && ` · 상위 ${results.length}개 표시`}
          </div>
        )}
      </PanelSectionRow>

      {error ? (
        <PanelSectionRow>
          <Notice tone="error">{wikiErrorText(error)}</Notice>
        </PanelSectionRow>
      ) : null}

      {saveError && <PanelSectionRow><Notice tone="error">{saveError}</Notice></PanelSectionRow>}
      {current ? (
        <>
          <PanelSectionRow>
            <Notice tone="info" title="직접 지정한 항목">
              <b>{current}</b> · 고정을 해제하면 게임 이름으로 다시 찾습니다. 설치 파일은 그대로 유지됩니다.
            </Notice>
          </PanelSectionRow>
          <PanelSectionRow>
            <ButtonItem layout="below" disabled={saving} onClick={() => void select("")}>
              고정 해제하고 자동으로 찾기
            </ButtonItem>
          </PanelSectionRow>
        </>
      ) : null}

      {results === null ? null : results.length === 0 ? (
        <PanelSectionRow>
          <div style={{ opacity: 0.6, fontSize: "13px" }}>일치하는 항목이 없습니다.</div>
        </PanelSectionRow>
      ) : (
        results.map((result) => (
          <RowButton
            key={result.name}
            label={<span translate="no">{result.name}</span>}
            description={result.inputs || undefined}
            right={<Pill>{result.compatibility}</Pill>}
            disabled={saving}
            onClick={() => void select(result.name)}
          />
        ))
      )}
    </>
  );
}
