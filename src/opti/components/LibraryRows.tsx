import { DialogButton } from "@decky/ui";
import { useState } from "react";
import { FaCheckCircle, FaExclamationTriangle, FaPlay, FaStar, FaChevronRight, FaRegCircle } from "react-icons/fa";
import type { Game } from "../types";
import { libraryLabel } from "../config/koValues";
import { Btn, Icon } from "../../components";

function describePlayed(when?: number | null) {
  if (!when) return undefined;
  const days = Math.floor((Date.now() / 1000 - when) / 86400);
  if (days <= 0) return "오늘";
  if (days === 1) return "어제";
  if (days < 30) return days + "일 전";
  return Math.floor(days / 30) + "개월 전";
}

function sizeLabel(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return null;
  if (bytes < 1024 ** 3) return Math.max(1, Math.round(bytes / (1024 ** 2))) + " MB";
  return (bytes / (1024 ** 3)).toFixed(1) + " GB";
}

const grid = {
  display: "grid", alignItems: "center", textAlign: "left", width: "100%",
  boxSizing: "border-box", columnGap: 12, padding: "11px 14px",
  gridTemplateColumns: "minmax(0, 2.4fr) minmax(168px, 1.35fr) minmax(90px, .85fr) minmax(114px, 1fr) 14px",
} as const;
export function ColumnLabels() {
  return (
    <div data-library-columns="" style={{ ...grid, color: "#abc7db", fontSize: 13, paddingBlock: 9,
      marginTop: 4, borderBottom: "1px solid #ffffff29", fontWeight: 600 }}>
      <span>게임</span><span>OptiScaler 설치 기록</span><span>최근 플레이</span><span>저장 위치</span>
    </div>
  );
}

export function needsAttention(game: Game) {
  return !!(game.needs_attention || game.pending_launch_dir || game.proxy_changed || game.incomplete_install || game.scan_failed);
}

export function missingIssue(game: Game) {
  if (game.scan_failed) return "폴더 읽기 실패";
  if (game.pending_launch_dir) return "시작 옵션 복구 대기";
  if (game.proxy_changed) return "DLL 변경 감지";
  if (game.incomplete_install) return game.recorded_version ? "DLL 누락 · 재설치 필요" : "설치 불완전 · 재설치 확인";
}

