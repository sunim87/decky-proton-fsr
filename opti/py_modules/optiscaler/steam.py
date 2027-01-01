"""Discovery of Steam library folders and the games installed in them."""

import json
import os
import re
import stat
import zlib
from pathlib import Path

from .constants import (
    BACKUP_DIR, EXE_DIR_BLACKLIST, EXE_NAME_BLACKLIST, LAUNCH_RECORD_NAME, MANIFEST_NAME, STEAM_ROOTS,
)
from .wiki import _ALIAS_TITLES, _title_variants, _title_key


def _read_vdf(path, *, unique_path=(), manifest=False):
    """Skip a missing or still-being-written Steam document."""
    try:
        path = Path(path)
        if not path.is_file():
            return {}
        return parse_vdf(path.read_text(encoding="utf-8-sig"),
                         unique_path=unique_path, manifest=manifest)
    except (OSError, ValueError):
        return {}


def steam_roots(home):
    """Every plausible Steam installation root on this machine."""
    found = []
    for rel in STEAM_ROOTS:
        candidate = Path(home) / rel
        try:
            resolved = candidate.resolve()
            if (resolved / "steamapps").is_dir() and resolved not in found:
                found.append(resolved)
        except (OSError, RuntimeError):
            continue
    return found


def library_folders(home):
    """Return Steam library paths, from libraryfolders.vdf plus the roots."""
    return _library_inventory(home)[0]


def _library_inventory(home, appids=()):
    """Keep Steam's app assignments, including those on an unmounted card."""
    libraries = []
    assigned = {}

    def add(path):
        try:
            p = Path(path).resolve()
            if (p / "steamapps").is_dir() and p not in libraries:
                libraries.append(p)
            return p
        except (OSError, ValueError, RuntimeError):
            # A registered but unavailable path still disambiguates stale copies.
            return Path(path)

    for root in steam_roots(home):
        add(root)
        indexed = False
        for vdf in (root / "steamapps" / "libraryfolders.vdf",
                    root / "config" / "libraryfolders.vdf"):
            document = _read_vdf(vdf)
            folders = document.get("libraryfolders", document)
            if not isinstance(folders, dict):
                continue
            for key, entry in folders.items():
                # Legacy files use numbered paths, current clients use maps.
                if key != "path" and not key.isdecimal():
                    continue
                value = entry.get("path") if isinstance(entry, dict) else entry
                if isinstance(value, str) and value and Path(value).is_absolute():
                    path = add(value)
                    apps = entry.get("apps") if isinstance(entry, dict) else None
                    if appids and not indexed and isinstance(apps, dict):
                        for appid in apps.keys() & appids:
                            assigned.setdefault(appid, set()).add(path)
            # config/ can still describe a game's previous library after a move.
            if folders:
                indexed = True
    return libraries, assigned


# --- Steam's own record of launch options -----------------------------------
#
# `SteamClient.Apps.GetAppLaunchOptions` is undocumented and simply absent from
# some client builds, which is not a rare edge: on a Deck where it is missing,
# every launch-options question the plugin asks answers itself with "cannot
# tell" and every action it would take turns into nothing at all. Steam writes
# the same value to disk, so it is read from there when the client will not say.
#
# Tokens, in order: a quoted string, a brace, or a comment to skip. Whitespace
# between them needs no rule, because `finditer` walks past whatever does not
# match.
_VDF_TOKEN = re.compile(r'"((?:[^"\\]|\\.)*)"|([{}])|//[^\n]*')
# Steam also writes a tab or line break in a launch command as an escape.
_VDF_ESCAPE = re.compile(r'\\(["\\nrt])')
_VDF_CHARS = {"n": "\n", "r": "\r", "t": "\t"}


