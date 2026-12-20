import { ConfirmModal, TextField, showModal } from "@decky/ui";
import { useState } from "react";
import { Btn, Icon, Row, Select, Toggle } from "./components";
import { lsfgIssue, models, type Model, type Renderer, type Settings, type Status } from "./commands";
import { backup, linked, usesDll, type Game } from "./steam";

const modelTargets: Record<Model, string> = {
  int8_lite: "스팀덱 추천 · 경량 모델",
  int8_rdna2: "RDNA 2 GPU용",
  int8: "RDNA 3 GPU용",
  fp8: "RDNA 4 GPU용",
  auto: "Proton과 DLL에 맡김",
};

export function Options({
  s,
  update,
  status,
  manage,
  setup,
}: {
  s: Settings;
  status: Status;
  update: (v: Partial<Settings>) => void;
  manage: () => void;
  setup: () => void;
}) {
  const [more, setMore] = useState(false);
  const managed = status.lsfgProfile === true;
  const prof = s.renderer === "lsfg",
    manual = s.renderer === "manual",
    ls = prof || manual;
  const needs = s.fsr && !s.builtin && status.state !== "installed";
  const issue = lsfgIssue(s.renderer, status);
  return (
    <>
      <div className="card main">
        <Toggle label="FSR 4.1.2" icon="mark" cls="title" checked={s.fsr} change={(fsr) => update({ fsr })} />
        {s.fsr && (
          <>
            {needs ? (
              status.state === "missing" ? (
                <Btn cls="primary" onClick={setup}>
                  <Icon name="get" />
                  DLL 설치 · 42.8 MiB 다운로드
                </Btn>
              ) : (
                <Btn cls="red" onClick={manage}>
                  DLL 상태 확인 <Icon name="right" />
                </Btn>
              )
            ) : (
              <div className="detail pos" style={{ margin: "0 0 5px 4px" }}>
                {s.builtin ? "Proton 기본 DLL 사용" : "✓ 공용 DLL 설치됨"}
              </div>
            )}
            <div className="rule" />
            <Select
              label="업스케일러 모델"
              value={s.model}
              options={models}
              descriptions={modelTargets}
              change={(v) => update({ model: v as Model })}
            />
            {(s.model === "fp8" || s.model === "int8") && (
              <div className="hint warntext">
                {s.model === "fp8" ? "FP8은 RDNA 4용입니다." : "INT8은 RDNA 3용입니다."} 스팀덱은 Lite 또는
                RDNA2를 권장합니다.
              </div>
            )}
            <Toggle label="버전 표시" checked={s.hud} change={(hud) => update({ hud })} />
            <div className="rule" />
            <Btn cls="line thin flat" onClick={() => setMore(!more)}>
              <span className="grow">고급 옵션{s.mlfg ? " · MLFG" : ""}</span>
              <Icon name={more ? "up" : "down"} size={14} />
            </Btn>
            {more && (
              <>
                <Toggle
                  label="Proton 기본 DLL"
                  checked={s.builtin}
                  change={(builtin) => update({ builtin })}
                />
                <div className="hint">
                  {s.builtin
                    ? "기본 버전을 사용합니다. 4.1.2 내장판에 권장합니다."
                    : "공용 DLL 경로를 직접 지정합니다."}
                </div>
                {s.model !== "auto" && (
                  <Toggle
                    label="FSR4_MODEL 별칭 사용"
                    checked={s.alias}
                    change={(alias) => update({ alias })}
                  />
                )}
                {s.renderer === "keep" && !managed ? (
                  <>
                    <Toggle label="AMD MLFG 요청" checked={s.mlfg} change={(mlfg) => update({ mlfg })} />
                    <div className="hint">게임과 GPU의 프레임 생성 지원이 필요합니다.</div>
                  </>
                ) : (
                  <div className="hint">다른 프레임 생성 도구를 사용 중일 때는 MLFG를 끕니다.</div>
                )}
              </>
            )}
          </>
        )}
      </div>
      <div className="card">
        <div className="h heading">
          <Icon name="spark" />
          <span className="grow">프레임 생성</span>
          {managed && <span className="tag">LSFG-VK 자동 적용</span>}
        </div>
        <Row cls="seg">
          {(["keep", "mako", "lsfg"] as Renderer[]).map((k, i) => (
            <Btn
              key={k}
              disabled={managed && k !== "keep"}
              cls={k === s.renderer || (k === "lsfg" && ls) ? "active" : "flat"}
              onClick={() => update({ renderer: k === "lsfg" && ls ? s.renderer : k })}
            >
              {["추가 안 함", "MAKO", "LSFG"][i]}
            </Btn>
          ))}
        </Row>
        {managed && (
          <div className="hint" role="status">
            Decky LSFG-VK 플러그인에서 이 게임에 자동 적용을 설정했습니다.
            {!status.lsfgLayer || status.lsfgDll === false
              ? " 관리 탭에서 LSFG-VK 설치 상태를 확인하세요."
              : " 변경하려면 해당 플러그인에서 자동 적용을 해제하세요."}
          </div>
        )}
        {s.renderer === "mako" && (
          <div className="hint">
            {status.mako
              ? "mako-run을 사용합니다. 배율과 화질은 MAKO에서 설정하세요."
              : "MAKO 플러그인에서 렌더러를 먼저 설치하세요."}
          </div>
        )}
        {ls && (
          <>
            <Toggle
              label="LSFG-VK 2.0 직접 설정"
              checked={manual}
              change={(on) => update({ renderer: on ? "manual" : "lsfg" })}
            />
            {prof ? (
              <div className={issue ? "hint warntext" : "hint"}>
                {issue?.message || "LSFG-VK 레이어와 DLL, 이 게임의 프로필을 확인했습니다."}
              </div>
            ) : (
              <>
                <div className="rule" />
                <Select
                  label="프레임 배율"
                  value={String(s.multiplier)}
                  options={{ 2: "2×", 3: "3×", 4: "4×", 5: "5×" }}
                  change={(v) => update({ multiplier: Number(v) })}
                />
                <Select
                  label="플로 스케일"
                  value={String(s.scale)}
                  options={Object.fromEntries([25, 50, 60, 70, 75, 80, 90, 100].map((n) => [n, n + "%"]))}
                  change={(v) => update({ scale: Number(v) })}
                />
                <Toggle
                  label="성능 모드"
                  checked={s.performance}
                  change={(performance) => update({ performance })}
                />
                <Toggle label="FP16 비활성화" checked={s.noFP16} change={(noFP16) => update({ noFP16 })} />
                <Toggle label="Gamescope WSI 끄기" checked={s.wsi} change={(wsi) => update({ wsi })} />
                <div className="hint">
                  래퍼와 게임 프로필 없이 사용합니다. LSFG-VK 2.0 레이어와 Lossless Scaling의 lsfg-vk 브랜치가
                  필요합니다.
                </div>
              </>
            )}
          </>
        )}
      </div>
    </>
  );
}

