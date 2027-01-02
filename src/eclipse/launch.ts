import { readWithin } from "../readDeadline";
import { checkLegacyFrames } from "../commands";
import { acknowledgeEclipse, eclipseChange, exclusive, recoverMod, type Recipe } from "../layers";
import { account, response as waitForReply, verifyLaunchWrite, liveOptions, sendOptions, optionGame, canSet, checkWrite } from "../steam";
import { callable } from "@decky/api";
import { RunningApps } from "../overlay/util/settings";

export function restoreBlocked(appid: string) {
  const running = RunningApps.currentId();
  return running === undefined || running === appid;
}

type Task = {
  owner?: number | null;
  source?: string | null;
  appid: string;
  task_id: string;
  phase: "install_launch_pending" | "restore_launch_pending";
  spec?: Recipe;
  options: string;
  allowed: string[];
};
const readTask = callable<[appid: string | null, owner:number], Task | null>("eclipse_launch_task");
export const launchTask = (appid:string|null) => readWithin(readTask(appid,account()), 8000, "시작 옵션 기록");
const finish = callable<[appid: string, taskId: string, phase: string, owner:number], { ok: boolean; error?: string }>(
  "eclipse_finish_launch",
);
const fail = callable<[message: string, owner:number], { ok: boolean }>("eclipse_fail_launch");
const syncing = new Map<string, { id: string; work: Promise<void> }>();

const changed = "선택한 게임이나 설치 상태가 바뀌었습니다. 다시 확인하세요.";
export async function currentLaunchOptions(appid: string, source?: string): Promise<string> {
  if (!canSet(optionGame(appid, source))) throw Error("Steam 시작 옵션 저장 API를 사용할 수 없습니다.");
  const value = await liveOptions(appid);
  if (value === null)
    throw Error("현재 시작 옵션을 확인할 수 없습니다. Steam 게임 속성을 열고 다시 시도하세요.");
  return value;
}

const unchanged = (a: Task, b: Task | null) =>
  a.appid === b?.appid && a.task_id === b.task_id && a.phase === b.phase &&
  a.owner === b.owner && a.source === b.source && a.options === b.options &&
  JSON.stringify(a.allowed) === JSON.stringify(b.allowed) &&
  JSON.stringify(a.spec) === JSON.stringify(b.spec);
const conflict = "시작 옵션이 작업 중 변경되었습니다. 기존 옵션을 보호하기 위해 중단했습니다.";

