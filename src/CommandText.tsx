import { Focusable, GamepadButton } from "@decky/ui";
import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { language } from "./locale/language";

const style = `
.dfsr.confirmBody{max-height:52vh;overflow-y:auto;padding:3px;overflow-wrap:anywhere}
.dfsr.confirmBody .code,.dfsr.confirmBody .commandNotes{overflow-y:auto;overscroll-behavior:contain}
/* Reserve whole 18px lines. Borders give padding that stays outside the scrollable text. */
.dfsr.confirmBody .code{max-height:124px;padding-block:0;border-block:8px solid #08131e;line-height:18px;scroll-margin-block:50px 6px}
@media(max-height:630px){.dfsr.confirmBody .code{max-height:88px}}
@media(min-height:940px){.dfsr.confirmBody .code{max-height:160px}}
.dfsr.confirmBody .commandNotes{max-height:45vh;scroll-margin-block:6px}
.dfsr.confirmBody .commandNotes p{margin:6px 0}
.dfsr.confirmBody .commandNotes .warn+.warn{margin-top:5px}
.dfsr.confirmBody .scrollHint{color:var(--mint);margin:0}
.dfsr.confirmBody :is(.code,.commandNotes):is(:focus,.gpfocus),
.dfsr.confirmBody:is(:focus,.gpfocus){outline:2px solid var(--mint);outline-offset:-2px;border-radius:6px}
`;

// Keep a line in view between pages. At a boundary, hand navigation back
// to Steam, except when moving between the sections of a comparison.
function step(node: HTMLElement, direction: number) {
  const max = node.scrollHeight - node.clientHeight;
  if (max > 1 && (direction < 0 ? node.scrollTop > 0 : node.scrollTop < max - 1)) {
    const page = node.matches(".code") ? Math.floor(node.clientHeight / 18 - 1) * 18 : node.clientHeight - 24;
    node.scrollTop += direction * Math.max(18, page);
    return true;
  }
  const body = node.closest(".confirmBody");
  if (!body || body === node) return false;
  const sections = Array.from(body.querySelectorAll<HTMLElement>(".code[tabindex='0'],.backupCopy,.commandNotes[tabindex='0']"));
  const next = sections[sections.indexOf(node) + direction];
  if (!next) return false;
  next.focus();
  return node.ownerDocument.activeElement === next;
}

export function useTextScroll(ref: RefObject<HTMLDivElement | null>, visible: boolean, raw?: string) {
  const [long, setLong] = useState(false);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || !visible) {
      setLong(false);
      return;
    }
    node.scrollTop = 0;
    const measure = () => setLong(node.scrollHeight > node.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    // When the dialog is already at its height limit, new hints or
    // wrapped text can change the content height without resizing it.
    if (node.firstElementChild) observer.observe(node.firstElementChild);

    const move = (event: Event) => {
      if (event.defaultPrevented || event.target !== node) return;
      const button = (event as CustomEvent).detail?.button;
      const key = (event as KeyboardEvent).key;
      const delta = button === GamepadButton.DIR_UP || key === "ArrowUp" ? -1 :
        button === GamepadButton.DIR_DOWN || key === "ArrowDown" ? 1 : 0;
      if (delta && step(node, delta)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    const reveal = () => {
      if (node.parentElement?.closest(".confirmBody"))
        node.scrollIntoView({block:"nearest", behavior:"instant"});
    };
    node.addEventListener("focus", reveal);
    node.addEventListener("vgp_ondirection", move, true);
    node.addEventListener("keydown", move, true);
    return () => {
      observer.disconnect();
      node.removeEventListener("focus", reveal);
      node.removeEventListener("vgp_ondirection", move, true);
      node.removeEventListener("keydown", move, true);
    };
  }, [ref, raw, visible]);
  return long;
}

export function CommandText({ children }: { children: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const long = useTextScroll(ref, true, children);
  return <>
    {long && <div className="hint scrollHint">↑ ↓ 명령어 스크롤</div>}
    <Focusable ref={ref} className="code" tabIndex={0} {...{focusable:true}} translate="no">{children}</Focusable>
  </>;
}
// Command lines are verbatim even if they happen to match a translated UI label.
CommandText.literalText = true;

export function CommandNotes({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useTextScroll(ref, true);
  return <Focusable ref={ref} className="commandNotes" tabIndex={0} {...{focusable:true}}>
    {children}
  </Focusable>;
}

export function ConfirmationBody({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const overflow = useTextScroll(ref, true);
  // Comparisons have their own focusable sections. A simple confirmation
  // containing only prose needs a focus target only when the text overflows.
  const focusable = overflow && !ref.current?.querySelector(".commandNotes");
  return <Focusable ref={ref} className="dfsr confirmBody" lang={language()}
    flow-children="vertical" tabIndex={focusable ? 0 : -1} {...{focusable}}>
    <div>
      <style>{style}</style>
      {children}
    </div>
  </Focusable>;
}
