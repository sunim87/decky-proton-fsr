"""Install, detect and remove OptiScaler inside a game directory.

Mirrors what the official setup_linux.sh does — copy the release next to the
game executable and rename OptiScaler.dll to a proxy filename the game already
loads — but records a manifest and stashes every displaced file in a visible
backup folder, so an uninstall can put the game back exactly as it was.
"""

import errno
import hashlib
import json
from contextlib import contextmanager, suppress
import os
import re
import shutil
import time
import tempfile
import stat
from functools import lru_cache, partial
from pathlib import Path

from . import fsr4build, live, recovery, schema, sdk_runtime, ref_menu
from .inifile import SECTION_RE, IniConflict, IniFile, record_write, sync_directory
from .payload import sha256
from .constants import (
    OPTIPATCHER_NAME,
    OPTIPATCHER_SHA256,
    BACKUP_DIR,
    FFX_UPSCALER_DLL,
    FSR4_MIN_SDK_VERSION,
    DEFAULT_PROXY,
    FSR4_SOURCE_HINTS,
    FSR4_SUPPORT_FILES,
    INI_NAME,
    LAUNCH_RECORD_NAME,
    LOG_NAME,
    MANIFEST_NAME,
    OPTISCALER_VERSION,
    PAYLOAD_DIRS,
    PAYLOAD_FILES,
    PROXY_FILENAMES,
    REFRAMEWORK_DLL,
    REFRAMEWORK_NIGHTLY_DLL_SHA256,
    REFRAMEWORK_NIGHTLY_REVISION,
    REFRAMEWORK_PD_PLUGIN,
    RUNTIME_ARTIFACTS,
)

# Suffix used by v0.1 of this plugin, still restored on uninstall.
LEGACY_BACKUP_SUFFIX = ".decky-optiscaler.bak"
DLL_MARKER = b"OptiScaler"
MIN_OPTISCALER_SIZE = 4 * 1024 * 1024
PATCHER_REL = f"{live.PLUGIN_SUBDIR}/{OPTIPATCHER_NAME}"
CLEANUP_ARTIFACTS = (*RUNTIME_ARTIFACTS, "remove_optiscaler.sh")


def is_v10(manifest):
    return str((manifest or {}).get("optiscaler_version", "")).startswith("10.")


def patcher_rel(manifest):
    return f"OptiScaler/{PATCHER_REL}" if is_v10(manifest) else PATCHER_REL


_backup_name = recovery.backup_name


def _nonempty_file(path):
    try:
        info = path.stat()
        return stat.S_ISREG(info.st_mode) and info.st_size > 0
    except OSError:
        return False


def _looks_like_optiscaler(path):
    """True if a proxy-named file is really an OptiScaler build."""
    try:
        if path.stat().st_size < MIN_OPTISCALER_SIZE:
            return False
        with open(path, "rb") as handle:
            tail = b""
            while chunk := handle.read(1 << 20):
                if DLL_MARKER in chunk or DLL_MARKER in tail + chunk[:len(DLL_MARKER) - 1]:
                    return True
                tail = chunk[1 - len(DLL_MARKER):]
            return False
    except OSError:
        return False


def _manifest_object(pairs):
    # Duplicate keys would silently orphan the earlier list of original files.
    data = dict(pairs)
    if len(data) != len(pairs):
        raise ValueError("Duplicate OptiScaler manifest key")
    return data


def install_revision(target_dir):
    """Identify an install across confirmations, even after an in-place repair.

    Keep INI edits and Steam backup writes independent of the install identity.
    Folder timestamps also change whenever a log is written or a file is saved.
    """
    target = Path(target_dir).resolve()
    folder = target.stat()
    identity = [str(target), folder.st_dev, folder.st_ino]
    for name in (*PROXY_FILENAMES, REFRAMEWORK_DLL, MANIFEST_NAME):
        path = target / name
        try:
            info = path.lstat()
        except FileNotFoundError:
            continue
        identity.append((name, info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_mode))
        if name == MANIFEST_NAME and stat.S_ISREG(info.st_mode):
            identity.append(sha256(path))
    return hashlib.sha256(json.dumps(identity).encode("ascii")).hexdigest()


def read_manifest(target_dir):
    path = Path(target_dir) / MANIFEST_NAME
    if not path.is_file():
        return None
    try:
        value = json.loads(path.read_text(encoding="utf-8-sig"), object_pairs_hook=_manifest_object)
    except (OSError, ValueError, RecursionError):
        return None
    return value if isinstance(value, dict) else None


def _proxy_changed(target, manifest, *, quick=False):
    """A missing proxy can be repaired. A different file belongs to the user."""
    name = manifest.get("filename")
    if name not in PROXY_FILENAMES:
        return False
    path = target / name
    try:
        info = path.lstat()
    except FileNotFoundError:
        return False
    if not stat.S_ISREG(info.st_mode):
        return True
    if not info.st_size:
        return False
    # Skip reading large untouched DLLs in the library. Details and file
    # operations always verify contents, even if timestamps were preserved.
    installed = manifest.get("installed_at")
    if (quick and info.st_size >= MIN_OPTISCALER_SIZE and isinstance(installed, (int, float))
            and max(info.st_ctime, info.st_mtime) <= installed):
        return False
    hashes = manifest.get("payload_sha256", {})
    if not isinstance(hashes, dict):
        return True
    if name in hashes:
        return sdk_runtime.digest(path) != hashes[name]
    return not _looks_like_optiscaler(path)


def _replacement_manifest(target):
    """Only full replacement/removal can reconcile an omitted proxy.

    Other operations, especially restoring an SDK or applying a profile,
    must always see the recorded list and require complete ownership.
    """
    manifest = read_manifest(target)
    _check_install_record(target, manifest)
    if not manifest or manifest.get("sdk24"):
        return manifest
    if _proxy_changed(target, manifest):
        raise ValueError("설치 기록과 DLL이 다릅니다. 파일을 덮어쓰지 않았습니다. 게임 폴더를 확인하세요.")
    proxy = manifest.get("filename")
    files = manifest["files"]
    if not proxy or any(p in files for p in PROXY_FILENAMES):
        return manifest
    dll = target / proxy
    # _check_install_record already validated the location of each backup.
    # If the proxy vanished, restore its displaced original on the switch.
    saved = manifest.get("backups", {}).get(proxy)
    if saved and not (backup_dir(target) / saved).is_file():
        raise ValueError(f"설치 기록과 원본 백업의 파일 형식이 다릅니다. {proxy}")
    if not dll.exists() and not dll.is_symlink():
        return dict(manifest, files=[*files, proxy]) if saved else manifest
    hashes = manifest.get("payload_sha256")
    if (not isinstance(hashes, dict) or not isinstance(hashes.get(proxy), str)
            or dll.is_symlink() or not _nonempty_file(dll) or sha256(dll) != hashes[proxy]):
        raise ValueError("설치 기록의 관리 목록에서 프록시를 확인할 수 없어 파일을 변경하지 않았습니다.")
    return dict(manifest, files=[*files, proxy])


def _check_install_record(target, manifest):
    """Do not treat unreadable tracking data as an untracked install."""
    root = target.resolve()
    stash = backup_dir(target)
    if (stash.is_symlink() or stash.resolve() != root / BACKUP_DIR
            or (stash.exists() and not stash.is_dir())):
        raise ValueError("OptiScaler 원본 백업 경로를 확인하세요.")
    if not (target / MANIFEST_NAME).exists():
        return
    if not manifest or manifest.get("plugin") != "decky-optiscaler":
        raise ValueError("OptiScaler 설치 기록을 읽을 수 없어 게임 파일 변경을 중단했습니다.")

    if not manifest.get("files") and not manifest.get("sdk24"):
        raise ValueError("OptiScaler 설치 기록에 파일 목록이 없어 게임 파일 변경을 중단했습니다.")
    if "filename" in manifest and manifest["filename"] not in PROXY_FILENAMES:
        raise ValueError("OptiScaler 설치 기록의 프록시 파일 이름을 확인하세요.")

    def check_path(name):
        if not isinstance(name, str) or not name:
            raise ValueError("Invalid OptiScaler manifest filename")
        relative = Path(name)
        if (relative.is_absolute() or ".." in relative.parts or not relative.parts
                or (root / relative).resolve() != root / relative):
            raise ValueError(f"Invalid OptiScaler manifest path: {name}")

    for field in ("files", "dirs"):
        names = manifest.get(field, [])
        if not isinstance(names, list):
            raise ValueError(f"Invalid OptiScaler manifest: {field}")
        for name in names:
            check_path(name)
    proxies = set(PROXY_FILENAMES).intersection(manifest.get("files", []))
    if proxies and "filename" in manifest and proxies != {manifest["filename"]}:
        raise ValueError(f"설치 기록과 관리 파일 목록의 프록시가 다릅니다. {manifest['filename']}")
    backups = manifest.get("backups", {})
    if not isinstance(backups, dict) or len(set(str(v) for v in backups.values())) != len(backups):
        raise ValueError("OptiScaler 원본 백업 목록을 확인하세요.")
    for name, saved in backups.items():
        check_path(name)
        expected = _backup_name(name) if is_v10(manifest) else Path(name).name
        if saved != expected or (stash / saved).is_symlink():
            raise ValueError(f"OptiScaler 원본 백업 경로를 확인하세요. {name}")
        if not (stash / saved).exists():
            raise FileNotFoundError(f"원본 백업을 찾을 수 없어 변경을 중단했습니다. {stash / saved}")
        if ((name in manifest.get("files", []) and not (stash / saved).is_file())
                or (name in manifest.get("dirs", []) and not (stash / saved).is_dir())):
            raise ValueError(f"설치 기록과 원본 백업의 파일 형식이 다릅니다. {name}")
    if is_v10(manifest) or "v10_ini" in manifest:
        _check_v10_record(manifest)


def _fingerprint(path):
    """Size and hash of one original, to recognise it again before it goes back."""
    return {"size": path.stat().st_size, "sha256": sha256(path)}


def _check_backup(saved, name, known):
    """Refuse to put back an original that is no longer what was set aside.

    Backups made by earlier versions have no fingerprint. Those are only
    refused when they cannot be a library at all, since an empty settings file
    may well have been empty from the start.
    """
    if saved.is_symlink() or not saved.is_file():
        return  # Folders and missing files have checks of their own.
    record = known.get(name) if isinstance(known, dict) else None
    if isinstance(record, dict):
        good = _fingerprint(saved) == {key: record.get(key) for key in ("size", "sha256")}
    elif name.lower().endswith((".dll", ".asi")):
        with saved.open("rb") as stream:
            good = stream.read(2) == b"MZ"
    else:
        good = True
    if not good:
        raise ValueError("원본 백업이 손상되어 변경을 중단했습니다. 게임 파일과 백업은 그대로입니다. "
                         f"백업을 같은 게임 버전의 원본으로 바꾼 뒤 다시 시도하세요. {saved}")


def _check_backups(target, manifest, names):
    for name in names:
        saved = (manifest.get("backups") or {}).get(name)
        if saved:
            _check_backup(backup_dir(target) / saved, name, manifest.get("backup_files"))


def _check_v10_record(manifest):
    # A partial record must not turn a changed library into an untracked
    # original, nor allow a stale root-level DLL to be deleted on removal.
    from . import nightly
    files = set(manifest["files"])
    required = {manifest.get("filename"), *nightly.LIBRARIES}
    live_rel = f"{live.PLUGIN_SUBDIR}/{live.ASI_NAME}"
    optional = {INI_NAME, patcher_rel(manifest), REFRAMEWORK_DLL, REFRAMEWORK_PD_PLUGIN,
                *FSR4_SUPPORT_FILES, live_rel}
    folders = {p.as_posix() for name in nightly.LIBRARIES for p in Path(name).parents if p.parts}
    hashes, sizes = manifest.get("payload_sha256"), manifest.get("payload_sizes")
    if (not is_v10(manifest) or not required <= files or INI_NAME not in files
            or len(files) != len(manifest["files"])
            or bool(manifest.get("optipatcher")) != (patcher_rel(manifest) in files)
            or bool(manifest.get("reframework")) != (REFRAMEWORK_DLL in files)
            or bool(manifest.get("live_asi")) != (live_rel in files)
            or (files | manifest.get("backups", {}).keys()) - required - optional
            or set(manifest.get("dirs", [])) - folders
            or not isinstance(hashes, dict) or not isinstance(sizes, dict)
            or any(not isinstance(hashes.get(name), str) or not re.fullmatch("[0-9a-f]{64}", hashes[name])
                   or type(sizes.get(name)) is not int or sizes[name] <= 0 for name in required)):
        raise ValueError("OptiScaler 설치 기록의 파일 확인 정보를 읽을 수 없습니다.")


def backup_dir(target_dir):
    return Path(target_dir) / BACKUP_DIR


def launch_record_path(target_dir):
    return Path(target_dir) / LAUNCH_RECORD_NAME


def read_launch_record(target_dir):
    """The Steam launch options this game had before OptiScaler went in.

    ``recorded`` is what separates "there was nothing there" from "nobody
    looked": an empty string is a real answer and the reason uninstalling can
    offer to clear the launch options outright, while a missing file means the
    install predates this record or Steam would not say, and only the override
    this plugin added can safely be taken back out.
    """
    path = launch_record_path(target_dir)
    if path.is_symlink() or not path.is_file():
        return {"recorded": False, "value": ""}
    try:
        return {"recorded": True, "value": path.read_bytes().decode("utf-8")}
    except (OSError, UnicodeError):
        return {"recorded": False, "value": ""}


def record_launch_options(target_dir, options, logger=None):
    """Keep the pre-install launch options, once.

    Write-once for the same reason ``_stash`` keeps the oldest backup: the value
    worth putting back is the one from before this plugin first touched the
    game, and a reinstall — or turning the launch-options step off and on again
    — must not overwrite it with the override we ourselves wrote.
    """
    path = launch_record_path(target_dir)
    if path.exists() or path.is_symlink():
        record = read_launch_record(target_dir)
        if not record["recorded"] or path.is_symlink():
            raise ValueError("기존 실행 옵션 백업을 읽을 수 없습니다.")
        return {**record, "written": False}
    # An empty file means Steam really had no options. Never leave a failed
    # first write behind as a valid, write-once backup on a later attempt.
    data = (options or "").encode("utf-8")
    handle = path.open("xb")
    try:
        with handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
    except Exception:
        path.unlink(missing_ok=True)
        raise
    if logger:
        logger.info("recorded previous launch options for %s", target_dir)
    return {"recorded": True, "value": options or "", "written": True}


def forget_launch_options(target_dir):
    """Drop the record. Called by uninstall: it belongs to one install."""
    path = launch_record_path(target_dir)
    existed = path.is_file()
    path.unlink(missing_ok=True)
    return existed


