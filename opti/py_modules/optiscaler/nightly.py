"""Fetch a verified official v10 Nightly only for an explicit install request."""
import hashlib
import http.client
import json
import os
import re
import shutil
import ssl
import stat
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from contextlib import closing
from functools import lru_cache
from itertools import chain
from pathlib import Path

from . import payload, schema, wiki
from .inifile import SECTION_RE, IniFile

REPO = "optiscaler/OptiScaler-nightly"
RELEASES = f"https://api.github.com/repos/{REPO}/releases?per_page=30"
# The launcher helpers and scripts in the upstream archive are never installed.
LIBRARIES = tuple("OptiScaler/" + name for name in (
    "amd_fidelityfx_loader_dx12.dll", "amd_fidelityfx_upscaler_dx12.dll",
    "amd_fidelityfx_framegeneration_dx12.dll", "amd_fidelityfx_loader_vk.dll",
    "amd_fidelityfx_upscaler_vk.dll", "amd_fidelityfx_framegeneration_vk.dll",
    "D3D12_OptiScaler/D3D12Core.dll", "dlssg_to_fsr3_amd_is_better.dll",
    "libxell.dll", "libxess.dll", "libxess_dx11.dll", "libxess_fg.dll",
))
MEMBERS = ("OptiScaler.dll", "OptiScaler.ini", *LIBRARIES)
_SIGNATURE = b"7z\xbc\xaf\x27\x1c"
NO_RELEASE = "GitHub에서 최신 OptiScaler v10 개발판을 확인하지 못했습니다."
NETWORK = "OptiScaler v10 다운로드에 실패했습니다. 네트워크를 확인하고 다시 시도하세요."
INVALID = "OptiScaler v10 파일 크기 또는 SHA-256이 일치하지 않습니다."
LAYOUT = "OptiScaler v10 파일 구조가 지원되지 않거나 손상되었습니다."
DISK = "OptiScaler v10 준비에 실패했습니다. 저장 공간과 권한을 확인하세요."
CANCELLED = "OptiScaler v10 다운로드를 취소했습니다."
CHANGED = "최신 v10 빌드가 변경되었습니다. 업데이트를 다시 확인하세요."
OLDER = "GitHub 빌드가 설치하거나 저장한 v10보다 이전 버전입니다. 기존 파일을 유지합니다."
UNKNOWN = "설치된 v10의 버전을 확인할 수 없어 업데이트를 중단했습니다. 기존 파일을 유지합니다."
BUSY = "이 설치 요청은 이미 처리 중이거나 완료되었습니다."
CONFLICT = "INT8로 제한된 GPU에서는 FP8을 선택할 수 없습니다. GPU 지원 설정 또는 모델을 변경하세요."
STALE = "임시 다운로드가 변경되었습니다. 새로고침 후 다시 확인하세요."
RANGE = "이어받기 응답이 올바르지 않습니다. 다시 시도하거나 임시 파일을 삭제하세요."
INTERRUPTED = "다운로드가 중단되었습니다. 저장된 부분부터 이어받을 수 있습니다."
_VERSION = r"10\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?_[0-9]{8}_[a-fA-F0-9]{7,40}"
_PART = re.compile(rf"({_VERSION})\.([1-9][0-9]{{0,8}})\.([a-f0-9]{{64}})\.part")


