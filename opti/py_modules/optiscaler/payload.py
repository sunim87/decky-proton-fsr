"""Unpacking of the bundled OptiScaler release archive.

The release ships as a 7z using the BCJ2 filter, which Python's stdlib (and
py7zr) cannot read, so extraction is delegated to whichever archiver the system
provides. SteamOS carries both p7zip and bsdtar.
"""

import hashlib
import os
import shutil
import stat
import subprocess
import tempfile
import threading
from contextlib import suppress
from pathlib import Path

from .constants import INI_NAME, OPTISCALER_VERSION, PAYLOAD_DIRS, PAYLOAD_FILES, PAYLOAD_SHA256
from . import sdk_runtime

EXTRACTORS = [
    (["7z", "x", "-y"], "-o{dest}"),
    (["7zz", "x", "-y"], "-o{dest}"),
    (["7za", "x", "-y"], "-o{dest}"),
    (["7zr", "x", "-y"], "-o{dest}"),
]
# bsdtar (libarchive) handles BCJ2 and is present wherever pacman is.
BSDTAR = ["tar.exe" if os.name == 'nt' else "bsdtar", "-xf"]

MARKER = "OptiScaler.dll"

# Derived from the verified release archive. SDK DLLs have their own pins in
# sdk_runtime.FILES. The second hash covers the INI after sdk_runtime.prepare,
# with newlines normalized so Windows and SteamOS produce the same result.
SUPPORT_SHA256 = "dd02e6f134a8e333b1d1ab0611da2fad711ceabc4d4c9b3d65c18a2443bb3d16"
PREPARED_INI_SHA256 = "31aff879d95acd834aad7ac530a8a2c4633df0774ce00181736cb4a95c3b98a8"


def _support_verified(root):
    paths = [root / name for name in [MARKER, *PAYLOAD_FILES] if name not in sdk_runtime.FILES]
    for name in PAYLOAD_DIRS:
        folder = root / name
        if folder.is_symlink() or not folder.is_dir():
            return False
        for path in folder.rglob("*"):
            if path.is_symlink():
                return False
            if path.is_file():
                paths.append(path)
            elif not path.is_dir():
                return False
    # Hash a sorted sha256sum listing, including names, to detect missing files
    # or unexpected additions under directories that copytree will deploy.
    index = hashlib.sha256()
    for path in sorted(paths, key=lambda p: p.relative_to(root).as_posix()):
        if path.is_symlink() or not path.is_file():
            return False
        rel = path.relative_to(root).as_posix()
        index.update(f"{sdk_runtime.digest(path)}  {rel}\n".encode())
    ini = (root / INI_NAME).read_text(encoding="utf-8")
    return (index.hexdigest() == SUPPORT_SHA256
            and hashlib.sha256(ini.encode()).hexdigest() == PREPARED_INI_SHA256)


def sha256(path, chunk=1 << 20):
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        while True:
            block = handle.read(chunk)
            if not block:
                break
            digest.update(block)
    return digest.hexdigest()


def _extractors():
    for command, flag in EXTRACTORS:
        if shutil.which(command[0]):
            yield command, flag
    if shutil.which(BSDTAR[0]):
        yield BSDTAR, None


def available_extractor():
    return next((command[0] for command, _ in _extractors()), None)


def extract_archive(archive, dest, logger=None, member=None):
    """Unpack an archive with whichever archiver the system has.

    The payload is unpacked through this too, because the reason it cannot be
    unpacked in Python is not specific to it: a 7z that uses the BCJ2 filter is
    beyond the stdlib and py7zr alike, and the FSR 4 build packages on the mirror
    are 7z as well. SteamOS has p7zip and bsdtar; a desktop usually has one of
    the two.

    Unpacking is not the same as trusting: callers here check the bytes that
    came out against a pinned hash before any of it goes near a game folder.

    With ``member``, only that file is unpacked. ``dest`` must be new or empty.
    """
    def run(argv, log):
        return _run([*argv, member] if member else argv, log)
    return _extract(Path(archive), Path(dest), run, logger)


