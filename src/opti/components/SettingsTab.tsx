import pkg from "../../../package.json";
import { wikiErrorText } from "../wikiDisplay";
import { language } from "../../locale/language";
import {
  ButtonItem,
  Field,
  PanelSection,
  PanelSectionRow,
  ToggleField,
} from "@decky/ui";
import { toaster } from "../../locale/toast";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { getPref, getWikiStatus, refreshWiki } from "../api";
import {
  REMEMBERED_QUESTIONS,
  forget,
  PREFERENCES_CHANGED,
  PREF_REMEMBER,
  setRemembering,
} from "../prefs";
import type { PayloadStatus, WikiStatus } from "../types";
import { Fsr4UpdateSettings } from "./Fsr4UpdateCard";
import { Centered, KeyValue, Mono, Notice, Pill } from "./Common";

const MAX_STATUS_POLLS = 10;

/** How old the list is, in the terms someone would actually ask it in. */
function describeAge(age: number | null): string {
  if (age === null || !Number.isFinite(age) || age < 0) return "시각 알 수 없음";
  const hours = age / 3600;
  if (hours < 1) return "1시간 이내";
  if (hours < 48) return `${Math.round(hours)}시간 전`;
  return `${Math.round(hours / 24)}일 전`;
}

/**
 * The plugin's own settings, as opposed to one game's.
 *
 * It exists for one reason: two prompts here offer "Remember my choice", and an
 * answer that can only be given and never taken back is a trap. Whatever is
 * remembered is listed by name with what it will do, each with a way to forget
 * it, plus the switch that stops answers being kept at all.
 *
 * Deliberately not in the Quick Access panel. That panel drives the game that
 * is running; this changes how the plugin behaves for every game, which is not
 * something to be reached for mid-session by accident.
 */