export function LibraryRow({ game, when, running, pinned, wide, card, showPath, onClick }: {
  game: Game; when?: number | null; running: boolean; pinned: boolean; wide: boolean; card?: boolean; showPath?: boolean; onClick: () => void;
}) {
  const [focused, setFocused] = useState(false);
  const date = describePlayed(when);
  const library = game.source === "custom" ? "사용자 폴더" : game.library ? libraryLabel(game.library)
    : game.source === "steam" ? "Steam" : "사용자 폴더";
  const issue = missingIssue(game);
  const reason = [issue, game.steam_unbound && "Steam 연결 확인",
    game.missing_ini && "INI 누락", game.invalid_ini && "INI 읽기 오류", game.extra_proxies && "DLL 중복"].filter(Boolean).join(" · ");
  const version = typeof game.installed_version === "string" ? game.installed_version.replace(/^v/i, "") : "";
  const files = [version, game.filename].filter(Boolean).join(" · ");
  const title = (
    <span style={{ fontWeight: 600, fontSize: wide ? 16 : 15, lineHeight: 1.32, overflowWrap: "anywhere" }}>
      {pinned && <FaStar title="목록 고정됨" size={13} style={{ color: focused ? "#805000" : "#ffd26d", marginRight: 6 }} />}
      <span translate="no">{game.name}</span>
      {showPath && <span translate="no" style={{ display: "block", marginTop: 3, fontSize: 12,
        fontWeight: 400, opacity: .85, whiteSpace: "normal", overflowWrap: "anywhere" }}>{game.path}</span>}
    </span>
  );
  const state = issue ? null : (
    <span style={{ fontWeight: 600, display: "inline-flex", alignItems: "center", gap: 5 }}>
      {game.installed
        ? <><FaCheckCircle color={focused ? "#116142" : "#5adbab"} />설치됨</>
        : <><FaRegCircle size={11} style={{ opacity: .68 }} />미설치</>}
    </span>
  );
  const warning = needsAttention(game) ? (
    <span style={{ display: "inline-flex", gap: 4, alignItems: "center", fontWeight: 600 }}>
      <FaExclamationTriangle color={focused ? "#85440d" : "#ffc362"} />점검 필요{reason ? " · " + reason : ""}
    </span>
  ) : null;
  const play = running && <b><FaPlay size={10} style={{ marginRight: 5 }} />플레이 중</b>;
  const sub = { fontSize: 13, opacity: .82, marginTop: 3, lineHeight: 1.35, overflowWrap: "anywhere" } as const;
  const size = sizeLabel(game.size_on_disk);
  return (
    <div data-game-path={game.path}>
      {wide ? (
        <DialogButton onClick={onClick} onOKActionDescription="게임 설정 열기"
          {...({ onFocus: () => setFocused(true), onBlur: () => setFocused(false) } as Record<string, unknown>)}
          style={{ display: "block", width: "100%", padding: 0, borderRadius: 4, minWidth: 0, minHeight: 62, height: card ? "100%" : "auto", marginTop: card ? 0 : 4,
            fontSize: 14, lineHeight: 1.35, whiteSpace: "normal", overflowWrap: "anywhere", fontWeight: 400,
            background: focused ? "#eff8ff" : "rgba(151, 191, 220, 0.075)",
            color: focused ? "#102236" : "#e7f2fa" }}>
          {card ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 9, padding: "13px 14px", textAlign: "left",
              boxSizing: "border-box", height: "100%", borderRadius: 4,
              borderLeft: "3px solid " + (warning ? "#f7b253" : game.installed ? "#42caa3" : "#758b9b") }}>
              <div style={{ display: "flex", gap: 10, alignItems: "center", justifyContent: "space-between" }}>
                {title}<FaChevronRight size={11} style={{ opacity: .65, flexShrink: 0 }} />
              </div>
              <div style={{ display: "flex", gap: "5px 10px", flexWrap: "wrap", fontSize: 13, alignItems: "center" }}>
                {state}{game.installed && files && <span>{files}</span>}{warning}
              </div>
              <div style={{ ...sub, marginTop: "auto", display: "flex", justifyContent: "space-between",
                flexWrap: "wrap", gap: 6, borderTop: "1px solid #859db344", paddingTop: 8 }}>
                <span>{[library, size].filter(Boolean).join(" · ")}</span>
                {play || (date && <span>{date} 플레이</span>)}
              </div>
            </div>
          ) : <div style={grid}>
            <div style={{ minWidth: 0 }}>
              {title}
              {(game.appid || !showPath) && (
                <div translate="no" style={sub}>{game.appid ? "Steam · " + game.appid : game.path.split("/").filter(Boolean).pop()}</div>
              )}
            </div>
            <div>
              {state}
              {game.installed && files ? <div style={sub}>{files}</div> : null}
              {warning ? <div style={{ ...sub, opacity: 1 }}>{warning}</div> : null}
            </div>
            <div>{play || date || "—"}</div>
            <div>{library}{size ? <div style={sub}>{size}</div> : null}</div>
            <FaChevronRight size={12} style={{ opacity: .7 }} />
          </div>}
        </DialogButton>
      ) : (
        <Btn cls="optiGame" onClick={onClick}>
          <span className="grow">
            <span className="gname" translate="no">{pinned && <FaStar size={11} />} {game.name}</span>
            <span className="detail">{[game.appid ? "Steam · " + game.appid : library, play && "실행 중",
              game.installed ? files : date].filter(Boolean).join(" · ")}</span>
            {showPath && <span className="detail" translate="no">{game.path}</span>}
            {warning && <span className="detail">{warning}</span>}
          </span>
          {!warning && <span className={game.installed ? "tag" : "muted"}>{game.installed ? "설치됨" : "미설치"}</span>}
          <Icon name="right" size={14}/>
        </Btn>
      )}
    </div>
  );
}
