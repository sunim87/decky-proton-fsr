import { Focusable, Navigation, ButtonItem, PanelSection, PanelSectionRow, Tabs } from "@decky/ui";
import {css} from "../../theme";
import { useLanguage } from "../../locale/LanguagePicker";
import { useCallback, useEffect, useRef, useState } from "react";
import { getStatus, preparePayload } from "../api";
import { resolveGame } from "../shortcuts";
import { optionGame } from "../../steam";
import {
  subscribeManagerTarget,
  takePendingTarget,
  targetFromUrl,
} from "../navigation";
import type { ManagerTarget } from "../navigation";
import { useRunningGame } from "../hooks/useRunningGame";
import type { PayloadStatus } from "../types";
import { Notice } from "./Common";
import { CompatibilityTab } from "./CompatibilityTab";
import { GameDetail } from "./GameDetail";
import { gameReturnView, GamesList, type LibraryView } from "./GamesList";
import { LibraryBrowser } from "./LibraryBrowser";
import { NowPlaying } from "./NowPlaying";
import { SettingsTab } from "./SettingsTab";

interface Selection {
  recovery?: boolean;
  path: string;
  name: string;
  appid: string | null;
}

// OptiScaler resolves low numeric folder IDs from Steam manifests only.
function checkFolder(appid?: string | null) {
  if (appid && Number(appid) > 0 && Number(appid) < 0x80000000) optionGame(appid, "steam");
}