def _require_config(path):
    """An optional component must not turn a broken file into a partial configuration."""
    ini = IniFile(path)
    if not ini.has_settings():
        raise ValueError(ini.read_error or "OptiScaler.ini에서 설정을 읽을 수 없습니다. 설정을 초기화하거나 수동 설치에서 ‘기존 OptiScaler.ini 유지’를 꺼 주세요.")
    return ini


def detect(target_dir, *, include_fsr4=True, quick=False):
    """Report whether (and how) OptiScaler is installed in a directory."""
    target = Path(target_dir)
    result = {
        "path": str(target),
        "installed": False,
        "filename": None,
        "managed": False,
        "version": None,
        "installed_at": None,
        "ini_present": False,
        "ini_path": None,
        "log_present": False,
        "log_path": None,
        "candidates": [],
        "extra_proxies": [],
        "backup_dir": str(backup_dir(target)),
        "backed_up": [],
        "launch_record": {"recorded": False, "value": ""},
        "fsr4": {},
        # REFramework, for the RE Engine games that need it. Reported from the
        # folder rather than from the manifest so a copy the user put there
        # themselves counts — the step is "is REF present", not "did we install
        # REF", and re-installing over somebody's own working REF would be a
        # worse answer than leaving it alone.
        "reframework": {"installed": False, "revision": None, "managed": False},
    }
    if not target.is_dir():
        return result

    result["launch_record"] = read_launch_record(target)

    ini = target / INI_NAME
    if _nonempty_file(ini):
        try:
            result["ini_present"] = IniFile(ini).has_settings()
        except OSError:
            result["ini_present"] = False
        result["ini_invalid"] = not result["ini_present"]
    result["ini_path"] = str(ini)
    log = target / LOG_NAME
    result["log_present"] = log.is_file()
    result["log_path"] = str(log)
    # A library row shows the proxy and configuration health. Inspecting the
    # SDK there would read a large DLL for every game, even native installs.
    if include_fsr4:
        result["fsr4"] = fsr4_status(target)

    result["reframework"] = {
        "installed": _nonempty_file(target / REFRAMEWORK_DLL),
        # Which build went in is only knowable from what we recorded: the
        # stamp file is deliberately not installed next to the game.
        "revision": None,
        "managed": False,
    }

    stash = backup_dir(target)
    if stash.is_dir():
        result["backed_up"] = sorted(p.name for p in stash.iterdir())

    present = [name for name in PROXY_FILENAMES if (target / name).is_file()]
    result["candidates"] = present

    manifest = read_manifest(target)
    if _managed_record(manifest) and manifest.get("filename") in PROXY_FILENAMES:
        name = manifest["filename"]
        if _proxy_changed(target, manifest, quick=quick):
            result["proxy_changed"] = True
            # Do not reclassify the replacement as an unmanaged installation.
            present = []
        elif _nonempty_file(target / name):
            result.update(
                installed=True,
                filename=name,
                managed=True,
                version=manifest.get("optiscaler_version"),
                installed_at=manifest.get("installed_at"),
            )
            result["reframework"]["managed"] = bool(manifest.get("reframework"))
            if result["reframework"]["installed"]:
                result["reframework"]["revision"] = manifest.get("reframework_revision")
            result["extra_proxies"] = [p for p in present if p != name
                                       and _looks_like_optiscaler(target / p)]
            return result

    # Installed by hand or by another tool: identify by content.
    for name in present:
        if _looks_like_optiscaler(target / name):
            result.update(installed=True, filename=name, managed=False)
            result["extra_proxies"] = [
                p for p in present if p != name and _looks_like_optiscaler(target / p)
            ]
            break
    if not result["installed"] and (target / MANIFEST_NAME).is_file():
        result["incomplete_install"] = True
        if _managed_record(manifest) and not (target / MANIFEST_NAME).is_symlink():
            try:
                _check_install_record(target, manifest)
            except (OSError, ValueError, RuntimeError):
                return result
            version = manifest.get("optiscaler_version")
            filename = manifest.get("filename")
            if (filename in PROXY_FILENAMES and filename in manifest["files"]
                    and isinstance(version, str) and (version == OPTISCALER_VERSION or
                    re.fullmatch(r"10\.[0-9]+\.[0-9]+[A-Za-z0-9._-]{0,80}", version))):
                result.update(recorded_version=version, recorded_filename=filename)
    return result


def _managed_record(manifest):
    return bool(manifest and manifest.get("plugin") == "decky-optiscaler"
                and isinstance(manifest.get("files"), list))


def _recorded_payload_file(manifest, name):
    # A game update can temporarily remove the executable. The SDK location
    # recorded at installation must still win over a native game DLL.
    if name in sdk_runtime.FILES and _managed_record(manifest):
        if is_v10(manifest):
            return "OptiScaler/" + name.replace("amd_fidelityfx_dx", "amd_fidelityfx_loader_dx").replace(
                "amd_fidelityfx_vk", "amd_fidelityfx_loader_vk")
        private = f"{sdk_runtime.ONIMUSHA_SDK_DIR}/{name}"
        if private in manifest["files"]:
            return private
    return name


def _check_sdk_layout(target, manifest):
    if (not is_v10(manifest) and _recorded_payload_file(manifest, FFX_UPSCALER_DLL) != FFX_UPSCALER_DLL
            and not sdk_runtime.onimusha(target)):
        raise ValueError("귀무자 실행 파일이 없습니다. 게임 업데이트가 끝난 뒤 다시 시도하세요.")


def sdk_revision(target_dir):
    """Track only the installed SDK, INI and install identity across a confirmation."""
    target = Path(target_dir)
    manifest = read_manifest(target)
    folder = (target / _recorded_payload_file(manifest, FFX_UPSCALER_DLL)).parent
    identity = [install_revision(target), str(folder.resolve())]
    for path in [target / INI_NAME, *(target / _recorded_payload_file(manifest, n) for n in sdk_runtime.FILES)]:
        try:
            info = path.lstat()
        except FileNotFoundError:
            identity.append((path.name, None))
            continue
        marker = (info.st_dev, info.st_ino, info.st_mode, info.st_size, info.st_mtime_ns, info.st_ctime_ns)
        # SteamOS has inode change time. Use a content check on filesystems
        # without it, where equal-length writes can keep the same modified time.
        if stat.S_ISREG(info.st_mode) and (os.name == "nt" or not info.st_ino):
            marker += (sha256(path),)
        identity.append((path.name, marker))
    return hashlib.sha256(json.dumps(identity).encode("ascii")).hexdigest()


def check_sdk_revision(target_dir, expected):
    current = sdk_revision(target_dir)
    if expected is not None and current != expected:
        raise ValueError("설치 파일이나 설정이 변경되었습니다. 설치된 파일을 다시 검사한 뒤 시도하세요.")
    return current


def installed_upscaler(target_dir):
    return Path(target_dir) / _recorded_payload_file(read_manifest(target_dir), FFX_UPSCALER_DLL)


def ffx_upscaler_info(target_dir):
    """The FidelityFX upscaler library actually sitting in the game folder.

    This is the version OptiScaler's overlay prints in its FFX Settings box, and
    it is what decides whether FSR 4 is even on offer - so it belongs in front
    of the user rather than behind a verify step.
    """
    dll = installed_upscaler(target_dir)
    version = pe_file_version(dll) if dll.is_file() else None
    return {
        "present": dll.is_file(),
        "name": Path(FFX_UPSCALER_DLL).name,
        "version": ".".join(str(n) for n in version) if version else None,
        # The tuple as well, because callers compare it against the floor FSR 4
        # starts at and against the 4.1.1 the INT8 override needs — and parsing
        # the string back into numbers in each of them is a chance for them to
        # disagree.
        "version_tuple": list(version) if version else None,
        # OptiScaler treats an SDK at or above 4.0.2 as providing FSR 4.
        "fsr4_capable": bool(version and version[:3] >= FSR4_MIN_SDK_VERSION[:3]),
    }


def fsr4_status(target_dir):
    """Which FSR4 support DLLs are present next to the game executable."""
    target = Path(target_dir)
    present = {name: _nonempty_file(target / name) for name in FSR4_SUPPORT_FILES}
    ffx = ffx_upscaler_info(target_dir)
    return {
        "files": present,
        "ready": present.get("amdxcffx64.dll", False),
        "required": FSR4_SUPPORT_FILES,
        "ffx": ffx,
        # Which upscaler build this actually is. Read out of the bytes rather
        # than the manifest, so a game that had a build dropped into it by hand
        # — or by another tool — is reported the same way one installed from
        # here is, and reported as *unknown* rather than as the released one when
        # the hash matches nothing (see fsr4build.identify).
        "build": fsr4build.identify(installed_upscaler(target)),
    }


def _driver_import_names(source, target):
    """Use the same checks for the list and the copy, including a later helper update."""
    names = [name for name in FSR4_SUPPORT_FILES if (source / name).is_file()]
    if not names:
        return []
    if target is not None and source.resolve() == target.resolve():
        raise ValueError("대상 폴더와 다른 경로에서 DLL을 선택하세요.")
    for name in names:
        if not _nonempty_file(source / name):
            raise ValueError(f"설치할 파일이 비어 있습니다. {name}")
    # amdxc64.dll is a companion, not the FSR 4 driver. Importing just
    # the companion is useful when the driver is already in the game.
    if "amdxcffx64.dll" not in names and (target is None or not _nonempty_file(target / "amdxcffx64.dll")):
        raise ValueError("드라이버 FSR 4를 사용하려면 amdxcffx64.dll 파일이 필요합니다.")
    return names


def _driver_import_revision(source, target):
    """Bind the displayed choice to both folders, without hashing large DLLs on every game open."""
    files = []
    for folder in (source, target):
        if folder is None:
            continue
        files.append(str(folder.resolve()))
        for name in FSR4_SUPPORT_FILES:
            try:
                info = (folder / name).stat()
            except FileNotFoundError:
                files.append(None)
                continue
            files.append((name, info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns))
    return hashlib.sha256(json.dumps(files).encode("ascii")).hexdigest()


def find_fsr4_sources(home, target_dir=None):
    """Folders offering usable driver files for the selected game."""
    target = Path(target_dir) if target_dir else None
    found = []
    for hint in FSR4_SOURCE_HINTS:
        candidate = Path(home) / hint
        if not candidate.is_dir():
            continue
        try:
            names = _driver_import_names(candidate, target)
            if names:
                found.append({"path": str(candidate), "files": names,
                              "revision": _driver_import_revision(candidate, target)})
        except (OSError, ValueError, RuntimeError):
            continue
    return found


def import_fsr4_files(target_dir, source_dir, logger=None, expected=None, check_paths=None):
    """Copy user-supplied FSR4 DLLs in and register them for later removal."""
    target = Path(target_dir)
    source = Path(source_dir)
    if not target.is_dir():
        raise NotADirectoryError(f"install target does not exist: {target}")
    if not source.is_dir():
        raise NotADirectoryError(f"source folder does not exist: {source}")

    # An older client can still call with no preview. A new selection must
    # not pick up a second download that wasn't listed on its button.
    if expected is not None:
        if not isinstance(expected, dict) or not expected.get("sdk_revision") or not expected.get("revision"):
            raise ValueError("게임 화면을 다시 열어 드라이버 파일을 확인하세요.")
        check_sdk_revision(target, expected["sdk_revision"])
        if expected["revision"] != _driver_import_revision(source, target):
            raise ValueError("드라이버 파일이 변경되었습니다. 게임 화면을 다시 열어 확인하세요.")
    names = _driver_import_names(source, target)
    if expected is not None and names != expected.get("files"):
        raise ValueError("가져올 파일 목록이 변경되었습니다. 게임 화면을 다시 열어 확인하세요.")
    if not names:
        raise FileNotFoundError(
            f"no FSR4 support files ({', '.join(FSR4_SUPPORT_FILES)}) in {source}"
        )

    if check_paths is not None:
        check_paths(target, [MANIFEST_NAME, *names])
    _, _, preserved = _change_extra_files(target, {name: source / name for name in names}, logger)
    return {"path": str(target), "imported": names, "source": str(source), **_preservation_info(preserved)}


def require_stopped_install(target_dir, allow_sdk_trial=False):
    """Require a managed install and reject DLL replacement while it is in use."""
    target = Path(target_dir).resolve()
    manifest = read_manifest(target)
    _check_install_record(target, manifest)
    if not allow_sdk_trial:
        require_base_runtime(target, manifest)
    if not manifest or manifest.get("plugin") != "decky-optiscaler":
        raise ValueError("Install OptiScaler with this plugin first.")
    require_game_stopped(target, "DLL을 변경하기 전에 게임을 종료하세요.")
    return manifest


def require_base_runtime(target, manifest=None):
    """Do not partially overwrite a game still using the separate SDK trial."""
    target = Path(target)
    manifest = manifest if manifest is not None else read_manifest(target)
    if (manifest or {}).get('sdk24') or (target / '.decky-sdk24-backup').exists():
        raise ValueError('먼저 SDK 2.4 시험판 플러그인에서 적용 전 상태로 복원하세요. 이 버전은 해당 시험판 DLL을 부분 교체하지 않습니다.')


def require_game_stopped(target_dir, message="REFramework를 변경하기 전에 게임을 종료하세요."):
    """DLLs must not be overwritten while Wine has mapped them into a game."""
    target = Path(target_dir).resolve()
    if live.status(target).get("attached"):
        raise RuntimeError(message)
    # A game can be running without our ASI. Wine maps the DLL/executable into
    # its process; check mappings too, including paths containing spaces.
    for maps in Path("/proc").glob("[0-9]*/maps"):
        try:
            for line in maps.read_text(errors="replace").splitlines():
                fields = line.split(maxsplit=5)
                if len(fields) == 6 and fields[5].startswith(str(target) + "/"):
                    raise RuntimeError(message)
        except (FileNotFoundError, PermissionError, ProcessLookupError):
            continue


def atomic_copy(source, destination, *, before_commit=None):
    """Stage beside the destination so replacement is atomic on its filesystem."""
    destination = Path(destination)
    fd, name = tempfile.mkstemp(prefix=recovery.temporary("fsr4"), dir=destination.parent)
    os.close(fd)
    try:
        shutil.copyfile(source, name)
        # Windows needs a writable handle to flush, before copying read-only attributes.
        with open(name, "r+b") as stream:
            os.fsync(stream.fileno())
        shutil.copystat(source, name)
        if destination.name in recovery.CONFIGS:
            record_write(Path(name).read_bytes())
        if before_commit is not None:
            before_commit()
        if os.name == 'nt' and destination.exists():
            # Signed release files may carry the Windows read-only attribute.
            os.chmod(destination, destination.stat().st_mode | stat.S_IWRITE)
        os.replace(name, destination)
        sync_directory(destination.parent)
    finally:
        Path(name).unlink(missing_ok=True)


