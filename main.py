"""Decky Proton FSR. Manage the owned DLL and optional MangoApp overlay."""

import asyncio
import contextlib
from functools import lru_cache
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import struct
import subprocess
import sys
import tempfile
import threading

import decky

try:
    import tomllib
except ImportError:  # Some Decky Loader bundles omit the TOML parser.
    tomllib = None


DLL = "amdxcffx64.dll"
SHARED_DLL = Path(".local/share/decky-fsr/4.1.2") / DLL
SIZE = 85_684_104
SHA256 = "c33a287f3048bf02311cae430b6a977500b94ca7b315cd7bff751e6b03e483e3"
OWNER = ".decky-fsr-owner"
LOCK = threading.Lock()
OVERLAY_LIMIT = 4 * 1024 * 1024
MARKER_LIMIT = 128


def _home():
    return Path(getattr(decky, "DECKY_USER_HOME", None) or getattr(decky, "HOME", None) or Path.home())


def _plugin_dir():
    return Path(getattr(decky, "DECKY_PLUGIN_DIR", None) or Path(__file__).parent)


def _system_python(*args, **kwargs):
    python = sys.executable if os.name == "nt" else "/usr/bin/python3"
    # Decky's bundled libraries and any loader hooks are not meant for SteamOS Python.
    env = {key: value for key, value in os.environ.items() if not key.startswith("LD_")}
    return subprocess.run([python, "-I", "-B", *args], env=env, stderr=subprocess.DEVNULL, **kwargs)


def _download(output):
    # Use SteamOS Python for its system CA store and LZMA support. The helper
    # receives no user-controlled arguments and writes only to the staging file.
    helper = _plugin_dir() / "fetch_driver.py"
    if not _plain(_info(helper)) or not _optional_file(helper):
        raise ValueError("다운로드 모듈을 읽을 수 없습니다. 플러그인 설치와 권한을 확인하세요.")
    try:
        run = _system_python(str(helper), timeout=180, stdin=subprocess.DEVNULL, stdout=output)
    except subprocess.TimeoutExpired as exc:
        raise ValueError("다운로드 시간이 초과됐습니다. 인터넷 연결을 확인하세요.") from exc
    except OSError as exc:
        raise ValueError("다운로드 모듈을 실행할 수 없습니다. 시스템 Python 3을 확인하세요.") from exc
    if run.returncode:
        raise ValueError({
            2: "AMD 서버에서 파일을 받지 못했습니다. 네트워크를 확인하고 다시 시도하세요.",
            3: "AMD 드라이버 파일이 예상한 버전과 다르거나 손상됐습니다.",
            4: "DLL을 쓸 수 없습니다. 저장 공간과 폴더 권한을 확인하세요.",
        }.get(run.returncode, "DLL을 준비하지 못했습니다. 시스템 Python 3과 LZMA 지원을 확인하세요."))


def _info(path):
    try:
        return path.lstat()
    except FileNotFoundError:
        return None


def _plain(info):
    return info is not None and stat.S_ISREG(info.st_mode) and info.st_nlink == 1


def _file_stamp(info):
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns


def _identity(info):
    return _file_stamp(info) if _plain(info) else None


def _read_limited(path, limit):
    """Never load more than the limit, even if the file grows after it was checked."""
    with path.open("rb") as stream:
        raw = stream.read(limit + 1)
    if len(raw) > limit:
        raise ValueError("File is too large")
    return raw


def _sync_directory(folder):
    """A rename only survives a power loss once its folder is on disk."""
    if os.name == "nt":
        return
    with contextlib.suppress(OSError):  # Some mounted filesystems do not support it.
        fd = os.open(folder, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)


def _write_synced(path, data):
    with path.open("xb") as stream:
        stream.write(data)
        stream.flush()
        os.fsync(stream.fileno())


def _directory_safe(home, directory, create):
    # Do not resolve symlinks inside the writable hierarchy, even dangling ones.
    here = home
    for part in directory.relative_to(home).parts:
        here = here / part
        if create:
            here.mkdir(mode=0o700, exist_ok=True)
        info = _info(here)
        if info and not stat.S_ISDIR(info.st_mode):
            return False
    return True


def _hash(path, output=None):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        while block := stream.read(1024 * 1024):
            digest.update(block)
            if output is not None:
                output.write(block)
    return digest.hexdigest()


@lru_cache(maxsize=4)
def _cached_hash(path, identity):
    # Switching selected games should not reread 82 MiB on every status request.
    return _hash(path)


def _inspect(path, verify=False):
    item = _info(path)
    owner = path.with_name(OWNER)
    marker = _info(owner)
    if not marker:
        return "foreign" if item else "missing"
    if not _plain(marker) or marker.st_size > MARKER_LIMIT:
        return "foreign"
    try:
        receipt = _read_limited(owner, MARKER_LIMIT)
    except ValueError:  # Replaced by something larger since the check above.
        return "foreign"
    match = re.fullmatch(rb"decky-fsr 4\.1\.2 ([a-f0-9]{64}) ([0-9]+)\n", receipt)
    if not match or match[1] != SHA256.encode("ascii"):
        return "foreign"
    if not item:
        return "missing"
    if not _plain(item):
        return "foreign"
    if item.st_size != SIZE or item.st_ino != int(match[2]):
        return "changed"
    if verify:
        digest = _hash(path)
    else:
        # A cached digest cannot establish that the DLL is still readable.
        with path.open("rb") as stream:
            if not os.path.samestat(item, os.fstat(stream.fileno())):
                return "changed"
        digest = _cached_hash(path, _identity(item))
    # The hash can take time on slow storage. Reject a file or marker that was
    # replaced during that read rather than unlinking a new occupant.
    if _identity(item) != _identity(_info(path)) or _identity(marker) != _identity(_info(owner)):
        return "changed"
    return "installed" if digest == SHA256 else "changed"


def _publish(staged, target):
    # Windows rename fails if the destination already exists. POSIX rename
    # would replace it, so publish via an exclusive hard link on SteamOS.
    if os.name == "nt":
        staged.rename(target)
    else:
        os.link(staged, target)
        # Release the staging link now so an interruption between publishing
        # the receipt and the DLL leaves a recognizable, single-link receipt.
        # The target is already live. Let TemporaryDirectory retry cleanup if
        # unlink fails instead of reporting the publication itself as failed.
        with contextlib.suppress(OSError):
            staged.unlink()


def _install(path):
    source = _plugin_dir() / "assets" / DLL
    marker = path.with_name(OWNER)
    info = _info(source)
    if info and (not stat.S_ISREG(info.st_mode) or info.st_size != SIZE):
        raise ValueError("패키지의 DLL을 확인할 수 없습니다. 플러그인을 다시 설치하세요.")
    # Stage beside the destination so we can publish a complete file without
    # overwriting any pre-existing path. Only unlink our own files on failure.
    with tempfile.TemporaryDirectory(dir=path.parent, prefix=".install-") as staging:
        staged = Path(staging) / DLL
        with staged.open("xb") as out:
            if info:  # A local, offline installation may already have the source.
                _hash(source, out)
            else:
                _download(out)
            out.flush()
            os.fsync(out.fileno())
        if staged.stat().st_size != SIZE or _hash(staged) != SHA256:
            raise ValueError("DLL의 크기 또는 SHA-256이 일치하지 않아 설치를 중단했습니다.")
        staged.chmod(0o600)
        receipt = Path(staging) / OWNER
        expected = f"decky-fsr 4.1.2 {SHA256} {staged.stat().st_ino}\n".encode("ascii")
        _write_synced(receipt, expected)
        previous = _info(marker)
        if _inspect(path) != "missing":
            raise FileExistsError()
        # A valid receipt can remain if the DLL was manually removed.
        # Never delete a new marker that appeared while verifying the old one.
        if previous:
            if not _plain(previous) or _identity(previous) != _identity(_info(marker)):
                raise FileExistsError()
            marker.unlink()
        staged_marker = receipt.stat()
        _publish(receipt, marker)

        def still_ours():
            # An in-place edit retains the inode, so compare the contents too.
            current = _info(marker)
            return (_plain(current) and os.path.samestat(current, staged_marker)
                    and current.st_size == len(expected) and _read_limited(marker, MARKER_LIMIT) == expected)

        if not still_ours():
            raise ValueError("설치 기록이 바뀌어 DLL 설치를 중단했습니다. 새로고침하세요.")
        try:
            _publish(staged, path)
        except OSError:
            if still_ours():
                marker.unlink()
            raise
        # Losing only the receipt would turn our DLL into an unremovable foreign file.
        _sync_directory(path.parent)


