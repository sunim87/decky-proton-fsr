"""Put a game folder back after an operation was cut off by a power loss or restart.

``installer._recoverable_changes`` already undoes an operation that fails. That
code never runs when the process itself disappears, which left originals in a
hidden folder, half a payload in place and every later install refused. The
same snapshot now carries a small journal, so the next look at the game can
finish the rollback.

A finished operation swaps the journal for a marker that is deleted last, so a
folder whose cleanup was cut off is still recognised. No name alone makes a
folder or a file ours. Records must be real files written for that folder. What
is deleted carries the operation's random token, or still is what was recorded.
Anything else stays where it is.

Only content this plugin is known to have written is replaced. A file that
changed afterwards, e.g. by a game update or an edit, stays, and the older copy
is kept in a visible folder instead. Only the installation record has to match
the files that are back, so an unknown one goes to that folder itself.

The journal also states what every saved file contained. If one of them is no
longer that, nothing in the game is touched and the journal stays. Files are
checked again once they are back in the game. Only then does the journal list
them as returned, and only then may one of them differ later on.
"""

from contextlib import contextmanager, suppress
from functools import partial
from itertools import zip_longest
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import stat
import tempfile

from . import sdk_runtime
from .constants import BACKUP_DIR, INI_NAME, MANIFEST_NAME
from .inifile import operation, records, sync_directory, temporary  # noqa: F401, installer uses the latter

try:
    import fcntl
except ImportError:  # Windows, used by the development tests only
    fcntl = None

JOURNAL = "transaction.json"
DONE = "done.json"
LOCK = "lock"
LOCK_TEXT = "decky-optiscaler {}\n"
SNAPSHOT = "old"
WRITTEN = "written"
KEPT = "decky-recovered-files"
_STAGE = re.compile(r"\.decky-[a-z0-9_]{8}")
_TOKEN = re.compile(r"[0-9a-f]{16}")
_TEMP = re.compile(r"\.decky-(?:fsr4|ini|manifest)-(?:([0-9a-f]{16})-)?[a-z0-9_]{8}")
_UNREADABLE = "중단된 작업 기록을 읽을 수 없습니다."
_DAMAGED = "중단된 작업의 저장 파일이 변경되어 복구하지 않았습니다. {} · 복구 폴더 {}"
_UNVERIFIED = "이전 버전의 중단 기록에 확인 정보가 없어 자동으로 복구하지 않았습니다. {} · 복구 폴더 {}"
_DIGEST = re.compile(r"[0-9a-f]{64}")
# Rewritten by an operation with content that cannot be listed beforehand. Other
# programs and the user write them too, so each content is recorded when it is
# published. Without such a record a file is never taken for ours.
CONFIGS = {MANIFEST_NAME, INI_NAME, "re2_fw_config.txt",
            "re2_fw_config.txt.before-decky-menu", INI_NAME + ".before-decky-menu"}


def backup_name(name):
    """What a displaced file is called in the backup folder."""
    # Both layouts may displace a different DLL with the same basename.
    path = Path(name)
    if path.parts[0] == "OptiScaler" and path.suffix.lower() == ".dll":
        return "--".join(path.parts)
    return path.name


def work(stage, name):
    """Path for a file the running operation keeps in its own folder."""
    return stage / f"{operation.get()}-{name}"


def _head(stage):
    return json.dumps({"format": 1, "stage": stage.name})[:-1]


def _save(stage, journal):
    fd, name = tempfile.mkstemp(prefix="journal-", dir=stage)
    with os.fdopen(fd, "w", encoding="utf-8") as stream:
        json.dump({"format": 1, "stage": stage.name, **journal}, stream)
        stream.flush()
        os.fsync(stream.fileno())
    os.replace(name, stage / JOURNAL)
    # Nothing in the game may change before this record can be found again.
    sync_directory(stage)
    sync_directory(stage.parent)