def parse_vdf(text, *, unique_path=(), manifest=False):
    """Valve's KeyValues text as nested dicts, with keys folded to lower case.

    Case folding is not cosmetic: the path to the launch options is spelled
    `Software/Valve/Steam/apps` in some client versions and `software/valve/
    steam/apps` in others, and a lookup that guesses wrong reads as "this user
    has no games".
    """
    root = {}
    stack = [root]
    # Duplicate keys can be legitimate elsewhere in Steam's document. Never
    # choose arbitrarily between two possible originals for a Steam edit.
    on_path = [bool(unique_path)]

    def assign(name, value):
        level = len(stack) - 1
        watching = on_path[-1] and level < len(unique_path) and name == unique_path[level]
        if watching and name in stack[-1]:
            raise ValueError("ambiguous Steam launch options")
        if manifest and name in stack[-1]:
            # A duplicate identity key could map a valid App ID to another
            # game's folder. Repeated settings in unrelated sections are OK.
            identity = name in ("appid", "installdir", "name")
            if ((level == 0 and (identity or name == "appstate"))
                    or (level == 1 and identity and stack[-1] is root.get("appstate"))):
                raise ValueError("ambiguous Steam app manifest")
        stack[-1][name] = value
        return watching

    key = None
    for match in _VDF_TOKEN.finditer(text):
        string, brace = match.group(1), match.group(2)
        if string is not None:
            value = _VDF_ESCAPE.sub(lambda m: _VDF_CHARS.get(m[1], m[1]), string)
            if key is None:
                key = value
            else:
                assign(key.lower(), value)
                key = None
        elif brace == "{":
            child = {}
            on_path.append(assign((key or "").lower(), child))
            stack.append(child)
            key = None
        elif brace == "}":
            if len(stack) == 1 or key is not None:
                raise ValueError("incomplete Valve configuration entry")
            stack.pop()
            on_path.pop()
    if len(stack) != 1 or key is not None:
        raise ValueError("incomplete Valve configuration")
    return root


def _local_configs(home):
    """Every Steam account's localconfig.vdf on this machine, newest first."""
    found = []
    for root in steam_roots(home):
        userdata = root / "userdata"
        if not userdata.is_dir():
            continue
        try:
            entries = sorted(userdata.iterdir())
        except OSError:
            continue
        for entry in entries:
            config = entry / "config" / "localconfig.vdf"
            if not config.is_file():
                continue
            try:
                found.append((config.stat().st_mtime, config))
            except OSError:
                continue
    found.sort(key=lambda pair: -pair[0])
    return [config for _, config in found]


def _shortcut_files(home):
    """Every account's shortcuts.vdf on this machine, newest first."""
    found = []
    for root in steam_roots(home):
        userdata = root / "userdata"
        if not userdata.is_dir():
            continue
        try:
            entries = sorted(userdata.iterdir())
        except OSError:
            continue
        for entry in entries:
            path = entry / "config" / "shortcuts.vdf"
            if not path.is_file():
                continue
            try:
                found.append((path.stat().st_mtime, path))
            except OSError:
                continue
    found.sort(key=lambda pair: -pair[0])
    return [path for _, path in found]


_SHORTCUT_TEXT = {"exe", "executable", "appname", "startdir", "launchoptions"}


def parse_binary_vdf(data):
    """Valve's binary KeyValues, as the nested dict it encodes.

    ``shortcuts.vdf`` is the only file this plugin reads in this format, and it
    is not the text one everything else here uses. Four byte markers matter: a
    nested map opens with 0x00, a string is 0x01, a 32-bit int is 0x02, and
    0x08 closes the map. Keys are NUL-terminated and their capitalisation is
    not stable across client versions, so every key is lowercased on the way
    in and looked up that way.
    """
    pos = 0
    end = len(data)

    def read_cstring(exact=False):
        nonlocal pos
        stop = data.find(b"\x00", pos)
        if stop < 0:
            raise ValueError("unterminated string in binary VDF")
        raw = data[pos:stop]
        pos = stop + 1
        try:
            return raw.decode("utf-8")
        except UnicodeDecodeError:
            # A substitution character is not a recoverable path or command.
            return None if exact else raw.decode("utf-8", errors="replace")

    def read_map(path=()):
        nonlocal pos
        out = {}
        while pos < end:
            marker = data[pos]
            pos += 1
            if marker == 0x08:
                return out
            key = read_cstring().lower()
            entry = len(path) == 2 and path[0] == "shortcuts"
            if key in out and ((not path and key == "shortcuts") or path == ("shortcuts",)
                               or (entry and key == "appid")):
                # A reused index or App ID key would hide an entire record.
                raise ValueError("ambiguous shortcut identity")
            exact = entry and key in _SHORTCUT_TEXT
            duplicate = exact and key in out
            if marker == 0x00:
                out[key] = read_map(path + (key,))
            elif marker == 0x01:
                out[key] = read_cstring(exact)
            elif marker == 0x02:
                if pos + 4 > end:
                    raise ValueError("truncated int in binary VDF")
                out[key] = int.from_bytes(data[pos:pos + 4], "little", signed=True)
                pos += 4
            else:
                # 0x03 (int64), 0x07 (uint64) and the colour/pointer types do
                # not appear in shortcuts.vdf. Refusing is right: guessing a
                # width here would desynchronise every field after it.
                raise ValueError(f"unsupported binary VDF type {marker:#x}")
            if duplicate:
                # Keep other games usable. In particular, an ambiguous launch
                # option must remain distinguishable from a real empty string.
                out[key] = None
        if path:
            raise ValueError("incomplete shortcut record")
        return out

    return read_map()