def _clear_staging(staging):
    if os.unlink not in os.supports_dir_fd:  # Windows, used by the development tests only
        if stat.S_ISDIR(staging.lstat().st_mode):
            files = list(staging.iterdir())
            if all(f.name in (DLL, OWNER) and stat.S_ISREG(f.lstat().st_mode) for f in files):
                for file in files:
                    file.unlink()
                staging.rmdir()
        return
    # Work on the opened folder, so a link put in its place is never followed.
    fd = os.open(staging, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        names = os.listdir(fd)
        if not all(name in (DLL, OWNER) and
                   stat.S_ISREG(os.stat(name, dir_fd=fd, follow_symlinks=False).st_mode) for name in names):
            return
        for name in names:
            os.unlink(name, dir_fd=fd)
    finally:
        os.close(fd)
    staging.rmdir()


@lru_cache(maxsize=4)
def _drop_interrupted(folder):
    """Clear our staging folders left by a power loss, once per plugin start.

    They hold up to 85 MB each. A publish cut short also leaves a second link
    there, which makes the finished DLL or its receipt look like someone else's.
    """
    for staging in folder.glob(".install-*"):
        if not re.fullmatch(r"\.install-[a-z0-9_]{8}", staging.name):
            continue
        with contextlib.suppress(OSError):
            _clear_staging(staging)


def _manage(home, path, action):
    if not _directory_safe(home, path.parent, False):
        return "foreign", "DLL 폴더가 링크이거나 일반 폴더가 아닙니다."
    _drop_interrupted(path.parent)
    marker = path.with_name(OWNER)
    receipt = _identity(_info(marker)) if action == "remove" else None
    candidate = _identity(_info(path)) if action == "remove" else None
    state = _inspect(path, verify=action != "status")
    if state == "foreign":
        return state, "기존 파일이나 링크를 보호하기 위해 변경하지 않습니다."
    if state == "changed":
        return state, "설치 이후 DLL이 변경되어 자동으로 덮어쓰거나 삭제하지 않습니다."
    if action == "install" and state == "missing":
        if not _directory_safe(home, path.parent, True):
            raise ValueError("DLL 폴더를 확인할 수 없습니다.")
        _install(path)
        if _inspect(path) != "installed":
            raise ValueError("설치한 DLL을 검증할 수 없습니다.")
        return "installed", "FSR 4.1.2 DLL을 설치했습니다."
    if action == "remove" and state == "installed":
        if not receipt or _identity(_info(marker)) != receipt:
            return "changed", "설치 기록이 바뀌어 삭제를 중단했습니다. 새로고침하세요."
        if not candidate or _identity(_info(path)) != candidate:
            return "changed", "DLL이 바뀌어 삭제를 중단했습니다. 새로고침하세요."
        path.unlink()
        _cached_hash.cache_clear()
        try:
            current = _info(marker)
            if current is not None:
                if _identity(current) != receipt:
                    return "foreign", "공용 DLL을 삭제했습니다. 삭제 도중 바뀐 설치 기록은 보존했습니다."
                marker.unlink(missing_ok=True)
        except OSError:
            # The DLL itself is already gone. A valid stale receipt can be
            # replaced on the next installation after permissions recover.
            return "missing", "공용 DLL을 삭제했습니다. 설치 기록을 정리할 수 없어 폴더 권한을 확인해야 합니다."
        return "missing", "공용 DLL을 삭제했습니다. 게임별 시작 옵션은 유지됩니다."
    return state, "DLL 설치 및 검증 완료" if state == "installed" else "DLL 미설치"


def _steam_directory(path):
    # is_dir() can hide permission errors. An inaccessible account must not
    # make an unrelated account look like the only one on the machine.
    try:
        return stat.S_ISDIR(path.stat().st_mode)
    except (FileNotFoundError, NotADirectoryError):
        return False


def _steam_roots(home, *, for_hints=False):
    roots = []
    for sub in (".local/share/Steam", ".steam/steam", ".steam/root"):
        candidate = home / sub
        try:
            if _steam_directory(candidate):
                root = candidate.resolve()
                if root not in roots:
                    roots.append(root)
        except (OSError, RuntimeError):
            # Only display hints may use a partial search. VDF reads must
            # still abort if an inaccessible root could hide another account.
            if not for_hints:
                raise
    return roots


def _optional_file(path, *, executable=False):
    # Only inspect a bounded prefix. Never load the library or run the tool.
    try:
        if not path.is_file() or (executable and not os.access(path, os.X_OK)):
            return False
        with path.open("rb") as f:
            return bool(f.read(1))
    except (OSError, ValueError, RuntimeError):
        return False


_PROTON_NAME = re.compile(r"cachyos|dw[ _-]*proton", re.I)
_VERSION_SUFFIX = r"(\d[\w.+-]{0,62}?)(?:-(?:x86_64|aarch64))?"
_CACHY_VERSION = re.compile(r"(?:\d+[ \t]+)?(?:proton-)?cachyos[ _-]+" + _VERSION_SUFFIX, re.I | re.ASCII)
_DW_VERSION = re.compile(r"(?:\d+[ \t]+)?dw[ _-]*proton[ _-]+" + _VERSION_SUFFIX, re.I | re.ASCII)
_GE_NAME = re.compile(r"^ge[ _-]*proton(?=[\d _.-]|latest\b|$)", re.I)
_GE_VERSION = re.compile(r"(?:\d+[ \t]+)?ge[ _-]*proton[ _-]*" + _VERSION_SUFFIX, re.I | re.ASCII)


def _proton_version(entry):
    # Updaters can replace the build without renaming the 'Latest' directory.
    ge = _GE_NAME.match(entry.name)
    pattern = _GE_VERSION if ge else _CACHY_VERSION if "cachyos" in entry.name.lower() else _DW_VERSION
    path = entry / "version"
    try:
        info = path.lstat()
        if stat.S_ISREG(info.st_mode) and info.st_size <= 512:
            with path.open("rb") as f:
                match = pattern.fullmatch(f.readline(513).strip().decode("ascii", errors="replace"))
            if match:
                return match[1]
    except (OSError, RuntimeError):
        pass  # Missing metadata should not hide an installed compatibility tool.
    # Official GE archives also carry the release tag in the folder name.
    if ge and (match := _GE_VERSION.fullmatch(entry.name)):
        return match[1]
    return None


@lru_cache(maxsize=32)
def _fsr_switches(path, stamp):
    # This is only a hint about launch options, never proof of in-game use.
    with path.open("rb") as stream:
        if _file_stamp(os.fstat(stream.fileno())) != stamp:
            return False
        script = stream.read(512 * 1024)
    return b"PROTON_FSR4_UPGRADE" in script and b"FSR4_MODEL" in script


def _protons(home):
    versions = {}
    switches = {}
    for root in _steam_roots(home, for_hints=True):
        tools = root / "compatibilitytools.d"
        try:
            if not tools.is_dir():
                continue
            entries = list(tools.iterdir())
        except (OSError, RuntimeError):
            continue
        for entry in entries:
            if (_PROTON_NAME.search(entry.name) or _GE_NAME.match(entry.name)) and _optional_file(entry / "proton"):
                # A second Steam installation may have the same directory name
                # with missing metadata. Prefer the first readable version.
                if not versions.get(entry.name):
                    versions[entry.name] = _proton_version(entry)
                try:
                    launcher = entry / "proton"
                    info = launcher.stat()
                    hint = stat.S_ISREG(info.st_mode) and _fsr_switches(launcher, _file_stamp(info))
                except (OSError, RuntimeError):
                    hint = False
                # More than one Steam root can contain a tool with this name.
                switches[entry.name] = hint and entry.name not in switches
    return sorted(versions, key=str.lower), versions, switches


def _layer_binary(path):
    # A partial copy may have a complete ELF header but be missing a load
    # segment. Probe the program table without loading or executing the file.
    if not path.is_file():
        return False
    with path.open("rb") as f:
        info = os.fstat(f.fileno())
        size = info.st_size
        h = f.read(64)
        if len(h) != 64 or h[:4] != b"\x7fELF" or h[5] != 1 or h[16:18] != b"\x03\x00":
            return False
        if h[4] == 2:  # ELF64
            start, stride, count = struct.unpack_from("<Q14xHH", h, 32)
            segment = struct.Struct("<I4xQ16xQ16x")
        elif h[4] == 1:  # ELF32
            start, stride, count = struct.unpack_from("<I10xHH", h, 28)
            segment = struct.Struct("<II8xI12x")
        else:
            return False
        if stride != segment.size or not count or start + stride * count > size:
            return False
        f.seek(start)
        table = f.read(stride * count)
        if len(table) != stride * count:
            return False
        present = False
        for kind, offset, length in segment.iter_unpack(table):
            if kind == 1 and length:  # PT_LOAD
                if offset + length > size:
                    return False
                present = True
    # An installer can swap the library while this descriptor still points
    # at the previous, complete version.
    return present and _file_stamp(info) == _file_stamp(path.stat())


def _lsfg_layer(home):
    manifest = home / ".local/share/vulkan/implicit_layer.d/VkLayer_LSFGVK_frame_generation.json"
    try:
        if not manifest.is_file():
            return False
        with manifest.open("rb") as f:
            info = os.fstat(f.fileno())
            if not stat.S_ISREG(info.st_mode) or info.st_size > 1_048_576:
                return False
            raw = f.read(info.st_size + 1)
        if len(raw) != info.st_size:
            return False
        layer = json.loads(raw.decode("utf-8-sig")).get("layer")
        if not isinstance(layer, dict) or layer.get("name") != "VK_LAYER_LSFGVK_frame_generation":
            return False
        library = layer.get("library_path")
        if not isinstance(library, str) or not library:
            return False
        # Vulkan resolves relative library paths from the manifest directory.
        return _layer_binary(manifest.parent / library) and _file_stamp(info) == _file_stamp(manifest.stat())
    except (OSError, ValueError, AttributeError, RuntimeError):
        return False


# Pass TOML as data on stdin, never as Python code or a command-line argument.
# Return only the two fields used by the installation and profile checks.
_LSFG_TOML = """
import json, sys, tomllib
config = tomllib.load(sys.stdin.buffer)
options = config.get("global")
dll = options.get("dll") if isinstance(options, dict) else None
profiles = config.get("profile", [])
if isinstance(profiles, list):
    profiles = [{"active_in": p.get("active_in", [])} if isinstance(p, dict) else None for p in profiles]
else:
    profiles = None
print(json.dumps({"global": {"dll": dll if isinstance(dll, str) else None}, "profile": profiles}, default=lambda _: None))
"""


def _lsfg_config(home, *, evaluate=None):
    path = home / ".config/lsfg-vk/conf.toml"
    limit = 4_194_304
    try:
        # A profile may be edited in Decky LSFG while the system parser is
        # running. Retry once, never report an outdated registration decision.
        for _ in range(2):
            if not path.is_file():
                return None
            with path.open("rb") as f:
                info = os.fstat(f.fileno())
                if not stat.S_ISREG(info.st_mode) or info.st_size > limit:
                    return None
                data = f.read(limit + 1)
            if len(data) != info.st_size:
                continue
            # Windows text editors may prepend a UTF-8 BOM. Normalize only
            # the parser input so both Python environments read the same file.
            data = data.removeprefix(b"\xef\xbb\xbf")
            # Empty TOML parses as {}, including while an editor is truncating
            # the file. It cannot establish that a game has been unregistered.
            if not data.strip():
                continue
            try:
                if tomllib is not None:
                    config = tomllib.loads(data.decode("utf-8"))
                else:
                    run = _system_python("-c", _LSFG_TOML, input=data, stdout=subprocess.PIPE, timeout=3)
                    config = json.loads(run.stdout) if run.returncode == 0 else None
            except ValueError:
                # An editor may have completed a partial TOML write during
                # parsing. Retry only if the snapshot actually changed.
                config = None
            result = None
            if isinstance(config, dict) and config:
                # Resolving the DLL may block on removable storage. Discard
                # both results if Decky LSFG changed profiles in the meantime.
                result = evaluate(config) if evaluate else config
            if _file_stamp(info) == _file_stamp(path.stat()):
                return result
        return None
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError):
        return None