class Partial:
    """One resumable file per account and canonical game folder. No signed URLs on disk."""
    def __init__(self, runtime_dir, game, target, owner):
        self.game, self.target = Path(game).resolve(), Path(target).resolve()
        self.owner = str(owner or "")
        identity = json.dumps([self.owner, str(self.game), str(self.target)]).encode()
        base = Path(runtime_dir).resolve()
        # A full build ID plus SHA-256 can exceed MAX_PATH in a Windows sandbox.
        if os.name == "nt" and len(str(base)) > 100 and not str(base).startswith("\\\\?\\"):
            base = Path("\\\\?\\" + ("UNC\\" + str(base)[2:] if str(base).startswith("\\\\") else str(base)))
        self.folder = base / "v10" / hashlib.sha256(identity).hexdigest()[:32]

    @staticmethod
    def _revision(path, info):
        identity = (str(path), info.st_dev, info.st_ino, info.st_mtime_ns, info.st_ctime_ns, info.st_size)
        return hashlib.sha256(repr(identity).encode()).hexdigest()

    def _entry(self):
        if self.folder.resolve() != self.folder:
            raise ValueError(STALE)
        if not self.folder.is_dir():
            return None, None
        entries = [p for p in self.folder.iterdir() if _PART.fullmatch(p.name)]
        if not entries:
            return None, None
        path = entries[0]
        info = path.lstat()
        if len(entries) != 1 or not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
            raise ValueError(STALE)
        version, total, _ = _PART.fullmatch(path.name).groups()
        return path, dict(version=version, received=info.st_size, total=int(total),
                          revision=self._revision(path, info))

    def info(self):
        _, info = self._entry()
        return info if info and info["received"] else None

    def _check_space(self, size, info):
        if size and shutil.disk_usage(self.folder).free + info["received"] < size:
            raise ValueError(DISK)

    def discard(self, revision, *, replacement_size=0):
        path, info = self._entry()
        if not info or revision != info["revision"]:
            raise ValueError(STALE)
        # Free space may have changed while waiting for the first response.
        self._check_space(replacement_size, info)
        path.unlink()

    def select(self, version, size, digest):
        path, offset, previous = self._plan(version, size, digest)
        if previous and not offset:
            self.discard(previous, replacement_size=size)
        return path, offset

    def _plan(self, version, size, digest):
        name = f"{version}.{size}.{digest}.part"
        if not _PART.fullmatch(name) or len(name) > 220:
            raise ValueError(NO_RELEASE)
        current, info = self._entry()
        self.folder.mkdir(parents=True, exist_ok=True, mode=0o700)
        if current:
            if current.name == name and 0 < info["received"] <= size:
                return current, info["received"], info["revision"]
            if info["received"]:
                check_build(info["version"], version)
            # Keep a previous download if even reclaiming it is insufficient.
            self._check_space(size, info)
        return self.folder / name, 0, info and info["revision"]


class Transfer:
    """Publish complete snapshots from the download thread to the Decky RPC."""
    def __init__(self, expected="", installed=""):
        self.expected = expected
        self.installed = installed
        self.cache = None
        self.archive = None
        self.verified = None
        self.cancelled = threading.Event()
        self.status = dict(ok=True, stage="checking", received=0, total=0, resumed=0, speed=0)

    def check_cancelled(self):
        if self.cancelled.is_set():
            raise ValueError(CANCELLED)

    def check_archive(self):
        self.check_cancelled()
        if self.cache and (self.cache.info() or {}).get("revision") != self.verified:
            raise ValueError(STALE)

    def report(self, stage, **details):
        self.check_cancelled()
        self.status = {**self.status, "stage": stage, **details}

    def finish(self, success):
        stage = "cancelled" if self.cancelled.is_set() else "done" if success else "error"
        self.status = {**self.status, "stage": stage, "speed": 0}


def _latest(releases):
    if not isinstance(releases, list):
        raise ValueError(NO_RELEASE)
    # Nightlies are prereleases, so /releases/latest does not identify them.
    # An older build that was published again must not pass for the newest.
    def age(release):
        dated = re.fullmatch(r"nightly-([0-9]{8})", str(release.get("tag_name", "")))
        return dated[1] if dated else "", str(release.get("published_at", ""))
    for item in sorted((r for r in releases if isinstance(r, dict) and r.get("draft") is False),
                       key=age, reverse=True):
        tag = item.get("tag_name")
        if not isinstance(tag, str) or not re.fullmatch(r"nightly-[0-9]{8}", tag):
            continue
        assets = item.get("assets")
        if not isinstance(assets, list) or not assets:
            raise ValueError(NO_RELEASE)
        matches = [a for a in assets if isinstance(a, dict) and
                   re.fullmatch(r"OptiScaler_v10\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?_"
                                + tag[8:] + r"_[a-fA-F0-9]{7,40}\.7z", str(a.get("name", "")))]
        if not matches:
            if any(str(a.get("name", "")).startswith("OptiScaler_v10.") for a in assets if isinstance(a, dict)):
                raise ValueError(NO_RELEASE)
            continue
        if len(matches) != 1:
            raise ValueError(NO_RELEASE)
        asset = matches[0]
        name = asset["name"]
        url = f"https://github.com/{REPO}/releases/download/{tag}/{name}"
        size, digest = asset.get("size"), asset.get("digest")
        if (asset.get("state") != "uploaded" or asset.get("browser_download_url") != url
                or type(size) is not int or not 0 < size <= 256 * 1024 * 1024
                or not isinstance(digest, str) or not re.fullmatch(r"sha256:[a-f0-9]{64}", digest)):
            raise ValueError(NO_RELEASE)
        return name[len("OptiScaler_v"):-3], url, size, digest[7:]
    raise ValueError(NO_RELEASE)


