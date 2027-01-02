import { useEffect, useLayoutEffect, useRef } from "react";
import { ConfirmModal, showModal } from "@decky/ui";
import { toaster } from "../../locale/toast";
import { restoreFsr4Build, setFsr4Build, verifyInstall } from "../api";
import { AntiCheatWarning, startOnCancel } from "../components/AntiCheat";
import { notifyPreservedFiles } from "../components/Common";
import { onFsr4Event } from "../fsr4Events";
import type { FastBuild, GameDetail } from "../types";
import { useInstallCheck, type InstallCheckProps } from "./useInstallCheck";

export const LITE_MODES: Record<FastBuild["variant"], { name: string; label: string; about: string }> = {
  exact: {
    name: "화질 동일",
    label: "화질 동일 빌드 적용",
    about: "기본 FSR 4.1.2 Lite와 화질이 같고 연산 시간이 줄어듭니다.",
  },
  lossy: {
    name: "속도 우선",
    label: "속도 우선 빌드 적용",
    about: "가장 빠르지만 AI 연산을 두 프레임마다 한 번만 실행해 화질이 달라집니다.",
  },
};

/** "dll-2026-11-22" is how the project names a release; people read the date. */
export const releaseDate = (release: string) => release.replace(/^dll-/, "");

async function inspect(targetDir: string) {
  const report = await verifyInstall(targetDir);
  if (!report?.ok) throw new Error(report?.error || "설치 파일을 검사하지 못했습니다.");
  return report;
}

interface Question { modal?: ReturnType<typeof showModal> }

export interface FastLiteProps extends InstallCheckProps {
  anticheat?: GameDetail["anticheat"];
}

/**
 * The Lite DLL in one game and the only ways to change it.
 *
 * The Settings tab and the manual installer both use this, so they ask the same
 * questions and refuse in the same situations.
 */
export function useFastLite(props: FastLiteProps) {
  const { targetDir, locked } = props;
  const { value: report, error, busy, state, change, recheck } = useInstallCheck(props, inspect);
  const pending = useRef<Question | null>(null);
  // The answer belongs to the files and the game state that were shown. `change`
  // refuses anything older, so do not leave a question open that does nothing.
  useLayoutEffect(() => () => {
    const question = pending.current;
    pending.current = null;
    question?.modal?.Close();
  }, [state]);
  const ready = Boolean(report) && !busy && !locked;
  // A download from the update card changes which builds still need one. A
  // change in progress checks the files again by itself when it ends.
  const reread = useRef<(() => unknown) | null>(null);
  reread.current = busy ? null : recheck;
  useEffect(() => onFsr4Event((event) => { if (event === "download") void reread.current?.(); }), []);

  const run = async (write: () => ReturnType<typeof setFsr4Build>, failed: string, title: string, body: string, warning: string) => {
    try {
      await change(async (late) => {
        const result = await write();
        notifyPreservedFiles(props.gameName ?? "OptiScaler", result.preserved_folder);
        if (!result.ok) throw new Error(result.error || failed);
        // Another build may have been applied since. Do not announce this one.
        toaster.toast(late() ? {
          title: "이전 요청의 응답이 늦게 도착했습니다", body: "게임 화면에서 현재 적용된 빌드를 확인하세요.",
        } : { title, body });
      });
    } catch (exc) {
      toaster.toast({ title: warning, body: String(exc) });
    }
  };

  const ask = (modal: { title: string; ok: string; body: React.ReactNode; risky?: boolean }, accepted: () => void) => {
    if (!ready) return;
    if (pending.current) return;
    const request: Question = {};
    pending.current = request;
    request.modal = showModal(
      <ConfirmModal strTitle={modal.title} strOKButtonText={modal.ok}
        {...(modal.risky ? startOnCancel() : { strCancelButtonText: "취소" })}
        onCancel={() => {
          if (pending.current === request) pending.current = null;
        }}
        onOK={() => {
          if (pending.current !== request) return;
          pending.current = null;
          accepted();
        }}>
        {modal.body}
      </ConfirmModal>
    );
    // Steam can also close it without either answer.
    void request.modal?.ClosedPromise?.then(() => { if (pending.current === request) pending.current = null; });
  };

  /** `keepSettings` moves between faster builds without touching the chosen upscaler. */
  const apply = (build: FastBuild, keepSettings = false) => ask({
    title: "FSR 4 고속 빌드를 적용할까요?",
    ok: build.cached ? "적용" : "다운로드 및 적용",
    risky: Boolean(props.anticheat?.length),
    body: <>
      <div>
        <strong>{LITE_MODES[build.variant].name}</strong>{build.release ? " · " + releaseDate(build.release) : ""}
      </div>
      <div>{LITE_MODES[build.variant].about}</div>
      <div style={{ marginTop: 8 }}>
        {build.cached
          ? "AMD의 공식 파일이 아니라 cyboman이 수정한 DLL입니다. 이미 받은 파일을 사용하므로 다시 내려받지 않습니다."
          : "AMD의 공식 파일이 아니라 cyboman이 수정한 DLL입니다. GitHub에서 약 10~13 MB를 내려받아 설치합니다."}
      </div>
      <AntiCheatWarning found={props.anticheat} />
      <div style={{ marginTop: 8 }}>
        온라인 게임이나 안티치트가 있는 게임에는 사용하지 마세요. 기본 업스케일러는 언제든 복원할 수 있습니다.
      </div>
    </>,
  }, () => void run(
    () => setFsr4Build(targetDir, build.id, report?.sdk_revision, keepSettings),
    "FSR 4 빌드를 적용하지 못했습니다.",
    "FSR 4 고속 빌드 적용 완료", "다음 게임 실행부터 적용됩니다.", "FSR 4 빌드 적용 상태를 확인하세요",
  ));

  const restore = () => ask({
    title: "기본 업스케일러를 복원할까요?",
    ok: "복원",
    body: "직접 넣은 빌드를 포함해 SDK 파일 6개를 교체합니다. 설치 후 변경된 것으로 확인된 파일은 별도 폴더에 보관합니다. " +
      "업스케일러는 FSR 4.1.2 INT8 Lite로 돌아가며 프레임 생성 설정은 유지됩니다.",
  }, () => void run(
    () => restoreFsr4Build(targetDir, report?.sdk_revision),
    "SDK 파일을 복원하지 못했습니다.",
    "기본 업스케일러 복원 완료", "SDK 2.4 / FSR 4.1.2 INT8 Lite", "업스케일러 복원 상태를 확인하세요",
  ));

  return {
    report, error, busy, ready, change, recheck, apply, restore,
    build: report?.fsr4_build ?? null,
    choices: (report?.fsr4_choices ?? []).filter((choice) => LITE_MODES[choice.variant]),
    update: report?.fsr4_update ?? null,
    previous: report?.fsr4_previous ?? null,
  };
}

export type FastLite = ReturnType<typeof useFastLite>;
