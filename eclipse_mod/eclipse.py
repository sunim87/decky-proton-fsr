"""Catalog, constrained downloads and journaled, reversible file installation."""
import hashlib
import json
import logging
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import ssl
import stat
from contextlib import suppress
from functools import lru_cache
import subprocess
import threading
import time
import uuid
import unicodedata
import urllib.parse
import urllib.request

from .steamdata import valid_owner

log = logging.getLogger(__name__)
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


def sync_directory(folder):
    """A rename only survives a power loss once its folder is on disk."""
    if os.name == 'nt':
        return
    try:
        fd = os.open(folder, os.O_RDONLY | os.O_DIRECTORY)
    except OSError:
        return
    try:
        os.fsync(fd)
    except OSError:
        pass  # Some mounted filesystems do not support it.
    finally:
        os.close(fd)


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
    sync_directory(path.parent)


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
            item = {k: obj.get(k) for k in (
                'slug', 'title', 'gameVersionEn', 'modFileUrl',
                'modFileName', 'modFileSize', 'updatedAt')}
            if 'type' in obj:  # Not stated differs from stated wrongly.
                item['type'] = obj['type']
            # The page may repeat an object. Two different ones leave no way to choose.
            if not isinstance(item['slug'], str) or items.setdefault(item['slug'], item) != item:
                raise ValueError('배포 목록 항목이 손상되었습니다.')
    return sorted(validate_catalog(list(items.values())), key=lambda x: x['title'].lower())


def validate_catalog(items):
    if not isinstance(items, list) or not items:
        raise ValueError('사이트의 목록 형식이 바뀌었거나 목록이 비어 있습니다.')

    def text(value, limit):
        return isinstance(value, str) and len(value) <= limit and not re.search(r'[\x00-\x1f\x7f\ud800-\udfff]', value)

    def usable(item):
        if not isinstance(item, dict) or 'modFileUrl' not in item:
            return False
        url, name, size, version = (item.get(k) for k in ('modFileUrl', 'modFileName', 'modFileSize', 'gameVersionEn'))
        # The slug becomes part of a page address and the type decides what is installable.
        return (text(item.get('slug'), 200) and re.fullmatch(r'[a-z0-9-]+', item['slug'])
                and text(item.get('title'), 300) and item['title'].strip()
                and text(item.get('type', 'ready'), 40) and re.fullmatch(r'[a-z0-9_-]+', item.get('type', 'ready'))
                and (version is None or isinstance(version, str) and len(version) <= 2000)
                and (url is None or text(url, 2048) and (not url.strip() or re.match(r'https://[^/@\s]+/', url)))
                and (name is None or text(name, 500) and not re.search(r'[\\/]', name) and name not in ('.', '..'))
                and (size is None or type(size) is int and 0 <= size <= LIMIT))

    seen = set()
    for item in items:
        if not usable(item) or item['slug'] in seen:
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


RULE_FIELDS = {'appid', 'version', 'builds', 'notes', 'supersedes', 'approved_type', 'extras',
               'anchors', 'anchor_dirs', 'remove', 'prefix_copies', 'launch'}
ASSET_FIELDS = {'url', 'sha256', 'size', 'unpacked_size', 'payload', 'files', 'scope'}
MAX_FILES = 20000