def _lsfg_dll(config):
    options = config.get("global") if config is not None else None
    dll = options.get("dll") if isinstance(options, dict) else None
    if not isinstance(dll, str) or not Path(dll).is_absolute():
        return None
    # Require a PE DLL with complete file-backed sections. Reading only the
    # header would also accept a DLL that Steam has only partially written.
    path = Path(dll)
    try:
        if not path.is_file():
            return False
        with path.open("rb") as f:
            info = os.fstat(f.fileno())
            dos = f.read(64)
            if len(dos) != 64 or not dos.startswith(b"MZ"):
                return False
            offset = int.from_bytes(dos[60:64], "little")
            size = info.st_size
            if not 64 <= offset <= size - 24:
                return False
            f.seek(offset)
            header = f.read(24)
            if len(header) != 24 or not header.startswith(b"PE\0\0") or not header[23] & 0x20:
                return False
            count, optional = struct.unpack_from("<H12xH", header, 6)
            start = offset + 24 + optional
            section = struct.Struct("<16xII16x")
            if not count or start + section.size * count > size:
                return False
            f.seek(start)
            table = f.read(section.size * count)
            if len(table) != section.size * count:
                return False
            present = False
            for length, pointer in section.iter_unpack(table):
                if length:
                    if pointer + length > size:
                        return False
                    present = True
        return present and _file_stamp(info) == _file_stamp(path.stat())
    except (OSError, ValueError, RuntimeError):
        return False


def _profile(config, appid):
    if not appid or config is None:
        return None
    try:
        profiles = config.get("profile", [])
        targets = {str(appid)}
        if isinstance(appid, int) and 2**31 <= appid < 2**32:
            targets.add(str(appid - 2**32))  # Signed non-Steam shortcut ID.
        if not isinstance(profiles, list):
            return None
        malformed = False
        for profile in profiles:
            if not isinstance(profile, dict):
                malformed = True
                continue
            active = profile.get("active_in", [])
            if type(active) in (str, int):
                active = [active]
            if not isinstance(active, list):
                malformed = True
                continue
            for item in active:
                if type(item) not in (str, int):
                    malformed = True
                elif str(item) in targets:
                    return True
        return None if malformed else False
    except (OSError, ValueError, AttributeError, TypeError, RuntimeError):
        return None


