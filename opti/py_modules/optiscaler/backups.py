"""Inspect and remove individual version-switch ZIPs, never the original-file stash."""
import hashlib
import json
import os
import re
import stat
import struct
import zipfile
import zlib
from contextlib import contextmanager
from pathlib import Path, PurePosixPath

from . import installer
from .constants import BACKUP_DIR, MANIFEST_NAME, PROXY_FILENAMES


INVALID = "백업 파일을 확인할 수 없습니다. 목록을 새로고침하세요."
RUNNING = "백업을 삭제하기 전에 게임을 종료하세요."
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


def _inspect(root, fd, name):
    path = name if fd is not None else root / name
    info = os.lstat(path, dir_fd=fd)
    revision = _revision(root, name, info)
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
    with os.fdopen(os.open(path, flags, dir_fd=fd), "rb") as stream:
        if _revision(root, name, os.fstat(stream.fileno())) != revision:
            raise ValueError(INVALID)
        version, directory_hash = _archive_identity(stream)
    if _revision(root, name, os.lstat(path, dir_fd=fd)) != revision:
        raise ValueError(INVALID)
    revision = hashlib.sha256(revision.encode("ascii") + directory_hash).hexdigest()
    return dict(name=name, size=info.st_size, revision=revision, version=version)


def list_backups(target):
    result = []
    with _folder(target) as (root, fd):
        names = os.listdir(fd if fd is not None else root)
        for name in sorted((n for n in names if _NAME.fullmatch(n)), reverse=True):
            try:
                result.append(_inspect(root, fd, name))
            except _BAD_ARCHIVE:
                continue
    return result


def delete_backup(target, name, revision):
    if not isinstance(name, str) or not _NAME.fullmatch(name) or not isinstance(revision, str) or not revision:
        raise ValueError(INVALID)
    with _folder(target) as (root, fd):
        installer.require_game_stopped(root, RUNNING)
        try:
            if root.resolve(strict=True) != root or (fd is not None and not os.path.samestat(root.stat(), os.fstat(fd))):
                raise ValueError(INVALID)
            if _inspect(root, fd, name)["revision"] != revision:
                raise ValueError(INVALID)
            os.unlink(name if fd is not None else root / name, dir_fd=fd)
        except _BAD_ARCHIVE as exc:
            raise ValueError(INVALID) from exc
