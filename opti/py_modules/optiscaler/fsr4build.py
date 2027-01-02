"""Fetch and identify the pinned community upscalers.

Both archive and DLL hashes are verified. The DLL's version resource alone
cannot distinguish community 4.1.1b from the bundled SDK.
"""

import re
import shutil
from functools import lru_cache
from pathlib import Path

from . import payload, sdk_runtime, wiki
from .constants import (
    FFX_UPSCALER_DLL,
    FSR4_BUILDS,
    FSR4_BUNDLED_BUILD_ID,
    FSR4_BUNDLED_FILE_SHA256,
    FSR4_BUNDLED_FILE_BYTES,
    FSR4_INT8_MIN_SDK_VERSION,
)

#: What the release itself carries, described the same way the downloadable
#: builds are so that one code path can report either.
BUNDLED_BUILD = {
    "id": FSR4_BUNDLED_BUILD_ID,
    "label": "기본 제공: SDK 2.4 / FSR 4.1.2 INT8 Lite",
    "note": "OptiScaler 공식 릴리스의 FidelityFX SDK 2.4를 설치하고 Lite 모델을 선택합니다.",
    "file": FFX_UPSCALER_DLL,
    "file_sha256": FSR4_BUNDLED_FILE_SHA256,
    "file_bytes": FSR4_BUNDLED_FILE_BYTES,
    "reaches_fsr4_by": "int8",
}


def builds():
    """Every build this plugin knows about, the release's own included."""
    return [BUNDLED_BUILD, *FSR4_BUILDS]


def find(build_id):
    for build in builds():
        if build["id"] == build_id:
            return build
    return None


def ini_settings(build):
    """The [FSR] values that run this downloaded build's INT8 model."""
    return dict(build.get("ini") or {"Fsr4Update": "auto", "Fsr4ForceEnableInt8": "1"})


def is_fast_lite(selected):
    """Whether an install record or build is one of the faster Lite DLLs."""
    build = find(selected.get("id")) if isinstance(selected, dict) else None
    return bool(build and build.get("family"))


# Discrete and built-in chips of one generation run different shader variants.
_GFX_FAMILIES = {
    "igpu-rdna2": ("gfx1033", "gfx1035", "gfx1036"),
    "igpu-rdna3": ("gfx1103", "gfx1150", "gfx1151", "gfx1152"),
    "rx6000": ("gfx1030", "gfx1031", "gfx1032", "gfx1034"),
    "rx7000": ("gfx1100", "gfx1101", "gfx1102"),
}


def gpu_family(gpu):
    """Which archive fits this GPU, or None where these builds must not be used."""
    generation = gpu.get("generation")
    gfx = gpu.get("gfx") or ""
    # A desktop can pair an RDNA 4 card with an older built-in GPU.
    if gpu.get("vendor") != "amd" or generation not in ("RDNA2", "RDNA3", "RDNA3.5") or gfx.startswith("gfx12"):
        return None
    for family, targets in _GFX_FAMILIES.items():
        if gfx in targets:
            return family
    # Without a KFD node only discrete cards are recognised by their RX name.
    if re.search(r"\bRX\s*[67]\d{3}", " ".join(gpu.get("names") or []), re.I):
        return "rx6000" if generation == "RDNA2" else "rx7000"
    return "igpu-rdna2" if generation == "RDNA2" else "igpu-rdna3"


def describe(build):
    """What the panels need to know about one of the faster Lite builds."""
    return {"id": build["id"], "variant": build["variant"], "release": build["release"]}


def fast_builds(gpu):
    """Every pinned faster Lite build for this GPU, the newest release first."""
    family = gpu_family(gpu)
    return [b for b in FSR4_BUILDS if family and b.get("family") == family]


def choices(gpu):
    """The newest faster Lite builds to offer on this GPU, the identical picture first."""
    found = {}
    for build in fast_builds(gpu):
        found.setdefault(build["variant"], describe(build))
    return list(found.values())


def newer(build, gpu):
    """The pinned build that replaces this one on this GPU, or None."""
    latest = next((c for c in choices(gpu) if c["variant"] == build.get("variant")), None)
    return latest if latest and latest["release"] > build["release"] else None


def cached_path(cache_dir, build):
    return Path(cache_dir) / build["id"] / "unpacked" / build["file"]


def _archives(cache_dir, source):
    """Where a verified copy of this archive can be.

    One archive holds both Lite modes, so it is stored once under its own hash.
    Earlier plugin versions kept a copy in the folder of each build.
    """
    cache = Path(cache_dir)
    yield cache / "archives" / f"{source['archive_sha256'][:16]}-{source['asset']}"
    for build in FSR4_BUILDS:
        for other in build["sources"]:
            if other["archive_sha256"] == source["archive_sha256"]:
                yield cache / build["id"] / other["asset"]


def _verified(archive, source):
    try:
        return archive.is_file() and payload.sha256(archive) == source["archive_sha256"]
    except OSError:
        return False


def cached_archive(cache_dir, source):
    return next((p for p in _archives(cache_dir, source) if _verified(p, source)), None)


def unpacked(build, cache_dir):
    """Whether the verified DLL of this build is in the download cache."""
    path = cached_path(cache_dir, build)
    return path.is_file() and digest(path) == build["file_sha256"]