def _status(action, appid):
    home = _home()
    path = home / SHARED_DLL
    mako = home / ".local/bin/mako-run"
    wrapper = home / ".lsfg"
    result = dict(ok=False, state="error", path=str(path), makopath=str(mako),
                  protons=[], protonVersions={})
    try:
        if not home.is_absolute() or not home.is_dir() or home == Path("/root"):
            raise ValueError("사용자 홈 폴더를 확인할 수 없습니다.")
        with LOCK:
            state, message = _manage(home, path, action)
        result.update(state=state, ok=action == "status" or state in ("installed", "missing"),
                      message=message)
    except ValueError as exc:
        result["message"] = str(exc)
    except OSError:
        result["message"] = "DLL 파일을 처리할 수 없습니다. 저장 공간과 폴더 권한을 확인하세요."
    result.update(mako=_optional_file(mako, executable=True),
                  lsfg=_optional_file(wrapper, executable=True),
                  lsfgLayer=_lsfg_layer(home))
    result["protons"], result["protonVersions"], result["protonFsr"] = _protons(home)
    result["lsfgDll"], result["lsfgProfile"] = _lsfg_config(
        home, evaluate=lambda config: (_lsfg_dll(config), _profile(config, appid))) or (None, None)
    # A MAKO-only setup has no LSFG profile to query. A broken, unreadable
    # or half-written LSFG configuration is still an unknown state.
    result["lsfgAbsent"] = False
    if not result["lsfg"] and not result["lsfgLayer"] and result["lsfgProfile"] is None:
        try:
            (home / ".config/lsfg-vk/conf.toml").lstat()
        except FileNotFoundError:
            result["lsfgAbsent"] = True
        except OSError:
            pass
    return result


# Parse only Steam's quoted KeyValues text grammar. Never infer empty launch
# options from malformed VDF, missing apps, shortcuts, or conflicting accounts.
_TOKEN = re.compile(r'\s+|//[^\n]*|[{}]|"((?:[^"\\]|\\.)*)"')
_ESCAPES = {'"': '"', '\\': '\\', 'n': '\n', 'r': '\r', 't': '\t'}


def _options_from_vdf(text, appid):
    if "\0" in text:
        return None
    target = ("userlocalconfigstore", "software", "valve", "steam", "apps", str(appid))
    stack, key, pos = [], None, 0
    seen = set()
    result = None
    while pos < len(text):
        token = _TOKEN.match(text, pos)
        if not token:
            return None
        pos = token.end()
        value = token[0]
        if value.isspace() or value.startswith("//"):
            continue
        if value == "}":
            if key is not None or not stack:
                return None
            stack.pop()
        elif value == "{":
            if key is None or len(stack) >= 128:
                return None
            stack.append(key)
            key = None
            if tuple(stack) == target:
                result = ""
            if tuple(stack) == target + ("launchoptions",):
                return None
        elif key is None:
            key = token[1].lower()
            current = tuple(stack) + (key,)
            if current == target[:len(current)] or current == target + ("launchoptions",):
                if current in seen:
                    return None
                seen.add(current)
        else:
            if tuple(stack) == target and key == "launchoptions":
                result = re.sub(r'\\(["\\nrt])', lambda m: _ESCAPES[m[1]], token[1])
            key = None
    return None if stack or key is not None else result


def _read_options(appid, account):
    if type(appid) is not int or not 0 < appid < 2**31:
        return None
    if type(account) is not int or not 0 <= account < 2**32:
        return None
    try:
        configs = set()
        for root in _steam_roots(_home()):
            users = root / "userdata"
            if not _steam_directory(users):
                continue
            for user in users.iterdir():
                if not re.fullmatch(r"[1-9][0-9]{0,9}", user.name) or int(user.name) >= 2**32:
                    continue
                if account and user.name != str(account):
                    continue
                if _steam_directory(user):
                    configs.add(user / "config/localconfig.vdf")
        if len(configs) != 1:
            return None
        config = configs.pop()
        limit = 16_777_216
        info = config.stat()
        if not stat.S_ISREG(info.st_mode) or info.st_size > limit:
            return None
        with config.open("rb") as stream:
            if not os.path.samestat(info, os.fstat(stream.fileno())):
                return None
            data = stream.read(limit + 1)
        if len(data) != info.st_size:
            return None
        result = _options_from_vdf(data.decode("utf-8-sig"), appid)
        # Steam can atomically replace localconfig.vdf while we parse it.
        return result if _file_stamp(info) == _file_stamp(config.stat()) else None
    except (OSError, ValueError, RuntimeError):
        return None


_STEAM_HEADER = "control=mangohud\nmangoapp_steam\nfsr_steam_sharpness=5\nnis_steam_sharpness=10\n"
_STEAM_LEGACY = (
    "no_display",
    "frame_timing=0\ncpu_stats=0\ngpu_stats=0\nfps=1\nfps_only\nlegacy_layout=0\nwidth=40\nframetime=0",
    "legacy_layout=0\nhorizontal\nbattery\ngpu_stats\ncpu_stats\ncpu_power\ngpu_power\nram\nfps\n"
    "frametime=0\nhud_no_margin\ntable_columns=14\nframe_timing=1",
    "cpu_temp\ngpu_temp\nram\nvram\nio_read\nio_write\narch\ngpu_name\ncpu_power\ngpu_power\nwine\nframetime\nbattery",
    "full\ncpu_temp\ngpu_temp\nram\nvram\nio_read\nio_write\narch\ngpu_name\ncpu_power\ngpu_power\nwine\nframetime\nbattery",
)
_STEAM_BODIES = [(layout, f"preset={n}") for n, layout in enumerate(_STEAM_LEGACY)]
STEAM_CONFIG = [[_STEAM_HEADER + body for body in pair] for pair in _STEAM_BODIES]

# Overlay integration based on MangoPeel Neo v0.1.2 (BSD-3-Clause).


_OVERLAY_PROC = Path("/proc")
_OVERLAY_USERS = Path("/run/user")


def _overlay_session(uid):
    # With per-connector rendering Gamescope may run several MangoApps, or
    # none while hidden. Steam inherits the same file in Game Mode.
    apps, steam = set(), set()
    for proc in _OVERLAY_PROC.iterdir():
        if not proc.name.isdigit():
            continue
        try:
            if proc.stat().st_uid != uid:
                continue
            name = (proc / "comm").read_bytes().strip()
            if name not in (b"mangoapp", b"steam"):
                continue
            env = (proc / "environ").read_bytes().split(b"\0")
            if name == b"steam" and b"STEAM_USE_MANGOAPP=1" not in env:
                continue
            paths = steam if name == b"steam" else apps
            for item in env:
                key, _, value = item.partition(b"=")
                if key == b"MANGOHUD_CONFIGFILE" and value:
                    paths.add(Path(os.fsdecode(value)))
        except (OSError, RuntimeError, ValueError):
            continue
    # Do not use process order or file timestamps to choose between sessions.
    if len(steam) == 1:
        path = steam.pop()
        return path if not apps or path in apps else None
    if not steam and len(apps) == 1:
        return apps.pop()
    return None


