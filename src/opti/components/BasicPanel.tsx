import { ButtonItem, DropdownItem, PanelSection, PanelSectionRow, ToggleField } from "@decky/ui";
import { useEffect, useRef, useState } from "react";
import { switchUpscaler } from "../api";
import {
  FFX_FG_ID,
  FFX_UPSCALER_ID,
  fgPresets,
  MULTIPLIER_KEY,
  MULTIPLIER_SECTION,
  upscalerPresets,
  activeFgPreset,
  activeUpscalerPreset,
  disableFrameGenChanges,
  enableFrameGenChanges,
  enableFrameGenWith,
  ffxFgChanges,
  ffxUpscalerChanges,
  frameGenEnabled,
  isFfxBackend,
  isFsr4Version,
  liteLayout,
  needsForcedInt8,
  requestsLite,
  isFastLite,
  liteVariant,
  LITE_LABELS,
  runningBackend,
  supportsInt8Override,
  supportsMultiplier,
  usesFfxFrameGen,
  usesFfxUpscaler,
} from "../config/basic";
import { curatedLabel } from "../config/labels";
import { isNightlyConfig, optionFor } from "../config/tabs";
import { AUTO, effectiveValue, labelFor } from "../config/values";
import type { LiteMode, Preset } from "../config/basic";
import type {
  AutoPlan,
  ConfigValues,
  FfxUpscalerInfo,
  Fsr4Sdk,
  GpuInfo,
  LiveStatus,
  OptionChange,
  OptionMeta,
} from "../types";
import { Mono, Notice, Pill } from "./Common";

interface Props {
  values: ConfigValues;
  disabled?: boolean;
  gpu?: GpuInfo | null;
  live?: LiveStatus | null;
  /**
   * The FidelityFX upscaler library sitting next to the game, which is what
   * names the newest FSR version before a running game can be asked.
   */
  ffx?: FfxUpscalerInfo | null;
  /**
   * Where OptiScaler is installed. Supplying it turns on the upscaler switch,
   * which only belongs where the running game is being driven — the Quick
   * Access panel. The full page's Settings tab is for a game that is not
   * running, so it leaves this out and the control never appears there.
   */
  targetDir?: string;
  /** Trims descriptions and explanations for the ~310px Quick Access column. */
  compact?: boolean;
  /**
   * What the wiki says about this game. When there is a plan, the automatic
   * toggle appears; without one there is nothing to be automatic about and the
   * panel is exactly what it has always been.
   */
  plan?: AutoPlan | null;
  /** Whether the wiki is currently driving everything but the three choices. */
  auto?: boolean;
  onAutoChange?: (enabled: boolean) => void;
  onLiveChanged?: () => void;
  fsr4Build?: string | null;
  fsr4Sdk?: Fsr4Sdk | null;
  onApply: (changes: OptionChange[]) => void;
  /**
   * The Lite DLLs this game can switch to. Choosing another one replaces a file,
   * so it goes through `pick`, which asks first. Without this only the DLL that
   * is installed is listed.
   */
  lite?: { modes: LiteMode[]; pick: (mode: LiteMode) => void } | null;
}

const MULTIPLIER_ID = `${MULTIPLIER_SECTION}.${MULTIPLIER_KEY}`;

/**
 * One of the two FidelityFX version lists to offer, and where it came from.
 *
 * A running game is the authority for both: OptiScaler asks the FidelityFX SDK
 * what it can offer and that answer depends on the game's own runtime, so the
 * shipped INI's documented list is only a stand-in for when nothing is attached
 * to ask. OptiScaler's overlay names each entry "FSR " and the SDK's own
 * version string, and so does this.
 *
 * That stand-in is a snapshot of a *different* build. The reference ini this
 * plugin generates its schema from documents the versions the OptiScaler
 * release it came with provided — for the upscaler, "0 = FSR 4.0.2" — while the
 * library actually shipped here is 4.1.2, which is the version the game reports
 * and the overlay prints. So when the FidelityFX library next to the game can
 * be read, `newest` names entry 0 from the file rather than from the comment,
 * and only the older compatibility providers below it stay as documented.
 */
function ffxVersionOptions(
  reported: string[] | undefined,
  option: OptionMeta | undefined,
  newest?: string | null
) {
  if (reported && reported.length > 0) {
    return {
      fromGame: true,
      options: reported.map((name, index) => ({
        data: String(index),
        label: `FSR ${name}`,
        version: name,
      })),
    };
  }
  return {
    fromGame: false,
    options: (option?.options ?? []).map((value) => {
      const label =
        value === "0" && newest === null ? "버전 미확인 (0)" :
        value === "0" && newest ? `FSR ${newest}` : labelFor(option as OptionMeta, value);
      return { data: value, label, version: label.replace(/^FSR\s+/i, "") };
    }),
  };
}

