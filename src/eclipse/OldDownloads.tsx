import { callable } from "@decky/api";
import { ConfirmModal, DialogButton, Focusable } from "@decky/ui";
import { useLayoutEffect, useRef, useState } from "react";
import { t } from "../locale";
import { readWithin } from "../readDeadline";
import { account } from "../steam";
import { focusCancel, sizeLabel, useConfirmation } from "./controls";
import { Icon } from "./EclipseTheme";

type File = { revision:string; name:string; version?:string; reason:"old"|"uninstalled"; size:number };
type Listing = { items:File[]; busy:boolean };
const list = callable<[],Listing>("eclipse_old_downloads");
const remove = callable<[string],{ok:boolean; error?:string}>("eclipse_delete_old_download");
const reason = (file:File) => file.reason === "old" ? "이전 배포본" : "게임 미감지";

export function OldDownloads({ disabled }: { disabled:boolean }) {
  const root = useRef<HTMLDivElement>(null);
  const question = useRef<HTMLDivElement>(null);
  const [open, expand] = useState(false);
  const [data, setData] = useState<Listing>();
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const owner = account();
  const running = useRef(false);
  const confirm = useConfirmation(open && !disabled && !pending && data && !data.busy ? data : null);
  useLayoutEffect(() => () => { running.current = false; }, [owner]);
  const focusRefresh = () => root.current?.querySelector<HTMLButtonElement>(".oldRefresh")?.focus();
  useLayoutEffect(() => {
    if (disabled && question.current) focusRefresh();
  }, [disabled]);

  async function check(file?: File) {
    if (disabled || running.current || !owner || owner !== account()) return;
    running.current = true;
    setPending(true);
    setData(undefined);
    setMessage(file ? "파일 검증 및 삭제 중…" : "확인 중…");
    const live = () => running.current && owner === account();
    let outcome = "";
    try {
      if (file) {
        focusRefresh();
        // Large archives are verified before deletion. Never resend a lost request.
        const result = await readWithin(remove(file.revision),120000,"이클립스").catch(()=>null);
        if (!live()) return;
        outcome = result?.ok ? "다운로드 파일을 삭제했습니다."
          : result?.error || "다운로드 파일 삭제 결과를 확인하지 못했습니다. 파일 목록을 다시 확인하세요.";
      }
      const next = await readWithin(list(),20000,"이클립스").catch(()=>null);
      if (live()) {
        if (Array.isArray(next?.items) && typeof next.busy === "boolean") setData(next);
        setMessage(outcome);
      }
    } finally {
      if (live()) { running.current = false; setPending(false); }
    }
  }

  const ask = (file:File) => confirm((ok,cancel) =>
    <ConfirmModal strTitle="다운로드 파일을 삭제할까요?" bDestructiveWarning onOK={ok} onCancel={cancel}
      strCancelButtonText={<span ref={focusCancel}>취소</span>} strOKButtonText="다운로드 파일만 삭제">
      <div ref={question} style={{overflowWrap:"anywhere",lineHeight:1.5}}>
        <strong translate="no">{file.name}</strong>
        {file.version && <div translate="no">{file.version}</div>}
        <div>{t(reason(file))} · {t("삭제할 용량")} · {sizeLabel(file.size)}</div>
        <div>설치한 모드와 복구 백업, 이어받기 파일은 유지합니다.</div>
      </div>
    </ConfirmModal>, () => void check(file));
  return <Focusable ref={root} className="stack oldDownloads" flow-children="vertical" onCancel={open ? e=>{
    e.preventDefault();
    e.stopPropagation();
    expand(false);
    root.current?.querySelector<HTMLButtonElement>(".oldToggle")?.focus();
  } : undefined}>
    <DialogButton className="b oldToggle" aria-expanded={open} disabled={disabled && !open} onClick={()=>{
      if (!open) void check();
      expand(!open);
    }}>
      <Icon name="box"/><span className="grow">이전 다운로드 정리</span><Icon name={open ? "down" : "right"}/>
    </DialogButton>
    {open && <div className="card stack" style={{overflowWrap:"anywhere"}}>
      <div className="hint">이전 버전의 모드와 기기에서 찾을 수 없는 게임의 다운로드 파일을 표시합니다. 공유 파일은 제외됩니다.</div>
      <DialogButton className="b flat oldRefresh" aria-disabled={pending || disabled} onClick={()=>void check()}>
        <Icon name="refresh" size={14}/>다운로드 파일 다시 확인
      </DialogButton>
      {message && <div className="hint" role="status">{message}</div>}
      {!pending && !data && <div className="warntext" role="alert">다운로드 목록을 읽지 못했습니다. 다시 확인하세요.</div>}
      {(data?.busy || disabled) && <div className="warntext">다운로드 또는 설치 중에는 삭제할 수 없습니다.</div>}
      {data && !data.busy && (!data.items.length ? <div className="hint">정리할 다운로드가 없습니다.</div>
        : <>
          <div className="h"><span className="grow">합계</span><strong>{sizeLabel(data.items.reduce((sum,f)=>sum+f.size,0))}</strong></div>
          {data.items.map(file=><DialogButton key={file.revision} className="b oldFile" aria-disabled={disabled} onClick={()=>ask(file)}>
            <span className="grow" style={{padding:"6px 0",overflowWrap:"anywhere"}}>
              <span translate="no">{[file.name,file.version].filter(Boolean).join(" · ")}</span>
              <span className="detail" style={{display:"block"}}>{t(reason(file))} · {sizeLabel(file.size)}</span>
            </span><Icon name="right" size={14}/>
          </DialogButton>)}
        </>)}
    </div>}
  </Focusable>;
}