class _GitHubRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        url = urllib.parse.urlsplit(newurl)
        if (req.full_url == RELEASES or url.scheme != "https" or
                url.netloc not in {"release-assets.githubusercontent.com", "objects.githubusercontent.com"}):
            raise ValueError(NETWORK)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _open(url, offset=0):
    headers = {"User-Agent": "Decky-Proton-FSR", "Cache-Control": "no-cache", "Accept-Encoding": "identity"}
    if offset:
        headers["Range"] = f"bytes={offset}-"
    req = urllib.request.Request(url, headers=headers)
    for _, ctx in wiki._candidate_contexts():
        if ctx.verify_mode != ssl.CERT_REQUIRED or not ctx.check_hostname:
            continue
        opener = urllib.request.build_opener(_GitHubRedirect(), urllib.request.HTTPSHandler(context=ctx))
        try:
            return opener.open(req, timeout=20)
        except urllib.error.URLError as exc:
            if not wiki._is_tls_error(exc):
                raise
    raise ValueError(NETWORK)


def latest():
    try:
        with _open(RELEASES) as response:
            limit = 2 * 1024 * 1024
            raw = response.read(limit + 1)
            if len(raw) > limit:
                raise ValueError(NO_RELEASE)
            releases = json.loads(raw)
    except (OSError, http.client.HTTPException) as exc:
        raise ValueError(NETWORK) from exc
    except (json.JSONDecodeError, UnicodeError, RecursionError) as exc:
        raise ValueError(NO_RELEASE) from exc
    return _latest(releases)


def _build_order(version):
    """Release number, build date and number of the prerelease. The last two are None if not stated."""
    match = re.fullmatch(r"(\d+)\.(\d+)\.(\d+)([-.][A-Za-z0-9.-]+)?(?:_(\d{8})_[a-fA-F0-9]+)?", version, re.ASCII)
    if not match:
        return None
    pre = re.fullmatch(r"-pre(\d+)", match[4] or "", re.ASCII)
    return tuple(map(int, match.groups()[:3])), match[5], int(pre[1]) if pre else None


def check_build(installed, latest):
    if not isinstance(installed, str) or not installed.startswith("10."):
        return
    current, offered = _build_order(installed), _build_order(latest)
    if not current or not offered:
        raise ValueError(UNKNOWN)
    # Without a date only the release number can tell which one is newer.
    if current[0] > offered[0] or current[0] == offered[0] and (current[1] or "") > (offered[1] or ""):
        raise ValueError(OLDER)
    # Two builds of one day. Other suffixes have no order that could be relied on.
    if current[:2] == offered[:2] and None not in (current[2], offered[2]) and current[2] > offered[2]:
        raise ValueError(OLDER)


