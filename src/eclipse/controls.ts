import { showModal } from "@decky/ui";
import { type ReactNode, useLayoutEffect, useRef } from "react";

export function sizeLabel(bytes: number) {
  return bytes >= 1024 ** 3 ? (bytes / 1024 ** 3).toFixed(2) + ' GiB'
    : bytes >= 1024 ** 2 ? (bytes / 1024 ** 2).toFixed(1) + ' MiB' : Math.ceil(bytes / 1024) + ' KiB';
}

// Repeated A presses must not stack confirmation windows. A modal can outlive
// the transfer token or game version it was opened for.
export function useConfirmation(subject: object | string | null) {
  const pending=useRef<ReturnType<typeof showModal>|null>(null);
  // Reading the same state again creates an equal object. Only different content counts.
  const content=subject && typeof subject==='object' ? JSON.stringify(subject) : subject;
  useLayoutEffect(()=>()=>{
    const previous=pending.current;
    pending.current=null;
    previous?.Close();
  },[content]);
  return (render:(ok:()=>void,cancel:()=>void)=>ReactNode, accept:()=>void) => {
    if (!subject || pending.current) return;
    const decide=(accepted:boolean)=>{
      if (pending.current!==modal) return;
      pending.current=null;
      modal.Close();
      if (accepted) accept();
    };
    const modal=showModal(render(()=>decide(true),()=>decide(false)));
    pending.current=modal;
    void modal.ClosedPromise?.then(()=>{if(pending.current===modal) pending.current=null;});
  };
}

export function focusCancel(el: HTMLSpanElement | null) {
  const button = el?.closest("button");
  if (button) requestAnimationFrame(() => { if (button.isConnected) button.focus(); });
}
