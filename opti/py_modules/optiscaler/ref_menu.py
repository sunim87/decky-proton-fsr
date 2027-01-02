"""Keep REFramework and OptiScaler menus on separate keys."""
from pathlib import Path
from .inifile import IniFile

SETTINGS = {
    'REFrameworkConfig_MenuKey_V2':'36',
    'REFrameworkConfig_MenuOpen':'false',
    'REFrameworkConfig_RememberMenuState':'true',
}

def installed(target):
    dll = Path(target) / "dinput8.dll"
    if not dll.is_file():
        return False
    # A manually installed dinput8.dll can be tens of MB. Keep enough
    # overlap for a signature that straddles a read boundary.
    marker = b"REFramework"
    overlap = len(marker) - 1
    tail = b""
    with dll.open("rb") as stream:
        while chunk := stream.read(128 * 1024):
            block = tail + chunk
            if marker in block:
                return True
            tail = block[-overlap:]
    return False


def configure(target):
    root = Path(target)
    cfg = root / "re2_fw_config.txt"
    opti = root / "OptiScaler.ini"
    updates = [IniFile(cfg)]
    updates[0].update_flat(SETTINGS)
    if opti.is_file():
        ini = IniFile(opti)
        ini.set("Menu", "ShortcutKey", "0x2D")
        updates.append(ini)

    # Validate both sources and their backup locations before writing either.
    for item in updates:
        for path in (item.path, item.path.with_name(item.path.name + ".before-decky-menu")):
            if path.is_symlink() or (path.exists() and not path.is_file()):
                raise ValueError(f"메뉴 설정 파일 경로를 확인하세요. {path.name}")
    for item in updates:
        backup = item.path.with_name(item.path.name + ".before-decky-menu")
        if item.path.is_file() and not backup.exists():
            from .installer import atomic_copy  # Which imports this module.
            atomic_copy(item.path, backup)
        item.save()
    return {"reframework_key": "Home", "optiscaler_key": "Insert" if opti.is_file() else None,
            "menu_open": False, "path": str(cfg)}