def _stream(url, size, offset, job):
    saved = offset
    while True:
        try:
            response = _open(url, offset) if offset else _open(url)
            break
        except urllib.error.HTTPError as exc:
            exc.close()
            if not offset or exc.code != 416:
                raise ValueError(NETWORK) from exc
            job.check_cancelled()
            offset = 0
        except OSError as exc:
            raise ValueError(NETWORK) from exc
    with response:
        code = getattr(response, "status", 200)
        headers = getattr(response, "headers", {})
        # Proxies can return an error page with a successful HTTP status.
        mime = headers.get("Content-Type", "").partition(";")[0].strip().lower()
        if mime.startswith("text/") or mime in ("application/json", "application/xml", "application/xhtml+xml"):
            raise ValueError(NETWORK)
        if headers.get("Content-Encoding", "identity").lower() != "identity":
            raise ValueError(RANGE)
        if code == 200:
            if headers.get("Content-Range") is not None:
                raise ValueError(RANGE)
            offset = 0
        elif code != 206 or headers.get("Content-Range") != f"bytes {offset}-{size - 1}/{size}":
            raise ValueError(RANGE)
        if headers.get("Content-Length") not in (None, str(size - offset)):
            raise ValueError(RANGE)
        job.report("downloading", resumed=offset, received=offset)
        start = time.monotonic()
        read = getattr(response, "read1", response.read)
        received = offset
        while True:
            job.check_cancelled()
            try:
                block = response.read(1) if received == size else read(min(256 * 1024, size - received))
            except OSError as exc:
                raise ValueError(NETWORK) from exc
            # A blocking read can return after cancellation. Do not overwrite
            # a saved prefix with those bytes when a server ignored Range.
            job.check_cancelled()
            if received == size:
                if block:
                    raise ValueError(INVALID)
                break
            if not block:
                raise ValueError(INTERRUPTED if job.cache and (saved or received) else INVALID)
            if len(block) > size - received:
                raise ValueError(INVALID)
            # An untyped error page must not displace a resumable archive.
            if received < len(_SIGNATURE) and not block.startswith(_SIGNATURE[received:received + len(block)]):
                raise ValueError(NETWORK)
            yield received, block
            received += len(block)
            job.report("downloading", received=received,
                       speed=int((received - offset) / max(0.1, time.monotonic() - start)))


def _download(path, transfer=None):
    job = transfer or Transfer()
    job.report("checking")
    version, url, size, digest = latest()
    if job.expected and job.expected != version:
        raise ValueError(CHANGED)
    check_build(job.installed, version)
    job.report("checking", version=version, total=size)
    partial, offset, previous = job.cache._plan(version, size, digest) if job.cache else (path, 0, None)
    replacing = previous and not offset
    if not replacing and shutil.disk_usage(partial.parent).free < size - offset:
        raise ValueError(DISK)
    job.report("downloading", received=offset, resumed=offset)
    with closing(_stream(url, size, offset, job)) as blocks:
        # A release appearing in the API does not mean the asset is reachable.
        # Keep the old partial until the first valid bytes of its replacement.
        first = next(blocks) if offset < size else None
        if replacing:
            job.cache.discard(previous, replacement_size=size)
            if shutil.disk_usage(partial.parent).free < size:
                raise ValueError(DISK)
        _save_download(partial, size, digest, offset, first, blocks, job, previous)
    if job.cache and path is not None:
        shutil.copyfile(partial, path)
    return version


def _save_download(partial, size, digest, offset, first, blocks, job, previous):
    revision = None
    flags = os.O_RDWR | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_BINARY", 0)
    if not offset:
        flags |= os.O_CREAT | os.O_EXCL
    try:
        with os.fdopen(os.open(partial, flags, 0o600), "r+b") as out:
            used = os.fstat(out.fileno())
            if not stat.S_ISREG(used.st_mode) or used.st_nlink != 1 or used.st_size != offset:
                raise ValueError(STALE)
            # The Range response may have taken long enough for a different file to appear.
            if offset and job.cache._revision(partial, used) != previous:
                raise ValueError(STALE)
            if first:
                # A full fallback must not truncate a longer saved prefix.
                out.seek(first[0])
                for _, block in chain((first,), blocks):
                    if out.write(block) != len(block):
                        raise OSError(DISK)
            job.report("verifying", speed=0)
            # Re-read the full file, including any bytes saved by an earlier process.
            out.seek(0)
            before = os.fstat(out.fileno())
            if job.cache:
                revision = job.cache._revision(partial, before)
            if before.st_size != size or hashlib.file_digest(out, "sha256").hexdigest() != digest:
                raise ValueError(INVALID)
    except ValueError as exc:
        if job.cache and str(exc) == INVALID:
            if revision is not None:
                # Another writer may have repaired the same inode during hashing.
                job.cache.discard(revision)
            elif partial.exists() and os.path.samestat(used, partial.lstat()):
                partial.unlink(missing_ok=True)
        raise
    if job.cache:
        if (job.cache.info() or {}).get("revision") != revision:
            raise ValueError(STALE)
        job.archive = partial
        job.verified = revision


