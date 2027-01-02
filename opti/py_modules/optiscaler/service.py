"""Facade tying the backend modules into the API the frontend calls."""

import asyncio
import hashlib
import json
import os
import re
import secrets
import shutil
import tempfile
import time
from pathlib import Path
from typing import NamedTuple

from . import anticheat, autoplan, backups, fsr4build, fsr4updates, installer, live, monitor, nightly, profiles, recovery, reframework, sdk_runtime, steam
from .constants import (
    DEFAULT_PROXY,
    INI_NAME,
    OPTIPATCHER_NAME,
    OPTIPATCHER_SHA256,
    OPTIPATCHER_VERSION,
    OPTISCALER_VERSION,
    PAYLOAD_ARCHIVE,
    PROXY_FILENAMES,
    REFRAMEWORK_DLL,
)
from .inifile import IniFile, option_name
from .payload import Payload, sha256
from .schema import SCHEMA, valid as _valid
from .settings import Settings
from .sysinfo import gpu_info
from .wiki import GAME_ALIASES, SEARCH_ALIASES, WikiClient, _title_key, _indexed_title

# Index once. Searching the installed library never needs to fetch a wiki page.
_PATH_TITLES = {
    _title_key(spelling): title
    for title, aliases in GAME_ALIASES.items()
    for spelling in (title, *aliases)
}
_SEARCH_NAMES = {
    _title_key(spelling): [title, *aliases]
    for title, aliases in SEARCH_ALIASES.items()
    for spelling in (title, *aliases)
}


class _WikiSnapshot(NamedTuple):
    install: str
    config: str
    game_path: str | None
    choices: tuple | None

    @property
    def setup_revision(self):
        return hashlib.sha256(json.dumps(self).encode()).hexdigest()

    def check_request(self, expected):
        # Older panels sent only the DLL/manifest revision.
        if expected is not None and expected != self.install and expected != self.setup_revision:
            raise ValueError("설치 파일이나 기록이 변경되었습니다. 게임 정보를 다시 열고 확인하세요.")


