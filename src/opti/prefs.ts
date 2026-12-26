/**
 * The answers the user asked not to be asked for twice.
 *
 * Two questions in this plugin interrupt something: whether to set the Steam
 * launch options after an install, and what to do with them when OptiScaler is
 * removed. Both carry "Remember my choice", and a remembered answer is applied
 * silently from then on — which is only acceptable if it can be taken back.
 * That is what the Settings tab is for, and why every read goes through here:
 * turning remembering off makes `recall` return nothing at all, so the question
 * comes back without anything having to be un-stored first.
 */
import { getPref, setPref } from "./api";
import type { LaunchAction } from "./launchOptions";

/** Whether answers are remembered at all. Absent means yes. */
export const PREF_REMEMBER = "remember_choices";
/** "always" | "never" — set the launch options after an install? */
export const PREF_INSTALL_LAUNCH = "launch_options";
/** A `LaunchAction` — what to do with them when OptiScaler is removed. */
export const PREF_REMOVE_LAUNCH = "remove_launch_options";
// A save can finish after the originating view has closed. Notify the
// currently mounted settings tab only once the backend confirms the write.
export const PREFERENCES_CHANGED = "decky-optiscaler:preferences-changed";

async function storeChoice(key: string, value: unknown) {
  const result = await setPref(key, value);
  if (result?.ok) window.dispatchEvent(new window.Event(PREFERENCES_CHANGED));
  return result;
}

const unsupportedChoice = "지원하지 않는 응답입니다. 다음에 다시 묻습니다.";

/** The questions the Settings tab can show and forget, in the order it shows them. */
export const REMEMBERED_QUESTIONS: {
  key: string;
  title: string;
  describe: (value: unknown) => string;
}[] = [
  {
    key: PREF_INSTALL_LAUNCH,
    title: "설치 후 시작 옵션 설정",
    describe: (value) =>
      value === "always"
        ? "묻지 않고 설정합니다."
        : value === "never" ? "설정하지 않고 Steam의 현재 옵션을 유지합니다." : unsupportedChoice,
  },
  {
    key: PREF_REMOVE_LAUNCH,
    title: "OptiScaler 제거 시 시작 옵션 처리",
    describe: (value) =>
      value === "restore"
        ? "설치 전 옵션을 복원합니다."
        : value === "clear"
          ? "OptiScaler 재정의 옵션만 제거합니다."
          : value === "keep" ? "현재 옵션을 그대로 유지합니다." : unsupportedChoice,
  },
];

export async function isRemembering(): Promise<boolean> {
  try {
    const result = await getPref(PREF_REMEMBER, true);
    return !result.error && result.value === true;
  } catch {
    // A failed read must never silently apply a saved launch action.
    return false;
  }
}

/** A stored answer, or null when there is none — or when remembering is off. */
export async function recall(key: string): Promise<unknown | null> {
  if (!(await isRemembering())) return null;
  try {
    const { value } = await getPref(key);
    return value ?? null;
  } catch {
    return null;
  }
}

export async function recallLaunchAction(key: string): Promise<LaunchAction | null> {
  const value = await recall(key);
  return value === "restore" || value === "clear" || value === "keep" ? value : null;
}

/** Store an answer, unless the user has turned remembering off. */
export async function remember(key: string, value: unknown): Promise<void> {
  if (!(await isRemembering())) return;
  try {
    await storeChoice(key, value);
  } catch {
    /* a preference that will not save is a question asked again, not a failure */
  }
}

export async function forget(key: string): Promise<void> {
  const result = await storeChoice(key, null);
  if (result?.ok === false) throw new Error(result.error || "저장한 응답을 지우지 못했습니다.");
}

/**
 * Turn remembering on or off.
 *
 * Switching it off also drops what is already stored: leaving the answers in
 * place would mean turning it back on silently restored decisions the user has
 * just said they wanted to be asked about again.
 */
export async function setRemembering(enabled: boolean): Promise<void> {
  // The backend clears both launch choices in the same settings-file commit.
  const result = await storeChoice(PREF_REMEMBER, enabled);
  if (result?.ok === false) throw new Error(result.error || "기억 설정을 저장하지 못했습니다.");
}