def _shortcut_appid(entry):
    """The app id Steam's own UI uses for one shortcut.

    Stored as a signed 32-bit int and used unsigned everywhere else, so the two
    disagree for every shortcut Steam has ever created — they all have the top
    bit set. Very old entries have no ``appid`` field at all; theirs is derived
    from the target and the name the same way Steam derived it.
    """
    value = entry.get("appid")
    if isinstance(value, int):
        return str(value & 0xFFFFFFFF)
    exe = entry.get("exe") or entry.get("executable") or ""
    name = entry.get("appname") or ""
    if not isinstance(exe, str) or not exe or not isinstance(name, str):
        return None
    crc = zlib.crc32((exe + name).encode("utf-8")) & 0xFFFFFFFF
    return str(crc | 0x80000000)


def _unquote(value):
    """Strip the quotes Steam wraps a shortcut's target in."""
    if not isinstance(value, str) or "\0" in value:
        return ""
    return value.strip().strip('"').strip()


# The parent of a shared launcher is typically a system binary directory.
_SHARED_LAUNCHERS = {"flatpak", "env", "sh", "bash", "wine", "wine64", "proton",
                     "umu-run", "lutris", "heroic", "bottles-cli"}


def shortcut_folder(exe, start_dir=None):
    """The folder to manage OptiScaler in, for a target this plugin was given.

    A non-Steam shortcut has no app manifest and therefore no install
    directory: Steam knows only what to run. The folder holding that executable
    *is* the install folder — it is where the renderer lives, which is the only
    thing OptiScaler cares about — so that is what this returns, and the
    shortcut's start directory is only a fallback for a target that is a
    launcher script somewhere else. Neither is trusted without looking: a
    shortcut can name a path that no longer exists, or one inside a Proton
    prefix this plugin cannot see.
    """
    exe = _unquote(exe)
    start_dir = _unquote(start_dir)
    # Never resolve a relative shortcut against the Decky service's cwd.
    working = None
    if start_dir:
        try:
            folder = Path(start_dir)
            if folder.is_absolute() and folder.is_dir():
                working = folder.resolve()
        except (OSError, RuntimeError):
            pass
    if exe:
        target = Path(exe)
        try:
            if target.name.lower() in _SHARED_LAUNCHERS:
                if not working:
                    return None
                launcher = target if target.is_absolute() else working / target
                if (target.is_absolute() or launcher.is_file()) and working == launcher.parent.resolve():
                    return None
                return str(working)
            if not target.is_absolute():
                if working is None:
                    return None
                target = working / target
            if target.is_file():
                # A separate launcher script lives outside the renderer folder.
                if working and target.suffix.lower() in (".sh", ".bash", ".bat", ".cmd", ".py"):
                    return str(working)
                return str(target.parent.resolve())
            if target.is_dir():
                return str(target.resolve())
        except (OSError, RuntimeError):
            pass
    if working:
        return str(working)
    return None


def shortcut_entry(home, appid):
    """One shortcut as Steam recorded it, with the file it came out of.

    Steam's own record on disk, which is what makes any of this work when the
    client will not answer — the same reason ``launch_options`` reads
    ``localconfig.vdf``. It lags, though: a shortcut added this session may not
    have been flushed yet, which is why callers ask the client first.
    """
    appid = str(appid)
    for path in _shortcut_files(home):
        try:
            data = parse_binary_vdf(path.read_bytes())
        except (OSError, ValueError, RecursionError):
            # An interrupted write is not evidence of a missing shortcut.
            # Older accounts may have a different game path and arguments.
            return None, None
        entries = data.get("shortcuts")
        if not isinstance(entries, dict):
            return None, None
        matches = [entry for entry in entries.values()
                   if isinstance(entry, dict) and _shortcut_appid(entry) == appid]
        if matches:
            # Imported shortcuts can retain a duplicate ID. Neither path nor
            # launch command is safe to infer from the order in the file.
            if len(matches) != 1:
                return None, None
            entry = matches[0]
            if any(k in entry and not isinstance(entry[k], str)
                   for k in ("exe", "executable", "appname", "startdir")):
                return None, None
            targets = {_unquote(entry[k]) for k in ("exe", "executable") if entry.get(k)}
            if len(targets) > 1:
                return None, None
            return entry, path
    return None, None


