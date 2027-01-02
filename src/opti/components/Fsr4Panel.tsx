import { useRef } from "react";
import { ButtonItem, PanelSection, PanelSectionRow, showModal, ConfirmModal } from "@decky/ui";
import { toaster } from "../../locale/toast";
import { useInstallCheck, type InstallCheckProps } from "../hooks/useInstallCheck";
import { restoreFsr4Build, setFsr4Build, importFsr4Files, verifyInstall } from "../api";
import type { Fsr4Source, GpuInfo, VerifyResult } from "../types";
import { KeyValue, Mono, Notice, Pill, notifyPreservedFiles } from "./Common";

interface Props extends InstallCheckProps {
  sources: Fsr4Source[];
  gpu: GpuInfo | undefined;
  onChanged: () => Promise<void> | void;
}

const GPU_NOTE: Record<string, string> = {
  native: "이 GPU는 FSR 4를 기본 지원합니다.",
  int8: "이 GPU는 INT8 모델을 통해 FSR 4를 실행할 수 있습니다.",
  experimental: "공식 SDK 2.4의 FSR 4.1.2 INT8 Lite가 기본입니다. Steam Deck에서의 동작은 게임별 확인이 필요합니다.",
  unsupported:
    "SDK 2.4는 RX 6000과 일부 APU를 지원합니다. Steam Deck은 공식 지원 목록에 명시되어 있지 않아 게임별 확인이 필요합니다.",
  unknown: "sysfs에서 GPU를 식별하지 못했습니다.",
};

type FastBuild = NonNullable<VerifyResult["fsr4_choices"]>[number];

const FAST_BUILDS: Record<FastBuild["variant"], { label: string; about: string }> = {
  exact: {
    label: "화질 동일 빌드 적용",
    about: "기본 FSR 4.1.2 Lite와 화질이 같고 연산 시간이 줄어듭니다.",
  },
  lossy: {
    label: "속도 우선 빌드 적용",
    about: "가장 빠르지만 AI 연산을 두 프레임마다 한 번만 실행해 화질이 달라집니다.",
  },
};

async function inspect(targetDir: string) {
  const report = await verifyInstall(targetDir);
  if (!report?.ok) throw new Error(report?.error || "설치 파일을 검사하지 못했습니다.");
  return report;
}

