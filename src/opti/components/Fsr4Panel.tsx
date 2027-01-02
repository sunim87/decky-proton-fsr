import { ButtonItem, PanelSection, PanelSectionRow } from "@decky/ui";
import { toaster } from "../../locale/toast";
import { LITE_MODES, releaseDate, useFastLite, type FastLiteProps } from "../hooks/useFastLite";
import { importFsr4Files } from "../api";
import type { Fsr4Source, GpuInfo } from "../types";
import { KeyValue, Mono, Notice, Pill, notifyPreservedFiles } from "./Common";

interface Props extends FastLiteProps {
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

export function Fsr4Panel(props: Props) {
  const { targetDir, sources, gpu, locked } = props;
  const { report, error, busy, change, recheck, build, choices, update, previous, apply, restore } = useFastLite(props);
  const ffx = report?.ffx_upscaler;
  const problems = report?.problems ?? [];
  const isSdkFile = (name: string) => /^amd_fidelityfx_(?:(?:upscaler|framegeneration)_)?(?:dx12|vk)\.dll$/i.test(name);
  const sdkProblem = problems.some(isSdkFile);
  const canRestore = report?.can_restore_sdk && (sdkProblem || (build && build.id !== "bundled"));
  const checked = ffx?.fsr4_capable && !sdkProblem && build?.known;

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
            description={LITE_MODES[choice.variant].about}
            onClick={() => apply(choice)}>
            {choice.id === build?.id ? "현재 사용 중" : LITE_MODES[choice.variant].label}
          </ButtonItem>
        </PanelSectionRow>
      ))}

      {update ? (
        <PanelSectionRow>
          <ButtonItem layout="below" disabled={locked || busy} onClick={() => apply(update, true)}>
            {"최신 고속 빌드로 업데이트 · " + releaseDate(update.release ?? "")}
          </ButtonItem>
        </PanelSectionRow>
      ) : null}
      {previous ? (
        <PanelSectionRow>
          <ButtonItem layout="below" disabled={locked || busy}
            description={[LITE_MODES[previous.variant].name, releaseDate(previous.release ?? "")].join(" · ")}
            onClick={() => apply(previous, true)}>
            이전 고속 빌드로 되돌리기
          </ButtonItem>
        </PanelSectionRow>
      ) : null}
      {canRestore ? (
        <PanelSectionRow>
          <ButtonItem layout="below" disabled={locked || busy}
            description="게임 종료 후 SDK 2.4와 FSR 4.1.2 INT8 Lite를 복원합니다."
            onClick={restore}>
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