def _sdk_destinations(target, manifest, names, update_ini):
    """Use the same ownership and layout checks for the UI and actual switch."""
    if not _managed_record(manifest):
        raise ValueError("플러그인에서 OptiScaler를 먼저 설치하세요.")
    if is_v10(manifest):
        raise ValueError("OptiScaler v10의 SDK는 개발판을 다시 설치해 복구하세요.")
    _check_sdk_layout(target, manifest)
    files = manifest["files"]
    proxy = manifest.get("filename")
    if proxy not in PROXY_FILENAMES or proxy not in files or not _nonempty_file(target / proxy):
        raise ValueError("OptiScaler 프록시가 없거나 비어 있습니다. 플러그인에서 다시 설치하세요.")
    if update_ini and (INI_NAME not in files or not _nonempty_file(target / INI_NAME)):
        raise ValueError("OptiScaler.ini가 없거나 비어 있습니다. 플러그인에서 다시 설치하세요.")
    if update_ini:
        _require_config(target / INI_NAME)
    folder = Path(_recorded_payload_file(manifest, FFX_UPSCALER_DLL)).parent
    destinations = {name: (folder / name).as_posix() for name in names}
    if any(rel not in files for rel in destinations.values()):
        raise ValueError("설치 기록에 없는 SDK 파일은 교체할 수 없습니다. OptiScaler를 다시 설치하세요.")
    if not (target / folder).is_dir() or any((target / rel).is_dir() for rel in destinations.values()):
        raise ValueError("SDK 파일 경로와 설치 기록을 확인할 수 없습니다. OptiScaler를 다시 설치하세요.")
    return destinations


def _replace_fsr4(target, source, recorded, enable_int8=False, companions=None, revision=None):
    manifest = require_stopped_install(target)
    target = Path(target)
    companions = companions or {}
    destinations = _sdk_destinations(target, manifest, [FFX_UPSCALER_DLL, *companions], enable_int8)
    upscaler = destinations[FFX_UPSCALER_DLL]
    companions = {destinations[name]: src for name, src in companions.items()}
    names = {upscaler, MANIFEST_NAME, *companions}
    if enable_int8:
        # Bind the preset to the INI inspected before the large SDK copies.
        names.add(INI_NAME)
        ini = _require_config(target / INI_NAME)
    if revision is not None:
        check_sdk_revision(target, revision)
    # Restore via same-filesystem rename even if the final write filled the disk.
    hashes = _tracked_hashes(manifest)
    with _protect_replacements(target, manifest, names, None, replacing=names,
                               written=map(sdk_runtime.digest, [source, *companions.values()])) as (staging, preserved):
        atomic_copy(source, target / upscaler)
        for name, companion in companions.items():
            atomic_copy(companion, target / name)
        if enable_int8:
            # First-install compatibility options are not part of SDK repair.
            defaults = sdk_runtime.defaults_for(target) if upscaler != FFX_UPSCALER_DLL else sdk_runtime.DEFAULTS
            changes = {section: dict(defaults[section]) for section in sdk_runtime.DEFAULTS}
            if recorded:
                changes['FSR'].update(fsr4build.ini_settings(fsr4build.find(recorded["id"]) or {}))
            for section, values in changes.items():
                for key, value in values.items():
                    meta = schema.option(section, key)
                    if meta is None or not schema.valid(meta, value):
                        raise ValueError(f"Invalid FSR 4 preset setting: {section}.{key}={value}")
            ini.update(changes)
            # IniFile.save stages an atomic replacement and checks the original
            # immediately before publishing. The transaction retains the old inode.
            ini.save()
        hashes[upscaler] = sdk_runtime.digest(source)
        hashes.update((name, sdk_runtime.digest(file)) for name, file in companions.items())
        manifest["payload_sha256"] = hashes
        _remember_fast_build(manifest, recorded)
        manifest["fsr4_build"] = recorded
        staged_manifest = recovery.work(staging, "new.json")
        staged_manifest.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
        atomic_copy(staged_manifest, target / MANIFEST_NAME)
        # Check the bytes that actually landed while all originals are still
        # available for rollback, including every companion on SDK restore.
        if recorded:
            if sha256(target / upscaler) != recorded["sha256"]:
                raise ValueError("FSR 4 DLL checksum mismatch after copy")
        else:
            sdk_runtime.validate_source((target / upscaler).parent)
    return preserved


def _remember_fast_build(manifest, recorded):
    """Keep the faster Lite build that is being replaced as the one to go back to."""
    before = manifest.get("fsr4_build")
    if fsr4build.is_fast_lite(before) and before["id"] == recorded.get("id"):
        return  # applied again: nothing was replaced, so the way back stays
    previous = before["id"] if fsr4build.is_fast_lite(before) else manifest.get("fsr4_previous")
    if previous and previous != recorded.get("id"):
        manifest["fsr4_previous"] = previous
    else:
        manifest.pop("fsr4_previous", None)


def runs_fast_lite(target_dir):
    """Whether the recorded faster Lite build is really the DLL in the game."""
    selected = (read_manifest(target_dir) or {}).get("fsr4_build")
    return bool(fsr4build.is_fast_lite(selected) and
                (fsr4build.identify(installed_upscaler(target_dir)) or {}).get("id") == selected["id"])


def install_fsr4_build(target_dir, dll_path, build, logger=None, enable_int8=False, revision=None):
    """Install a verified community DLL, optionally enabling the Deck preset."""
    if not Path(dll_path).is_file() or sha256(dll_path) != build["file_sha256"]:
        raise ValueError("FSR 4 DLL checksum mismatch")
    recorded = {"id": build["id"], "label": build["label"],
                "file": FFX_UPSCALER_DLL, "sha256": build["file_sha256"],
                "reaches_fsr4_by": build["reaches_fsr4_by"]}
    saved = _replace_fsr4(target_dir, dll_path, recorded, enable_int8, revision=revision)
    return {"path": str(target_dir), "file": FFX_UPSCALER_DLL, "build": recorded, **_preservation_info(saved)}


def restore_fsr4_build(target_dir, payload_root, logger=None, revision=None):
    """Restore the verified SDK pair and Lite route; preserve frame generation."""
    source = Path(payload_root) / FFX_UPSCALER_DLL
    if not source.is_file() or sha256(source) != fsr4build.BUNDLED_BUILD["file_sha256"]:
        raise ValueError("Bundled FSR 4 DLL checksum mismatch")
    if not sdk_runtime.ready(payload_root):
        raise ValueError("Bundled SDK 2.4 pair/defaults did not verify")
    companions = {name: Path(payload_root) / name for name in sdk_runtime.FILES if name != FFX_UPSCALER_DLL}
    saved = _replace_fsr4(target_dir, source, {}, True, companions, revision)
    return {"path": str(target_dir), "restored": FFX_UPSCALER_DLL,
            "build": fsr4build.identify(installed_upscaler(target_dir)), **_preservation_info(saved)}


def add_files(target_dir, sources, logger=None, reframework_revision=None):
    """Add REFramework to a managed install, retaining the original DLL."""
    target = Path(target_dir)
    paths = {Path(source).name: Path(source) for source in sources}
    _, _, preserved = _change_extra_files(target, paths, logger, reframework_revision)
    return {"ok": True, "path": str(target), "files": list(paths), "tracked": True, **_preservation_info(preserved)}


def remove_files(target_dir, names, logger=None):
    """Remove only managed extras and restore any displaced files."""
    target = Path(target_dir)
    removed, restored, preserved = _change_extra_files(target, dict.fromkeys(names), logger)
    return {"ok": True, "removed": removed, "restored": restored, **_preservation_info(preserved)}


def _change_extra_files(target, changes, logger, revision=None):
    """Commit optional driver DLLs or REFramework as a single reversible change."""
    manifest = require_stopped_install(target)
    files = list(manifest.get("files", []))
    backups = dict(manifest.get("backups", {}))
    stash = backup_dir(target)
    # Older reinstalls lost the missing DLL from the file list but retained
    # its backup. Reclaim only an empty destination, never a new manual mod.
    if (REFRAMEWORK_DLL in changes and REFRAMEWORK_DLL in backups
            and REFRAMEWORK_DLL not in files and not (target / REFRAMEWORK_DLL).exists()):
        files.append(REFRAMEWORK_DLL)
    for name, source in changes.items():
        destination = target / name
        if (Path(name).name != name or destination.is_symlink()
                or (destination.exists() and not destination.is_file())):
            raise ValueError(f"설치 경로를 확인하세요. {name}")
        if source is None:
            if name not in files:
                raise ValueError(f"직접 설치한 파일은 자동으로 제거하지 않습니다. {name}")
        elif not source.is_file():
            raise FileNotFoundError(f"missing {source}")
        elif not _nonempty_file(source):
            raise ValueError(f"설치할 파일이 비어 있습니다. {name}")
        elif source.resolve() == destination.resolve():
            raise ValueError("대상 폴더와 다른 경로에서 DLL을 선택하세요.")
        elif name not in files and (stash / name).exists():
            raise ValueError(f"이전 백업이 이미 있습니다. {stash / name}")

    _check_backups(target, manifest, [name for name, source in changes.items() if source is None])
    known = dict(manifest.get("backup_files") or {})
    removed, restored = [], []
    changed = {MANIFEST_NAME, *changes}
    configure_menu = changes.get(REFRAMEWORK_DLL) is not None
    if configure_menu:
        if not _nonempty_file(target / INI_NAME):
            raise ValueError("OptiScaler.ini를 먼저 복원하세요.")
        ini = _require_config(target / INI_NAME)
        for name in (INI_NAME, "re2_fw_config.txt"):
            cfg = target / name
            if cfg.is_symlink() or (cfg.exists() and not cfg.is_file()):
                raise ValueError(f"설정 파일 경로를 확인하세요. {name}")
            changed.add(name)
            backup = name + ".before-decky-menu"
            if not (target / backup).exists():
                changed.add(backup)
    for name, source in changes.items():
        if ((source is None and name in backups)
                or (source is not None and name not in files and (target / name).is_file())):
            changed.add(Path(BACKUP_DIR) / name)

    # Cleanup is part of the same operation as restoring a displaced file.
    # A locked backup must leave a retryable manifest and a working plugin.
    hashes = _tracked_hashes(manifest)
    with _protect_replacements(target, manifest, changed, logger, replacing=changes,
                               written=[sdk_runtime.digest(p) for p in changes.values() if p]) as (_, preserved):
        for name, source in changes.items():
            path = target / name
            if source is None:
                if name in backups:
                    _check_backup(stash / backups[name], name, known)
                    atomic_copy(stash / backups.pop(name), path)
                    known.pop(name, None)
                    restored.append(name)
                else:
                    path.unlink(missing_ok=True)
                files.remove(name)
                removed.append(name)
                hashes.pop(name, None)
            else:
                if name not in files:
                    if path.is_file():
                        stash.mkdir(exist_ok=True)
                        atomic_copy(path, stash / name)
                        backups[name] = name
                        known[name] = _fingerprint(path)
                    files.append(name)
                atomic_copy(source, path)
                hashes[name] = sdk_runtime.digest(path)
        if REFRAMEWORK_DLL in changes:
            if configure_menu:
                ini.require_unchanged()
                ref_menu.configure(target)
            manifest.update(reframework=configure_menu, reframework_revision=revision)
        manifest.update(files=files, backups=backups, payload_sha256=hashes, backup_files=known)
        _write_manifest(target, manifest)
        for name in restored:
            (stash / name).unlink()
    if logger:
        logger.info("changed extras %s in %s, restored %s", list(changes), target, restored)
    return removed, restored, preserved


def _write_manifest(target, manifest):
    with tempfile.TemporaryDirectory(prefix=recovery.temporary("manifest"), dir=target) as staging:
        path = Path(staging) / MANIFEST_NAME
        path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
        atomic_copy(path, target / MANIFEST_NAME)


def set_optipatcher(target_dir, source, logger=None):
    """Install a managed ASI or return the original file on disable."""
    target = Path(target_dir)
    manifest = require_stopped_install(target)
    return _change_patcher(target, manifest, source, logger)


def _remove_empty_plugin_folder(target, manifest):
    try:
        (target / patcher_rel(manifest)).parent.rmdir()
    except OSError:
        pass  # It may be shared with another mod, or already gone.


def _other_plugins(folder):
    """Plugins beside ours which OptiScaler loads through the same switch."""
    ours = {OPTIPATCHER_NAME.casefold(), live.ASI_NAME.casefold()}
    try:
        return sorted(p.name for p in folder.iterdir()
                      if p.suffix.lower() == ".asi" and p.name.casefold() not in ours)
    except OSError:
        return []


def _set_patcher_options(ini, manifest, folder):
    """Turn plugin loading on, and note what the user had for the way back."""
    record = manifest.get("patcher_ini")
    record = dict(record) if isinstance(record, dict) else {"others": _other_plugins(folder)}
    values = dict(record.get("values") or {})
    for key, wanted in (("LoadAsiPlugins", "true"), *((("Path", "auto"),) if is_v10(manifest) else ())):
        before = ini.get("Plugins", key)
        if before != wanted:
            # The latest choice counts, also when it was made after our change.
            values[key] = {"before": before, "set": wanted}
            ini.set("Plugins", key, wanted)
    return {**record, "values": values}


def _return_patcher_options(ini, manifest, folder):
    """Undo our part of [Plugins]. False when something else now depends on it."""
    record = manifest.get("patcher_ini")
    values = record.get("values") if isinstance(record, dict) else None
    if not isinstance(values, dict) or not values:
        return True
    added = set(_other_plugins(folder)) - set(record.get("others") or [])
    if manifest.get("live_asi") or added:
        return False
    for key, value in values.items():
        # Anything else in there now is a later choice of the user.
        if key in ("LoadAsiPlugins", "Path") and isinstance(value, dict) and ini.get("Plugins", key) == value.get("set"):
            if isinstance(value.get("before"), str):
                ini.set("Plugins", key, value["before"])
            else:
                ini.remove("Plugins", key)
    return True