async function writeAndVerify(pending: Task, source?: string) {
  const { appid, task_id, phase } = pending;
  const owner = account();
  const game = optionGame(appid, source);
  if (pending.owner != null && pending.owner !== owner) throw Error("Steam 계정이 변경되었습니다.");
  const blocked = () => phase === "restore_launch_pending" && restoreBlocked(appid);
  if (blocked()) throw Error("게임 종료 후 복구 가능");
  let confirming=false;
  try {
    const current = await currentLaunchOptions(appid, source);
    if (owner !== account()) throw Error("Steam 계정이 변경되었습니다.");
    if (pending.spec) {
      await recoverMod(game, current, owner, phase + "/" + task_id);
      if (owner !== account()) throw Error("Steam 계정이 변경되었습니다.");
      if (game.shortcut !== optionGame(appid).shortcut) throw Error(changed);
    }
    const change = pending.spec
      ? eclipseChange(
          appid,
          current,
          pending.spec,
          phase === "restore_launch_pending",
          pending.allowed,
          phase + "/" + task_id,
          true, // writeAndVerify already owns this game's launch options lock
        )
      : null;
    const options = change?.value ?? pending.options;
    const allowed = change ? [current, options] : pending.allowed;
    if (!allowed.includes(current)) throw new Error(conflict);
    if (!change) checkLegacyFrames(current,options);
    if (!unchanged(pending, await launchTask(appid))) throw new Error("시작 옵션 작업이 변경되었습니다.");
    if (owner !== account() || (await currentLaunchOptions(appid, source)) !== current || owner !== account() ||
        game.shortcut !== optionGame(appid).shortcut)
      throw Error(conflict);
    // Account and option reads can outlive a game launch. Leave the journal
    // pending until Steam confirms the target has stopped.
    if (blocked()) throw Error("게임 종료 후 복구 가능");
    if (current !== options) checkWrite(game.id);
    const rejected = change?.stage();
    if (current !== options) {
      const result = await sendOptions(appid, options);
      if (result === false) {
        rejected?.();
        throw new Error("Steam 시작 옵션 설정에 실패했습니다.");
      }
      const check = await verifyLaunchWrite(game, current, options, () => owner === account());
      if (owner !== account() || (check.current !== null && !allowed.includes(check.current))) throw Error(conflict);
      if (!check.confirmed)
        throw new Error("Steam 시작 옵션 저장을 확인하지 못했습니다. 게임 속성을 확인하고 다시 시도하세요.");
    }
    if (owner !== account() || game.shortcut !== optionGame(appid).shortcut) throw Error(conflict);
    change?.finish();
    // A dropped journal acknowledgement must release the per-game lock.
    // Do not resend a write or report the operation failed while its
    // completion may still be reaching the backend.
    confirming=true;
    const result = await waitForReply(finish(appid, task_id, phase, owner),8000);
    if (!result) throw Error("시작 옵션 완료 기록을 확인하지 못했습니다. 게임 목록을 새로고침하세요.");
    confirming=false;
    if (!result.ok) throw new Error(result.error || "시작 옵션 완료 기록을 저장하지 못했습니다.");
    if (owner === account()) acknowledgeEclipse(game, phase + "/" + task_id);
  } catch (e) {
    // A delayed response from a previous phase must not mark its successor as failed.
    try {
      if (!confirming && !blocked() && owner===account() && unchanged(pending, await launchTask(appid)) && owner===account())
        await waitForReply(fail(String(e),owner),2000);
    } catch { /* Keep the original Steam error if Decky disconnected. */ }
    throw e;
  }
}

export async function syncLaunch(appid: string, restoreOnly = false, canResume?: () => boolean, source?: string): Promise<void> {
  const caller = account();
  // Automatic recovery can lose its first per-game read even after the list loaded.
  // Retry that read once, strictly before any Steam operation.
  const pending = await launchTask(appid).catch(e => {
    if (!canResume?.() || caller !== account()) throw e;
    return launchTask(appid);
  });
  if (!pending || (canResume && !canResume())) return;
  if (!caller || caller !== account()) throw Error("Steam 계정이 변경되었습니다.");
  if (
    pending.appid !== appid ||
    !pending.task_id ||
    !["install_launch_pending", "restore_launch_pending"].includes(pending.phase)
  ) {
    throw new Error("시작 옵션 작업 정보를 확인하지 못했습니다.");
  }
  if (pending.owner != null && pending.owner !== account())
    throw Error("이클립스를 적용한 Steam 계정에서 시작 옵션 작업을 완료하세요.");
  if (restoreOnly && pending.phase !== "restore_launch_pending") {
    throw new Error("설치가 보류된 모드입니다. 원상 복구를 진행하세요.");
  }
  if (source != null && pending.source != null && source !== pending.source) throw Error(changed);
  const target = pending.source ?? source;
  const id = caller + "/" + pending.phase + "/" + pending.task_id + "/" + target;
  const existing = syncing.get(appid);
  if (existing) {
    if (existing.id === id) return existing.work;
    // A restore superseding an old install needs a fresh task and a fresh Steam value.
    await existing.work.catch(() => {});
    if (caller !== account()) throw Error("Steam 계정이 변경되었습니다.");
    return syncLaunch(appid, restoreOnly, canResume, source);
  }
  const work = exclusive(Number(appid) >>> 0, () => writeAndVerify(pending, target)).finally(() =>
    syncing.delete(appid),
  );
  syncing.set(appid, { id, work });
  return work;
}