def cached(build, cache_dir):
    """Whether this build can be installed without the network. For display only."""
    return unpacked(build, cache_dir) or any(
        cached_archive(cache_dir, source) for source in build["sources"])


def url_for(source):
    return f"https://github.com/{source['repo']}/releases/download/{source['tag']}/{source['asset']}"


@lru_cache(maxsize=16)
def _cached_digest(path, identity):
    return payload.sha256(path)


def digest(path):
    """Cache repeated panel reads only when file changes can be detected."""
    path = Path(path)
    try:
        identity = sdk_runtime.file_identity(path)
        if identity is None:
            return payload.sha256(path)
        return _cached_digest(path, identity)
    except OSError:
        return None


def identify(path):
    """Which known FSR 4 build the file at `path` is.

    None when there is no file there. Otherwise a dict that always carries the
    byte count and, for a known size, its hash. The build's identity is included
    only when the hash matched one — a build that is not in the table has to be reportable as *a*
    build rather than passing as the released one by default. The digest is
    cached by file identity and change time on SteamOS.
    """
    path = Path(path)
    if not path.is_file():
        return None
    try:
        size = path.stat().st_size
    except OSError:
        return None

    candidates = [b for b in builds() if b["file_bytes"] == size]
    actual = digest(path) if candidates else None
    found = next((b for b in candidates if b["file_sha256"] == actual), None)
    if found is None:
        return {
            "known": False, "id": None, "label": "Unrecognised FSR 4 build",
            "note": "Not a build this plugin ships or pins. There is nothing here "
                    "to say what it is beyond its size and the version it reports.",
            "reaches_fsr4_by": None, "sha256": actual, "bytes": size,
        }
    return {"known": True, "sha256": actual, "bytes": size, **found}


def _matches(path, build):
    """Whether `path` really is that build: the size first, then the bytes."""
    path = Path(path)
    try:
        if not path.is_file() or path.stat().st_size != build["file_bytes"]:
            return False
    except OSError:
        return False
    return payload.sha256(path) == build["file_sha256"]


def fetch(build, cache_dir, logger=None):
    """Download one build and return the path of its verified DLL.

    The archive stays in the cache, so a second game or the other Lite mode is a
    copy rather than a second download, and the unpacked file is re-checked on
    the way out because a cache that has been edited is not a cache this can
    trust.

    Unpacking happens in the cache, never in a game folder: the archiver runs
    over a file that arrived from the network, and only the one name this table
    pins is taken out of what it produced.
    """
    if not build:
        raise ValueError("unknown FSR 4 build")
    if build["id"] == FSR4_BUNDLED_BUILD_ID:
        raise ValueError("the bundled build comes from the release, not from the mirror")

    unpacked = cached_path(cache_dir, build)
    if _matches(unpacked, build):
        return unpacked

    errors = []
    for source in build["sources"]:
        try:
            archive = cached_archive(cache_dir, source)
            if archive is None:
                archive = next(_archives(cache_dir, source))
                archive.unlink(missing_ok=True)
                url = url_for(source)
                if logger:
                    logger.info("downloading FSR 4 %s from %s", build["id"], url)
                # The archive and the DLL are compared with pinned hashes below, so
                # a device with an outdated CA store can still use this source.
                wiki.download(url, archive, timeout=300, require_verified=False)
                if payload.sha256(archive) != source["archive_sha256"]:
                    archive.unlink(missing_ok=True)
                    raise ValueError(f"{source['asset']} archive checksum mismatch")

            # Never let files from an earlier extraction satisfy this attempt.
            target = unpacked.parent
            if target.exists():
                shutil.rmtree(target)
            payload.extract_archive(archive, target, logger, build.get("member"))
            # Some archives hold several builds under the same file name.
            produced = (target / build["member"] if build.get("member")
                        else next((p for p in target.rglob(build["file"]) if p.is_file()), None))
            if produced is not None and (produced.is_symlink() or not produced.is_file()):
                produced = None
            if produced is None:
                raise ValueError(f"{source['asset']} did not contain {build['file']}")
            if not _matches(produced, build):
                raise ValueError(f"{build['file']} DLL checksum mismatch")
            if produced != unpacked:
                shutil.move(str(produced), str(unpacked))
                if build.get("member"):
                    shutil.rmtree(produced.parent, ignore_errors=True)
            if logger:
                logger.info("FSR 4 %s ready at %s", build["id"], unpacked)
            return unpacked
        except Exception as exc:
            unpacked.unlink(missing_ok=True)
            errors.append(f"{source['repo']}: {exc}")
            if logger:
                logger.warning("FSR 4 source failed: %s", errors[-1])
    raise RuntimeError("Could not fetch verified FSR 4 build: " + "; ".join(errors))


def reaches_fsr4_by(ffx_version):
    """Which setting gets FSR 4 running with this upscaler version in place.

    `4.1.1 or newer` is the condition OptiScaler's own menu puts on the INT8
    override, so below that the FSR upgrade path is what is left.
    """
    if not ffx_version:
        return None
    enough = tuple(ffx_version[:3]) >= tuple(FSR4_INT8_MIN_SDK_VERSION[:3])
    return "int8" if enough else "upgrade"