/** Full-screen page: library browser, or one game's detail view. */
export function ManagerPage() {
  const lang = useLanguage();
  const [status, setStatus] = useState<PayloadStatus | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const libraryView = useRef<LibraryView | null>(null);
  const targetRequest = useRef(0);
  const initialRequest = useRef<ManagerTarget | null>(null);
  const [payloadError, setPayloadError] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [resolveError, setResolveError] = useState<string | null>(null);
  const runningGame = useRunningGame();
  // Land on the running game when there is one; otherwise the games list is
  // what the page is for. The current app is read synchronously on mount, so
  // this is the real answer rather than a guess that corrects itself.
  const [tab, setTab] = useState(() => (runningGame ? "now" : "games"));

  /**
   * Open at whichever game was asked for.
   *
   * The Quick Access panel knows the folder and can hand it over directly; the
   * Steam context menu only knows the app id, so that has to be looked up
   * first. A request naming neither is a request for the library list.
   */
  const openTarget = useCallback((target: ManagerTarget) => {
    const request = ++targetRequest.current;
    setResolveError(null);
    if (target.section === "compatibility") {
      setSelection(null);
      setResolving(false);
      setTab("compatibility");
      return;
    }
    setTab("games");
    if (target.path && target.name) {
      setResolving(false);
      try { checkFolder(target.appid); }
      catch (err) { setSelection(null); setResolveError(String(err)); return; }
      setSelection({ recovery:target.recovery, path: target.path, name: target.name, appid: target.appid ?? null });
      return;
    }
    if (!target.appid) {
      setResolving(false);
      setSelection(null);
      return;
    }
    const appid = target.appid;
    setSelection(null);
    setResolving(true);
    void (async () => {
      try {
        const game = await resolveGame(appid);
        if (request !== targetRequest.current) return;
        if (game.found && game.path && game.name) {
          setSelection({ path: game.path, name: game.name, appid });
        } else {
          // A Steam game with no manifest, or a non-Steam shortcut whose
          // target has moved: the folder was worked out from the shortcut's
          // executable and there was no executable there to work from.
          setResolveError(
            "Steam과 게임 바로가기 모두 유효한 폴더를 가리키지 않아 " +
              "직접 열 수 없습니다. 라이브러리 목록에서 선택하거나 " +
              "게임이 있는 폴더를 사용자 지정 라이브러리로 추가하세요.",
          );
        }
      } catch (err) {
        if (request === targetRequest.current) setResolveError(String(err));
      } finally {
        if (request === targetRequest.current) setResolving(false);
      }
    })();
  }, []);

  // The request the page was opened with, plus any that arrives while it stays
  // open — the Quick Access panel can be pulled up over this page, so picking a
  // game there has to reach a component that is already mounted.
  useEffect(() => {
    const unsubscribe = subscribeManagerTarget(openTarget);
    // Claim a request synchronously but open it once after effect setup. If
    // React replays the effect, its first cleanup invalidates the first task.
    const request = targetRequest.current;
    initialRequest.current = takePendingTarget() ?? initialRequest.current ?? targetFromUrl();
    if (initialRequest.current) queueMicrotask(() => {
      if (targetRequest.current !== request || !initialRequest.current) return;
      const initial = initialRequest.current;
      initialRequest.current = null;
      openTarget(initial);
    });
    return () => { ++targetRequest.current; unsubscribe(); };
  }, [openTarget]);

  // A game picked while a Steam app ID lookup is pending supersedes it.
  const selectGame = (game: Selection) => {
    ++targetRequest.current;
    setResolving(false);
    try { checkFolder(game.appid); }
    catch (err) { setSelection(null); setResolveError(String(err)); return; }
    setResolveError(null);
    setSelection({ path: game.path, name: game.name, appid: game.appid });
  };

  const page = useRef<HTMLDivElement>(null);
  const leaveManager = useCallback((event: Event) => {
    if (event.defaultPrevented ||
        (event.target as HTMLElement)?.closest?.('input,textarea,[contenteditable=true],[role=dialog]')) return;
    event.preventDefault();
    event.stopPropagation();
    ++targetRequest.current;
    Navigation.NavigateBack();
  }, []);

  // Steam Tabs consumes Cancel from its contents to focus the tab strip.
  // Intercept only the main games list, never a detail panel or modal.
  useEffect(() => {
    const element = page.current;
    if (!element || selection || tab !== "games") return;
    const cancel = (event: Event) => {
      if ((event.target as HTMLElement)?.closest?.(".optiWide,.optiCompact")) leaveManager(event);
    };
    element.addEventListener("vgp_oncancel", cancel, true);
    return () => element.removeEventListener("vgp_oncancel", cancel, true);
  }, [selection, tab, leaveManager]);

  const checking = useRef(false);
  const prepare = useCallback(async () => {
    if (checking.current) return;
    checking.current = true;
    setPayloadError(null);
    try {
      const value = await getStatus();
      setStatus(value);
      if (value.archive_present && !value.extracted && value.extractor) {
        setPreparing(true);
        const result = await preparePayload(false);
        if (!result.ok) throw new Error(result.error || "배포 파일을 열 수 없습니다.");
        const refreshed = await getStatus();
        setStatus(refreshed);
        if (!refreshed.extracted) throw new Error("압축 해제한 파일을 확인할 수 없습니다.");
      }
    } catch (error) {
      setPayloadError(String(error));
    } finally {
      checking.current = false;
      setPreparing(false);
    }
  }, []);
  useEffect(() => { void prepare(); }, [prepare]);

  const blocked =
    !payloadError && status && !status.extracted && (!status.archive_present || !status.extractor);

  return (
    <Focusable
      ref={page}
      onCancel={event => { if (!selection) leaveManager(event); }}
      className="dfsr optiPage"
      lang={lang}
      style={{
        marginTop: "40px",
        height: "calc(100% - 40px)",
        display: "flex",
        flexDirection: "column",
        minHeight: 0,
        // Only the library list scrolls as a page; the detail view lays out its
        // own header and scrolling tab body.
        overflowY: selection ? "hidden" : "auto",
        padding: selection ? "0" : "0 12px 40px",
      }}
    >
      <style>{css}</style>
      {payloadError ? (
        <PanelSection>
          <PanelSectionRow>
            <Notice tone="error" title="OptiScaler 배포 파일 확인 실패">{payloadError}</Notice>
          </PanelSectionRow>
          <PanelSectionRow>
            <ButtonItem layout="below" onClick={() => void prepare()}>다시 시도</ButtonItem>
          </PanelSectionRow>
        </PanelSection>
      ) : null}
      {blocked ? (
        <PanelSection title="OptiScaler 배포 파일">
          <PanelSectionRow>
            {!status?.archive_present ? (
              <Notice tone="error" title="배포 파일 확인 필요">
                OptiScaler 압축 파일과 사용할 수 있는 캐시를 찾지 못했습니다. 플러그인 설치와 파일 권한을 확인하세요.
              </Notice>
            ) : (
              <Notice tone="error" title="압축 해제 도구 없음">
                OptiScaler 압축을 해제하려면 <code>7z</code>, <code>7zz</code>,
                <code>7za</code>, <code>7zr</code>, <code>bsdtar</code> 중 하나가 필요합니다.
              </Notice>
            )}
          </PanelSectionRow>
          <PanelSectionRow>
            <ButtonItem layout="below" onClick={() => void prepare()}>배포 파일 다시 확인</ButtonItem>
          </PanelSectionRow>
        </PanelSection>
      ) : null}

      {preparing ? (
        <PanelSection>
          <PanelSectionRow>
            <Notice tone="info">OptiScaler 압축 해제 중 {status?.optiscaler_version}…</Notice>
          </PanelSectionRow>
        </PanelSection>
      ) : null}

      {resolving ? (
        <PanelSection>
          <PanelSectionRow>
            <Notice tone="info">게임 설치 폴더 찾는 중…</Notice>
          </PanelSectionRow>
        </PanelSection>
      ) : null}

      {resolveError ? (
        <PanelSection>
          <PanelSectionRow>
            <Notice tone="error" title="게임을 열지 못했습니다">
              {resolveError}
            </Notice>
          </PanelSectionRow>
        </PanelSection>
      ) : null}

      {selection ? (
        <GameDetail
          key={JSON.stringify([selection.path, selection.appid, selection.name, selection.recovery])}
          recovery={selection.recovery} gamePath={selection.path}
          gameName={selection.name}
          appid={selection.appid}
          status={status}
          runningGame={runningGame}
          onBack={() => {
            ++targetRequest.current;
            setResolving(false);
            if (tab === "games" && libraryView.current?.path !== selection.path) {
              // The Quick Access panel can open a different game over an
              // existing detail page. Don't restore the previous game's row.
              libraryView.current = gameReturnView(selection.path);
            }
            setSelection(null);
          }}
        />
      ) : (
        <Tabs
          activeTab={tab}
          autoFocusContents
          onShowTab={(id: string) => {
            if (tab !== id && resolving) {
              ++targetRequest.current;
              setResolving(false);
            }
            setTab(id);
          }}
          tabs={[
            {
              id: "now",
              title: "플레이 중",
              content: (
                <NowPlaying
                  key={runningGame?.appid ?? "idle"}
                  runningGame={runningGame}
                  onOpenGame={selectGame}
                  onBrowse={() => setTab("games")}
                />
              ),
            },
            {
              id: "games",
              title: "게임",
              content: (
                <GamesList
                  detailed
                  view={libraryView}
                  runningId={runningGame?.appid}
                  onOpenGame={selectGame}
                />
              ),
            },
            { id: "compatibility", title: "호환성",
              content: tab === "compatibility" ? <CompatibilityTab /> : null },
            { id: "libraries", title: "라이브러리", content: <LibraryBrowser home={status?.home} /> },
            // Plugin-wide, so it belongs here rather than in the Quick Access
            // panel: nothing on it is about the game currently running.
            { id: "settings", title: "설정", content: <SettingsTab status={status} /> },
          ]}
        />
      )}
    </Focusable>
  );
}
