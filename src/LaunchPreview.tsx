import { Focusable } from "@decky/ui";
import { useLayoutEffect, useRef, useState } from "react";
import { Btn, Icon, Row } from "./components";
import { t } from "./locale";
import { launchChanges, models, type Settings, type Status } from "./commands";

import { useTextScroll } from "./CommandText";

export function LaunchChanges({before,after}: {before:string;after:string}) {
  const changes = launchChanges(before,after);
  if (!changes) return null;
  const labels = {added:"추가",removed:"제거",modified:"변경",kept:"유지"};
  return <div className="launchChanges">
    {(Object.keys(labels) as (keyof typeof labels)[]).map(key => changes[key].length > 0 &&
      <div key={key} className={key}>
        <strong>{labels[key]}</strong>
        <span translate="no">{changes[key].map(t).join(" · ")}</span>
      </div>)}
  </div>;
}

export function LaunchPreview({ view, reading, raw, merged, settings, externalFrame, compare }: {
  view: {open:boolean; command:string; offset:number};
  reading: boolean;
  raw: string;
  merged: boolean;
  settings: Settings;
  externalFrame?: Status["externalFrame"];
  compare?: (include: boolean) => void;
}) {
  const [open, setOpen] = useState(view.open);
  const section = useRef<HTMLDivElement>(null);
  const code = useRef<HTMLDivElement>(null);
  const long = useTextScroll(code, open, raw);
  useLayoutEffect(() => {
    // A refresh temporarily has no command. Preserve its position until we
    // know whether the same account and game still have the same command.
    if (reading) return;
    const node = code.current;
    if (!raw || !open || !node) {
      if (!raw) setOpen(false);
      view.open = false;
      view.command = "";
      view.offset = 0;
      return;
    }
    view.open = true;
    const offset = view.command === raw ? view.offset : 0;
    view.command = raw;
    node.scrollTop = offset;
    const record = () => { view.offset = node.scrollTop; };
    record();
    node.addEventListener("scroll", record);
    return () => {
      node.removeEventListener("scroll", record);
      if (node.isConnected && !node.hidden) record();
    };
  }, [view,raw,open,reading]);

  // Only scroll on an explicit reveal or a change of copy scope.
  function reveal() {
    setOpen(true);
    const root = section.current;
    root?.ownerDocument.defaultView?.requestAnimationFrame(() => {
      const node = code.current;
      if (!node?.isConnected || !node.getClientRects().length) return;
      const dock = root.closest(".dfsr")?.querySelector(".launchDock");
      if (dock && root.getBoundingClientRect().bottom > dock.getBoundingClientRect().top)
        root.scrollIntoView({block:"start", behavior:"instant"});
      if (dock && node.getBoundingClientRect().bottom > dock.getBoundingClientRect().top)
        node.scrollIntoView({block:"end", behavior:"instant"});
    });
  }
  function collapse() {
    setOpen(false);
    section.current?.querySelector<HTMLElement>(".launchToggle")?.focus();
  }
  const summary = [
    settings.fsr && "FSR 4",
    settings.fsr && t(models[settings.model]),
    settings.fsr && settings.hud && t("버전 표시"),
    settings.fsr && settings.mlfg && "MLFG",
    (settings.renderer === "mako" || (merged && externalFrame === "mako")) && "MAKO",
    (settings.renderer === "lsfg" || (merged && externalFrame === "lsfg")) && "LSFG-VK",
  ].filter(Boolean).join(" · ");
  return <Focusable className="launchPreview" ref={section} flow-children="vertical"
    onCancel={open ? event => {
      event.preventDefault();
      event.stopPropagation();
      collapse();
    } : undefined}>
    <div className="h heading"><Icon name="terminal" /><span className="grow">시작 옵션</span>
      {raw && compare && <span className="muted">복사 범위</span>}
      {raw && !compare && merged && <span className="badge">병합 결과</span>}
    </div>
    {raw && <>
      {compare && <>
        <Row cls="seg copyScope">
          {[false,true].map(include => <Btn key={String(include)} pressed={merged === include}
            cls={merged === include ? "active" : "flat"}
            onClick={() => { if (merged !== include) compare(include); reveal(); }}>
            {include ? "기존 옵션 포함" : "조합만"}
          </Btn>)}
        </Row>
        <div className="hint">게임에 적용할 때는 기존 옵션과 병합합니다.</div>
      </>}
      <Btn cls="line launchToggle" expanded={open} onClick={() => open ? collapse() : reveal()}>
        <span className="grow">
          {summary && <span className="detail" translate="no">{summary}</span>}
          {open ? "전체 명령어 접기" : "전체 명령어 보기"}
        </span>
        <Icon name={open ? "up" : "down"} size={14} />
      </Btn>
      {open && long && <div className="hint scrollHint">↑ ↓ 명령어 스크롤 · B 접기</div>}
      <Focusable ref={code} className="code" hidden={!open} tabIndex={open && long ? 0 : -1}
        {...{focusable:open && long}} translate="no">
        {raw}
      </Focusable>
    </>}
  </Focusable>;
}
