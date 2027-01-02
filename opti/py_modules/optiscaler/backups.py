"""Inspect version-switch ZIPs and keep one reversible v10 build per game."""
import hashlib
import json
import os
import re
import shutil
import stat
import struct
import time
import zipfile
import zlib
from contextlib import contextmanager
from functools import lru_cache
from pathlib import Path, PurePosixPath

from . import installer, nightly, recovery
from .constants import BACKUP_DIR, MANIFEST_NAME, PROXY_FILENAMES


INVALID = "백업 파일을 확인할 수 없습니다. 목록을 새로고침하세요."
RUNNING = "백업을 삭제하기 전에 게임을 종료하세요."
PREVIOUS = "decky-previous-v10.zip"
BLOCKED = "같은 이름의 파일이 손상됐거나 현재 설치 기록과 일치하지 않습니다. 기존 파일은 유지됩니다."
CHANGED = "v10 설치 파일이나 보관한 빌드가 변경되었습니다. 게임 정보를 다시 확인하세요."
_NAME = re.compile(r"decky-before-v10-[0-9]{19}\.zip")
_BAD_ARCHIVE = (OSError, ValueError, RuntimeError, EOFError, KeyError, struct.error,
                zipfile.BadZipFile, zlib.error)


@contextmanager
def _folder(target):
    """The service supplies a game-checked path. Pin it across checks and unlink."""
    root = Path(target)
    if not root.is_absolute() or not root.name or ".." in root.parts or root.resolve(strict=True) != root:
        raise ValueError(INVALID)
    if os.name == "nt":
        # Windows has no dir_fd support. SteamOS uses the pinned branch below.
        yield root, None
        return
    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
    fd = os.open(root.anchor, flags)
    try:
        for part in root.parts[1:]:
            child = os.open(part, flags, dir_fd=fd)
            os.close(fd)
            fd = child
        yield root, fd
    finally:
        os.close(fd)


def _archive_identity(stream):
    # The installer writes a small directory with no comment. Bound the central
    # directory before ZipFile loads it, and never inflate the DLLs on a refresh.
    stream.seek(-22, os.SEEK_END)
    magic, _, _, _, count, size, offset, comment = struct.unpack("<4s4H2IH", stream.read(22))
    if (magic != b"PK\x05\x06" or comment or not 2 <= count <= 256
            or size > 128 * 1024 or offset + size != stream.tell() - 22):
        raise ValueError(INVALID)
    # Include each member's CRC and size. Filesystems with coarse timestamps
    # can otherwise give an in-place rewrite the previous confirmation token.
    stream.seek(offset)
    directory_hash = hashlib.sha256(stream.read(size)).digest()
    with zipfile.ZipFile(stream) as archive:
        entries = archive.infolist()
        manifest = archive.getinfo(MANIFEST_NAME)
        if (len(entries) != count or entries[-1] != manifest or manifest.file_size > 1024 * 1024
                or manifest.compress_size > 1024 * 1024
                or any(i.is_dir() or i.flag_bits & 1 or i.filename != i.orig_filename
                       or i.compress_type != zipfile.ZIP_DEFLATED
                       or stat.S_IFMT(i.external_attr >> 16) not in (0, stat.S_IFREG) for i in entries)):
            raise ValueError(INVALID)
        record = json.loads(archive.read(manifest), object_pairs_hook=installer._manifest_object)
    if not isinstance(record, dict) or record.get("plugin") != "decky-optiscaler":
        raise ValueError(INVALID)
    files, version = record.get("files"), record.get("optiscaler_version")
    proxy = record.get("filename")
    if (record.get("backup_dir") != BACKUP_DIR or proxy not in PROXY_FILENAMES
            or not isinstance(version, str) or len(version) > 128
            or not re.fullmatch(r"(?:0|10)\.[0-9]+\.[0-9]+[a-zA-Z0-9._-]*", version)
            or not isinstance(files, list) or not files or len(files) > 256 or MANIFEST_NAME in files):
        raise ValueError(INVALID)
    for name in files:
        if (not isinstance(name, str) or not name or name == "." or any(c in name for c in "\\:\0")
                or name.startswith("/") or ".." in name.split("/") or str(PurePosixPath(name)) != name):
            raise ValueError(INVALID)
    dirs = record.get("dirs", [])
    if not isinstance(dirs, list) or len(dirs) > 256 or any(not isinstance(n, str) for n in dirs):
        raise ValueError(INVALID)
    # _replacement_manifest can recover an omitted 0.9.5 proxy from its
    # recorded digest. The ZIP preserves the original manifest verbatim.
    if proxy not in files:
        hashes = record.get("payload_sha256")
        if (version != "0.9.5" or any(n in PROXY_FILENAMES for n in files)
                or not isinstance(hashes, dict) or not isinstance(hashes.get(proxy), str)
                or not re.fullmatch("[0-9a-f]{64}", hashes[proxy])):
            raise ValueError(INVALID)
        record["files"] = [*files, proxy]
    files = installer._recorded_files(record)
    # A repair can archive a partial installation. Missing DLLs are skipped
    # by installer.install, but no extra or reordered paths are ever emitted.
    archived = [i.filename for i in entries[:-1]]
    present = set(archived)
    if len(set(files)) != len(files) or len(present) != len(archived) or archived != [n for n in files if n in present]:
        raise ValueError(INVALID)
    return version, directory_hash


