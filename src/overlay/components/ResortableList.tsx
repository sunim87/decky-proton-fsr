import { useEffect, useRef, useState } from 'react';
import { PanelSectionRow, Field } from '@decky/ui';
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

function ResortableList({
  initialArray,
  onArrayChange,
}: {
  initialArray: { label: string; value: string }[];
  onArrayChange: (newArray: { label: string; value: string }[]) => void;
}) {
  const [currentIndex, setCurrentIndex] = useState(-1);
  const currentIndexRef = useRef(currentIndex);
  const blurTimer = useRef<number | undefined>(undefined);
  const order = useRef(initialArray);

  const select = (index: number) => {
    window.clearTimeout(blurTimer.current);
    // Several D-pad focus changes can arrive before React commits a render.
    currentIndexRef.current = index;
    setCurrentIndex(index);
  };

  useEffect(() => {
    order.current = initialArray;
    if (currentIndexRef.current >= initialArray.length) select(-1);
  }, [initialArray]);
  useEffect(() => () => window.clearTimeout(blurTimer.current), []);

  const onItemFocus = (index: number) => {
    window.clearTimeout(blurTimer.current);
    const from = currentIndexRef.current;
    if (from < 0 || from === index) return;
    const next = [...order.current];
    if (from >= next.length || index >= next.length) return;
    [next[from], next[index]] = [next[index], next[from]];
    order.current = next;
    select(index);
    onArrayChange(next);
  };

  const onItemBlur = (index: number) => {
    if (currentIndexRef.current !== index) return;
    window.clearTimeout(blurTimer.current);
    // Cancel only when focus actually leaves the list. A quick reversal
    // back to the same row must not trigger an earlier blur callback.
    blurTimer.current = window.setTimeout(() => select(-1), 50);
  };

  return (
    <>
      {initialArray.map((item, index) => (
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
              1:currentIndex === index?LocalizationManager.getString(localizeStrEnum.RESORT_END_DESCRIPTION):LocalizationManager.getString(localizeStrEnum.RESORT_SELECT_DESCRIPTION),
              9:currentIndex === index && index !== 0?LocalizationManager.getString(localizeStrEnum.RESORT_MOVEUP_DESCRIPTION):undefined,
              10:currentIndex === index && index !== initialArray.length - 1?LocalizationManager.getString(localizeStrEnum.RESORT_MOVEDOWN_DESCRIPTION):undefined,
            }}
            onActivate={() => select(currentIndexRef.current === index ? -1 : index)}
            onGamepadFocus={() => onItemFocus(index)}
            onGamepadBlur={() => onItemBlur(index)}
          >
            <div style={{ maxWidth: 190, minWidth: 0, whiteSpace: 'normal', overflowWrap: 'anywhere', lineHeight: 1.35, textAlign: 'center' }}>{item.label}</div>
          </Field>
        </PanelSectionRow>
      ))}
    </>
  );
}

export default ResortableList;
