"""Read-only, per-game diagnostics. Never send raw process data to the UI."""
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
    return {g["appid"]: g["build"] for g in games
            if g.get("source") == "steam" and re.fullmatch(r"[1-9]\d*", g.get("build") or "")}


def process_ids(appid):
    """Steam may publish a shortcut as a signed 32-bit ID."""
    ids = {str(appid).encode()}
    if re.fullmatch(r"[1-9][0-9]{0,9}", str(appid)) and 0x80000000 <= int(appid) <= 0xffffffff:
        ids.add(str(int(appid) - 0x100000000).encode())
    return ids


def snapshot(appid, uid, proc=Path("/proc")):
    if type(appid) is not int or not 0 < appid <= 0xffffffff:
        raise ValueError("Invalid Steam app")
    loaded, configured = set(), set()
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
                                b"FSR4_MODEL", b"PROTON_FSR4_UPGRADE", b"LSFGVK_ENV")}
            steam_id = env.get(b"SteamAppId")
            if steam_id in (None, b"", b"0"):
                steam_id = env.get(b"SteamGameId")
            if steam_id not in ids:
                continue
            matched += 1
            if env.get(b"PROTON_FSR4_UPGRADE") not in (None, b"", b"0"):
                configured.add("FSR4")
            for key in (b"PROTON_FSR4_MODEL", b"FSR4_MODEL"):
                model = env.get(key)
                if model in (b"fp8", b"int8", b"int8_lite", b"int8_rdna2"):
                    configured.add("모델 " + model.decode())
            if env.get(b"LSFGVK_ENV") == b"1":
                configured.add("LSFG-VK")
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