def _extract(archive, dest, run, logger, *, prepare=None, publish=None):
    """Never mix partial files left by a failed extractor into a later retry."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    errors = []
    for command, flag in _extractors():
        with tempfile.TemporaryDirectory(prefix=".decky-extract-", dir=dest.parent) as scratch:
            stage = Path(scratch) / "new"
            stage.mkdir()
            argv = (command + [flag.format(dest=str(stage)), str(archive)] if flag
                    else command + [str(archive), "-C", str(stage)])
            ok, message = run(argv, logger)
            if ok and prepare:
                try:
                    prepare(stage)
                except (OSError, ValueError) as exc:
                    ok, message = False, str(exc)
            if not ok:
                errors.append(f"{command[0]}: {message or '압축 해제 실패'}")
                continue
            if publish:
                publish(stage)
            else:
                # Merging would let files of an earlier archive pass for this one.
                if dest.exists():
                    dest.rmdir()
                stage.rename(dest)
            return dest
    if not errors:
        raise RuntimeError("압축 해제 도구가 없습니다. 7z 또는 bsdtar를 확인하세요.")
    raise RuntimeError(f"{archive.name} 압축을 해제하지 못했습니다. " + " / ".join(errors))


def _run(argv, logger=None):
    """Run one archiver invocation; returns (ok, message)."""
    if logger:
        logger.info("extracting with: %s", " ".join(argv))
    try:
        result = subprocess.run(
            argv, capture_output=True, text=True, errors="replace", timeout=600, check=False
        )
    except (OSError, subprocess.SubprocessError) as exc:
        return False, str(exc)
    if result.returncode != 0:
        return False, (result.stderr or result.stdout or "").strip()[:400]
    return True, ""


class Payload:
    """Manages the extracted copy of the OptiScaler release."""

    def __init__(self, archive_path, extract_root):
        self.archive = Path(archive_path)
        self.root = Path(extract_root) / (OPTISCALER_VERSION + sdk_runtime.CACHE_SUFFIX)
        self._publish_lock = threading.Lock()

    @property
    def ready(self):
        return self._verified(self.root)

    @staticmethod
    def _verified(root):
        try:
            return (not root.is_symlink() and (root / MARKER).is_file()
                    and sdk_runtime.ready(root) and _support_verified(root))
        except (OSError, ValueError):
            return False

    def _available(self):
        # A status request can run while another thread publishes a new cache.
        # An interrupted publication may also leave an empty directory at
        # the final path. Never displace a populated directory on status reads.
        with self._publish_lock, suppress(OSError):
            if self.root.is_symlink():
                return False
            existing = self.root.exists()
            if existing:
                if self.ready:
                    return True
                if not self.root.is_dir() or any(self.root.iterdir()):
                    return False
            for backup in self.root.parent.glob(".decky-previous-*"):
                previous = backup / "previous"
                if backup.is_symlink() or not self._verified(previous):
                    continue
                try:
                    if existing:
                        # rmdir fails safely if another writer added a file
                        # while we were verifying the rollback candidate.
                        self.root.rmdir()
                    previous.rename(self.root)
                except OSError:
                    if existing:
                        self.root.mkdir(exist_ok=True)
                    continue
                # Only remove an empty rollback container.
                with suppress(OSError):
                    backup.rmdir()
                return True
        return False

    @staticmethod
    def _prepare(folder):
        sdk_runtime.prepare(folder)
        if not _support_verified(folder):
            raise ValueError("OptiScaler 압축 해제 파일의 검사 결과가 배포본과 다릅니다.")

    def status(self):
        # A verified cache remains usable while the archive is inaccessible.
        try:
            present = self.archive.is_file()
        except OSError:
            present = False
        return {
            "version": OPTISCALER_VERSION,
            "archive_present": present,
            "archive_path": str(self.archive),
            "extracted": self._available(),
            "extract_path": str(self.root),
            "extractor": available_extractor(),
        }

    def verify_archive(self):
        if not self.archive.is_file():
            raise FileNotFoundError(f"bundled archive missing: {self.archive}")
        actual = sha256(self.archive)
        if actual != PAYLOAD_SHA256:
            raise ValueError(
                f"archive checksum mismatch: expected {PAYLOAD_SHA256}, got {actual}"
            )

    def ensure(self, force=False, logger=None):
        """Extract the archive if needed; returns the extraction directory."""
        if not force and self._available():
            return self.root

        expected = self._cache_identity()
        self.verify_archive()
        # Never discard a working cache to make room for an untested extractor.
        # Even a successful exit may omit BCJ2 files, so validate each attempt.
        return _extract(self.archive, self.root, self._run, logger,
                        prepare=self._prepare, publish=lambda stage: self._publish(stage, expected))

    def _cache_identity(self):
        try:
            info = self.root.lstat()
        except FileNotFoundError:
            return ()
        if not stat.S_ISDIR(info.st_mode):
            raise ValueError("설치 파일을 준비할 폴더를 확인하세요.")
        return info.st_dev, info.st_ino, info.st_ctime_ns, info.st_mtime_ns

    def _publish(self, stage, expected=None):
        with self._publish_lock:
            if expected is not None and self._cache_identity() != expected:
                raise ValueError("설치 파일 준비 중 캐시 폴더가 변경되었습니다. 상태를 다시 확인하세요.")
            self._replace_cache(stage)

    def _replace_cache(self, stage):
        # Keep rollback independent of temporary-directory cleanup. If both
        # renames fail, the previous version stays at the recovery path.
        old = None
        if self.root.exists():
            old = Path(tempfile.mkdtemp(prefix=".decky-previous-", dir=self.root.parent))
            try:
                self.root.rename(old / "previous")
            except Exception:
                old.rmdir()
                raise
        try:
            stage.rename(self.root)
        except Exception:
            if old is not None:
                (old / "previous").rename(self.root)
                old.rmdir()
            raise
        if old is not None:
            shutil.rmtree(old, ignore_errors=True)

    @staticmethod
    def _run(argv, logger=None):
        # The payload has always unpacked through this name; it is the same call
        # `extract_archive` above makes.
        return _run(argv, logger)