export function Games({
  historyPath,
  games,
  selected,
  choose,
  refresh,
}: {
  historyPath: string;
  games: Game[];
  selected?: Game;
  choose: (g?: Game) => void;
  refresh: () => void;
}) {
  const [search, query] = useState("");
  const [limit, page] = useState(15);
  const [filter, setFilter] = useState(historyPath ? 3 : 0);
  const visible = games.filter(
    (g) =>
      (filter === 3 ? usesDll(backup(g), historyPath) : !filter || (filter === 1 ? !!backup(g) : g.shortcut)) &&
      (g.name + " " + g.id).toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()),
  );
  return (
    <>
      <Row>
        <div className="heading grow">{filter === 3 ? "DLL 적용 기록 · " + visible.length : "설치된 게임 · " + games.length}</div>
        <Btn cls="mini" onClick={refresh}>
          <Icon name="refresh" size={14} />
          새로고침
        </Btn>
      </Row>
      {filter === 3 && <div className="hint">현재 계정에서 이 공용 DLL을 사용한 설치 게임만 표시합니다. 다른 계정과 삭제한 게임은 제외됩니다.</div>}
      <TextField
        value={search}
        placeholder="게임 이름 또는 App ID"
        bShowClearAction
        onChange={(e) => {
          query(e.target.value);
          page(15);
        }}
      />
      <Row cls="seg">
        {["전체", "백업 있음", "비 Steam"].map((v, i) => (
          <Btn
            key={i}
            cls={filter === i ? "active" : "flat"}
            onClick={() => {
              setFilter(i);
              page(15);
            }}
          >
            {v}
          </Btn>
        ))}
      </Row>
      <Btn cls="line" onClick={() => choose()}>
        <Icon name="copy" />
        <span className="grow">게임 선택 없이 조합</span>
        <Icon name="right" size={14} />
      </Btn>
      {visible.slice(0, limit).map((g) => (
        <Btn key={g.id} cls={"game " + (g.id === selected?.id ? "active" : "")} onClick={() => choose(g)}>
          <Icon name={g.id === selected?.id ? "check" : "pad"} />
          <span className="grow">
            <span className="gname">{g.name}</span>
            <span className="detail">
              {g.shortcut ? "비 Steam" : "Steam"} · {g.id}
              {backup(g) ? " · 백업 있음" : ""}
            </span>
          </span>
          {g.running && <span className="tag">실행 중</span>}
          <Icon name="right" size={13} />
        </Btn>
      ))}
      {!visible.length && (
        <div className="hint">
          {games.length ? "일치하는 게임이 없습니다." : "Steam 라이브러리를 연 뒤 새로고침해 주세요."}
        </div>
      )}
      {visible.length > limit && (
        <Btn onClick={() => page(limit + 15)}>더 보기 · {visible.length - limit}개 남음</Btn>
      )}
    </>
  );
}
const guideSteps = [
  "1. 공용 DLL을 설치하고 Steam에서 CachyOS Proton, DW-Proton 또는 GE-Proton을 선택하세요.",
  "GE-Proton은 11-16부터 FSR 4.1.2 INT8 Lite를 지원합니다. 11-18에는 오류가 있어 11-19를 권장합니다.",
  "2. 조합 탭에서 모델을 고르고 시작 옵션을 복사하거나 게임에 적용하세요.",
  "3. 게임에서 FSR을 켜고 재실행하세요. 버전 표시를 켜면 실제 플레이 화면에서 Lite는 FSR4L-i8로 표시됩니다.",
  "MAKO와 LSFG는 각각 별도 설치가 필요하며 한 번에 하나씩 사용합니다.",
  "오버레이는 FSR과 별개로 사용할 수 있습니다. Steam 기본 프리셋 사용을 끄고 L1과 R1으로 편집 항목을 이동하세요.",
];