def _revision(root, name, info):
    if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
        raise ValueError(INVALID)
    identity = [str(root), name, info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns]
    return hashlib.sha256(json.dumps(identity).encode()).hexdigest()


@contextmanager
def _open_backup(root, fd, name):
    path = name if fd is not None else root / name
    info = os.lstat(path, dir_fd=fd)
    revision = _revision(root, name, info)
    # build_files caps the DLLs at 1 GiB. Allow for ZIP overhead and the manifest.
    if name == PREVIOUS and info.st_size > 1028 * 1024**2:
        raise ValueError(INVALID)
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
    with os.fdopen(os.open(path, flags, dir_fd=fd), "rb") as stream:
        if _revision(root, name, os.fstat(stream.fileno())) != revision:
            raise ValueError(INVALID)
        version, directory_hash = _archive_identity(stream)
        if _revision(root, name, os.lstat(path, dir_fd=fd)) != revision:
            raise ValueError(INVALID)
        revision = hashlib.sha256(revision.encode("ascii") + directory_hash).hexdigest()
        item = dict(name=name, size=info.st_size, revision=revision, version=version)
        if name == PREVIOUS:
            if not re.fullmatch(nightly._VERSION, version):
                raise ValueError(INVALID)
            item["previous"] = True
        yield item, stream


def _inspect(root, fd, name):
    with _open_backup(root, fd, name) as (item, _):
        return item


def backup_status(target):
    result = {"backups": []}
    with _folder(target) as (root, fd):
        names = os.listdir(fd if fd is not None else root)
        for name in sorted((n for n in names if n == PREVIOUS or _NAME.fullmatch(n)), reverse=True):
            try:
                item = _inspect(root, fd, name)
                if name == PREVIOUS:
                    _check_listed_slot(root, item["revision"], _slot_hash(installer.read_manifest(root)))
                    result["previous_owned"] = True
                result["backups"].append(item)
            except _BAD_ARCHIVE:
                if name == PREVIOUS:
                    result["previous_blocked"] = True
    return result


def list_backups(target):
    return backup_status(target)["backups"]


def delete_backup(target, name, revision):
    if (not isinstance(name, str) or (name != PREVIOUS and not _NAME.fullmatch(name))
            or not isinstance(revision, str) or not revision):
        raise ValueError(INVALID)
    with _folder(target) as (root, fd):
        installer.require_game_stopped(root, RUNNING)
        try:
            if root.resolve(strict=True) != root or (fd is not None and not os.path.samestat(root.stat(), os.fstat(fd))):
                raise ValueError(INVALID)
            if name == PREVIOUS:
                check_slot(root, installer.read_manifest(root), revision)
            if _inspect(root, fd, name)["revision"] != revision:
                raise ValueError(INVALID)
            os.unlink(name if fd is not None else root / name, dir_fd=fd)
        except _BAD_ARCHIVE as exc:
            raise ValueError(INVALID) from exc


def _digest(stream):
    digest = hashlib.sha256()
    while chunk := stream.read(1024 * 1024):
        digest.update(chunk)
    return digest.hexdigest()


def _slot_hash(manifest):
    value = (manifest or {}).get("previous_v10")
    if not isinstance(value, str) or not re.fullmatch("[0-9a-f]{64}", value):
        raise ValueError(BLOCKED)
    return value


@contextmanager
def _verified_slot(target, expected, revision):
    with _folder(target) as (root, fd), _open_backup(root, fd, PREVIOUS) as (item, stream):
        if item["revision"] != revision:
            raise ValueError(CHANGED)
        stream.seek(0)
        if _digest(stream) != expected:
            raise ValueError(BLOCKED)
        yield stream


@lru_cache(maxsize=16)
def _check_listed_slot(target, revision, expected):
    # Cache only display checks. Every write verifies the bytes again.
    with _verified_slot(target, expected, revision):
        pass


