import { jsx as reactJsx, jsxs as reactJsxs } from "react/jsx-runtime";
import { t } from "./index";
import { language } from "./language";
export { Fragment } from "react/jsx-runtime";
export type { JSX } from "react/jsx-runtime";

// Only translate presentation props in this plugin. Values, command lines,
// identifiers, route keys, input data and callbacks pass through unchanged.
const displayKeys = new Set([
  "title", "label", "placeholder", "aria-label", "aria-description", "alt",
  "description", "sub", "strTitle", "strDescription", "strOKButtonText",
  "strCancelButtonText", "strMiddleButtonText", "strPlaceholder", "strLabel",
]);
function child(value:unknown):unknown {
  return typeof value === "string" ? t(value) : Array.isArray(value) ? value.map(child) : value;
}
function present(type:unknown, props:any) {
  if (!props || type==="style" || type==="pre" || type==="code" || props.translate==="no") return props;
  if ((type as { literalText?: boolean } | null)?.literalText) return props;
  const lang = language();
  const panel = type==="div" && /(?:^|\s)dfsr(?:\s|$)/.test(props.className ?? "");
  const result = panel ? {...props,lang} : {...props};
  for (const [key,value] of Object.entries(props)) {
    if (key==="children") {
      if (/(?:^|\s)(?:code|mono|gname)(?:\s|$)/.test(props.className ?? "")) {
        // Values and game titles are always literal, even if they match a UI label.
        continue;
      } else result[key]=child(value);
    } else if (displayKeys.has(key) || key.endsWith("ActionDescription")) {
      if (typeof value==="string") result[key]=t(value);
    } else if ((key==="tabs" || key==="rgOptions") && Array.isArray(value)) {
      result[key]=value.map(option=>{
        if (!option || typeof option!=="object") return option;
        const label=key==="tabs" ? "title":"label";
        return typeof option[label]==="string" ? {...option,[label]:t(option[label])} : option;
      });
    } else if (key==="actionDescriptionMap" && value && typeof value==="object") {
      result[key]=Object.fromEntries(Object.entries(value).map(([id,text])=>[id,child(text)]));
    }
  }
  return result;
}
export const jsx:typeof reactJsx = (type,props,key)=>reactJsx(type,present(type,props),key);
export const jsxs:typeof reactJsxs = (type,props,key)=>reactJsxs(type,present(type,props),key);
