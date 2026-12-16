"""Decky Proton FSR backend. Only the shared, plugin-owned DLL is mutable."""

import asyncio
from functools import lru_cache
import hashlib
import json
import os
from pathlib import Path
import re
import stat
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
SIZE = 85_684_104
SHA256 = "c33a287f3048bf02311cae430b6a977500b94ca7b315cd7bff751e6b03e483e3"
OWNER = ".decky-fsr-owner"
LOCK = threading.Lock()


def _home():
    return Path(getattr(decky, "DECKY_USER_HOME", None) or getattr(decky, "HOME", None) or Path.home())


def _plugin_dir():
    return Path(getattr(decky, "DECKY_PLUGIN_DIR", None) or Path(__file__).parent)


def _system_python(*args, **kwargs):
    python = sys.executable if os.name == "nt" else "/usr/bin/python3"
    env = dict(os.environ)
    env.pop("LD_LIBRARY_PATH", None)
    return subprocess.run([python, "-I", "-B", *args], env=env, stderr=subprocess.DEVNULL, **kwargs)


def _download(output):
    # Use SteamOS Python for its system CA store and LZMA support. The helper
    # receives no user-controlled arguments and writes only to the staging file.
    helper = _plugin_dir() / "fetch_driver.py"
    if not _plain(_info(helper)):
        raise ValueError("다운로드 모듈이 없습니다. 플러그인을 다시 설치하세요.")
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


def _identity(info):
    return (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns) if _plain(info) else None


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
    if not _plain(marker) or marker.st_size > 128:
        return "foreign"
    match = re.fullmatch(rb"decky-fsr 4\.1\.2 ([a-f0-9]{64}) ([0-9]+)\n", owner.read_bytes())
    if not match or match[1] != SHA256.encode("ascii"):
        return "foreign"
    if not item:
        return "missing"
    if not _plain(item):
        return "foreign"
    if item.st_size != SIZE or item.st_ino != int(match[2]):
        return "changed"
    digest = _hash(path) if verify else _cached_hash(path, _identity(item))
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
        receipt.write_bytes(f"decky-fsr 4.1.2 {SHA256} {staged.stat().st_ino}\n".encode("ascii"))
        if _inspect(path) != "missing":
            raise FileExistsError()
        # A valid receipt can remain if the DLL was manually removed.
        if _info(marker):
            marker.unlink()
        staged_marker = receipt.stat()
        _publish(receipt, marker)
        try:
            _publish(staged, path)
        except OSError:
            current = _info(marker)
            if current and os.path.samestat(current, staged_marker):
                marker.unlink()
            raise


def _manage(home, path, action):
    if not _directory_safe(home, path.parent, False):
        return "foreign", "DLL 폴더가 링크이거나 일반 폴더가 아닙니다."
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
        path.unlink()
        path.with_name(OWNER).unlink()
        _cached_hash.cache_clear()
        return "missing", "공용 DLL을 삭제했습니다. 게임별 시작 옵션은 유지됩니다."
    return state, "DLL 설치 및 검증 완료" if state == "installed" else "DLL 미설치"


def _steam_roots(home, *, for_hints=False):
    roots = set()
    for sub in (".local/share/Steam", ".steam/steam", ".steam/root"):
        candidate = home / sub
        try:
            if candidate.is_dir():
                roots.add(candidate.resolve())
        except (OSError, RuntimeError):
            # Only display hints may use a partial search. VDF reads must
            # still abort if an inaccessible root could hide another account.
            if not for_hints:
                raise
    return roots


def _optional_file(path, *, executable=False):
    try:
        return path.is_file() and (not executable or os.access(path, os.X_OK))
    except (OSError, RuntimeError):
        return False


_PROTON_NAME = re.compile(r"cachyos|dw[ _-]*proton", re.I)
_PROTON_VERSION = re.compile(
    r"(?:\d+[ \t]+)?(?:(?:proton-)?cachyos|dw[ _-]*proton)[ _-]+(\d[\w.+-]{0,62})", re.I | re.ASCII
)
_GE_NAME = re.compile(r"^ge[ _-]*proton(?=[\d _.-]|latest\b|$)", re.I)
_GE_VERSION = re.compile(
    r"(?:\d+[ \t]+)?ge[ _-]*proton[ _-]*(\d[\w.+-]{0,62}?)(?:-(?:x86_64|aarch64))?", re.I | re.ASCII
)


def _proton_version(entry):
    # Updaters can replace the build without renaming the 'Latest' directory.
    ge = _GE_NAME.match(entry.name)
    pattern = _GE_VERSION if ge else _PROTON_VERSION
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


def _protons(home):
    versions = {}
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
                versions[entry.name] = _proton_version(entry)
    return sorted(versions, key=str.lower), versions


