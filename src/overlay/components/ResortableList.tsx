import { useLayoutEffect, useRef, useState } from 'react';
import { PanelSectionRow, Field, Focusable } from '@decky/ui';
import { RiArrowDownSFill, RiArrowUpSFill } from 'react-icons/ri';
import { LocalizationManager, localizeStrEnum } from '../i18n';

const Arrow = ({ direction, show }: { direction: any, show: any }) => {
  return (
    show && (
      <span style={{ height: 20 }}>
        {direction === 'up' ? <RiArrowUpSFill /> : <RiArrowDownSFill />}
      </span>
    )
  );
};

type Move = { source: string; order: number[]; index: number; origin: HTMLElement | null };

function ResortableList({
  initialArray,
  onArrayChange,
}: {
  initialArray: { label: string; value: string }[];
  onArrayChange: (newArray: { label: string; value: string }[]) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [move, setMove] = useState<Move | null>(null);
  const pending = useRef<Move | null>(null);
  const blurTimer = useRef<number | undefined>(undefined);
  // The parent rebuilds and translates the rows on every status poll.
  // Invalidate a draft only when the ordered list of settings changes.
  const source = JSON.stringify(initialArray.map(item => item.value));
  const draft = move?.source === source ? move : null;
  const currentIndex = draft?.index ?? -1;

  const select = (next: Move | null) => {
    window.clearTimeout(blurTimer.current);
    // Several D-pad focus changes can arrive before React commits a render.
    pending.current = next;
    setMove(next);
  };

  useLayoutEffect(() => {
    select(null);
    return () => {
      pending.current = null;
      window.clearTimeout(blurTimer.current);
    };
  }, [source]);

  const activate = (index: number) => {
    if (!root.current?.isConnected) return;
    const current = pending.current;
    if (!current) {
      const origin = root.current.ownerDocument.activeElement as HTMLElement | null;
      select({ source, index, origin, order: initialArray.map((_, i) => i) });
      return;
    }
    if (current.index !== index || current.source !== source) return;
    select(null);
    if (current.order.some((id, position) => id !== position))
      onArrayChange(current.order.map(id => initialArray[id]));
  };

  const onItemFocus = (index: number) => {
    window.clearTimeout(blurTimer.current);
    const current = pending.current;
    if (!current || current.source !== source || current.index === index) return;
    const order = [...current.order];
    const [item] = order.splice(current.index, 1);
    order.splice(index, 0, item);
    select({ ...current, index, order });
  };

  const onItemBlur = (index: number) => {
    if (pending.current?.index !== index) return;
    window.clearTimeout(blurTimer.current);
    // Cancel only when focus actually leaves the list. A quick reversal
    // back to the same row must not trigger an earlier blur callback.
    blurTimer.current = window.setTimeout(() => select(null), 50);
  };

  return (
    <Focusable ref={root} flow-children="vertical" onCancel={event => {
      const current = pending.current;
      if (!current || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      select(null);
      if (current.origin && root.current?.contains(current.origin)) current.origin.focus();
    }}>
      {draft && <div className="hint" role="status">A 확정 · B 취소</div>}
      {(draft ? draft.order.map(id => initialArray[id]) : initialArray).map((item, index) => (
        // @ts-ignore
        <PanelSectionRow key={index}>
          <Field
            bottomSeparator="none"
            icon={
              <>
                <Arrow direction="up" show={currentIndex === index && index !== 0} />
                <div
                  style={{
                    backgroundColor: '#ffffff',
                    width: 21,
                    height: 21,
                    borderRadius: 30,
                    textAlign: 'center',
                    color: '#000000',
                  }}
                >
                  {index + 1}
                </div>
                <Arrow
                  direction="down"
                  show={currentIndex === index && index !== initialArray.length - 1}
                />
              </>
            }
            actionDescriptionMap={{
              1:currentIndex === index?"순서 확정":LocalizationManager.getString(localizeStrEnum.RESORT_SELECT_DESCRIPTION),
              2:currentIndex === index?"취소":undefined,
              9:currentIndex === index && index !== 0?LocalizationManager.getString(localizeStrEnum.RESORT_MOVEUP_DESCRIPTION):undefined,
              10:currentIndex === index && index !== initialArray.length - 1?LocalizationManager.getString(localizeStrEnum.RESORT_MOVEDOWN_DESCRIPTION):undefined,
            }}
            onActivate={() => activate(index)}
            onGamepadFocus={() => onItemFocus(index)}
            onGamepadBlur={() => onItemBlur(index)}
          >
            <div style={{ maxWidth: 190, minWidth: 0, whiteSpace: 'normal', overflowWrap: 'anywhere', lineHeight: 1.35, textAlign: 'center' }}>{item.label}</div>
          </Field>
        </PanelSectionRow>
      ))}
    </Focusable>
  );
}

export default ResortableList;
