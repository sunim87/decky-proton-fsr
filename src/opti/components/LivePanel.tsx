import { ButtonItem, Field, PanelSection, PanelSectionRow } from "@decky/ui";
import { useState } from "react";
import { getLiveLog, installLive } from "../api";
import { liveFrameRates } from "../config/basic";
import type { LiveStatus } from "../types";
import { KeyValue, Mono, Notice } from "./Common";

interface Props {
  targetDir: string;
  status: LiveStatus | null;
  onChanged: () => Promise<void> | void;
}

/**
 * Status and repair for the in-game live-control plugin.
 *
 * OptiScaler reads its config once, at startup. The plugin shipped here is an
 * .asi that OptiScaler loads into the game, letting frame generation and the
 * upscaler change while playing instead of on the next launch.
 */
/**
 * Why the upscaler cannot be switched, when everything else is working.
 *
 * The two causes need different words: OptiScaler registers a backend only
 * once the game has created an upscaler, which is a matter of waiting, whereas
 * a map this plugin could not locate at all is a build mismatch and waiting
 * will not fix it.
 */
function upscalerBlockedReason(status: LiveStatus) {
  if (status.backend_entries === 0) {
    return "게임에서 첫 업스케일링 프레임을 렌더링하면 업스케일러 전환이 활성화됩니다.";
  }
  return "업스케일러 전환 불가: OptiScaler의 백엔드 목록을 읽지 못했습니다.";
}

/**
 * What the in-game plugin is actually measuring, when it is attached.
 *
 * The two frame rates come from three separate readings — a frame counter and
 * two frame intervals — and when one of them is missing the panel above simply
 * shows fewer numbers, which is indistinguishable from a game that is not
 * generating any frames. This is where the difference is visible: an interval
 * of "—" is a reading the plugin could not take, and an interval that matches
 * the other is a generator that is not running.
 */
function Measurements({ status }: Readonly<{ status: LiveStatus }>) {
  if (!status.attached) return null;
  const ms = (value: number | null | undefined) =>
    typeof value === "number" && value > 0 ? `${value.toFixed(2)} ms` : "—";
  const fps = (value: number | null | undefined) =>
    typeof value === "number" && value > 0 ? `${value.toFixed(1)} fps` : "—";
  const rates = liveFrameRates(status);
  return (
    <PanelSectionRow>
      <div style={{ padding: "2px 0" }}>
        <KeyValue label="표시 프레임" value={fps(status.total_fps)} />
        <KeyValue label="렌더링 프레임" value={fps(status.base_fps)} />
        {/* The raw slots, named after where in State they came from rather than
            after a role: which one is the presented interval is decided from
            the numbers above, and seeing both is how a slot that was never
            written tells itself apart from a generator that is idle. */}
        <KeyValue
          label="프레임 간격"
          value={`${ms(status.presented_ms)} 표시 · ${ms(status.rendered_ms)} FG · ${fps(status.fps)} 측정값`}
        />
        {/* Which build of the in-game plugin produced the line above. An older
            one does not report the intervals at all, and the two rates are then
            missing for a reason that has nothing to do with how they are
            derived — so the version belongs next to the numbers, not somewhere
            else on the page. */}
        <KeyValue
          label="게임 내 플러그인"
          value={
            status.schema === null || status.schema === undefined
              ? "버전 정보 없음"
              : `형식 ${status.schema}${
                  status.asi_current === false
                    ? " · 함께 제공된 버전보다 오래됨"
                    : status.asi_current
                      ? " · 최신"
                      : ""
                }`
          }
        />
        {rates && !rates.generating ? (
          <KeyValue
            label="프레임 생성"
            value="켜져 있지만 프레임을 생성하지 않음"
          />
        ) : null}
      </div>
    </PanelSectionRow>
  );
}

