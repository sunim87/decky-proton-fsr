import { useLayoutEffect, useRef, type RefObject } from "react";

type Position = { key:string; y:number; scroll:number; game:string };
const controls = "button:not(:disabled),input:not(:disabled),[tabindex='0']:not(:disabled)";
function controlKey(node: HTMLElement) {
  const param = node.closest("[data-hud-param]");
  if (param) {
    const prefix = "hud:" + param.getAttribute("data-hud-param") + ":";
    const patch = node.closest("[data-hud-patch]");
    if (patch) {
      const index = Array.from(patch.querySelectorAll("button,input,select,[tabindex]")).indexOf(node);
      return prefix + "patch:" + patch.getAttribute("data-hud-patch") + ":" + index;
    }
    if (node.matches(".hudExpand,.hudOption")) return prefix + (node.matches(".hudExpand") ? "expand" : "option");
  }
  // Opti can show the same game as a quick link and as a library row.
  const path = node.closest("[data-game-path]")?.getAttribute("data-game-path");
  if (path) return "opti:" + path;
  const pickerRow = node.querySelector("[data-picker-id]")?.getAttribute("data-picker-id");
  if (pickerRow) return "picker:" + pickerRow;
  if (node.matches(".pickerRefresh")) return "picker-refresh";
  if (node.matches(".advancedToggle")) return "advanced";
  const recovery = node.querySelector("[data-recovery-id]")?.getAttribute("data-recovery-id");
  if (recovery) return "recovery:" + recovery;
  const row = node.closest("[data-eclipse-id]");
  if (row) return (row.hasAttribute("data-preferred") ? "preferred:" : "eclipse:") + row.getAttribute("data-eclipse-id");
  const transfer = node.closest("[data-transfer-appid]");
  if (transfer) return ["transfer",transfer.getAttribute("data-transfer-appid"),transfer.getAttribute("data-transfer-token"),
    node.matches(".transferCancel") ? "cancel" : "pause"].join(":");
  if (node.matches(".eclipse-qam .tabs .tab"))
    return "filter:" + Array.from(node.parentElement!.children).indexOf(node);
  if (node.matches(".launchRead")) return "reload";
  if (node.matches(".launchPreview .code")) return "command-text";
  if (node.matches(".launchToggle")) return "command";
  if (node.matches(".hudTitle")) return "overlay-section";
  if (node.matches(".appliedHeading .mini")) return "refresh-records";
  if (node.closest(".launchDock")) return node.matches(".comboRemove") ? "remove-combo" : node.matches(".primary") ? "apply" : "copy";
  // Counters and progress change independently of the control they label.
  const label = node.getAttribute("aria-label") || node.querySelector(".gname")?.textContent ||
    node.firstChild?.textContent || node.textContent || "";
  return node.tagName + ":" + label.trim();
}

function viewport(root: HTMLElement) {
  const win = root.ownerDocument.defaultView!;
  for (let el = root.parentElement; el; el = el.parentElement)
    if (/auto|scroll/.test(win.getComputedStyle(el).overflowY)) return el;
  return root.ownerDocument.scrollingElement as HTMLElement;
}

