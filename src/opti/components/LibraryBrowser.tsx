import { libraryLabel } from "../config/koValues";
import { ButtonItem, PanelSection, PanelSectionRow } from "@decky/ui";
import { openFilePicker } from "@decky/api";
import { toaster } from "../../locale/toast";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { addCustomLibrary, listLibraries, removeCustomLibrary } from "../api";
import type { Library } from "../types";
import { Centered, Mono, Notice, Pill, RowButton } from "./Common";

/**
 * `FileSelectionType.FOLDER`. Spelled out rather than imported: it is a
 * `const enum`, which the bundler cannot inline across module boundaries.
 */
const SELECT_FOLDER = 1;

// A Quick Access list may still be mounted behind the full manager.
export const LIBRARIES_CHANGED = "decky-optiscaler:libraries-changed";

/**
 * Where games are looked for.
 *
 * Steam's own library folders are found automatically; this is for the rest —
 * games on a drive Steam does not know about, or non-Steam installs. Browsing
 * the games themselves lives in the games list, not here.
 */
export function LibraryBrowser({ home = "/home" }: { home?: string } = {}) {
  const [libraries, setLibraries] = useState<Library[] | null>(null);
  const [busy, setBusy] = useState(false);

  const request = useRef(0);
  const mutating = useRef(false);
  const mounted = useRef(false);
  const [failure, setFailure] = useState("");
  const actions = useRef<HTMLDivElement>(null);
  const removedIndex = useRef<number | null>(null);

  useLayoutEffect(() => {
    const pane = actions.current;
    const index = removedIndex.current;
    if (!pane || busy || index === null) return;
    removedIndex.current = null;
    if (pane.ownerDocument.activeElement !== pane.ownerDocument.body) return;
    // The first action adds a folder. When the last entry is removed it
    // also serves as the fallback for the controller.
    const rows = pane.querySelectorAll<HTMLElement>("[data-folder-action]");
    rows[Math.min(index, rows.length - 1)]?.querySelector<HTMLElement>("[tabindex],button")?.focus();
  }, [libraries, busy]);

  const loadLibraries = useCallback(async () => {
    const id = ++request.current;
    setFailure("");
    try {
      const result = await listLibraries();
      if (!Array.isArray(result) || result.some(item =>
        typeof item?.path !== "string" || !item.path || typeof item.name !== "string" ||
        (item.source !== "custom" && item.source !== "steam"))) throw new Error();
      if (request.current === id) setLibraries(result);
    } catch {
      if (request.current === id) setFailure("라이브러리를 읽지 못했습니다.");
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    const refresh = (event: Event) => {
      const removed = (event as CustomEvent<string | null>).detail;
      // A later read failure must not resurrect a successfully removed folder.
      if (removed) setLibraries(rows => rows?.filter(row =>
        row.source !== "custom" || row.path !== removed) ?? null);
      void loadLibraries();
    };
    window.addEventListener(LIBRARIES_CHANGED, refresh);
    void loadLibraries();
    return () => {
      mounted.current = false;
      ++request.current;
      window.removeEventListener(LIBRARIES_CHANGED, refresh);
    };
  }, [loadLibraries]);

  const changeFolder = async (remove?: Library) => {
    // A second controller event can arrive before disabled props are committed.
    if (mutating.current || !mounted.current) return;
    const pane = actions.current;
    const rows = pane?.querySelectorAll<HTMLElement>("[data-folder-action]");
    const index = remove && pane && rows ? Array.from(rows).findIndex(row =>
      row.dataset.folderAction === remove.path && row.contains(pane.ownerDocument.activeElement)) : -1;
    mutating.current = true;
    setBusy(true);
    try {
      if (remove) {
        const result = await removeCustomLibrary(remove.path);
        if (!result.ok) throw new Error(result.error || "목록을 새로고침한 뒤 다시 시도하세요.");
        if (index >= 0) removedIndex.current = index;
      } else {
        const picked = await openFilePicker(SELECT_FOLDER, home, false, true).catch(() => null);
        if (!mounted.current || !picked?.path) return;
        const result = await addCustomLibrary(picked.path);
        if (!result.ok) throw new Error(result.error || "선택한 폴더를 확인하세요.");
        toaster.toast({ title: "라이브러리 추가 완료", body: picked.path });
      }
      window.dispatchEvent(new CustomEvent(LIBRARIES_CHANGED, { detail: remove?.path ?? null }));
    } catch (exc) {
      toaster.toast({ title: remove ? "라이브러리 등록 해제 실패" : "라이브러리 추가 실패", body: String(exc) });
    } finally {
      mutating.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  return (
    <>
      <PanelSection title="게임 라이브러리">
        {failure ? <PanelSectionRow>
          <Notice tone="warn">{failure}{libraries?.length ? " 이전 목록을 표시합니다." : ""}</Notice>
          <ButtonItem layout="below" disabled={busy} onClick={() => void loadLibraries()}>다시 시도</ButtonItem>
        </PanelSectionRow> : null}
        {!libraries?.length && failure ? null : libraries === null ? (
          <Centered>Steam 라이브러리 찾는 중…</Centered>
        ) : libraries.length === 0 ? (
          <PanelSectionRow>
            <Notice tone="warn" title="라이브러리를 찾지 못했습니다">
              Steam 라이브러리 폴더를 찾지 못했습니다. 아래에서 폴더를 직접 추가하세요.
            </Notice>
          </PanelSectionRow>
        ) : (
          libraries.map((library) => (
            <RowButton
              key={library.source + library.path}
              label={libraryLabel(library.name)}
              description={
                <>{!library.available && "현재 폴더를 찾을 수 없습니다. "}<Mono>{library.path}</Mono></>
              }
              right={
                <span>
                  {library.source === "custom" ? <Pill>사용자 지정</Pill> : null}
                  <Pill>{library.game_count}</Pill>
                </span>
              }
              disabled
              onClick={() => {}}
            />
          ))
        )}
      </PanelSection>

      <div ref={actions} style={{ display: "contents" }}>
        <PanelSection title="사용자 지정 폴더">
          <PanelSectionRow>
            <div data-folder-action="">
              <ButtonItem layout="below" disabled={busy} onClick={() => void changeFolder()}>
                게임 폴더 추가
              </ButtonItem>
            </div>
          </PanelSectionRow>
          <PanelSectionRow>
            <Notice tone="info">
              게임 폴더들이 들어 있는 상위 폴더를 선택하세요. 등록을 해제해도 게임 파일은 그대로 유지됩니다.
            </Notice>
          </PanelSectionRow>
          {(libraries ?? [])
            .filter((library) => library.source === "custom")
            .map((library) => (
              <PanelSectionRow key={library.path}>
                <div data-folder-action={library.path}>
                  <ButtonItem
                    layout="below"
                    disabled={busy}
                    description={<Mono>{library.path}</Mono>}
                    onClick={() => void changeFolder(library)}
                  >
                    ‘<span translate="no">{library.name}</span>’ 등록 해제
                  </ButtonItem>
                </div>
              </PanelSectionRow>
            ))}
        </PanelSection>
      </div>
    </>
  );
}