def _open(path, flags):
    """Open a marker without following a link, also one that appears meanwhile."""
    if os.path.lexists(path) and not _marker(path):
        raise ValueError(_UNREADABLE)
    fd = os.open(path, flags | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_BINARY", 0), 0o600)
    info = os.fstat(fd)
    if not stat.S_ISREG(info.st_mode) or info.st_nlink > 1:
        os.close(fd)
        raise ValueError(_UNREADABLE)
    return fd


def _lock(stage):
    """Hold a lock that the system drops when this process ends, however it ends."""
    fd = _open(stage / LOCK, os.O_WRONLY | os.O_APPEND | os.O_CREAT)
    stream = open(fd, "a", encoding="utf-8", newline="")
    if fcntl:
        try:
            fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            stream.close()
            return None
        except OSError:
            pass  # Some mounted filesystems do not support locks.
    return stream


def _regular(path):
    try:
        return stat.S_ISREG(path.lstat().st_mode)
    except OSError:
        return False


def _marker(path):
    """A record of ours is a file of its own, never a link of either kind."""
    try:
        info = path.lstat()
    except OSError:
        return False
    return stat.S_ISREG(info.st_mode) and info.st_nlink <= 1


def _print(path):
    """Changes as soon as somebody replaces or edits the file."""
    info = path.lstat()
    return [stat.S_IFMT(info.st_mode), info.st_size, info.st_mtime_ns]


def _content(path):
    """What a saved file holds: its hash, or where a link points."""
    return f"-> {os.readlink(path)}" if path.is_symlink() else sdk_runtime.digest(path)


def _files(root):
    return [p for p in root.rglob("*") if p.is_symlink() or not p.is_dir()] if root.is_dir() else []


@contextmanager
def journal(stage, root):
    """Yield ``ready(paths, parents, written)``; call it once the snapshot is complete.

    It returns the record, for a rollback by the same process.
    """
    lock = _lock(stage)
    token = secrets.token_hex(8)
    current = operation.set(token)
    around = records.get()
    listing = None
    try:
        if lock:
            # The token tells an unfinished copy from a file of somebody else.
            lock.write(LOCK_TEXT.format(stage.name) + token + "\n")
            lock.flush()
            with suppress(OSError):
                os.fsync(lock.fileno())

        def ready(paths, parents, written):
            nonlocal listing
            for saved in _files(stage / SNAPSHOT):
                # Linked payload files need no flush. A copy must reach the disk first.
                if not saved.is_symlink() and saved.stat().st_nlink == 1:
                    with saved.open("rb") as stream, suppress(OSError):
                        os.fsync(stream.fileno())
            entry = {
                "token": token,
                "paths": [name.as_posix() for name in paths],
                "missing": [name.as_posix() for name in paths if not os.path.lexists(stage / SNAPSHOT / name)],
                # Tells an original that is already back from a file left over.
                "files": [p.relative_to(stage / SNAPSHOT).as_posix() for p in _files(stage / SNAPSHOT)],
                "saved": {p.relative_to(stage / SNAPSHOT).as_posix(): _print(p) for p in _files(stage / SNAPSHOT)},
                "content": {p.relative_to(stage / SNAPSHOT).as_posix(): _content(p) for p in _files(stage / SNAPSHOT)},
                "parents": [parent.relative_to(root).as_posix() for parent in parents],
                "known": sorted(set(written)),
            }
            _save(stage, entry)
            listing = records.set((*around, work(stage, WRITTEN)))
            return entry

        yield ready
    finally:
        if listing:
            records.reset(listing)
        operation.reset(current)
        if lock:
            lock.close()


def finished(stage):
    """The single step that turns a completed operation into a permanent one."""
    with suppress(FileNotFoundError):
        os.replace(stage / JOURNAL, stage / DONE)
        sync_directory(stage)


def release(stage):
    """Hand a folder holding files the user may need over to them for good."""
    # The lock goes first. On its own it would mark the folder as disposable.
    (stage / LOCK).unlink(missing_ok=True)
    (stage / JOURNAL).unlink(missing_ok=True)


def copy_original(stage, source, destination):
    """Copy a file into the snapshot. It gets its name there only once it is complete."""
    temp = work(stage, "copy")
    try:
        before = source.stat()
        with source.open("rb") as stream, temp.open("xb") as copy:
            shutil.copyfileobj(stream, copy)
            copy.flush()
            os.fsync(copy.fileno())
        with source.open("rb") as stream, temp.open("rb") as copy:
            same = all(one == other for one, other in zip_longest(*(iter(partial(f.read, 1024**2), b"")
                                                                   for f in (stream, copy))))
        now = source.stat()
        if not same or not os.path.samestat(before, now) or before.st_mtime_ns != now.st_mtime_ns:
            raise ValueError(f"파일이 변경되고 있어 작업을 중단했습니다. 다시 시도하세요. {source.name}")
        shutil.copystat(source, temp)
        if hasattr(os, "chown"):
            with suppress(OSError):
                os.chown(temp, now.st_uid, now.st_gid)
                os.chmod(temp, stat.S_IMODE(now.st_mode))
        os.rename(temp, destination)
    finally:
        with suppress(OSError):
            temp.unlink(missing_ok=True)


def proven(stage):
    """Settings the running operation wrote or saved. Ask before rolling back."""
    found = set()
    with suppress(OSError, ValueError, TypeError):  # The rollback matters more.
        found.update(_read(stage)["known"])
        found.update(sdk_runtime.digest(path) for path in _files(stage / SNAPSHOT)
                     if path.name in CONFIGS and _regular(path))
    return found


def clear_parked(stage, paths, known):
    """Delete what the running operation moved aside, once its rollback is complete."""
    for index, name in enumerate(paths):
        parked = work(stage, str(index))
        if name.as_posix() in CONFIGS and _regular(parked) and not _known(parked, known):
            with suppress(OSError):
                _set_aside(stage.parent, parked, name)  # Edited while the operation ran.
            continue
        for path in _files(parked) if parked.is_dir() and not parked.is_symlink() else [parked]:
            with suppress(OSError):
                path.unlink(missing_ok=True)
        _prune(parked)


def discard(stage):
    """Delete a folder that is no longer needed. Safe to repeat if cut short."""
    stage = Path(stage)
    root, before = stage.parent, stage / SNAPSHOT
    if (stage.is_symlink() or stage.resolve() != stage or before.is_symlink()
            or os.path.lexists(stage / JOURNAL) or not _ours(stage)):
        raise ValueError(_UNREADABLE)
    entry = _read(stage, DONE)
    saved = entry.get("saved", {}) if entry else {}
    token = entry.get("token") if entry else _lock_token(stage)
    kept = busy = False

    def remove(path):
        nonlocal busy
        try:
            path.unlink(missing_ok=True)
        except OSError:
            busy = True

    for path in _files(before):
        name = path.relative_to(before)
        # Without a record the snapshot was still being taken from the game.
        if path.parent.resolve() == path.parent and (
                saved.get(name.as_posix()) == _print(path) if entry else _copy_of(path, root / name)):
            remove(path)
        else:
            kept = True
    _prune(before)
    for path in list(stage.iterdir()):
        prefix, _, name = path.name.partition("-")
        own = token and prefix == token and not name.isdecimal()  # Numbers are parked files.
        if _regular(path) and (own or _unfinished_journal(stage, path)):
            remove(path)
    if entry:
        for index in range(len(entry["paths"])):
            parked = _parked(stage, entry, index)
            for path in _files(parked) if parked.is_dir() and not parked.is_symlink() else [parked]:
                if _written(path, entry):
                    remove(path)
            if token:
                _prune(parked)
    if busy:
        return  # The marker stays, so the next visit can try again.
    if kept:
        _keep_unused(root, stage)
    if _lock_state(stage) is not None:  # Ours to remove.
        (stage / LOCK).unlink()
    if entry:
        (stage / DONE).unlink(missing_ok=True)
    with suppress(OSError):
        stage.rmdir()  # Only if nobody else put something in it.


def _unfinished_journal(stage, path):
    """A temporary copy of our own record, possibly cut off while it was written."""
    if not path.name.startswith("journal-") or not _regular(path):
        return False
    head = _head(stage).encode()
    with path.open("rb") as stream:
        start = stream.read(len(head))
    return head.startswith(start)


def _copy_of(copy, source):
    """Whether the source still is what was copied. Then the copy is not needed."""
    try:
        first, second = copy.lstat(), source.lstat()
        if os.path.samestat(first, second):
            return True
        if stat.S_ISLNK(first.st_mode) and stat.S_ISLNK(second.st_mode):
            return os.readlink(copy) == os.readlink(source)
        if not stat.S_ISREG(first.st_mode) or not stat.S_ISREG(second.st_mode) or first.st_size != second.st_size:
            return False
        with copy.open("rb") as one, source.open("rb") as other:
            while data := one.read(1024**2):
                if other.read(len(data)) != data:
                    return False
        return True
    except OSError:
        return False


def _unchanged(source, path):
    first, second = source.lstat(), path.lstat()
    return first.st_mode == second.st_mode and first.st_mtime_ns == second.st_mtime_ns and _copy_of(source, path)


def _parked(stage, entry, index):
    """Where a rollback moved the current file. Builds before 0.1.13 used bare numbers."""
    token = entry.get("token")
    return stage / (f"{token}-{index}" if token else str(index))


def _written(path, entry):
    """Whether the operation is known to have written this parked file."""
    if not _regular(path):
        return False
    return _known(path, entry["known"]) and bool(path.lstat().st_size or entry.get("token"))


def _known(path, known):
    # Losing power can also leave a freshly written file empty.
    return not path.lstat().st_size or sdk_runtime.digest(path) in known


def _temporary(path, entry):
    """Whether a temporary name carries the token of this operation."""
    match = _TEMP.fullmatch(path.name)
    return bool(match and match[1] and match[1] == entry.get("token"))


def _prune(folder):
    """Remove empty folders only."""
    if folder.is_dir() and not folder.is_symlink():
        for path in sorted(folder.rglob("*"), reverse=True):
            if path.is_dir() and not path.is_symlink():
                with suppress(OSError):
                    path.rmdir()
        with suppress(OSError):
            folder.rmdir()


def pending(target):
    """Interrupted operations in this folder, the innermost one first."""
    found = []
    try:
        for stage in Path(target).glob(".decky-*"):
            if (_STAGE.fullmatch(stage.name) and not stage.is_symlink()
                    and _ours(stage)):
                found.append((stage.stat().st_ctime_ns, stage))
    except OSError:
        return []
    return [stage for _, stage in sorted(found, reverse=True)]


def _lock_text(stage):
    """What follows our text in the lock, or None if it is not ours."""
    path = stage / LOCK
    text = LOCK_TEXT.format(stage.name).encode()
    if not _marker(path) or path.stat().st_size > len(text) + 17:
        return None
    found = path.read_bytes()
    rest = found.removeprefix(text)
    return rest if rest != found and re.fullmatch(rb"[0-9a-f]{0,16}\n?", rest) else None


def _lock_state(stage):
    """True for our text, False for the empty lock of builds before 0.1.13, None for anything else."""
    if _lock_text(stage) is not None:
        return True
    return False if _marker(stage / LOCK) and not (stage / LOCK).stat().st_size else None


def _lock_token(stage):
    found = (_lock_text(stage) or b"").decode().strip()
    return found if _TOKEN.fullmatch(found) else None


def _ours(stage):
    """Whether a record written by this plugin says so. A matching name does not.

    A linked record counts for nothing, and neither does any other marker then.
    """
    if any(os.path.lexists(stage / name) and not _marker(stage / name) for name in (JOURNAL, DONE)):
        return False
    lock = _lock_state(stage)
    for name in (JOURNAL, DONE):
        if os.path.lexists(stage / name):
            if name == JOURNAL and lock is not None:
                return True  # Damage is reported when it is read.
            try:
                entry = _read(stage, name)
            except (OSError, ValueError):
                return False
            return entry is not None and "stage" in entry
    # An empty lock proves nothing. Nothing in the game needs to be undone
    # either, so a folder left like that is for the user to judge.
    return lock is True


def _read(stage, name=JOURNAL):
    """None means the game is untouched: still preparing, or already committed."""
    try:
        fd = _open(stage / name, os.O_RDONLY)
    except FileNotFoundError:
        return None
    with open(fd, encoding="utf-8") as stream:
        value = json.load(stream)
    if (not isinstance(value, dict) or value.get("format") != 1
            or value.get("stage", stage.name) != stage.name
            or not isinstance(value.get("saved", {}), dict)
            or not isinstance(value.get("content", {}), dict)
            or "token" in value and not (isinstance(value["token"], str) and _TOKEN.fullmatch(value["token"]))
            or not all(isinstance(value.get(key), list) and all(isinstance(v, str) for v in value[key])
                       for key in ("paths", "missing", "files", "parents", "known"))
            or not isinstance(value.get("returned", []), list)
            or not all(Path(v).parts and not Path(v).is_absolute() and ".." not in Path(v).parts
                       for key in ("paths", "missing", "files", "parents") for v in value[key])):
        raise ValueError(_UNREADABLE)
    listing = stage / f"{value['token']}-{WRITTEN}" if "token" in value else None
    if listing and _marker(listing):
        with open(_open(listing, os.O_RDONLY), encoding="ascii", errors="replace") as stream:
            value["known"] += [line for line in stream.read().splitlines() if _DIGEST.fullmatch(line)]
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
        if not _ours(stage):
            continue  # Before the lock, which would leave a marker there.
        lock = _lock(stage)
        if lock is None:
            return done  # Another instance is still working here.
        try:
            if (stage / SNAPSHOT).is_symlink():
                raise ValueError(_UNREADABLE)
            entry = _read(stage)
            if entry:
                verified = check_snapshot(root, stage, entry)
                if "content" not in entry or "stage" not in entry:
                    # Checked as well as an old record allows. From here on it is a new
                    # one, in case this recovery is cut short too.
                    entry.setdefault("content", {name: verified.get(name) or _content(stage / SNAPSHOT / name)
                                                 for name in entry["files"]})
                    _save(stage, entry)
                _roll_back(root, stage, entry, verified)
                _return_parked(root, stage, entry)
                _keep_unused(root, stage)
                finished(stage)
        finally:
            lock.close()
        discard(stage)
        done = True
        if logger:
            logger.warning("%s an interrupted OptiScaler operation in %s",
                           "Rolled back" if entry else "Cleaned up after", root)
    return done


def check_snapshot(root, stage, entry):
    """Refuse a rollback that would put something else back than what was saved.

    Runs before the first change, so the current files, the backup folder and
    the snapshot all stay as they are for the user to choose from. Returns what
    the files must contain after the rollback, except for linked ones.

    Records of 0.1.13 state size and time instead of the content. A file is then
    only returned if that still matches, or if it equals the original itself, see
    ``_vouched``. Records without either are never used. Releases before 0.1.13
    left no record at all, so ``pending`` does not list their folders.
    """
    before, content, prints = stage / SNAPSHOT, entry.get("content"), entry.get("saved", {})
    verified = {}
    for name in entry["files"]:
        saved, current = before / name, root / name
        problem = _DAMAGED
        if os.path.lexists(saved):
            if os.path.lexists(current) and os.path.samestat(saved.lstat(), current.lstat()):
                continue  # Linked, and the game still has this very file.
            found = _content(saved) if saved.is_symlink() or _regular(saved) else None
            if content is not None:
                intact = found is not None and found == content.get(name)
            elif name in prints:
                intact = found is not None and (
                    _print(saved) == prints[name] or _vouched(root, saved, name, entry, found))
            else:
                intact, problem = False, _UNVERIFIED
            verified[name] = found
        else:
            # Returned earlier, and possibly updated since. If it was never seen in the
            # game with the right content, something else happened to it. Our own file
            # there means the same.
            found = _content(current) if _plain(current) else None
            if found is None:
                intact = False
            elif content is not None and found == content.get(name) or (
                    content is None and name in prints and _print(current) == prints[name]):
                intact = True
            else:
                intact = name in entry.get("returned", ()) and found not in entry["known"]
            verified[name] = found
        if not intact:
            raise ValueError(problem.format(name, stage))
    return verified


def _vouched(root, saved, name, entry, content):
    """Whether the original of this very file still shows that the saved copy is right.

    That is the file in the game if nothing has replaced it, or what the operation
    moved to the backup folder. Both keep the recorded size and time. A backup from
    before the operation belongs to an earlier file, and other files prove nothing.
    """
    backup = f"{BACKUP_DIR}/{backup_name(name)}"
    places = [name]
    if not name.startswith(BACKUP_DIR + "/") and backup in entry["paths"] and backup not in entry["files"]:
        places.append(backup)
    # 0.1.13 also linked originals. Damage reaches both names then.
    return any(_plain(path) and not os.path.samestat(path.lstat(), saved.lstat())
               and _print(path) == entry["saved"][name] and _content(path) == content
               for path in (root / place for place in places))


def _holds(path, content):
    try:
        return _content(path) == content
    except OSError:
        return False


def differing(root, stage, returned, verified):
    """Files that are neither back in the game as checked nor still saved like that."""
    wrong = []
    for name, content in verified.items():
        path = Path(name)
        moved = any(top == path or top in path.parents for top in returned)
        if not _holds(root / name, content) and (moved or not _holds(stage / SNAPSHOT / name, content)):
            wrong.append(name)
    return wrong


def _plain(path):
    return path.is_symlink() or _regular(path)


def damaged(stage, name):
    return _DAMAGED.format(name, stage)


def confirm(stage, entry, wrong=(), kept=()):
    """Note which files were seen in the game with the right content.

    ``kept`` are those a newer file in the game keeps out, which are set aside next.
    Without the note, a file that changes later only stops the next recovery.
    """
    entry["returned"] = sorted(name for name in entry["files"] if name not in wrong and (
        name in kept or not os.path.lexists(stage / SNAPSHOT / name)))
    with suppress(OSError):
        _save(stage, entry)


def keep(stage, entry):
    """Leave a folder whose rollback was refused to the next look at the game."""
    if not any(os.path.lexists(stage / name) for name in (JOURNAL, DONE)):
        with suppress(OSError):
            _save(stage, entry)


def unfinished(target):
    """Folder of an operation that still has to be undone, or None."""
    return next((stage for stage in pending(target) if os.path.lexists(stage / JOURNAL)), None)


def _return_parked(root, stage, entry):
    """Bring back other mods' files if an ordinary rollback was itself cut off.

    ``installer`` moves the current files to numbered paths before it puts the
    originals back, and only then returns what it did not install.
    """
    for index, name in enumerate(entry["paths"]):
        parked = _parked(stage, entry, index)
        for source in _files(parked) if parked.is_dir() and not parked.is_symlink() else [parked]:
            if not os.path.lexists(source):
                continue
            path = Path(name) / source.relative_to(parked)
            if _written(source, entry):
                source.unlink()
                continue
            destination = root / path
            if os.path.lexists(destination):
                if _regular(source) and _regular(destination) and (
                        sdk_runtime.digest(destination) == sdk_runtime.digest(source)):
                    source.unlink()  # Already returned. Only the old name was left.
                    continue
                destination = stage / SNAPSHOT / path
            if os.path.lexists(destination) or not _real_parents(root, destination):
                continue  # Stays here. There is no safe place to return it to.
            destination.parent.mkdir(parents=True, exist_ok=True)
            os.replace(source, destination)


def _real_parents(root, path):
    """Whether every folder on the way is a real one, or does not exist yet."""
    for parent in path.relative_to(root).parents:
        folder = root / parent
        if os.path.lexists(folder) and (folder.is_symlink() or not folder.is_dir()):
            return False
    return True


def _kept_folder(root):
    folder, index = root / KEPT, 0
    while os.path.lexists(folder):
        index += 1
        folder = root / f"{KEPT}-{index}"
    return folder


def _keep_unused(root, stage):
    if _files(stage / SNAPSHOT):
        os.replace(stage / SNAPSHOT, _kept_folder(root))


def _set_aside(root, path, name):
    folder = _kept_folder(root)
    folder.mkdir()
    os.replace(path, folder / name)


def _roll_back(root, stage, entry, verified):
    before = stage / SNAPSHOT
    # Files somebody added to the snapshot do not belong in the game.
    listed = {Path(name) for name in entry["files"]}
    saved = {path.relative_to(before) for path in _files(before)} & listed
    known = set(entry["known"])
    known.update(verified.get(name.as_posix()) or sdk_runtime.digest(before / name)
                 for name in saved if not (before / name).is_symlink())
    if known != set(entry["known"]):
        # The snapshot empties as files move back. Remember its content first.
        entry["known"] = sorted(known)
        _save(stage, entry)
    missing = {Path(name) for name in entry["missing"]}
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
        return stat.S_ISREG(info.st_mode) and (_temporary(name, entry) or _known(root / name, known))

    manifest = Path(MANIFEST_NAME)
    if manifest in current and not ours(manifest) and not (
            manifest in listed and manifest not in saved):  # Already back.
        _set_aside(root, root / manifest, manifest)
        current.discard(manifest)

    wrong, placed, kept = [], [], []
    for name in sorted(saved):
        source, path = before / name, root / name
        if name in current and os.path.samestat(source.lstat(), path.lstat()):
            source.unlink()
            continue
        if not _holds(source, verified.get(name.as_posix(), entry["content"].get(name.as_posix()))):
            wrong.append(name.as_posix())  # Changed since the check.
            break
        if name in current:
            if _unchanged(source, path):
                source.unlink()
                placed.append(name)
                continue
            if not ours(name):
                kept.append(name.as_posix())
                continue  # Newer than the interrupted operation. Keep both.
        elif os.path.lexists(path):
            kept.append(name.as_posix())
            continue
        path.parent.mkdir(parents=True, exist_ok=True)
        if path.parent.resolve() != path.parent:
            raise ValueError(f"설치 파일 경로를 확인하세요. {name}")
        os.replace(source, path)
        placed.append(name)
    # What counts is what the game has now. Backups are only removed after this.
    for name in placed:
        if not _holds(root / name, verified.get(name.as_posix(), entry["content"].get(name.as_posix()))):
            wrong.append(name.as_posix())
            with suppress(OSError):
                os.replace(root / name, before / name)
    confirm(stage, entry, wrong, kept)
    if wrong:
        raise ValueError(damaged(stage, wrong[0]))
    for name in sorted(current - saved):
        if name in listed:
            continue  # Already back, from a recovery that was itself cut short.
        if name.as_posix() in CONFIGS - {MANIFEST_NAME, INI_NAME}:
            continue  # REFramework writes its own settings too.
        if ours(name):
            (root / name).unlink()

    for folder in {root, *((root / name).parent for name in tops)}:
        for path in folder.glob(".decky-*") if folder.is_dir() else ():
            if not _TEMP.fullmatch(path.name) or path.is_symlink():
                continue
            own = _temporary(path, entry)
            with suppress(OSError):
                if own and path.is_dir():
                    (path / MANIFEST_NAME).unlink(missing_ok=True)
                    path.rmdir()
                elif _regular(path) and (own or sdk_runtime.digest(path) in known):
                    path.unlink()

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
            destination = root / folder.relative_to(before)
            if not os.path.lexists(destination) and _real_parents(root, destination):
                destination.mkdir(parents=True)