def _overlay_path():
    try:
        uid = _home().stat().st_uid
        file = _overlay_session(uid)
        if not file:
            return None
        runtime = _OVERLAY_USERS / str(uid)
        # gamescope-session can supply a directory. When it doesn't, Gamescope
        # creates k_szGamescopeTempMangoappTemplate directly under XDG_RUNTIME_DIR.
        session_file = (file.parent.parent == runtime and file.name == "mangohud.config"
                        and re.fullmatch(r"gamescope\.[A-Za-z0-9_.-]+", file.parent.name))
        temp_file = file.parent == runtime and re.fullmatch(r"gamescope-mangoapp-[A-Za-z0-9]{8}", file.name)
        if not (session_file or temp_file):
            return None
        parent = file.parent.lstat()
        if parent.st_uid != uid or not stat.S_ISDIR(parent.st_mode):
            return None
        info = file.lstat()
        if _plain(info) and info.st_uid == uid and info.st_size <= 65536 and file.resolve() == file:
            return file
    except (OSError, RuntimeError, ValueError):
        # A session switch can remove procfs entries or the runtime directory.
        pass
    return None


_HUD_MARKERS = ("# decky_proton_fsr=", "decky_proton_fsr=")
_INITIAL_MARKER = "# steam_initial=hidden\n"
_RESTORE_MARKER = "# decky_restore="
_OVERLAY_METADATA = re.compile(r"(?m)^[ \t\ufeff]*(?:#[ \t]*)?(?:decky_proton_fsr|decky_restore|steam_initial)\b")
_STEAM_LEVELS = {frozenset(body.splitlines()): n for n, pair in enumerate(_STEAM_BODIES) for body in pair}


def _steam_layout(text):
    """Recognize Steam's own presets without taking over arbitrary MangoHud files."""
    metadata, body, keys = [], set(), set()
    for line in text.removeprefix("\ufeff").split("\n"):
        line = line.partition("#")[0].strip(" \t\r")
        if not line:
            continue
        key, sep, value = line.partition("=")
        key = key.rstrip(" \t")
        if key in keys:
            return -1, [], False
        keys.add(key)
        item = key + sep + value.lstrip(" \t")
        if item in ("control=mangohud", "mangoapp_steam", "mangoapp_steam=1"):
            metadata.append(item)
        elif re.fullmatch(r"(?:fsr|nis)_steam_sharpness=[0-9]{1,3}", item):
            metadata.append(item)
        else:
            body.add(item)
    # A bare preset or no_display can belong to another tool or an uninitialized session.
    if "mangoapp_steam" not in keys and not {"control", "fsr_steam_sharpness", "nis_steam_sharpness"} <= keys:
        return -1, [], False
    return _STEAM_LEVELS.get(frozenset(body), -1), metadata, "preset" not in keys


def _overlay_level(text):
    match = re.match(r"^(?:# decky_proton_fsr|decky_proton_fsr|mangopeel_neo_flag|mangopeel_flag)=([0-4])(?:\r?\n|$)", text)
    if match:
        if text.startswith("mangopeel") and _OVERLAY_METADATA.search(text):
            return -1
        return int(match[1])
    # A moved or damaged marker can leave a remapped preset underneath.
    # It is never safe to reinterpret that preset as Steam's selected level.
    if _OVERLAY_METADATA.search(text):
        return -1
    return _steam_layout(text)[0]


def _initial_hud(text):
    # Gamescope can write sizeof("no_display"), including the C string terminator.
    return text in ("no_display", "no_display\0", "no_display\n", "no_display\r\n")


def _recovery_line(header, body, original):
    # Keep the exact Steam bytes in an inert comment in this session file.
    # A crash can lose last_written. Detect edits to the header, backup or
    # active layout before recovering anything in the next Decky instance.
    encoded = original.encode().hex()
    digest = hashlib.sha256((header + encoded + "\n" + body).encode()).hexdigest()
    return f"{_RESTORE_MARKER}{digest}:{encoded}\n"


def _recover_hud(text, level):
    first, _, rest = text.partition("\n")
    line, _, body = rest.partition("\n")
    if not line.startswith(_RESTORE_MARKER):
        # A legacy file contains a real layout directly after the marker.
        # A displaced recovery line must not bypass validation after reload.
        legacy = rest.removeprefix(_INITIAL_MARKER)
        if not legacy.strip() or _OVERLAY_METADATA.search(legacy) or re.search(r"(?m)^[ \t\ufeff]*#", legacy):
            return ""
        return None  # Older releases did not include a recovery record.
    try:
        original = bytes.fromhex(line.partition(":")[2]).decode()
    except ValueError:
        return ""
    if _recovery_line(first + "\n", body, original) != line + "\n":
        return ""
    # A checksum detects accidental edits, it does not authorize a payload.
    if not _initial_hud(original) and (_OVERLAY_METADATA.search(original) or _steam_layout(original)[0] != level):
        return ""
    return original


def _render_hud(level, config, original):
    # Keep Steam's control socket and sharpness while a custom HUD is active.
    # On older clients use their expanded layout for a remapped stock preset.
    stock, metadata, legacy = _steam_layout(original)
    body = config.replace("\r\n", "\n")
    preset = re.fullmatch(r"preset=([0-4])\n?", body)
    if preset and stock >= 0:
        target = int(preset[1])
        if target == stock:
            return original
        if legacy:
            body = _STEAM_BODIES[target][0] + "\n"
    if Path("/run/legiongo2-mangohud-rpm").is_file():
        body = re.sub(r"(?m)^fan(?:=1)?$", "exec=cat /run/legiongo2-mangohud-rpm", body)
    header = f"# decky_proton_fsr={level}\n"
    if _initial_hud(original):
        metadata = ["control=mangohud", "mangoapp_steam"]
    body = "".join(line + "\n" for line in metadata) + body
    return header + _recovery_line(header, body, original) + body


def _mango_name(name):
    return isinstance(name, str) and re.sub(r"[-_ ]", "", name.lower()) in ("mangopeel", "mangopeelneo")


@lru_cache(maxsize=128)
def _is_mango_manifest(path, identity):
    return _mango_name(json.loads(path.read_text(encoding="utf-8-sig")).get("name"))


def _overlay_conflict():
    folder = _plugin_dir().parent
    uncertain = False
    try:
        for directory in folder.iterdir():
            try:
                if directory == _plugin_dir() or not stat.S_ISDIR(directory.stat().st_mode):
                    continue
                if _mango_name(directory.name):
                    try:
                        if stat.S_ISREG((directory / "main.py").stat().st_mode):
                            return True
                    except FileNotFoundError:
                        pass
                manifest = directory / "plugin.json"
                info = manifest.stat()
                if stat.S_ISREG(info.st_mode) and info.st_size < 65536:
                    if _is_mango_manifest(manifest, _file_stamp(info)):
                        return True
            except (FileNotFoundError, NotADirectoryError, ValueError, AttributeError, RecursionError):
                continue
            except OSError:
                # Continue in case another readable folder identifies Neo.
                uncertain = True
    except OSError:
        return None
    return None if uncertain else False


class _SettingsChanged(Exception):
    pass


class _RuntimeChanged(RuntimeError):
    pass


def _validate_settings(values, *, legacy=False):
    # The editor accepts sparse level maps as well as arrays. Reject damaged
    # containers before an apparently successful load can replace them with defaults.
    if not isinstance(values, dict) or not isinstance(values.get("perAppSetting", {}), (dict, list)):
        raise ValueError()
    levels = values.get("paramSettings", {})
    if not isinstance(levels, (dict, list)):
        raise ValueError()
    usable = False
    for index in range(5):
        if isinstance(levels, dict):
            level = levels.get(str(index))
        else:
            level = levels[index] if index < len(levels) else None
        if level is None:
            continue
        if not isinstance(level, dict) or not isinstance(level.get("paramMap", {}), dict):
            raise ValueError()
        usable = True
    if (legacy or levels) and not usable:
        raise ValueError()


