import { language, type Language } from "./language";
import ui from "./ui";
import eclipseSpace from "./eclipseSpace";
import hudScope from "./hudScope";
import optiRollback from "./optiRollback";
import opti from "./opti";
import options from "./options";
import v10 from "./v10";
import backend, { backendMessage, literalArguments } from "./backend";

type Phrases = [string, string, string, string];
const column: Record<Exclude<Language,"ko">, number> = { en: 0, ja: 1, "zh-cn": 2, "zh-tw": 3 };
const source: Record<string,Phrases> = { ...backend, ...v10, ...options, ...opti, ...ui, ...eclipseSpace, ...hudScope, ...optiRollback };
const hangul = /[가-힣]/;
const spaces = /\s+/g;
const marker = /\{(\d+)\}/g;
// Only message fragments can be translated recursively. File names,
// profile names, game titles and existing launch options are user data.
const rawFields: Record<string, number[]> = {
  ...literalArguments,
  "시작 옵션 적용 · {0}":[0], "시작 옵션 복원 · {0}":[0],
  "{0} · 시작 옵션 복구":[0], "{0} · 이클립스 복구":[0], "{0} · 오버레이 복구":[0],
  "{0} 시작 옵션을 적용했습니다.":[0], "{0} 시작 옵션을 복원했습니다.":[0],
  "Steam에 유지할 옵션: {0}":[0],
  "남길 시작 옵션 · {0}":[0],
  "{0} · 위치: {1}":[1],
  "{0} · 위치: {1}/":[1],
  "{0} · 설치 완료":[0],
  "{0}에서 OptiScaler 파일과 설정을 제거합니다.":[0],
  "{0}의 설정을 제거하고 백업한 {1}개 파일을 복원합니다.":[0],
  "{0}을 종료하고 다시 실행합니다. 저장하지 않은 진행 상황은 사라질 수 있습니다.":[0],
  "‘{0}’ 프로필을 삭제할까요? 현재 게임 설정은 유지됩니다.":[0],
  "현재 설정을 {0} 프로필로 바꿀까요? 현재값을 보관하려면 다른 칸에 먼저 저장하세요.":[0],
};
type Template = { parts:string[]; positions:number[]; values:Phrases; size:number; literal:number[] };
const exact = new Map<string,Phrases>();
const templates: Template[] = [];
for (const [key, values] of Object.entries(source)) {
  const name = key.trim().replace(spaces," ");
  const sections = name.split(marker);
  if (sections.length === 1) exact.set(name,values);
  else {
    const parts = sections.filter((_,i)=>!(i%2));
    const positions = sections.filter((_,i)=>i%2).map(Number);
    const literal = rawFields[name] ?? (name.startsWith("{0}에서 확인된 OptiScaler") ? [0] : []);
    templates.push({parts, positions, values, size:parts.join("").length,literal});
  }
}
templates.sort((a,b)=>b.size-a.size);

// Resolve original Korean templates at the display boundary. Use bounded
// literal searches so unexpected values (including shell syntax) stay inert.
function render(value:string, col:number, depth:number):string {
  if (!value || !hangul.test(value) || depth>4) return value;
  const key = value.trim();
  const result = exact.get(key.replace(spaces," "));
  const padded = (text:string) => value.slice(0,value.length-value.trimStart().length) + text + value.slice(value.trimEnd().length);
  if (result) return padded(result[col]);
  if (value.length>4096) return value;
  const translate = (text:string) => render(text,col,depth+1);
  if (value.includes("\n")) return value.split("\n").map(translate).join("\n");
  const raw = /^(?:[~/]|[A-Za-z]:[\\/])/.test(key) || /%command%/i.test(key);
  for (const {parts,positions,values,size,literal} of templates) {
    const first=parts[0], last=parts[parts.length-1];
    if (raw && (!first || !literal.length)) continue;
    if (!size || size > key.length || !key.startsWith(first) || !key.endsWith(last)) continue;
    let at=first.length;
    const args:string[]=[];
    let ok=true;
    for (let i=0;i<positions.length;i++){
      const end = i===positions.length-1 ? key.length-last.length : key.indexOf(parts[i+1],at);
      if(end<at){ok=false;break;}
      args[positions[i]]=key.slice(at,end);
      at=end+parts[i+1].length;
    }
    if (ok) return padded(values[col].replace(marker,(_,id)=>{
      const index=Number(id), arg=args[index] ?? "";
      return literal.includes(index) ? arg : translate(arg);
    }));
  }
  if(raw) return value;
  // Several notices combine an API error or path with a translated label.
  for (const join of [" · "," / ",": "," → "," — "," • "," | ", " (",") ",", "]) {
    if (value.includes(join)) {
      const split = value.split(join).map(translate).join(join);
      if (split!==value) return split;
    }
  }
  // For concatenated messages match only complete leading/trailing phrases
  // separated by whitespace. Never perform a substring replacement in names.
  for (const gap of key.matchAll(/ /g)) {
    const i=gap.index!;
    const tail=exact.get(key.slice(i+1));
    if (tail) return padded(translate(key.slice(0,i))+" "+tail[col]);
  }
  for (let i=key.lastIndexOf(" ");i>0;i=key.lastIndexOf(" ",i-1)) {
    const head=exact.get(key.slice(0,i));
    if(head) return padded(head[col]+" "+translate(key.slice(i+1)));
  }
  return value;
}
export function t(value:string):string {
  if (!value) return value;
  const lang=language();
  const message=backendMessage(value);
  if(lang==="ko" || !hangul.test(message)) return message;
  return render(message,column[lang],0);
}
