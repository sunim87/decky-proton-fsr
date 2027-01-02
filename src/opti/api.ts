import { callable } from "@decky/api";
import { readWithin } from "../readDeadline";
import { changesFiles } from "./fsr4Events";
import type {
  AutoPlanResult,
  CompatibilityCatalog,
  CompatibilityDetail,
  ConfigPreview,
  ConfigResult,
  Fsr4Source,
  Fsr4Status,
  Fsr4Game,
  Fsr4Updates,
  GpuInfo,
  Game,
  GameDetail,
  Library,
  LiveStatus,
  OptipatcherStatus,
  ReframeworkStatus,
  MonitorReport,
  OptionChange,
  PayloadStatus,
  Recommendation,
  VerifyResult,
  WikiSearchResult,
  WikiStatus,
  WriteConfigResult,
} from "./types";

export interface BrowseResult {
  path: string | null;
  parent: string | null;
  entries: { path: string; name: string }[];
}

export interface ActionResult {
  ok: boolean;
  error?: string;
  [key: string]: unknown;
}

export interface QualitySlot {
  slot: "A" | "B";
  saved: boolean;
  label?: string;
  partial?: boolean;
  changes: { id: string; before: string; after: string }[];
}

export interface QualityDifference {
  id: string;
  a: string | null;
  b: string | null;
  current: string;
}

export const configProfiles = callable<
  [targetDir: string, gamePath: string, name: string, action: "list" | "save" | "restore" | "rename" | "delete",
   slot?: QualitySlot["slot"], revision?: string, label?: string],
  { ok: boolean; error?: string; count: number; revision?: string; slots?: QualitySlot[];
    comparison?: QualityDifference[] }
>("config_profiles");

export const getStatus = callable<[], PayloadStatus>("opti_get_status");
export const preparePayload = callable<[force?: boolean], ActionResult>("prepare_payload");

export const listLibraries = callable<[], Library[]>("list_libraries");
export const addCustomLibrary = callable<[path: string, name?: string], ActionResult>(
  "add_custom_library"
);
export const removeCustomLibrary = callable<[path: string], ActionResult>(
  "remove_custom_library"
);

export const listGames = callable<[libraryPath: string, source: string], Game[]>("list_games");
const readGame = callable<[gamePath: string, name?: string], GameDetail>("get_game");
export const getGame = (...args: Parameters<typeof readGame>) => readWithin(readGame(...args), 8000, "OptiScaler");
/* `shortcut` carries what the Steam client said about a non-Steam entry, which
   is the only place a shortcut's install folder can come from. Call it through
   `resolveGame` in shortcuts.ts rather than directly. */
const readRunningGame = callable<
  [appid: string, shortcut?: { exe?: string; start_dir?: string; name?: string }],
  { found: boolean; appid?: string; source?: "steam" | "shortcut"; name?: string; path?: string; detail?: GameDetail }
>("find_running_game");
export const findRunningGame = (...args: Parameters<typeof readRunningGame>) =>
  readWithin(readRunningGame(...args), 8000, "OptiScaler");
export const getFsr4Info = callable<
  [targetDir: string],
  { status: Fsr4Status; sources: Fsr4Source[]; gpu: GpuInfo }
>("get_fsr4_info");
export const importFsr4Files = callable<
  [targetDir: string, sourceDir: string, expected?: { revision?: string; sdk_revision?: string; files: string[] }],
  ActionResult & { imported?: string[] }
>("import_fsr4_files");
/** Download a pinned FSR 4 upscaler build and put it in the game folder. */
export const setFsr4Build = changesFiles(callable<
  [targetDir: string, buildId: string, revision?: string, keepSettings?: boolean], ActionResult
>("set_fsr4_build"));
/** Local knowledge only; this never uses the network. */
export const fsr4UpdateStatus = callable<[], Fsr4Updates>("fsr4_update_status");
/** Without `manual` the backend asks GitHub at most once a day, and only for people who use these builds. */
export const checkFsr4Updates = callable<[manual?: boolean], Fsr4Updates>("check_fsr4_updates");
export const setFsr4Updates = callable<
  [action: "on" | "off" | "skip" | "later" | "resume", release?: string], Fsr4Updates