def _change_patcher(target, manifest, source, logger, *, standalone=True):
    rel = patcher_rel(manifest)
    destination = target / rel
    ini_path = target / INI_NAME
    saved = backup_dir(target) / OPTIPATCHER_NAME
    files = list(manifest["files"])
    backups = dict(manifest.get("backups") or {})
    managed = rel in files
    enabling = source is not None
    if not enabling and not managed:
        if destination.exists():
            raise ValueError("직접 설치한 OptiPatcher 파일은 자동으로 삭제할 수 없습니다.")
        return {"ok": True, "installed": False, "restored": False}
    if enabling and not Path(source).is_file():
        raise FileNotFoundError(f"Missing OptiPatcher: {source}")
    if enabling and not ini_path.is_file():
        raise FileNotFoundError("OptiScaler.ini not found")
    if enabling and not _nonempty_file(ini_path):
        raise ValueError("OptiScaler.ini가 비어 있습니다. OptiScaler를 다시 설치하세요.")
    if enabling:
        ini = _require_config(ini_path)
    if enabling and sha256(source) != OPTIPATCHER_SHA256:
        raise ValueError("OptiPatcher checksum mismatch")
    if not destination.resolve().is_relative_to(target.resolve()) or destination.is_symlink():
        raise ValueError("OptiPatcher 경로를 확인하세요.")
    restore = not enabling and rel in backups
    if restore and not saved.is_file():
        raise FileNotFoundError(f"Missing OptiPatcher backup: {saved}")
    if restore:
        _check_backup(saved, rel, manifest.get("backup_files"))
    options = manifest.get("patcher_ini")
    settings_kept = False
    if not enabling and options:
        # Settings that cannot be read or written must not keep the file in the game.
        ini = IniFile(ini_path) if ini_path.is_file() and not ini_path.is_symlink() else None
        if ini is None or ini.read_error or not os.access(ini_path, os.W_OK):
            ini, settings_kept = None, True
    new_folder = (enabling or restore) and not destination.parent.exists()
    owns_folder = new_folder or bool(manifest.get("plugins_created"))
    displacing = enabling and not managed and destination.is_file()
    if displacing and saved.exists():
        raise ValueError("기존 OptiPatcher 백업을 먼저 확인하세요.")

    changed = {rel, MANIFEST_NAME}
    if enabling or (options and ini):
        changed.add(INI_NAME)
    if displacing or restore:
        changed.add(Path(BACKUP_DIR) / OPTIPATCHER_NAME)
    hashes = _tracked_hashes(manifest)
    known = dict(manifest.get("backup_files") or {})
    replacing = {rel} if standalone else set()
    with _protect_replacements(target, manifest, changed, logger, replacing=replacing,
                               written=[OPTIPATCHER_SHA256]) as (_, preserved):
        if displacing:
            saved.parent.mkdir(exist_ok=True)
            atomic_copy(destination, saved)
            backups[rel] = saved.name
            known[rel] = _fingerprint(destination)
        if enabling or restore:
            destination.parent.mkdir(parents=True, exist_ok=True)
            atomic_copy(source if enabling else saved, destination)
        else:
            destination.unlink(missing_ok=True)
        if enabling:
            options = _set_patcher_options(ini, manifest, destination.parent)
            ini.save()  # Also checks a no-op against the file seen before the copy.
            if not managed:
                files.append(rel)
            hashes[rel] = OPTIPATCHER_SHA256
        else:
            hashes.pop(rel, None)
            files.remove(rel)
            backups.pop(rel, None)
            known.pop(rel, None)
            if options and ini:
                settings_kept = not _return_patcher_options(ini, manifest, destination.parent)
                ini.save()
            options = None
        updated = dict(manifest, files=files, backups=backups, payload_sha256=hashes, optipatcher=enabling,
                       plugins_created=enabling and owns_folder, backup_files=known, patcher_ini=options)
        _write_manifest(target, updated)
        if restore:
            saved.unlink()
    if not enabling and owns_folder:
        _remove_empty_plugin_folder(target, manifest)
    manifest.update(updated)
    if logger:
        logger.info("OptiPatcher managed=%s, restored=%s at %s", enabling, restore, target)
    return {"ok": True, "installed": enabling, "restored": restore,
            **({"settings_kept": True} if settings_kept else {}), **_preservation_info(preserved)}


def _stash(target, path, logger=None):
    """Move a file or directory into the backup folder; returns its name."""
    stash = backup_dir(target)
    stash.mkdir(parents=True, exist_ok=True)
    destination = stash / _backup_name(path.relative_to(target))
    if destination.exists() or destination.is_symlink():
        raise ValueError(f"이전 백업이 이미 있습니다. {destination}")
    shutil.move(str(path), str(destination))
    if logger:
        logger.info("backed up %s to %s/", path.name, BACKUP_DIR)
    return destination.name


# The active 0.9.5 preset uses Fsr4ForceEnableInt8=3 with the bundled SDK.
DECK_FSR4_PRESET = sdk_runtime.DEFAULTS

#: Managed names a reinstall must leave alone even when the old manifest listed
#: them: they belong to features that are still installed.
STALE_KEEP = {REFRAMEWORK_DLL, REFRAMEWORK_PD_PLUGIN, MANIFEST_NAME, INI_NAME,
              LAUNCH_RECORD_NAME, BACKUP_DIR}


def _apply_deck_fsr4_preset(ini_path, logger=None):
    """Write the FSR 4 Lite preset into an ini, keeping the file readable.

    Only keys the generated schema knows are written, so a release whose ini
    renamed something degrades to "the rest still applies" instead of a failed
    install.
    """
    ini_path = Path(ini_path)
    if not ini_path.is_file():
        return
    try:
        ini = IniFile(ini_path)
    except Exception:  # noqa: BLE001 - reported, then the placed copy stands
        if logger:
            logger.warning("could not read %s for the FSR 4 preset", ini_path)
        return
    accepted = {}
    for section, values in sdk_runtime.defaults_for(ini_path.parent).items():
        for key, value in values.items():
            meta = schema.option(section, key)
            if meta is not None and schema.valid(meta, value):
                accepted.setdefault(section, {})[key] = value
            elif logger:
                logger.warning("FSR 4 preset key %s.%s unknown, skipped", section, key)
    if not accepted:
        return
    ini.update(accepted)
    ini.save()


def _upscaler_for_channel(key, value, v10):
    meta = schema.option("Upscalers", key)
    if v10:
        from . import nightly
        return nightly.setting("Upscalers", key, value, meta)
    return meta, {"ffx": "fsr31", "ffx_12": "fsr31_12"}.get(value, value)


def _channel_repairs(ini, v10, values):
    """Find settings we can fix in place without discarding the rest of the INI."""
    repairs = {}
    fsr = values.get("FSR", {})
    if v10:
        from . import nightly
        model_keys = ("Fsr4Model", "Fsr4GpuSupport")
        partial = any(k in fsr for k in model_keys) and "Fsr4ForceEnableInt8" not in fsr
        for key in model_keys:
            value = fsr.get(key)
            meta, _ = nightly.setting("FSR", key, value, None)
            if (partial and value is None) or (value is not None and not schema.valid(meta, value)):
                repairs["FSR", key] = "auto"
        if nightly.model_conflict(ini):
            repairs["FSR", "Fsr4Model"] = "auto"
        for key in ("FGInput", "FGOutput"):
            value = values.get("FrameGen", {}).get(key)
            _, mapped = nightly.setting("FrameGen", key, value, None)
            if mapped != value:
                repairs["FrameGen", key] = mapped
    elif "Fsr4ForceEnableInt8" in fsr:
        meta = schema.option("FSR", "Fsr4ForceEnableInt8")
        if meta and not schema.valid(meta, fsr["Fsr4ForceEnableInt8"]):
            repairs["FSR", "Fsr4ForceEnableInt8"] = "auto"

    for key, value in values.get("Upscalers", {}).items():
        meta, mapped = _upscaler_for_channel(key, value, v10)
        if mapped != value and meta and schema.valid(meta, mapped):
            repairs["Upscalers", key] = mapped

    libraries = values.get("Libraries")
    if not libraries:
        return repairs
    target = ini.path.parent
    stable = sdk_runtime.defaults_for(target)["Libraries"]
    nested = sdk_runtime.v10_defaults(target)["Libraries"]
    for key in ("FfxDx12Path", "FfxDx12SRPath", "FfxVkPath"):
        value = libraries.get(key)
        if not value:
            continue
        # Leave custom SDK locations intact, even if the DLL name matches.
        default = sdk_runtime.DEFAULTS["Libraries"].get(key, r".\amd_fidelityfx_vk.dll")
        old = (default, stable.get(key, default)) if v10 else (nested[key],)
        if not v10 and stable.get(key, default) != default:
            old += (default,)  # Onimusha no longer uses the flat 0.9.5 layout.
        relative = value.replace("/", "\\").removeprefix(".\\").lower()
        if any(relative == path.removeprefix(".\\").lower() for path in old):
            repairs["Libraries", key] = nested[key] if v10 else stable.get(key, "auto")
    return repairs


def _matching_ini(ini, v10):
    values = ini.to_dict()
    if not ini.has_settings(values) or _channel_repairs(ini, v10, values):
        return False
    fsr = values.get("FSR", {})
    upscalers = values.get("Upscalers", {})
    if v10:
        return ({"Fsr4GpuSupport", "Fsr4Model"} <= fsr.keys()
                and not {"Fsr4ForceEnableInt8", "Fsr4Update", "Fsr4EnableDebugView"} & fsr.keys()
                and all(value != "fsr31_12" and (key == "Dx11Upscaler" or value != "fsr31")
                        for key, value in upscalers.items()))
    # Older managed INIs can be partial. Only reject explicit v10 indicators.
    return (not {"Fsr4GpuSupport", "Fsr4Model"} & fsr.keys()
            and not {"ffx", "ffx_12"}.intersection(upscalers.values()))


def _copy_external_sections(source, destination, previous_template):
    """Keep third-party sections without bringing back retired OptiScaler keys."""
    known = {section.casefold() for section, _ in (*schema.SCHEMA, *schema.V10_OVERRIDES)}
    previous = previous_template.splitlines() if isinstance(previous_template, str) else ()
    for lines in (previous, destination.lines):
        for line in lines:
            if match := SECTION_RE.match(line):
                known.add(match.group(1).strip().casefold())
    # Copy whole sections so repeated assignments, comments and quoting survive.
    extra = []
    copying = False
    for line in source.lines:
        if match := SECTION_RE.match(line):
            name = match.group(1).strip().casefold()
            copying = bool(name) and name not in known
        if copying:
            extra.append(line)
    if extra:
        destination._insert(len(destination.lines), ["", *extra])


def _stock_lite_model(ini, manifest):
    """Select the bundled Lite model again when a faster Lite DLL goes away.

    Those DLLs run Lite as model 1. The bundled one runs the heavier full INT8
    model under that number, so a kept INI would silently become slower.
    """
    if (fsr4build.is_fast_lite((manifest or {}).get("fsr4_build"))
            and ini.get("FSR", "Fsr4ForceEnableInt8") == "1"):
        ini.set("FSR", "Fsr4ForceEnableInt8", "3")
        return True
    return False


def _install_channel_ini(payload, target, initial_ini, preserve, v10, previous_template=None):
    """Switch layouts using the destination template, never stale SDK paths."""
    from . import nightly
    if preserve and not v10:
        sdk_runtime.undo_v10_defaults(initial_ini)
    if preserve and (repairs := _channel_repairs(initial_ini, v10, initial_ini.to_dict())):
        initial_ini.update(repairs)
        if _matching_ini(initial_ini, v10):
            # Keep unrelated settings, comments and third-party sections.
            initial_ini.save()
            return
    ini = _require_config(payload / INI_NAME)
    if v10:
        sdk_runtime.apply_v10_defaults(ini, target)
    else:
        ini.update(sdk_runtime.defaults_for(target))
    if preserve:
        available = ini.to_dict()
        previous = nightly.switch_names(initial_ini.to_dict(), v10)
        for section, fields in previous.items():
            if section == "Libraries":
                continue
            for key, value in fields.items():
                if ((value == "auto" and section != "Upscalers" and key not in ("Fsr4Model", "Fsr4GpuSupport"))
                        or key not in available.get(section, {})
                        or (section == "Plugins" and key == "Path")):
                    continue
                if section == "Upscalers":
                    meta, value = _upscaler_for_channel(key, value, v10)
                else:
                    meta = schema.option(section, key)
                    if v10:
                        meta, value = nightly.setting(section, key, value, meta)
                if meta and schema.valid(meta, value):
                    ini.set(section, key, value)
                    if (section, key) == sdk_runtime.V10_ONLY:
                        if (before := initial_ini.automatic(section, key)) is None:
                            ini.keep(section, key)  # Chosen by the user, even if it is the same value.
                        else:
                            ini.set_automatic(section, key, before)
        fsr = previous.get("FSR", {})
        # Only explicit INT8 models have matching IDs. Zero means disabled
        # on 0.9.5 and FP8 on v10, so never copy it as a model number.
        if v10 and "Fsr4Model" not in fsr and fsr.get("Fsr4ForceEnableInt8") in ("auto", "0", "1", "2", "3"):
            model = fsr["Fsr4ForceEnableInt8"]
            ini.update({"FSR": {"Fsr4Model": model if model != "0" else "auto",
                                "Fsr4GpuSupport": model if model in ("auto", "0") else str(int(model) + 1)}})
        if v10 and nightly.model_conflict(ini):
            ini.set("FSR", "Fsr4Model", "auto")
        if not v10 and fsr.get("Fsr4Model") in ("0", "1", "2", "3"):
            ini.set("FSR", "Fsr4ForceEnableInt8", fsr["Fsr4Model"])
        elif not v10 and fsr.get("Fsr4Model") == "auto":
            # Auto uses the GPU override. In particular, 0 means that an
            # explicit "disable INT8" must survive a round trip through v10.
            model = {"0": "0", "1": "0", "2": "1", "3": "2", "4": "3"}.get(fsr.get("Fsr4GpuSupport"), "auto")
            ini.set("FSR", "Fsr4ForceEnableInt8", model)
        ini.update(sdk_runtime.v10_compatibility(target) if v10 else sdk_runtime.compatibility_defaults(target))
        _copy_external_sections(initial_ini, ini, previous_template)
    ini.path = target / INI_NAME
    ini.save(before_commit=initial_ini.require_unchanged)


# Older 0.9.5 manifests recorded only the two directory names. These are the
# complete members in that release. Never infer ownership from the game folder.
_LEGACY_095_MEMBERS = {
    "Licenses": ("DirectX_LICENSE.txt", "FidelityFX_v1_LICENSE.md",
                 "FidelityFX_v2_LICENSE.md", "XeSS_LICENSE.txt"),
    "D3D12_Optiscaler": ("D3D12Core.dll",),
}


# v0.0.26 shipped this ASI (f012ad9) before preserved_artifacts was
# introduced in v0.0.27. This is a baseline only, never an install source.
_LEGACY_026_PATCHER = "60662fc8e2aa1cc39be2e7af25bb7dfdc16e7e964ec1510ad132f474fa757658"