export function Fsr4Panel(props: Props) {
  const { targetDir, sources, gpu, locked } = props;
  const { value: report, error, busy, change, recheck } = useInstallCheck(props, inspect);
  const build = report?.fsr4_build;
  const ffx = report?.ffx_upscaler;
  const problems = report?.problems ?? [];
  const isSdkFile = (name: string) => /^amd_fidelityfx_(?:(?:upscaler|framegeneration)_)?(?:dx12|vk)\.dll$/i.test(name);
  const sdkProblem = problems.some(isSdkFile);
  const canRestore = report?.can_restore_sdk && (sdkProblem || (build && build.id !== "bundled"));
  const choices = (report?.fsr4_choices ?? []).filter((choice) => FAST_BUILDS[choice.variant]);
  const checked = ffx?.fsr4_capable && !sdkProblem && build?.known;

  const pending = useRef<object | null>(null);
  const restore = async () => {
    try {
      await change(async () => {
        const result = await restoreFsr4Build(targetDir, report?.sdk_revision);
        notifyPreservedFiles(props.gameName ?? "OptiScaler", result.preserved_folder);
        if (!result.ok) throw new Error(result.error || "SDK 파일을 복원하지 못했습니다.");
        toaster.toast({ title: "기본 업스케일러 복원 완료", body: "SDK 2.4 / FSR 4.1.2 INT8 Lite" });
      });
    } catch (exc) {
      toaster.toast({ title: "업스케일러 복원 상태를 확인하세요", body: String(exc) });
    }
  };

  const applyBuild = async (choice: FastBuild) => {
    try {
      await change(async () => {
        const result = await setFsr4Build(targetDir, choice.id, report?.sdk_revision);
        notifyPreservedFiles(props.gameName ?? "OptiScaler", result.preserved_folder);
        if (!result.ok) throw new Error(result.error || "FSR 4 빌드를 적용하지 못했습니다.");
        toaster.toast({ title: "FSR 4 고속 빌드 적용 완료", body: "다음 게임 실행부터 적용됩니다." });
      });
    } catch (exc) {
      toaster.toast({ title: "FSR 4 빌드 적용 상태를 확인하세요", body: String(exc) });
    }
  };

  const confirmBuild = (choice: FastBuild) => {
    if (busy || locked) return;
    const request = {};
    pending.current = request;
    showModal(
      <ConfirmModal strTitle="FSR 4 고속 빌드를 적용할까요?"
        strOKButtonText="다운로드 및 적용" strCancelButtonText="취소"
        onCancel={() => {
          if (pending.current === request) pending.current = null;
        }}
        onOK={() => {
          if (pending.current !== request) return;
          pending.current = null;
          void applyBuild(choice);
        }}>
        <div>{FAST_BUILDS[choice.variant].about}</div>
        <div style={{ marginTop: 8 }}>
          AMD의 공식 파일이 아니라 cyboman이 수정한 DLL입니다. GitHub에서 약 10~13 MB를 내려받아 설치합니다.
        </div>
        <div style={{ marginTop: 8 }}>
          온라인 게임이나 안티치트가 있는 게임에는 사용하지 마세요. 기본 업스케일러는 언제든 복원할 수 있습니다.
        </div>
      </ConfirmModal>
    );
  };

  const confirmRestore = () => {
    if (!canRestore || busy || locked) return;
    const request = {};
    pending.current = request;
    showModal(
      <ConfirmModal strTitle="기본 업스케일러를 복원할까요?"
        strOKButtonText="복원" strCancelButtonText="취소"
        onCancel={() => {
          if (pending.current === request) pending.current = null;
        }}
        onOK={() => {
          if (pending.current !== request) return;
          pending.current = null;
          void restore();
        }}>
        직접 넣은 빌드를 포함해 SDK 파일 6개를 교체합니다. 설치 후 변경된 것으로 확인된 파일은 별도 폴더에 보관합니다.
        업스케일러는 FSR 4.1.2 INT8 Lite로 돌아가며 프레임 생성 설정은 유지됩니다.
      </ConfirmModal>
    );
  };

  return (
    <PanelSection title="설치된 파일 및 FSR 4">
      <PanelSectionRow>
        <div style={{ padding: "2px 0" }}>
          <div style={{ marginBottom: "6px" }}>
            {report?.complete ? (
              <Pill color="#2f6b3f">모든 파일 설치됨</Pill>
            ) : report ? (
              <Pill color="#8a5a2b">문제 {problems.length}개</Pill>
            ) : (
              <Pill>{error ? "검사 실패" : "확인 중…"}</Pill>
            )}
            {gpu?.generation ? <Pill>{gpu.generation}</Pill> : null}
          </div>
          <KeyValue label="업스케일러 빌드" value={build?.known ? build.label : build ? "미등록 빌드" : "미확인"} />
          <KeyValue
            label={<Mono>amd_fidelityfx_upscaler_dx12.dll</Mono>}
            value={
              !ffx ? "미확인" : !ffx.present ? "누락됨" : ffx.version ? "v" + ffx.version : "버전 미확인"
            }
          />
          <KeyValue
            label="FSR 4 파일 검사"
            value={sdkProblem ? "확인 필요" : checked ? "통과" : "미확인"}
          />
        </div>
      </PanelSectionRow>

      {error && (
        <PanelSectionRow><Notice tone="error" title="설치 파일 검사 실패">
          {error} ‘설치된 파일 다시 검사’를 누르세요.
        </Notice></PanelSectionRow>
      )}
      {checked ? (
        <PanelSectionRow>
          <Notice tone="success" title="FSR 4 파일 있음">
            실제 게임에서 FSR 4가 실행됐는지는 진단 로그로 확인하세요.
          </Notice>
        </PanelSectionRow>
      ) : null}

      {problems.length > 0 ? (
        <PanelSectionRow>
          <Notice tone="warn" title="누락되거나 일치하지 않는 파일">
            <div style={{ overflowWrap: "anywhere", marginBottom: 6 }}>{problems.join(", ")}</div>
            {sdkProblem && canRestore ? "아래에서 기본 업스케일러를 복원하면 SDK 파일을 교체합니다. " : ""}
            {problems.includes("OptiScaler.ini") ? "설정 파일을 초기화하거나 다시 설치하세요."
              : (!canRestore || !problems.every(isSdkFile)) ? "게임을 종료한 뒤 설치 폴더를 확인하세요." : ""}
          </Notice>
        </PanelSectionRow>
      ) : null}

      {choices.length > 0 ? (
        <PanelSectionRow>
          <Notice tone="info" title="선택 사항: FSR 4.1.2 Lite 고속 빌드">
            이 GPU에 맞춰 연산을 줄인 비공식 DLL입니다. 체감 차이는 게임과 해상도에 따라 다릅니다.
          </Notice>
        </PanelSectionRow>
      ) : null}
      {choices.map((choice) => (
        <PanelSectionRow key={choice.id}>
          <ButtonItem layout="below" disabled={locked || busy || choice.id === build?.id}
            description={FAST_BUILDS[choice.variant].about}
            onClick={() => confirmBuild(choice)}>
            {choice.id === build?.id ? "현재 사용 중" : FAST_BUILDS[choice.variant].label}
          </ButtonItem>
        </PanelSectionRow>
      ))}

      {canRestore ? (
        <PanelSectionRow>
          <ButtonItem layout="below" disabled={locked || busy}
            description="게임 종료 후 SDK 2.4와 FSR 4.1.2 INT8 Lite를 복원합니다."
            onClick={confirmRestore}>
            기본 업스케일러 복원
          </ButtonItem>
        </PanelSectionRow>
      ) : null}
      <PanelSectionRow>
        <ButtonItem layout="below" disabled={busy || (!report && !error)} onClick={() => void recheck()}>
          설치된 파일 다시 검사
        </ButtonItem>
      </PanelSectionRow>

      {gpu?.fsr4 ? (
        <PanelSectionRow>
          <Notice tone={gpu.fsr4 === "unsupported" ? "warn" : "info"} title="현재 기기">
            {gpu.name ? `${gpu.name}. ` : ""}
            {GPU_NOTE[gpu.fsr4] ?? GPU_NOTE.unknown}
            {" "}DX11 게임은 DX12 연동 설정도 확인하세요.
          </Notice>
        </PanelSectionRow>
      ) : null}

      {sources.length > 0 ? (
        <>
          <PanelSectionRow>
            <Notice tone="info" title="선택 사항: 드라이버 FSR 4">
              OptiScaler는 함께 제공되는 SDK 대신 AMD의 <Mono>amdxcffx64.dll</Mono> 파일에서 FSR 4를 불러올 수도 있습니다. 특정 드라이버 빌드가 필요한 경우에만 사용하세요. 이 기기에서 찾은 파일:
            </Notice>
          </PanelSectionRow>
          {sources.map((source) => (
            <PanelSectionRow key={source.path}>
              <ButtonItem
                layout="below"
                disabled={locked || busy || !report}
                description={source.files.join(", ")}
                onClick={async () => {
                  try {
                    await change(async () => {
                      const result = await importFsr4Files(targetDir, source.path, {
                        revision: source.revision, sdk_revision: report?.sdk_revision, files: source.files,
                      });
                      notifyPreservedFiles(props.gameName ?? "OptiScaler", result.preserved_folder);
                      if (!result.ok) throw new Error(result.error || "복사 실패");
                      toaster.toast({ title: "게임 폴더에 복사했습니다", body: (result.imported ?? source.files).join(", ") });
                    });
                  } catch (exc) {
                    toaster.toast({ title: "복사 상태를 확인하세요", body: String(exc) });
                  }
                }}
              >
                <span translate="no">{shorten(source.path)}</span>
              </ButtonItem>
            </PanelSectionRow>
          ))}
        </>
      ) : null}
    </PanelSection>
  );
}

function shorten(path: string, keep = 3) {
  const parts = path.split("/").filter(Boolean);
  return parts.length <= keep ? path : `…/${parts.slice(-keep).join("/")}`;
}