function openGuide() {
  showModal(
    <ConfirmModal bAlertDialog strTitle="사용 방법" strOKButtonText="닫기">
      {guideSteps.map((step) => (
        <p key={step}>{step}</p>
      ))}
    </ConfirmModal>,
  );
}

export function Manage({
  status: st,
  setup,
  erase,
  refresh,
  checking,
  checked,
  games,
}: {
  status: Status;
  setup: () => void;
  erase: () => void;
  refresh: () => void;
  checking: boolean;
  checked: string;
  games: () => void;
}) {
  const installed = st.state === "installed",
    refs = linked(st.path);
  type Tool = [string, boolean | null, string?];
  function proton(label: string, pattern: RegExp): Tool {
    const names = st.protons.filter((name) => pattern.test(name));
    const versions = new Set(names.map((name) => st.protonVersions?.[name]).filter(Boolean));
    return [label, names.length > 0, [...versions].join(" · ")];
  }
  const nodes: Tool[] = [
    proton("CachyOS Proton", /cachyos/i),
    proton("DW-Proton", /dw[ _-]*proton/i),
    proton("GE-Proton", /^ge[ _-]*proton/i),
    ["MAKO · mako-run", st.mako],
    ["Decky LSFG 래퍼 · ~/.lsfg", st.lsfg],
    ["LSFG-VK · Vulkan 레이어", st.lsfgLayer],
    ["LSFG-VK · 설정된 DLL", st.lsfgDll ?? null],
  ];
  return (
    <>
      <div className="card main stack">
        <div className="h heading">
          <Icon name="box" />
          <span className="grow">FSR 4.1.2 DLL</span>
          <span className="tag">
            {installed ? "설치됨" : st.state === "missing" ? "미설치" : "확인 필요"}
          </span>
        </div>
        <div className="mono">{st.path}</div>
        <div className="muted">
          {installed
            ? "SHA-256 검증 완료 · 81.7 MiB"
            : st.state === "missing"
              ? "설치할 때 AMD 서버에서 42.8 MiB를 받아 검증합니다. 설치 후 크기는 81.7 MiB입니다."
              : st.message}
        </div>
        {refs.length > 0 && (
          <Btn cls="mini" onClick={games}>
            이 DLL을 사용한 게임 · {refs.length}개 <Icon name="right" size={14} />
          </Btn>
        )}
        {installed ? (
          <Btn cls="red" onClick={erase}>
            <Icon name="trash" />
            공용 DLL 삭제
          </Btn>
        ) : st.state === "missing" ? (
          <Btn cls="primary" onClick={setup}>
            <Icon name="get" />
            공용 DLL 설치
          </Btn>
        ) : null}
      </div>
      <div className="card">
        <div className="h heading">
          <span className="grow">
            설치 상태
            {checked && (
              <span className="detail" role="status">
                {checked}
              </span>
            )}
          </span>
          <Btn cls="mini flat" onClick={refresh} disabled={checking}>
            <Icon name="refresh" size={14} />
            {checking ? "확인 중…" : "새로고침"}
          </Btn>
        </div>
        <div className="rule" />
        {nodes.map(([name, yes, version]) => (
          <div key={name} className="info">
            <span className="grow">
              {name}
              {version && <span className="detail buildVersion">{version}</span>}
            </span>
            <span className={yes ? "pos" : ""}>{yes === null ? "확인 불가" : yes ? "감지됨" : "미감지"}</span>
          </div>
        ))}
        <div className="hint">기본 경로만 확인합니다. 게임별 호환 도구는 Steam 속성에서 선택하세요.</div>
      </div>
      <Btn cls="guide" onClick={openGuide}>
        <span className="grow">
          <span className="h heading">
            <span className="grow">사용 방법</span>
            <Icon name="right" size={15} />
          </span>
          {guideSteps.map((step) => (
            <span className="hint" key={step}>
              {step}
            </span>
          ))}
        </span>
      </Btn>
    </>
  );
}