def validate_recipes(recipes):
    """Check the repository feed before replacing the last usable recipe set.

    Every defect is reported as a ValueError, including a missing field or one
    of the wrong type. Nothing that passes may fail later for a reason that
    could have been seen here, e.g. two files with the same destination.
    """
    def require(condition):
        if not condition:
            raise ValueError('설치 규칙 형식이 올바르지 않습니다.')

    def text(value, limit, pattern=None, flags=0):
        require(isinstance(value, str) and 0 < len(value) <= limit and
                not re.search(r'[\x00-\x1f\x7f\ud800-\udfff]', value) and
                (pattern is None or re.fullmatch(pattern, value, flags)))

    def path(value):
        # Names reach Windows programs and a line-based list for the extractor.
        text(value, 1024)
        require(not re.search(r'[\\:*?"<>|]', value) and
                all(part not in ('', '.', '..') and part == part.strip() and not part.endswith('.')
                    for part in value.split('/')))

    def items(container, name, limit):
        values = container.get(name, [])
        require(isinstance(values, list) and len(values) <= limit)
        return values

    def paths(values):
        for value in values:
            path(value)
        require(len({v.casefold() for v in values}) == len(values))

    require(isinstance(recipes, dict) and 0 < len(recipes) <= 1000)
    for slug, rule in recipes.items():
        text(slug, 200, r'[a-z0-9-]+')
        require(isinstance(rule, dict))
        require(rule.keys() >= {'appid', 'version', 'builds'})
    for slug, rule in recipes.items():
        appid = rule['appid']
        if appid is not None:
            text(appid, 10, r'[1-9][0-9]{0,9}', re.ASCII)
            require(int(appid) <= 0xffffffff)
        require(rule.get('approved_type', 'ready') in ('ready', 'other'))
        text(rule['version'], 500)
        require(bool(rule['version'].strip()))
        builds = items(rule, 'builds', 100)
        for build in builds:
            text(build, 20, r'[1-9][0-9]{0,19}', re.ASCII)
        require(len(set(builds)) == len(builds))
        notes = items(rule, 'notes', 20)
        require(all(isinstance(note, str) and len(note) <= 2000 for note in notes))
        if 'supersedes' in rule:
            replaced = rule['supersedes']
            require(isinstance(replaced, str) and replaced != slug and replaced in recipes
                    and recipes[replaced]['appid'] == appid)
        # Each download is consumed by moving its hash-named ready file.
        hashes = set()
        # Compare destinations the way Windows programs do.
        targets = set()
        for asset in [rule, *items(rule, 'extras', 20)]:
            require(isinstance(asset, dict) and asset.keys() >= {'url', 'sha256', 'size', 'unpacked_size', 'payload', 'files'})
            text(asset['url'], 2048)
            validate_url(asset['url'], FILE_HOST)
            require(asset.get('scope', 'game') == 'game')
            text(asset['sha256'], 64, r'[0-9a-f]{64}')
            require(asset['sha256'] not in hashes)
            hashes.add(asset['sha256'])
            require(type(asset['size']) is int and 0 < asset['size'] <= LIMIT)
            require(type(asset['unpacked_size']) is int and 0 < asset['unpacked_size'] <= 4 * LIMIT)
            path(asset['payload'])
            files = items(asset, 'files', MAX_FILES)
            require(bool(files))
            paths(files)
            names = {name.casefold() for name in files}
            require(not targets & names)
            targets |= names
            require(len(targets) <= MAX_FILES)
        # A file cannot also be the folder of another file.
        require(not any(parent.as_posix() in targets for name in targets
                        for parent in PurePosixPath(name).parents))
        for name in ('anchors', 'anchor_dirs'):
            paths(items(rule, name, 100))
        removed = set()
        patterns = set()
        for entry in items(rule, 'remove', 1000):
            require(isinstance(entry, dict))
            if set(entry) == {'path'}:
                path(entry['path'])
                found = {entry['path'].casefold()}
                require(not found & targets)
            else:
                require(set(entry) == {'folder', 'glob'})
                path(entry['folder'])
                text(entry['glob'], 200, r'\*[A-Za-z0-9_.-]+\*')
                folder, part = entry['folder'].casefold(), entry['glob'].strip('*').casefold()
                found = {(folder, part)}
                require(not found & patterns)
                patterns |= found
                continue
            require(not found & removed)
            removed |= found
        # A pattern may match neither an installed file nor one that is already removed by name.
        for name in map(PurePosixPath, targets | removed):
            require(not any(name.parent.as_posix() == folder and part in name.name for folder, part in patterns))
        copies = set()
        for entry in items(rule, 'prefix_copies', 100):
            require(isinstance(entry, dict) and set(entry) == {'source', 'path'}
                    and isinstance(entry['source'], str) and entry['source'] in rule['files'])
            text(entry['path'], 200, r'[A-Za-z0-9_.-]+\.dll', re.I)
            require(entry['path'].casefold() not in copies)
            copies.add(entry['path'].casefold())
        launch = rule.get('launch', {})
        require(isinstance(launch, dict) and set(launch) <= {'env', 'args'})
        args, env = launch.get('args', ''), launch.get('env', {})
        require(isinstance(args, str) and len(args) <= 1000 and re.fullmatch(r'[A-Za-z0-9 +_.=\-]*', args))
        require(isinstance(env, dict))
        for name, value in env.items():
            # Match the launch options supported by renderLayers in the UI.
            require((name == 'SteamDeck' and value == '0') or
                    (name == 'WINEDLLOVERRIDES' and isinstance(value, str) and
                     re.fullmatch(r'[a-z0-9_.,-]+=[nb,]+(?:;[a-z0-9_.,-]+=[nb,]+)*', value, re.I | re.ASCII)))
    return recipes