/**
 * The FidelityFX library's version as OptiScaler would name it.
 *
 * The file carries four components ("4.1.2.2740"); the SDK reports three, and
 * three is what the overlay shows.
 */
function ffxVersionName(ffx: FfxUpscalerInfo | null | undefined): string | null {
  if (ffx?.present === false) return null;
  const parts = (ffx?.version ?? "").split(".").filter(Boolean);
  return parts.length >= 3 ? parts.slice(0, 3).join(".") : null;
}

interface Choice {
  data: string;
  label: string;
  /** The FidelityFX version this entry names, where the entry is one. */
  version?: string;
}

/**
 * A dropdown whose value is worked out from the ini and the running game rather
 * than remembered by the control.
 *
 * Steam's Dropdown shows the option whose `data` equals `selectedOption`. Given
 * a value that is in none of them it has nothing to show and keeps the label it
 * built last, which reads as the control ignoring the choice just made. Neither
 * source is guaranteed to name one of the choices on offer: an ini written from
 * the Advanced page or by a wiki plan can hold an upscaler or an FG pair no
 * preset covers, and the FFX FG list comes from the running game, which can
 * report fewer generators than the index the ini holds. So a value with no
 * option of its own is given one, named after itself — what the file says is
 * then readable here instead of being displayed as something it is not.
 *
 * The `key` is the same problem from the other end. Nothing here can see
 * whether Steam's control picked a new value up, so it is rebuilt whenever what
 * it should be displaying changes; the value is derived state, so there is
 * nothing in the control worth preserving across that.
 *
 * "What it should be displaying" is the label, not the value — and the label
 * can change while the value does not. Both FidelityFX lists start as the
 * shipped INI's snapshot and are replaced the moment the running game reports
 * its own, under an index that does not move: index 0 goes from "FSR 4.0.2",
 * which is what OptiScaler's reference ini documents, to "FSR 4.1.2", which is
 * what the game actually has. Re-keying on the value alone left the first name
 * on screen for ever. It showed up as the full page and the Quick Access panel
 * disagreeing about the same install — the panel mounts its controls only after
 * the config read resolves, by which time the first live poll has landed, so it
 * built the right label first time and the page never did.
 */
function ValueDropdown({
  options,
  selected,
  describe,
  onPick,
  fullWidth,
  revision = 0,
  ...rest
}: Readonly<{
  options: Choice[];
  selected: string;
  /** What to call a value the list does not offer. */
  describe: (value: string) => string;
  onPick: (value: string) => void;
  fullWidth?: boolean;
  /** Raised to show `selected` again after a choice that was not taken. */
  revision?: number;
  label: string;
  description?: string;
  disabled?: boolean;
  bottomSeparator?: "standard" | "none";
}>) {
  const known = options.some((choice) => choice.data === selected);
  const rgOptions = known ? options : [...options, { data: selected, label: describe(selected) }];
  const shown = `${revision}\u0000${selected}\u0000${rgOptions.map((choice) => choice.label).join("\u0000")}`;
  return (
    <DropdownItem
      key={shown}
      {...rest}
      layout={fullWidth ? "below" : "inline"}
      renderButtonValue={fullWidth ? value => (
        <span style={{ display: "block", whiteSpace: "normal", overflowWrap: "anywhere", lineHeight: 1.35 }}>
          {value}
        </span>
      ) : undefined}
      rgOptions={rgOptions}
      selectedOption={selected}
      onChange={(picked) => {
        const value = String(picked.data);
        if (!rest.disabled && options.some(choice => choice.data === value)) onPick(value);
      }}
    />
  );
}

/** The DX12 backend id a preset selects, or null for "leave the game alone". */
function backendCode(preset: Preset | undefined): string | null {
  const change = preset?.changes.find(
    (item) => item.section === "Upscalers" && item.key === "Dx12Upscaler"
  );
  const value = change?.value?.toLowerCase();
  return value && value !== "auto" ? value : null;
}

