import Color from "color";
import { LocalizationManager, localizeStrEnum } from "../i18n";
import { PanelSectionRow } from "@decky/ui";
import { useRef, useState, useEffect, type CSSProperties } from "react";
import { SlowSliderField } from "./SlowSliderField";

interface ColorPickSliderProps {
  id: string;
  value: string;
  resetValue?: string;
  OnConfirm: (text: string) => void;
}

const channels = [
  { key: "hue", label: localizeStrEnum.COLOR_HUE, max: 359, suffix: "°" },
  { key: "saturation", label: localizeStrEnum.COLOR_SATURATION, max: 100, suffix: "%" },
  { key: "lightness", label: localizeStrEnum.COLOR_LIGHTNESS, max: 100, suffix: "%" },
];

const fromHex = (value: string) => Color("#" + value).hsl().array();
const toHex = ([h,s,l]: number[]) => Color.hsl(h,s,l).hex();

export function ColorPickSlider({ id, value, resetValue, OnConfirm }: ColorPickSliderProps) {
  const [hsl, setHsl] = useState(() => fromHex(value));
  const latest = useRef(hsl);
  const defaults = useRef(fromHex(resetValue ?? value));
  const hex = toHex(hsl);
  const [hue, saturation, lightness] = hsl;

  useEffect(() => {
    // RGB cannot encode the selected hue of a gray, black or white swatch.
    // Keep the user's slider positions until an external edit changes the RGB.
    if (toHex(latest.current).slice(1) !== value.toUpperCase()) {
      latest.current = fromHex(value);
      setHsl(latest.current);
    }
  }, [value]);

  function change(index: number, nextValue: number) {
    const next = [...latest.current];
    next[index] = nextValue;
    latest.current = next;
    setHsl(next);
    OnConfirm(toHex(next).slice(1));
  }

  // Show a useful saturation scale even on a black or white starting color.
  // Only the track uses a reference brightness. The swatch always uses the real RGB.
  const style = {
    "--hud-hue": hue,
    "--hud-sat": saturation + "%",
    "--hud-guide": (lightness < 10 || lightness > 90 ? 50 : lightness) + "%",
  } as CSSProperties;
  const hint = lightness === 0 ? "명도를 올려 보세요" :
    lightness === 100 ? "명도를 내려 보세요" : saturation === 0 ? "채도를 올려 보세요" : "";

  return (
    <div data-hud-color={id} className="hudColor" style={style}>
      <div className="hudColorPreview">
        <span className="hudSwatch" aria-hidden="true" style={{ backgroundColor: hex }} />
        <span className="hudHex">{hex}</span>
        {hint && <span className="hudColorHint" style={{minWidth:0,overflowWrap:"anywhere"}}>{hint}</span>}
      </div>
      {channels.map(({ key, label, max, suffix }, index) => (
        <div key={key} data-hud-channel={key}>
          <PanelSectionRow>
            <SlowSliderField
              min={0} max={max} step={1} showValue={false}
              label={<span className="hudColorLabel">{LocalizationManager.getString(label)}
                <span>{Math.min(max, Math.round(hsl[index]))}{suffix}</span>
              </span>}
              layout="below" bottomSeparator="none"
              value={Math.min(max, hsl[index])}
              resetValue={Math.min(max, defaults.current[index])}
              onChangeEnd={next => change(index, next)}
            />
          </PanelSectionRow>
        </div>
      ))}
    </div>
  );
}