# Extracted from the pinned Optiscaler_0.9.5-final.20261116.7z. The v0.0.40
# installer recorded these paths without hashes. Do not attribute arbitrary
# files to that release when the old inventory is incomplete.
_LEGACY_095_HASHES = {
    "OptiScaler.dll": "e2300905b2b7e6e14c8c4b02c0c555c4582fafc92a2e36e117ce027b7e259d59",
    "Licenses/DirectX_LICENSE.txt": "5239850894610071566f7ecee0b751fde43c862032d92b99d7d0f596b3433ebd",
    "Licenses/FidelityFX_v1_LICENSE.md": "a335c2bb2bd28184b9a30b6e35b0c7e4aa7826abd1c388fc2aa02405e9d04f03",
    "Licenses/FidelityFX_v2_LICENSE.md": "f0da09d71ad5c82759a179e774535d4a829e5c96c49294167c1152402b2cb400",
    "Licenses/XeSS_LICENSE.txt": "784be42c39a4a4d03cf85d88e15e59d75828fca773ce45b8dbfffbd7eaf208df",
    "D3D12_Optiscaler/D3D12Core.dll": "07d286c306f8117321422affd9e6388c12d0fb4be1c7fc689d9e899324feeb24"
}


# Remaining sibling files from the same verified 0.9.5 archive. The v0.0.42
# inventory only included hashes for the proxy and bundled subdirectories.
_LEGACY_095_SUPPORT = {
    "dlssg_to_fsr3_amd_is_better.dll": "806020c0444f7841a3a9f661295c16fc482e981e0666d0b9624bf6ccd19c4b5e",
    "fakenvapi.dll": "373e73dc06e2d66e90083fde3bc99ef5c1ed0bef98d1f7eda56c8b073269c3f1",
    "fakenvapi.ini": "a4bfa3ec7b4badd93ae5e1ad74a582238082d871f54f38f68e7d9fb6384ce772",
    "libxell.dll": "d2030dcd694fda8f2ec7e044b13e6db8f0b56d4ba9113a5efad334e3f3ded8c7",
    "libxess.dll": "251659dd84a3e84de67c886a4186e01f3eca49b00641906fe38bb6b807e5d5b7",
    "libxess_dx11.dll": "c7cfe86f0c9d94e4fb3696d3cd5035e2bbb6a8b1b0572f8b7395a4cdfd0c625e",
    "libxess_fg.dll": "ec5e0c65e075570c6ede72618bb666d0be0c2e10b2ea9762c0fe8cb8e375ab27"
}


def _recorded_files(manifest):
    files = list(manifest.get("files", []))
    if manifest.get("optiscaler_version") == "0.9.5":
        for folder in manifest.get("dirs", []):
            if folder in _LEGACY_095_MEMBERS and not any(n.startswith(folder + "/") for n in files):
                files.extend(folder + "/" + member for member in _LEGACY_095_MEMBERS[folder])
    return files


def _cleanup_artifacts(manifest):
    # Older manifests did not record which helpers were already in the game.
    # Only an explicit inventory lets us distinguish newly generated files.
    preserved = manifest.get("preserved_artifacts")
    if not isinstance(preserved, list):
        return ()
    # A later nvngx.ini or remove_optiscaler.sh can belong to another mod.
    # Only generated logs can be inferred without explicit file ownership.
    return tuple(name for name in CLEANUP_ARTIFACTS if name.endswith(".log") and name not in preserved)


def _remove_payload_dir(target, name, backups):
    path = target / name
    if not path.is_dir():
        return False
    # Only the recorded members belong to this installation. Legacy layouts
    # can also contain other mods in directories no longer shipped with us.
    extras = list(path.iterdir())
    if extras:
        if name not in backups:
            return False
        # Licenses is shared by many games and mods. Return non-overlapping
        # additions with the original directory. The transaction snapshots
        # both trees. Never mix binary or SDK directories.
        original = backup_dir(target) / backups[name]
        occupied = {item.name.casefold() for item in original.iterdir()} if name == "Licenses" else set()
        for extra in extras:
            key = extra.name.casefold()
            if name != "Licenses" or key in occupied or extra.is_symlink():
                raise ValueError(f"원본 폴더를 복원하기 전에 추가 파일을 다른 곳으로 옮겨 주세요. {extra}")
            occupied.add(key)
        for extra in extras:
            extra.rename(original / extra.name)
    path.rmdir()
    return True


def _drop_stale(old_files, old_dirs, keep_files, keep_dirs, target, backups,
                logger=None, known=None):
    """Remove what an older release put down and this layout no longer uses.

    Only names the previous manifest recorded as ours are touched, so nothing
    the game shipped is at risk. A name that had displaced a game file is moved
    back instead of deleted, exactly like an uninstall would.
    """
    for name in sorted(old_files):
        if name in keep_files or name in STALE_KEEP:
            continue
        path = target / name
        if saved := backups.pop(name, None):
            stashed = backup_dir(target) / saved
            if stashed.is_symlink() or not stashed.is_file():
                raise FileNotFoundError(f"원본 백업을 찾을 수 없어 변경을 중단했습니다. {stashed}")
            _check_backup(stashed, name, known)
            path.parent.mkdir(parents=True, exist_ok=True)
            # Both entries are on the game filesystem. shutil.move may
            # fall back to overwriting the existing inode, corrupting the
            # hard-linked rollback copy when the proxy name changes.
            os.replace(stashed, path)
            if logger:
                logger.info("restored original %s while upgrading", name)
            continue
        if path.is_file():
            path.unlink(missing_ok=True)
            if logger:
                logger.info("removed stale %s", name)
    for name in sorted(old_dirs, key=lambda n: (-len(Path(n).parts), n)):
        if name in keep_dirs:
            continue
        if _remove_payload_dir(target, name, backups) and logger:
            logger.info("removed stale %s/", name)
        # A directory omitted from the new layout no longer displaces the
        # original. Return it now, like a DLL when switching proxies.
        if name in backups:
            _return_original(backup_dir(target) / backups[name], target / name)
            del backups[name]


_CAN_LINK = os.name != "nt"


def _snapshot_file(stage, root, payload, source, destination):
    """Copy a file into the snapshot, or link it if it is certainly replaceable.

    A link shares its content with the file in the game. A write through a
    snapshot left behind by a power loss would then also damage an original
    that has since moved to the backup folder. So only unchanged files of our
    own release are linked, which avoids copying the SDK, and our runtime logs.
    The live module writes in-place, and Windows can change read-only flags.
    """
    source = Path(source)
    name = source.relative_to(root).as_posix()
    if _CAN_LINK and source.name != live.ASI_NAME:
        expected = payload.get(name)
        if (sdk_runtime.digest(source) == expected if expected
                else name in RUNTIME_ARTIFACTS and name.endswith(".log")):
            try:
                os.link(source, destination)
                return
            except OSError:
                pass  # e.g. exFAT, or a game owned by another user
    recovery.copy_original(stage, source, Path(destination))


def _replaceable_files(root):
    """Hashes of the release files an install recorded. Never of an original."""
    manifest = read_manifest(root)
    if not manifest or manifest.get("plugin") != "decky-optiscaler":
        return {}
    try:
        return {name: value for name, value in _tracked_hashes(manifest).items() if isinstance(value, str)}
    except (ValueError, TypeError, AttributeError, KeyError):
        return {}  # An unreadable record proves nothing. Copy everything.


def _copy_bytes(path):
    if path.is_symlink():
        return 0
    if path.is_dir():
        return sum(p.stat().st_size for p in path.rglob("*") if not p.is_symlink() and p.is_file())
    return path.stat().st_size if path.is_file() else 0


def _rollback_move(source, destination):
    """Retry a briefly busy rollback path without replacing another writer's file."""
    original = source.lstat()
    for delay in (0.03, 0.10, None):
        try:
            if os.path.lexists(destination):
                raise FileExistsError(destination)
            os.replace(source, destination)
            return
        except OSError as exc:
            if delay is None or (exc.errno != errno.EBUSY and getattr(exc, "winerror", None) not in (5, 32, 33)):
                raise
            time.sleep(delay)
            if (not os.path.samestat(original, source.lstat()) or source.parent.resolve() != source.parent
                    or destination.parent.resolve() != destination.parent):
                raise


def _restore_additions(root, folder, name, managed):
    """Keep concurrent additions absent from both restored trees and the payload."""
    if folder.is_symlink():
        raise OSError("Unexpected link in rollback directory")
    for item in folder.iterdir():
        relative = name / item.name
        if not item.is_symlink() and item.is_dir():
            _restore_additions(root, item, relative, managed)
            continue
        dest = root / relative
        if relative in managed or os.path.lexists(dest) or os.path.lexists(backup_dir(root) / relative):
            continue
        if dest.parent.resolve() != dest.parent:
            raise OSError("Unexpected link in restored directory")
        dest.parent.mkdir(parents=True, exist_ok=True)
        _rollback_move(item, dest)


@contextmanager
def _recoverable_changes(target, names, *, install_bytes=None, written=()):
    """Keep only the paths touched by one operation until the manifest commits.

    ``written`` lists the SHA-256 of files the operation is about to place, so
    recovery.py can tell them from a game update if the process is cut off.
    """
    root = target.resolve()
    # Inside another operation its own folder is there, and its rollback covers this one.
    if not recovery.operation.get() and (stage := recovery.unfinished(root)):
        # Half of that operation is still in place. Saving it as the game's own
        # files would make the damage permanent.
        raise ValueError(f"중단된 이전 작업을 먼저 복구하세요. 게임을 종료하고 게임 정보를 다시 여세요. 복구 폴더 {stage}")
    paths = []
    missing_parents = set()
    managed = {Path(n) for n in names}
    for name in sorted(managed, key=lambda n: (len(n.parts), str(n))):
        path = root / name
        if (not name.parts or name.is_absolute() or ".." in name.parts
                or path.is_symlink() or path.resolve() != path):
            raise ValueError(f"설치 파일 경로를 확인하세요. {name}")
        if any(parent in paths for parent in name.parents):
            continue
        paths.append(name)
        missing_parents.update(root / parent for parent in name.parents if not (root / parent).exists())

    if install_bytes is not None:
        # Rollback falls back to full copies on e.g. exFAT. Budget before
        # creating staging files, using this game's disk, not Decky's cache.
        mib = 1024**2
        required = install_bytes + sum(_copy_bytes(root / name) for name in paths)
        required += mib + required // 100  # metadata, compression and block rounding
        free = shutil.disk_usage(root).free
        if required > free:
            raise ValueError(f"게임 저장 공간이 부족합니다. 필요 {(required + mib - 1) // mib} MiB · 여유 {free // mib} MiB. 공간을 확보한 뒤 다시 시도하세요.")
    stage = Path(tempfile.mkdtemp(prefix=".decky-", dir=root))
    cleanup = True
    try:
        with recovery.journal(stage, root) as ready:
            before = stage / recovery.SNAPSHOT
            previous = {}
            save = partial(_snapshot_file, stage, root, _replaceable_files(root))
            for name in paths:
                current, saved = root / name, before / name
                if current.is_dir():
                    shutil.copytree(current, saved, symlinks=True,
                                    copy_function=save)
                elif current.is_file():
                    saved.parent.mkdir(parents=True, exist_ok=True)
                    previous[name] = current.stat()
                    save(current, saved)
                elif current.exists():
                    raise ValueError(f"설치 파일 형식을 확인하세요. {name}")
            entry = ready(paths, missing_parents, written)  # Nothing to roll back if this fails.
            try:
                yield stage
                recovery.finished(stage)
            except Exception as exc:
                failed = []
                parked = {}
                moves = []
                returned = []
                try:
                    verified = recovery.check_snapshot(root, stage, entry)
                except (OSError, ValueError) as damage:
                    # The backup folder may hold the only good copy. Change and clean
                    # up nothing, and leave the record for recovery.py.
                    cleanup = False
                    recovery.keep(stage, entry)
                    raise RuntimeError(str(damage)) from exc
                proven = recovery.proven(stage)
                for index, name in enumerate(paths):
                    current, saved = root / name, before / name
                    # Reverting a separately saved configuration would undo the very
                    # edit that stopped this transaction. Roll back all other files.
                    if isinstance(exc, IniConflict) and current == exc.path:
                        continue
                    try:
                        if name.as_posix() in entry["files"] and not saved.exists():
                            continue  # Checked above: the game still has this very content.
                        if current.exists():
                            old = previous.get(name)
                            if old:
                                now = current.stat()
                                if (os.path.samestat(old, now) and now.st_mtime_ns == old.st_mtime_ns
                                        and now.st_size == old.st_size and now.st_mode == old.st_mode):
                                    continue
                            # Never recursively delete a game directory to make room.
                            _rollback_move(current, recovery.work(stage, str(index)))
                            moves.append((current, recovery.work(stage, str(index))))
                            if name.as_posix() in (*PAYLOAD_DIRS, sdk_runtime.ONIMUSHA_SDK_DIR):
                                parked[name] = recovery.work(stage, str(index))
                        if saved.exists():
                            current.parent.mkdir(parents=True, exist_ok=True)
                            _rollback_move(saved, current)
                            moves.append((saved, current))
                            returned.append(name)
                    except OSError as failure:
                        last_error = failure
                        failed.append(str(name))
                # What counts is what the game has now, not what was read before the moves.
                wrong = recovery.differing(root, stage, returned, verified)
                if wrong:
                    # As above: put everything back where it was, backups included.
                    cleanup = False
                    for source, destination in reversed(moves):
                        with suppress(OSError):
                            _rollback_move(destination, source)
                    recovery.keep(stage, entry)
                    raise RuntimeError(recovery.damaged(stage, wrong[0])) from exc
                recovery.confirm(stage, entry)
                # Check additions only after the active and original folders are both back.
                for name, folder in parked.items():
                    try:
                        if folder.is_dir():
                            _restore_additions(root, folder, name, managed)
                    except (OSError, RuntimeError) as failure:
                        last_error = failure
                        failed.append(str(name))
                for parent in sorted(missing_parents, key=lambda path: -len(path.parts)):
                    try:
                        parent.rmdir()
                    except OSError:
                        pass  # May already be gone, or contain unrelated data.
                if failed:
                    cleanup = False
                    # Parked files may include other mods. Leave them to the user.
                    with suppress(OSError):
                        recovery.release(stage)
                    raise RuntimeError(f"일부 파일을 복구하지 못했습니다. {', '.join(failed)} · 복구 폴더 {stage}") from last_error
                recovery.clear_parked(stage, paths, proven)
                raise
    except Exception:
        raise
    except BaseException:
        cleanup = False  # Nothing was rolled back. Keep the journal for later.
        raise
    finally:
        if cleanup:
            # If this is cut off or a file is busy, the next look at the game retries.
            with suppress(OSError, ValueError):
                recovery.finished(stage)
                recovery.discard(stage)


