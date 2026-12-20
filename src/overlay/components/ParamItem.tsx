import { Toggle, Btn, Icon } from "../../components";
import { DropdownItem, PanelSectionRow, SliderField,showModal,ButtonItem, Focusable } from "@decky/ui";
import { useEffect, useState, FC } from "react";
import { ParamName, ParamPatchType, ResortType, Settings } from "../util";
import { Config } from "../util/config";
import { ParamData, ParamPatch } from "../util/interface";
import { SlowSliderField } from "./SlowSliderField";
import {TextInputModal} from "./TextInputModal";
import ResortableList from "./ResortableList";
import { LocalizationManager, localizeStrEnum } from "../i18n";
import { ColorPickSlider } from "./ColorPickSlider";

/// HUD位置の設定値と翻訳キーの対応表。
const positionLabelKeys: Record<string, localizeStrEnum> = {
  "top-left": localizeStrEnum.POSITION_TOP_LEFT,
  "top-center": localizeStrEnum.POSITION_TOP_CENTER,
  "top-right": localizeStrEnum.POSITION_TOP_RIGHT,
  "middle-left": localizeStrEnum.POSITION_MIDDLE_LEFT,
  "middle-right": localizeStrEnum.POSITION_MIDDLE_RIGHT,
  "bottom-left": localizeStrEnum.POSITION_BOTTOM_LEFT,
  "bottom-center": localizeStrEnum.POSITION_BOTTOM_CENTER,
  "bottom-right": localizeStrEnum.POSITION_BOTTOM_RIGHT,
};

/// HUD位置の設定値をローカライズ済みの表示名に変換する。
const getPositionOptionLabel = (value: string): string => {
  const labelKey = positionLabelKeys[value];
  return labelKey ? LocalizationManager.getString(labelKey) : value;
};

const ParamPatchItem: FC<{ paramName: ParamName, patch: ParamPatch; patchIndex: number}> = ({ paramName, patch, patchIndex}) => {

  const level = Settings.getSettingsIndex();
  const target = Settings.getSettings(level);
  const [selectedValue, setSelectedValue] = useState(()=>Settings.getParamValue(level,paramName,patchIndex));
  const selectedIndex = patch.args.indexOf(selectedValue);
  useEffect(() => {
    const updateEvent = () => {
      if (Settings.canEdit(level,target)) setSelectedValue(Settings.getParamValue(level,paramName,patchIndex));
    };
    Settings.settingChangeEventBus.addEventListener(paramName, updateEvent);
    return () => {
      Settings.settingChangeEventBus.removeEventListener(paramName, updateEvent);
    };
  }, []);

  const updateSettingsValue = (value: any) => {
    if (!Settings.canEdit(level,target)) return;
    Settings.setParamValue(level,paramName,patchIndex,value);
    // Show only the value accepted by the model, including after a reset
    // or a stale dropdown/slider event from Steam.
    setSelectedValue(Settings.getParamValue(level,paramName,patchIndex));
  };

  const resetParamDefault = ()=>{
    if (Settings.canEdit(level,target))
      Settings.resetParamValueDefault(level,paramName,patchIndex);
  }

  switch (patch.type) {
    case ParamPatchType.slider:
      return (
        <PanelSectionRow>
          <SlowSliderField
            min={patch.args[0]}
            max={patch.args[1]}
            step={patch.args[2]}
            showValue={true}
            value={selectedValue}
            layout={"below"}
            bottomSeparator={"none"}
            onChangeEnd={updateSettingsValue}
            resetValue={Settings.getDefaultParam(Settings.getSettingsIndex(),paramName)?.paramValues[patchIndex]}
          />
        </PanelSectionRow>
      );
    case ParamPatchType.notchSlider:
      return (
        <>
          <PanelSectionRow>
            <SliderField
              label={patch.label}
              min={0}
              max={patch.args.length - 1}
              value={selectedIndex}
              bottomSeparator={"none"}
              notchCount={patch.args.length}
              notchLabels={patch.args.map((x: any, i: number) => {
                return { notchIndex: i, label: x, value: i };
              })}
              onChange={(value) => {
                if (Number.isInteger(value)) updateSettingsValue(patch.args[value]);
              }}
              resetValue={patch.args.indexOf(Settings.getDefaultParam(level,paramName).paramValues[patchIndex])}
            />
          </PanelSectionRow>
        </>
      );
    case ParamPatchType.dropdown:
      return (
        <>
          <PanelSectionRow>
          {/* @ts-ignore */}
          <Focusable  style={{ width: "100%", padding: 0, margin: 0, position: "relative" }}
              onSecondaryActionDescription={LocalizationManager.getString(localizeStrEnum.RESET_PARAM_DEFAULT)}
              onSecondaryButton={resetParamDefault}>
            <DropdownItem
              label={patch.label}
              rgOptions={patch.args.map((x: any, i: number) => {
                return {
                  data: i,
                  label: paramName === ParamName.position ? getPositionOptionLabel(x) : x,
                };
              })}
              selectedOption={selectedIndex}
              bottomSeparator={"none"}
              onChange={(option) => {
                if (Number.isInteger(option?.data)) updateSettingsValue(patch.args[option.data]);
              }}
            />
            </Focusable>
          </PanelSectionRow>
        </>
      );
    case ParamPatchType.textInput:
      return (
        <>
          <PanelSectionRow>
          {/* @ts-ignore */}
          <Focusable  style={{ width: "100%", padding: 0, margin: 0, position: "relative" }}
              onSecondaryActionDescription={LocalizationManager.getString(localizeStrEnum.RESET_PARAM_DEFAULT)}
              onSecondaryButton={resetParamDefault}>
            <ButtonItem
              layout="below"
              bottomSeparator={"none"}
              onClick={() => {
                showModal(
                  <TextInputModal
                    paramName={paramName}
                    maxLength={16000-Array.from(Settings.toMangoConfig(level)).length+Array.from(String(selectedValue)).length}
                    strTitle={patch.args?.[0] ?? Config.paramList[paramName].toggle.label}
                    strDescription={patch.args?.[1]}
                    defaultValue={selectedValue}
                    current={()=>Settings.canEdit(level,target)}
                    OnConfirm={(text) => {
                      updateSettingsValue(text);
                    }}
                  />
                );
              }}
            >
              <span style={{display:"block",maxWidth:190,overflow:"hidden",whiteSpace:"nowrap",textOverflow:"ellipsis"}}>
                {selectedValue}
              </span>
            </ButtonItem>
            </Focusable>
          </PanelSectionRow>
        </>
      );
    case ParamPatchType.resortableList:
      switch(patch.args[0]){
        case(ResortType.paramOrder):
          const [sortList,setsortList] = useState(Settings.getSortParamList(Settings.getSettingsIndex()));
          useEffect(() => {
            const updateEvent = () => {
              setsortList(Settings.getSortParamList(Settings.getSettingsIndex()));
            };
            Settings.settingChangeEventBus.addEventListener(paramName, updateEvent);
            return () => {
              Settings.settingChangeEventBus.removeEventListener(paramName, updateEvent);
            };
          }, []);
          return (
            <>
                <ResortableList initialArray={sortList.map((data)=>{
                  return {label: LocalizationManager.getString(data.toggle.label as localizeStrEnum),value:data.name};
                })}
                onArrayChange={(newArray)=>{
                  if (!Settings.canEdit(level,target)) return;
                  setsortList(newArray.map(entry=>sortList.find(item=>item.name===entry.value)!));
                  Settings.setParamOrder(level,newArray.map(entry=>entry.value as ParamName));
                }}/>
            </>
          );
        default:
          return <></>
      }
    case ParamPatchType.colorPicker:
      return <ColorPickSlider id={paramName+"-"+patchIndex} value={selectedValue} resetValue={Settings.getDefaultParam(Settings.getSettingsIndex(),paramName)?.paramValues[patchIndex]}
        OnConfirm={(color)=>{
          updateSettingsValue(color);
        }}/>
      default:
      return null;
  }
};

