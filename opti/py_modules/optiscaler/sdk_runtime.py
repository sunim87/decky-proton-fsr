"""Verify the FidelityFX SDK files supplied by OptiScaler."""
import hashlib
import os
from functools import lru_cache
from pathlib import Path

from .inifile import IniFile

CACHE_SUFFIX = "-official-sdk24"
FILES = {
    'amd_fidelityfx_dx12.dll': ('e2191d3c0828be45eb8affd4e3ec0378f2293adc345b772a7170edcf3b021ecb', 39184),
    'amd_fidelityfx_framegeneration_dx12.dll': ('e6843252f58b0341a0d80f6a20bc0d840643ee95bc48c22cac08745344577bb6', 29679376),
    'amd_fidelityfx_framegeneration_vk.dll': ('d002dabff8c5e71eaa715fc99438cd4dc81230262a7897b16bc402efec3498b4', 36806928),
    'amd_fidelityfx_upscaler_dx12.dll': ('aad4fccccb29084a655f9a4f9f613bd22c8c03fb4a0f8840148cc6543b4ccace', 57664272),
    'amd_fidelityfx_upscaler_vk.dll': ('4a7e895af6e0b615d40a84d59eb8c2b1054ad91cdd0c739567940270d51bdab7', 36135696),
    'amd_fidelityfx_vk.dll': ('38a56a01fb3565c0757d9f5c1e4e69de4b65e5f2e5769b323b200dc1f142bab9', 39184),
}
DEFAULTS = {
    'Upscalers': {'Dx12Upscaler':'fsr31', 'Dx11Upscaler':'fsr31_12', 'VulkanUpscaler':'fsr31_12'},
    'FSR': {'Fsr4Update':'false', 'Fsr4ForceEnableInt8':'3', 'UpscalerIndex':'0'},
    'Libraries': {'FfxDx12Path':r'.\amd_fidelityfx_dx12.dll',
                  'FfxDx12SRPath':r'.\amd_fidelityfx_upscaler_dx12.dll'},
}

ONIMUSHA_SDK_DIR = "DeckyOptiFFX24"


def onimusha(target):
    return (Path(target) / "OnimushaWotS.exe").is_file()


def installed_file(target, name):
    if onimusha(target) and name in FILES:
        return f"{ONIMUSHA_SDK_DIR}/{name}"
    return name


def compatibility_defaults(target):
    if (Path(target) / "Cyberpunk2077.exe").is_file():
        return {"FrameGen": {"Enabled": "false", "FGInput": "dlssg", "FGOutput": "nofg"}}
    if not onimusha(target):
        return {}
    return {
        "Upscalers": {"VulkanUpscaler": "fsr31"},
        "Libraries": {
            "FfxDx12Path": rf".\{ONIMUSHA_SDK_DIR}\amd_fidelityfx_dx12.dll",
            "FfxDx12SRPath": rf".\{ONIMUSHA_SDK_DIR}\amd_fidelityfx_upscaler_dx12.dll",
            "FfxVkPath": rf".\{ONIMUSHA_SDK_DIR}\amd_fidelityfx_vk.dll",
        },
        "FrameGen": {"FGInput": "nofg", "FGOutput": "nofg"},
        "Menu": {"OverlayMenu": "false"},
        "Inputs": {"EnableDlssInputs": "false"},
        "Spoofing": {"StreamlineSpoofing": "false"},
    }


def defaults_for(target):
    defaults = {section: dict(values) for section, values in DEFAULTS.items()}
    for section, values in compatibility_defaults(target).items():
        defaults.setdefault(section, {}).update(values)
    return defaults


def v10_compatibility(target):
    overrides = compatibility_defaults(target)
    if "Libraries" in overrides:
        # v10 already isolates the SDK in its own subfolder, including Onimusha.
        del overrides["Libraries"]
        overrides["Upscalers"]["VulkanUpscaler"] = "ffx"
    return overrides


def v10_defaults(target):
    defaults = {
        "Upscalers": {"Dx12Upscaler": "ffx", "Dx11Upscaler": "ffx_12", "VulkanUpscaler": "ffx_12"},
        "FSR": {"UpscalerIndex": "0", "Fsr4GpuSupport": "4", "Fsr4Model": "3",
                "Fsr4DoNotLoadAmdxc64": "true"},
        "Libraries": {"OptiDllPath": "auto",
                      "FfxDx12Path": r".\OptiScaler\amd_fidelityfx_loader_dx12.dll",
                      "FfxDx12SRPath": r".\OptiScaler\amd_fidelityfx_upscaler_dx12.dll",
                      "FfxVkPath": r".\OptiScaler\amd_fidelityfx_loader_vk.dll"},
        "Plugins": {"Path": "auto"},
    }
    for section, values in v10_compatibility(target).items():
        defaults.setdefault(section, {}).update(values)
    return defaults


# The only v10 default that 0.9.5 also reads and has no default of its own for.
V10_ONLY = ("FSR", "Fsr4DoNotLoadAmdxc64")


def apply_v10_defaults(ini, target):
    defaults = v10_defaults(target)
    section, key = V10_ONLY
    del defaults[section][key]
    ini.update(defaults)
    ini.set_automatic(section, key)


def undo_v10_defaults(ini):
    """Give 0.9.5 its own value back, unless the user has chosen one since."""
    before = ini.automatic(*V10_ONLY)
    if before is not None:
        ini.set(*V10_ONLY, before)
    ini.keep(*V10_ONLY)


def file_identity(path):
    """Detect replacements and in-place edits even when mtime is preserved."""
    info = path.stat()
    # Python reports creation time as ctime on Windows, so an in-place edit
    # with a restored mtime has no dependable change indicator there.
    if os.name == "nt" or not info.st_ino:
        return None
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns


@lru_cache(maxsize=32)
def _cached_digest(path, identity):
    return _hash_file(path)


def _hash_file(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def digest(path):
    path = Path(path)
    identity = file_identity(path)
    if identity is None:
        return _hash_file(path)
    return _cached_digest(path, identity)


def validate_source(root):
    root = Path(root)
    for rel, (sha, size) in FILES.items():
        p = root / rel
        if p.is_symlink() or not p.is_file() or p.stat().st_size != size or digest(p) != sha:
            raise ValueError('Bundled SDK 2.4 checksum mismatch: ' + rel)
    return root


def _release_ini(root):
    path = root / 'OptiScaler.ini'
    if path.is_symlink() or not path.is_file():
        raise ValueError('배포 파일에 정상적인 OptiScaler.ini가 없습니다.')
    return IniFile(path)


def ready(payload_root):
    try:
        root = validate_source(payload_root)
        ini = _release_ini(root)
        return all(ini.get(section, key) == value
                   for section, values in DEFAULTS.items() for key, value in values.items())
    except (OSError, ValueError):
        return False


def prepare(payload_root):
    root = validate_source(payload_root)
    ini = _release_ini(root)
    ini.update(DEFAULTS)
    ini.save()
    return root
