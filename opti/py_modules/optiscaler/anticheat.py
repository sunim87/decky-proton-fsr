"""Recognise anti-cheat software from the files a game ships.

A wiki note only exists for games somebody wrote one for. The anti-cheat files
are in the game folder either way, so they are what the install asks about.
This never decides whether a game is safe: a hit is a reason to ask, and no hit
only means that none of these names were found.
"""

import os
import re
import time
from collections import deque
from pathlib import Path

#: (name, directory names, file name pattern), matched without case.
_KNOWN = (
    ("Easy Anti-Cheat", {"easyanticheat", "easyanticheat_eos"},
     r"easyanticheat.*\.(?:exe|dll|so|sys)|start_protected_game\.exe"),
    ("BattlEye", {"battleye"}, r"beclient(?:_x64)?\.(?:dll|so)|beservice(?:_x64)?\.exe"),
    ("EA AntiCheat", set(), r"eaanticheat\..+\.(?:exe|dll|sys)"),
    ("nProtect GameGuard", {"gameguard"}, r"gameguard\.des|gamemon(?:64)?\.des"),
    ("Anti-Cheat Expert", {"anticheatexpert"}, r"ace-(?:setup|service|base|guard).*\.(?:exe|dll|sys)"),
    # The driver of Zenless Zone Zero and other HoYoverse games.
    ("HoYoKProtect", set(), r"hoyokprotect\.sys"),
)
_KNOWN = tuple((name, folders, re.compile(files)) for name, folders, files in _KNOWN)
# Launchers and engines keep these files near the top. A modded or shared
# folder can hold hundreds of thousands of files, and the detail page waits.
MAX_DEPTH = 5
MAX_ENTRIES = 20000
MAX_SECONDS = 1.5
_SKIP = {"decky_optiscaler_backup_files", "node_modules", ".git", "compatdata"}


def scan(game_path, install_dirs=()):
    """Return [{"name", "path"}] with one relative path per anti-cheat found.

    ``install_dirs`` are the folders OptiScaler may go into. They can lie deeper
    than the scan of the whole game reaches, so they are looked at first.
    """
    root = Path(game_path)
    found = {}
    queue = deque((folder, MAX_DEPTH - 1) for folder in dict.fromkeys(map(str, install_dirs)) if folder != str(root))
    queue.append((str(root), 0))
    deadline = time.monotonic() + MAX_SECONDS
    seen = 0
    while queue and len(found) < len(_KNOWN):
        folder, depth = queue.popleft()
        try:
            with os.scandir(folder) as entries:
                for entry in entries:
                    seen += 1
                    if seen > MAX_ENTRIES or time.monotonic() > deadline:
                        queue.clear()
                        break
                    name = entry.name.lower()
                    try:
                        is_dir = entry.is_dir(follow_symlinks=False)
                    except OSError:
                        continue
                    for label, folders, files in _KNOWN:
                        if label not in found and (name in folders if is_dir else files.fullmatch(name)):
                            # Undecodable names must not break the RPC reply.
                            relative = os.path.relpath(entry.path, root).replace(os.sep, "/")
                            found[label] = relative.encode("utf-8", "replace").decode("utf-8")
                    if is_dir and depth < MAX_DEPTH and name not in _SKIP:
                        queue.append((entry.path, depth + 1))
        except OSError:
            continue
    return [{"name": label, "path": found[label]} for label, _, _ in _KNOWN if label in found]