def _shortcut_game(home, appid, name, folder):
    # Launchers commonly use the user's entire home as their working folder.
    # It must not be scanned for a random game's first executable.
    if not folder or not Path(folder).name or Path(folder) == Path(home).resolve():
        return None
    return {
        "appid": str(appid),
        "name": name if isinstance(name, str) and name.strip() else Path(folder).name,
        "path": folder,
        "source": "shortcut",
        "size_on_disk": 0,
        "library": str(Path(folder).parent),
    }


def find_shortcut_by_appid(home, appid, exe=None, start_dir=None):
    """Use saved information to fill gaps, never override a newer shortcut."""
    entry, _ = shortcut_entry(home, appid)
    if not entry:
        return None
    saved_exe = entry.get("exe") or entry.get("executable")
    saved_dir = entry.get("startdir")
    if ((exe and _unquote(exe) != _unquote(saved_exe))
            or (start_dir and _unquote(start_dir) != _unquote(saved_dir))):
        return None
    folder = shortcut_folder(saved_exe, saved_dir)
    return _shortcut_game(home, appid, entry.get("appname"), folder)


def _valid_appid(appid):
    """Use canonical unsigned 32-bit IDs, never a zero or a gameid string."""
    return (isinstance(appid, str) and 0 < len(appid) <= 10 and appid[0] != "0"
            and appid.isascii() and appid.isdecimal() and int(appid) <= 0xFFFFFFFF)


def _is_shortcut_appid(appid):
    """Whether an id belongs to a non-Steam shortcut rather than a Steam app.

    Steam derives every shortcut id with the top bit set, and no real app id
    comes anywhere near that, so the range is the distinction — there is no
    flag to read and nothing to look up first.
    """
    try:
        return int(appid) >= 0x80000000
    except (TypeError, ValueError):
        return False


def launch_options(home, appid):
    """What Steam passes this game, read out of its own config.

    ``found`` is the part that matters: an app with no entry in a file we could
    read genuinely has no launch options, and that is a different answer from
    not being able to read anything, which is the one case where this plugin
    must not touch the field. The account that actually has an entry for the
    app wins over the merely most recent one, because a machine with two Steam
    logins has two of these files and only one of them owns the game.
    """
    appid = str(appid)
    # A non-Steam shortcut keeps its launch options in shortcuts.vdf, not in
    # localconfig.vdf — where it has no entry at all. Reading the wrong file
    # would answer "this game has none", which is the state that lets removal
    # clear the field outright, so a shortcut with a wrapper command in it
    # would have had that wrapper deleted.
    if not _valid_appid(appid):
        return {"found": False, "value": "", "source": None}
    if _is_shortcut_appid(appid):
        entry, path = shortcut_entry(home, appid)
        if entry is not None:
            value = entry.get("launchoptions", "")
            if isinstance(value, str):
                return {"found": True, "value": value, "source": str(path)}
        return {"found": False, "value": "", "source": None}

    fallback = None
    steps = ("userlocalconfigstore", "software", "valve", "steam", "apps")
    for config in _local_configs(home):
        apps = _read_vdf(config, unique_path=(*steps, appid, "launchoptions"))
        # The unreadable account may own this app. An older account's
        # launch command must not become a substitute for its unknown value.
        if not apps:
            return {"found": False, "value": "", "source": None}
        for step in steps:
            apps = apps.get(step)
            if apps is None:
                break
            if not isinstance(apps, dict):
                return {"found": False, "value": "", "source": None}
        if not isinstance(apps, dict):
            continue
        entry = apps.get(appid)
        if appid in apps:
            # An explicit game entry in the newest matching account wins even
            # if its owner has cleared LaunchOptions since last play.
            value = entry.get("launchoptions", "") if isinstance(entry, dict) else None
            if not isinstance(value, str):
                return {"found": False, "value": "", "source": None}
            return {"found": True, "value": value, "source": str(config)}
        if fallback is None:
            fallback = str(config)
    if fallback:
        # The file was readable and this game is not in it: Steam is passing
        # nothing, which is an answer rather than a gap.
        return {"found": True, "value": "", "source": fallback}
    return {"found": False, "value": "", "source": None}


