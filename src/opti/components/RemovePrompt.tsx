import { t as displayText } from "../../locale";
import { ConfirmModal, DropdownItem, ToggleField } from "@decky/ui";
import { useState } from "react";
import { launchChoices, resolveChoice } from "../launchOptions";
import type { LaunchAction, LaunchState } from "../launchOptions";
import { Mono, NamedPrompt, Notice } from "./Common";

/**
 * The question removing OptiScaler has always had and never asked.
 *
 * Installing writes a `WINEDLLOVERRIDES` entry into Steam; removing used to
 * clear it, but only when the plugin could still read the field, and never
 * considered that the game might have had launch options of its own first —
 * which it then destroyed. Both halves are now decisions rather than side
 * effects, and the choice is made from what was actually recorded at install
 * time: "put back what was there" is only offered when there was something.
 *
 * The answer can be remembered, because most people set every game up the same
 * way and being asked each time is the same nag twice. A remembered answer is
 * shown here rather than applied invisibly, and the Settings tab is where it is
 * taken back.
 */
export function RemovePrompt({
  gameName,
  filename,
  backedUp,
  external = false,
  keepLaunchBackup = false,
  launch,
  remembered,
  canRemember,
  closeModal,
  onConfirm,
  onCancel,
}: Readonly<{
  gameName: string;
  filename: string | null;
  backedUp: number;
  external?: boolean;
  keepLaunchBackup?: boolean;
  /** Null when this game has no launch options to decide about at all. */
  launch: LaunchState | null;
  remembered: LaunchAction | null;
  canRemember: boolean;
  closeModal?: () => void;
  onCancel?: () => void;
  onConfirm: (action: LaunchAction, remember: boolean) => void;
}>) {
  const choices = launch ? launchChoices(launch) : [];
  const asked = choices.filter((choice) => choice.action !== "keep").length > 0;
  const initial = resolveChoice(choices, remembered);
  const usingSaved = Boolean(remembered && initial?.action === remembered);
  const restore = choices.find(choice => choice.action === "restore");
  const [action, setAction] = useState<LaunchAction>(initial?.action ?? "keep");
  const [remember, setRemember] = useState(false);
  const chosen = choices.find((choice) => choice.action === action) ?? initial;
  const after = chosen?.value ?? launch?.current;

  return (
    <ConfirmModal
      strTitle="OptiScaler를 제거할까요?"
      strOKButtonText="제거"
      strCancelButtonText="유지"
      closeModal={closeModal}
      onCancel={onCancel}
      onOK={() => onConfirm(action, remember && !chosen?.manualOnly)}
    >
      <div style={{ fontSize: "14px", lineHeight: 1.5, overflowWrap: "anywhere" }}>
        <NamedPrompt values={[gameName, backedUp]} message={external
          ? "{0}에서 확인된 OptiScaler 프록시와 OptiScaler.ini를 제거합니다. 해당 프록시의 기존 백업이 있으면 복원합니다. 외부 DLL, 로그와 모드 폴더는 유지합니다."
          : backedUp === 1
          ? "{0}의 설정을 제거하고 백업한 파일 한 개를 복원합니다."
          : backedUp > 0
          ? "{0}의 설정을 제거하고 백업한 {1}개 파일을 복원합니다."
          : "{0}에서 OptiScaler 파일과 설정을 제거합니다."} />
        {filename && !external ? (
          <>
            {" "}
            <Mono>{filename}</Mono> 파일도 함께 제거됩니다.
          </>
        ) : null}
      </div>

      {keepLaunchBackup && (
        <Notice tone="warn" title="Steam 시작 옵션 백업 유지">
          Steam에서 이 설치 위치를 확인할 수 없어 시작 옵션과 백업 파일을 그대로 둡니다.
        </Notice>
      )}
      {launch?.preserveOnly && <Notice tone="warn" title="시작 옵션 유지">
        다른 설정과 안전하게 분리할 수 없어 파일만 제거하고 현재 Steam 시작 옵션은 유지합니다.
      </Notice>}
      {launch?.current === null && (
        <Notice tone="warn" title="현재 Steam 시작 옵션을 읽지 못했습니다">
          {launch.recorded !== null
            ? "Steam 설정과 백업을 유지합니다. 이후 설치 안내에서 복원할 수 있습니다."
            : "설치 전 백업이 없습니다. Steam 설정은 그대로 유지합니다."}
        </Notice>
      )}
      {asked && usingSaved ? (
        <Notice tone="info" title="Steam 시작 옵션">
          {chosen?.label}. 기억된 선택입니다. 메인 화면의 ‘설정’에서 변경할 수 있습니다.
        </Notice>
      ) : null}

      {asked && !usingSaved ? (
        <>
          {restore?.manualOnly && launch?.recorded != null && (
            <Notice tone="warn" title="설치 전 시작 옵션">
              <Mono>{launch.recorded || displayText("없음")}</Mono>
              <div>복원을 선택하면 설치 후 추가한 옵션도 사라질 수 있습니다.</div>
            </Notice>
          )}
          <DropdownItem
            key={action}
            label="Steam 시작 옵션"
            description={chosen?.value && chosen.description === chosen.value ? <span translate="no">{chosen.description}</span> : chosen?.description}
            rgOptions={choices.map((choice) => ({ data: choice.action, label: choice.label }))}
            selectedOption={action}
            bottomSeparator="none"
            onChange={(option: { data: LaunchAction }) => {
              setRemember(false);
              setAction(option.data);
            }}
          />
          {canRemember && !chosen?.manualOnly ? (
            <ToggleField
              label="선택 기억하기"
              description="이후 제거 시 묻지 않고 이 선택을 적용합니다."
              checked={remember}
              bottomSeparator="none"
              onChange={setRemember}
            />
          ) : null}
        </>
      ) : null}

      {launch?.current != null && after != null && (
        <div style={{ fontSize: 13, marginTop: 8, overflowWrap: "anywhere", lineHeight: 1.45 }}>
          <strong>제거 후 시작 옵션</strong>
          {after === launch.current && <> · {displayText("현재 옵션 유지")}</>}
          <div><Mono>{after || displayText("시작 옵션 없음")}</Mono></div>
        </div>
      )}
      {!launch && !keepLaunchBackup ? (
        <div style={{ fontSize: "13px", opacity: 0.7, marginTop: "6px" }}>
          이 게임에 복원할 Steam 시작 옵션이 없습니다.
        </div>
      ) : null}
    </ConfirmModal>
  );
}
