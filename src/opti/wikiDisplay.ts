import { t } from "../locale";

// These identifiers also drive the install plan. Localize only when rendering.
export function wikiSource(source: string): string {
  switch (source) {
    case "default": return t("기본값");
    case "wiki entry": return t("위키 항목");
    case "compatibility list notes": return t("호환성 목록의 참고 사항");
    case "위키 Linux 설치 안내": return t(source);
    default: return source;
  }
}

export function wikiErrorText(error: string): string {
  switch (error) {
    case "compatibility list downloaded but parsed to zero rows":
      return t("호환성 목록을 다운로드했지만 항목을 읽지 못했습니다.");
    case "incomplete compatibility list; retained previous snapshot":
      return t("호환성 목록이 불완전하여 기존 목록을 유지했습니다.");
  }
  const empty = /^ValueError: empty response from (https?:\/\/\S+)$/.exec(error);
  if (empty) return t("위키에서 빈 응답을 받았습니다.") + " " + empty[1];
  return t(error);
}