def _tracked_hashes(manifest):
    """Keep baselines for known, managed files. Never adopt a new file from disk."""
    hashes = manifest.get("payload_sha256", {})
    if not isinstance(hashes, dict):
        raise ValueError("OptiScaler 설치 기록의 파일 확인 정보를 읽을 수 없습니다.")
    files = set(_recorded_files(manifest))
    known = dict(hashes)
    proxy = manifest.get("filename")
    if manifest.get("optiscaler_version") == "0.9.5" and proxy in PROXY_FILENAMES:
        legacy = _LEGACY_095_HASHES.copy()
        legacy[proxy] = legacy.pop("OptiScaler.dll")
        # Older records list whole folders. Use the same pinned member
        # list for change detection as for replacement and removal.
        if legacy.keys() <= files:
            # Only the complete pre-0.0.27 layout with no recorded hashes
            # qualifies. An old ASI copied into a later install is an edit.
            if (manifest.get("plugin") == "decky-optiscaler"
                    and manifest.get("optipatcher") is True
                    and INI_NAME in files and PATCHER_REL in files
                    and _LEGACY_095_SUPPORT.keys() <= files
                    and _LEGACY_095_MEMBERS.keys() <= set(manifest.get("dirs", []))
                    and all(k not in manifest for k in
                            ("preserved_artifacts", "plugins_created", "payload_sha256"))):
                known[PATCHER_REL] = _LEGACY_026_PATCHER
            legacy.update(_LEGACY_095_SUPPORT)
            for name, (checksum, _) in sdk_runtime.FILES.items():
                legacy[_recorded_payload_file(manifest, name)] = checksum
            selected = manifest.get("fsr4_build")
            if selected:
                # Older plugin-selected community builds replace just this DLL.
                key = _recorded_payload_file(manifest, FFX_UPSCALER_DLL)
                legacy.pop(key, None)
                build = fsr4build.find(selected.get("id")) if isinstance(selected, dict) else None
                if build:
                    legacy[key] = build["file_sha256"]
            for name, digest in legacy.items():
                known.setdefault(name, digest)
    if manifest.get("optipatcher") and (is_v10(manifest) or manifest.get("optiscaler_version") == "0.9.5"):
        known.setdefault(patcher_rel(manifest), OPTIPATCHER_SHA256)
    if manifest.get("reframework_revision") == REFRAMEWORK_NIGHTLY_REVISION:
        known.setdefault(REFRAMEWORK_DLL, REFRAMEWORK_NIGHTLY_DLL_SHA256)
    return {name: digest for name, digest in known.items()
            if name in files and name not in (INI_NAME, MANIFEST_NAME)}


def _preservation_info(folder):
    return {"preserved_folder": folder} if folder else {}


@contextmanager
def _protect_replacements(target, manifest, paths, logger, *, replacing=None, install_bytes=None,
                          retiring=False, written=()):
    """Preserve modified files only if this operation is about to replace or remove them."""
    if is_v10(manifest) or retiring:
        # When retiring an SDK layout we remove shared folders only if empty.
        # Roll back managed members individually so concurrent mods survive.
        # A displaced original directory still needs both complete trees.
        shared = set(manifest.get("dirs", [])) - manifest.get("backups", {}).keys()
        paths = paths.difference(shared)
        if retiring:
            paths.update(_recorded_files(manifest))
    changed = []
    for name, expected in _tracked_hashes(manifest).items():
        if replacing is not None and name not in replacing:
            continue
        path = target / name
        try:
            info = path.lstat()
        except FileNotFoundError:
            continue
        if stat.S_ISREG(info.st_mode) and info.st_size and sdk_runtime.digest(path) != expected:
            changed.append(name)
    folder = _unused_backup_name(target, "decky-modified-files") if changed else None
    if folder:
        paths.add(folder)
    if install_bytes is not None:
        install_bytes += sum(_copy_bytes(target / name) for name in changed)
    with _recoverable_changes(target, paths, install_bytes=install_bytes, written=written) as stage:
        if folder:
            saved = target / folder
            saved.mkdir()
            for name in changed:
                destination = saved / name
                destination.parent.mkdir(parents=True, exist_ok=True)
                # Leave the active file in place until its replacement succeeds.
                # A nested optional component can fail without aborting the base install.
                shutil.copy2(target / name, destination)
        yield stage, folder
        if folder and logger:
            logger.info("Preserved externally modified OptiScaler files in %s", saved)


def install(target_dir, payload_root, filename=DEFAULT_PROXY, preserve_ini=True,
            logger=None, live_asi=None, optipatcher=None, reframework_files=None,
            reframework_revision=None, *, check_paths=None, version=OPTISCALER_VERSION, keep_previous=None):
    """Copy OptiScaler into target_dir under the given proxy filename.

    ``live_asi`` is the path to the compiled live-control plugin; when given it
    is installed alongside OptiScaler so settings can be changed while playing.

    ``optipatcher`` is the path to OptiPatcher.asi. It goes in the same plugin
    folder and lets OptiScaler expose DLSS/DLSS-FG inputs in the games it has
    patterns for, without DXGI spoofing.

    ``reframework_files`` are the already-downloaded REFramework files for the
    RE Engine games that cannot host OptiScaler without it. They go in through
    the same ``place`` as everything else, on purpose: that is what puts them in
    the manifest, stashes anything they displace, and takes them back out on
    uninstall. A mod installed off to one side of that machinery is a mod this
    plugin cannot promise to remove.
    """
    if filename not in PROXY_FILENAMES:
        raise ValueError(f"unsupported filename: {filename}")

    target = Path(target_dir)
    payload = Path(payload_root)
    if not target.is_dir():
        raise NotADirectoryError(f"install target does not exist: {target}")
    if not os.access(target, os.W_OK):
        raise PermissionError(f"no write permission for {target}")
    require_game_stopped(target, 'DLL을 교체하기 전에 게임을 종료하세요.')
    source_dll = payload / "OptiScaler.dll"
    if not _nonempty_file(source_dll):
        raise FileNotFoundError(f"payload incomplete, missing {source_dll}")
    build = {"optiscaler_version": version}
    v10 = is_v10(build)
    if v10:
        from . import nightly
        payload_files, payload_dirs = nightly.files(payload), ()
    elif version == OPTISCALER_VERSION:
        payload_files, payload_dirs = PAYLOAD_FILES, PAYLOAD_DIRS
    else:
        raise ValueError(f"Unsupported OptiScaler version: {version}")
    if (v10 or not preserve_ini or not _nonempty_file(target / INI_NAME)) and not _nonempty_file(payload / INI_NAME):
        raise FileNotFoundError(f"payload incomplete, missing {INI_NAME}")

    old_manifest = _replacement_manifest(target) or {}
    _check_sdk_layout(target, old_manifest)
    previous = detect(target, include_fsr4=False)
    ini_path = target / INI_NAME
    if ini_path.is_symlink():
        raise ValueError("OptiScaler.ini 원본 경로를 확인하세요.")
    initial_ini = (_require_config(ini_path) if preserve_ini and _nonempty_file(ini_path)
                   else IniFile(ini_path))
    reframework_files = list(reframework_files or [])
    paths = {filename, MANIFEST_NAME, INI_NAME, *old_manifest.get("files", []),
             *old_manifest.get("dirs", []), *old_manifest.get("backups", {})}
    paths.update(previous.get("extra_proxies", ()))
    if previous.get("installed"):
        paths.add(previous["filename"])
    # An unmanaged legacy install saved the original beside the proxy. Keep
    # that pair in the transaction, whether the user keeps or switches names.
    legacy = {}
    if previous.get("installed"):
        # A managed proxy and a second legacy proxy can coexist. Only adopt
        # the pair the current manifest does not already own or back up.
        owned = {old_manifest.get("filename"), *old_manifest.get("files", ()),
                 *old_manifest.get("backups", {})}
        for name in (previous["filename"], *previous.get("extra_proxies", ())):
            if name in owned:
                continue
            original = name + LEGACY_BACKUP_SUFFIX
            if (target / original).is_file():
                legacy[name] = original
                paths.add(original)
    paths.update(sdk_runtime.installed_file(target, n) for n in payload_files if (payload / n).is_file())
    paths.update(n for n in payload_dirs if (payload / n).is_dir())
    paths.update(Path(source).name for source in reframework_files)
    if not v10 and sdk_runtime.onimusha(target):
        paths.add(sdk_runtime.ONIMUSHA_SDK_DIR)
    saved = set(old_manifest.get("backups", {}).values())
    for name in paths:
        # Only a pre-existing game file can become a new backup. Avoid
        # copying unrelated (even very large) items that share the stash.
        if (target / name).exists() and not (backup_dir(target) / _backup_name(name)).exists():
            saved.add(_backup_name(name))
    paths.update(Path(BACKUP_DIR) / name for name in saved)
    if old_manifest.get("sdk24") or (target / ".decky-sdk24-backup").exists():
        from . import sdk24
        paths.update([sdk24.BACKUP, *sdk24.FILES])
    if reframework_files or (target / REFRAMEWORK_DLL).is_file():
        paths.update(["re2_fw_config.txt", "re2_fw_config.txt.before-decky-menu",
                      INI_NAME + ".before-decky-menu"])
    disabled_live = {}
    for rel in [f"{live.PLUGIN_SUBDIR}/{live.ASI_NAME}", f"OptiScaler/plugins/{live.ASI_NAME}"]:
        if live_asi or (target / rel).is_file():
            paths.add(rel)
        if not live_asi and (target / rel).is_file():
            disabled_live[rel] = _unused_backup_name(target, "decky-disabled-live-v15/" + rel)
            paths.add(disabled_live[rel])
    if optipatcher:
        paths.update([patcher_rel(build), Path(BACKUP_DIR) / OPTIPATCHER_NAME])
    # A proxy repair retains imported driver DLLs and the old framework if
    # no replacement was downloaded. Do not copy or re-fingerprint those files.
    retaining = {REFRAMEWORK_DLL, REFRAMEWORK_PD_PLUGIN, *FSR4_SUPPORT_FILES}
    replacing = set(_recorded_files(old_manifest)) - retaining
    replacing.update(Path(src).name for src in reframework_files if _nonempty_file(Path(src)))
    retain_build = (keep_previous is not None and v10 and is_v10(old_manifest)
                    and old_manifest["optiscaler_version"] != version)
    if retain_build:
        from . import backups
        backups.check_slot(target, old_manifest, keep_previous)
        if check_paths:
            check_paths(target, [backups.PREVIOUS])
    if check_paths:
        check_paths(target, paths.union(replacing, _cleanup_artifacts(old_manifest)))
    if not v10:
        # Only an original directory about to be displaced needs a full tree
        # snapshot. For a fresh or shared folder, undo our members and let
        # _recoverable_changes remove their parents only if still empty.
        for folder in (*payload_dirs, sdk_runtime.ONIMUSHA_SDK_DIR):
            if folder not in paths or (target / folder).is_symlink():
                continue
            members = {name for name in replacing if name.startswith(folder + "/")}
            if folder in payload_dirs:
                members.update(p.relative_to(payload).as_posix() for p in (payload / folder).rglob("*")
                               if p.is_file())
            else:
                # The private SDK paths have already been added as individual files.
                members.update(n for n in paths if isinstance(n, str) and n.startswith(folder + "/"))
            if members:
                if (folder not in old_manifest.get("backups", {})
                        and (not (target / folder).exists() or folder in old_manifest.get("dirs", []))):
                    paths.remove(folder)
                paths.update(members)
    migrate = (old_manifest and old_manifest.get("optiscaler_version") != version
               and not (v10 and is_v10(old_manifest)))
    # Include the same known legacy folder members that _drop_stale removes.
    archive_names = [*_recorded_files(old_manifest), MANIFEST_NAME] if migrate else []
    if retain_build:
        archive_names = [*backups.build_files(target, old_manifest), MANIFEST_NAME]
    sources = [source_dll, payload / INI_NAME, optipatcher, live_asi, *reframework_files,
               *(payload / name for name in (*payload_files, *payload_dirs))]
    install_bytes = sum(_copy_bytes(Path(p)) for p in sources if p)
    install_bytes += sum(_copy_bytes(target / name) for name in archive_names)
    written = [sdk_runtime.digest(file) for p in sources if p
               for file in (Path(p).rglob("*") if Path(p).is_dir() else [Path(p)]) if file.is_file()]
    with _protect_replacements(target, old_manifest, paths, logger, replacing=replacing,
                               install_bytes=install_bytes, retiring=v10 and not is_v10(old_manifest),
                               written=written) as (stage, preserved):
        # Only publish a complete migration archive when the install succeeds.
        archive = None
        if migrate or retain_build:
            import zipfile
            label = "v10" if v10 or is_v10(old_manifest) else "v15"
            archive_name = backups.PREVIOUS if retain_build else f"decky-before-{label}-{time.time_ns()}.zip"
            archive = recovery.work(stage, archive_name)
            with zipfile.ZipFile(archive, "x", zipfile.ZIP_DEFLATED, compresslevel=1,
                                 strict_timestamps=False) as saved_zip:
                for name in archive_names:
                    source = target / name
                    if source.is_file() and source.resolve().is_relative_to(target.resolve()):
                        saved_zip.write(source, name)
            if retain_build:
                build["previous_v10"] = backups.verify_previous(archive, old_manifest)
        result = _install(target, payload, filename, preserve_ini, logger, live_asi, optipatcher,
                          reframework_files, reframework_revision, old_manifest, previous, disabled_live,
                          legacy, initial_ini, build, payload_files, payload_dirs)
        if archive:
            destination = target / archive_name
            if retain_build:
                # Publish the slot as the last operation so failed installs keep the earlier ZIP.
                backups.check_slot(target, old_manifest, keep_previous)
            elif destination.exists() or destination.is_symlink():
                raise FileExistsError(f"이전 백업이 이미 있습니다. {destination}")
            os.replace(archive, destination)
        if preserved:
            result["preserved_folder"] = preserved
        return result