def files(root):
    """Only the nested libraries belong to the v10 companion file list."""
    root = Path(root)
    for rel in LIBRARIES:
        if not (root / rel).is_file() or (root / rel).is_symlink():
            raise ValueError(LAYOUT)
    return LIBRARIES


def model_conflict(ini):
    return ini.get("FSR", "Fsr4Model") == "0" and ini.get("FSR", "Fsr4GpuSupport") in ("2", "3", "4")


def valid_template(ini):
    sections = ini.to_dict()
    return (not ini.read_error and
            {"Fsr4GpuSupport", "Fsr4Model"} <= sections.get("FSR", {}).keys() and
            {"Dx11Upscaler", "Dx12Upscaler", "VulkanUpscaler"} <= sections.get("Upscalers", {}).keys())


_RENAMED = {
    # v10 replaced Nukem's separate input and output with the nvngx input, which
    # runs Nukem's DLL by default. It reads the old names as no frame generation.
    ("FrameGen", "FGInput"): {"nukems": "nvngxfg"},
    ("FrameGen", "FGOutput"): {"nukems": "auto"},
    # Removed scalers, mapped to the ones v10 itself substitutes when loading.
    ("OutputScaling", "Downscaler"): {"2": "1", "3": "1", "5": "1", "6": "4"},
}
_MOVED = {("Nukems", "MakeDepthCopy"): ("NvngxFG", "MakeDepthCopy")}


def setting(section, key, value, meta):
    """Use the v10 definition and translate names that 0.9.5 and its wiki used."""
    if section == "FSR":
        if key in ("Fsr4GpuSupport", "Fsr4Model"):
            return {"type": "enum", "options": tuple("01234" if key == "Fsr4GpuSupport" else "0123")}, value
        if key in ("Fsr4ForceEnableInt8", "Fsr4Update", "Fsr4EnableDebugView"):
            return None, value
    if section == "Upscalers" and meta and key in ("Dx11Upscaler", "Dx12Upscaler", "VulkanUpscaler"):
        names = {"fsr31_12": "ffx_12"}
        if key != "Dx11Upscaler":
            names["fsr31"] = "ffx"
        return {**meta, "options": [names.get(x, x) for x in meta["options"]]}, names.get(value, value)
    if isinstance(value, str):
        value = _RENAMED.get((section, key), {}).get(value.lower(), value)
    return schema.V10_OVERRIDES.get((section, key), meta), value


def switch_names(values, v10):
    """Carry settings that only changed their name across a 0.9.5/v10 switch."""
    values = {section: dict(fields) for section, fields in values.items()}
    for stable, nightly in _MOVED.items():
        old, new = (stable, nightly) if v10 else (nightly, stable)
        value = values.get(old[0], {}).get(old[1])
        if value is not None and values.get(new[0], {}).get(new[1], "auto") == "auto":
            values.setdefault(new[0], {})[new[1]] = value
    framegen = values.get("FrameGen", {})
    if not v10 and framegen.get("FGInput", "").lower() == "nvngxfg":
        framegen.update(FGInput="nukems", FGOutput="nukems")
    return values


# Added by one nightly in the middle of 10.0.1-pre1. An INI kept from a newer
# build can hold them where the installed one has no such tab.
_TEMPLATE_ONLY = {("Menu", "CustomTabEnabled"), ("Menu", "CustomTabCards")}


def _template(manifest):
    template = (manifest or {}).get("v10_ini")
    return template if isinstance(template, str) and len(template) <= 1024**2 else None


def offers(manifest, section, key):
    """Whether the installed v10 build has this option, as far as its own INI tells."""
    template = _template(manifest)
    return (template is None or (section, key) not in _TEMPLATE_ONLY
            or any(name == section and key in keys for name, keys in _template_fields(template)))


