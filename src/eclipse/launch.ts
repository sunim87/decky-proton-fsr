import { acknowledgeEclipse, eclipseChange, exclusive, type Recipe } from "../layers";
import { account, liveOptions, sendOptions, optionGame, canSet } from "../steam";
import { callable } from "@decky/api";

type Task = {
  owner?: number | null;
  appid: string;
  task_id: string;
  phase: "install_launch_pending" | "restore_launch_pending";
  spec?: Recipe;
  options: string;
  allowed: string[];
};
export const launchTask = callable<[appid: string | null], Task | null>("eclipse_launch_task");
const finish = callable<[appid: string, taskId: string, phase: string], { ok: boolean; error?: string }>(
  "eclipse_finish_launch",
);
const fail = callable<[message: string], { ok: boolean }>("eclipse_fail_launch");
const syncing = new Map<string, { id: string; work: Promise<void> }>();

export async function currentLaunchOptions(appid: string): Promise<string> {
  if (!canSet(optionGame(appid))) throw Error("Steam 시작 옵션 저장 API를 사용할 수 없습니다.");
  const value = await liveOptions(appid);
  if (value === null)
    throw Error("현재 시작 옵션을 확인할 수 없습니다. Steam 게임 속성을 열고 다시 시도하세요.");
  return value;
}

const unchanged = (a: Task, b: Task | null) =>
  a.appid === b?.appid && a.task_id === b.task_id && a.phase === b.phase &&
  a.owner === b.owner && a.options === b.options &&
  JSON.stringify(a.allowed) === JSON.stringify(b.allowed) &&
  JSON.stringify(a.spec) === JSON.stringify(b.spec);
const conflict = "시작 옵션이 작업 중 변경되었습니다. 기존 옵션을 보호하기 위해 중단했습니다.";

async function writeAndVerify(pending: Task) {
  const { appid, task_id, phase } = pending;
  const owner = account();
  if (pending.owner != null && pending.owner !== owner) throw Error("Steam 계정이 변경되었습니다.");
  try {
    let current = await currentLaunchOptions(appid);
    if (owner !== account()) throw Error("Steam 계정이 변경되었습니다.");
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
    if (!unchanged(pending, await launchTask(appid))) throw new Error("시작 옵션 작업이 변경되었습니다.");
    if (owner !== account() || (await currentLaunchOptions(appid)) !== current || owner !== account())
      throw Error(conflict);
    const rejected = change?.stage();
    if (current !== options) {
      const result = await sendOptions(appid, options);
      if (result === false) {
        rejected?.();
        throw new Error("Steam 시작 옵션 설정에 실패했습니다.");
      }
      // Some Steam builds return void immediately and update the details store later.
      for (const delay of [0, 100, 200, 400, 800, 1500]) {
        if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
        if (owner !== account()) throw new Error(conflict);
        const observed = await liveOptions(appid);
        // Subscription and live getter can briefly disagree as Steam updates.
        // A missing consensus cannot authorize success or a second write.
        if (observed === null) continue;
        current = observed;
        if (current === options) break;
        if (!allowed.includes(current)) throw new Error(conflict);
      }
      if (current !== options)
        throw new Error("Steam 시작 옵션 저장을 확인하지 못했습니다. 게임 속성을 확인하고 다시 시도하세요.");
    }
    if (owner !== account()) throw Error(conflict);
    change?.finish();
    const result = await finish(appid, task_id, phase);
    if (!result.ok) throw new Error(result.error || "시작 옵션 완료 기록을 저장하지 못했습니다.");
    if (owner === account()) acknowledgeEclipse(appid, phase + "/" + task_id);
  } catch (e) {
    // A delayed response from a previous phase must not mark its successor as failed.
    try {
      if (unchanged(pending, await launchTask(appid))) await fail(String(e));
    } catch { /* Keep the original Steam error if Decky disconnected. */ }
    throw e;
  }
}

export async function syncLaunch(appid: string, restoreOnly = false): Promise<void> {
  const caller = account();
  const pending = await launchTask(appid);
  if (!pending) return;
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
  const id = caller + "/" + pending.phase + "/" + pending.task_id;
  const existing = syncing.get(appid);
  if (existing) {
    if (existing.id === id) return existing.work;
    // A restore superseding an old install needs a fresh task and a fresh Steam value.
    await existing.work.catch(() => {});
    if (caller !== account()) throw Error("Steam 계정이 변경되었습니다.");
    return syncLaunch(appid, restoreOnly);
  }
  const work = exclusive(Number(appid) >>> 0, () => writeAndVerify(pending)).finally(() =>
    syncing.delete(appid),
  );
  syncing.set(appid, { id, work });
  return work;
}
