"""Put a game folder back after an operation was cut off by a power loss or restart.

``installer._recoverable_changes`` already undoes an operation that fails. That
code never runs when the process itself disappears, which left originals in a
hidden folder, half a payload in place and every later install refused. The
same snapshot now carries a small journal, so the next look at the game can
finish the rollback.

Only content this plugin is known to have written is replaced. A file that
changed afterwards, e.g. by a game update, stays, and the older copy is kept in
a visible folder instead.
"""

from contextlib import contextmanager, suppress
import json
import os
from pathlib import Path
import re
import shutil
import stat
import tempfile

from . import sdk_runtime
from .constants import INI_NAME, MANIFEST_NAME

try:
    import fcntl
except ImportError:  # Windows, used by the development tests only
    fcntl = None

JOURNAL = "transaction.json"
LOCK = "lock"
SNAPSHOT = "old"
KEPT = "decky-recovered-files"
_STAGE = re.compile(r"\.decky-[a-z0-9_]{8}")
_TEMP = re.compile(r"\.decky-(?:fsr4|ini|manifest)-[a-z0-9_]{8}")
# Rewritten by an operation with content that cannot be listed beforehand.
_CONFIGS = {MANIFEST_NAME, INI_NAME, "re2_fw_config.txt",
            "re2_fw_config.txt.before-decky-menu", INI_NAME + ".before-decky-menu"}


def _save(stage, journal):
    fd, name = tempfile.mkstemp(prefix="journal-", dir=stage)
    with os.fdopen(fd, "w", encoding="utf-8") as stream:
        json.dump(journal, stream)
        stream.flush()
        os.fsync(stream.fileno())
    os.replace(name, stage / JOURNAL)


def _lock(stage):
    """Hold a lock that the system drops when this process ends, however it ends."""
    stream = open(stage / LOCK, "a", encoding="utf-8")
    if fcntl:
        try:
            fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            stream.close()
            return None
        except OSError:
            pass  # Some mounted filesystems do not support locks.
    return stream


def _files(root):
    return [p for p in root.rglob("*") if p.is_symlink() or not p.is_dir()] if root.is_dir() else []


@contextmanager
def journal(stage, root):
    """Yield ``ready(paths, parents, written)``; call it once the snapshot is complete."""
    lock = _lock(stage)
    try:
        def ready(paths, parents, written):
            for saved in _files(stage / SNAPSHOT):
                # Hard links need no flush. A copy must reach the disk first.
                if not saved.is_symlink() and saved.stat().st_nlink == 1:
                    with saved.open("rb") as stream, suppress(OSError):
                        os.fsync(stream.fileno())
            _save(stage, {
                "format": 1,
                "paths": [name.as_posix() for name in paths],
                "missing": [name.as_posix() for name in paths if not os.path.lexists(stage / SNAPSHOT / name)],
                # Tells an original that is already back from a file left over.
                "files": [p.relative_to(stage / SNAPSHOT).as_posix() for p in _files(stage / SNAPSHOT)],
                "parents": [parent.relative_to(root).as_posix() for parent in parents],
                "known": sorted(set(written)),
            })

        yield ready
    finally:
        if lock:
            lock.close()


def finished(stage):
    """The single step that turns a completed operation into a permanent one."""
    (stage / JOURNAL).unlink(missing_ok=True)


def release(stage):
    """Hand a folder holding files the user may need over to them for good."""
    (stage / JOURNAL).unlink(missing_ok=True)
    (stage / LOCK).unlink(missing_ok=True)


def pending(target):
    """Interrupted operations in this folder, the innermost one first."""
    found = []
    try:
        for stage in Path(target).glob(".decky-*"):
            if (_STAGE.fullmatch(stage.name) and not stage.is_symlink()
                    and any((stage / name).is_file() for name in (JOURNAL, LOCK))):
                found.append((stage.stat().st_ctime_ns, stage))
    except OSError:
        return []
    return [stage for _, stage in sorted(found, reverse=True)]


def _read(stage):
    """None means the game is untouched: still preparing, or already committed."""
    try:
        text = (stage / JOURNAL).read_text(encoding="utf-8")
    except FileNotFoundError:
        return None
    value = json.loads(text)
    if (not isinstance(value, dict) or value.get("format") != 1
            or not all(isinstance(value.get(key), list) and all(isinstance(v, str) for v in value[key])
                       for key in ("paths", "missing", "files", "parents", "known"))
            or not all(Path(v).parts and not Path(v).is_absolute() and ".." not in Path(v).parts
                       for key in ("paths", "missing", "files", "parents") for v in value[key])):
        raise ValueError("중단된 작업 기록을 읽을 수 없습니다.")
    return value


def affected(target):
    """Every path a recovery could touch, for the checks a caller must make first."""
    names = set()
    for stage in pending(target):
        entry = _read(stage)
        names.update(entry["paths"] if entry else ())
    return names