def _parse_appmanifest(path):
    document = _read_vdf(path, manifest=True)
    data = document.get("appstate", document)
    if not isinstance(data, dict):
        return None
    appid = data.get("appid")
    name = data.get("name")
    installdir = data.get("installdir")
    if (not _valid_appid(appid) or _is_shortcut_appid(appid)
            or Path(path).stem != "appmanifest_" + appid
            or not isinstance(installdir, str) or not installdir.strip() or "\0" in installdir):
        return None
    # App manifests are relative to steamapps/common. Never treat the library
    # itself, an absolute path or a parent folder as one game's directory.
    relative = Path(installdir.replace("\\", "/"))
    if relative.anchor or not relative.parts or ".." in relative.parts or re.match(r"^[A-Za-z]:", installdir):
        return None
    if not isinstance(name, str) or not name.strip():
        name = installdir
    # Both the game list and the quick panel must exclude Steam tools.
    # A game title containing the word Proton alone is not enough.
    if (appid == "228980" or name.startswith(("Steamworks Common", "Steam Linux Runtime"))
            or re.match(r"^Proton(?:$|[ -]+(?:\d+\.|Experimental\b|Hotfix\b|Next\b|"
                        r"EasyAntiCheat Runtime\b|BattlEye Runtime\b))", name, re.I)):
        return None
    try:
        size = int(data.get("sizeondisk") or 0)
    except (ValueError, TypeError):
        size = 0
    return {
        "appid": str(appid),
        "name": name,
        "installdir": str(relative),
        "size_on_disk": size,
    }


def _relative_directory(root, relative):
    """Prefer exact spelling, recovering only unique case changes on SteamOS."""
    current = root
    try:
        for part in Path(relative).parts:
            exact = current / part
            if exact.is_dir():
                current = exact
                continue
            matches = [p for p in current.iterdir()
                       if p.name.casefold() == part.casefold() and p.is_dir()]
            if len(matches) != 1:
                return None
            current = matches[0]
        return current
    except (OSError, ValueError, RuntimeError):
        return None


def _manifest_game(manifest):
    info = _parse_appmanifest(manifest)
    if not info:
        return None
    game_dir = _relative_directory(manifest.parent / "common", info["installdir"])
    if game_dir is None:
        return None
    return {
        "appid": info["appid"],
        "name": info["name"],
        "path": str(game_dir),
        "source": "steam",
        "size_on_disk": info["size_on_disk"],
    }


def steam_games(library_path):
    """List installed games in a Steam library folder."""
    steamapps = Path(library_path) / "steamapps"
    games = []
    if not steamapps.is_dir():
        return games
    for manifest in sorted(steamapps.glob("appmanifest_*.acf")):
        game = _manifest_game(manifest)
        if game:
            games.append(game)
    games.sort(key=lambda g: g["name"].lower())
    return games


def bind_game_ids(home, games, *, complete=False):
    """Only the copy identified by Steam may offer per-app Steam controls.

    Preserve all discovered folders for manual repair or removal. Reuse the
    already scanned manifests and only check other drives on a partial list
    when a legacy index has no owner for the game.
    """
    by_id = {}
    for game in games:
        if game.get("source") == "steam" and game.get("appid"):
            by_id.setdefault(game["appid"], []).append(game)
    if not by_id:
        return
    libraries, owners = _library_inventory(home, by_id.keys())
    for appid, rows in by_id.items():
        assigned = owners.get(appid, set())
        copies = []
        if len(assigned) <= 1:
            for row in rows:
                source = next((library for library in libraries if
                               Path(row["path"]).is_relative_to(library / "steamapps/common")), None)
                if source is None or (assigned and source not in assigned):
                    continue
                if not complete and not assigned and any(
                        _manifest_game(other / "steamapps" / f"appmanifest_{appid}.acf")
                        for other in libraries if other != source):
                    continue
                copies.append(row)
        for row in rows:
            if len(copies) != 1 or row is not copies[0]:
                row["appid"] = None
                row["steam_unbound"] = True
                row["needs_attention"] = True


