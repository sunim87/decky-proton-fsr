import { ButtonItem, PanelSection, PanelSectionRow, ToggleField } from "@decky/ui";
import { toaster } from "../../locale/toast";
import { getOptipatcherStatus, installOptipatcher } from "../api";
import { useInstallCheck, type InstallCheckProps } from "../hooks/useInstallCheck";
import { Notice, notifyPreservedFiles } from "./Common";

export async function readPatcher(target: string) {
  const status = await getOptipatcherStatus(target);
  if (typeof status?.installed !== "boolean" || typeof status.managed !== "boolean") {
    throw new Error("OptiPatcher 설치 여부와 관리 주체를 확인하지 못했습니다.");
  }
  return status;
}

export function OptipatcherPanel(props: InstallCheckProps) {
  const { targetDir, locked } = props;
  const { value: status, error, busy, change, recheck } = useInstallCheck(props, readPatcher);
  if (!status) return (
    <PanelSection title="OptiPatcher">
      <PanelSectionRow>
        {error ? <ButtonItem layout="below" disabled={busy} description={error}
          onClick={() => void recheck()}>OptiPatcher 다시 확인</ButtonItem> : <Notice>확인 중…</Notice>}
      </PanelSectionRow>
    </PanelSection>
  );

  const external = status.installed && !status.managed;
  const off = status.asi_loading === false;
  const unconfirmed = status.asi_loading == null;
  const repair = status.installed && status.managed && !status.needs_update && (off || unconfirmed);
  const missing = status.managed && !status.installed;
  const toggle = async (enabled: boolean) => {
    if ((!enabled && external) || (enabled && !status.available)) return;
    try {
      await change(async () => {
        const result = await installOptipatcher(targetDir, enabled);
        notifyPreservedFiles(props.gameName ?? "OptiScaler", result.preserved_folder);
        if (!result.ok) throw new Error(result.error || "파일을 변경하지 못했습니다.");
        if (result.settings_kept) toaster.toast({
          title: "ASI 로딩 설정을 유지했습니다",
          body: "다른 플러그인이 사용 중이거나 설정 파일을 바꿀 수 없어 켜진 상태로 두었습니다.",
        });
      });
    } catch (exc) {
      toaster.toast({ title: "OptiPatcher 상태를 확인하세요", body: String(exc) });
    }
  };

  return (
    <PanelSection title="OptiPatcher">
      <PanelSectionRow>
        <ToggleField
          label="OptiPatcher 설치"
          description={
            external
              ? "직접 설치한 파일입니다. 플러그인에서 삭제할 수 없습니다."
              : !status.available
              ? "내장 OptiPatcher 파일을 확인할 수 없습니다."
              : missing
              ? "설치 기록은 있지만 파일이 없습니다. 켜면 다시 설치합니다."
              : "지원 게임에서 GPU 위장 없이 DLSS 및 DLSS-FG 입력을 표시합니다."
          }
          checked={status.installed}
          disabled={locked || busy || external || (!status.available && !status.installed)}
          bottomSeparator="standard"
          onChange={(checked) => void toggle(checked)}
        />
      </PanelSectionRow>
      <PanelSectionRow>
        <Notice tone={missing || (status.installed && (off || unconfirmed || status.needs_update)) ? "warn" : "info"}
          title={!status.installed ? (missing ? "설치 파일 누락" : "미설치")
            : off ? "파일 있음 · ASI 로딩 꺼짐" : unconfirmed ? "파일 있음 · ASI 로딩 미확인"
            : "파일 있음 · ASI 로딩 설정 켜짐"}>
          {status.installed
            ? (off ? "현재 설정에서는 OptiScaler가 ASI를 불러오지 않습니다."
              : "적용 여부는 OptiScaler 오버레이에서 게임 제목 옆의 (OP) 표시로 확인하세요.")
            : "일부 게임에서 DLSS 입력을 사용하려면 이 패치가 필요합니다."}{" "}
          {status.installed && status.needs_update && "설치 파일이 내장 빌드와 다릅니다. "}
          <div style={{ marginTop: 6, overflowWrap: "anywhere" }}>
            {status.installed && status.version ? "설치된 빌드 " + status.version
              : status.available && status.bundled_version ? "내장 빌드 " + status.bundled_version : null}
          </div>
        </Notice>
      </PanelSectionRow>
      {status.installed && status.available && (external || status.needs_update || repair) ? (
        <PanelSectionRow>
          <ButtonItem layout="below" disabled={locked || busy} onClick={() => void toggle(true)}
            description={external
              ? "기존 파일을 백업합니다. 설치 해제 시 원래 파일로 복원합니다."
              : repair ? "내장 파일을 다시 설치하고 ASI 로딩을 켭니다."
              : "설치된 파일을 내장 버전으로 교체하고 ASI 로딩을 켭니다."}>
            {repair ? "OptiPatcher 로딩 켜기" : (external ? "내장 빌드로 설치 " : "내장 빌드로 업데이트 ") + status.bundled_version}
          </ButtonItem>
        </PanelSectionRow>
      ) : null}
    </PanelSection>
  );
}