def _install(target, payload, filename, preserve_ini, logger, live_asi, optipatcher,
             reframework_files, reframework_revision, old_manifest, previous, disabled_live, legacy, initial_ini,
             build_info, payload_files, payload_dirs):
    version = build_info["optiscaler_version"]
    v10 = is_v10(build_info)
    patcher = patcher_rel(build_info)
    source_dll = payload / "OptiScaler.dll"
    ini_path = target / INI_NAME
    if old_manifest.get("sdk24") or (target / ".decky-sdk24-backup").exists():
        # Finish the legacy trial rollback before adopting the new default pair.
        from . import sdk24
        initial_ini.require_unchanged()
        sdk24.restore(target)
        initial_ini = IniFile(ini_path)
        old_manifest = _replacement_manifest(target) or {}
    require_base_runtime(target, old_manifest)
    switching = v10 != is_v10(old_manifest)
    selected_build = (old_manifest.get("fsr4_build") or {}
                      if not v10 and old_manifest.get("optiscaler_version") == version else {})
    previous_upscaler = installed_upscaler(target)
    if selected_build:
        build = fsr4build.find(selected_build.get("id"))
        if not build or not previous_upscaler.is_file() or sha256(
                previous_upscaler) != build["file_sha256"]:
            raise ValueError("Selected FSR 4 build is missing or changed. Enable it again or restore the bundled build first.")
    old_files = set(_recorded_files(old_manifest))
    old_dirs = set(old_manifest.get("dirs") or [])
    backups = dict(old_manifest.get("backups") or {})
    known = dict(old_manifest.get("backup_files") or {})

    def set_aside(name, path):
        backups[name] = _stash(target, path, logger)
        saved = backup_dir(target) / backups[name]
        if saved.is_file():
            known[name] = _fingerprint(saved)
        else:
            known.pop(name, None)

    created = []
    created_dirs = []
    # What the game folder held before this install started. place() creates
    # OptiScaler/ for the libraries, and without this the folder it just made
    # would look like a pre-existing one and get stashed as if it were the
    # game's own.
    pre_existing = {entry.name for entry in target.iterdir()}

    # Do not discard a current game file if an interrupted or external
    # installation left an untracked file of the same name in our stash.
    if backup_dir(target).is_dir():
        replacing = {filename, INI_NAME, *payload_dirs, *payload_files}
        replacing.update(Path(path).name for path in reframework_files or [])
        if not v10 and sdk_runtime.onimusha(target):
            replacing.difference_update(sdk_runtime.FILES)
            replacing.add(sdk_runtime.ONIMUSHA_SDK_DIR)
        for name in (replacing & pre_existing) - old_files - old_dirs - backups.keys():
            saved = backup_dir(target) / name
            if saved.exists() or saved.is_symlink():
                raise ValueError(f"이전 백업이 이미 있습니다. {saved}")

    # Capture a manual INI before either the defaults or the wiki modify it.
    # Only the first installation owns this backup, including after repairs.
    if ini_path.is_file() and INI_NAME not in old_files and INI_NAME not in backups:
        saved = backup_dir(target) / INI_NAME
        saved.parent.mkdir(exist_ok=True)
        atomic_copy(ini_path, saved)
        backups[INI_NAME] = saved.name
        known[INI_NAME] = _fingerprint(ini_path)

    # Remove a previous install under a different filename so the game does not
    # end up loading OptiScaler twice.
    restored_proxies = set()
    for name, original in legacy.items():
        os.replace(target / original, target / name)
        restored_proxies.add(name)
    for stale in previous.get("candidates", []):
        if stale == filename or stale in restored_proxies:
            continue
        stale_path = target / stale
        if not _looks_like_optiscaler(stale_path):
            continue
        stale_path.unlink(missing_ok=True)
        # If we displaced the game's own dll to install there, put it back now
        # rather than leaving the game without it until uninstall.
        if backups.pop(stale, None):
            stashed = backup_dir(target) / stale
            if stashed.is_file():
                _check_backup(stashed, stale, known)
                shutil.move(str(stashed), str(stale_path))
                if logger:
                    logger.info("restored original %s while moving proxy", stale)
            # The name is the game's again, but the previous manifest still
            # lists it as ours: without this the stale sweep below would delete
            # the dll we just put back.
            restored_proxies.add(stale)
        elif logger:
            logger.info("removed previous OptiScaler proxy %s", stale)

    payload_hashes = {}

    def place(src, dest_name):
        dest = target / dest_name
        if dest.is_dir():
            raise ValueError(f"설치할 파일과 이름이 같은 폴더를 확인하세요. {dest_name}")
        # Some games use a private subdirectory for the SDK.
        dest.parent.mkdir(parents=True, exist_ok=True)
        if dest.exists() and dest_name in backups and dest_name not in old_files:
            raise ValueError(f"원본 백업과 새 파일이 모두 있습니다. 설치 경로를 확인하세요. {dest_name}")
        if dest.exists() and dest_name not in backups and dest_name not in created:
            # Companion and REFramework libraries can contain the OptiScaler
            # string too. Only a recognised proxy can be an untracked copy.
            manual_proxy = (dest_name in PROXY_FILENAMES and dest_name not in restored_proxies
                            and _looks_like_optiscaler(dest))
            if dest_name not in old_files and not manual_proxy:
                set_aside(dest_name, dest)
        atomic_copy(src, dest)
        payload_hashes[dest_name] = sdk_runtime.digest(src)
        if v10 and (not _nonempty_file(dest) or sdk_runtime.digest(dest) != payload_hashes[dest_name]):
            from . import nightly
            raise ValueError(nightly.INVALID)
        if dest_name not in created:
            created.append(dest_name)

    place(source_dll, filename)

    initial_ini.require_unchanged()
    ini_preserved = preserve_ini and _nonempty_file(ini_path)
    if ini_preserved and not selected_build and _stock_lite_model(initial_ini, old_manifest):
        initial_ini.save()
    if ini_preserved and v10 and initial_ini.drop_stale_note(*sdk_runtime.V10_ONLY):
        initial_ini.save()  # Edited by another program since. Later edits are the user's too.
    upgrading = bool(old_manifest) and not switching and not v10 and old_manifest.get("optiscaler_version") != version
    # A retained INI can outlive its manifest, or be replaced independently.
    if ((switching and old_manifest) or (ini_preserved and not _matching_ini(initial_ini, v10))
            or (v10 and not ini_preserved)):
        _install_channel_ini(payload, target, initial_ini, ini_preserved, v10, old_manifest.get("v10_ini"))
    elif not v10 and (not ini_preserved or upgrading):
        if not ini_preserved:
            atomic_copy(payload / INI_NAME, ini_path)
        _apply_deck_fsr4_preset(ini_path, logger)
    if not v10 and ini_preserved and sdk_runtime.onimusha(target):
        # These paths must follow the isolated SDK even when an existing
        # flat install migrates to Onimusha's private library directory.
        ini = IniFile(ini_path)
        patch = sdk_runtime.compatibility_defaults(target)
        ini.update(patch if sdk_runtime.ONIMUSHA_SDK_DIR not in old_dirs
                   else {"Libraries": patch["Libraries"]})
        ini.save()
    created.append(INI_NAME)
    if selected_build and not ini_preserved:
        selected_ini = IniFile(ini_path)
        selected_ini.update({'FSR': fsr4build.ini_settings(fsr4build.find(selected_build["id"]))})
        selected_ini.save()
    if upgrading:
        ini = IniFile(ini_path)
        known_sections = {section for section, _ in schema.SCHEMA}
        for section, values in ini.to_dict().items():
            # External plugins can store their own sections in the same INI.
            if section not in known_sections:
                continue
            for key, value in values.items():
                meta = schema.option(section, key)
                if meta and meta["type"] == "bool" and value in ("0", "1"):
                    # Match the basic panel and A/B profiles when upgrading
                    # an older INI containing numeric switches.
                    ini.set(section, key, "true" if value == "1" else "false")
                elif meta is None and (section, key) in schema.V10_OVERRIDES:
                    continue  # Ignored by 0.9.5, and still the user's choice for v10.
                elif meta is None or not schema.valid(meta, value):
                    ini.set(section, key, 'auto')
                elif section == 'Libraries' and value.lower().startswith('.\\optiscaler\\'):
                    ini.set(section, key, '.\\' + value[len('.\\OptiScaler\\'):])
        ini.save()

    if v10:
        # Shared OptiScaler folders may contain user plugins. Own only new
        # directories and files, never the whole existing directory tree.
        folders = {parent for name in payload_files for parent in Path(name).parents if parent.parts}
        created_dirs.extend(folder.as_posix() for folder in sorted(folders, key=lambda p: -len(p.parts))
                            if not (target / folder).exists() or folder.as_posix() in old_dirs)
    elif sdk_runtime.onimusha(target):
        sdk_dir = sdk_runtime.ONIMUSHA_SDK_DIR
        if sdk_dir in pre_existing and sdk_dir not in old_dirs and sdk_dir not in backups:
            set_aside(sdk_dir, target / sdk_dir)
        created_dirs.append(sdk_dir)

    for name in payload_files:
        destination = sdk_runtime.installed_file(target, name)
        if name == FFX_UPSCALER_DLL and selected_build:
            if previous_upscaler != target / destination:
                place(previous_upscaler, destination)
            else:
                created.append(destination)
            continue
        src = payload / name
        if v10 or src.is_file():
            place(src, destination)

    for name in payload_dirs:
        src = payload / name
        if not src.is_dir():
            continue
        dest = target / name
        if dest.exists() and not dest.is_dir():
            raise ValueError(f"설치할 폴더와 이름이 같은 파일을 확인하세요. {name}")
        if (dest.exists() and name in pre_existing
                and name not in backups and name not in old_dirs):
            set_aside(name, dest)
        members = [item.relative_to(payload).as_posix()
                   for item in sorted(src.rglob("*")) if item.is_file()]
        if dest.exists():
            # A shared folder can acquire other mods between releases. A new
            # member with the same name must not silently become ours.
            root = target.resolve()
            for member in members:
                path = root / member
                if (path.is_symlink() or path.resolve() != path
                        or (path.exists() and member not in old_files)):
                    raise ValueError(f"설치 전에 같은 이름의 추가 파일을 다른 곳으로 옮겨 주세요. {member}")
        shutil.copytree(src, dest, dirs_exist_ok=True, copy_function=atomic_copy)
        payload_hashes.update((member, sha256(target / member)) for member in members)
        created.extend(members)
        if name not in created_dirs:
            created_dirs.append(name)

    # Driver files explicitly imported by the user survive a proxy change.
    created.extend(name for name in FSR4_SUPPORT_FILES if name in old_files and name not in created)

    # Remove obsolete files when moving between layouts. Do not sweep names
    # we just handed back to the game.
    # Keep REFramework's original backup across reinstalls and fetch failures.
    keep_ref = old_files.intersection({REFRAMEWORK_DLL})
    if REFRAMEWORK_DLL in backups and not (target / REFRAMEWORK_DLL).exists():
        keep_ref.add(REFRAMEWORK_DLL)
    # The patcher transaction below owns both the ASI and its original backup.
    if switching and old_manifest.get("plugins_created"):
        old_dirs.add(Path(patcher_rel(old_manifest)).parent.as_posix())
    _drop_stale(old_files - {patcher}, old_dirs, set(created) | restored_proxies | keep_ref,
                set(created_dirs), target, backups, logger, known)

    # REFramework, for the games whose wiki entry says OptiScaler does nothing
    # without it. One file (plus the revision stamp REF itself writes), placed
    # next to the executable exactly as REF's own instructions describe.
    ref_result = {"installed": False, "files": [], "error": None,
                  "revision": reframework_revision}
    for source in reframework_files or []:
        source = Path(source)
        if not _nonempty_file(source):
            ref_result["error"] = f"missing {source.name}" if not source.is_file() else f"{source.name} 파일이 비어 있습니다."
            continue
        place(source, source.name)
        ref_result["files"].append(source.name)
    # A download can disappear after selection but before the copy. Preserve
    # ownership of the installed revision until a new DLL actually replaces it.
    if keep_ref and REFRAMEWORK_DLL not in ref_result["files"]:
        # Keep ownership even while the DLL is missing. The separate repair
        # action needs to distinguish its original backup from an unknown one.
        created.append(REFRAMEWORK_DLL)
        ref_result["revision"] = old_manifest.get("reframework_revision")
        if _nonempty_file(target / REFRAMEWORK_DLL):
            ref_result["files"].append(REFRAMEWORK_DLL)
    ref_result["installed"] = REFRAMEWORK_DLL in ref_result["files"]
    if ref_result["installed"] or ref_menu.installed(target):
        ref_menu.configure(target)

    # The live-control plugin: an .asi OptiScaler loads into the game process so
    # frame generation and the upscaler can be changed without a restart.
    live_result = {"installed": False, "error": None}
    for rel, disabled in disabled_live.items():
        previous_asi = target / rel
        if previous_asi.is_file():
            saved = target / disabled
            saved.parent.mkdir(parents=True, exist_ok=True)
            if saved.exists() or saved.is_symlink():
                raise FileExistsError(f"이전 백업이 이미 있습니다. {saved}")
            os.replace(previous_asi, saved)
    if live_asi:
        outcome = live.install_asi(target, live_asi, logger)
        if outcome.get("ok"):
            live_result["installed"] = True
            created.append(f"{live.PLUGIN_SUBDIR}/{live.ASI_NAME}")
        else:
            live_result["error"] = outcome.get("error")
            if logger:
                logger.warning("live control unavailable: %s", outcome.get("error"))

    # Commit the base install first. Even if the optional ASI fails, the game
    # retains a complete manifest for the files we have already installed.
    had_patcher = patcher in old_files
    if had_patcher:
        created.append(patcher)
    # Older managed PD companions stay in place during repair. Keep their
    # ownership too, so uninstall can put the displaced original back.
    if REFRAMEWORK_PD_PLUGIN in old_files and REFRAMEWORK_PD_PLUGIN not in created:
        created.append(REFRAMEWORK_PD_PLUGIN)

    for name, digest in _tracked_hashes(old_manifest).items():
        if name in created:
            payload_hashes.setdefault(name, digest)

    preserved = old_manifest.get("preserved_artifacts")
    if not isinstance(preserved, list):
        preserved = sorted((pre_existing & set(CLEANUP_ARTIFACTS)) - old_files)

    manifest = {
        "plugin": "decky-optiscaler",
        "live_asi": live_result["installed"],
        "optipatcher": had_patcher,
        "plugins_created": not switching and bool(old_manifest.get("plugins_created")),
        "reframework": REFRAMEWORK_DLL in created,
        "reframework_revision": ref_result["revision"],
        "fsr4_build": selected_build,
        "optiscaler_version": version,
        "filename": filename,
        "installed_at": time.time(),
        "files": created,
        "payload_sha256": payload_hashes,
        "dirs": created_dirs,
        "backups": backups,
        "backup_dir": BACKUP_DIR,
        "backup_files": {name: value for name, value in known.items() if name in backups},
        "preserved_artifacts": preserved,
    }
    if had_patcher and ini_preserved and isinstance(old_manifest.get("patcher_ini"), dict):
        # A replaced INI has the defaults to go back to, not the earlier values.
        manifest["patcher_ini"] = old_manifest["patcher_ini"]
    if v10:
        manifest["v10_ini"] = (payload / INI_NAME).read_bytes().decode("utf-8-sig")
        manifest["payload_sizes"] = {name: (target / name).stat().st_size for name in (filename, *payload_files)}
    if not v10 and old_manifest.get("fsr4_previous"):
        manifest["fsr4_previous"] = old_manifest["fsr4_previous"]
    if previous_build := build_info.get("previous_v10") or old_manifest.get("previous_v10"):
        manifest["previous_v10"] = previous_build
    _write_manifest(target, manifest)
    patcher_result = {"installed": had_patcher and (target / patcher).is_file(),
                      "error": None}
    if optipatcher or had_patcher:
        try:
            patcher_result.update(_change_patcher(target, manifest, optipatcher, logger, standalone=False))
        except (OSError, ValueError) as exc:
            patcher_result["error"] = str(exc)
            if logger:
                logger.warning("OptiPatcher unavailable: %s", exc)

    return {
        "path": str(target),
        "filename": filename,
        "version": version,
        "ini_preserved": ini_preserved,
        "optipatcher": patcher_result,
        "reframework": ref_result,
        "launch_option": launch_option(filename),
        "files": manifest["files"],
        "dirs": created_dirs,
        "backups": manifest["backups"],
        "backup_dir": str(backup_dir(target)),
        "fsr4": fsr4_status(target),
        "live": live_result,
    }