export function LivePanel({ targetDir, status, onChanged }: Props) {
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<string[] | null>(null);
  const [error, setError] = useState("");

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (exc) {
      setError(String(exc));
    } finally {
      setBusy(false);
    }
  };

  if (!status) return null;
  if (status.state === "restart_required") {
    return (
      <PanelSection title="설정 적용">
        <PanelSectionRow>
          <Notice tone="info" title="게임 재시작 필요">
            이 버전은 실시간 제어를 지원하지 않습니다. 변경 사항은 저장 후 게임을 다시 실행하면 적용됩니다.
          </Notice>
        </PanelSectionRow>
      </PanelSection>
    );
  }

  // Each of these is a different failure with a different fix, and the whole
  // point of reporting them separately is that "not connected" on its own tells
  // the user nothing about what to do next.
  const chain = status.attached ? null : !status.asi_available ? (
    <Notice tone="warn" title="이 빌드에 포함되지 않음">
      실시간 제어 모듈 없이 패키징된 플러그인입니다. 모든 설정에 게임 재시작이 필요합니다.
    </Notice>
  ) : !status.asi_installed ? (
    <Notice tone="info" title="이 게임에 설치되지 않음">
      아래에서 추가하면 다시 시작하지 않고 프레임 생성과 업스케일러를 변경할 수 있습니다.
    </Notice>
  ) : status.load_enabled === false ? (
    <Notice tone="warn" title="OptiScaler의 플러그인 로드가 꺼져 있습니다">
      <b>LoadAsiPlugins</b> 옵션이 OptiScaler.ini에서 꺼져 있습니다(기본값도 꺼짐). 설치되어 있어도 불러오지 않습니다. 아래의 <b>실시간 제어 추가</b> 버튼으로 활성화하세요.
    </Notice>
  ) : status.loaded_by_optiscaler === false ? (
    <Notice tone="warn" title="OptiScaler가 모듈을 불러오지 않았습니다">
      이번 실행에서 OptiScaler가 플러그인 폴더를 검색했지만 모듈을 불러오지 않았습니다. OptiScaler 옆의 <Mono>plugins/</Mono> 폴더에 파일이 있는지 확인하세요.
    </Notice>
  ) : null;

  const body = chain ? (
    chain
  ) : status.attached ? (
    <Notice tone="success" title="실행 중인 게임에 연결됨">
      {status.can_switch_upscaler
        ? "프레임 생성과 업스케일러 변경 사항이 즉시 적용됩니다."
        : "프레임 생성 변경 사항이 즉시 적용됩니다."}
      {status.can_switch_upscaler ? "" : ` ${upscalerBlockedReason(status)}`}
    </Notice>
  ) : status.state === "failed" ? (
    <Notice tone="warn" title="불러왔으나 연결 실패">
      {status.error || "메모리에서 OptiScaler 설정을 찾지 못했습니다."} 게임의 OptiScaler 빌드가 이 플러그인에 포함된 빌드와 다를 때 주로 발생합니다. 다시 시작하면 설정은 적용됩니다.
    </Notice>
  ) : (
    <Notice tone="info" title="설치됨, 게임 실행 대기 중">
      게임 시작 후 몇 초 내에 상태가 표시됩니다.
      {status.state !== "absent" ? ` 마지막 상태: ${status.state}.` : ""}
      {status.loaded_by_optiscaler ? " OptiScaler 로그에 모듈 로드 기록이 있습니다." : ""}
    </Notice>
  );

  return (
    <PanelSection title="게임 내 실시간 제어">
      <PanelSectionRow>{body}</PanelSectionRow>

      <Measurements status={status} />

      {/* The plugin derives its own folder from where OptiScaler loaded it. If
          that ever disagrees with the folder being managed, it is writing where
          nothing is reading — which is exactly how it failed silently before. */}
      {status.dir_matches === false ? (
        <PanelSectionRow>
          <Notice tone="warn" title="다른 폴더에서 상태 보고 중">
            게임 내 플러그인이 상태를 기록하는 위치: <Mono>{status.dir}</Mono>. 이 게임의 OptiScaler 폴더와 다릅니다. 아래에서 실시간 제어를 재설치하세요.
          </Notice>
        </PanelSectionRow>
      ) : null}

      {/* The plugin ships an ASI; each game holds its own copy of it, taken at
          set-up time. Updating the plugin does not update those, so a game can
          be attached and answering while missing everything added since — which
          reads as the new feature not existing rather than as an old plugin.
          The copy is deliberately not offered while the game is running: the
          DLL is mapped into it, and truncating a mapped file is how you take
          the game down with you. */}
      {status.asi_current === false ? (
        <PanelSectionRow>
          <Notice tone="warn" title="게임 내 플러그인이 오래된 버전입니다">
            이 게임의 실시간 제어 플러그인이 함께 제공된 버전보다 오래되었습니다. 기본 기능은 작동하지만 렌더링 프레임 수와 FSR 버전 목록 등 새 기능은 제공되지 않습니다.
            {status.attached
              ? " 게임을 종료한 뒤 여기서 실시간 제어를 재설치하세요."
              : " 아래에서 실시간 제어를 재설치하세요."}
          </Notice>
        </PanelSectionRow>
      ) : null}

      {status.asi_available && !status.attached ? (
        <PanelSectionRow>
          <ButtonItem
            layout="below"
            disabled={busy}
            onClick={() =>
              run(async () => {
                const result = await installLive(targetDir);
                await onChanged();
                if (!result.ok) setError(result.error || "설치를 완료하지 못했습니다");
              })
            }
          >
            {status.asi_installed ? "실시간 제어 재설치" : "실시간 제어 추가"}
          </ButtonItem>
        </PanelSectionRow>
      ) : null}

      {status.asi_installed ? (
        <PanelSectionRow>
          <ButtonItem
            layout="below"
            disabled={busy}
            onClick={() => run(async () => setLog((await getLiveLog(targetDir, 30)).lines))}
          >
            {log ? "진단 정보 새로고침" : "진단 정보 보기"}
          </ButtonItem>
        </PanelSectionRow>
      ) : null}

      {error ? (
        <PanelSectionRow>
          <Notice tone="error">{error}</Notice>
        </PanelSectionRow>
      ) : null}

      {log ? (
        <PanelSectionRow>
          <Field label="플러그인 로그" bottomSeparator="none">
            <div style={{ fontSize: "11px", opacity: 0.8, maxHeight: "160px", overflowY: "auto" }}>
              {log.length === 0 ? (
                <div>아직 로그가 없습니다. 게임을 처음 실행하면 기록됩니다.</div>
              ) : (
                log.map((line, index) => <div key={index}>{line}</div>)
              )}
            </div>
          </Field>
        </PanelSectionRow>
      ) : null}
    </PanelSection>
  );
}
