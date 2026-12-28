import { ConfirmModal, TextField } from "@decky/ui";
import { useEffect, useState } from "react";
import { Settings, textInputError } from "../util/settings";
import type { ParamName } from "../util/enum";
import { LocalizationManager, localizeStrEnum } from "../i18n";

interface TextInputModalProps {
  paramName: ParamName;
  maxLength: number;
  closeModal?: () => void;
  strTitle?: string;
  strDescription?: string[];
  defaultValue?: string;
  current: () => boolean;
  OnConfirm: (text: string) => void;
}

export function TextInputModal({
  paramName,
  maxLength,
  closeModal,
  strTitle = "문구 입력",
  strDescription = [],
  defaultValue = "",
  current,
  OnConfirm,
}: TextInputModalProps) {
  const [text, setText] = useState<string>(defaultValue);
  const [expired, setExpired] = useState(!current());
  useEffect(()=>{
    const bus=Settings.settingChangeEventBus;
    const check=()=>{ if (!current()) setExpired(true); };
    check();
    bus.addEventListener("overlay-level",check);
    bus.addEventListener("overlay-closed",check);
    return ()=>{
      bus.removeEventListener("overlay-level",check);
      bus.removeEventListener("overlay-closed",check);
    };
  },[current]);

  // Python counts Unicode code points in the entire preset. Allow shortening
  // an already oversized import so that several long fields can be repaired.
  const length = Array.from(text).length;
  const tooLong = length>maxLength && length>=Array.from(defaultValue).length;
  const error = textInputError(paramName,text) || (tooLong ?
    "단계 전체의 글자 수 제한을 넘었습니다. 문구를 더 짧게 입력하세요." : "");
  const handleConfirm = () => {
    if (expired || !current() || error) {
      return;
    }
    OnConfirm(text);
    closeModal?.();
  };

  const handleTextChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setText(e.target.value);
  };

  return (
    <ConfirmModal
      strTitle={LocalizationManager.getString(strTitle as localizeStrEnum)}
      strDescription={
        <div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
          {strDescription.map((str) => (
            <div key={str}>{LocalizationManager.getString(str as localizeStrEnum)}</div>
          ))}
        </div>
      }
      bOKDisabled={expired || !!error}
      strOKButtonText="저장"
      strCancelButtonText="취소"
      onCancel={closeModal}
      onOK={handleConfirm}
    >
      <TextField value={text} onChange={handleTextChange} />
      {expired ? <div>편집하던 단계가 바뀌었습니다. 취소한 뒤 원하는 단계에서 다시 열어 주세요.</div> :
        error && <div>{error}</div>}
    </ConfirmModal>
  );
}
