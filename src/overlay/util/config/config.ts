import { paramList as paramList_rel,paramOrder as paramOrder_rel,steamParamDefalut as steamParamDefalut_rel } from "./config_rel"
import { paramList as paramList_main,paramOrder as paramOrder_main,steamParamDefalut as steamParamDefalut_main  } from "./config_main"
import { ParamData, SteamParamDefalut } from "../interface";
import { SteamChannel} from "../enum";
import { Backend } from "../backend";

export class Config {
  public static paramList:{ [paramName: string]: ParamData };
  public static steamParamDefault:{[ParamName:string]:SteamParamDefalut}[];
  public static paramOrder:{ [paramName: string]: number };
  public static async init(currentSession:()=>boolean) {
    const channel = await Backend.read<string>("get_steamChannel");
    // An older settings request can finish after a new editor is live.
    // Publish the three matching tables together, only for the current one.
    if (!currentSession()) return;
    const rel = !channel || channel === SteamChannel.rel;
    this.paramList = rel ? paramList_rel : paramList_main;
    this.paramOrder = rel ? paramOrder_rel : paramOrder_main;
    this.steamParamDefault = rel ? steamParamDefalut_rel : steamParamDefalut_main;
  }
}
