"""Catalog, constrained downloads and journaled, reversible file installation."""
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import ssl
from functools import lru_cache
import subprocess
import threading
import uuid
import unicodedata
import urllib.parse
import urllib.request

from .steamdata import valid_owner

SOURCE = 'https://steamdeckbase.org/optimization'
RECIPES_URL = 'https://raw.githubusercontent.com/sunim87/decky-proton-fsr/main/eclipse_mod/recipes.json'
FILE_HOST = 'file.steamdeckbase.org'
LIMIT = 16 * 1024**3
BLOCKED_SLUGS = {
    'need-for-speed-heat': '설치 보류 · 배포본에서 보안 경고가 발생했습니다. 기존 설치는 원상 복구할 수 있습니다.',
}
BLOCKED_HASH = 'bdae1221761ee7162c1f025579b4cc8032685359b86e2c1a8efed01b00ea1be2'
BLOCKED_APPID = '1222680'
REFRESH_VERSION = 'proton-fsr-0.1.6'
CA_BUNDLES = (
    '/etc/ssl/certs/ca-certificates.crt',  # SteamOS / Arch
    '/etc/ca-certificates/extracted/tls-ca-bundle.pem',
    '/etc/pki/tls/certs/ca-bundle.crt',
    '/etc/ssl/cert.pem',
)


@lru_cache(maxsize=1)
def https_context():
    """Decky's embedded Python may point OpenSSL at a nonexistent build-time CA path."""
    context = ssl.create_default_context()
    for filename in (*CA_BUNDLES, str(Path(__file__).parent/'certs/cacert.pem')):
        if Path(filename).is_file():
            try:
                context.load_verify_locations(cafile=filename)
            except (OSError, ssl.SSLError):
                continue
    return context


def game_key(name):
    # Exact title matching after punctuation/case normalization, never fuzzy matching.
    name = name.replace('™', '').replace('®', '').replace('©', '')
    return ''.join(c for c in unicodedata.normalize('NFKD', name).casefold()
                   if c.isalnum() and not unicodedata.combining(c))


def is_steam_tool(name, root):
    """Exclude compatibility runtimes without hiding games that contain 'Proton'."""
    name = name.strip()
    patterns = (
        r'Proton(?:\s*-?\s*(?:Experimental|Hotfix|Next|Bleeding Edge|EasyAntiCheat Runtime|BattlEye Runtime|\d+(?:\.\d+)*(?:-\d+)?)(?:\s+\([^)]*\))?)?',
        r'(?:GE-Proton|Proton-GE)[\s\d.\-]+(?:\([^)]*\))?',
        r'ProtonPlus|ProtonUp-Qt|Protontricks|Winetricks|SteamTinkerLaunch',
        r'Steam Linux Runtime(?:\s+.*)?',
        r'Steam Runtime(?:\s+\d+(?:\.\d+)*(?:\s+\([^)]*\))?)?',
        r'Steamworks (?:Common Redistributables|Shared)',
        r'Steam (?:Common Redistributables|Redistributables)',
    )
    return any(re.fullmatch(pattern, name, re.I) for pattern in patterns) or (Path(root)/'compatibilitytool.vdf').is_file()


def match_variants(game, items):
    """All matching releases. A title match must never override another Steam AppID."""
    items = [i for i in items if i.get('type', 'ready') in ('ready', 'other', 'third_party')]
    shortcut = game.get('source') == 'shortcut'
    matches = [] if shortcut else [i for i in items if i.get('appid') == game['appid']]
    keys = {game_key(game['name'])}
    if game.get('path'):
        keys.add(game_key(Path(game['path']).name))
    keys.discard('')
    if not matches:
        matches = [i for i in items if (shortcut or not i.get('appid') and not i.get('shortcut_only')) and
                   keys.intersection((game_key(i['title']), game_key(i['slug'])))]
        if len({i.get('appid') for i in matches if i.get('appid')}) > 1:
            return []
    superseded = {i.get('supersedes') for i in matches if i.get('supported', True)}
    return sorted(matches, key=lambda i: (
        game.get('build') not in i.get('builds', []),
        not i.get('supported', True), i['slug'] in superseded, i['slug']))


def match_mod(game, items):
    return next(iter(match_variants(game, items)), None)


def save(path, value):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix('.tmp')
    with tmp.open('w', encoding='utf8') as stream:
        stream.write(json.dumps(value, ensure_ascii=False, indent=2))
        # Losing power after the rename must not leave an empty install journal.
        stream.flush()
        os.fsync(stream.fileno())
    os.replace(tmp, path)


