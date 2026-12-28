import {combine, forProfile, type Settings, type Status} from "../commands";
import {mergeLaunchOptions} from "./launchOptions";

export function framePlan(current: string, wanted: string, choice: Settings, status: Status) {
  const base = mergeLaunchOptions(current, wanted);
  const s = forProfile({...choice, fsr:false, mlfg:false}, status);
  if (status.externalFrame) return {text:base, changes:[]};
  if (s.renderer !== "keep" && status.lsfgProfile == null && !(s.renderer==="mako" && status.lsfgAbsent))
    throw Error("LSFG-VK 자동 적용 상태를 확인할 수 없습니다.");
  if (s.renderer === "mako" && (!status.mako || !status.makopath))
    throw Error("MAKO 렌더러를 먼저 설치하세요.");
  if (s.renderer === "manual") s.renderer = "lsfg";
  if (s.renderer === "lsfg" && (!status.lsfg || !status.lsfgLayer || status.lsfgDll !== true))
    throw Error("LSFG-VK 래퍼와 레이어, DLL 설치 상태를 확인하세요.");
  return combine(base,s,status,true);
}