export function BasicPanel({
  values,
  disabled,
  gpu,
  live: status,
  ffx,
  targetDir,
  compact,
  plan,
  auto,
  onAutoChange,
  onLiveChanged,
  onApply,
  fsr4Build,
  fsr4Sdk,
  lite,
}: Readonly<Props>) {
  // Which upscaler the user just picked, if it is not the one the game is
  // running. Cleared once the game has taken it, so the switch is offered only
  // when there is something to switch to.
  // A previous ASI may have left measurements for another runtime in the folder.
  const live = status?.state === "restart_required" ? null : status;
  const busy = disabled;
  const [picked, setPicked] = useState<string | null>(null);
  const [methodChanged, setMethodChanged] = useState(false);
  const [showRules, setShowRules] = useState(false);
  const [ffxFgChanged, setFfxFgChanged] = useState(false);
  const [ffxUpscalerChanged, setFfxUpscalerChanged] = useState(false);
  const [unpicked, setUnpicked] = useState(0);
  const [switching, setSwitching] = useState(false);
  const [switchError, setSwitchError] = useState<string | null>(null);

  /** Explanatory text, dropped in the narrow Quick Access column. */
  const hint = (text: string | undefined) => (compact ? undefined : text);

  const fgOn = frameGenEnabled(values);
  const fgPreset = activeFgPreset(values);
  const fgChoices = fgPresets(values);
  const nightly = fsr4Sdk === "nightly" || fsr4Sdk === "nightly_other" || isNightlyConfig(values);
  const fastLite = !nightly && isFastLite(fsr4Build);
  const presets = upscalerPresets(values, nightly, fastLite);
  const matchedPreset = activeUpscalerPreset(values, presets);
  // What the ini actually holds, for the cases the presets do not cover. Basic
  // mode is a view of a file the Advanced page and the wiki plan also write, so
  // it has to be able to say "this is set to something I have no name for".
  const rawUpscaler = (values.Upscalers?.Dx12Upscaler ?? AUTO).toLowerCase();
  const rawFgInput = (values.FrameGen?.FGInput ?? AUTO).toLowerCase();
  const rawFgOutput = (values.FrameGen?.FGOutput ?? AUTO).toLowerCase();
  const multiplierOption = optionFor(MULTIPLIER_ID, values);
  const multiplierUsable = supportsMultiplier(values);

  // Automatic mode is only on offer when the wiki actually matched this game.
  const planned = plan?.available ? plan : null;
  const automatic = Boolean(planned) && Boolean(auto);
  const plannedFg = planned?.framegen ?? null;
  // A wiki entry that reports no working frame-generation input is a statement
  // worth honouring: the toggle is left visible so the reason can be read, but
  // turning it on would only produce FG that never engages.
  // A game that already has FG enabled must still allow turning it off.
  const fgUnavailable = automatic && plannedFg?.input === "nofg" && !fgOn;

  // The faster Lite builds are made from the 4.1.1 DLL and keep its version number.
  const ffxName = ffxVersionName(ffx);
  const installedFsr = fastLite && ffxName ? "4.1.2" : ffxName;
  // A matching version string alone cannot identify the Lite files.
  const liteAvailable = (fsr4Build === "bundled" || fastLite) && (nightly ? fsr4Sdk === "nightly" : fsr4Sdk === "standard" || fsr4Sdk === "onimusha") &&
    ffx?.present !== false && (!installedFsr || installedFsr === "4.1.2");
  const liteRequested = requestsLite(values, fastLite ? "1" : "3");
  const int8Selected = liteAvailable && matchedPreset?.id === "fsr4-int8" && liteLayout(values) === fsr4Sdk;
  const upscalerPreset = matchedPreset?.id === "fsr4-int8" && !int8Selected ? undefined : matchedPreset;
  const int8Route = needsForcedInt8(gpu) && supportsInt8Override(ffx);
  // A delayed GPU probe must not reset an explicit Lite override.
  const keepInt8 = nightly || int8Route || ((!gpu?.fsr4 || gpu.fsr4 === "unknown") &&
    values.FSR?.Fsr4ForceEnableInt8 === "3");
  const offerLite = liteAvailable && (!gpu?.vendor || gpu.vendor === "amd");
  const upscalerChoices = presets.filter(
    (preset) =>
      (preset.id !== "dlss" ||
        upscalerPreset?.id === "dlss" ||
        !gpu?.vendor ||
        gpu.vendor === "nvidia") &&
      (preset.id !== "fsr4-int8" || offerLite || int8Selected)
  );

  // One preset selects whichever Lite DLL is installed. The others need a
  // different file, so they are listed beside it under names of their own.
  const liteMode: LiteMode = nightly ? "stock" : liteVariant(fsr4Build) ?? "stock";
  const upscalerOptions = upscalerChoices.flatMap((preset) => {
    const installedLite = { data: preset.id, label: LITE_LABELS[liteMode] };
    if (preset.id !== "fsr4-int8" || (!lite && liteMode === "stock")) return [{ data: preset.id, label: preset.label }];
    if (!lite) return [installedLite];
    return (["stock", "exact", "lossy"] as const).flatMap((mode) =>
      mode === liteMode ? [installedLite]
        : lite.modes.includes(mode) ? [{ data: `lite:${mode}`, label: LITE_LABELS[mode] }] : []);
  });

  // The FFX frame generator, which only the FSR FG output runs. When the game
  // is attached its own reported list wins; otherwise the shipped INI's.
  const ffxOption = optionFor(FFX_FG_ID, values);
  const ffxChoices = ffxVersionOptions(live?.ffx_fg_versions, ffxOption);
  // A game that reports a generator list has OptiScaler's FidelityFX FG built
  // for it, which is a firmer answer than the ini can give — FGOutput "auto"
  // resolves at runtime and the file cannot say which way it went. Either is
  // reason enough to show the control.
  const ffxUsable = usesFfxFrameGen(values) || ffxChoices.fromGame;
  // Nothing to pick when the runtime offers one generator, but which one the
  // game got is still worth seeing, so the control stays and goes quiet
  // instead of disappearing — it used to vanish on exactly those games.
  const ffxFixed = ffxChoices.options.length < 2;
  const ffxSelected = ffxOption ? effectiveValue(values, ffxOption) : "0";
  // Attached, the user has moved it, and there is no way to act on it: the
  // in-game plugin did not find State's two FG change flags, so this was an ini
  // write only. Only worth saying once it has actually been asked for.
  const ffxNotLive = ffxFgChanged && Boolean(live?.attached) && !live?.can_change_fg;

  // Which version of FSR the FidelityFX backend runs — the overlay's "FFX
  // Upscaler" combo, and the only place the exact version is written down.
  const ffxUpsOption = optionFor(FFX_UPSCALER_ID, values);
  const ffxUpsChoices = ffxVersionOptions(
    live?.ffx_upscaler_versions, ffxUpsOption, installedFsr);
  const ffxUpsSelected = ffxUpsOption ? effectiveValue(values, ffxUpsOption) : "0";
  const ffxUpsFixed = ffxUpsChoices.options.length < 2;
  const ffxUpsNeedsInt8 = ffxUpscalerChanged && int8Route && !int8Selected && offerLite &&
    isFsr4Version(ffxUpsChoices.options.find(choice => choice.data === ffxUpsSelected)?.version);

  const liveFg = typeof live?.fg_enabled === "boolean" ? live.fg_enabled : null;
  // The same order the live tiles read it in — a DX11 game reports its backend
  // under dx11 and nowhere else, and leaving that out made the switch compare
  // the pick against nothing at all.
  const liveBackend = runningBackend(live);
  // Only the FidelityFX backend has versions to choose between. The ini answers
  // for a game that is not running; a game that *is* running has already picked
  // one, which settles it for the "auto" the ini can only leave open.
  const ffxUpsUsable = live?.attached ? isFfxBackend(liveBackend) : usesFfxUpscaler(values);
  // Attached, the user has moved it, and there was nothing to act on: no
  // upscaler is registered yet, so this was an ini write only.
  const ffxUpsNotLive =
    ffxUpscalerChanged && Boolean(live?.attached) && !live?.can_change_ffx_upscaler;
  // A failed write or an edit elsewhere takes the choice back out of the file.
  const wanted = picked === matchedPreset?.id ? backendCode(matchedPreset) : null;
  // The backend switch is live; the INT8 override is not, and it is read where
  // the upscaler is created. Offering the switch under that preset would move
  // the backend now and leave the thing the user actually asked for waiting for
  // a restart, so that preset says so and this stays out of it.
  const int8RestartOnly = liteRequested;
  // Nothing to apply once the game is already on it, or if the choice cannot be
  // pushed at all — the plugin has to be attached with an upscaler registered.
  const canSwitchNow =
    Boolean(targetDir) &&
    Boolean(wanted) &&
    wanted !== liveBackend &&
    Boolean(live?.attached) &&
    Boolean(live?.can_switch_upscaler) &&
    !int8RestartOnly;
  // Attached, a different upscaler picked, and still no switch on offer. The
  // one thing that causes this is a game that has not built an upscaler yet, so
  // say so rather than leaving the button mysteriously absent.
  const switchNotReady =
    Boolean(targetDir) &&
    Boolean(wanted) &&
    wanted !== liveBackend &&
    Boolean(live?.attached) &&
    !live?.can_switch_upscaler &&
    !int8RestartOnly;

  // A reply may come after the panel was closed or moved on to another game.
  const request = useRef<object | null>(null);
  useEffect(() => () => {
    request.current = null;
    setPicked(null);
    setSwitching(false);
    setSwitchError(null);
  }, [targetDir]);

  const applyUpscalerNow = async () => {
    if (!targetDir || !wanted || request.current) return;
    const current = request.current = {};
    setSwitching(true);
    setSwitchError(null);
    try {
      const result = await switchUpscaler(targetDir, wanted);
      if (request.current !== current) return;
      if (result.ok) setPicked(null);
      else setSwitchError(result.error ?? "업스케일러를 전환하지 못했습니다");
      onLiveChanged?.();
    } catch (error_) {
      if (request.current === current) setSwitchError(String(error_));
    } finally {
      if (request.current === current) {
        request.current = null;
        setSwitching(false);
      }
    }
  };

  const turnFrameGenOn = () =>
    onApply(
      automatic && plannedFg && plannedFg.input !== "nofg"
        ? enableFrameGenWith(plannedFg.input, plannedFg.output, isNightlyConfig(values))
        : enableFrameGenChanges(values)
    );

  /**
   * The one control here the running game cannot take.
   *
   * FG Input and FG Output are read when the swapchain is built, so this is a
   * restart either way — which is why in the Quick Access panel it is moved out
   * of the frame-generation section and put last, behind everything that does
   * apply now. Over a running game the controls that change what is on screen
   * are the ones worth reaching first, and a control that cannot act yet is not
   * one of them.
   */
  const methodControls = (
    <>
      {/* The method is offered in automatic mode too. The wiki's pair is the
          better *starting* answer — it is what the game can actually feed —
          but which generator to run is as much the user's call as the
          upscaler is, so it is a recommendation printed under the control
          rather than the control's replacement. */}
      <PanelSectionRow>
        <ValueDropdown
          label="생성 방식"
          // Custom input/output pairs can exceed Steam's inline value column,
          // even when frame generation is off and the menu cannot be opened.
          fullWidth={compact || !fgPreset}
          description={hint(fgPreset?.description ?? "사용할 프레임 생성 방식을 선택하세요.")}
          disabled={busy || !fgOn}
          bottomSeparator={automatic && plannedFg ? "none" : "standard"}
          options={fgChoices.map((preset) => ({ data: preset.id, label: preset.label }))}
          // A wiki plan writes the pair the entry names, which is a stronger
          // statement than any preset and need not be one of them.
          selected={fgPreset?.id ?? `${rawFgInput} \u2192 ${rawFgOutput}`}
          describe={() =>
            `${curatedLabel("FrameGen.FGInput", rawFgInput) ?? rawFgInput} \u2192 ` +
            `${curatedLabel("FrameGen.FGOutput", rawFgOutput) ?? rawFgOutput}`
          }
          onPick={(id) => {
            const preset = fgChoices.find((p) => p.id === id);
            if (!preset) return;
            setMethodChanged(true);
            onApply(preset.changes);
          }}
        />
      </PanelSectionRow>

      {automatic && plannedFg ? (
        <PanelSectionRow>
          <div style={{ padding: "0 0 8px", fontSize: "12px", opacity: 0.85 }}>
            위키 권장 방식:{" "}
            <strong>
              {plannedFg.input === "nofg"
                ? "프레임 생성 사용 안 함"
                : `${plannedFg.input_label} → ${plannedFg.output_label}`}
            </strong>
            
          </div>
        </PanelSectionRow>
      ) : null}
      {/* The FG input and output are read when the swapchain is created, so
          unlike the frame-generation toggle this one genuinely cannot apply
          now — OptiScaler's own overlay says the same when they change. */}
      {methodChanged && live?.attached ? (
        <PanelSectionRow>
          <Notice tone="warn" title="적용하려면 게임을 다시 시작하세요">
            프레임 생성 방식은 게임 시작 시 결정됩니다.
          </Notice>
        </PanelSectionRow>
      ) : null}
    </>
  );

  return (
    <>
      <PanelSection title="업스케일러">
        <PanelSectionRow>
          <ValueDropdown
            label="업스케일러 강제 지정"
            description={hint(
              liteRequested && fsr4Sdk === "nightly_other" ? "다른 SDK 버전" : liteRequested && !liteAvailable
                ? "내장 DX12 로더와 업스케일러를 함께 확인할 수 없습니다."
                : upscalerPreset?.description ?? "게임이 요청하는 업스케일러를 선택한 것으로 대체합니다."
            )}
            disabled={busy}
            bottomSeparator="standard"
            options={upscalerOptions}
            revision={unpicked}
            // The Advanced page can set a backend no preset covers — fsr21, or
            // one of the dx11on12 variants. Showing "Auto" for those said the
            // opposite of what the file holds.
            selected={upscalerPreset?.id ?? (isFfxBackend(rawUpscaler) ? "manual-fsr31" : rawUpscaler)}
            describe={(code) => code === "manual-fsr31" ? "FSR 3.X/4 · 직접 설정" : curatedLabel("Upscalers.Dx12Upscaler", code) ?? code}
            onPick={(id) => {
              if (id.startsWith("lite:")) {
                // Nothing has changed until the question is answered and the
                // file is in place, so go on showing what is installed.
                setUnpicked((count) => count + 1);
                lite?.pick(id.slice(5) as LiteMode);
                return;
              }
              const preset = upscalerChoices.find((p) => p.id === id);
              if (!preset) return;
              setPicked(preset.id);
              setSwitchError(null);
              onApply(preset.changes);
            }}
          />
        </PanelSectionRow>

        {/* The second half of the same question. "fsr31" is every FSR from
            2.3.4 to 4.1.2 and OptiScaler names it "FSR 3.X/4" for exactly that
            reason; which one it actually runs is this index, which the overlay
            asks for separately under "FFX Settings" as its "FFX Upscaler"
            combo. It sits directly under the backend it qualifies, and only
            when that backend is the FidelityFX one — nothing else reads it. */}
        {ffxUpsUsable && ffxUpsChoices.options.length > 0 ? (
          <PanelSectionRow>
            <ValueDropdown
              label="FSR 버전"
              description={hint(
                ffxUpsFixed
                  ? "이 게임의 FidelityFX 런타임이 제공하는 유일한 FSR 버전입니다."
                  : ffxUpsChoices.fromGame
                    ? "이 게임의 FidelityFX 런타임이 보고한 FSR 버전 목록입니다."
                    : "FidelityFX 백엔드에서 사용할 FSR 버전입니다."
              )}
              disabled={busy || ffxUpsFixed}
              bottomSeparator={ffxUpsNotLive ? "none" : "standard"}
              options={ffxUpsChoices.options}
              selected={ffxUpsSelected}
              // The ini can hold an index this game's runtime does not offer —
              // it was set for another game, or written from the list a
              // different FidelityFX build reported.
              describe={(index) => `버전 ${index} (이 게임에서 제공하지 않음)`}
              onPick={(index) => {
                setFfxUpscalerChanged(true);
                onApply(
                  ffxUpscalerChanges(
                    index,
                    ffxUpsChoices.options.find((choice) => choice.data === index)?.version,
                    keepInt8
                  )
                );
              }}
            />
          </PanelSectionRow>
        ) : null}

        {/* Attached, but nothing to rebuild: the game has not built an upscaler
            yet, so this was recorded and no more. Said plainly rather than left
            to look as though the version changed. */}
        {ffxUpsNotLive ? (
          <PanelSectionRow>
            <Notice tone="info">
              저장했습니다. 게임에서 업스케일링을 시작하면 선택한 버전이 적용됩니다.
            </Notice>
          </PanelSectionRow>
        ) : null}

        {/* Immediately below the dropdown it belongs to, and only once a
            different upscaler has been picked: OptiScaler rebuilds the feature
            when this runs, which costs a frame, so it is not something to offer
            for its own sake. */}
        {canSwitchNow ? (
          <PanelSectionRow>
            <ButtonItem
              layout="below"
              disabled={switching}
              onClick={() => void applyUpscalerNow()}
            >
              {switching ? "전환 중…" : "다시 시작하지 않고 지금 전환"}
            </ButtonItem>
          </PanelSectionRow>
        ) : null}

        {switchNotReady ? (
          <PanelSectionRow>
            <Notice tone="info">
              {live?.backend_entries === 0
                ? "저장했습니다. 게임이 아직 업스케일링을 시작하지 않았습니다. 업스케일링을 시작하면 적용됩니다."
                : "저장했습니다. 게임을 다시 시작하면 적용됩니다."}
            </Notice>
          </PanelSectionRow>
        ) : null}

        {switchError ? (
          <PanelSectionRow>
            <Notice tone="error">{switchError}</Notice>
          </PanelSectionRow>
        ) : null}

        {fsr4Sdk === "nightly_other" ? (
          <PanelSectionRow>
            <Notice title="다른 SDK 버전">설치한 v10의 SDK가 정상입니다. 이 SDK에서는 4.1.2 INT8 Lite 프리셋을 지원하지 않습니다.</Notice>
          </PanelSectionRow>
        ) : !liteAvailable && (liteRequested || needsForcedInt8(gpu)) ? (
          <PanelSectionRow>
            <Notice tone="warn" title="FSR 4.1.2 DLL 확인 필요">
              {installedFsr && installedFsr !== "4.1.2" ? "설치된 버전은 " + installedFsr + "입니다. " : "내장 DX12 로더 또는 업스케일러를 확인하지 못했습니다. "}
              {nightly ? "게임을 종료한 뒤 v10을 다시 설치하세요." : "게임 종료 후 수동 설치에서 기본 업스케일러를 복원하거나 OptiScaler를 다시 설치하세요."}
            </Notice>
          </PanelSectionRow>
        ) : int8Selected ? (
          <PanelSectionRow>
            <Notice tone="info" title="다음 실행 시 FSR 4 Lite 적용">
              {compact ? "FSR 4.1.2 INT8 Lite · 실제 적용 버전은 로그에서 확인하세요." : "FSR 4.1.2 INT8 Lite를 요청합니다. 게임에 따라 FSR 3으로 대체될 수 있으니 로그나 워터마크에서 확인하세요."}
            </Notice>
          </PanelSectionRow>
        ) : liteRequested && offerLite ? (
          <PanelSectionRow>
            <Notice tone="info" title="직접 설정 사용 중">
              API별 설정이나 DLL 경로가 기본값과 다릅니다. 기본값을 쓰려면 FSR 4.1.2 INT8 Lite를 다시 선택하세요.
            </Notice>
          </PanelSectionRow>
        ) : ffxUpsNeedsInt8 ? (
          <PanelSectionRow>
            <Notice tone="info" title="Steam Deck에서 FSR 4 사용">
              INT8 Lite 모델을 강제로 사용하려면 ‘FSR 4.1.2 INT8 Lite’를 선택하세요.
            </Notice>
          </PanelSectionRow>
        ) : null}
      </PanelSection>

      <PanelSection title="프레임 생성">
        <PanelSectionRow>
          <ToggleField
            label="프레임 생성"
            description={hint(
              fgUnavailable
                ? "위키에 따르면 이 게임에서 작동하는 프레임 생성 입력이 없습니다."
                : "렌더링된 프레임 사이에 생성된 프레임을 삽입합니다."
            )}
            checked={fgOn}
            disabled={busy || fgUnavailable}
            bottomSeparator={liveFg === null ? "standard" : "none"}
            onChange={(checked) => {
              if (busy || fgUnavailable) return;
              if (checked) turnFrameGenOn();
              else onApply(disableFrameGenChanges());
            }}
          />
        </PanelSectionRow>

        {/* Directly under the toggle, so flipping it and seeing the game agree
            is one glance rather than a scroll. */}
        {liveFg !== null ? (
          <PanelSectionRow>
            <div style={{ padding: "0 0 6px", fontSize: "12px", opacity: 0.85 }}>
              게임 내 상태:{" "}
              {liveFg ? <Pill color="#2f6b3f">켜짐</Pill> : <Pill color="#6b2f2f">꺼짐</Pill>}
              {typeof live?.fps === "number" && live.fps > 0 ? (
                <span style={{ opacity: 0.75 }}>{live.fps.toFixed(0)} fps</span>
              ) : null}
            </div>
          </PanelSectionRow>
        ) : null}

        {compact ? null : methodControls}

        {/* Which FidelityFX frame generator the FSR FG output runs — the
            overlay's "FFX FG" combo and its "Change FG" button. Unlike the
            method above it this one really does change mid-game: OptiScaler
            rebuilds the FG context when both of its change flags are raised,
            which is what the in-game plugin does alongside the write. */}
        {ffxUsable && ffxChoices.options.length > 0 ? (
          <PanelSectionRow>
            <ValueDropdown
              label="FFX 프레임 생성 버전"
              description={hint(
                ffxFixed
                  ? "이 게임의 FidelityFX 런타임이 제공하는 유일한 프레임 생성기입니다."
                  : ffxChoices.fromGame
                    ? "이 게임의 FidelityFX 런타임이 보고한 프레임 생성기 목록입니다."
                    : "FSR FG 출력에서 사용할 FidelityFX 프레임 생성기를 선택합니다."
              )}
              disabled={busy || !fgOn || ffxFixed}
              bottomSeparator={ffxNotLive ? "none" : "standard"}
              options={ffxChoices.options}
              selected={ffxSelected}
              // The ini can hold an index this game's runtime does not offer —
              // it was set for another game, or by an older release with a
              // different list.
              describe={(index) => `생성기 ${index} (이 게임에서 제공하지 않음)`}
              onPick={(index) => {
                setFfxFgChanged(true);
                onApply(ffxFgChanges(index));
              }}
            />
          </PanelSectionRow>
        ) : null}

        {/* Attached, but the in-game plugin could not find the two flags that
            make OptiScaler rebuild — so this one is recorded and nothing more.
            Said plainly rather than left to look like it worked. */}
        {ffxNotLive ? (
          <PanelSectionRow>
            <Notice tone="info">
              저장했습니다. 이 게임의 프레임 생성기를 여기서 다시 만들 수 없어 게임을 다시 시작할 때 적용됩니다.
            </Notice>
          </PanelSectionRow>
        ) : null}

        {multiplierOption ? (
          <PanelSectionRow>
            <ValueDropdown
              label="프레임 배율"
              description={
                multiplierUsable
                  ? hint("렌더링된 프레임 하나당 표시할 프레임 수입니다.")
                  : "2배를 초과하는 배율은 XeSS 프레임 생성에서만 지원합니다."
              }
              disabled={busy || !fgOn || !multiplierUsable}
              bottomSeparator="standard"
              options={(multiplierOption.options ?? []).map((value) => ({
                data: value,
                label: labelFor(multiplierOption, value),
              }))}
              selected={effectiveValue(values, multiplierOption)}
              describe={(value) => labelFor(multiplierOption, value)}
              onPick={(value) =>
                onApply([
                  { section: MULTIPLIER_SECTION, key: MULTIPLIER_KEY, value },
                ])
              }
            />
          </PanelSectionRow>
        ) : null}

        {/* Only when there is something to say. The panel used to explain the
            restart path and OptiScaler's own hotkey here whether or not either
            was relevant, which is noise on a page for a game that is not even
            running. */}
        {!compact && live?.attached ? (
          <PanelSectionRow>
            <Notice tone="success" title="실시간 제어 연결됨">
              여기서 프레임 생성을 변경하면 다시 시작하거나 오버레이를 열지 않아도 즉시 적용됩니다.
            </Notice>
          </PanelSectionRow>
        ) : null}
      </PanelSection>

      {planned && onAutoChange ? (
        <PanelSection title="게임별 설정">
          <PanelSectionRow>
            <ToggleField
              label="자동 설정"
              description={hint(automatic
                ? `‘${planned.game}’ 위키 설정 사용 중 · 꺼도 현재 값은 유지됩니다.`
                : "위키의 권장 설정을 적용합니다. 프레임 생성 방식이 변경될 수 있습니다.")}
              checked={automatic}
              disabled={busy}
              bottomSeparator="standard"
              onChange={onAutoChange}
            />
          </PanelSectionRow>
          {automatic && !compact && planned.settings.length > 0 ? (
            <>
              <PanelSectionRow>
                <ButtonItem layout="below" onClick={() => setShowRules(current => !current)}>
                  {showRules ? "위키 권장값 접기" : `위키 권장값 ${planned.settings.length}개 보기`}
                </ButtonItem>
              </PanelSectionRow>
              {showRules ? (
                <PanelSectionRow>
                  <Notice>
                    {planned.settings.map(item => (
                      <div key={`${item.section}.${item.key}`} style={{ overflowWrap: "anywhere" }}>
                        <Mono>{item.section}.{item.key}={item.value}</Mono>
                      </div>
                    ))}
                  </Notice>
                </PanelSectionRow>
              ) : null}
            </>
          ) : null}
        </PanelSection>
      ) : null}

      {/* Last, and only in the Quick Access panel: everything above it takes
          effect in the running game, and this does not. */}
      {compact ? (
        <PanelSection title="게임 재시작 필요">{methodControls}</PanelSection>
      ) : null}
    </>
  );
}