def check_slot(target, manifest, revision):
    # Empty only authorizes creating a new slot; never replace an unrelated file.
    try:
        if revision == "":
            try:
                (target / PREVIOUS).lstat()
            except FileNotFoundError:
                return
            raise ValueError(BLOCKED)
        with _verified_slot(target, _slot_hash(manifest), revision):
            pass
    except FileNotFoundError as exc:
        raise ValueError(CHANGED) from exc
    except _BAD_ARCHIVE as exc:
        raise ValueError(BLOCKED) from exc


def build_files(target, manifest):
    """Only the proxy and v10 libraries change. Preserve INI, add-ons and the game's original stash."""
    if (not installer.is_v10(manifest) or not re.fullmatch(nightly._VERSION, manifest["optiscaler_version"])
            or not isinstance(manifest.get("v10_ini"), str)):
        raise ValueError(CHANGED)
    required = {manifest["filename"], *nightly.LIBRARIES}
    files = [name for name in manifest["files"] if name in required]
    if sum(manifest["payload_sizes"][name] for name in files) > 1024**3:
        raise ValueError(CHANGED)
    for name in files:
        path = target / name
        if (not path.is_file() or path.resolve() != path or path.stat().st_nlink != 1
                or path.stat().st_size != manifest["payload_sizes"][name]
                or installer.sha256(path) != manifest["payload_sha256"][name]):
            raise ValueError(CHANGED)
    return files


def verify_previous(archive, manifest):
    """Refuse a partial or concurrently modified build before replacing the old slot."""
    with archive.open("rb") as stream:
        _archive_identity(stream)
        with zipfile.ZipFile(stream) as z:
            if json.loads(z.read(MANIFEST_NAME), object_pairs_hook=installer._manifest_object) != manifest:
                raise ValueError(CHANGED)
            for name in [manifest["filename"], *nightly.LIBRARIES]:
                with z.open(name) as dll:
                    if _digest(dll) != manifest["payload_sha256"][name]:
                        raise ValueError(CHANGED)
    return installer.sha256(archive)


def restore_previous(target, revision, expected, check_paths):
    current = installer.require_stopped_install(target)
    if not revision or installer.install_revision(target) != expected:
        raise ValueError(CHANGED)
    names = build_files(target, current)
    check_paths(target, [*names, MANIFEST_NAME, PREVIOUS])
    try:
        with _verified_slot(target, _slot_hash(current), revision) as stream, zipfile.ZipFile(stream) as z:
            saved = json.loads(z.read(MANIFEST_NAME), object_pairs_hook=installer._manifest_object)
            installer._check_v10_record(saved)
            if (not isinstance(saved.get("v10_ini"), str)
                    or saved["optiscaler_version"] == current["optiscaler_version"]):
                raise ValueError(CHANGED)
            # Use fixed destinations from the active install even if the proxy was renamed.
            mapping = {name: name for name in nightly.LIBRARIES}
            mapping[current["filename"]] = saved["filename"]
            sizes = [saved["payload_sizes"][name] for name in mapping.values()]
            if sum(sizes) > 1024**3 or set(z.namelist()) != {*mapping.values(), MANIFEST_NAME}:
                raise ValueError(CHANGED)
            installer.require_game_stopped(target, "DLL을 변경하기 전에 게임을 종료하세요.")
            if installer.install_revision(target) != expected:
                raise ValueError(CHANGED)
            with installer._recoverable_changes(target, [*names, MANIFEST_NAME],
                                                install_bytes=sum(sizes) + max(sizes),
                                                written=[saved["payload_sha256"][n] for n in mapping.values()]) as stage:
                for name, source in mapping.items():
                    size = saved["payload_sizes"][source]
                    if z.getinfo(source).file_size != size:
                        raise ValueError(CHANGED)
                    temp = recovery.work(stage, "payload")
                    with z.open(source) as src, temp.open("wb") as dst:
                        shutil.copyfileobj(src, dst)
                    digest = saved["payload_sha256"][source]
                    if installer.sha256(temp) != digest or installer.sha256(target / name) != current["payload_sha256"][name]:
                        raise ValueError(CHANGED)
                    installer.atomic_copy(temp, target / name)
                    current["payload_sha256"][name] = digest
                    current["payload_sizes"][name] = size
                current.update(optiscaler_version=saved["optiscaler_version"], v10_ini=saved["v10_ini"],
                               installed_at=time.time())
                installer._write_manifest(target, current)
    except (KeyError, TypeError, AttributeError, EOFError, struct.error, zipfile.BadZipFile, zlib.error) as exc:
        raise ValueError(CHANGED) from exc
    return current["optiscaler_version"]