def digest(path):
    with open(path, 'rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def inside(root, rel, allow_leaf_link=False):
    p = PurePosixPath(rel.replace('\\', '/'))
    if not p.parts or p.is_absolute() or '..' in p.parts or ':' in str(p):
        raise ValueError('안전하지 않은 파일 경로: ' + rel)
    root = Path(root).resolve()
    result = root.joinpath(*p.parts)
    current = root
    for index, part in enumerate(p.parts):
        current = current / part
        if current.is_symlink() and not (allow_leaf_link and index == len(p.parts)-1):
            raise ValueError('심볼릭 링크 경로는 지원하지 않습니다: ' + rel)
    check = result.parent.resolve() if allow_leaf_link else result.resolve()
    if not check.is_relative_to(root):
        raise ValueError('게임 폴더를 벗어나는 경로입니다.')
    return result


def parse_catalog(page):
    """Read Next.js server-rendered props, without executing site JavaScript."""
    chunks = []
    payloads = re.findall(r'self\.__next_f\.push\((.*?)\)</script>', page, re.S)
    if len(payloads) != page.count('self.__next_f.push('):
        raise ValueError('배포 목록 수신이 중단되었습니다.')
    for payload in payloads:
        try:
            v = json.loads(payload)
            if len(v) > 1 and v[0] == 1 and isinstance(v[1], str):
                chunks.append(v[1])
        except (ValueError, TypeError, KeyError) as exc:
            raise ValueError('배포 목록 조각이 손상되었습니다.') from exc
    decoder = json.JSONDecoder()
    items = {}
    # Next.js may split a single JSON object anywhere, even in a key or a URL.
    stream = ''.join(chunks)
    for match in re.finditer(r'\{"id":', stream):
        obj, _ = decoder.raw_decode(stream, match.start())
        if obj.get('slug') and 'modFileUrl' in obj and obj.get('status') == 'published':
            items[obj['slug']] = {k: obj.get(k) for k in (
                'slug', 'title', 'type', 'gameVersionEn', 'modFileUrl',
                'modFileName', 'modFileSize', 'updatedAt')}
    return sorted(validate_catalog(list(items.values())), key=lambda x: x['title'].lower())


def validate_catalog(items):
    if not isinstance(items, list) or not items:
        raise ValueError('사이트의 목록 형식이 바뀌었거나 목록이 비어 있습니다.')
    seen = set()
    for item in items:
        if (not isinstance(item, dict) or not isinstance(item.get('slug'), str) or
                not item['slug'] or item['slug'] in seen or not isinstance(item.get('title'), str)
                or not item['title'] or 'modFileUrl' not in item
                or item.get('gameVersionEn') is not None and not isinstance(item['gameVersionEn'], str)
                or item['modFileUrl'] is not None and not isinstance(item['modFileUrl'], str)
                or item.get('modFileSize') is not None and type(item['modFileSize']) is not int):
            raise ValueError('배포 목록 항목이 손상되었습니다.')
        seen.add(item['slug'])
    return items


class TrustedRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        validate_url(newurl, urllib.parse.urlsplit(req.full_url).hostname)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def validate_url(url, host):
    p = urllib.parse.urlsplit(url)
    if p.scheme != 'https' or p.hostname != host or p.username or p.password or p.port not in (None, 443):
        raise ValueError('허용되지 않은 다운로드 주소입니다.')


def open_url(url, host, headers=None):
    validate_url(url, host)
    return urllib.request.build_opener(TrustedRedirect(), urllib.request.HTTPSHandler(context=https_context())).open(
        urllib.request.Request(url, headers={'User-Agent': 'Decky-Eclipse/0.2', **(headers or {})}), timeout=45)


def validate_recipes(recipes):
    """Check the repository feed before replacing the last usable recipe set."""
    def require(condition):
        if not condition:
            raise ValueError('설치 규칙 형식이 올바르지 않습니다.')

    def path(value):
        require(isinstance(value, str) and bool(value) and
                not re.search(r'[\\:\x00-\x1f*?]', value) and
                all(part not in ('', '.', '..') for part in value.split('/')))

    def paths(values):
        require(isinstance(values, list))
        for value in values:
            path(value)
        require(len({v.casefold() for v in values}) == len(values))

    require(isinstance(recipes, dict) and 0 < len(recipes) <= 1000)
    for slug, rule in recipes.items():
        require(re.fullmatch(r'[a-z0-9-]+', slug) and isinstance(rule, dict))
        appid = rule['appid']
        require(appid is None or (isinstance(appid, str) and
                                  re.fullmatch(r'[1-9][0-9]{0,9}', appid) and int(appid) <= 0xffffffff))
        require(rule.get('approved_type', 'ready') in ('ready', 'other'))
        require(isinstance(rule['version'], str))
        require(isinstance(rule['builds'], list) and
                all(isinstance(b, str) and re.fullmatch(r'[1-9][0-9]{0,19}', b) for b in rule['builds']))
        require(isinstance(rule.get('notes', []), list) and
                all(isinstance(note, str) for note in rule.get('notes', [])))
        if 'supersedes' in rule:
            replaced = rule['supersedes']
            require(replaced != slug and replaced in recipes and recipes[replaced]['appid'] == appid)
        # Each download is consumed by moving its hash-named ready file.
        hashes = set()
        for asset in [rule] + rule.get('extras', []):
            validate_url(asset['url'], FILE_HOST)
            require(asset.get('scope', 'game') == 'game')
            require(re.fullmatch(r'[0-9a-f]{64}', asset['sha256']))
            require(asset['sha256'] not in hashes)
            hashes.add(asset['sha256'])
            require(type(asset['size']) is int and 0 < asset['size'] <= LIMIT)
            require(type(asset['unpacked_size']) is int and 0 < asset['unpacked_size'] <= 4 * LIMIT)
            path(asset['payload'])
            paths(asset['files'])
            require(bool(asset['files']))
        for name in ('anchors', 'anchor_dirs'):
            paths(rule.get(name, []))
        for entry in rule.get('remove', []):
            if set(entry) == {'path'}:
                path(entry['path'])
            else:
                require(set(entry) == {'folder', 'glob'} and re.fullmatch(r'\*[A-Za-z0-9_.-]+\*', entry['glob']))
                path(entry['folder'])
        for entry in rule.get('prefix_copies', []):
            require(entry['source'] in rule['files'] and re.fullmatch(r'[A-Za-z0-9_.-]+\.dll', entry['path'], re.I))
        launch = rule.get('launch', {})
        require(set(launch) <= {'env', 'args'} and re.fullmatch(r'[A-Za-z0-9 +_.=\-]*', launch.get('args', '')))
        for name, value in launch.get('env', {}).items():
            # Match the launch options supported by renderLayers in the UI.
            require((name == 'SteamDeck' and value == '0') or
                    (name == 'WINEDLLOVERRIDES' and isinstance(value, str) and
                     re.fullmatch(r'[a-z0-9_.,-]+=[nb,]+(?:;[a-z0-9_.,-]+=[nb,]+)*', value, re.I | re.ASCII)))
    return recipes


def fetch_json(url, host, parse):
    with open_url(url, host, {'Cache-Control': 'no-cache'}) as response:
        raw = response.read(8 * 1024**2 + 1)
    if len(raw) > 8 * 1024**2:
        raise ValueError('목록 응답이 너무 큽니다.')
    return parse(raw.decode('utf8'))


def allowed_recipes(recipes):
    """Safety checks apply to bundled, cached and fresh rules, including pre-0.2.8 feeds."""
    allowed = {}
    for slug, rule in recipes.items():
        if (slug in BLOCKED_SLUGS or rule.get('appid') == BLOCKED_APPID or
                any(asset.get('sha256') == BLOCKED_HASH for asset in [rule] + rule.get('extras', []))):
            continue
        if slug == 'dying-light-the-beast' and not rule.get('anchors') and not rule.get('anchor_dirs'):
            rule = dict(rule, anchor_dirs=['ph_ft/source', 'ph_ft/work/bin/x64'])
        allowed[slug] = rule
    return allowed


class EclipseManager:
    def __init__(self, plugin, settings, runtime, home):
        self.plugin, self.settings, self.runtime, self.home = map(Path, (plugin, settings, runtime, home))
        self.settings.mkdir(parents=True, exist_ok=True)
        self.runtime.mkdir(parents=True, exist_ok=True)
        self.lock = threading.Lock()
        from .downloads import Downloads
        self.downloads = Downloads(self)
        self.progress = {'phase': 'idle', 'message': '대기 중', 'percent': 0, 'appid': None}
        try:
            self.recipes = allowed_recipes(json.loads((self.plugin / 'recipes.json').read_text(encoding='utf8')))
        except (OSError, ValueError, AttributeError, TypeError, RecursionError):
            self.recipes = {}  # A missing bundle should not block journal-based recovery.
        self.recipe_cache = self.settings / 'proton-fsr-recipes-v1.json'
        self.refresh_marker = self.settings / 'proton-fsr-refresh-version.json'
        try:
            self.refreshed = json.loads(self.refresh_marker.read_text(encoding='utf8')) == REFRESH_VERSION
        except (OSError, ValueError):
            self.refreshed = False
        # An older plugin's cache may point at withdrawn archives. Start with the
        # new bundle and refresh once before relying on persisted data again.
        self.use_catalog_cache = self.refreshed
        if self.refreshed:
            try:
                self.recipes = allowed_recipes(validate_recipes(json.loads(self.recipe_cache.read_text(encoding='utf8'))))
            except (OSError, ValueError, TypeError, KeyError, AttributeError, RecursionError):
                self.refreshed = False

    def status(self):
        transfer = getattr(self, "transfer", None)
        if transfer is not None:
            with transfer.lock:
                if not transfer.closed and self.progress.get("token") == transfer.token:
                    transfer.report()
        progress = dict(self.progress)
        marker = getattr(self, "install_marker", None)
        if marker and progress.get("phase") == "download" and marker.get("appid") == progress.get("appid"):
            progress["slug"] = marker.get("slug")
        return progress

    def update(self, phase, message, percent=None, appid=None, owner=None):
        progress = dict(phase=phase, message=message,
                        owner=self.progress.get("owner") if owner is None else owner,
                        percent=max(0, min(100, percent if percent is not None else self.progress['percent'])),
                        appid=appid if appid is not None else self.progress.get('appid'))
        # A repeated error can have exactly the same message and percentage.
        # Publish the event and its identifier together for polling clients.
        if phase in ('error', 'cancelled'):
            progress['failure_event'] = uuid.uuid4().hex
        self.progress = progress

    def copy_progress(self, source, target, phase, message, start, end, completed, total):
        """Report byte progress, including during a single large executable copy."""
        with open(source, 'rb') as src, open(target, 'wb') as dst:
            while chunk := src.read(1024 * 1024):
                dst.write(chunk)
                completed += len(chunk)
                self.update(phase, message, start + (end - start) * completed / max(total, 1))
            # A backup must be on disk before the original is replaced.
            dst.flush()
            os.fsync(dst.fileno())
        shutil.copystat(source, target)
        return completed

    def catalog(self, refresh=False):
        cache = self.settings / 'proton-fsr-catalog-v2.json'
        errors = []
        if refresh:
            if self.lock.acquire(blocking=False):
                try:
                    try:
                        recipes = fetch_json(RECIPES_URL, 'raw.githubusercontent.com',
                                             lambda raw: validate_recipes(json.loads(raw)))
                        recipes = allowed_recipes(recipes)
                        self.downloads.remember_before_refresh()
                        save(self.recipe_cache, recipes)
                        self.recipes = recipes
                    except Exception:
                        errors.append('저장된 설치 규칙을 사용합니다.')
                    try:
                        items = validate_catalog(fetch_json(SOURCE, 'steamdeckbase.org', parse_catalog))
                        save(cache, items)
                        self.use_catalog_cache = True
                    except Exception:
                        errors.append('저장된 배포 목록을 사용합니다.')
                    if not errors:
                        try:
                            save(self.refresh_marker, REFRESH_VERSION)
                            self.refreshed = True
                        except OSError:
                            errors.append('갱신 기록을 저장하지 못했습니다.')
                finally:
                    self.lock.release()
            else:
                errors.append('설치 또는 복구가 끝난 뒤 다시 시도하세요.')
        items = None
        if self.use_catalog_cache:
            try:
                items = validate_catalog(json.loads(cache.read_text(encoding='utf8')))
            except (OSError, ValueError, RecursionError):
                errors.append('배포 목록 캐시를 읽을 수 없어 동봉 목록을 사용합니다.')
                self.refreshed = False
        if items is None:
            try:
                items = validate_catalog(json.loads((self.plugin / 'catalog.json').read_text(encoding='utf8')))
            except (OSError, ValueError, RecursionError):
                errors.append('배포 목록을 읽을 수 없습니다. 설치 기록을 이용한 복구만 가능합니다.')
                items = []
        for item in items:
            recipe = self.recipes.get(item['slug'])
            item['blocked_reason'] = BLOCKED_SLUGS.get(item['slug'])
            item_type = item.get('type', 'ready')
            if item_type == 'third_party':
                item_type = 'other'
                item['type'] = item_type
            item['approved_type'] = bool(recipe and item_type == recipe.get('approved_type', 'ready'))
            item['supported'] = bool(not item['blocked_reason'] and recipe and recipe['url'] == item['modFileUrl'] and item['approved_type']
                                     and (item.get('modFileSize') is None or recipe.get('size') == item['modFileSize']))
            item['appid'] = BLOCKED_APPID if item['blocked_reason'] else recipe['appid'] if recipe else None
            item['shortcut_only'] = bool(recipe and not recipe['appid'])
            item['builds'] = recipe.get('builds', []) if recipe else []
            item['supersedes'] = recipe.get('supersedes') if recipe else None
            item['page'] = SOURCE + '/' + item['slug']
        return {'items': items, 'error': ' '.join(errors) or None, 'cached': not refresh or bool(errors),
                'needs_refresh': not self.refreshed}

    @staticmethod
    def steam_games(home):
        """Find installed games, following Steam's choice between several copies.

        If the choice is not clear, the game stays in the result with all its
        ``copies``, so that its App ID is not taken for a shortcut. Only the
        copy named in an installation record may then be restored.
        """
        from .steamdata import libraries as steam_libraries, text_vdf
        libraries, assigned = steam_libraries(home)
        copies = {}
        for lib in sorted(libraries):
            try:
                manifests = list((lib / 'steamapps').glob('appmanifest_*.acf'))
            except OSError:
                continue
            for manifest in manifests:
                try:
                    # Nested UserConfig/depots must never override AppState.
                    manifest_data = text_vdf(manifest.read_text(encoding="utf-8-sig"), strict=True)
                    data = manifest_data.get("appstate", manifest_data)
                    if not isinstance(data, dict) or not all(
                            isinstance(data.get(k), str) and data[k].strip()
                            for k in ("appid", "installdir", "name", "buildid")):
                        continue
                    appid = data['appid']
                    if not appid.isdigit() or manifest.stem != 'appmanifest_' + appid:
                        continue
                    root = inside(lib / 'steamapps/common', data['installdir'])
                    if root.is_dir() and not is_steam_tool(data['name'], root):
                        copies.setdefault(appid, {})[lib] = dict(
                            appid=appid, name=data['name'], build=data['buildid'],
                            path=str(root), source='steam')
                except (OSError, ValueError, RuntimeError):
                    continue  # One broken manifest or unavailable external library.
        games = {}
        for appid, found in copies.items():
            owners = assigned.get(appid, set())
            usable = [lib for lib in found if not owners or lib in owners]
            if len(usable) == 1 and len(owners) <= 1:
                games[appid] = found[usable[0]]
            else:
                rows = list(found.values())
                games[appid] = dict(rows[0], copies=rows)
        return games

    def _installed_games(self, owner=None, *, strict_shortcuts=False):
        from .steamdata import shortcuts
        games = self.steam_games(self.home)
        if not valid_owner(owner):
            return games.values()
        try:
            for game in shortcuts(self.home, owner, strict=strict_shortcuts):
                appid = game['appid']
                if appid.isdigit() and appid not in games and not is_steam_tool(game['name'], game['path']):
                    entry = dict(game, shortcut_root=game['path'])
                    entry.pop("shortcut_launch", None)
                    games[appid] = entry
        except (OSError, ValueError, AttributeError, TypeError):
            if strict_shortcuts:
                raise
        return games.values()

    def _other_shortcuts(self, owner):
        # Only shared archives and ownerless legacy journals need cross-account checks.
        # Never merge these with the current profile's games by App ID.
        from .steamdata import steam_root, shortcuts
        try:
            profiles = list((steam_root(self.home)/'userdata').iterdir())
        except FileNotFoundError:
            return
        except OSError as exc:
            raise ValueError('시작 옵션 작업 정보를 확인하지 못했습니다.') from exc
        for profile in profiles:
            if profile.name != str(owner):
                yield from shortcuts(self.home, profile.name, strict=True)

    def other_shortcut_releases(self, owner=None):
        items = None
        for game in self._other_shortcuts(owner):
            if items is None:
                items = self.catalog()['items']
            for mod in match_variants(game, items):
                yield mod['slug']

    def ambiguous_shortcut(self, state, owner):
        return any(game['appid'] == str(state['appid']) and
                   self._shortcut_path(dict(shortcut_root=game['path']), None, state)
                   for game in self._other_shortcuts(owner))

    def _shortcut_path(self, game, recipe, state):
        candidate = Path(game['shortcut_root'])
        possible = [p for p in [candidate, *list(candidate.parents)[:4]]
                    if p != p.parent and p != self.home]
        if state:
            # Restore to the recorded root only when it still belongs to the
            # same shortcut. Older journals have no raw shortcut_root.
            if state.get('shortcut_root', str(candidate)) != str(candidate):
                return None
            return next((str(p) for p in possible if str(p) == state.get('root')), None)
        if recipe:
            for path in possible:
                try:
                    if (all(inside(path, a).is_file() for a in recipe.get('anchors', []))
                            and all(inside(path, a).is_dir() for a in recipe.get('anchor_dirs', []))):
                        return str(path)
                except (OSError, ValueError, RuntimeError):
                    continue
        return str(candidate)

    def _describe(self, game, mod, state, installed, broken):
        game = dict(game)
        recipe = self.recipes.get(mod['slug']) if mod else None
        if game.get('source') == 'shortcut':
            game['path'] = self._shortcut_path(game, recipe, state)
        mismatch = bool(recipe and recipe.get('builds') and game['source'] != 'shortcut'
                        and game['build'] not in recipe['builds'])
        blocked = mod.get('blocked_reason') if mod else None
        if game['appid'] == BLOCKED_APPID or state.get('slug') in BLOCKED_SLUGS:
            blocked = BLOCKED_SLUGS['need-for-speed-heat']
        unclear, exe_problem = game.pop('copies', None), game.pop('exe_problem', None)
        if broken:
            blocked = '설치 기록을 읽을 수 없습니다. 백업을 보존했습니다.'
        elif unclear:
            blocked = 'Steam이 사용하는 게임 폴더를 하나로 정할 수 없습니다. 저장 장치 연결과 중복 설치를 확인한 뒤 새로고침하세요.'
        elif exe_problem == 'unclear':
            blocked = '바로가기의 실행 파일 경로를 확인할 수 없습니다. Steam에서 실행 파일을 다시 지정한 뒤 새로고침하세요.'
        elif exe_problem:
            blocked = '바로가기의 실행 파일이 없습니다. Steam에서 바로가기 경로를 확인한 뒤 새로고침하세요.'
        can_install = bool(mod and mod['supported'] and recipe and not blocked)
        pending = None
        if blocked:
            reason = blocked
        elif not mod:
            reason = '배포 목록에서 이 게임의 ECLIPSE 모드를 찾지 못했습니다.'
        elif not (mod.get('modFileUrl') or '').strip():
            pending = 'link'
            reason = '배포 사이트에 다운로드 링크가 아직 없습니다.'
        elif not can_install:
            pending = 'rules'
            reason = '이 배포본에 맞는 설치 규칙이 아직 없습니다. 나중에 배포 목록을 새로고침하세요.'
        elif mismatch:
            reason = '설치된 빌드와 지원 빌드가 다릅니다. 지원 빌드: ' + ', '.join(recipe['builds'])
        else:
            reason = '자동 다운로드 및 설치를 지원합니다.'
        # A new release may reuse a slug while the rules still describe the old file.
        if pending and not installed:
            recipe = None
            mismatch = False
        notes = list(recipe.get('notes', [])) if recipe else []
        if recipe and recipe.get('builds'):
            listed = re.findall(r'\bbuild\s*[-: ]+\s*(\d+)', mod.get('gameVersionEn') or '', re.I)
            if listed and not set(listed).intersection(recipe['builds']):
                notes.append('사이트 설명의 빌드와 다릅니다. 검증한 압축 파일의 지원 빌드를 표시합니다.')
        game.update(installed=installed,
                    journal_revision=hashlib.sha256(json.dumps(state, sort_keys=True).encode()).hexdigest() if installed else None,
                    restore_pending=state.get("phase") == "restore_launch_pending",
                    launch_spec=(recipe or {}).get("launch"),
                    launch_required=bool(recipe and recipe.get('launch')),
                    launch_pending=(state.get('phase') == 'restore_launch_pending' or
                                    state.get('phase') == 'install_launch_pending' and not blocked),
                    notes=notes, blocked_reason=blocked,
                    download_size=sum(a.get('size',0) for a in ([recipe]+recipe.get('extras',[]))) if recipe else 0,
                    mod_available=bool(mod and not blocked), build_mismatch=mismatch,
                    mod_slug=mod['slug'] if mod else None, mod_title=mod['title'] if mod else None,
                    mod_version=(recipe or {}).get('version') or (mod or {}).get('gameVersionEn'),
                    can_install=can_install, verification_pending=bool(pending), pending_reason=pending,
                    support_reason=reason)
        return game

    def games(self, owner=None, *, strict_shortcuts=False):
        items = self.catalog()['items']
        result = []
        for game in self._installed_games(owner, strict_shortcuts=strict_shortcuts):
            journal = self.journal(game['appid'])
            state, installed, broken = {}, False, False
            try:
                if journal.exists():
                    installed = True
                    state = json.loads(journal.read_text(encoding='utf8'))
                    if (not isinstance(state, dict) or not isinstance(state.get('root'), str)
                            or not isinstance(state.get('slug', ''), str)):
                        raise ValueError('Invalid journal')
            except (OSError, ValueError, RecursionError):
                state, broken = {}, True
            # The backup slot is shared by ID. Never attach another profile's
            # journal to this shortcut, even if both point at the same folder.
            other = state.get("launch_owner")
            conflict = other is not None and (not valid_owner(other) or not valid_owner(owner) or owner != other)
            moved = "shortcut_root" in state and state["shortcut_root"] != game.get("shortcut_root")
            if state and game.get('shortcut_root') and self._shortcut_path(game, None, state) is None:
                moved = True
            if conflict or moved:
                state, installed = {}, False
            for copy in game.get('copies', []):
                if copy['path'] == state.get('root'):
                    game = dict(copy, copies=game['copies'])
            matches = match_variants(game, items)
            if state.get('slug'):
                matches.sort(key=lambda item: item['slug'] != state['slug'])
            variants = [self._describe(game, m, state, installed, broken) for m in matches or [None]]
            if conflict or moved:
                reason = ('이클립스를 설치한 Steam 계정에서 복구하세요.' if conflict
                          else '게임 설치 위치가 변경되었습니다. 백업을 보존했습니다.')
                for v in variants:
                    v.update(can_install=False, mod_available=False, verification_pending=False, pending_reason=None,
                             support_reason=reason, blocked_reason=reason)
            if variants[0]['can_install']:
                for item in items:
                    if (item not in matches and not item['supported'] and not item.get('blocked_reason')
                            and not item.get('appid') and game_key(item['title']) == game_key(variants[0]['mod_title'])):
                        version = (item.get("gameVersionEn") or "").strip()
                        waiting = '설치 규칙 대기' if (item.get('modFileUrl') or '').strip() else '다운로드 링크 대기'
                        note = (f"새 배포본 {version}" if version else "새 배포본") + " · " + waiting
                        if note not in variants[0]['notes']:
                            variants[0]['notes'].append(note)
            result.append(dict(variants[0], variants=variants if len(variants) > 1 else []))
        return sorted(result, key=lambda g: (not g['mod_available'], g['name'].lower()))

    def journal(self, appid):
        if not str(appid).isdigit():
            raise ValueError('잘못된 Steam AppID입니다.')
        return self.settings / 'backups' / str(appid) / 'journal.json'

    def game(self, appid, slug=None, owner=None):
        game = next((g for g in self.games(owner) if g['appid'] == str(appid)), None)
        if not game or not game['path']:
            return None
        if slug is None or game['mod_slug'] == slug:
            return game
        return next((v for v in game['variants'] if v['mod_slug'] == slug), None)

    def stopped(self, appid, root):
        # Refuse writes while Steam reports the app running or Wine is executing its files.
        from .diagnostics import process_ids
        markers = {key + value for value in process_ids(appid)
                   for key in (b"SteamAppId=", b"SteamGameId=")}
        proc = Path('/proc')
        if not proc.exists():
            return
        directory = str(root).replace('\\', '/').rstrip('/')
        for pid in proc.iterdir():
            if not pid.name.isdigit():
                continue
            try:
                env = (pid / 'environ').read_bytes().split(b'\0')
                if not markers.isdisjoint(env):
                    raise ValueError('게임을 완전히 종료한 뒤 다시 시도하세요.')
            except (FileNotFoundError, PermissionError, ProcessLookupError):
                pass  # The executable path can still be visible without environment access.
            try:
                cmd = (pid / 'cmdline').read_bytes().decode(errors='replace').replace('\\', '/')
                if '.exe' in cmd.lower() and (directory + '/' in cmd or directory + '\0' in cmd):
                    raise ValueError('게임을 완전히 종료한 뒤 다시 시도하세요.')
            except (FileNotFoundError, PermissionError, ProcessLookupError):
                pass

    def download(self, recipe, target):
        if recipe.get('sha256') == BLOCKED_HASH:
            raise ValueError(BLOCKED_SLUGS['need-for-speed-heat'])
        from .transfer import Transfer
        transfer = Transfer(self, recipe, target, lambda headers: open_url(recipe["url"], FILE_HOST, headers), LIMIT, digest)
        ready = self.runtime / (transfer.hash + ".ready")
        if ready.is_file() and not ready.is_symlink() and ready.stat().st_nlink == 1:
            if ready.stat().st_size == transfer.size and digest(ready) == transfer.hash:
                if Path(target) != ready:
                    os.replace(ready, target)
                    self.downloads.forget_label(ready)
                return
            ready.unlink()
            self.downloads.forget_label(ready)
        if not hasattr(self, "marker"):
            self.downloads.permit_network()
        marker = getattr(self, "marker", self.runtime / "active-download.json")
        self.transfer = transfer
        try:
            if (recipe.get("appid") or hasattr(self, "install_marker")) and transfer.size and not hasattr(self, "marker"):
                save(marker, getattr(self, "install_marker", {"hash":transfer.hash}))
            transfer.run()
        finally:
            self.transfer = None
            if not hasattr(self, "marker"):
                marker.unlink(missing_ok=True)

    def download_control(self, token, action, owner=None):
        current = getattr(self, "transfer", None)
        if self.progress.get("owner") is not None and self.progress["owner"] != owner:
            return False
        if not current or not current.control(token, action):
            return False
        marker = getattr(self, "marker", self.runtime / "active-download.json")
        with current.lock:
            if self.transfer is current and not current.closed:
                if current.paused or current.cancel:
                    marker.unlink(missing_ok=True)
                elif hasattr(self, "marker_data"):
                    save(marker, self.marker_data)
                elif current.recipe.get("appid") or hasattr(self, "install_marker"):
                    save(marker, getattr(self, "install_marker", {"hash": current.hash}))
        return True

    def extract(self, archive, dest):
        self.update('extract', '압축 해제 중', getattr(self,'extract_percent',68))
        tool = self.extractor()
        if not tool:
            raise ValueError('RAR 압축 해제용 7zz 또는 7z가 필요합니다. README의 설치 안내를 확인하세요.')
        # Exact archive hash is pinned in a local recipe before invoking the extractor.
        include = dest.parent / ('include-' + dest.name + '.txt')
        include.write_text('\n'.join(getattr(self, 'extraction_files', [])), encoding='utf8')
        subprocess.run([tool, 'x', '-y', '-bd', '-spd', '-i@'+str(include), '-o' + str(dest), str(archive)],
                       check=True, capture_output=True, timeout=3600)
        total = 0
        for f in dest.rglob('*'):
            if f.is_symlink():
                raise ValueError('압축 파일에 심볼릭 링크가 있습니다.')
            if f.is_file():
                total += f.stat().st_size
        if total > 4 * LIMIT:
            raise ValueError('압축 해제 크기 제한을 초과했습니다.')

    def extractor(self):
        bundled = self.plugin / 'bin/7zzs'
        if sys_platform_linux() and bundled.is_file():
            if not os.access(bundled, os.X_OK):
                bundled.chmod(0o755)
            return str(bundled)
        return shutil.which('7zz') or shutil.which('7z')

    def apply(self, slug, appid, launch_before=None, allow_build_mismatch=False, owner=None, expected_build=None, expected_path=None):
        if slug in BLOCKED_SLUGS or str(appid) == BLOCKED_APPID:
            return {'ok': False, 'error': BLOCKED_SLUGS['need-for-speed-heat']}
        if not self.lock.acquire(blocking=False):
            return {'ok': False, 'error': '다른 작업이 진행 중입니다.'}
        try:
            from .operations import apply
            if not self.downloads.reserve(appid, slug):
                return {"ok": False, "error": "같은 파일을 받고 있거나 다운로드 3개가 진행 중입니다. 완료 후 다시 시도하세요."}
            try:
                recipe = self.recipes.get(slug)
                if recipe:
                    self.install_marker = dict(hash=recipe["sha256"], slug=slug, appid=str(appid), owner=owner)
                return apply(self, slug, str(appid), launch_before, allow_build_mismatch, owner, expected_build, expected_path)
            finally:
                self.__dict__.pop("install_marker", None)
                self.downloads.release()
        finally:
            self.lock.release()

    def _restore(self, appid, owner=None, revision=None):
        from .operations import restore
        return restore(self, str(appid), owner=owner, revision=revision)

    def restore(self, appid, owner=None, revision=None):
        if not self.lock.acquire(blocking=False):
            return {'ok': False, 'error': '다른 작업이 진행 중입니다.'}
        try:
            return self._restore(str(appid), owner, revision)
        except Exception as exc:
            self.update('error', str(exc))
            return {'ok': False, 'error': str(exc)}
        finally:
            self.lock.release()

    def launch_task(self, appid=None, owner=None):
        from .operations import pending_launch
        return pending_launch(self, appid, owner)

    def pending_launch_games(self, owner):
        from .operations import pending_launch_games
        return pending_launch_games(self, owner)

    def finish_launch(self, appid, task_id=None, phase=None, owner=None):
        from .operations import finish_launch
        with self.lock:
            return finish_launch(self, str(appid), task_id, phase, owner)

    def fail_launch(self, message, owner=None):
        if owner != self.progress.get("owner"):
            return {"ok": False}
        self.update('error', message)
        return {'ok': False, 'error': message}

    def read_launch_options(self, appid, account_id=None):
        from .steamdata import launch_options
        return launch_options(self.home, str(appid), account_id)


def sys_platform_linux():
    import sys
    return sys.platform == 'linux'