def folder_games(folder_path):
    """Treat each immediate subdirectory of a custom folder as a game."""
    root = Path(folder_path)
    games = []
    if not root.is_dir():
        return games
    try:
        entries = sorted(root.iterdir(), key=lambda p: p.name.lower())
    except OSError:
        return games
    for entry in entries:
        if not entry.is_dir() or entry.name.startswith("."):
            continue
        games.append(
            {
                "appid": None,
                "name": entry.name,
                "path": str(entry),
                "source": "custom",
                "size_on_disk": 0,
            }
        )
    return games


def _normalize_name(text):
    return re.sub(r"[^a-z0-9]", "", text.lower())


def _score_exe(exe, game_root):
    """Rank a candidate executable; higher is a more likely render target."""
    rel = exe.relative_to(game_root)
    parts = [p.lower() for p in rel.parts[:-1]]
    name = exe.name.lower()
    score = 0.0

    if name in EXE_NAME_BLACKLIST:
        return -1000.0
    if any(p in EXE_DIR_BLACKLIST for p in parts):
        # Engine/Binaries/Win64 is the Unreal *engine* folder, never the game.
        return -1000.0

    # Unreal: <Project>/Binaries/Win64/<Project>-Win64-Shipping.exe
    if "binaries" in parts and ("win64" in parts or "win32" in parts):
        score += 100
        if name.endswith("-win64-shipping.exe"):
            score += 50
    # Executables sitting at the game root are the common case.
    if len(rel.parts) == 1:
        score += 30
    else:
        score -= 5 * (len(rel.parts) - 1)

    # An executable named after the game itself is a strong signal, and is how
    # titles like Cyberpunk 2077 hide their real binary under a launcher.
    stem = _normalize_name(exe.stem)
    folder = _normalize_name(game_root.name)
    if stem and folder and (stem == folder or stem.startswith(folder) or folder.startswith(stem)):
        score += 45

    if "shipping" in name:
        score += 10
    if any(word in name for word in ("launcher", "prelauncher", "setup", "config", "editor",
                                     "server", "benchmark", "crash", "helper", "unins")):
        score -= 70
    if any(word in parts for word in ("bin", "binaries", "win64", "x64", "retail", "game")):
        score += 15

    try:
        metadata = exe.stat()
    except OSError:
        # A game update can remove a file after os.walk enumerated it.
        return -1000.0
    if not stat.S_ISREG(metadata.st_mode):
        return -1000.0
    return score + min(metadata.st_size / (16 * 1024 * 1024), 20)


def wiki_install_rule(game_path, game_name=None):
    """Prefer a selected wiki title to a potentially ambiguous folder alias."""
    rules_path = Path(__file__).resolve().parents[2] / "defaults/wiki-install-paths.json"
    rules = json.loads(rules_path.read_text(encoding="utf-8")) if rules_path.is_file() else []
    # A manually chosen title with no special path must not inherit another
    # game's location just because the folder happens to match its alias.
    for title in _title_variants(game_name or Path(game_path).name):
        if title in _ALIAS_TITLES:
            title = _title_key(_ALIAS_TITLES[title])
        for rule in rules:
            if any(_title_key(alias) == title for alias in rule["names"]):
                return rule
    return None