export function SettingsTab({ status }: Readonly<{ status: PayloadStatus | null }>) {
  const [readError, setReadError] = useState("");
  const [remembering, setRememberingState] = useState<boolean | null>(null);
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const [wiki, setWiki] = useState<WikiStatus | null>(null);
  const [polls, setPolls] = useState(0);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  // Decky may send both an activation and a click before React commits
  // disabled controls. Gate each operation synchronously.
  const saving = useRef(false);
  const downloading = useRef(false);
  const preferencesRead = useRef(0);
  const wikiRead = useRef(0);
  const mounted = useRef(false);
  const choices = useRef<HTMLDivElement>(null);
  const forgetIndex = useRef<number | null>(null);

  const load = useCallback(async () => {
    const revision = ++preferencesRead.current;
    try {
      const initial = await getPref(PREF_REMEMBER, true);
      if (initial.error) throw new Error(initial.error);
      const stored: Record<string, unknown> = {};
      if (initial.value === true) {
        for (const question of REMEMBERED_QUESTIONS) {
          const { value, error } = await getPref(question.key);
          if (error) throw new Error(error);
          if (value !== null && value !== undefined) stored[question.key] = value;
        }
      }
      if (revision !== preferencesRead.current) return;
      setRememberingState(initial.value === true);
      setAnswers(stored);
      setReadError("");
    } catch (exc) {
      if (revision !== preferencesRead.current) return;
      setReadError(exc instanceof Error ? exc.message : "설정에 접근할 수 없습니다.");
      setRememberingState(false);
      setAnswers({});
    }
  }, []);

  // Reading or saving remembered choices should not refresh the wiki, nor
  // should a slow initial request undo a later manual refresh.
  const loadWiki = useCallback(async (poll = 0) => {
    const revision = ++wikiRead.current;
    try {
      const snapshot = await getWikiStatus(false);
      if (revision !== wikiRead.current) return false;
      if (!snapshot) throw new Error("호환성 목록 상태를 읽지 못했습니다.");
      setPolls(poll);
      setWiki(snapshot);
      return true;
    } catch (exc) {
      if (revision !== wikiRead.current) return false;
      setWiki(previous => previous?.available ? { ...previous, error: String(exc), revalidating: false } : {
        url: "", entry_count: 0, available: false, source: null, fetched_at: null,
        age: null, stale: true, revision: "", revalidating: false, last_attempt: null,
        error: String(exc), tls: null, cache_path: "",
      });
      return false;
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    const sync = () => { if (!saving.current) void load(); };
    window.addEventListener(PREFERENCES_CHANGED, sync);
    void load();
    void loadWiki();
    return () => {
      mounted.current = false;
      ++preferencesRead.current;
      ++wikiRead.current;
      window.removeEventListener(PREFERENCES_CHANGED, sync);
    };
  }, [load, loadWiki]);

  // The initial status can describe an in-progress background refresh.
  // Read status only, sequentially, and stop as soon as the job completes.
  useEffect(() => {
    if (!wiki?.revalidating || refreshing || polls >= MAX_STATUS_POLLS) return;
    const timer = window.setTimeout(() => {
      if (!downloading.current) void loadWiki(polls + 1);
    }, 2000);
    return () => window.clearTimeout(timer);
  }, [wiki, refreshing, polls, loadWiki]);

  useLayoutEffect(() => {
    if (busy || forgetIndex.current === null) return;
    const index = forgetIndex.current;
    forgetIndex.current = null;
    const pane = choices.current;
    if (!pane || pane.ownerDocument.activeElement !== pane.ownerDocument.body) return;
    const rows = pane.querySelectorAll<HTMLElement>("[data-forget]");
    const next = rows[Math.min(index, rows.length - 1)] ?? pane.querySelector<HTMLElement>("[tabindex],button");
    next?.focus();
  }, [answers, busy]);

  const updateChoices = async (save?: () => Promise<void>) => {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    try {
      if (save) await save();
      if (mounted.current) await load();
    } catch (err) {
      toaster.toast({ title: "선택을 저장하지 못했습니다", body: String(err) });
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };

  const forgetChoice = (key: string) => {
    if (saving.current) return;
    const pane = choices.current;
    const index = pane && Array.from(pane.querySelectorAll<HTMLElement>("[data-forget]"))
      .findIndex(row => row.dataset.forget === key && row.contains(pane.ownerDocument.activeElement));
    if (index != null && index >= 0) forgetIndex.current = index;
    void updateChoices(() => forget(key));
  };

  const refresh = async () => {
    if (downloading.current) return;
    downloading.current = true;
    setRefreshing(true);
    try {
      const result = await refreshWiki();
      if (!mounted.current) return;
      if (!await loadWiki()) {
        toaster.toast({ title: "호환성 목록 상태를 확인하지 못했습니다", body: "다시 시도하세요." });
        return;
      }
      if (result.meta?.error) {
        toaster.toast({ title: "위키 새로고침 실패", body: result.count > 0
          ? `저장된 게임 목록 ${result.count}개를 계속 사용합니다.` : wikiErrorText(result.meta.error) });
        return;
      }
      toaster.toast({
        title: result.count > 0 ? "호환성 목록 다운로드 완료" : "아직 다운로드하지 못했습니다",
        body: result.count > 0
          ? `${result.count}개 항목.`
          : wikiErrorText(result.meta?.error ?? "위키에 연결하지 못했습니다."),
      });
    } catch (exc) {
      toaster.toast({ title: "아직 다운로드하지 못했습니다", body: String(exc) });
    } finally {
      downloading.current = false;
      setRefreshing(false);
    }
  };

  if (remembering === null) return <Centered>설정 읽는 중…</Centered>;

  const stored = REMEMBERED_QUESTIONS.filter((question) => question.key in answers);

  return (
    <>
      <div ref={choices} style={{ display: "contents" }}>
      <PanelSection title="기억된 선택">
        {readError ? <>
          <PanelSectionRow>
            <Notice tone="warn" title="기억된 선택을 읽지 못했습니다">{readError}</Notice>
          </PanelSectionRow>
          <PanelSectionRow>
            <ButtonItem layout="below" disabled={busy} onClick={() => void updateChoices()}>설정 다시 읽기</ButtonItem>
          </PanelSectionRow>
        </> : <>
        <PanelSectionRow>
          <ToggleField
            label="내 선택 기억하기"
            description={
              remembering
                ? "‘선택 기억하기’가 있는 질문은 응답을 저장해 다음부터 묻지 않을 수 있습니다."
                : "매번 다시 물으며 선택을 저장하지 않습니다."
            }
            checked={remembering}
            disabled={busy}
            bottomSeparator="standard"
            onChange={(checked) => void updateChoices(() => setRemembering(checked))}
          />
        </PanelSectionRow>

        {stored.length === 0 ? (
          <PanelSectionRow>
            <Notice tone="info">
              {remembering
                ? "아직 기억된 선택이 없습니다. 시작 옵션 관련 질문에서 선택을 기억할 수 있습니다."
                : "이 기능을 끄면 기존에 저장된 선택도 삭제됩니다."}
            </Notice>
          </PanelSectionRow>
        ) : (
          stored.map((question) => (
            <PanelSectionRow key={question.key}>
              <Field
                label={question.title}
                description={question.describe(answers[question.key])}
                onClick={() => forgetChoice(question.key)}
                onActivate={() => forgetChoice(question.key)}
                focusable={!busy}
                bottomSeparator="standard"
                childrenLayout="inline"
                childrenContainerWidth="min"
                {...({ "data-forget": question.key } as Record<string, string>)}
              >
                <Pill>다시 묻기</Pill>
              </Field>
            </PanelSectionRow>
          ))
        )}
        </>}
      </PanelSection>
      </div>

      <PanelSection title="호환성 목록">
        <PanelSectionRow>
          {wiki === null ? (
            <Notice tone="info">OptiScaler 위키 확인 중…</Notice>
          ) : wiki.available ? (
            // Available and *current* are different questions now that answers
            // come from cache: a list can be perfectly usable and months old,
            // and a refresh can be failing behind it without anything breaking.
            <Notice
              tone={wiki.error ? "warn" : "success"}
              title={`${wiki.entry_count}개 게임 등록됨`}
            >
              {wiki.source === "bundled"
                ? "플러그인에 포함된 목록입니다. 이 기기에서 아직 새 목록을 다운로드하지 않았습니다."
                : `다운로드 시점: ${describeAge(wiki.age)}.`}
              {wiki.error ? (
                <>
                  {" "}
                  최근 새로고침에 실패하여 기존 목록을 사용하고 있습니다. <Mono>{wikiErrorText(wiki.error)}</Mono>
                </>
              ) : wiki.revalidating && polls >= MAX_STATUS_POLLS ? (
                " 목록 갱신이 지연됩니다. 잠시 후 다시 확인하세요."
              ) : wiki.revalidating ? (
                " 최신 목록 확인 중입니다."
              ) : (
                ""
              )}
            </Notice>
          ) : (
            // The sentence the rest of the plugin could never show: when the
            // list will not download, every game reads as "not in the list",
            // and without the actual error there is nothing to act on.
            <Notice tone="error" title="호환성 목록을 다운로드하지 못했습니다">
              자동 설정에는 이 목록이 필요합니다. 목록이 없으면 모든 게임이 위키에 없는 것처럼 표시됩니다. {wiki.error ? <Mono>{wikiErrorText(wiki.error)}</Mono> : null}
            </Notice>
          )}
        </PanelSectionRow>
        <PanelSectionRow>
          <ButtonItem
            layout="below"
            disabled={refreshing}
            onClick={() => void refresh()}
          >
            {refreshing ? "다운로드 중…" : "다시 다운로드"}
          </ButtonItem>
        </PanelSectionRow>
        {wiki && (!wiki.available || wiki.error) ? (
          <PanelSectionRow>
            <Field bottomSeparator="none" focusable>
              <div style={{ width: "100%" }}>
                <KeyValue label="주소" value={<Mono>{wiki.url}</Mono>} />
                <KeyValue label="인증서" value={wiki.tls ?? "사용 가능한 인증서 없음"} />
                <KeyValue
                  label="마지막 시도"
                  value={
                    wiki.last_attempt
                      ? new Date(wiki.last_attempt * 1000).toLocaleString(language())
                      : "아직 시도하지 않음"
                  }
                />
              </div>
            </Field>
          </PanelSectionRow>
        ) : null}
      </PanelSection>

      <Fsr4UpdateSettings />

      <PanelSection title="정보">
        <PanelSectionRow>
          <Field bottomSeparator="none" focusable>
            <div style={{ width: "100%" }}>
              <KeyValue label="Decky Proton FSR" value={pkg.version} />
              <KeyValue label="Decky OptiScaler 모듈" value={status?.plugin_version ?? "—"} />
              <KeyValue label="기본 제공 OptiScaler" value={status?.optiscaler_version ?? "—"} />
              <KeyValue
                label="배포 파일"
                value={
                  !status ? "확인 중…" : status.extracted
                    ? status.archive_present ? "압축 해제됨" : "검증된 캐시 사용 중"
                    : !status.archive_present ? "압축 파일 확인 필요"
                    : !status.extractor ? "압축 해제 도구 없음"
                    : "아직 압축 해제되지 않음"
                }
              />
              <KeyValue label="내장 OptiPatcher" value={status ? status.optipatcher_version ?? "확인 필요" : "—"} />
              <KeyValue label="기본 프록시" value={status?.default_proxy ?? "—"} />
            </div>
          </Field>
        </PanelSectionRow>
      </PanelSection>
    </>
  );
}