def _overlay_json(raw):
    data = json.loads(raw.decode("utf-8-sig"))
    # Decky's JS bridge cannot consume NaN, infinity or unpaired surrogates.
    json.dumps(data, ensure_ascii=False, allow_nan=False).encode("utf-8")
    return data


class Overlay:
    def __init__(self):
        self.folder = Path(getattr(decky, "DECKY_PLUGIN_SETTINGS_DIR", None)
                           or _home() / "homebrew/settings/Decky Proton FSR")
        self.file = self.folder / "overlay.json"
        self.enabled = False
        self.values = {}
        self.path = None
        self.next_probe = 0.0
        self.level = -1
        self.compat_level = -1
        self.waiting = "runtime"
        self.configs = [""] * 5
        self.editor = None
        self.write_order = {}
        self.error = ""
        self.task = None
        self.transition = asyncio.Lock()
        self.closed = False
        self.blocked = False
        self.save_error = ""
        self.invalid_levels = set()
        self.last_written = None
        self.restore_warning = ""
        self.read_failed = False
        self.import_warning = ""
        self.saved_raw = None
        self.load()

    @property
    def own_file(self):
        return self.saved_raw is not None

    def accept_write(self, target, ticket, *, check=False):
        # A reply can get lost before the write arrives. Checking it closes
        # that sequence number so a late delivery cannot undo a newer edit.
        if ticket is None:
            return not check and self.editor is None
        if (not self.editor or not isinstance(ticket, list) or len(ticket) != 2 or
                ticket[0] != self.editor or type(ticket[1]) is not int or ticket[1] <= 0):
            return False
        keys = range(5) if target == "all" else (target,)
        newest = max(self.write_order.get(key, 0) for key in keys)
        if ticket[1] < newest or (ticket[1] == newest and not check):
            return False
        for key in keys:
            self.write_order[key] = ticket[1]
        return True

    @property
    def running(self):
        # The persisted startup preference alone does not establish that
        # this instance is accepting changes from an attached editor.
        return self.enabled and not self.closed and self.task is not None and not self.task.done()

    def read_file(self):
        info = _info(self.file)
        if info is None:
            return None
        if not _plain(info) or info.st_size > OVERLAY_LIMIT:
            raise ValueError()
        return _read_limited(self.file, OVERLAY_LIMIT)

    def load(self):
        self.copy_missing = False
        self.save_error = self.import_warning = ""
        try:
            raw = self.read_file()
            if raw is not None:
                data = _overlay_json(raw)
                _validate_settings(data["settings"])
                if type(data["enabled"]) is not bool:
                    raise ValueError()
                self.values = data["settings"]
                self.enabled = data["enabled"]
            else:
                self.values = self.legacy_settings()
                self.enabled = False
            self.saved_raw = raw
            self.read_failed = False
            self.error = ""
        except (OSError, ValueError, KeyError, TypeError, RecursionError):
            self.error = "오버레이 설정을 읽지 못했습니다. overlay.json 파일을 확인하세요."
            self.read_failed = True

    def legacy_settings(self):
        self.import_warning = ""
        for name in ("mangopeel_neo", "MangoPeel Neo", "MangoPeel"):
            legacy = self.folder.parent / name / "config.json"
            try:
                if not legacy.is_file():
                    continue
                if legacy.stat().st_size > OVERLAY_LIMIT:
                    raise ValueError()
                values = _overlay_json(_read_limited(legacy, OVERLAY_LIMIT))["settings"]
                _validate_settings(values, legacy=True)
                self.copy_missing = False
                self.import_warning = ""
                return values
            except (OSError, ValueError, KeyError, TypeError, RecursionError):
                self.import_warning = "이전 MangoPeel 설정을 읽지 못했습니다. 켜면 기본값으로 시작합니다."
        return {}

    def save(self):
        _validate_settings(self.values)
        self.folder.mkdir(exist_ok=True, parents=True)
        with tempfile.TemporaryDirectory(dir=self.folder) as d:
            temp = Path(d) / "config.json"
            raw = json.dumps(dict(enabled=self.enabled, settings=self.values),
                             ensure_ascii=False, allow_nan=False).encode("utf-8")
            if len(raw) > OVERLAY_LIMIT:
                raise ValueError()  # It could not be read again.
            _write_synced(temp, raw)
            # Even an in-place edit of the same length must survive a delayed
            # editor save or the final write when the user disables the HUD.
            if self.read_file() != self.saved_raw:
                raise _SettingsChanged()
            temp.replace(self.file)
            _sync_directory(self.folder)
            self.saved_raw = raw
            self.import_warning = ""

    def persist(self, enabled, values):
        previous = self.enabled, self.values
        self.enabled, self.values = enabled, values
        try:
            self.save()
        except (_SettingsChanged, OSError, ValueError, TypeError, RecursionError) as exc:
            self.enabled, self.values = previous
            if isinstance(exc, _SettingsChanged):
                self.save_error = "overlay.json이 외부에서 변경되어 저장을 중단했습니다. 내장 오버레이를 다시 켜면 새 설정을 읽습니다."
            elif isinstance(exc, OSError):
                self.save_error = "저장하지 못했습니다. 폴더 권한과 여유 공간을 확인하세요."
            else:
                self.save_error = "오버레이 설정을 저장하지 못했습니다. 파일 형식과 설정값을 확인하세요."
            return False
        self.save_error = ""
        return True

    def probe(self):
        # A restarted Gamescope can leave its old config file on disk.
        new_path = _overlay_path()
        if new_path == self.path:
            return
        if self.path:
            try:
                self.update(restore=True)
            except (OSError, ValueError, RuntimeError):
                # The previous Gamescope runtime may have disappeared mid-read.
                self.restore_warning = "이전 Steam 오버레이 파일을 복원하지 못했습니다."
        self.path = new_path
        self.level = -1
        self.compat_level = -1
        self.waiting = "runtime"

    def update(self, restore=False, *, connect=False):
        try:
            self._update(restore, connect)
        except _RuntimeChanged:
            self.level = -1
            # Normal edits can wait for the next tick. A final restore may be
            # our last chance, so re-read and validate the new file once.
            if restore:
                self._update(True, False)

    def _update(self, restore, connect):
        if not self.path or not self.path.exists():
            self.compat_level = -1
            self.waiting = "runtime"
            if restore:
                return
            self.probe()
            if not self.path or not self.path.exists():
                self.level = -1
                return
        uid = _home().stat().st_uid
        path = self.path
        info = path.lstat()
        if not _plain(info) or info.st_uid != uid or path.resolve() != path or info.st_size > 65536:
            self.path = None
            self.level = -1
            self.compat_level = -1
            self.waiting = "runtime"
            return
        # Gamescope reacts to IN_CLOSE_WRITE, even for a descriptor we never
        # wrote to. Open read-only on every ordinary watcher tick.
        with path.open("r", encoding="utf-8", newline="") as fp:
            if _identity(os.fstat(fp.fileno())) != _identity(info):
                raise _RuntimeChanged()
            raw = fp.read()
        previous = self.last_written if self.last_written and self.last_written[0] == path else None
        marked = raw.startswith(_HUD_MARKERS)
        self.level = -1
        self.waiting = "unknown"
        if marked and previous and previous[1] != raw:
            # A manual edit may have retained our marker.
            self.compat_level = -1
            return
        n = _overlay_level(raw)
        original = raw
        if marked and previous:
            original = previous[2]
        elif n >= 0 and (marked or raw.startswith("mangopeel")):
            recovered = _recover_hud(raw, n) if marked else None
            if recovered == "":
                self.compat_level = -1
                return
            if recovered is not None:
                original = recovered
            elif marked and raw.partition("\n")[2].startswith(_INITIAL_MARKER):
                original = "no_display\n"
            else:
                # Best effort for older markers without a recovery record.
                _, metadata, _ = _steam_layout(raw)
                original = STEAM_CONFIG[n][-1]
                if metadata:
                    original = "\n".join(metadata + [f"preset={n}"])
                elif "mangoapp_steam" not in raw.splitlines():
                    original = original.replace("mangoapp_steam\n", "")
        if _initial_hud(original):
            # A bare no_display is also Gamescope's startup sentinel. Only an
            # explicit connection may start following the live Steam level.
            self.waiting = "initial"
            if not marked and not connect:
                self.compat_level = -1
                return
            n = self.compat_level
            if n < 0:
                if not marked:
                    return
                restore = True
        else:
            self.compat_level = -1
            if n < 0:
                return
        if restore:
            if not marked:
                return
            new = original
        elif self.enabled and not self.blocked and self.configs[n]:
            new = _render_hud(n, self.configs[n], original)
        else:
            self.level = n
            self.waiting = ""
            return
        if raw != new:
            if len(new.encode()) > 65536:
                raise ValueError("Overlay configuration exceeds the runtime file limit")
            # A live file may outlast its process between periodic probes.
            # Recheck only when about to apply an actual layout change.
            if not restore:
                self.probe()
                if self.path != path:
                    return
            if _identity(info) != _identity(path.lstat()):
                raise _RuntimeChanged()
            with path.open("r+", encoding="utf-8", newline="") as fp:
                if (_identity(os.fstat(fp.fileno())) != _identity(info)
                        or fp.read() != raw or _identity(path.lstat()) != _identity(info)):
                    raise _RuntimeChanged()
                fp.seek(0)
                fp.write(new)
                fp.truncate()
                fp.flush()
        self.last_written = None if new == original else (path, new, original)
        if not restore:
            self.level = n
            self.waiting = ""

    async def watch(self):
        restore_pending = True
        while self.enabled:
            try:
                self.blocked = _overlay_conflict() is not False
                if self.blocked:
                    self.compat_level = -1
                    # A temporary read/write failure clears the detected level.
                    # Retry the handoff until the old marker is gone or replaced.
                    if restore_pending and self.path and (self.level >= 0 or self.last_written):
                        self.update(True)
                        restore_pending = False
                    self.level = -1
                else:
                    restore_pending = True
                    now = asyncio.get_running_loop().time()
                    if self.path and not self.path.exists():
                        self.path = None
                        self.level = -1
                        self.compat_level = -1
                        self.waiting = "runtime"
                        self.next_probe = 0
                    if now >= self.next_probe:
                        self.probe()
                        self.next_probe = now + (5 if self.path else 2)
                    if self.path:
                        self.update()
                self.error = ""
            except (OSError, ValueError, RuntimeError):
                self.level = -1
                self.error = "MangoApp 설정을 확인할 수 없습니다."
            await asyncio.sleep(0.5)

    async def stop(self, *, recover=False):
        self.editor = None
        if self.task:
            self.task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self.task
            self.task = None
        if recover and self.path is None:
            # Decky may be stopped again before the first watcher tick. Its
            # predecessor could still have a recoverable HUD on disk.
            self.probe()
        elif self.path is None and self.last_written and _overlay_path() == self.last_written[0]:
            # A failed disable clears path and the startup preference. At
            # unload retry only the same live session, with the edit guard.
            self.path = self.last_written[0]
        if self.path:
            # update(restore=True) already checks ownership and our own marker.
            # A new installation of Neo may exist but not have written yet.
            try:
                self.update(True)
            except (OSError, ValueError, RuntimeError):
                self.error = "Steam 오버레이를 복원하지 못했습니다. Steam 성능 메뉴에서 단계를 변경하세요."
        self.invalid_levels.clear()
        self.restore_warning = ""
        self.level = -1
        self.compat_level = -1
        self.waiting = "runtime"
        self.next_probe = 0
        self.path = None
        self.configs = [""] * 5