def launch_option(filename):
    """Steam launch options needed for Wine to load the proxy dll."""
    if filename.lower().endswith(".asi"):
        return "%command%"  # .asi is loaded by an ASI loader, no override needed
    stem = filename[:-4] if filename.lower().endswith(".dll") else filename
    return f'WINEDLLOVERRIDES="{stem}=n,b" %command%'


def uninstall(target_dir, remove_ini=True, logger=None, *, keep_launch=False, check_paths=None):
    """Remove OptiScaler, restoring everything it displaced."""
    target = Path(target_dir)
    if not target.is_dir():
        raise NotADirectoryError(f"path does not exist: {target}")
    require_game_stopped(target, 'OptiScaler를 삭제하기 전에 게임을 종료하세요.')

    manifest = _replacement_manifest(target)
    require_base_runtime(target, manifest)
    preserved = None
    initial_ini = IniFile(target / INI_NAME) if remove_ini else None
    if manifest:
        _check_backups(target, manifest, manifest.get("backups") or {})
        paths = {*manifest.get("files", []), *manifest.get("dirs", []), *manifest.get("backups", {}),
                 MANIFEST_NAME, LAUNCH_RECORD_NAME, *_cleanup_artifacts(manifest)}
        if manifest.get("live_asi"):
            paths.update([live.CMD_FILE, live.STATUS_FILE, live.LOG_FILE,
                          f"{live.PLUGIN_SUBDIR}/{live.ASI_NAME}"])
        paths.update(Path(BACKUP_DIR) / name for name in manifest.get("backups", {}).values())
        keep_original = None
        if not remove_ini and INI_NAME in manifest.get("backups", {}) and (target / INI_NAME).is_file():
            keep_original = _original_ini_name(target)
            paths.add(keep_original)
        if check_paths:
            affected = paths.union(_recorded_files(manifest))
            if keep_launch:
                affected.discard(LAUNCH_RECORD_NAME)
            if not remove_ini and (target / INI_NAME).is_file():
                affected.discard(INI_NAME)
            check_paths(target, affected)
        with _protect_replacements(target, manifest, paths, logger, retiring=True) as (_, preserved):
            if initial_ini:
                initial_ini.require_unchanged()
            elif (target / INI_NAME).is_file():
                kept = IniFile(target / INI_NAME)
                lite = not kept.read_error and _stock_lite_model(kept, manifest)
                if not kept.read_error and (lite or manifest.get("patcher_ini")):
                    try:
                        # The plugin itself goes as well, so only other ones can need the switch.
                        _return_patcher_options(kept, {**manifest, "live_asi": False},
                                                (target / patcher_rel(manifest)).parent)
                        if check_paths:
                            check_paths(target, {INI_NAME})
                        kept.save()
                    except (OSError, ValueError):
                        # Read-only, or owned by another module. Keeping the file
                        # as it is must not stop the removal.
                        pass
            removed, restored = _remove_managed(target, manifest, remove_ini, keep_original, logger, keep_launch=keep_launch)
    else:
        # A support DLL, Licenses directory or INI for another mod may have
        # the same name as a bundled file. Only identified proxies are ours.
        proxies = [name for name in PROXY_FILENAMES if _looks_like_optiscaler(target / name)]
        if not proxies:
            raise ValueError("OptiScaler 설치 파일을 찾을 수 없어 게임 파일 변경을 중단했습니다.")
        paths = set(proxies)
        paths.update(name + LEGACY_BACKUP_SUFFIX for name in proxies)
        if remove_ini:
            paths.add(INI_NAME)
        if check_paths:
            check_paths(target, paths)
        removed, restored = [], []
        with _recoverable_changes(target, paths):
            for name in proxies:
                (target / name).unlink()
                removed.append(name)
                legacy = target / (name + LEGACY_BACKUP_SUFFIX)
                if legacy.is_file():
                    os.replace(legacy, target / name)
                    restored.append(name)
            if initial_ini:
                initial_ini.require_unchanged()
            if remove_ini and (target / INI_NAME).is_file():
                (target / INI_NAME).unlink()
                removed.append(INI_NAME)

    if logger:
        logger.info(
            "uninstalled OptiScaler from %s (%d removed, %d restored)",
            target, len(removed), len(restored),
        )
    return {
        "path": str(target),
        "removed": removed,
        "restored": restored,
        **_preservation_info(preserved),
        "backup_dir": str(backup_dir(target)),
    }


def _remove_managed(target, manifest, remove_ini, keep_original, logger, *, keep_launch=False):
    removed = []
    for name in _recorded_files(manifest):
        if name == INI_NAME and not remove_ini:
            continue
        path = target / name
        if path.is_file():
            path.unlink()
            removed.append(name)
    if manifest.get("plugins_created") and not manifest.get("live_asi"):
        _remove_empty_plugin_folder(target, manifest)
    for name in sorted(manifest.get("dirs", []), key=lambda n: -len(Path(n).parts)):
        if _remove_payload_dir(target, name, manifest.get("backups", {})):
            removed.append(name + "/")
    for name in _cleanup_artifacts(manifest):
        path = target / name
        if path.is_file():
            path.unlink()
            removed.append(name)
    # Steam only accepts changes after the plugin has removed the files.
    if not keep_launch and forget_launch_options(target):
        removed.append(LAUNCH_RECORD_NAME)
    restored = restore_backups(target, logger, keep_ini=not remove_ini,
                               keep_original=keep_original, manifest=manifest)
    if manifest.get("live_asi"):
        for name in live.remove_asi(target, logger).get("removed", []):
            if name not in removed:
                removed.append(name)
    (target / MANIFEST_NAME).unlink()
    return removed, restored


def _unused_backup_name(target, name):
    candidate = name
    index = 0
    while (target / candidate).exists() or (target / candidate).is_symlink():
        index += 1
        candidate = f"{name}-{index}"
    return candidate


def _original_ini_name(target):
    return _unused_backup_name(target, INI_NAME + ".before-decky")


def _return_original(item, destination):
    # A previous version could leave a directory in the backup index long
    # after relinquishing it. Never replace new files in such a directory.
    destination.parent.mkdir(parents=True, exist_ok=True)
    if destination.exists() or destination.is_symlink():
        if (not destination.is_symlink() and item.is_dir() and destination.is_dir()
                and not any(destination.iterdir())):
            destination.rmdir()
        else:
            raise ValueError(f"원본을 복원하기 전에 추가 파일을 다른 곳으로 옮겨 주세요. {destination}")
    shutil.move(str(item), str(destination))


def restore_backups(target_dir, logger=None, *, keep_ini=False, keep_original=None, manifest=None):
    """Restore original destinations, including files inside subdirectories."""
    target = Path(target_dir)
    restored = []

    stash = backup_dir(target)
    if stash.is_dir():
        if manifest is None:
            manifest = read_manifest(target)
            _check_install_record(target, manifest)
        if not manifest:
            return restored
        for name, saved in sorted(manifest.get("backups", {}).items()):
            item = stash / saved
            destination = target / name
            if keep_ini and destination == target / INI_NAME and destination.is_file():
                destination = target / (keep_original or _original_ini_name(target))
            _check_backup(item, name, manifest.get("backup_files"))
            _return_original(item, destination)
            restored.append(destination.relative_to(target).as_posix())
            if logger:
                logger.info("restored %s from %s/", item.name, BACKUP_DIR)
        try:
            stash.rmdir()
        except OSError:
            if logger:
                logger.warning("%s/ not empty, leaving it in place", BACKUP_DIR)

    return restored


def pe_file_version(path):
    """Read the file version without loading each game's 55 MiB DLL into RAM."""
    path = Path(path)
    try:
        identity = sdk_runtime.file_identity(path)
        if identity is None:
            return _scan_pe_version(path)
        return _cached_pe_version(path, identity)
    except OSError:
        return None


@lru_cache(maxsize=64)
def _cached_pe_version(path, identity):
    return _scan_pe_version(path)


def _scan_pe_version(path):
    import struct
    with path.open("rb") as stream:
        tail = b""
        while chunk := stream.read(256 * 1024):
            data = tail + chunk
            marker = data.find(b"\xbd\x04\xef\xfe")
            if 0 <= marker <= len(data) - 16:
                minor, major, build, patch = struct.unpack_from("<HHHH", data, marker + 8)
                return major, minor, patch, build
            # The signature or its version tuple can straddle the next block.
            tail = data[-15:]
    return None


def verify_install(target_dir, payload_root):
    """Check that every bundled file really landed in the game folder.

    Answers the practical question "did the install actually override what the
    game shipped?" by comparing size and content against the payload.
    """
    target = Path(target_dir)
    manifest = read_manifest(target)
    entries = []

    _check_install_record(target, manifest)
    v10 = is_v10(manifest)
    if v10:
        from . import nightly
        # The download is temporary. Check against the hashes from the
        # installed build, even if GitHub has published a newer one since.
        libraries, folders = nightly.LIBRARIES, ()
        sizes = manifest.get("payload_sizes", {})
    else:
        libraries, folders = PAYLOAD_FILES, PAYLOAD_DIRS
        payload = Path(payload_root)
    hashes = _tracked_hashes(manifest or {})
    try:
        require_base_runtime(target, manifest)
        _sdk_destinations(target, manifest, sdk_runtime.FILES, update_ini=True)
        can_restore_sdk = True
    except ValueError:
        can_restore_sdk = False
    ffx = target / _recorded_payload_file(manifest, FFX_UPSCALER_DLL)
    actual_build = fsr4build.identify(ffx)
    proxy = (manifest or {}).get("filename")
    if proxy not in PROXY_FILENAMES:
        proxy = next((name for name in PROXY_FILENAMES if _looks_like_optiscaler(target / name)),
                     DEFAULT_PROXY)
    for name in [proxy, *libraries]:
        if v10:
            path = target / name
            size = path.stat().st_size if path.is_file() else 0
            expected = sizes.get(name, 0)
            entries.append({"name": name, "present": path.is_file(),
                            "matches_payload": size > 0 and size == expected and sdk_runtime.digest(path) == hashes.get(name),
                            "size": size, "expected_size": expected})
            continue
        source = payload / ("OptiScaler.dll" if name == proxy else name)
        destination = target / _recorded_payload_file(manifest, name)
        record = {
            "name": name,
            "present": destination.is_file(),
            "matches_payload": False,
            "size": destination.stat().st_size if destination.is_file() else 0,
            "expected_size": source.stat().st_size if source.is_file() else 0,
        }
        if name == FFX_UPSCALER_DLL:
            selected = (manifest or {}).get("fsr4_build") or {}
            build = fsr4build.find(selected.get("id", "bundled")) if isinstance(selected, dict) else None
            record["matches_payload"] = bool(
                record["present"] and build and actual_build
                and actual_build["sha256"] == build["file_sha256"])
            if build and build.get("file_bytes"):
                record["expected_size"] = build["file_bytes"]
        elif record["present"] and source.is_file() and record["size"] == record["expected_size"]:
            expected_hash = sdk_runtime.FILES[name][0] if name in sdk_runtime.FILES else sha256(source)
            record["matches_payload"] = sha256(destination) == expected_hash
        entries.append(record)

    # A matching primary DLL is insufficient if another OptiScaler proxy can
    # also be loaded. Use the same content check as the game library.
    for name in PROXY_FILENAMES:
        path = target / name
        if name != proxy and path.is_file() and _looks_like_optiscaler(path):
            entries.append({"name": name, "present": True, "matches_payload": False,
                            "size": path.stat().st_size, "expected_size": 0})

    # INI values are user-editable. Whitespace and comments are not settings.
    config = target / INI_NAME
    size = config.stat().st_size if config.is_file() else 0
    entries.append({"name": INI_NAME, "present": config.is_file(),
                    "matches_payload": size > 0 and _matching_ini(IniFile(config), v10),
                    "size": size, "expected_size": 0})
    # The plugin can own more than the bundled DLLs. Check only the optional
    # files it actually installed; an unrelated manual mod is not a failure.
    managed = set((manifest or {}).get("files", []))
    for name in (REFRAMEWORK_DLL, REFRAMEWORK_PD_PLUGIN, *FSR4_SUPPORT_FILES):
        if name not in managed:
            continue
        path = target / name
        size = path.stat().st_size if path.is_file() else 0
        expected = hashes.get(name)
        if name == REFRAMEWORK_DLL and manifest.get("reframework_revision") == REFRAMEWORK_NIGHTLY_REVISION:
            expected = REFRAMEWORK_NIGHTLY_DLL_SHA256
        matches = size > 0 and (not expected or sdk_runtime.digest(path) == expected)
        entries.append({"name": name, "present": path.is_file(), "matches_payload": matches,
                        "size": size, "expected_size": 0})
    rel = patcher_rel(manifest)
    if rel in managed:
        patcher = target / rel
        entries.append({
            "name": rel, "present": patcher.is_file(),
            "matches_payload": patcher.is_file() and sha256(patcher) == OPTIPATCHER_SHA256,
            "size": patcher.stat().st_size if patcher.is_file() else 0,
            "expected_size": 0,
        })

    for name in folders:
        destination = target / name
        folder = payload / name
        complete = destination.is_dir() and folder.is_dir()
        for original in folder.rglob("*"):
            if not original.is_file():
                continue
            copied = destination / original.relative_to(folder)
            if not copied.is_file() or sha256(copied) != sha256(original):
                complete = False
                break
        entries.append({
            "name": name + "/",
            "present": destination.is_dir(),
            "matches_payload": complete,
            "size": 0,
            "expected_size": 0,
        })

    version = pe_file_version(ffx) if ffx.is_file() else None
    fsr4_capable = bool(version and version[:3] >= FSR4_MIN_SDK_VERSION[:3])

    problems = [e["name"] for e in entries if not e["present"] or not e["matches_payload"]]
    return {
        "path": str(target),
        "files": entries,
        "problems": problems,
        "complete": not problems,
        "fsr4_build": actual_build,
        "can_restore_sdk": can_restore_sdk,
        "ffx_upscaler": {
            "present": ffx.is_file(),
            "version": ".".join(str(n) for n in version) if version else None,
            "fsr4_capable": fsr4_capable,
        },
    }