export const ParamItem: FC<{ paramData: ParamData}> = ({paramData}) => {
      const level = Settings.getSettingsIndex();
      const target = Settings.getSettings(level);
      const [enable, setEnable] = useState(Settings.getParamEnable(level,paramData.name));
      const [visible,setVisible] = useState(Settings.getParamVisible(Settings.getSettingsIndex(),paramData.name as ParamName));
      const [showPatch,setShowPatch] = useState(false);
      const [showArrawItem,setShowArrawItem] = useState(true);
      const updateEvent=()=>{
        //console.log(`enable=${enable} new_enable=${new_enable}`);
        setEnable(Settings.getParamEnable(Settings.getSettingsIndex(),paramData.name as ParamName));
        setVisible(Settings.getParamVisible(Settings.getSettingsIndex(),paramData.name as ParamName));

        //当排序参数数量为0时需要隐藏箭头按钮
        if(paramData.name == ParamName.legacy_layout){
          setShowArrawItem(Settings.getSortParamCount(Settings.getSettingsIndex())>0);
        }
      }
      useEffect(()=>{
        updateEvent();
        Settings.settingChangeEventBus.addEventListener(paramData.name,updateEvent);
        return ()=>{
          Settings.settingChangeEventBus.removeEventListener(paramData.name,updateEvent);
      }
      },[])
      return (
        visible?
        <>
          <Toggle cls="hudOption"
            label={paramData.toggle.label ? LocalizationManager.getString(paramData.toggle.label as localizeStrEnum) : paramData.name}
            sub={paramData.toggle.description ? LocalizationManager.getString(paramData.toggle.description as localizeStrEnum) : undefined}
            checked={enable}
            change={value=>{
              // A click can outlive its visible panel during a level switch.
              if (!Settings.canEdit(level,target)) return;
              setEnable(value);
              Settings.setParamEnable(level,paramData.name,value);
            }}
          />
          {showArrawItem&&(paramData.toggle.isShowPatchWhenEnable??true)==enable&&paramData.patchs?.length > 0&&
          <Btn cls="flat hudExpand" onClick={()=>setShowPatch(!showPatch)}>
            {showPatch ? "세부 설정 접기" : "세부 설정 열기"}
            <Icon name={showPatch?"up":"down"} size={14}/>
          </Btn>
          }
          {showPatch&&(paramData.toggle.isShowPatchWhenEnable??true)==enable&&paramData.patchs?.length > 0 ? (
            <>
              {paramData.patchs?.map((e: ParamPatch, patchIndex: number) => (
                 <ParamPatchItem key={patchIndex} paramName={paramData.name} patch={e} patchIndex={patchIndex}/>
              ))}
            </>
          ) : null}
        </>:<></>
      );
};