def recover(target, logger=None):
    """Undo interrupted operations. Safe to repeat if it is interrupted itself."""
    root = Path(target).resolve()
    done = False
    for stage in pending(root):
        lock = _lock(stage)
        if lock is None:
            return done  # Another instance is still working here.
        try:
            entry = _read(stage)
            if entry:
                _roll_back(root, stage, entry)
                _return_parked(root, stage, entry)
                _keep_unused(root, stage)
                finished(stage)
        finally:
            lock.close()
        shutil.rmtree(stage, ignore_errors=True)
        done = True
        if logger:
            logger.warning("Rolled back an interrupted OptiScaler operation in %s", root)
    return done


def _return_parked(root, stage, entry):
    """Bring back other mods' files if an ordinary rollback was itself cut off.

    ``installer`` moves the current files to numbered paths before it puts the
    originals back, and only then returns what it did not install.
    """
    known = set(entry["known"])
    for index, name in enumerate(entry["paths"]):
        parked = stage / str(index)
        for source in _files(parked) if parked.is_dir() and not parked.is_symlink() else [parked]:
            if not os.path.lexists(source):
                continue
            path = Path(name) / source.relative_to(parked)
            info = source.lstat()
            if stat.S_ISREG(info.st_mode) and (not info.st_size or path.as_posix() in _CONFIGS
                                               or sdk_runtime.digest(source) in known):
                continue
            destination = root / path
            if os.path.lexists(destination):
                if (stat.S_ISREG(info.st_mode) and destination.is_file()
                        and sdk_runtime.digest(destination) == sdk_runtime.digest(source)):
                    continue  # Already returned. Only the old name was left.
                destination = stage / SNAPSHOT / path
                if os.path.lexists(destination):
                    continue
            destination.parent.mkdir(parents=True, exist_ok=True)
            os.replace(source, destination)


def _keep_unused(root, stage):
    if _files(stage / SNAPSHOT):
        folder, index = KEPT, 0
        while os.path.lexists(root / folder):
            index += 1
            folder = f"{KEPT}-{index}"
        os.replace(stage / SNAPSHOT, root / folder)


def _roll_back(root, stage, entry):
    before = stage / SNAPSHOT
    saved = {path.relative_to(before) for path in _files(before)}
    known = set(entry["known"])
    known.update(sdk_runtime.digest(before / name) for name in saved if not (before / name).is_symlink())
    if known != set(entry["known"]):
        # The snapshot empties as files move back. Remember its content first.
        entry["known"] = sorted(known)
        _save(stage, entry)
    missing = {Path(name) for name in entry["missing"]}
    existed = {Path(name) for name in entry["files"]}
    tops = [Path(name) for name in entry["paths"]]

    current = set()
    for name in tops:
        path = root / name
        if path.parent.resolve() != path.parent:
            raise ValueError(f"설치 파일 경로를 확인하세요. {name}")
        if path.is_dir() and not path.is_symlink():
            current.update(p.relative_to(root) for p in _files(path))
        elif os.path.lexists(path):
            current.add(name)

    def ours(name):
        info = (root / name).lstat()
        # Losing power can also leave a freshly written file empty.
        return stat.S_ISREG(info.st_mode) and (not info.st_size or name.as_posix() in _CONFIGS
                                               or sdk_runtime.digest(root / name) in known)

    for name in sorted(saved):
        source, path = before / name, root / name
        if name in current:
            if os.path.samestat(source.lstat(), path.lstat()):
                source.unlink()
                continue
            if not ours(name):
                continue  # Newer than the interrupted operation. Keep both.
        elif os.path.lexists(path):
            continue
        path.parent.mkdir(parents=True, exist_ok=True)
        if path.parent.resolve() != path.parent:
            raise ValueError(f"설치 파일 경로를 확인하세요. {name}")
        os.replace(source, path)
    for name in sorted(current - saved):
        if name in existed:
            continue  # Already back, from a recovery that was itself cut short.
        if name.as_posix() in _CONFIGS - {MANIFEST_NAME, INI_NAME}:
            continue  # REFramework writes its own settings too.
        if ours(name):
            (root / name).unlink()

    for folder in {root, *((root / name).parent for name in tops)}:
        for path in folder.glob(".decky-*") if folder.is_dir() else ():
            if _TEMP.fullmatch(path.name) and not path.is_symlink():
                with suppress(OSError):
                    shutil.rmtree(path) if path.is_dir() else path.unlink()

    folders = {root / name for name in entry["parents"]}
    for name in tops:
        folders.update(p for p in (root / name).rglob("*") if p.is_dir() and not p.is_symlink()
                       and not (before / p.relative_to(root)).is_dir())
        if name in missing:
            folders.add(root / name)
    for folder in sorted(folders, key=lambda path: -len(path.parts)):
        if folder.is_dir() and not folder.is_symlink():
            with suppress(OSError):
                folder.rmdir()  # Only if nothing else is in it.
    for folder in sorted(before.rglob("*")) if before.is_dir() else ():
        if folder.is_dir() and not folder.is_symlink():
            (root / folder.relative_to(before)).mkdir(parents=True, exist_ok=True)