def _valid_hud(body):
    if (not isinstance(body, str) or not body or len(body) > 16000
            or re.search(r"[\x00-\x09\x0b\x0c\x0e-\x1f\x7f\x85\u2028\u2029\ud800-\udfff]|\r(?!\n)", body)):
        return False
    for line in body.splitlines():
        key = line.partition("=")[0]
        if not re.fullmatch(r"[a-z][a-z0-9_]*", key) or key in ("exec", "include", "output_folder"):
            return False
    return True


sys.path.insert(0, str(Path(__file__).resolve().parent))
try:
    from opti import Plugin as OptiPlugin
    from eclipse_mod.bridge import Plugin as EclipsePlugin
    from eclipse_mod import diagnostics
    from eclipse_mod.eclipse import EclipseManager
finally:
    sys.path.pop(0)


class Plugin(OptiPlugin, EclipsePlugin):
    async def _main(self):
        self._mods_lock = asyncio.Lock()
        self.hud = Overlay()
        runtime = getattr(decky, "DECKY_PLUGIN_RUNTIME_DIR", None)
        if not runtime:
            return
        # An unreadable folder must not stop the other tabs from starting.
        try:
            folder = Path(runtime) / "eclipse"
            if (folder / "active-download.json").is_file() or any(folder.glob("job-*.json")):
                if await self.eclipse_available():
                    self._resume_task = asyncio.create_task(asyncio.to_thread(self.eclipse_manager.downloads.resume))
        except (OSError, RuntimeError) as exc:
            decky.logger.warning("Eclipse resume unavailable: %s", exc)

    async def _unload(self):
        h = self.hud
        async with h.transition:
            # Stop this instance without changing the saved startup preference.
            h.closed = True
            was_enabled = h.enabled
            h.enabled = False
            await h.stop(recover=was_enabled)

    async def overlay_status(self):
        h = self.hud
        detected = _overlay_conflict()
        h.blocked = detected is not False
        if not h.own_file and not h.enabled and not h.read_failed:
            # Neo may create (or remove) its first preset after Decky starts.
            h.values = h.legacy_settings()
        invalid = sorted(i for i in h.invalid_levels if i >= 0)
        config_error = ""
        if invalid:
            levels = ", ".join(map(str, invalid))
            config_error = f"{levels}단계를 적용하지 못했습니다. 해당 단계의 문구 길이와 설정값을 확인하세요."
        elif h.invalid_levels:
            config_error = "오버레이 단계 정보를 확인하세요."
        missing = "복사할 MangoPeel 설정을 찾지 못했습니다. 원본 파일을 확인하세요." if h.copy_missing else ""
        return dict(enabled=h.enabled, conflict=h.blocked, conflictUnknown=detected is None, invalidLevels=invalid,
                    ready=h.level >= 0 and h.level not in h.invalid_levels and not h.blocked,
                    level=h.level, waiting=h.waiting, compat=h.compat_level >= 0,
                    running=h.running,
                    imported=bool(h.values) and not h.own_file,
                    error=h.save_error or config_error or h.error or h.restore_warning or h.import_warning or missing)

    async def overlay_follow(self, level, connect):
        """Follow a confirmed Steam selection for this stalled session only."""
        h = self.hud
        if (type(level) is not int or not 0 <= level <= 4 or type(connect) is not bool
                or not h.running or h.blocked or not h.path
                or not h.configs[level] or level in h.invalid_levels
                or _overlay_conflict() is not False):
            return False
        if connect:
            if not level or h.waiting != "initial" or h.compat_level >= 0:
                return False
        elif h.compat_level < 0:
            return False
        # A new session can arrive between any two level changes, not just
        # before the initial connection. Never apply a stale selection to it.
        previous_path = h.path
        h.probe()
        if h.path != previous_path:
            return False
        h.compat_level = level
        try:
            h.update(connect=connect)
        except (OSError, ValueError, RuntimeError):
            h.level = -1
            h.error = "MangoApp 설정을 확인할 수 없습니다."
        if h.level != level or h.compat_level != level:
            h.compat_level = -1
            return False
        return True

    async def overlay_enable(self, enabled):
        h = self.hud
        # stop() yields while cancellation finishes. A concurrent enable must
        # not reuse the task that is being cancelled or lose its new presets.
        async with h.transition:
            return await self._overlay_enable(h, enabled)

    async def _overlay_enable(self, h, enabled):
        if h.closed or type(enabled) is not bool:
            return False
        if not h.own_file or (enabled and not h.running):
            # Settings may have been replaced while the editor was disabled.
            # A disabled, never-initialized panel only sends False to copy Neo.
            restarting = enabled and h.enabled
            h.load()
            if restarting and (h.read_failed or not h.enabled):
                # The saved startup preference changed before the editor
                # attached. Do not turn it back on using an outdated request.
                h.enabled = False
                await h.stop(recover=True)
                return False
            if not enabled and h.own_file:
                # The copy button referred to an earlier preview. A new local
                # file takes precedence, including its own enabled preference.
                h.import_warning = "이미 새 오버레이 설정이 있어 이전 설정을 복사하지 않았습니다."
                return False
            if not enabled and not h.own_file and not h.values:
                h.copy_missing = True
                return False
        if h.read_failed or (enabled and _overlay_conflict() is not False):
            return False
        was_enabled = h.enabled
        if not (enabled and h.enabled) and not h.persist(enabled, h.values):
            if not enabled:
                h.enabled = False
                await h.stop(recover=was_enabled)
            return False
        if h.enabled:
            if not h.task or h.task.done():
                h.task = asyncio.create_task(h.watch())
        else:
            await h.stop(recover=was_enabled)
        return True

    async def get_settings(self, editor=False):
        if editor is True:
            self.hud.editor = os.urandom(16).hex()
            self.hud.write_order.clear()
            return [self.hud.editor, self.hud.values]
        return self.hud.values

    async def overlay_verify(self, target, ticket, value):
        h = self.hud
        if (not h.running or (target not in ("all", "settings") and
                              (type(target) is not int or not 0 <= target <= 4)) or
                not h.accept_write(target, ticket, check=True)):
            return False
        if target == "settings":
            # Python equates True with 1, but both editors and profile
            # recovery require real JSON booleans. Ignore key order only.
            try:
                return (not h.save_error and h.own_file and
                        json.dumps(h.values, sort_keys=True) == json.dumps(value, sort_keys=True) and
                        h.read_file() == h.saved_raw)
            except (OSError, ValueError, TypeError, RecursionError):
                return False
        if target == "all":
            return not h.invalid_levels and h.configs == value
        return target not in h.invalid_levels and h.configs[target] == value

    async def overlay_game_profiles(self):
        hud = self.hud
        if hud.read_failed:
            raise ValueError("오버레이 설정을 읽을 수 없습니다.")
        # The editor may preview a legacy config before the user imports it.
        # Management must only show settings owned by this plugin.
        if not hud.own_file:
            return {}
        profiles = hud.values.get("perAppSetting", {})
        entries = enumerate(profiles) if isinstance(profiles, list) else profiles.items()
        return {str(key): {"index": item.get("index"), "overwrite": item.get("overwrite") is True}
                for key, item in entries if isinstance(item, dict)}

    async def overlay_clear_game(self, appid, level):
        hud = self.hud
        if (not hud.own_file or hud.read_failed or hud.closed or hud.running or hud.transition.locked() or not isinstance(appid, str)
                or not re.fullmatch(r"[1-9][0-9]{0,9}", appid) or int(appid) > 0xffffffff):
            return False
        profiles = hud.values.get("perAppSetting")
        if not isinstance(profiles, (dict,list)):
            return False
        keys = {appid}
        if int(appid) >= 0x80000000:
            keys.add(str(int(appid) - 0x100000000))
        if isinstance(profiles,list):
            matches = [profiles[int(appid)]] if int(appid) < len(profiles) else []
        else:
            matches = [profiles[key] for key in keys if key in profiles]
        if len(matches) != 1:
            return False
        entry = matches[0]
        if (not isinstance(entry, dict) or entry.get("overwrite") is not True
                or type(level) is not int or not 0 <= level <= 4 or type(entry.get("index")) is not int or entry.get("index") != level):
            return False
        if isinstance(profiles,list):
            updated = profiles.copy()
            updated[int(appid)] = None
        else:
            updated = {key:value for key,value in profiles.items() if key not in keys}
        return hud.persist(hud.enabled, {**hud.values, "perAppSetting": updated})

    async def set_settings(self, settings, ticket=None):
        if (not isinstance(settings, dict) or not self.hud.running or
                not self.hud.accept_write("settings", ticket)):
            return False
        return self.hud.persist(True, settings)

    async def get_steamChannel(self):
        try:
            return Path("/var/lib/steamos-branch").read_text(encoding="utf-8").strip()
        except (OSError, UnicodeError):
            return "main"

    async def get_steamIndex(self):
        return self.hud.level

    async def ReloadConfigPath(self):
        if not self.hud.running:
            return False
        self.hud.probe()
        return True

    async def SetOverwriteConfigs(self, configs, ticket=None):
        if not self.hud.running or not self.hud.accept_write("all", ticket):
            return False
        if not isinstance(configs, list) or len(configs) != 5:
            self.hud.invalid_levels.add(-1)
            return False
        invalid = {i for i, body in enumerate(configs) if not _valid_hud(body)}
        if invalid:
            self.hud.invalid_levels = invalid
            return False
        self.hud.invalid_levels.clear()
        self.hud.configs = configs
        return True

    async def SetOverwriteConfig(self, index, config, ticket=None):
        if not self.hud.running:
            return False
        if type(index) is not int or not 0 <= index <= 4:
            self.hud.invalid_levels.add(-1)
            return False
        if not self.hud.accept_write(index, ticket):
            return False
        if not _valid_hud(config):
            self.hud.invalid_levels.add(index)
            return False
        self.hud.invalid_levels.discard(index)
        self.hud.configs[index] = config
        return True


    async def game_builds(self, include_names=False):
        def scan():
            games = EclipseManager.steam_games(_home())
            builds = diagnostics.builds(g for g in games.values() if "copies" not in g)
            if include_names is True:
                return {"builds": builds, "names": {k: g["name"] for k, g in games.items()}}
            return builds
        return await asyncio.to_thread(scan)

    async def game_snapshot(self, appid: int):
        home = _home()
        return await asyncio.to_thread(diagnostics.snapshot, appid, home.stat().st_uid, shared_dll=home / SHARED_DLL)

    async def get_status(self, appid: int = 0) -> dict:
        return await asyncio.to_thread(_status, "status", appid)

    async def install_dll(self, appid: int = 0) -> dict:
        return await asyncio.to_thread(_status, "install", appid)

    async def remove_dll(self, appid: int = 0) -> dict:
        return await asyncio.to_thread(_status, "remove", appid)

    async def read_options(self, appid: int, account: int):
        return await asyncio.to_thread(_read_options, appid, account)