>("set_fsr4_updates");
/** Download only. Games keep their DLL until each one is updated by hand. */
export const downloadFsr4Update = callable<[release: string], Fsr4Updates>("download_fsr4_update");
export const fsr4Games = callable<[], { ok: boolean; error?: string; games: Fsr4Game[] }>("fsr4_games");
/** Put the build that ships inside the OptiScaler release back. */
export const restoreFsr4Build = changesFiles(callable<[targetDir: string, revision?: string], ActionResult>("restore_fsr4_build"));

/**
 * Keep this game's Steam launch options as they were before the install, so
 * removing OptiScaler can put them back. Written once per install.
 */
export const recordLaunchOptions = callable<
  [targetDir: string, options: string | null, appid?: string | null, expected?: {filename: string; revision?: string}],
  ActionResult & { recorded: boolean; value: string; written: boolean }
>("record_launch_options");

/**
 * What Steam passes a game, read out of its own config file. The fallback for
 * client builds with no `GetAppLaunchOptions`, where nothing else can tell.
 */
export const getLaunchOptions = callable<
  [appid: string],
  { found: boolean; value: string; source: string | null }
>("get_launch_options");

/** Small UI answers the user asked to be remembered, e.g. launch options. */
export const getPref = callable<[key: string, fallback?: unknown], { key: string; value: unknown; error?: string }>(
  "get_pref"
);
export const setPref = callable<[key: string, value: unknown], ActionResult>("set_pref");

export const getRecommendation = callable<
  [name: string, extraNames?: string[], force?: boolean, gamePath?: string],
  Recommendation
>("get_recommendation");
export const compatibilityCatalog = callable<[], CompatibilityCatalog>("compatibility_catalog");
export const compatibilityDetail = callable<[name: string, revision: string], CompatibilityDetail>(
  "compatibility_detail"
);
export const searchWiki = callable<
  [query: string, limit?: number],
  { results: WikiSearchResult[]; match_count?: number; entry_count: number; meta: { error: string | null } }
>("search_wiki");
export const setWikiEntry = callable<[gamePath: string, entryName: string], ActionResult>(
  "set_wiki_entry"
);
export const verifyInstall = callable<[targetDir: string], VerifyResult>("verify_install");
export const refreshWiki = callable<
  [],
  { count: number; meta: { source: string; fetched_at: number | null; error: string | null } }
>("refresh_wiki");

/** Whether the compatibility list is reachable at all, and what failed if not. */
export const getWikiStatus = callable<[force?: boolean], WikiStatus>("wiki_status");

export const getAutoPlan = callable<
  [name: string, extraNames?: string[], force?: boolean, gamePath?: string],
  AutoPlanResult
>("get_auto_plan");
export const setAutoMode = callable<[gamePath: string, enabled: boolean], ActionResult>(
  "set_auto_mode"
);
export type OptiRelease = "stable" | "nightly";
export type ReleaseBackup = { name: string; size: number; revision: string; version: string; previous?: boolean };
export type ReleaseStatus = ActionResult & {
  revision?: string;
  setup_revision?: string;
  backups?: ReleaseBackup[];
  previous_owned?: boolean;
  previous_blocked?: boolean;
  active_job?: string;
  active_target?: string;
  busy?: boolean;
  partial?: { version: string; received: number; total: number; revision: string };
  other_partial?: { target: string; version: string; received: number; total: number; revision: string };
  free_bytes?: number;
  cache_free_bytes?: number;
  latest?: string;
  download_bytes?: number;
  update_available?: boolean;
  installed?: string | null;
  has_install?: boolean;
  sdk?: string;
};
export type DownloadStatus = ActionResult & {
  stage: "idle" | "checking" | "downloading" | "verifying" | "extracting" | "installing" | "done" | "cancelled" | "error";
  received: number;
  total: number;
  speed: number;
  resumed?: number;
  version?: string;
};
export const optiReleaseStatus = callable<[target: string, gamePath: string, check: boolean, owner: string, folders?: string[]], ReleaseStatus>("opti_release_status");
export const discardPartial = callable<[target: string, gamePath: string, revision: string, owner: string], ActionResult>("opti_discard_partial");
export const deleteReleaseBackup = callable<[target: string, gamePath: string, name: string, revision: string], ActionResult>("opti_delete_backup");
export const restorePrevious = changesFiles(callable<[target: string, gamePath: string, revision: string, expected: string], ActionResult>("opti_restore_previous"));
export const downloadStatus = callable<[jobId: string, cancel: boolean, owner: string], DownloadStatus>("opti_download_status");
type InstallResult = ActionResult & {
  revision?: string;
  target_error?: string;
  version?: string;
  reframework?: { installed?: boolean; error?: string | null };
  optipatcher?: { error?: string | null };
};
export const autoInstall = changesFiles(callable<
  [targetDir: string, gamePath?: string, name?: string, extraNames?: string[], applySettings?: boolean, release?: OptiRelease, jobId?: string, expectedVersion?: string, owner?: string, expectedRevision?: string, keepPrevious?: string],
  ActionResult & Partial<AutoPlanResult> & { install?: Partial<InstallResult> }
>("auto_install"));
export const applyAutoSettings = callable<
  [targetDir: string, gamePath?: string, name?: string, extraNames?: string[]],
  ActionResult & Partial<AutoPlanResult>
