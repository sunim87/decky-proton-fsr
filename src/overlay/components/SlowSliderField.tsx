import { FC, useEffect, useState } from "react";
import { SliderField, SliderFieldProps } from "@decky/ui";

export interface SlowSliderFieldProps extends SliderFieldProps {
  changeMin?: number;
  changeMax?: number;
  onChangeEnd?(value: number): void;
}

export const SlowSliderField: FC<SlowSliderFieldProps> = (slider) => {
  const { changeMin, changeMax, onChangeEnd, onChange, ...field } = slider;
  const [current,setCurrent]=useState(field.value);
  useEffect(()=>setCurrent(field.value),[field.value]);
  return <SliderField {...field} value={current} onChange={value=>{
    if (!Number.isFinite(value) || value < (field.min ?? -Infinity) || value > (field.max ?? Infinity)) return;
    const next=Math.max(changeMin ?? -Infinity,Math.min(changeMax ?? Infinity,value));
    setCurrent(next);
    onChange?.(next);
    // Update the model immediately. Settings coalesces disk writes across sliders.
    onChangeEnd?.(next);
  }}/>;
};
