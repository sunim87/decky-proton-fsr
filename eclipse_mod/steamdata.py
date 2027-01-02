"""Read Steam configuration and shortcuts. Steam owns all configuration writes."""
from pathlib import Path
import re
import struct
import zlib


_ESCAPES = {'n': '\n', 'r': '\r', 't': '\t'}


def text_vdf(text, strict=False):
    tokens = re.finditer(r'"((?:[^"\\]|\\.)*)"|([{}])|//[^\n]*', text)
    root = {}; stack = [root]; key = None
    for token in tokens:
        value, brace = token.groups()
        if value is None and brace is None:
            continue  # A // comment does not alter the current key or nesting.
        if value is not None:
            value = re.sub(r'\\(["\\nrt])', lambda m: _ESCAPES.get(m[1], m[1]), value)
            if key is None:
                key = value.lower()
            else:
                stack[-1][key] = value; key = None
        elif brace == '{':
            child = {}; stack[-1][key or ''] = child; stack.append(child); key = None
        elif strict and (len(stack) == 1 or key is not None):
            raise ValueError('Invalid Steam configuration')
        elif brace == '}' and len(stack) > 1:
            stack.pop(); key = None
    if strict and (len(stack) != 1 or key is not None):
        raise ValueError('Incomplete Steam configuration')
    return root


def binary_vdf(data):
    pos = 0
    def string():
        nonlocal pos
        end = data.index(0, pos)
        value = data[pos:end].decode('utf8', errors='replace'); pos = end + 1
        return value
    def object_value(depth=0):
        nonlocal pos
        if depth > 32:
            raise ValueError('Shortcut nesting limit')
        result = {}
        while pos < len(data):
            kind = data[pos]; pos += 1
            if kind == 8:
                return result
            key = string().lower()
            if kind == 0:
                value = object_value(depth+1)
            elif kind == 1:
                value = string()
            elif kind in (2, 3, 4, 6):
                value = struct.unpack_from('<I', data, pos)[0]; pos += 4
            elif kind == 7:
                value = struct.unpack_from('<Q', data, pos)[0]; pos += 8
            else:
                raise ValueError('Unsupported shortcut field')
            result[key] = value
        if depth==0:
            return result
        raise ValueError('Truncated shortcuts')
    return object_value()


def steam_root(home):
    for rel in ('.local/share/Steam', '.steam/steam', '.steam/root'):
        root = Path(home)/rel
        if (root/'steamapps').is_dir():
            return root.resolve()
    return Path(home)/'.local/share/Steam'


def libraries(home):
    """Return the library folders, and those Steam assigns to each App ID.

    An assigned folder may be on a card that is not connected now.
    """
    steam = steam_root(home)
    found, assigned = {steam}, {}
    def add(value):
        path = Path(value)
        if path.is_absolute():
            try:
                path = path.resolve()
            except (OSError, RuntimeError):
                pass
            found.add(path)
            return path
    for folder in ('steamapps', 'config'):
        try:
            text = (steam/folder/'libraryfolders.vdf').read_text(encoding='utf8')
        except (OSError, ValueError):
            continue  # An unreadable library index should not hide internal storage.
        try:
            index = text_vdf(text, strict=True)
            index = index.get('libraryfolders', index)
            entries = [v for k, v in index.items() if k.isdigit() or k == 'path']
        except (ValueError, AttributeError):
            for value in re.findall(r'"path"\s*"([^"\n]+)"', text, re.I):
                add(value.replace('\\\\', '\\'))
            continue
        for entry in entries:
            value = entry.get('path') if isinstance(entry, dict) else entry
            path = add(value) if isinstance(value, str) and value else None
            apps = entry.get('apps') if isinstance(entry, dict) else None
            if path and isinstance(apps, dict):
                for appid in apps:
                    assigned.setdefault(appid, set()).add(path)
        if entries:
            break  # config/ can still name the library a game was moved from.
    return found, assigned


def config_files(home, name):
    times = {}
    for path in (steam_root(home)/'userdata').glob('*/config/'+name):
        try:
            times[path] = path.stat().st_mtime
        except OSError:
            continue
    return sorted(times, key=times.get, reverse=True)


def valid_owner(owner):
    return type(owner) is int and 0 < owner <= 0xffffffff


def _path_continues(rest, start):
    """Whether the text after an existing file belongs to a missing .exe path with spaces.

    "Games/Alan Wake 2/Game.exe" must not turn an unrelated file "Games/Alan"
    into a launcher. Options, absolute paths, addresses and files below the
    working directory are arguments of a real launcher.
    """
    end = re.search(r'\.exe(?=[\s"]|$)', rest, re.I)
    if not end or re.match(r'\s+--?\w', rest):
        return False
    words = rest[:end.end()].split()
    if any(re.match(r'["/\\]|[^\s=]+="?(?:[/\\]|[a-z]:)|[\w+.-]+:(?=\S)', word, re.I) for word in words):
        return False
    return not any((Path(start)/' '.join(words[i:])).is_file() for i in range(len(words)))