@lru_cache(maxsize=8)
def _template_spelling(text):
    names, section = {}, None
    for line in text.splitlines():
        if line.lstrip().startswith((";", "#")):
            continue
        if match := SECTION_RE.match(line):
            section = match.group(1)
        elif section and "=" in line:
            key = line.partition("=")[0].strip()
            names[section.casefold(), key.casefold()] = section, key
    return names


def spelling(manifest, section, key):
    """How the installed build writes an option, for a line that has to be added."""
    names = _template_spelling(_template(manifest) or "")
    return names.get((section.casefold(), key.casefold()), (section, key))


@lru_cache(maxsize=8)
def _template_fields(text):
    return tuple((section, tuple(fields)) for section, fields in IniFile.parse(text.splitlines()).items())


def with_template(values, manifest):
    """Add keys the installed v10 build knows but a preserved INI does not list.

    An update keeps the user's INI, so options introduced by the newer build are
    missing from that file. OptiScaler treats an absent key exactly like auto.
    """
    template = _template(manifest)
    if template is None:
        return values
    # OptiScaler ignores case. A hand-edited key must not gain an "auto" twin,
    # and is listed under the name that the panels know from the template.
    names = {}
    for section, keys in _template_fields(template):
        names[section.casefold()] = section
        names.update(((section.casefold(), key.casefold()), key) for key in keys)
    merged = {}
    for section, fields in values.items():
        into = merged.setdefault(names.get(section.casefold(), section), {})
        for key, value in fields.items():
            if offers(manifest, section, key):
                into[names.get((section.casefold(), key.casefold()), key)] = value
    present = {(section.casefold(), key.casefold()) for section, fields in values.items() for key in fields}
    for section, keys in _template_fields(template):
        for key in keys:
            if (section.casefold(), key.casefold()) not in present:
                merged.setdefault(section, {})[key] = "auto"
    return merged


def _validate(root):
    paths = set()
    total = 0
    for path in root.rglob("*"):
        if path.is_symlink():
            raise ValueError(LAYOUT)
        if path.is_dir():
            continue
        rel = path.relative_to(root).as_posix()
        if not path.is_file() or rel not in MEMBERS or path.stat().st_nlink != 1:
            raise ValueError(LAYOUT)
        total += path.stat().st_size
        if rel.endswith(".dll"):
            with path.open("rb") as stream:
                if stream.read(2) != b"MZ":
                    raise ValueError(LAYOUT)
        paths.add(rel)
    if (paths != set(MEMBERS) or total > 1024**3 or
            (root / "OptiScaler.ini").stat().st_size > 1024**2):
        raise ValueError(LAYOUT)
    if not valid_template(IniFile(root / "OptiScaler.ini")):
        raise ValueError(LAYOUT)


def prepare(scratch, logger=None, transfer=None):
    """The caller keeps the private directory alive through the install commit."""
    work = Path(scratch)
    archive = work / "nightly.7z"
    try:
        if transfer and transfer.cache:
            # Read the verified file in place. A restart must not strand a second link.
            version = _download(None, transfer)
            archive = transfer.archive
        else:
            version = _download(archive, transfer)
        if transfer:
            transfer.report("extracting")
        return _extract(work, archive, logger, transfer), version
    except (urllib.error.URLError, http.client.HTTPException, TimeoutError, ConnectionError) as exc:
        raise ValueError(NETWORK) from exc
    except OSError as exc:
        raise ValueError(DISK) from exc


def _extract(work, archive, logger, transfer):
    # Ask for literal, known names only. No upstream script or wildcard runs.
    for index, (command, flag) in enumerate(payload._extractors()):
        if transfer:
            transfer.check_archive()
        root = work / str(index)
        root.mkdir()
        cmd = (command + ["-spd", flag.format(dest=str(root)), str(archive)] if flag
               else command + [str(archive), "-C", str(root)])
        ok, message = payload._run([*cmd, *MEMBERS], logger)
        if transfer:
            transfer.check_archive()
        if ok:
            _validate(root)
            return root
        # A failed extractor may already have written most of the libraries.
        if (not shutil.disk_usage(work).free or
                any(text in message.lower() for text in ("no space left", "not enough space", "disk full"))):
            raise ValueError(DISK)
        shutil.rmtree(root)
    raise ValueError(LAYOUT)