>("apply_auto_settings");

export const listAllGames = callable<[], Game[]>("list_all_games");

export const install = changesFiles(callable<
  [targetDir: string, filename: string, preserveIni: boolean, optipatcher: boolean, gamePath?: string, release?: OptiRelease, jobId?: string, expectedVersion?: string, owner?: string, expectedRevision?: string, keepPrevious?: string],
  InstallResult
>("install"));
export const finishLaunchRestore = callable<[targetDir: string, expected: string], ActionResult>(
  "finish_launch_restore"
);
export const uninstall = changesFiles(callable<[
  targetDir: string, removeIni: boolean, launchBefore?: string | null,
  expected?: {revision: string; ini_revision?: string; recorded: string | null} | null,
], ActionResult>("uninstall"));

const readIni = callable<[targetDir: string], ConfigResult>("read_config");
export const readConfig = (targetDir: string) => readWithin(readIni(targetDir), 8000, "OptiScaler");
export const writeConfig = callable<[targetDir: string, changes: OptionChange[], expected?: ConfigPreview], WriteConfigResult>(
  "write_config"
);
export interface FilePreview {
  revision: string;
  ini_revision: string;
  /** Absent on an older plugin. Empty means a recorded empty field. */
  recorded?: string | null;
}
export const previewConfigChange = callable<
  [targetDir: string, revision: string | null],
  ({ok: true} & FilePreview) | {ok: false; error?: string}
>("preview_config_change");
export const resetConfig = callable<
  [targetDir: string, revision?: string | null, iniRevision?: string],
  ActionResult & { install_changed?: boolean }
>("reset_config");

export const getReframeworkStatus = callable<
  [targetDir: string, gamePath?: string, name?: string, extraNames?: string[]],
  ReframeworkStatus
>("get_reframework_status");
export const installReframework = callable<
  [targetDir: string, gamePath?: string, name?: string, extraNames?: string[]],
  ActionResult & { installed?: boolean; files?: string[]; page?: string }
>("install_reframework");

export const removeReframework = callable<[targetDir: string], ActionResult>(
  "remove_reframework"
);

export const getOptipatcherStatus = callable<[targetDir: string], OptipatcherStatus>(
  "get_optipatcher_status"
);
export const installOptipatcher = callable<
  [targetDir: string, enabled: boolean],
  ActionResult & { settings_kept?: boolean }
>("install_optipatcher");

export const getLiveStatus = callable<[targetDir: string], LiveStatus>("get_live_status");
export const installLive = callable<[targetDir: string], ActionResult>("install_live");
export const switchUpscaler = callable<[targetDir: string, code: string], ActionResult>(
  "switch_upscaler"
);
export const getLiveLog = callable<[targetDir: string, lines?: number], { lines: string[] }>(
  "get_live_log"
);

export const getMonitor = callable<[targetDir: string], MonitorReport>("get_monitor");
export const clearLog = callable<[targetDir: string, revision?: string], ActionResult>("clear_log");
export const setLogging = callable<[targetDir: string, enabled: boolean, revision?: string], ActionResult>(
  "set_logging"
);