def usable_recipes(recipes):
    """Keep what can be used from the bundled set instead of losing every game to one bad rule."""
    try:
        return validate_recipes(recipes)
    except ValueError:
        if not isinstance(recipes, dict):
            raise
    usable = {}
    for slug, rule in recipes.items():
        # A rule is checked together with the ones it refers to.
        group, current = {slug: rule}, rule
        while isinstance(current, dict) and isinstance(current.get('supersedes'), str):
            slug_before = current['supersedes']
            if slug_before in group or slug_before not in recipes:
                break
            current = group[slug_before] = recipes[slug_before]
        try:
            validate_recipes(group)
        except ValueError:
            log.warning('Ignored a broken bundled Eclipse rule: %r', slug)
        else:
            usable[slug] = rule
    return usable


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
        if (rule.keys() - RULE_FIELDS - ASSET_FIELDS or
                any(asset.keys() - ASSET_FIELDS for asset in rule.get('extras', []))):
            continue  # Meant for a later version. Ignoring the field could install it incompletely.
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
        self.recipes = self._bundled_recipes()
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
                recipes = allowed_recipes(validate_recipes(json.loads(self.recipe_cache.read_text(encoding='utf8'))))
                self._cached_catalog()
                self.recipes = recipes
            except (OSError, ValueError, TypeError, KeyError, AttributeError, RecursionError) as exc:
                # Rules and list only fit together. Without one of them use the bundled pair.
                log.warning('Cached Eclipse data could not be read: %s: %s', type(exc).__name__, exc)
                self.refreshed = self.use_catalog_cache = False

    def _cached_catalog(self):
        return validate_catalog(json.loads((self.settings / 'proton-fsr-catalog-v2.json').read_text(encoding='utf8')))

    def _bundled_recipes(self):
        try:
            return allowed_recipes(usable_recipes(json.loads((self.plugin / 'recipes.json').read_text(encoding='utf8'))))
        except (OSError, ValueError, AttributeError, TypeError, RecursionError) as exc:
            log.warning('Bundled Eclipse rules could not be read: %s: %s', type(exc).__name__, exc)
            return {}  # A missing bundle should not block journal-based recovery.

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

    def _refresh(self, cache):
        """Replace rules and release list together, or keep both.

        A rule only applies to the release it was written for. New rules with
        the old list would withdraw releases that can be installed right now.
        """
        errors, recipes, items = [], None, None

        def failed(stage, message, exc):
            log.warning('Eclipse refresh failed while %s: %s: %s', stage, type(exc).__name__, exc)
            errors.append(message)
        try:
            recipes = allowed_recipes(fetch_json(RECIPES_URL, 'raw.githubusercontent.com',
                                                 lambda raw: validate_recipes(json.loads(raw))))
        except Exception as exc:
            failed('reading the install rules', '저장된 설치 규칙을 사용합니다.', exc)
        try:
            items = validate_catalog(fetch_json(SOURCE, 'steamdeckbase.org', parse_catalog))
        except Exception as exc:
            failed('reading the release list', '저장된 배포 목록을 사용합니다.', exc)
        if errors:
            return errors
        rules, releases = self.recipe_cache.with_suffix('.new'), cache.with_suffix('.new')
        replacing = False
        try:
            self.downloads.remember_before_refresh()
            save(rules, recipes)
            save(releases, items)
            # Without the marker a restart uses the bundled pair, never half of this one.
            self.refresh_marker.unlink(missing_ok=True)
            replacing = True
            os.replace(rules, self.recipe_cache)
            os.replace(releases, cache)
            self.recipes = recipes
            self.use_catalog_cache = True
            replacing = False
            self.refreshed = False
            save(self.refresh_marker, REFRESH_VERSION)
            self.refreshed = True
        except Exception as exc:
            if replacing:
                # Same as after a restart.
                self.recipes = self._bundled_recipes()
                self.refreshed = self.use_catalog_cache = False
            failed('saving', '갱신 기록을 저장하지 못했습니다.', exc)
        finally:
            for path in (rules, releases):
                with suppress(OSError):
                    path.unlink(missing_ok=True)
        return errors

    def catalog(self, refresh=False):
        cache = self.settings / 'proton-fsr-catalog-v2.json'
        errors = []
        if refresh:
            if self.lock.acquire(blocking=False):
                try:
                    errors = self._refresh(cache)
                finally:
                    self.lock.release()
            else:
                errors.append('설치 또는 복구가 끝난 뒤 다시 시도하세요.')
        items = None
        if self.use_catalog_cache:
            try:
                items = self._cached_catalog()
            except (OSError, ValueError, RecursionError):
                errors.append('배포 목록 캐시를 읽을 수 없어 동봉 목록을 사용합니다.')
                # The cached rules belong to the list that was lost.
                self.recipes = self._bundled_recipes()
                self.refreshed = self.use_catalog_cache = False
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
        if recipe and not recipe.get('builds'):
            # Without a build there is nothing to compare, so no mismatch can be shown.
            notes.append('지원 빌드 정보가 없는 배포본입니다. 설치 전에 게임 버전을 직접 비교하세요.')
        elif recipe:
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
        limit = getattr(self, 'extraction_limit', None) or 4 * LIMIT
        # Exact archive hash is pinned in a local recipe before invoking the extractor.
        include = dest.parent / ('include-' + dest.name + '.txt')
        include.write_text('\n'.join(getattr(self, 'extraction_files', [])), encoding='utf8')
        selection = ['-spd', '-i@'+str(include), str(archive)]
        try:
            self._check_listing([tool, 'l', '-slt', '-sccUTF-8', *selection], limit)
            self._run_extractor([tool, 'x', '-y', '-bd', '-o' + str(dest), *selection], dest, limit)
            if extracted_bytes(dest) > limit:
                raise ValueError('압축 해제 크기 제한을 초과했습니다.')
        except BaseException:
            # Free the space now. Nothing here has reached the game folder.
            shutil.rmtree(dest, ignore_errors=True)
            raise
        finally:
            include.unlink(missing_ok=True)

    @staticmethod
    def _check_listing(command, limit):
        """Refuse links and oversized files before any of them is written.

        Only what the archive states is checked here. _run_extractor also
        watches what is really written.
        """
        listing = subprocess.run(command, check=True, stdin=subprocess.DEVNULL, capture_output=True, timeout=600)
        total = 0
        for line in listing.stdout.decode('utf8', 'replace').partition('----------')[2].splitlines():
            name, separator, value = line.partition(' = ')
            if not separator or not value.strip():
                continue
            if name in ('Symbolic Link', 'Hard Link') or name in ('Attributes', 'Mode') and re.search(r'(?:^|\s)l[r-][w-]', value):
                raise ValueError('압축 파일에 심볼릭 링크가 있습니다.')
            if name == 'Size' and value.isdecimal():
                total += int(value)
        if total > limit:
            raise ValueError('압축 해제 크기 제한을 초과했습니다.')

    @staticmethod
    def _run_extractor(command, dest, limit):
        deadline = time.monotonic() + 3600
        process = subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            if sys_platform_linux():
                import resource
                # The system stops a single file at the limit, however fast it is written.
                with suppress(OSError, ValueError):
                    resource.prlimit(process.pid, resource.RLIMIT_FSIZE, (limit, limit))
            while True:
                try:
                    code = process.wait(timeout=0.1)
                    break
                except subprocess.TimeoutExpired:
                    if extracted_bytes(dest) > limit:
                        raise ValueError('압축 해제 크기 제한을 초과했습니다.') from None
                    if time.monotonic() > deadline:
                        raise
        finally:
            if process.poll() is None:
                process.kill()
                process.wait()
        if code:
            raise subprocess.CalledProcessError(code, command)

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


def extracted_bytes(folder):
    """Size of the plain files below a folder that is possibly still being written."""
    total, pending = 0, [folder]
    while pending:
        try:
            with os.scandir(pending.pop()) as entries:
                for entry in entries:
                    # Windows reports neither links nor the current size in a directory entry.
                    info = os.lstat(entry.path)
                    if stat.S_ISDIR(info.st_mode):
                        pending.append(entry.path)
                    elif not stat.S_ISREG(info.st_mode) or info.st_nlink > 1:
                        raise ValueError('압축 파일에 심볼릭 링크가 있습니다.')
                    else:
                        total += info.st_size
        except FileNotFoundError:
            continue  # The extractor may still rename its files.
    return total


def sys_platform_linux():
    import sys
    return sys.platform == 'linux'