// Save only a logical control and position. Inactive panels can unmount and
// stop polling. A changed library must never select a game by its row number.
export function usePanelNavigation(content:RefObject<HTMLDivElement|null>, tab:number, game:string, regularPicker:boolean) {
  const previous = useRef(tab);
  const origin = useRef(0);
  const positions = useRef(new Map<number,Position>());
  const context = useRef(game);
  useLayoutEffect(() => {
    if (context.current !== game) positions.current.clear();
    context.current = game;
  }, [game]);
  useLayoutEffect(() => {
    const old = previous.current;
    previous.current = tab;
    if (tab !== 1 && tab !== 3) origin.current = tab;
    const root = content.current;
    const doc = root?.ownerDocument, win = doc?.defaultView;
    if (!root || !doc || !win) return;
    const panel = viewport(root);
    const saved = positions.current.get(tab);
    const resume = tab === 1 ? old === 3 && regularPicker : old !== 1;
    const last = resume && saved?.game === context.current ? saved : undefined;
    let pending = old !== tab && (!!last || old === 1 || old === 3 || tab === 1 || tab === 3);
    let frame = 0, timer = 0, expired = false;
    const watch = new MutationObserver(schedule);
    function stop() {
      pending = false;
      watch.disconnect();
      win!.clearTimeout(timer);
      win!.cancelAnimationFrame(frame);
    }
    const remember = () => {
      if (tab === 1 && !regularPicker) return; // DLL history is a separate list.
      const item = doc.activeElement as HTMLElement | null;
      if (!item || !root.contains(item) || !item.matches(controls)) return;
      const key = controlKey(item);
      positions.current.set(tab, {key, game:context.current, y:panel.scrollTop, scroll:item.scrollTop});
    };
    function schedule() {
      if (pending && !frame) frame = win!.requestAnimationFrame(() => restore(false));
    }
    function restore(final: boolean) {
      frame = 0;
      expired ||= final;
      if (!pending || !root!.isConnected) return;
      if (!final && tab === 3 && !last && root!.querySelector(".appliedHeading .b:disabled")) return;
      const items = Array.from(root!.querySelectorAll<HTMLElement>(controls)).filter(e => e.getClientRects().length);
      let match = last && items.find(e => controlKey(e) === last.key);
      // A changed command may no longer be tall enough to scroll.
      if (!match && last?.key === "command-text" && root!.querySelector(".launchPreview .code:not([hidden])"))
        match = items.find(e => e.matches(".launchToggle"));
      const waiting = root!.querySelector("[data-eclipse-loading]");
      const ready = tab === 5 && root!.querySelector(".eclipseBack,.eclipse-qam .tabs .tab.active");
      // Steam can take longer than the normal fallback delay to return a
      // command. Wait for its bounded read instead of jumping to the game
      // button. If the target vanished, fall back as soon as the read ends.
      if (!match && last && tab === 0 && root!.querySelector(".launchRead:disabled,.comboLoading")) return;
      if (!expired && (waiting || (last && !match && !ready))) return;
      const first = tab === 1 ? items.find(e => e.matches(".game.active")) || items.find(e => e.matches(".game")) : undefined;
      const transferFallback = last?.key.startsWith("transfer:") &&
        items.find(e => e.matches(".transferControl,.transferToggle,.eclipseBack,.eclipse-qam .tabs .tab.active"));
      const eclipseFallback = ready && items.find(e => e.matches(".eclipseBack,.eclipse-qam .tabs .tab.active"));
      const item = match || first || transferFallback || eclipseFallback || items[0];
      if (!item && !expired) return;
      stop();
      const dialog = doc!.activeElement?.closest("[role=dialog]");
      if (!item || (dialog && !dialog.contains(root!))) return;
      if (match && last) {
        panel.scrollTop = last.y;
        if (last.key !== "command-text") item.scrollTop = last.scroll;
      }
      item.focus({preventScroll:true});
      const rect = item.getBoundingClientRect();
      const bounds = panel.getBoundingClientRect();
      const dock = root!.querySelector(".launchDock");
      const end = dock && !dock.contains(item) ? dock.getBoundingClientRect().top : win!.innerHeight;
      if (!match || rect.top < Math.max(0,bounds.top) || rect.bottom > Math.min(end, bounds.bottom))
        item.scrollIntoView({block:"nearest",behavior:"instant"});
      remember();
    }
    // Real input takes priority over a slow backend response.
    const abort = () => { if (pending) stop(); };
    for (const event of ["pointerdown","wheel","keydown","vgp_ondirection","vgp_onbuttondown"])
      doc.addEventListener(event, abort, true);
    const newFocus = () => {
      // Steam may set focus directly, without a pointer or key event.
      // Do not overwrite that choice when a pending render finishes.
      if (pending && doc.activeElement && doc.activeElement !== doc.body && doc.activeElement.matches(controls)) stop();
      remember();
    };
    doc.addEventListener("focusin",newFocus,true);
    panel.addEventListener("scroll",remember);
    if (pending) {
      watch.observe(root,{childList:true,subtree:true,attributes:true,attributeFilter:["disabled","hidden","tabindex","data-eclipse-loading"]});
      schedule();
      timer = win.setTimeout(() => restore(true),last && tab !== 5 ? 1100 : 5000);
    }
    return () => {
      stop();
      for (const event of ["pointerdown","wheel","keydown","vgp_ondirection","vgp_onbuttondown"])
        doc.removeEventListener(event, abort, true);
      doc.removeEventListener("focusin",newFocus,true);
      panel.removeEventListener("scroll",remember);
    };
  },[content,tab,regularPicker]);
  return origin;
}

// A native disabled button gives up focus. Remember it only for the
// request it started. Any intervening navigation takes precedence.
export function useRequestFocus(content:RefObject<HTMLDivElement|null>, scope:string, reading:boolean, copying:boolean) {
  const pending = useRef<{kind:"read"|"copy"; element:HTMLElement; cancel:()=>void} | null>(null);
  useLayoutEffect(() => () => pending.current?.cancel(),[scope]);
  useLayoutEffect(() => {
    const ref = pending.current;
    if (!ref || (ref.kind==="read" ? reading : copying)) return;
    ref.cancel();
    const root = content.current;
    if (!root) return;
    const doc = root.ownerDocument;
    if (doc.activeElement && doc.activeElement !== doc.body) return;
    const target = ref.element.isConnected && !ref.element.matches(":disabled") ?
      ref.element : root.querySelector<HTMLElement>(".launchRead:not(:disabled), .reconnect");
    if (target && root.contains(target)) {
      target.focus({preventScroll:true});
      target.scrollIntoView({block:"nearest",behavior:"instant"});
    }
  });
  return (kind:"read"|"copy") => {
    pending.current?.cancel();
    const root = content.current;
    if (!root) return;
    const doc = root.ownerDocument;
    const element = doc.activeElement as HTMLElement | null;
    if (!element || !root.contains(element) || !element.matches(kind==="read" ? ".launchRead" : ".launchCopy")) return;
    const events = ["pointerdown","keydown","wheel","vgp_ondirection","vgp_onbuttondown"];
    const cancel = () => {
      pending.current = null;
      for (const event of events) doc.removeEventListener(event,cancel,true);
      doc.removeEventListener("focusin",moved,true);
    };
    const moved = () => {
      // Clipboard fallback temporarily focuses an offscreen textarea.
      if (doc.activeElement !== element && doc.activeElement?.matches(controls)) cancel();
    };
    pending.current = {kind,element,cancel};
    for (const event of events) doc.addEventListener(event,cancel,true);
    doc.addEventListener("focusin",moved,true);
  };
}
