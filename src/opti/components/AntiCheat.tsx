import { ConfirmModal, PanelSectionRow, showModal } from "@decky/ui";
import { focusCancel } from "../../eclipse/controls";
import { t } from "../../locale";
import type { GameDetail } from "../types";
import { Mono, Notice } from "./Common";

const names = (detail: GameDetail) => (detail.anticheat ?? []).map(item => item.name).join(", ");

const RISK = "OptiScaler는 게임에 DLL을 추가합니다. 온라인에서 사용하면 게임이 실행되지 않거나 계정이 제재될 수 있습니다.";

/**
 * A warning must not be confirmed by pressing A twice, so it opens on Cancel.
 *
 * Steam reads `focusButton`, which Decky does not declare. The ref does the same
 * for a client without it.
 */
export const startOnCancel = () => ({
  focusButton: "secondary",
  strCancelButtonText: <span ref={focusCancel}>취소</span>,
});

/** The same warning inside a question about replacing a DLL. */
export function AntiCheatWarning({ found }: Readonly<{ found?: GameDetail["anticheat"] }>) {
  if (!found?.length) return null;
  return (
    <Notice tone="error" title={t(`안티치트 파일 발견: ${found.map(item => item.name).join(", ")}`)}>{RISK}</Notice>
  );
}

/** Stays visible after the install, when going online becomes the risk. */
export function AntiCheatNotice({ detail }: Readonly<{ detail: GameDetail }>) {
  if (!detail.anticheat?.length) return null;
  return (
    <PanelSectionRow>
      <Notice tone="warn" title={t(`안티치트 파일 발견: ${names(detail)}`)}>
        {RISK}
        <div style={{ marginTop: 4 }}>{detail.anticheat.map(item => <div key={item.name}><Mono>{item.path}</Mono></div>)}</div>
      </Notice>
    </PanelSectionRow>
  );
}

/**
 * Ask once more before OptiScaler goes into a game that ships anti-cheat.
 *
 * Returns false when there is nothing to ask, so the caller installs directly.
 * `current` has to be checked when the answer arrives: the modal can outlive
 * the game, the account or the file name it was opened for.
 */
export function askAntiCheat(detail: GameDetail, current: () => boolean, install: () => void): boolean {
  if (!detail.anticheat?.length || detail.install.installed) return false;
  let handled = false;
  showModal(
    <ConfirmModal
      strTitle="안티치트가 있는 게임입니다"
      strOKButtonText="그래도 설치"
      {...startOnCancel()}
      onCancel={() => { handled = true; }}
      onOK={() => {
        if (handled) return;
        handled = true;
        if (current()) install();
      }}
    >
      <div style={{ marginBottom: 8 }}><strong translate="no">{detail.name}</strong> · <span translate="no">{names(detail)}</span></div>
      <div>{RISK}</div>
      <div style={{ marginTop: 8 }}>안티치트 없이 오프라인으로 실행할 때만 설치하세요.</div>
    </ConfirmModal>
  );
  return true;
}