def find_exe_dirs(game_path, max_depth=6, limit=40, game_name=None, *, record_dirs=None):
    """Return candidate install directories, best first.

    OptiScaler must sit next to the executable that creates the D3D device,
    which for Unreal titles is several levels below the Steam install dir.
    """
    root = Path(game_path)
    if not root.is_dir():
        return []

    candidates = {}
    root_depth = len(root.parts)
    for dirpath, dirnames, filenames in os.walk(root):
        current = Path(dirpath)
        depth = len(current.parts) - root_depth
        # The root is depth zero. Include the boundary itself and skip
        # traversing helper trees rejected by _score_exe below.
        dirnames[:] = [] if depth >= max_depth else [
            d for d in dirnames if not d.startswith(".") and d.lower() not in EXE_DIR_BLACKLIST
            and d.lower() != BACKUP_DIR and not re.fullmatch(r"decky-modified-files(?:-[0-9]+)?", d, re.I)
        ]
        # Remember plugin records during the same walk, independently of EXE
        # ranking and its display limit. A moved game can leave a valid install
        # or an unfinished Steam restore behind, not a new install candidate.
        if record_dirs is not None and (MANIFEST_NAME in filenames or LAUNCH_RECORD_NAME in filenames):
            record_dirs.append(str(current))
        ranked = []
        for filename in filenames:
            if not filename.lower().endswith(".exe"):
                continue
            exe = current / filename
            score = _score_exe(exe, root)
            if score <= -100:
                continue
            ranked.append((-score, filename.casefold(), filename))
        if ranked:
            ranked.sort()
            candidates[str(current)] = {
                "path": str(current), "score": -ranked[0][0],
                "executables": [item[2] for item in ranked[:12]],
            }

    rule = wiki_install_rule(root, game_name)
    if rule:
        # A non-Steam shortcut may already point directly into the special
        # location. Match the same destination as the final write check.
        suffix = Path(rule["directory"]).parts
        inside = tuple(x.casefold() for x in root.parts[-len(suffix):]) == tuple(x.casefold() for x in suffix)
        directory = root if inside else _relative_directory(root, rule["directory"])
        if directory is not None and directory.resolve().is_relative_to(root.resolve()):
            candidate = next((row for row in candidates.values() if Path(row["path"]) == directory), None)
            if candidate is None and rule.get("allow_without_executable"):
                # Satisfactory uses the Engine folder, which the scan skips.
                candidate = {"path": str(directory), "score": 0, "executables": []}
                candidates[str(directory)] = candidate
            if candidate is not None:
                candidate["score"] += 1000
                candidate["wiki_url"] = rule["source"]

    # os.walk order may differ after moving to a different Steam library.
    ordered = sorted(candidates.values(), key=lambda c: (
        -c["score"], c["path"].casefold(), c["path"]
    ))[:limit]
    for entry in ordered:
        entry["relative"] = os.path.relpath(entry["path"], str(root))
    return ordered


def find_by_appid(home, appid, exe=None, start_dir=None, name=None):
    """Locate a game by the app id its library entry uses.

    Two kinds of entry, and only one of them has an app manifest. A Steam game
    is found the usual way. A **non-Steam shortcut** has no manifest, no
    ``steamapps/common`` folder and no install directory anywhere in Steam's
    records — the client knows what to run and nothing else — so its folder is
    derived from that target instead: the executable the shortcut points at
    lives in the folder OptiScaler has to go into.

    ``exe``/``start_dir``/``name`` are what the client said, passed down by the
    frontend when it could read them. They are tried before ``shortcuts.vdf`` for the
    reason the launch-options read tries the client first: the file is flushed
    on Steam's schedule and a shortcut added this session may not be in it yet.
    """
    appid = str(appid)
    if not _valid_appid(appid):
        return None
    libraries, owners = _library_inventory(home, {appid})
    assigned = owners.get(appid, set())
    if len(assigned) > 1:
        return None
    matches = []
    for library in libraries:
        if assigned and library not in assigned:
            continue
        manifest = library / "steamapps" / f"appmanifest_{appid}.acf"
        game = _manifest_game(manifest)
        if game:
            matches.append({**game, "library": str(library)})
    # Never pick the first copy by drive order or silently redirect a missing
    # Steam installation to a shortcut. Explicit library browsing stays available.
    if matches or assigned:
        return matches[0] if len(matches) == 1 else None

    if not _is_shortcut_appid(appid):
        return None
    folder = shortcut_folder(exe, start_dir)
    if folder and not _unquote(exe):
        # Steam sometimes supplies only StartDir. A saved executable can
        # narrow a shared folder to this game, but must not redirect it.
        entry, _ = shortcut_entry(home, appid)
        if entry:
            saved_exe = entry.get("exe") or entry.get("executable")
            saved_dir = entry.get("startdir")
            if _unquote(saved_exe):
                if _unquote(saved_dir) and shortcut_folder(None, saved_dir) != folder:
                    return None
                selected = shortcut_folder(saved_exe, start_dir)
                if not selected or not Path(selected).is_relative_to(folder):
                    return None
                folder = selected
                name = name or entry.get("appname")
    if folder:
        return _shortcut_game(home, appid, name, folder)
    return find_shortcut_by_appid(home, appid, exe, start_dir)