def _misquoted(name, rest):
    """Whether the quote after name was closed in the middle of a path to an .exe file."""
    if rest and not rest[0].isspace():
        return True
    end = re.search(r'\.exe(?=[\s"]|$)', rest, re.I)
    if not end:
        return False
    # Both halves must lead somewhere. A launcher's arguments do not.
    whole = Path(name + rest[:end.end()].replace('"', ''))
    return whole.is_file() or whole.parent != Path(name).parent and whole.parent.is_dir()


def shortcut_root(exe, start):
    """Return the game folder of a shortcut, and what is wrong with its executable.

    The problem is None, "missing" or "unclear". Nothing may be installed for
    the last two, because the folder is only a guess. The working directory is
    used only with a launcher that exists, or a command without a full path.
    """
    def program(path):
        return path.lower().endswith('.exe')
    def unconfirmed(problem):
        # Keep the folder earlier versions used, so a mod put there can be restored.
        if Path(start).is_absolute() and Path(start).is_dir():
            return Path(start), problem
        path = re.match(r'(.*?\.exe)(?=\s|$)', exe.replace('"', ''), re.I)
        return Path(path.group(1)).parent if path else Path(start), problem
    quoted = re.match(r'"([^"\n]+)"', exe)
    broken = not exe or len(re.findall(r'(?<!\\)"', exe)) % 2 or exe.startswith('"') and not quoted
    if quoted:
        names = [quoted.group(1)]
        broken = (broken or names[0] != names[0].strip()
                  or not program(names[0]) and _misquoted(names[0], exe[quoted.end():]))
    else:
        # Without quotes a space may belong to the path or start an argument.
        names = [exe[:m.start()] for m in re.finditer(r'\s+|$', exe)][::-1]
    for name in names:
        if name and Path(name).is_absolute() and Path(name).is_file():
            # Prefer the game executable's actual parent to launcher working directories.
            if program(name):
                return Path(name).parent, None
            if broken:
                break
            if not quoted and _path_continues(exe[len(name):], start):
                return unconfirmed('missing')
            return Path(start), None
    missing = [name for name in names if program(name) and Path(name).is_absolute()]
    if missing:
        # The working directory says nothing about where this game went.
        return Path(missing[-1]).parent, 'missing'
    if broken:
        return unconfirmed('unclear')
    if any(Path(name).is_absolute() for name in names):
        return unconfirmed('missing')
    return Path(start), None


def shortcuts(home, account_id=None, *, strict=False):
    if account_id is not None and (not re.fullmatch(r'[1-9][0-9]{0,9}', str(account_id)) or int(account_id) > 0xffffffff):
        return []
    found = {}
    files = config_files(home, 'shortcuts.vdf') if account_id is None else [
        steam_root(home)/'userdata'/str(account_id)/'config/shortcuts.vdf']
    for file in files:
        try:
            values = binary_vdf(file.read_bytes()).get('shortcuts')
            if not isinstance(values, dict):
                raise ValueError('Missing shortcut list')
            for item in values.values():
                if not isinstance(item, dict) or not all(isinstance(item.get(key, ''), str)
                        for key in ('appname', 'exe', 'startdir', 'launchoptions')):
                    if strict:
                        raise ValueError('Invalid shortcut entry')
                    continue
                name = item.get('appname', ''); exe = item.get('exe', '').strip()
                start = item.get('startdir', '').strip('" ')
                try:
                    root, problem = shortcut_root(exe, start)
                except OSError:
                    continue  # An unreadable or overlong path cannot be a target.
                if not name or not root.is_absolute() or not root.is_dir():
                    continue
                appid = str(item.get('appid') or (zlib.crc32((exe+name).encode()) | 0x80000000))
                if re.fullmatch(r'[1-9][0-9]{0,9}', appid) and int(appid) <= 0xffffffff and appid not in found:
                    found[appid] = dict(appid=appid, name=name, path=str(root.resolve()), build='',
                                        source='shortcut', shortcut_launch=item.get('launchoptions',''))
                    if problem:
                        found[appid]['exe_problem'] = problem
        except FileNotFoundError:
            continue
        except (OSError, ValueError, KeyError, struct.error) as exc:
            if strict:
                raise ValueError('시작 옵션 작업 정보를 확인하지 못했습니다.') from exc
    return list(found.values())


def launch_options(home, appid, account_id=None):
    """Never infer the active user from a file timestamp or another account."""
    if not re.fullmatch(r'[1-9][0-9]{0,9}', str(account_id)) or int(account_id) > 0xffffffff:
        return None
    if not re.fullmatch(r'[1-9][0-9]{0,9}', str(appid)):
        return None
    if int(appid) >= 0x80000000:
        for game in shortcuts(home, account_id):
            if game['appid'] == str(appid):
                return game['shortcut_launch']
        return None
    file = steam_root(home)/'userdata'/str(account_id)/'config/localconfig.vdf'
    try:
        node = text_vdf(file.read_text(encoding='utf8'), strict=True)
        for key in ('userlocalconfigstore','software','valve','steam','apps',str(appid)):
            node = node[key]
        value = node.get('launchoptions', None)
        return value if isinstance(value, str) else None
    except (OSError, AttributeError, ValueError, KeyError, TypeError):
        return None