class OptiScalerService:
    def __init__(self, plugin_dir, settings_dir, runtime_dir, home, logger):
        self.plugin_dir = Path(plugin_dir)
        self.runtime_dir = Path(runtime_dir)
        self.home = Path(home)
        self.log = logger

        self._settings_root = Path(settings_dir).parent
        self.settings = Settings(Path(settings_dir) / "settings.json")
        self.payload = Payload(
            self.plugin_dir / "bin" / PAYLOAD_ARCHIVE, self.runtime_dir / "payload"
        )
        # The bundled copy is the floor: a Deck that has never reached the wiki
        # still gets a compatibility list rather than "no entry matched" for
        # every game it owns.
        self.wiki = WikiClient(
            self.runtime_dir / "wiki-cache",
            self.plugin_dir / "defaults" / "compat-list.json",
        )
        self._payload_lock = asyncio.Lock()
        self._transfers = {}
        self._installing = {}
        self._reframework_lock = asyncio.Lock()
        self._fsr4_fetch_lock = asyncio.Lock()
        self._fsr4_check_lock = asyncio.Lock()
        self.fsr4_updates = fsr4updates.Updates(self.settings, self.fsr4_build_cache(), logger)
        self._mutation_lock = asyncio.Lock()
        # Background wiki refreshes in flight, by key. Answers come from cache
        # and the network never sits in front of one; this is what keeps the
        # cache current behind them, single-flight so a page opened three times
        # does not download three times.
        self._wiki_jobs = set()

    # -- helpers ---------------------------------------------------------
    @staticmethod
    async def _run(func, *args, **kwargs):
        return await asyncio.to_thread(func, *args, **kwargs)

    async def _commit_io(self, func, *args, **kwargs):
        """Do not release a write lock while a cancelled RPC's thread is still writing."""
        worker = asyncio.create_task(self._run(func, *args, **kwargs))
        try:
            return await asyncio.shield(worker)
        except asyncio.CancelledError:
            # Cancelling a to_thread await does not stop the underlying file
            # operation. Repeated cancellations must not unlock a partial commit.
            while not worker.done():
                try:
                    await asyncio.shield(worker)
                except asyncio.CancelledError:
                    continue
                except Exception:
                    break
            if not worker.cancelled() and worker.exception() is not None:
                self.log.error("Cancelled operation finished with an error: %s", worker.exception())
            raise

    async def ensure_payload(self, force=False):
        async with self._payload_lock:
            # ensure() checks every cached binary. Never hash them on the UI loop.
            root = await self._commit_io(self.payload.ensure, force, self.log)
            return str(root)

    # -- keeping the wiki cache current ----------------------------------
    def _start_wiki_job(self, key, work):
        """Run one refresh behind whatever answer was just given.

        Failure is deliberately quiet here: the caller has already been served
        from cache, and a refresh that could not happen is reported by
        `wiki_status` rather than by interrupting something the user is doing.
        """
        if key in self._wiki_jobs:
            return
        try:
            loop = asyncio.get_running_loop()
        except RuntimeError:
            return
        self._wiki_jobs.add(key)

        async def run():
            try:
                result = await self._run(work)
                if isinstance(result, dict) and result.get("changed"):
                    self.log.info("compatibility list updated: %s entries",
                                  result.get("count"))
            except Exception:
                self.log.exception("background wiki refresh failed (%s)", key)
            finally:
                self._wiki_jobs.discard(key)

        loop.create_task(run())

    def refresh_wiki_if_stale(self):
        """Start a list refresh when the cached one is old enough to matter."""
        if self.wiki.list_needs_fetch():
            self._start_wiki_job("list", self.wiki.revalidate)

    def refresh_page_if_stale(self, page):
        """Fetch one game's wiki page behind the answer, if it is worth trying.

        `page_needs_fetch` rather than `page_is_stale`: a page the wiki will not
        serve must not be re-attempted on every question, or a refresh is
        permanently in flight and the UI never stops waiting for one that is
        never going to arrive.
        """
        if self.wiki.page_needs_fetch(page):
            self._start_wiki_job(f"page:{page}", lambda: self.wiki.fetch_page(page))

    def prime_wiki(self):
        """Called at plugin start, so the list is current before it is asked for."""
        self.refresh_wiki_if_stale()

    # -- status ----------------------------------------------------------
    async def get_status(self):
        return await self._run(self._status)

    def _status(self):
        status = self.payload.status()
        try:
            package = json.loads((self.plugin_dir / "package.json").read_text(encoding="utf-8"))
            status["plugin_version"] = package.get("version") if isinstance(package, dict) else None
        except (OSError, ValueError):
            status["plugin_version"] = None
        status["optipatcher_version"] = OPTIPATCHER_VERSION if self.optipatcher_path() else None
        status["optiscaler_version"] = OPTISCALER_VERSION
        status["home"] = str(self.home)
        status["proxy_filenames"] = PROXY_FILENAMES
        status["default_proxy"] = DEFAULT_PROXY
        return status

    # -- libraries -------------------------------------------------------
    def _libraries(self):
        """Steam library folders plus any the user added by hand."""
        self.settings.load()
        libraries = []
        for path in steam.library_folders(self.home):
            libraries.append(
                {
                    "path": str(path),
                    "name": self._library_label(path),
                    "source": "steam",
                    "available": True,
                }
            )
        for entry in self.settings.get("custom_libraries", []):
            path = Path(entry["path"])
            available = path.is_dir()
            libraries.append(
                {
                    "path": str(path),
                    "name": entry.get("name") or path.name,
                    "source": "custom",
                    "available": available,
                }
            )
        return libraries

    @staticmethod
    def _library_games(path, source):
        return steam.steam_games(path) if source == "steam" else steam.folder_games(path)

    async def list_libraries(self):
        def work():
            libraries = self._libraries()
            for lib in libraries:
                rows = self._library_games(lib["path"], lib["source"]) if lib["available"] else []
                lib["game_count"] = len({Path(row["path"]) for row in rows})
            return libraries
        return await self._run(work)

    @staticmethod
    def _posix(path):
        """`path` as a forward-slash string.

        Every path this service reasons about is a Linux one, but ``Path``
        rewrites the separators when the code runs anywhere else (and a custom
        library the user types may use forward slashes regardless). Comparing
        the mount points against the raw string is what makes the lookup work
        on the Deck, so normalise rather than trust the host's spelling.
        """
        return str(path).replace("\\", "/")

    def _library_label(self, path):
        path = Path(path)
        text = self._posix(path)
        if self._posix(self.home) in text:
            return "Internal Storage"
        if self._is_sd_card(path):
            return f"SD Card ({path.name})"
        # Anything else mounted under /run/media is removable, but it is a USB
        # stick or an external SSD - calling those an SD card was the bug this
        # replaced, and there is nothing here that can tell which kind it is.
        if text.startswith("/run/media"):
            return f"External Drive ({path.name})"
        return path.name or text

    @staticmethod
    def _mount_device(path):
        """The block device backing `path`, from /proc/mounts.

        The longest mount point that is a prefix of the path wins, which is what
        makes a library on a card mounted inside another filesystem resolve to
        the card rather than to whatever it sits in.
        """
        try:
            target = OptiScalerService._posix(os.path.realpath(str(path)))
            entries = Path("/proc/mounts").read_text(errors="replace").splitlines()
        except OSError:
            return None
        best = None
        best_len = -1
        for line in entries:
            fields = line.split()
            if len(fields) < 2:
                continue
            device = fields[0]
            # /proc/mounts escapes spaces and friends as octal.
            mount = (
                fields[1]
                .replace("\\040", " ")
                .replace("\\011", "\t")
                .replace("\\012", "\n")
                .replace("\\134", "\\")
            )
            if target == mount or target.startswith(mount.rstrip("/") + "/"):
                if len(mount) > best_len:
                    best, best_len = device, len(mount)
        return best

    @staticmethod
    def _disk_name(device):
        """`/dev/mmcblk0p1` -> `mmcblk0`: the drive, not the partition."""
        if not device or not device.startswith("/dev/"):
            return None
        name = os.path.basename(device)
        if name.startswith("mmcblk") or name.startswith("nvme"):
            # mmcblk0p1, nvme0n1p2 - the partition suffix is "p<n>".
            return name.rsplit("p", 1)[0] if "p" in name[6:] else name
        return name.rstrip("0123456789") or name

    def _is_sd_card(self, path):
        """Whether this really is the SD card, rather than any removable drive.

        The old test was the path — anything under /run/media, or with mmcblk
        anywhere in it — which labelled every USB stick and external SSD an SD
        card. The card is a property of the device, so the device is what is
        asked: an MMC drive that is not the one the system booted from. The
        exclusion matters on the 64 GB Deck, whose internal storage is eMMC and
        therefore an mmcblk device too.
        """
        device = self._mount_device(path)
        disk = self._disk_name(device)
        if not disk or not disk.startswith("mmcblk"):
            return False
        return disk != self._disk_name(self._mount_device("/"))

    async def add_custom_library(self, path, name=None):
        target = Path(path).expanduser()
        if not target.is_dir():
            return {"ok": False, "error": f"폴더에 접근할 수 없습니다. {target}"}
        added = await self._run(self.settings.add_library, str(target), name)
        if not added:
            return {"ok": False, "error": "이미 등록한 라이브러리입니다."}
        return {"ok": True, "path": str(target)}

    async def remove_custom_library(self, path):
        removed = await self._run(self.settings.remove_library, path)
        return {"ok": removed}

    async def browse(self, path=None):
        """Directory listing used by the custom-library folder picker."""
        def work():
            if not path:
                roots = [
                    {"path": str(self.home), "name": "Home"},
                    {"path": "/run/media", "name": "Removable media"},
                    {"path": "/", "name": "Filesystem root"},
                ]
                return {
                    "path": None,
                    "parent": None,
                    "entries": [r for r in roots if Path(r["path"]).is_dir()],
                }
            current = Path(path).expanduser()
            if not current.is_dir():
                return {"path": str(current), "parent": str(current.parent), "entries": []}
            entries = []
            try:
                for child in sorted(current.iterdir(), key=lambda p: p.name.lower()):
                    if child.is_dir() and not child.name.startswith("."):
                        entries.append({"path": str(child), "name": child.name})
            except PermissionError:
                pass
            return {
                "path": str(current),
                "parent": str(current.parent) if current.parent != current else None,
                "entries": entries,
            }

        return await self._run(work)

    # -- games -----------------------------------------------------------
    @staticmethod
    def _target_in_game(game_path, target_dir):
        if not isinstance(target_dir, (str, Path)) or not target_dir:
            return False
        try:
            path = Path(target_dir)
            return path.is_dir() and path.resolve(strict=True).is_relative_to(Path(game_path).resolve(strict=True))
        except (OSError, RuntimeError, ValueError):
            return False

    def _resolve_install(self, game_path, name, *, details=False, record_dirs=None):
        """Use the same install for library rows, the running game and its editor."""
        root = Path(game_path)
        saved = self.settings.get_target(str(root))
        if not self._target_in_game(root, saved):
            saved = None
        inspected = {}

        def detect(folder):
            if folder not in inspected:
                inspected[folder] = installer.detect(folder, include_fsr4=details, quick=not details)
            return inspected[folder]

        # Most managed installs can be listed without walking the game directory.
        if saved and detect(saved)["installed"] and not details:
            return detect(saved), [], saved
        pinned = self.settings.get_wiki_entry(str(root))
        title = pinned or name or root.name
        if details and not pinned:
            cached = self.wiki.cached()
            entry = self.wiki.match(title, cached["entries"], [root.name]) if cached else None
            if entry:
                title = entry["name"]
        else:
            title = _indexed_title(title, _PATH_TITLES) or title
        records = [] if record_dirs is None else record_dirs
        candidates = steam.find_exe_dirs(root, game_name=title, record_dirs=records)
        records.sort(key=lambda p: (p.casefold(), p))
        if saved and detect(saved)["installed"]:
            return detect(saved), candidates, saved
        for candidate in candidates:
            folder = candidate["path"]
            # The detail screen used to search the full list, but the library
            # stopped after four EXEs. Skip only folders without a proxy.
            if folder != str(root) and folder not in inspected:
                if not any((Path(folder) / dll).is_file() for dll in (*PROXY_FILENAMES, installer.MANIFEST_NAME)):
                    continue
            found = detect(folder)
            if found["installed"]:
                return found, candidates, saved
        info = detect(str(root))
        if not info["installed"]:
            # Prefer the active EXE above. When the saved path is lost (e.g.
            # a library moved to another drive), keep removal possible even
            # if the old EXE disappeared or fell outside the first 40 choices.
            for folder in records:
                record = Path(folder) / installer.MANIFEST_NAME
                if (folder in inspected or record.is_symlink() or not record.is_file()
                        or not self._target_in_game(root, folder)):
                    continue
                found = detect(folder)
                if found["installed"]:
                    return found, candidates, saved
            # A broken proxy still has a repair location. Only return to the
            # preferred wiki path after the previous install has been removed.
            incomplete = next((row for row in inspected.values() if row.get("incomplete_install")), None)
            if incomplete:
                return incomplete, candidates, saved
        if details and not info["installed"]:
            first = candidates[0] if candidates else {}
            # A special wiki path wins over a stale selection after uninstall.
            target = first.get("path") if first.get("wiki_url") else saved or first.get("path")
            if target:
                info = detect(target)
        return info, candidates, saved

    def _pending_launch(self,path,info,candidates,saved_target,records):
        if info["installed"] or info.get("incomplete_install"):
            return None
        folders = [info["path"], saved_target, str(path), *(c["path"] for c in candidates), *records]
        for folder in dict.fromkeys(folders):
            if not folder or not installer.launch_record_path(folder).is_file():
                continue
            if not self._target_in_game(path, folder):
                continue
            record = installer.read_launch_record(folder)
            if record["recorded"] and not (Path(folder) / installer.MANIFEST_NAME).exists():
                return {"target": str(folder), "value": record["value"]}
        return None

    def _annotate_install(self, game):
        try:
            records = []
            info, candidates, saved = self._resolve_install(game["path"], game["name"], record_dirs=records)
            pending = self._pending_launch(game["path"], info, candidates, saved, records)
            # The list only needs the folder, never other games' backup contents.
            game["pending_launch_dir"] = pending["target"] if pending else None
        except (OSError, ValueError, RuntimeError, TypeError):
            # A disconnected drive or damaged record is not a clean uninstall.
            self.log.warning("Unable to inspect game folder %s", game["path"], exc_info=True)
            game.update(installed=False, scan_failed=True, needs_attention=True, filename=None,
                        installed_version=None, install_path=None)
            return
        installed = bool(info["installed"])
        invalid = installed and bool(info.get("ini_invalid"))
        missing = installed and not invalid and not info.get("ini_present", True)
        extra = installed and bool(info.get("extra_proxies"))
        incomplete = bool(info.get("incomplete_install"))
        game.update(installed=installed, managed=bool(info.get("managed")), installed_version=info.get("version") if installed else None,
                    recorded_version=info.get("recorded_version") if incomplete else None,
                    incomplete_install=incomplete, proxy_changed=bool(info.get("proxy_changed")),
                    missing_ini=missing, extra_proxies=extra,
                    invalid_ini=invalid, needs_attention=invalid or missing or extra or incomplete or bool(pending),
                    filename=info["filename"], install_path=info["path"] if installed else None)

    def _game_rows(self, rows, *, complete=False):
        # Resolve Steam ownership before collapsing equal paths. An obsolete
        # manifest for a reused directory may sort ahead of the live app.
        steam.bind_game_ids(self.home, rows, complete=complete)
        folders = {}
        for row in rows:
            folders.setdefault(Path(row["path"]), []).append(row)
        result = []
        for path, group in folders.items():
            steam_rows = [g for g in group if g.get("source") == "steam"]
            active = [g for g in steam_rows if g.get("appid")]
            choices = active or steam_rows or group
            row = choices[0]
            aliases = []
            if steam_rows and len(choices) > 1:
                # The flat library represents one physical installation. Only
                # an explicit Steam menu link can identify the requested app.
                aliases = [item["name"] for item in choices]
                row = {**row, "name": path.name, "appid": None, "steam_unbound": True}
            self._annotate_install(row)
            if row.get("steam_unbound"):
                row["needs_attention"] = True
            names = _indexed_title(row["name"], _SEARCH_NAMES)
            if names or aliases:
                row["search_names"] = [*(names or []), *aliases]
            result.append(row)
        return result

    async def list_games(self, library_path, source="steam"):
        def work():
            self.settings.load()
            return self._game_rows(self._library_games(library_path, source))
        return await self._run(work)

    async def list_all_games(self):
        """Scan each library only once and avoid duplicate rows for the same game."""
        def work():
            rows = []
            for library in self._libraries():
                if not library.get("available", True):
                    continue
                source = library["source"]
                for game in self._library_games(library["path"], source):
                    game["library"] = library["name"]
                    game["source"] = source
                    rows.append(game)
            games = self._game_rows(rows, complete=True)
            games.sort(key=lambda g: (not g["installed"], g["name"].lower()))
            return games
        return await self._run(work)

    async def get_game(self, game_path, name=None):
        """Everything the game detail page needs."""
        def work(resume=False):
            self.settings.load()
            path = Path(game_path)
            records = []
            info, candidates, saved_target = self._resolve_install(path, name, details=True, record_dirs=records)
            target = info["path"]
            if resume:
                folders = {str(path), target, *records, *(c["path"] for c in candidates)}
                interrupted = sorted(folder for folder in folders if recovery.pending(folder))
                if interrupted:
                    return interrupted
            if info["installed"]:
                info["revision"] = installer.install_revision(target)
            ini_info = {"present": bool(info.get("ini_invalid")), "legacy": False, "keys": 0}
            ini_path = Path(target) / INI_NAME
            if info.get("ini_present"):
                values = IniFile(ini_path).to_dict()
                ini_info = {
                    "present": True,
                    # v0.9-final split FGType into FGInput/FGOutput; an ini that
                    # still has FGType was written by an older tool.
                    "legacy": any(key.casefold() == "fgtype" for section in values.values() for key in section),
                    "keys": sum(len(v) for v in values.values()),
                }
            pending_launch = self._pending_launch(path,info,candidates,saved_target,records)
            return {
                "pending_launch": pending_launch,
                "ini_info": ini_info,
                "wiki_entry": self.settings.get_wiki_entry(str(path)),
                "fsr4_sources": installer.find_fsr4_sources(self.home, target),
                "gpu": gpu_info(),
                "anticheat": anticheat.scan(path, [target, *(c["path"] for c in candidates)]),
                "path": str(path),
                "name": name or path.name,
                "target": target,
                "target_is_saved": saved_target == target,
                "candidates": [
                    {**candidate, "writable": os.access(candidate["path"], os.W_OK)
                     and self._target_in_game(path, candidate["path"])} for candidate in candidates
                ],
                "install": info,
                "launch_option": installer.launch_option(info["filename"] or DEFAULT_PROXY),
                "reframework": reframework.status(target),
                "writable": os.access(target, os.W_OK) if Path(target).is_dir() else False,
            }

        # Opening a game is when a cut-off install has to be put right. Every
        # later check compares against the state shown here.
        result = await self._run(work, not self._mutation_lock.locked())
        if isinstance(result, list):
            async with self._mutation_lock:
                problem = await self._commit_io(self._finish_interrupted, result)
            result = await self._run(work)
            result["recovery_error"] = problem
        return result

    def _finish_interrupted(self, folders):
        """Roll back what was cut off. Returns why something could not be, or None."""
        problem = None
        for folder in folders:
            try:
                installer.require_game_stopped(folder, "게임을 종료한 뒤 게임 정보를 다시 열어 주세요.")
                self._check_eclipse_paths(folder, recovery.affected(folder))
                recovery.recover(folder, self.log)
            except Exception as exc:
                # The journal stays, so the next visit can try again.
                self.log.warning("Interrupted operation in %s was not rolled back: %s", folder, exc)
                problem = problem or str(exc)
        return problem

    async def find_running_game(self, appid, shortcut=None):
        """Resolve an app id to its game folder and install state.

        ``shortcut`` is what the Steam client said about a non-Steam entry —
        its target, its start directory and its name — or None for a game
        Steam has a manifest for. A shortcut has no install directory anywhere
        in Steam's records, so without this a game added by hand answered "no
        install folder" and could not be opened at all: the Quick Access panel,
        Now Playing and the library context menu all come through here.
        """
        shortcut = shortcut or {}

        def work():
            game = steam.find_by_appid(self.home, appid, shortcut.get("exe"),
                                       shortcut.get("start_dir"), shortcut.get("name"))
            if not game:
                return {"found": False, "appid": str(appid)}
            return {"found": True, **game}

        game = await self._run(work)
        if not game.get("found"):
            return game
        detail = await self.get_game(game["path"], game["name"])
        return {**game, "detail": detail}

    def _partial(self, target_dir, game_path, owner):
        if not game_path or not self._target_in_game(game_path, target_dir):
            raise ValueError("현재 게임 안에 있는 설치 폴더를 선택하세요.")
        return nightly.Partial(self.runtime_dir, game_path, target_dir, owner)

    def _busy(self, cache):
        # A Steam shortcut and the library entry can share a target but have different roots.
        return cache.game in self._installing or any(target == cache.target for target, _ in self._installing.values())

    def _saved_download(self, cache, folders):
        partial = cache.info()
        if partial:
            return {"partial": partial}
        if not isinstance(folders, list) or not cache.folder.parent.is_dir():
            return {}
        # Reuse the existing executable shortlist. Never scan the whole Steam library here.
        for folder in folders[:40]:
            if not isinstance(folder, str) or not self._target_in_game(cache.game, folder):
                continue
            try:
                candidate = nightly.Partial(self.runtime_dir, cache.game, folder, cache.owner)
                if (candidate.target == cache.target or not candidate.target.is_relative_to(cache.game)
                        or not os.access(candidate.target, os.W_OK)):
                    continue
                saved = candidate.info()
                if saved:
                    return {"other_partial": {**saved, "target": folder}}
            except (OSError, RuntimeError, ValueError):
                continue
        return {}

    async def release_status(self, target_dir, game_path, check=False, owner="", folders=None):
        def active(cache):
            _, job_id = self._installing.get(cache.game, (None, None))
            job = self._transfers.get(job_id)
            if job and job.cache.owner == cache.owner:
                return dict(ok=True, active_job=job_id, active_target=str(job.cache.target))
            return dict(ok=True, busy=True)

        def inspect(cache):
            target = cache.target
            snapshot = self._wiki_snapshot(target, game_path)
            detected = installer.detect(target, include_fsr4=False)
            version = detected.get("version") or detected.get("recorded_version")
            info = dict(ok=True, installed=version, has_install=detected["installed"],
                        revision=snapshot.install, setup_revision=snapshot.setup_revision,
                        free_bytes=shutil.disk_usage(target).free,
                        **backups.backup_status(target))
            # Games on a microSD card still use Decky's drive for downloads and extraction.
            runtime = self.runtime_dir if self.runtime_dir.is_dir() else self.runtime_dir.parent
            try:
                if runtime.stat().st_dev != target.stat().st_dev:
                    info["cache_free_bytes"] = shutil.disk_usage(runtime).free
            except OSError:
                pass  # A missing cache must not block access to the game's backups.
            return info
        try:
            cache = await self._run(self._partial, target_dir, game_path, owner)
            # Reattach even if settings or the game's INI are temporarily unreadable.
            if self._busy(cache):
                return active(cache)
            if check is True:
                # The local installation can change while GitHub is responding.
                latest, _, size, _ = await self._run(nightly.latest)
                cache = await self._run(self._partial, target_dir, game_path, owner)
                if self._busy(cache):
                    return active(cache)
            info = await self._run(inspect, cache)
            if check is True:
                installed = info["installed"] or ""
                nightly.check_build(installed, latest)
                info.update(latest=latest, download_bytes=size,
                            update_available=installed.startswith("10.") and installed != latest)
            saved = {} if self._busy(cache) else await self._run(
                self._saved_download, cache, None if info["installed"] or info["has_install"] else folders)
            if self._busy(cache):
                return active(cache)
            info.update(saved)
            return info
        except (OSError, ValueError, RuntimeError) as exc:
            return {"ok": False, "error": str(exc)}

    async def delete_backup(self, target_dir, game_path, name, revision):
        return await self._backup_action(target_dir, game_path, name, revision)

    async def restore_previous(self, target_dir, game_path, revision, expected_revision):
        if not expected_revision:
            return {"ok": False, "error": backups.CHANGED}
        return await self._backup_action(target_dir, game_path, backups.PREVIOUS, revision, expected_revision)

    async def _backup_action(self, target_dir, game_path, name, revision, restore=None):
        def change():
            if not game_path or not self._target_in_game(game_path, target_dir):
                raise ValueError("현재 게임 안에 있는 설치 폴더를 선택하세요.")
            game = Path(game_path).resolve(strict=True)
            if not any(Path(row["path"]).resolve() == game
                       for library in self._libraries() if library.get("available")
                       for row in self._library_games(library["path"], library["source"])):
                raise ValueError("현재 게임 안에 있는 설치 폴더를 선택하세요.")
            target = Path(target_dir).resolve(strict=True)
            if not target.is_relative_to(game):
                raise ValueError("현재 게임 안에 있는 설치 폴더를 선택하세요.")
            if restore:
                version = backups.restore_previous(target, revision, restore, self._check_eclipse_paths)
                return {"ok": True, "version": version}
            backups.delete_backup(target, name, revision)
            return {"ok": True}
        try:
            async with self._mutation_lock:
                cache = await self._run(self._partial, target_dir, game_path, "")
                if self._busy(cache):
                    return {"ok": False, "error": nightly.BUSY}
                self._installing[cache.game] = (cache.target, None)
                try:
                    return await self._commit_io(change)
                finally:
                    del self._installing[cache.game]
        except (OSError, ValueError, RuntimeError) as exc:
            return {"ok": False, "error": str(exc)}

    async def discard_partial(self, target_dir, game_path, revision, owner=""):
        try:
            cache = await self._run(self._partial, target_dir, game_path, owner)
            if self._busy(cache):
                return {"ok": False, "error": nightly.BUSY}
            self._installing[cache.game] = (cache.target, None)
            try:
                await self._commit_io(cache.discard, revision)
                return {"ok": True}
            finally:
                del self._installing[cache.game]
        except (OSError, ValueError, RuntimeError) as exc:
            return {"ok": False, "error": str(exc)}

    def download_status(self, job_id, cancel=False, owner=""):
        transfer = self._transfers.get(job_id) if isinstance(job_id, str) else None
        if not transfer or transfer.cache.owner != str(owner or ""):
            return dict(ok=not cancel, stage="idle", received=0, total=0, speed=0)
        if cancel is True:
            if transfer.status["stage"] not in ("checking", "downloading", "verifying", "extracting"):
                return {**transfer.status, "ok": False}
            transfer.cancelled.set()
        return dict(transfer.status)

    async def verify_install(self, target_dir):
        """Check nightly builds against their install record, never today's release."""
        try:
            manifest = await self._run(installer.read_manifest, target_dir)
            payload_root = None if installer.is_v10(manifest) else await self.ensure_payload()
            def inspect():
                revision = installer.sdk_revision(target_dir)
                report = installer.verify_install(target_dir, payload_root)
                installer.check_sdk_revision(target_dir, revision)
                gpu = gpu_info() if report["can_restore_sdk"] else {}
                return {"ok": True, "sdk_revision": revision, **report,
                        "fsr4_choices": [self._with_cached(c) for c in fsr4build.choices(gpu)],
                        **self._fsr4_versions(target_dir, report["fsr4_build"], gpu)}

            return await self._run(inspect)
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    # -- read-only catalog -------------------------------------------------
    async def compatibility_catalog(self):
        """One compact snapshot for local filtering, independent of installed games."""
        def read_catalog():
            snapshot = self.wiki.cached()
            if not snapshot:
                return {"ok": False, "error": "저장된 위키 목록을 찾을 수 없습니다."}
            path = self.plugin_dir / "defaults" / "wiki-install-paths.json"
            rules = json.loads(path.read_text(encoding="utf-8")) if path.is_file() else []
            paths = {steam._normalize_name(name): rule["directory"]
                     for rule in rules for name in rule["names"]}
            rows = []
            for entry in snapshot["entries"]:
                name = entry["name"]
                mark = entry.get("compatibility") or ""
                blocked = autoplan.blocked_reason({"game": name, "compatibility": mark,
                                                    "notes": entry.get("notes"), "bridge": entry.get("bridge")})
                status = "blocked" if blocked else ("working" if "✅" in mark else "conditional")
                if entry.get("bridge") and "❌" not in mark:
                    status = "bridge"
                rows.append({"name": name, "aliases": list(SEARCH_ALIASES.get(name, ())),
                             "inputs": entry.get("inputs") or "", "status": status,
                             "directory": paths.get(steam._normalize_name(name))})
            return {"ok": True, "entries": rows, "source": snapshot["source"],
                    "revision": self.wiki._snapshot_revision(snapshot)}
        return await self._run(read_catalog)

    async def compatibility_detail(self, name, revision):
        """Never use a fuzzy fallback or mix an updated list with an old result."""
        def read_detail():
            snapshot = self.wiki.cached()
            if not snapshot or self.wiki._snapshot_revision(snapshot) != revision:
                return {"ok": False, "error": "위키 목록이 변경되었습니다. 목록을 다시 불러오세요."}
            entry = next((row for row in snapshot["entries"] if row["name"] == name), None)
            if not entry:
                return {"ok": False, "error": "선택한 게임을 위키 목록에서 찾을 수 없습니다."}
            recommendation = self.wiki.recommend_entry(entry, snapshot=snapshot)
            return {"ok": True, "recommendation": recommendation,
                    "plan": autoplan.build(recommendation)}
        return await self._run(read_detail)

    # -- wiki search / manual selection ----------------------------------
    async def search_wiki(self, query, limit=30):
        self.refresh_wiki_if_stale()
        return await self._run(self.wiki.search, query, limit)

    async def set_wiki_entry(self, game_path, entry_name):
        """Pin a compatibility-list entry to a game, overriding name matching."""
        if entry_name and not await self._run(self.wiki.entry_by_name, entry_name):
            return {"ok": False, "error": "위키 목록이 변경되었습니다. 다시 검색해 선택하세요."}
        try:
            async with self._mutation_lock:
                await self._commit_io(self.settings.set_wiki_entry, game_path, entry_name)
        except OSError:
            return {"ok": False, "error": "게임별 위키 선택을 저장하지 못했습니다. 설정 파일과 저장 공간을 확인하세요."}
        return {"ok": True}

    # -- FSR4 support files ----------------------------------------------
    def fsr4_build_cache(self):
        """Where downloaded FSR 4 builds live. Shared by every game, so a second
        game is a copy rather than a second download."""
        return self.runtime_dir / "fsr4-builds"

    async def get_fsr4_info(self, target_dir):
        """FSR4 readiness for one install, plus where the files could come from."""
        def work():
            status = installer.fsr4_status(target_dir)
            return {
                "status": status,
                "sources": installer.find_fsr4_sources(self.home, target_dir),
                "gpu": gpu_info(),
            }

        return await self._run(work)

    def _with_cached(self, choice):
        """A described build, and whether applying it needs a download."""
        return choice and {**choice, "cached": fsr4build.cached(fsr4build.find(choice["id"]), self.fsr4_build_cache())}

    def _fsr4_versions(self, target_dir, actual, gpu):
        """The newer build for this game's Lite mode and the one it used before."""
        current = fsr4build.find((actual or {}).get("id")) or {}
        previous = (installer.read_manifest(target_dir) or {}).get("fsr4_previous")
        return {
            "fsr4_update": self._with_cached(fsr4build.newer(current, gpu) if current.get("family") else None),
            "fsr4_previous": self._with_cached(next((
                fsr4build.describe(b) for b in fsr4build.fast_builds(gpu)
                if b["id"] == previous and b["id"] != current.get("id")), None)),
        }

    async def _fetch_fsr4(self, build):
        """Share the download cache without blocking unrelated game writes."""
        def work():
            # One step: a cancelled request still finishes the file, and a
            # verified file without its record would be forgotten.
            dll = fsr4build.fetch(build, self.fsr4_build_cache(), self.log)
            if build.get("family"):
                self.fsr4_updates.record(build)
            return dll
        async with self._fsr4_fetch_lock:
            return await self._commit_io(work)

    async def set_fsr4_build(self, target_dir, build_id, revision=None, keep_settings=False):
        """Enable a pinned community upscaler and its INT8 settings together.

        ``keep_settings`` is for moving from one faster Lite build to another:
        both use the same options, so the chosen backend is left alone.
        """
        try:
            build = fsr4build.find(build_id)
            if build is None:
                raise ValueError("Unsupported Steam Deck FSR 4 build")
            if build.get("family") and build not in fsr4build.fast_builds(await self._run(gpu_info)):
                raise ValueError("이 GPU에서는 선택한 FSR 4 빌드를 사용할 수 없습니다.")
            await self._run(installer.require_stopped_install, target_dir)
            revision = await self._run(installer.check_sdk_revision, target_dir, revision)
            dll = await self._fetch_fsr4(build)
            async with self._mutation_lock:
                await self._run(self._check_eclipse_sdk, target_dir, False)
                keep = (keep_settings is True and bool(build.get("family"))
                        and await self._run(installer.runs_fast_lite, target_dir))
                result = await self._commit_io(
                    installer.install_fsr4_build, target_dir, dll, build, self.log, not keep, revision
                )
            return {"ok": True, **result}
        except Exception as exc:
            self.log.exception("FSR 4 setup failed for %s", target_dir)
            return {"ok": False, "error": str(exc)}

    async def _fsr4_status(self, error=None):
        def read():
            gpu = gpu_info()
            return {"ok": True, **self.fsr4_updates.status(gpu), **({"error": error} if error else {})}
        return await self._run(read)

    async def fsr4_update_status(self):
        """What this device already knows. Never uses the network."""
        try:
            return await self._fsr4_status()
        except (OSError, ValueError) as exc:
            return {"ok": False, "error": str(exc)}

    async def check_fsr4_updates(self, manual=False):
        """Ask the project's releases page, by hand or once a day for people who use these builds."""
        try:
            async with self._fsr4_check_lock:
                # An automatic check is decided again there: two panels can open together.
                error = await self._commit_io(
                    lambda: self.fsr4_updates.check(None if manual is True else gpu_info()))
            return await self._fsr4_status(error)
        except (OSError, ValueError) as exc:
            return {"ok": False, "error": str(exc)}

    async def set_fsr4_updates(self, action, release=None):
        try:
            await self._commit_io(self.fsr4_updates.choose, action, release)
            return await self._fsr4_status()
        except (OSError, ValueError) as exc:
            return {"ok": False, "error": str(exc)}

    async def download_fsr4_update(self, release):
        """Put the newest pinned release in the cache. No game is changed."""
        try:
            builds = await self._run(lambda: self.fsr4_updates.to_download(gpu_info(), release))
            await self._commit_io(self.fsr4_updates.begin, release, len(builds))
            failed = []
            for build in builds:
                # A mode that fails must not keep the other one from finishing.
                try:
                    await self._fetch_fsr4(build)
                except Exception as exc:
                    self.log.exception("FSR 4 update download failed for %s", build["id"])
                    failed.append(str(exc))
            if failed:
                return {"ok": False, "error": "; ".join(dict.fromkeys(failed))}
            status = await self._fsr4_status()
            return {**status, "error": fsr4updates.UNSAVED} if self.fsr4_updates.unsaved else status
        except Exception as exc:
            self.log.exception("FSR 4 update download failed")
            return {"ok": False, "error": str(exc)}

    async def fsr4_games(self):
        """Installed games that use, or can go back to, a faster Lite build."""
        try:
            rows = await self.list_all_games()

            def work():
                gpu = gpu_info()
                found = []
                for row in rows:
                    target = row.get("install_path")
                    if not row.get("installed") or not row.get("managed") or not target:
                        continue
                    try:
                        selected = (installer.read_manifest(target) or {}).get("fsr4_build")
                        if not fsr4build.is_fast_lite(selected):
                            continue
                        build = fsr4build.find(selected["id"])
                        actual = fsr4build.identify(installer.installed_upscaler(target)) or {}
                    except (OSError, ValueError, TypeError):
                        continue
                    update = fsr4build.newer(build, gpu)
                    found.append({"name": row["name"], "path": row["path"], "appid": row.get("appid"),
                                  **fsr4build.describe(build), "changed": actual.get("id") != build["id"],
                                  "update": update["release"] if update else None})
                return {"ok": True, "games": found}
            return await self._run(work)
        except (OSError, ValueError, RuntimeError) as exc:
            return {"ok": False, "error": str(exc), "games": []}

    async def restore_fsr4_build(self, target_dir, revision=None):
        try:
            await self._run(installer.require_stopped_install, target_dir)
            revision = await self._run(installer.check_sdk_revision, target_dir, revision)
            payload_root = await self.ensure_payload()
            async with self._mutation_lock:
                await self._run(self._check_eclipse_sdk, target_dir, True)
                result = await self._commit_io(
                    installer.restore_fsr4_build, target_dir, payload_root, self.log, revision
                )
            return {"ok": True, **result}
        except Exception as exc:
            self.log.exception("FSR 4 restore failed for %s", target_dir)
            return {"ok": False, "error": str(exc)}

    async def import_fsr4_files(self, target_dir, source_dir, expected=None):
        try:
            async with self._mutation_lock:
                result = await self._commit_io(
                    installer.import_fsr4_files, target_dir, source_dir, self.log, expected, self._check_eclipse_paths
                )
            return {"ok": True, **result}
        except Exception as exc:
            self.log.exception("FSR4 import failed for %s", target_dir)
            return {"ok": False, "error": str(exc)}

    async def get_launch_options(self, appid):
        """What Steam passes a game, read out of its own config on disk.

        The frontend asks the client first, because that is live and this file
        is only flushed periodically. But `GetAppLaunchOptions` is missing from
        some client builds entirely, and on those the plugin could previously
        neither report the launch options nor undo them — so this is the answer
        of last resort rather than a nicety.
        """
        return await self._run(steam.launch_options, self.home, appid)

    async def record_launch_options(self, target_dir, options=None, appid=None, expected=None):
        """Keep this game's launch options as they were before the install.

        ``options`` is what the frontend read from the Steam client, which is
        the freshest source; ``None`` means it could not read them, and Steam's
        own config file is then asked instead. Recording nothing is the last
        resort, because a missing record is what makes removing OptiScaler
        unable to put anything back.

        Written once, next to the install it belongs to, beside the manifest
        and the backup folder.
        """
        try:
            if options is None and appid is not None:
                found = await self._run(steam.launch_options, self.home, appid)
                if not found["found"]:
                    return {"ok": False, "error": "Steam would not report the launch options",
                            "recorded": False, "value": "", "written": False}
                options = found["value"]
            if options is None:
                return {"ok": False, "error": "no launch options to record",
                        "recorded": False, "value": "", "written": False}
            def work():
                # Another panel may have removed or repaired this proxy since
                # the preview. Never create an orphan backup or authorize a
                # Steam edit for a different installation.
                if expected and expected.get("revision") is not None:
                    self._check_install_revision(target_dir, expected["revision"])
                current = installer.detect(target_dir, include_fsr4=False)
                if not current["installed"] or (expected is not None and current["filename"] != expected.get("filename")):
                    raise ValueError("설치 파일이나 기록이 변경되었습니다. 게임 정보를 다시 열고 확인하세요.")
                return installer.record_launch_options(target_dir, options, self.log)

            async with self._mutation_lock:
                return {"ok": True, **await self._commit_io(work)}
        except Exception as exc:
            self.log.exception("could not record launch options for %s", target_dir)
            return {"ok": False, "error": str(exc)}

    async def get_pref(self, key, default=None):
        """One remembered UI choice, e.g. whether to set launch options."""
        def read():
            problem = self.settings.load()
            if problem:
                return {"key": key, "value": False if key == "remember_choices" else None, "error": problem}
            return {"key": key, "value": self.settings.get_pref(key, default)}
        return await self._run(read)

    async def set_pref(self, key, value):
        await self._run(self.settings.set_pref, key, value)
        return {"ok": True, "key": key, "value": value}

    async def set_game_target(self, game_path, target_dir):
        if target_dir and not await self._run(self._target_in_game, game_path, target_dir):
            return {"ok": False, "error": "현재 게임 안에 있는 설치 폴더를 선택하세요."}
        async with self._mutation_lock:
            await self._commit_io(self.settings.set_target, game_path, target_dir)
        return {"ok": True}

    # -- wiki ------------------------------------------------------------
    async def get_recommendation(self, name, extra_names=None, force=False, game_path=None):
        """Wiki recommendation, honouring a manually pinned entry if there is one.

        Answered from the cache; anything out of date is refreshed behind the
        answer, both the list and this game's own detail page.
        """
        if not force:
            self.refresh_wiki_if_stale()
        try:
            pinned = await self._run(self.settings.current_wiki_entry, game_path) if game_path else None
        except OSError as exc:
            return {"matched": False, "settings_error": str(exc), "searched": [name],
                    "list_available": False, "entry_count": 0, "near_misses": [], "alternatives": [],
                    "filename": DEFAULT_PROXY, "detail": {}, "detail_pending": False}
        if pinned:
            # A manual choice is authoritative. Never rematch an absent title
            # to the folder name, or join two different revisions of the list.
            entries, meta = await self._run(self.wiki.load_entries, force)
            entry = self.wiki.entry_by_name(pinned, entries=entries)
            if not entry:
                return {
                    "matched": False, "manual": True, "missing_pin": pinned,
                    "searched": [pinned], "entry_count": len(entries),
                    "list_available": bool(entries), "list_meta": meta, "near_misses": [],
                    "game": None, "page": None, "filename": DEFAULT_PROXY,
                    "filename_source": "default", "alternatives": [], "compatibility": None,
                    "inputs": None, "notes": None, "optipatcher": False, "wiki_url": None,
                    "detail": {}, "detail_pending": False, "match_score": None,
                }
            result = await self._run(self.wiki.recommend_entry, entry, force, manual_meta=meta)
            result = {**result, "selected_entry": pinned}
            if not force:
                self.refresh_page_if_stale(entry.get("page"))
            return result
        result = await self._run(self.wiki.recommend, name, extra_names, force)
        if not force:
            self.refresh_page_if_stale(result.get("page"))
        return result

    async def refresh_wiki(self):
        entries, meta = await self._run(self.wiki.load_entries, True)
        return {"count": len(entries), "meta": meta}

    async def wiki_status(self, force=False):
        """Is the compatibility list usable, how old is it, and what last failed?"""
        if not force:
            self.refresh_wiki_if_stale()
        status = await self._run(self.wiki.status, force)
        # What the UI watches to know a background refresh is worth waiting a
        # moment for: while this is true, the revision it holds may change.
        status["revalidating"] = bool(self._wiki_jobs)
        return status

    # -- automatic set-up ------------------------------------------------
    async def get_auto_plan(self, name, extra_names=None, force=False, game_path=None):
        """The wiki recommendation plus the plan built from it.

        Both together, because the plan is only meaningful next to the entry it
        was read out of: the UI shows what will be changed and cites the wiki
        row or field each item came from, so "automatic" is never a black box.
        """
        recommendation = await self.get_recommendation(name, extra_names, force, game_path)
        plan = await self._run(autoplan.build, recommendation)
        if recommendation.get("settings_error"):
            reason = recommendation["settings_error"]
            plan.update(available=False, blocked_kind="settings", blocked_reason=reason, warnings=[reason], launch_options="")
        elif recommendation.get("missing_pin"):
            reason = ("직접 지정한 위키 항목을 찾을 수 없습니다. 수동 설치에서 ‘목록에서 이 게임 직접 찾기’를 열고 "
                      "다시 선택하거나 고정을 해제하세요.")
            plan.update(available=False, blocked_kind="selection", blocked_reason=reason, warnings=[reason], launch_options="")
        if game_path:
            if plan.get("available"):
                problem = await self._run(self._auto_target_error, game_path, None, plan["game"])
                if problem:
                    plan.update(available=False, blocked_kind="path", blocked_reason=problem, launch_options="")
            plan["enabled"] = not recommendation.get("settings_error") and self.settings.get_pref(_auto_key(game_path), False) is True
        return {"recommendation": recommendation, "plan": plan}

    async def set_auto_mode(self, game_path, enabled):
        """Remember whether one game's settings are driven by the wiki."""
        async with self._mutation_lock:
            await self._commit_io(self.settings.set_pref, _auto_key(game_path), bool(enabled) or None)
        return {"ok": True, "enabled": bool(enabled)}

    def _check_selection(self, game_path, expected):
        if game_path and self.settings.current_wiki_entry(game_path) != expected:
            raise ValueError("게임별 위키 선택이 변경되었습니다. 목록에서 게임을 다시 열어 주세요.")

    def _auto_target_error(self, game_path, target_dir, title, *, installing=False):
        """A missing wiki location must not turn a helper EXE into an automatic target."""
        if not game_path:
            return None
        if target_dir is not None and not self._target_in_game(game_path, target_dir):
            return "선택한 게임에 속한 설치 폴더를 찾을 수 없습니다. 게임 목록을 다시 읽어 주세요."
        rule = steam.wiki_install_rule(game_path, title)
        if not rule:
            # An update may leave the old directory and even our proxy behind.
            # Keep it available for removal or manual setup. Only stop automatic
            # writes when an eligible executable is actually found elsewhere.
            candidates = None
            if target_dir is None:
                # Check the actual installation, even without a saved target.
                # The lightweight lookup does not read SDK files or the wiki.
                info, candidates, saved = self._resolve_install(game_path, title)
                folder = info["path"] if info["installed"] or info.get("incomplete_install") else saved
                if not folder:
                    return None
            else:
                folder = target_dir
                if (not installing and str(folder) != self.settings.get_target(str(game_path))
                        and not (Path(folder) / installer.MANIFEST_NAME).is_file()):
                    return None
            if any(row["executables"] for row in steam.find_exe_dirs(folder, max_depth=0, game_name=title)):
                return None
            if not candidates:
                candidates = steam.find_exe_dirs(game_path, game_name=title)
            if any(row["executables"] and Path(row["path"]).resolve() != Path(folder).resolve()
                   for row in candidates):
                return ("선택한 폴더에 게임 실행 파일이 없습니다. "
                        "수동 설치에서 현재 실행 파일이 있는 폴더를 선택하세요.")
            return None
        root = Path(game_path)
        relative = rule["directory"]
        expected = root / relative
        # Non-Steam shortcuts can already point inside the expected directory.
        suffix = Path(relative).parts
        if tuple(x.casefold() for x in root.parts[-len(suffix):]) == tuple(x.casefold() for x in suffix):
            expected = root
        elif not expected.is_dir():
            # Proton installations can use a different casing on SteamOS.
            matches = [row for row in steam.find_exe_dirs(root, game_name=title) if row.get("wiki_url")]
            if len(matches) == 1:
                expected = Path(matches[0]["path"])
        if title == "Zenless Zone Zero" and not (expected / "ZenlessZoneZero.exe").is_file():
            return "ZenlessZoneZero.exe를 찾지 못했습니다. 런처에서 게임 설치와 업데이트를 마친 뒤 다시 시도하세요."
        if (not self._target_in_game(root, expected) or
                (not rule.get("allow_without_executable") and not any(
                    row["executables"] for row in steam.find_exe_dirs(expected, max_depth=0, game_name=title)))):
            return (f"지정 위치({relative})에 폴더나 실행 파일이 없습니다. "
                    "업데이트 후 다시 확인하거나 수동 설치에서 폴더를 선택하세요.")
        if target_dir is not None and Path(target_dir).resolve() != expected.resolve():
            return (f"위키 지정 설치 위치는 {relative}입니다. "
                    "설치 위치를 확인한 후 게임 목록에서 다시 시도하세요.")
        return None

    def _verify_wiki_write(self, game_path, selected, title, target_dir):
        problem = self._auto_target_error(game_path, target_dir, title)
        if problem:
            raise ValueError(problem)
        self._check_selection(game_path, selected)

    def _wiki_snapshot(self, target_dir, game_path=None):
        root = str(game_path) if game_path else None
        choices = self.settings.setup_choices(root, _auto_key(root)) if root else None
        return _WikiSnapshot(installer.install_revision(target_dir),
                             self._config_revision(target_dir), root, choices)

    def _verify_wiki_snapshot(self, target_dir, snapshot):
        if snapshot is not None:
            self._check_install_revision(target_dir, snapshot.install)
            self._check_config_revision(target_dir, snapshot.config)
            root = snapshot.game_path
            if root and snapshot.choices != self.settings.setup_choices(root, _auto_key(root)):
                raise ValueError("게임의 설치 폴더 또는 자동 설정이 변경되었습니다. 게임 정보를 다시 열어 주세요.")

    async def auto_install(self, target_dir, game_path=None, name=None, extra_names=None,
                           apply_settings=True, release="stable", job_id="", expected_version="", owner="",
                           expected_revision=None, keep_previous=None):
        return await self._run_install(self._auto_install, target_dir, game_path, release, job_id,
                                       expected_version, owner, name=name, extra_names=extra_names,
                                       apply_settings=apply_settings, expected_revision=expected_revision,
                                       keep_previous=keep_previous)

    async def _auto_install(self, target_dir, game_path, transfer, name, extra_names, apply_settings, expected_revision,
                            keep_previous=None):
        """Install and configure a game the way its wiki entry describes.

        One call rather than a filename, an OptiPatcher toggle and a run of
        config writes done separately, because the ini has to exist before the
        wiki's settings can go into it, and a half-applied plan is worse than
        none. The Steam launch options are returned rather than set: only the
        frontend can talk to Steam.
        """
        try:
            initial = await self._run(self._wiki_snapshot, target_dir, game_path)
            initial.check_request(expected_revision)
        except (OSError, ValueError) as exc:
            return {"ok": False, "error": str(exc)}
        planned = await self.get_auto_plan(name or Path(target_dir).name, extra_names,
                                           False, game_path)
        plan = planned["plan"]
        if not plan["available"]:
            return {"ok": False, "error": plan.get("blocked_reason") or "호환성 목록에서 일치하는 게임을 찾을 수 없습니다.",
                    **planned}

        problem = await self._run(self._auto_target_error, game_path, target_dir, plan["game"], installing=True)
        if problem:
            return {"ok": False, "error": problem, **planned}

        # Skipping recommended INI values must not bypass the game's installation
        # path, exclusions, REFramework or OptiPatcher requirements.
        result = await self._install_files(target_dir, game_path, transfer, plan["filename"], True,
                                           plan["optipatcher"], plan.get("reframework"), wiki_title=plan["game"],
                                           selected_entry=planned.get("recommendation", {}).get("selected_entry"),
                                           expected_setup=initial, keep_previous=keep_previous)
        if not result.get("ok"):
            return {"ok": False, "error": result.get("error"), **planned}

        after_install = result.pop("_wiki_snapshot", None)
        patcher = result.get("optipatcher") or {}
        if patcher.get("error") or (plan["optipatcher"] and not patcher.get("installed")):
            return {"ok": False, "error": patcher.get("error") or "OptiPatcher 설치 실패",
                    "install": result, **planned}
        return await self._commit_auto_settings(target_dir, game_path, planned, result, apply_settings, after_install)

    async def apply_auto_settings(self, target_dir, game_path=None, name=None,
                                  extra_names=None):
        """Re-apply the wiki's settings to a game that is already installed.

        Used when automatic mode is switched on for a game set up by hand, and
        after a wiki refresh, so the ini says what the entry currently says.
        """
        try:
            initial = await self._run(self._wiki_snapshot, target_dir, game_path)
        except (OSError, ValueError) as exc:
            return {"ok": False, "error": str(exc)}
        planned = await self.get_auto_plan(name or Path(target_dir).name, extra_names,
                                           False, game_path)
        plan = planned["plan"]
        if not plan["available"]:
            return {"ok": False, "error": plan.get("blocked_reason") or "호환성 목록에서 일치하는 게임을 찾을 수 없습니다.",
                    **planned}
        problem = await self._run(self._auto_target_error, game_path, target_dir, plan["game"])
        if problem:
            return {"ok": False, "error": problem, **planned}
        return await self._commit_auto_settings(target_dir, game_path, planned, snapshot=initial)

    async def _commit_auto_settings(self, target_dir, game_path, planned, installed=None,
                                    apply_settings=True, snapshot=None):
        """Keep file-install success visible if the subsequent INI write fails."""
        outcome = dict(planned)
        if installed is not None:
            outcome["install"] = installed
        try:
            changes = self._auto_config_changes(target_dir, planned["plan"]) if apply_settings else []
            selected = planned.get("recommendation", {}).get("selected_entry")
            selection = (game_path, selected, planned["plan"].get("game"))
            if changes:
                written = await self.write_config(target_dir, changes, wiki_selection=selection,
                                                  wiki_snapshot=snapshot)
            else:
                written = {"ok": True}
            outcome.update(applied=written.get("applied", []), rejected=written.get("rejected", []),
                           live=written.get("live"))
            if not written.get("ok") or outcome["rejected"]:
                return {**outcome, "ok": False,
                        "error": written.get("error") or "일부 위키 설정을 저장하지 못했습니다."}
            # A second operation may have replaced the installation since the
            # files were copied, or while the wiki plan was being prepared.
            def finish():
                self._verify_wiki_write(*selection, target_dir)
                if not changes:
                    self._verify_wiki_snapshot(target_dir, snapshot)
                    if apply_settings and not IniFile(Path(target_dir) / INI_NAME).has_settings():
                        raise ValueError("OptiScaler.ini 설정을 확인한 후 다시 시도하세요.")
                else:
                    if snapshot is not None:
                        self._check_install_revision(target_dir, snapshot.install)
                    # Live delivery can take time. Only confirm the settings
                    # actually applied, leaving unrelated user edits alone.
                    values = IniFile(Path(target_dir) / INI_NAME).to_dict()
                    applied = {(item["section"], item["key"]): item["value"] for item in outcome["applied"]}
                    if not applied or any(values.get(section, {}).get(key) != value
                                          for (section, key), value in applied.items()):
                        raise ValueError("적용한 설정이 변경되었습니다. 현재 설정을 다시 확인하세요.")
                if game_path:
                    self.settings.set_install_mode(
                        game_path, target_dir if installed is not None else None,
                        _auto_key(game_path), apply_settings,
                        expected=snapshot.choices if snapshot else None)

            async with self._mutation_lock:
                await self._commit_io(finish)
            return {**outcome, "ok": True}
        except Exception as exc:
            self.log.exception("applying wiki settings failed for %s", target_dir)
            return {**outcome, "ok": False, "error": str(exc)}

    # -- install ---------------------------------------------------------
    @staticmethod
    def _auto_config_changes(target_dir, plan):
        compatibility = (sdk_runtime.v10_compatibility(target_dir)
                         if installer.is_v10(installer.read_manifest(target_dir))
                         else sdk_runtime.compatibility_defaults(target_dir))
        return [
            change for change in autoplan.setting_changes(plan) + autoplan.framegen_changes(plan)
            if change["key"] not in compatibility.get(change["section"], {})
            and not (compatibility and change["section"] == "FrameGen")
        ]

    @staticmethod
    def _installation_state(target_dir, *, retry=False):
        """Identify the install observed before a potentially slow download."""
        target = Path(target_dir)
        if retry:
            manifest = installer.require_stopped_install(target)
        else:
            installer.require_game_stopped(target, "설치하기 전에 게임을 종료하세요.")
            manifest = installer.read_manifest(target)
            installer._check_install_record(target, manifest)
        # INI edits are relevant to a reinstall but not a framework-only retry.
        ini_digest = None if retry else OptiScalerService._config_revision(target)
        # A game update can replace just the EXE during a long download.
        # Track the chosen folder only, without hashing multi-GB executables.
        executables = []
        for entry in target.iterdir():
            if entry.suffix.casefold() == ".exe":
                info = entry.lstat()
                executables.append((entry.name, info.st_dev, info.st_ino, info.st_size,
                                    info.st_mtime_ns, info.st_ctime_ns))
        return installer.install_revision(target), manifest, ini_digest, sorted(executables)

    async def _prepare_reframework(self, wanted):
        # Initial install and retry share one download cache. A slow connection
        # should not prevent config saves and uninstalls for unrelated games.
        async with self._reframework_lock:
            files = await self._commit_io(reframework.fetch, wanted, self.reframework_cache(), self.log)
            return files, await self._run(reframework.revision_of, files)

    def _check_eclipse_files(self, target_dir, filename, reframework, patcher, payload_root=None,
                             version=OPTISCALER_VERSION):
        names = [filename, "OptiScaler.ini", ".decky-optiscaler.json"]
        if reframework:
            names.append("dinput8.dll")
        if patcher:
            names.append(installer.patcher_rel({"optiscaler_version": version}))
        target = Path(target_dir).resolve()
        displaced = set()
        if version.startswith("10."):
            names.extend(nightly.files(payload_root))
        elif payload_root is not None:
            payload = Path(payload_root)
            names.extend(installer.sdk_runtime.installed_file(target, name) for name in installer.PAYLOAD_FILES
                         if (payload / name).is_file())
            for directory in installer.PAYLOAD_DIRS:
                names.extend(file.relative_to(payload) for file in (payload / directory).rglob("*") if file.is_file())
            # The first stable install stashes entire pre-existing directories.
            displaced = {d for d in installer.PAYLOAD_DIRS if (payload / d).is_dir()}
            if installer.sdk_runtime.onimusha(target):
                displaced.add(installer.sdk_runtime.ONIMUSHA_SDK_DIR)
            record = installer.read_manifest(target) or {}
            displaced.difference_update(record.get("dirs") or (), record.get("backups") or ())
        self._check_eclipse_paths(target, names, displaced)

    def _check_eclipse_sdk(self, target_dir, restore):
        upscaler = installer.installed_upscaler(target_dir)
        names = [installer.MANIFEST_NAME, installer.INI_NAME]
        # Use the recorded SDK folder, including Onimusha's private layout.
        folder = upscaler.parent.relative_to(Path(target_dir))
        files = installer.sdk_runtime.FILES if restore else [upscaler.name]
        self._check_eclipse_paths(target_dir, [*names, *(folder / name for name in files)])

    def _check_eclipse_paths(self, target_dir, names, displaced=()):
        target = Path(target_dir).resolve()
        paths = {(target / name).as_posix().casefold() for name in names}
        prefixes = tuple((target / d).as_posix().casefold() + "/" for d in displaced if (target / d).is_dir())
        for folder in (self._settings_root / "eclipse", self._settings_root.parent / "Decky Eclipse"):
            for journal in (folder / "backups").glob("*/journal.json"):
                if journal.is_symlink() or journal.stat().st_size > 32*1024*1024:
                    continue
                try:
                    data = json.loads(journal.read_text(encoding="utf8"))
                except (OSError, ValueError):
                    continue
                if not isinstance(data,dict) or not isinstance(data.get("root"),str):
                    continue
                root = Path(data["root"]).resolve()
                if root != target and root not in target.parents and target not in root.parents:
                    continue
                if not isinstance(data.get("entries"), list):
                    raise ValueError("이클립스 설치 기록을 확인하세요.")
                for entry in data["entries"]:
                    if not isinstance(entry, dict) or not isinstance(entry.get("path"), str):
                        raise ValueError("이클립스 설치 기록을 확인하세요.")
                    path = (root / entry["path"].replace("\\", "/")).as_posix().casefold()
                    if entry.get("scope","game") == "game" and (path in paths or path.startswith(prefixes)):
                        raise ValueError("이클립스와 같은 파일을 사용해 변경을 중단했습니다. 관리 탭에서 적용 내역을 확인하세요: " + entry["path"])

    async def install(self, target_dir, filename=DEFAULT_PROXY, preserve_ini=True,
                      optipatcher=False, reframework_plan=None, game_path=None, wiki_title=None,
                      selected_entry=None, expected_setup=None, release="stable", job_id="", expected_version="",
                      owner="", expected_revision=None, keep_previous=None):
        return await self._run_install(self._install_files, target_dir, game_path, release, job_id,
                                       expected_version, owner, filename=filename, preserve_ini=preserve_ini,
                                       optipatcher=optipatcher, reframework_plan=reframework_plan,
                                       wiki_title=wiki_title, selected_entry=selected_entry, expected_setup=expected_setup,
                                       expected_revision=expected_revision, keep_previous=keep_previous)

    async def _run_install(self, action, target_dir, game_path, release, job_id, expected_version, owner, **options):
        """Keep one operation visible from preflight through the last wiki write."""
        if release not in ("stable", "nightly"):
            return {"ok": False, "error": nightly.NO_RELEASE}
        try:
            cache = await self._run(self._partial, target_dir, game_path or target_dir, owner)
        except (OSError, ValueError, RuntimeError) as exc:
            return {"ok": False, "error": str(exc)}
        if self._busy(cache):
            return {"ok": False, "error": nightly.BUSY}
        transfer = None
        if release == "nightly":
            job_id = job_id or secrets.token_hex(16)
            if (not isinstance(job_id, str) or not re.fullmatch(r"[a-zA-Z0-9_-]{8,80}", job_id)
                    or job_id in self._transfers):
                return {"ok": False, "error": nightly.BUSY}
            for old in list(self._transfers):
                if len(self._transfers) < 16:
                    break
                if self._transfers[old].status["stage"] in ("done", "cancelled", "error"):
                    del self._transfers[old]
            if len(self._transfers) >= 16:
                return {"ok": False, "error": nightly.BUSY}
            transfer = nightly.Transfer(expected_version)
            transfer.cache = cache
            self._transfers[job_id] = transfer
        self._installing[cache.game] = (cache.target, job_id if transfer else None)
        result = {}
        try:
            result = await action(target_dir, game_path, transfer, **options)
            if transfer and transfer.cancelled.is_set():
                result = {"ok": False, "error": nightly.CANCELLED}
            if transfer and transfer.verified and result.get("ok"):
                try:
                    await self._commit_io(cache.discard, transfer.verified)
                except (OSError, ValueError):
                    self.log.warning("Could not clear completed OptiScaler download")
            return result
        finally:
            if transfer:
                transfer.finish(bool(result.get("ok")))
            del self._installing[cache.game]

    async def _install_files(self, target_dir, game_path, transfer, filename, preserve_ini, optipatcher,
                             reframework_plan, wiki_title=None, selected_entry=None, expected_setup=None,
                             expected_revision=None, keep_previous=None):
        """Install OptiScaler, and REFramework first when the plan calls for it.

        A failed REFramework download does not fail the install. The two are
        separate mods and the OptiScaler half is still worth having on disk;
        what matters is that the failure is *reported*, because for these games
        an install without REF is one that will do nothing and say nothing.

        Only REFramework can be requested automatically by the wiki.
        Downloading OptiScaler v10 always requires an explicit selection.
        """
        if game_path and not await self._run(self._target_in_game, game_path, target_dir):
            return {"ok": False, "error": "현재 게임 안에 있는 설치 폴더를 선택하세요."}
        try:
            before = await self._run(self._installation_state, target_dir)
            await self._run(self._verify_wiki_snapshot, target_dir, expected_setup)
            manual = (await self._run(self.settings.setup_choices, game_path, _auto_key(game_path))
                      if game_path and not wiki_title else None)
            if expected_revision is not None:
                _WikiSnapshot(before[0], before[2], str(game_path) if game_path else None, manual).check_request(expected_revision)
            if (transfer and keep_previous is not None and installer.is_v10(before[1])
                    and transfer.expected != before[1]["optiscaler_version"]):
                await self._run(backups.check_slot, Path(target_dir), before[1], keep_previous)
                await self._run(self._check_eclipse_paths, target_dir, [backups.PREVIOUS])
        except Exception as exc:
            return {"ok": False, "error": str(exc)}
        patcher_source = await self._run(self.optipatcher_path) if optipatcher else None
        if optipatcher and not patcher_source:
            return {"ok": False, "error": "내장 OptiPatcher가 없거나 SHA-256 검증에 실패했습니다."}
        ref_result = {"required": False, "installed": False, "error": None}
        ref_files = None
        ref_revision = None
        if reframework_plan and reframework_plan.get("required"):
            ref_result["required"] = True
        # Only plans with an approved automatic build may download files.
        # A manual/pd-upscaler requirement remains visible without a fetch.
        if reframework_plan and reframework_plan.get("automatic"):
            try:
                ref_files, ref_revision = await self._prepare_reframework(reframework_plan)
            except Exception as exc:
                self.log.warning("REFramework download failed for %s: %s", target_dir, exc)
                ref_result["error"] = str(exc)
        scratch = None
        try:
            version = OPTISCALER_VERSION
            if transfer:
                transfer.installed = (before[1] or {}).get("optiscaler_version")
                # Nightlies have private scratch space. Never block the bundled payload cache.
                self.runtime_dir.mkdir(parents=True, exist_ok=True)
                scratch = tempfile.TemporaryDirectory(prefix=".opti-v10-", dir=self.runtime_dir)
                payload_root, version = await self._commit_io(nightly.prepare, scratch.name, self.log, transfer)
            else:
                payload_root = await self.ensure_payload()
            async with self._mutation_lock:
                if game_path and not await self._run(self._target_in_game, game_path, target_dir):
                    return {"ok": False, "error": "설치 준비 중 게임 폴더가 변경되었습니다. 목록을 다시 읽어 주세요."}
                if wiki_title and game_path:
                    await self._run(self._check_selection, game_path, selected_entry)
                    await self._run(self._verify_wiki_snapshot, target_dir, expected_setup)
                    problem = await self._run(self._auto_target_error, game_path, target_dir, wiki_title, installing=True)
                    if problem:
                        return {"ok": False, "error": problem}
                if before != await self._run(self._installation_state, target_dir):
                    return {"ok": False, "error": "준비 중 설치 기록이나 게임 파일이 변경되었습니다. 게임 정보를 다시 열고 설치하세요."}
                await self._run(self._check_eclipse_files, target_dir, filename, bool(ref_files), optipatcher,
                                payload_root, version)
                # A manual install must remember its folder even if the panel closes mid-write.
                def commit():
                    if manual is not None and manual != self.settings.setup_choices(game_path, _auto_key(game_path)):
                        raise ValueError("게임의 설치 폴더 또는 자동 설정이 변경되었습니다. 게임 정보를 다시 열어 주세요.")
                    installed = installer.install(
                        target_dir, payload_root, filename, preserve_ini, self.log, self.live_asi_path(),
                        patcher_source, ref_files, ref_revision, check_paths=self._check_eclipse_paths, version=version,
                        keep_previous=keep_previous,
                    )
                    installed["revision"] = installer.install_revision(target_dir)
                    if manual is not None:
                        try:
                            self.settings.set_install_mode(game_path, target_dir, _auto_key(game_path), None, expected=manual)
                        except OSError as exc:
                            installed["target_error"] = str(exc)
                    return installed

                if transfer:
                    transfer.report("installing")
                result = await self._commit_io(commit)
                if wiki_title:
                    after = await self._run(self._wiki_snapshot, target_dir)
                    # The file operation itself does not own or update UI choices.
                    # Keep the earlier choices until the final settings commit.
                    result["_wiki_snapshot"] = (after._replace(game_path=expected_setup.game_path,
                                                              choices=expected_setup.choices)
                                                if expected_setup is not None else after)
            if ref_result["required"]:
                installed = result.get("reframework", {})
                ref_result["installed"] = bool(installed.get("installed"))
                ref_result["error"] = ref_result["error"] or installed.get("error")
                result["reframework"] = {**installed, **ref_result}
            # The installer commits the ASI, INI switch and ownership together.
            patcher = result.get("optipatcher") or {}
            if patcher.get("installed"):
                result["asi_loading_enabled"] = not bool(patcher.get("error"))
            return {"ok": True, **result, "version": version}
        except Exception as exc:  # surfaced verbatim in the UI
            if transfer and transfer.cancelled.is_set():
                return {"ok": False, "error": nightly.CANCELLED}
            self.log.exception("install failed for %s", target_dir)
            return {"ok": False, "error": str(exc)}
        finally:
            if scratch is not None:
                try:
                    scratch.cleanup()
                except OSError:
                    self.log.warning("Could not remove the temporary Nightly download directory")

    @staticmethod
    def _check_launch_backup(target_dir, expected):
        record = installer.read_launch_record(target_dir)
        if not isinstance(expected, str) or not record["recorded"] or record["value"] != expected:
            raise ValueError("시작 옵션 백업이 바뀌었습니다. 게임 정보를 다시 열어 주세요.")

    @staticmethod
    def _check_install_revision(target_dir, expected):
        if expected != installer.install_revision(target_dir):
            raise ValueError("설치 파일이나 기록이 변경되었습니다. 게임 정보를 다시 열고 확인하세요.")

    @staticmethod
    def _config_revision(target_dir):
        """Fingerprint one INI without treating routine log writes as edits."""
        path = Path(target_dir) / INI_NAME
        if path.is_symlink():
            raise ValueError("OptiScaler.ini가 연결된 파일입니다. 원본 경로를 확인하세요.")
        try:
            with path.open("rb") as stream:
                stat = os.fstat(stream.fileno())
                digest = hashlib.file_digest(stream, "sha256").hexdigest()
        except FileNotFoundError:
            return "missing"
        return f"{stat.st_dev}:{stat.st_ino}:{digest}"

    def _check_config_revision(self, target_dir, expected):
        current = self._config_revision(target_dir)
        if expected is not None and expected != current:
            raise ValueError("확인 중 설정 파일이 변경되어 작업을 중단했습니다. 최신 설정을 확인해 주세요.")
        return current

    async def preview_config_change(self, target_dir, revision=None):
        """Bind reset and removal to the file present when the dialog opened."""
        def work():
            current = installer.install_revision(target_dir)
            if revision is not None and current != revision:
                raise ValueError("설치 정보가 변경되었습니다. 게임 정보를 다시 열어 주세요.")
            recorded = installer.read_launch_record(target_dir)
            return {"ok": True, "revision": current, "ini_revision": self._config_revision(target_dir),
                    "recorded": recorded["value"] if recorded["recorded"] else None}

        try:
            return await self._run(work)
        except (OSError, ValueError) as exc:
            return {"ok": False, "error": str(exc)}

    async def uninstall(self, target_dir, remove_ini=True, launch_before=None, expected=None):
        # Keep the backup across the filesystem/Steam boundary. An empty
        # string is a real previous value and must survive a failed clear.
        def work():
            if expected is not None:
                # Even "keep current options" can consume a backup. Validate
                # exactly what the user saw, including the absence of a record.
                if not isinstance(expected, dict) or "recorded" not in expected:
                    raise ValueError("제거할 게임의 설치 정보를 다시 확인하세요.")
                self._check_install_revision(target_dir, expected.get("revision"))
                if remove_ini and "ini_revision" in expected:
                    if not expected["ini_revision"]:
                        raise ValueError("설정 파일을 다시 확인하세요.")
                    self._check_config_revision(target_dir, expected["ini_revision"])
                if expected["recorded"] is not None:
                    self._check_launch_backup(target_dir, expected["recorded"])
                else:
                    path = installer.launch_record_path(target_dir)
                    if path.exists() or path.is_symlink():
                        raise ValueError("시작 옵션 백업이 새로 생겼거나 읽을 수 없습니다. 게임 폴더의 백업을 확인하세요.")
            if launch_before is not None:
                self._check_launch_backup(target_dir, launch_before)
            return installer.uninstall(target_dir, remove_ini, self.log, keep_launch=launch_before is not None,
                                       check_paths=self._check_eclipse_paths)

        try:
            async with self._mutation_lock:
                result = await self._commit_io(work)
            return {"ok": True, **result}
        except Exception as exc:
            self.log.exception("uninstall failed for %s", target_dir)
            return {"ok": False, "error": str(exc)}

    async def finish_launch_restore(self, target_dir, expected):
        """Consume only the exact backup from an already removed installation."""
        def work():
            target = Path(target_dir)
            manifest = target / installer.MANIFEST_NAME
            if manifest.exists() or manifest.is_symlink() or installer.detect(target)["installed"]:
                raise ValueError("설치 상태가 바뀌어 시작 옵션 백업을 유지했습니다.")
            self._check_launch_backup(target, expected)
            installer.forget_launch_options(target)
            return {"ok": True}

        try:
            async with self._mutation_lock:
                return await self._commit_io(work)
        except (OSError, ValueError) as exc:
            return {"ok": False, "error": str(exc)}

    # -- configuration ---------------------------------------------------
    async def config_profiles(self, target_dir, game_path, name, action="list", slot=None, revision=None, label=None):
        try:
            root = Path(game_path).resolve(strict=True)
            target = Path(target_dir).resolve(strict=True)
            if not target.is_relative_to(root):
                raise ValueError("이 게임의 설치 폴더를 확인하세요.")
            planned = await self.get_auto_plan(name, [root.name], False, game_path)
            recommendation = planned.get("recommendation") or {}

            def verify_selection():
                if recommendation.get("settings_error"):
                    raise ValueError(recommendation["settings_error"])
                if recommendation.get("missing_pin"):
                    raise ValueError("고정한 위키 항목을 확인한 후 프로필을 다시 열어 주세요.")
                self._check_selection(game_path, recommendation.get("selected_entry"))
                if action == "restore":
                    self._check_eclipse_paths(target, [INI_NAME])

            async with self._mutation_lock:
                if action in ("save", "restore"):
                    await self._run(verify_selection)
                return await self._commit_io(profiles.process, self.settings.path.parent, target,
                                       planned["plan"], action, slot, revision, label,
                                       before_commit=verify_selection)
        except OSError:
            return {"ok": False, "error": "프로필 또는 설정 파일에 접근하지 못했습니다. 저장 공간과 권한을 확인하세요."}
        except (ValueError, RuntimeError, TypeError) as exc:
            return {"ok": False, "error": str(exc)}

    @staticmethod
    def _configured_sdk(target):
        """Verify the DX12 loader paired with the selected upscaler, without
        hashing the entire SDK for every INI read. Other settings stay editable
        when a game update temporarily locks either DLL.
        """
        build_id = None
        try:
            dll = installer.installed_upscaler(target)
            build_id = (fsr4build.identify(dll) or {}).get("id")
            if dll.is_symlink():
                return build_id, None
            manifest = installer.read_manifest(target)
            v10 = installer.is_v10(manifest)
            private = not v10 and dll.parent != target
            if dll.parent.is_symlink() or (not v10 and private != sdk_runtime.onimusha(target)):
                return build_id, None
            loader = dll.parent / ("amd_fidelityfx_loader_dx12.dll" if v10 else "amd_fidelityfx_dx12.dll")
            if v10:
                installer._check_install_record(target, manifest)
                # A newer official pair can match the installed release without
                # matching the pinned 4.1.2 Lite preset. Never bless a local edit.
                for path in (dll, loader):
                    name = path.relative_to(target).as_posix()
                    if (not path.is_file() or path.is_symlink()
                            or path.stat().st_size != manifest["payload_sizes"].get(name)
                            or sdk_runtime.digest(path) != manifest["payload_sha256"].get(name)):
                        return build_id, None
            if build_id != fsr4build.FSR4_BUNDLED_BUILD_ID and (v10 or not fsr4build.is_fast_lite({"id": build_id})):
                return build_id, "nightly_other" if v10 else None
            checksum, size = sdk_runtime.FILES["amd_fidelityfx_dx12.dll"]
            if (not loader.is_symlink() and loader.is_file() and loader.stat().st_size == size
                    and sdk_runtime.digest(loader) == checksum):
                return build_id, "nightly" if v10 else "onimusha" if private else "standard"
            if v10:
                return build_id, "nightly_other"
        except (OSError, ValueError):
            pass
        return build_id, None

    async def read_config(self, target_dir):
        def work():
            path = Path(target_dir) / INI_NAME
            if not path.is_file():
                return {"ok": False, "error": "OptiScaler.ini 파일을 찾지 못했습니다.", "values": {}}
            try:
                revision = installer.install_revision(path.parent)
                # The first SDK identification can take time on external storage.
                # Read the small INI afterwards and bind its values to the same file.
                build_id, sdk = self._configured_sdk(path.parent)
                before = self._config_revision(path.parent)
                if before == "missing":
                    return {"ok": False, "values": {}, "error": "OptiScaler.ini 파일을 찾지 못했습니다."}
                ini = IniFile(path)
                values = ini.to_dict()
                if not ini.has_settings(values):
                    return {"ok": False, "error": ini.read_error or "OptiScaler.ini가 비어 있거나 읽을 수 있는 설정이 없습니다. 설정을 초기화하거나 다시 설치하세요.", "values": {}}
                values = self._visible_values(path.parent, values)
                modified = path.stat().st_mtime
                self._check_install_revision(path.parent, revision)
                self._check_config_revision(path.parent, before)
            except (OSError, ValueError) as exc:
                return {"ok": False, "values": {}, "error": str(exc)}
            return {
                "ok": True,
                "revision": revision,
                "path": str(path),
                "values": values,
                "modified": modified,
                "fsr4_build": build_id,
                "fsr4_sdk": sdk,
            }

        return await self._run(work)

    @staticmethod
    def _visible_values(target, values):
        """Settings as the panels list them, including options new to this v10 build."""
        manifest = installer.read_manifest(target)
        return nightly.with_template(values, manifest) if installer.is_v10(manifest) else values

    @classmethod
    def _check_option_values(cls, ini, changes, expected):
        # A slider can wait in the panel while another tool writes the INI.
        # Compare just the controls being changed and their dependent keys.
        if not isinstance(expected, dict) or not isinstance(expected.get("values"), dict):
            raise ValueError("설정 정보를 다시 읽어 주세요.")
        keys = {(item["section"], item["key"]) for item in changes}
        if ("FrameGen", "FGOutput") in keys:
            keys.add(("FrameGen", "FTInput"))
        if ("FrameGen", "FTInput") in keys:
            keys.add(("FrameGen", "FGOutput"))
        current = cls._visible_values(ini.path.parent, ini.to_dict())
        # Another queued edit may have changed the destination or verbosity
        # after the monitor prepared its toggle but before the lock was free.
        if "logging_revision" in expected and expected["logging_revision"] != monitor.logging_revision(
                expected.get("revision"), current.get("Log", {})):
            raise ValueError("로그 설정이 변경되었습니다. 다시 확인하세요.")
        before = {".".join(option_name(*field.partition(".")[::2])): value
                  for field, value in expected["values"].items()}
        for section, key in keys:
            field = f"{section}.{key}"
            if field not in before or before[field] != current.get(section, {}).get(key):
                raise ValueError(f"{field} 값이 변경되어 저장하지 않았습니다. 최신 설정을 확인해 주세요.")

    @staticmethod
    def _named_changes(changes):
        """Changes under the schema's names, and the caller's spelling of each for the reply."""
        named, asked = [], {}
        for change in changes:
            name = option_name(change["section"], change["key"])
            asked[name] = change["section"], change["key"]
            named.append({**change, "section": name[0], "key": name[1]})
        return named, asked

    async def write_config(self, target_dir, changes, push_live=True, *, wiki_selection=None, wiki_snapshot=None, expected=None):
        """changes: [{section, key, value}] — value None/'' means 'auto'.

        ``automatic: True`` marks a value that a preset brought along and the
        user never saw. Without it every value counts as the user's choice.

        Only a list keeps '': OptiScaler reads it as nothing selected there.

        ``push_live`` is off for writes that only record what the running game
        has already been told directly; pushing them again would re-send the
        same change through a path that does not mean the same thing.
        """
        def work():
            path = Path(target_dir) / INI_NAME
            if not path.is_file():
                return {"ok": False, "error": "OptiScaler.ini 파일을 찾지 못했습니다."}
            ini = IniFile(path)
            if not ini.has_settings():
                raise ValueError(ini.read_error or "OptiScaler.ini가 비어 있거나 읽을 수 있는 설정이 없습니다. 설정을 초기화하거나 다시 설치하세요.")
            if not isinstance(changes, list) or any(
                    not isinstance(item, dict) or "value" not in item
                    or not all(isinstance(item.get(k), str) and item[k] for k in ("section", "key"))
                    or not isinstance(item["value"], (str, int, float, type(None)))
                    for item in changes):
                raise ValueError("저장할 설정의 이름과 값을 확인하세요.")
            edits, asked = self._named_changes(changes)
            if wiki_selection:
                self._verify_wiki_snapshot(target_dir, wiki_snapshot)
            if expected is not None:
                self._check_option_values(ini, edits, expected)
                self._check_install_revision(target_dir, expected.get("revision"))
            manifest = installer.read_manifest(target_dir)
            installer._check_sdk_layout(Path(target_dir), manifest)
            v10 = installer.is_v10(manifest)
            compatibility = (sdk_runtime.v10_compatibility(target_dir) if v10
                             else sdk_runtime.compatibility_defaults(target_dir))
            model_key = "Fsr4Model" if v10 else "Fsr4ForceEnableInt8"
            # The faster Lite DLLs hold a single INT8 model, selected with 1.
            fast_lite = not v10 and fsr4build.is_fast_lite((manifest or {}).get("fsr4_build"))
            lite_preset = any(
                change.get("section") == "FSR" and change.get("key") == model_key
                and str(change.get("value")) in (("1", "3") if fast_lite else ("3",)) for change in edits
            )
            applied = []
            rejected = []
            if v10:
                ini.drop_stale_note(*sdk_runtime.V10_ONLY)
            final_output = ini.get("FrameGen", "FGOutput", "auto").lower()
            for change in edits:
                if (change.get("section"), change.get("key")) == ("FrameGen", "FGOutput"):
                    proposed = str(change.get("value") or "auto")
                    output_meta = SCHEMA[("FrameGen", "FGOutput")]
                    if v10:
                        output_meta, proposed = nightly.setting("FrameGen", "FGOutput", proposed, output_meta)
                    if _valid(output_meta, proposed):
                        final_output = proposed
            for change in edits:
                section, key = change["section"], change["key"]
                meta = SCHEMA.get((section, key))
                if v10 and not nightly.offers(manifest, section, key):
                    meta = None
                elif v10:
                    meta, _ = nightly.setting(section, key, "auto", meta)
                empty = "" if change["value"] == "" and meta and meta["type"] == "list" else "auto"
                value = empty if change["value"] in (None, "") else str(change["value"])
                if lite_preset and ((v10 and (section, key, value) == ("Upscalers", "VulkanUpscaler", "ffx_12"))
                                    or (not v10 and value == sdk_runtime.DEFAULTS.get(section, {}).get(key))):
                    value = compatibility.get(section, {}).get(key, value)
                if (section, key) == ("Spoofing", "SpoofedVendorId"):
                    value = value.lower()
                if fast_lite and (section, key, value) == ("FSR", "Fsr4ForceEnableInt8", "3"):
                    value = "1"
                if v10 and meta:
                    meta, value = nightly.setting(section, key, value, meta)
                xe_only = (section, key, value) == ("FrameGen", "FTInput", "2")
                if not meta or not _valid(meta, value) or (xe_only and final_output != "xefg"):
                    rejected.append({"section": section, "key": key, "value": value})
                    continue
                name = nightly.spelling(manifest, section, key) if v10 else (section, key)
                if v10 and (section, key) == sdk_runtime.V10_ONLY:
                    before = ini.get(section, key, "auto").lower()
                    # Saving the same values by hand is a choice. Only the Lite
                    # preset says that nobody picked this one.
                    if not (lite_preset and change.get("automatic") is True and value == "true" and any(
                            (c["section"], c["key"], c["value"]) == ("Upscalers", "Dx12Upscaler", "ffx")
                            for c in edits)):
                        ini.set(*name, value)
                        ini.keep(section, key)
                    elif before in ("true", "1"):
                        ini.set(*name, value)  # Already on, for whatever reason it was.
                    else:
                        ini.set_automatic(*name, "false" if before in ("false", "0") else "auto")
                else:
                    ini.set(*name, value)
                applied.append({"section": section, "key": key, "value": value})
            if (v10 and any(c["section"] == "FSR" and c["key"] in ("Fsr4Model", "Fsr4GpuSupport")
                            for c in applied) and nightly.model_conflict(ini)):
                raise ValueError(nightly.CONFLICT)
            if (final_output != "xefg" and ini.get("FrameGen", "FTInput") == "2"
                    and any(c["section"] == "FrameGen" and c["key"] == "FGOutput" for c in applied)):
                ini.set("FrameGen", "FTInput", "auto")
                applied.append({"section": "FrameGen", "key": "FTInput", "value": "auto"})
            for item in (*applied, *rejected):
                item["section"], item["key"] = asked.get((item["section"], item["key"]), (item["section"], item["key"]))
            if wiki_selection and rejected:
                # A wiki plan is one operation. Keep the original INI when even
                # one item fails validation. Manual controls can still save independently.
                return {"ok": False, "applied": [], "rejected": rejected,
                        "error": "위키 설정 중 유효하지 않은 항목이 있어 기존 설정을 유지했습니다."}
            if applied:
                self._check_eclipse_paths(target_dir, [INI_NAME])
                if wiki_selection:
                    def recheck_wiki():
                        self._verify_wiki_write(*wiki_selection, target_dir)
                        self._verify_wiki_snapshot(target_dir, wiki_snapshot)
                    ini.save(before_commit=recheck_wiki)
                elif expected is not None:
                    ini.save(before_commit=lambda: self._check_install_revision(target_dir, expected["revision"]))
                else:
                    ini.save()
            return {"ok": True, "applied": applied, "rejected": rejected,
                    "written_at": time.time()}

        try:
            async with self._mutation_lock:
                result = await self._commit_io(work)
        except (OSError, ValueError) as exc:
            return {"ok": False, "error": str(exc), "applied": [], "rejected": []}

        # The INI is the record of intent, but OptiScaler only reads it at
        # startup. If the live-control plugin is attached, push the same change
        # into the running game so it takes effect now instead of next launch.
        if push_live and self.live_asi_path() and result.get("ok") and result.get("applied"):
            def push():
                # Only claim a live change when the in-game plugin is actually
                # answering; otherwise the command file would sit unread and the
                # user would be told the change took effect when it did not.
                state = live.status(target_dir)
                if not state.get("attached"):
                    return {"ok": True, "sent": False, "reason": state.get("state"),
                            "attached": False}
                outcome = live.apply_changes(target_dir, result["applied"])
                outcome["attached"] = True
                outcome["can_switch_upscaler"] = state.get("can_switch_upscaler", False)
                return outcome

            result["live"] = await self._run(push)
        return result

    async def reset_config(self, target_dir, revision=None, ini_revision=None):
        """Restore defaults from the installed release without fetching an update."""
        try:
            target = Path(target_dir)
            destination = target / INI_NAME

            def snapshot():
                installer.require_game_stopped(target, "설정을 초기화하기 전에 게임을 종료하세요.")
                if revision is not None:
                    self._check_install_revision(target, revision)
                manifest = installer.read_manifest(target)
                installer._check_install_record(target, manifest)
                installer._check_sdk_layout(target, manifest)
                installer.require_base_runtime(target, manifest)
                return manifest or {}, self._check_config_revision(target, ini_revision)

            # Preparation verifies a large payload. A concurrent edit or uninstall
            # during that wait invalidates the user's earlier confirmation.
            before = await self._run(snapshot)
            v10 = installer.is_v10(before[0])
            payload_root = None if v10 else Path(await self.ensure_payload())

            def work():
                manifest, _ = before
                self._check_eclipse_paths(target, [INI_NAME])
                with tempfile.TemporaryDirectory(prefix=".decky-reset-", dir=target) as temp:
                    staged = Path(temp) / INI_NAME
                    if v10:
                        template = manifest.get("v10_ini")
                        if not isinstance(template, str) or len(template) > 1024**2:
                            raise ValueError(nightly.LAYOUT)
                        staged.write_bytes(template.encode("utf-8"))
                    else:
                        staged.write_bytes((payload_root / INI_NAME).read_bytes())
                    ini = IniFile(staged)
                    if v10 and not nightly.valid_template(ini):
                        raise ValueError(nightly.LAYOUT)
                    if v10:
                        sdk_runtime.apply_v10_defaults(ini, target)
                    else:
                        ini.update(sdk_runtime.defaults_for(target))
                    selected = manifest.get("fsr4_build")
                    if selected:
                        build = fsr4build.find(selected.get("id"))
                        dll = installer.installed_upscaler(target)
                        if not build or not dll.is_file() or sha256(dll) != build["file_sha256"]:
                            raise ValueError("선택한 FSR 4 파일을 확인할 수 없습니다. FSR 4 설정에서 빌드를 복원한 뒤 다시 시도하세요.")
                        ini.update({"FSR": fsr4build.ini_settings(build)})
                    patcher = installer.patcher_rel(manifest)
                    options = manifest.get("patcher_ini")
                    if patcher in (manifest.get("files") or []) and (target / patcher).is_file():
                        # Removing the patcher later must lead back to these
                        # defaults, not to the values that are reset here.
                        options = installer._set_patcher_options(
                            ini, {**manifest, "patcher_ini": {**options, "values": {}} if options else None},
                            (target / patcher).parent)
                    ini.save()
                    def recheck():
                        if snapshot() != before:
                            raise ValueError("설치 정보나 설정 파일이 변경되어 초기화를 중단했습니다. 새로고침 후 다시 확인하세요.")

                    installer.atomic_copy(staged, destination, before_commit=recheck)
                changed = options != manifest.get("patcher_ini")
                if changed:
                    try:
                        installer._write_manifest(target, dict(manifest, patcher_ini=options))
                    except OSError as exc:
                        self.log.warning("could not update the OptiPatcher record of %s: %s", target, exc)
                return {"ok": True, "path": str(destination), "install_changed": changed}

            async with self._mutation_lock:
                return await self._commit_io(work)
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

    # -- live control ----------------------------------------------------
    def live_asi_path(self):
        """Live writes are disabled until the 0.9.5 State ABI is validated."""
        return None

    def reframework_cache(self):
        """Where downloaded REFramework builds are kept between installs.

        Under the runtime directory, so setting up a second Resident Evil game
        is a copy rather than a second 13 MB download on a handheld connection —
        and so it goes when the plugin does.
        """
        return self.runtime_dir / "reframework"

    async def get_reframework_status(self, target_dir, game_path=None, name=None,
                                     extra_names=None):
        """Whether this game needs REFramework, and whether it has it.

        Both halves in one answer, because either alone is unreadable: "present"
        means nothing for a game that does not want it, and "required" means
        nothing without knowing whether it is already there.
        """
        wanted = None
        if name or game_path:
            planned = await self.get_auto_plan(name or Path(target_dir).name, extra_names,
                                               False, game_path)
            wanted = planned["plan"].get("reframework")
        manifest = await self._run(installer.read_manifest, target_dir) or {}
        return await self._run(reframework.status, target_dir, wanted or {},
                               manifest.get("reframework_revision"))

    async def install_reframework(self, target_dir, game_path=None, name=None,
                                  extra_names=None):
        """Add REFramework to a game that is already set up, or retry a failure.

        Separate from the install for the same reason OptiPatcher is: a download
        over a handheld's connection is the part that fails, and having to
        reinstall OptiScaler to retry it would be a poor answer to a flaky
        network.
        """
        try:
            planned = await self.get_auto_plan(name or Path(target_dir).name, extra_names,
                                               False, game_path)
            wanted = planned["plan"].get("reframework")
            if game_path and not await self._run(self._target_in_game, game_path, target_dir):
                return {"ok": False, "error": "현재 게임 안에 있는 설치 폴더를 선택하세요."}
            if not wanted or not wanted.get("required"):
                return {"ok": False, "error": "이 게임의 위키 항목에는 REFramework 설치 요구 사항이 없습니다."}
            if not wanted.get("automatic"):
                return {"ok": False, "error": wanted.get("reason") or
                        "이 게임의 REFramework를 자동으로 다운로드할 수 없습니다.",
                        "page": wanted.get("page")}
            selected = planned.get("recommendation", {}).get("selected_entry")
            title = planned["plan"].get("game")
            if planned["plan"].get("blocked_reason"):
                return {"ok": False, "error": planned["plan"]["blocked_reason"]}
            await self._run(self._verify_wiki_write, game_path, selected, title, target_dir)
            before = await self._run(self._installation_state, target_dir, retry=True)
            files, revision = await self._prepare_reframework(wanted)
            async with self._mutation_lock:
                await self._run(self._verify_wiki_write, game_path, selected, title, target_dir)
                if before != await self._run(self._installation_state, target_dir, retry=True):
                    return {"ok": False, "error": "준비 중 설치 기록이나 DLL이 변경되었습니다. REFramework 상태를 다시 확인하세요."}
                await self._run(self._check_eclipse_paths, target_dir,
                                [installer.MANIFEST_NAME, INI_NAME, *(Path(f).name for f in files)])
                result = await self._commit_io(installer.add_files, target_dir, files, self.log,
                                         revision)
            if not result.get("ok"):
                return {"ok": False, "error": result.get("error")}
            status = await self._run(reframework.status, target_dir, wanted, revision)
            if not status.get("installed"):
                return {**result, "ok": False, "error": "설치한 REFramework 파일을 확인할 수 없습니다.", "status": status}
            return {**result, "installed": True, "status": status}
        except Exception as exc:
            self.log.exception("REFramework install failed for %s", target_dir)
            return {"ok": False, "error": str(exc)}

    async def remove_reframework(self, target_dir):
        """Take REFramework back out without touching OptiScaler.

        The isolation test a game that will not boot needs. Two mods went into
        that folder and either could be the one at fault; being able to remove
        one of them is the difference between a bug report and an answer.
        """
        try:
            async with self._mutation_lock:
                await self._run(installer.require_game_stopped, target_dir)
                await self._run(self._check_eclipse_paths, target_dir, [REFRAMEWORK_DLL, installer.MANIFEST_NAME])
                result = await self._commit_io(installer.remove_files, target_dir,
                                         [REFRAMEWORK_DLL], self.log)
            return {"ok": True, **result}
        except Exception as exc:
            self.log.exception("REFramework removal failed for %s", target_dir)
            return {"ok": False, "error": str(exc)}

    def optipatcher_path(self):
        """Return a verified bundled asset only."""
        candidate = self.plugin_dir / "bin" / OPTIPATCHER_NAME
        try:
            if candidate.is_file() and sha256(candidate) == OPTIPATCHER_SHA256:
                return str(candidate)
        except OSError:
            pass
        return None

    async def get_optipatcher_status(self, target_dir):
        def work():
            manifest = installer.read_manifest(target_dir) or {}
            installer._check_install_record(Path(target_dir), manifest)
            relative = installer.patcher_rel(manifest)
            installed_path = Path(target_dir) / relative
            installed = installed_path.is_file()
            setting = IniFile(Path(target_dir) / INI_NAME).get("Plugins", "LoadAsiPlugins", "")
            # A file on disk is not proof of injection. Report only explicit choices.
            asi_loading = {"true": True, "false": False}.get(setting.lower())
            try:
                matches = installed and sha256(installed_path) == OPTIPATCHER_SHA256
            except OSError:
                matches = False
            return {
                "available": self.optipatcher_path() is not None,
                "installed": installed,
                "managed": relative in (manifest.get("files") or []),
                "needs_update": installed and not matches,
                "asi_loading": asi_loading,
                "version": OPTIPATCHER_VERSION if matches else None,
                "bundled_version": OPTIPATCHER_VERSION,
            }

        return await self._run(work)

    async def install_optipatcher(self, target_dir, enabled=True):
        """Use the same backup and restore path as a full plugin install."""
        try:
            async with self._mutation_lock:
                source = await self._run(self.optipatcher_path) if enabled else None
                if enabled and not source:
                    return {"ok": False, "error": "내장 OptiPatcher가 없거나 SHA-256 검증에 실패했습니다."}
                manifest = await self._run(installer.read_manifest, target_dir)
                affected = [installer.patcher_rel(manifest), installer.MANIFEST_NAME]
                if enabled or (manifest or {}).get("patcher_ini"):
                    affected.append(INI_NAME)
                await self._run(self._check_eclipse_paths, target_dir, affected)
                return await self._commit_io(installer.set_optipatcher, target_dir, source, self.log)
        except Exception as exc:
            self.log.exception("optipatcher change failed for %s", target_dir)
            return {"ok": False, "error": str(exc)}

    async def get_live_status(self, target_dir):
        """Whether settings can currently be changed without a restart."""
        source = self.live_asi_path()
        report = await self._run(live.status, target_dir, source)
        report["asi_available"] = source is not None
        report.update(attached=False, ready=False, can_switch_upscaler=False, state="restart_required")
        report["live_keys"] = []
        return report

    async def install_live(self, target_dir):
        """Add live control to a game OptiScaler is already installed in."""
        source = self.live_asi_path()
        if not source:
            return {"ok": False, "error": "0.9.5 실시간 제어는 비활성화되어 있습니다. 설정 저장 후 게임을 재시작하세요."}
        result = await self._run(live.install_asi, target_dir, source, self.log)
        if result.get("ok"):
            await self.write_config(target_dir, live.ini_requirements())
            result["load_enabled"] = await self._run(live.load_enabled, target_dir)
        return result

    async def switch_upscaler(self, target_dir, code):
        return {"ok": False, "error": "0.9.5에서는 설정 저장 후 게임을 재시작해 적용하세요."}

    async def get_live_log(self, target_dir, lines=40):
        return {"lines": await self._run(live.log_tail, target_dir, lines)}

    # -- monitoring ------------------------------------------------------
    async def get_monitor(self, target_dir):
        def work():
            try:
                revision = installer.install_revision(target_dir)
            except OSError:
                revision = None
            report = monitor.status(target_dir, installation=revision)
            if not revision and not report.get("config_error"):
                report["config_error"] = "설치 상태를 확인할 수 없습니다. 게임 폴더를 확인하세요."
            return report
        return await self._run(work)

    async def clear_log(self, target_dir, revision=None):
        try:
            async with self._mutation_lock:
                cleared = await self._commit_io(monitor.clear_log, target_dir, revision)
            return {"ok": cleared}
        except OSError:
            return {"ok": False}

    async def set_logging(self, target_dir, enabled, revision=None):
        """Preserve advanced log choices and reject stale monitor actions."""
        if not isinstance(enabled, bool):
            return {"ok": False, "error": "로그 기록 설정을 확인하세요."}

        def prepare():
            installation = installer.install_revision(target_dir)
            ini = IniFile(Path(target_dir) / INI_NAME)
            settings = ini.to_dict().get("Log", {})
            if revision is not None and revision != monitor.logging_revision(installation, settings):
                raise ValueError("설치 상태 또는 로그 설정이 변경되었습니다. 다시 확인하세요.")
            options = {"LogToFile": "true" if enabled else "false"}
            # The release defaults to Trace. Use Info for first-time diagnostics,
            # but leave explicit levels and the chosen output location untouched.
            if enabled and settings.get("LogLevel", "auto").lower() in ("auto", ""):
                options["LogLevel"] = "2"
            expected = {"revision": installation,
                        "logging_revision": monitor.logging_revision(installation, settings),
                        "values": {"Log."+key: settings.get(key) for key in options}}
            changes = [{"section": "Log", "key": key, "value": value} for key, value in options.items()]
            return changes, expected

        try:
            changes, expected = await self._run(prepare)
        except (OSError, ValueError) as exc:
            return {"ok": False, "error": str(exc)}
        return await self.write_config(target_dir, changes, expected=expected)


def _auto_key(game_path):
    """Preference key holding whether one game is in automatic mode."""
    return f"auto_mode:{game_path}"
