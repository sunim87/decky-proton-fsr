"""Read-only, per-game diagnostics. Never send raw process data to the UI."""
import os
import posixpath
import re
from pathlib import Path

MODULES = {
    "amdxcffx64.dll": "FSR SDK",
    "optiscaler.dll": "OptiScaler",
    "liblsfg-vk.so": "LSFG-VK",
    "libmangohud.so": "MangoHud",
    "d3d12.dll": "D3D12",
    "d3d11.dll": "D3D11",
    "libvulkan.so.1": "Vulkan",
}


def builds(games):
    result = {}
    for game in games:
        if not isinstance(game, dict) or game.get("source") != "steam":
            continue
        appid, build = game.get("appid"), game.get("build")
        if type(appid) not in (int, str) or type(build) not in (int, str):
            continue
        if type(appid) is int and not 0 < appid <= 0xffffffff:
            continue
        if type(build) is int and not 0 < build < 10**20:
            continue
        appid, build = str(appid), str(build)
        if (re.fullmatch(r"[1-9][0-9]{0,9}", appid) and int(appid) <= 0xffffffff
                and re.fullmatch(r"[1-9][0-9]{0,19}", build)):
            result[appid] = build
    return result


def process_ids(appid):
    """Steam may publish a shortcut as a signed 32-bit ID."""
    ids = {str(appid).encode()}
    if re.fullmatch(r"[1-9][0-9]{0,9}", str(appid)) and 0x80000000 <= int(appid) <= 0xffffffff:
        ids.add(str(int(appid) - 0x100000000).encode())
    return ids


def _fsr_source(value, shared):
    # Compare only the configured name. Never open a path supplied by a game.
    if value == b"1":
        return "FSR 4 (Proton 기본 DLL)"
    if not value.lower().endswith(b".dll") or not value.startswith(b"/"):
        return "FSR 4 (DLL 출처 미확인)"
    if b".." not in value.split(b"/"):
        value = posixpath.normpath(value)
    if value.startswith(b"/var/home/"):
        value = value[4:]
    return "FSR 4 (공용 DLL)" if value == shared else "FSR 4 (외부 DLL)"


def snapshot(appid, uid, proc=Path("/proc"), *, shared_dll=None):
    if type(appid) is not int or not 0 < appid <= 0xffffffff:
        raise ValueError("Invalid Steam app")
    loaded, configured = set(), set()
    shared = os.fsencode(shared_dll) if shared_dll is not None else None
    if shared and shared.startswith(b"/var/home/"):
        shared = shared[4:]
    ids = process_ids(appid)
    matched = readable = 0
    for pid in proc.iterdir():
        if not pid.name.isdecimal():
            continue
        try:
            if pid.stat().st_uid != uid:
                continue
            with (pid / "environ").open("rb") as f:
                # Keep only the fixed set of relevant Steam and graphics keys.
                # Discard an incomplete trailing value at the read limit.
                env = {k: v for pair in f.read(262144).split(b"\0")[:-1]
                       for k, _, v in [pair.partition(b"=")]
                       if k in (b"SteamAppId", b"SteamGameId", b"PROTON_FSR4_MODEL",
                                b"FSR4_MODEL", b"PROTON_FSR4_UPGRADE", b"FSR4_UPGRADE",
                                b"LSFGVK_ENV", b"ENABLE_LSFG", b"DISABLE_LSFG", b"DISABLE_LSFGVK",
                                b"MLFG_UPGRADE", b"PROTON_MLFG_UPGRADE",
                                b"PROTON_FSR4_INDICATOR", b"FSR4_INDICATOR")}
            steam_id = env.get(b"SteamAppId")
            if steam_id in (None, b"", b"0"):
                steam_id = env.get(b"SteamGameId")
            if steam_id not in ids:
                continue
            matched += 1
            for key in (b"PROTON_FSR4_UPGRADE", b"FSR4_UPGRADE"):
                if env.get(key) not in (None, b"", b"0"):
                    configured.add(_fsr_source(env[key], shared))
            for key in (b"PROTON_FSR4_MODEL", b"FSR4_MODEL"):
                model = env.get(key)
                if model in (b"fp8", b"int8", b"int8_lite", b"int8_rdna2"):
                    configured.add("모델 " + model.decode())
            if any(env.get(key) == b"1" for key in (b"PROTON_FSR4_INDICATOR", b"FSR4_INDICATOR")):
                configured.add("버전 표시")
            if any(env.get(key) == b"1" for key in (b"PROTON_MLFG_UPGRADE", b"MLFG_UPGRADE")):
                configured.add("MLFG")
            if any(env.get(key) == b"1" for key in (b"LSFGVK_ENV", b"ENABLE_LSFG")):
                disabled = (env.get(b"ENABLE_LSFG") == b"0" or
                            any(env.get(k) == b"1" for k in (b"DISABLE_LSFG", b"DISABLE_LSFGVK")))
                configured.add("LSFG-VK 설정 충돌" if disabled else "LSFG-VK")
            try:
                if (pid / "comm").read_text(errors="replace").strip() in ("mako", "mako-run"):
                    loaded.add("MAKO 프로세스")
            except OSError:
                pass  # The process name and memory map have independent permissions.
            with (pid / "maps").open(errors="replace") as maps:
                for line in maps:
                    name = line.rstrip().rsplit("/", 1)[-1].lower()
                    # Linux keeps the mapping after the on-disk file is replaced.
                    module = MODULES.get(name.removesuffix(" (deleted)"))
                    if module:
                        loaded.add(module + (" (삭제된 파일)" if name.endswith(" (deleted)") else ""))
                readable += 1
        except OSError:
            continue
    return dict(matched=matched, readable=readable, loaded=sorted(loaded), configured=sorted(configured))