def _lsfg_file(path, magic=b"", *, executable=False):
    # Probe a regular file without loading it or running the wrapper.
    try:
        if not _optional_file(path, executable=executable):
            return False
        with path.open("rb") as f:
            header = f.read(len(magic) or 1)
        return bool(header) and header.startswith(magic)
    except (OSError, ValueError, RuntimeError):
        return False


def _lsfg_layer(home):
    manifest = home / ".local/share/vulkan/implicit_layer.d/VkLayer_LSFGVK_frame_generation.json"
    try:
        if not manifest.is_file() or manifest.stat().st_size > 1_048_576:
            return False
        layer = json.loads(manifest.read_text(encoding="utf-8-sig")).get("layer")
        if not isinstance(layer, dict) or layer.get("name") != "VK_LAYER_LSFGVK_frame_generation":
            return False
        library = layer.get("library_path")
        if not isinstance(library, str) or not library:
            return False
        # Vulkan resolves relative library paths from the manifest directory.
        return _lsfg_file(manifest.parent / library, b"\x7fELF")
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
if isinstance(profiles, list) and all(isinstance(p, dict) for p in profiles):
    profiles = [{"active_in": p.get("active_in", [])} for p in profiles]
else:
    profiles = None
print(json.dumps({"global": {"dll": dll if isinstance(dll, str) else None}, "profile": profiles}, default=str))
"""


def _lsfg_config(home):
    path = home / ".config/lsfg-vk/conf.toml"
    limit = 4_194_304
    try:
        if not path.is_file() or path.stat().st_size > limit:
            return None
        with path.open("rb") as f:
            if tomllib is not None:
                return tomllib.load(f)
            data = f.read(limit + 1)
        if len(data) > limit:
            return None
        run = _system_python("-c", _LSFG_TOML, input=data, stdout=subprocess.PIPE, timeout=3)
        config = json.loads(run.stdout) if run.returncode == 0 else None
        return config if isinstance(config, dict) else None
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError):
        return None


def _lsfg_dll(config):
    options = config.get("global") if config is not None else None
    dll = options.get("dll") if isinstance(options, dict) else None
    if not isinstance(dll, str) or not Path(dll).is_absolute():
        return None
    return _lsfg_file(Path(dll))


def _profile(config, appid):
    if not appid or config is None:
        return None
    try:
        profiles = config.get("profile", [])
        targets = {str(appid)}
        if isinstance(appid, int) and 2**31 <= appid < 2**32:
            targets.add(str(appid - 2**32))  # Signed non-Steam shortcut ID.
        for profile in profiles:
            active = profile.get("active_in", [])
            if isinstance(active, str):
                active = [active]
            if targets.intersection(map(str, active)):
                return True
        return False
    except (OSError, ValueError, AttributeError, TypeError, RuntimeError):
        return None


def _status(action, appid):
    home = _home()
    path = home / ".local/share/decky-fsr/4.1.2" / DLL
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
    config = _lsfg_config(home)
    result.update(mako=_optional_file(mako, executable=True),
                  lsfg=_lsfg_file(wrapper, executable=True),
                  lsfgLayer=_lsfg_layer(home), lsfgDll=_lsfg_dll(config),
                  lsfgProfile=_profile(config, appid))
    result["protons"], result["protonVersions"] = _protons(home)
    return result


# Parse only Steam's quoted KeyValues text grammar. Never infer empty launch
# options from malformed VDF, missing apps, shortcuts, or conflicting accounts.
_TOKEN = re.compile(r'\s+|//[^\n]*|[{}]|"((?:[^"\\]|\\.)*)"')
_ESCAPES = {'"': '"', '\\': '\\', 'n': '\n', 'r': '\r', 't': '\t'}


def _options_from_vdf(text, appid):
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
            if not users.is_dir():
                continue
            for user in users.iterdir():
                if not re.fullmatch(r"[1-9][0-9]{0,9}", user.name):
                    continue
                if account and user.name != str(account):
                    continue
                if user.is_dir():
                    configs.add(user / "config/localconfig.vdf")
        if len(configs) != 1:
            return None
        config = configs.pop()
        if not config.is_file() or config.stat().st_size > 16_777_216:
            return None
        return _options_from_vdf(config.read_text(encoding="utf-8-sig"), appid)
    except (OSError, ValueError, RuntimeError):
        return None


class Plugin:
    async def _main(self):
        pass

    async def _unload(self):
        pass

    async def get_status(self, appid: int = 0) -> dict:
        return await asyncio.to_thread(_status, "status", appid)

    async def install_dll(self, appid: int = 0) -> dict:
        return await asyncio.to_thread(_status, "install", appid)

    async def remove_dll(self, appid: int = 0) -> dict:
        return await asyncio.to_thread(_status, "remove", appid)

    async def read_options(self, appid: int, account: int):
        return await asyncio.to_thread(_read_options, appid, account)
