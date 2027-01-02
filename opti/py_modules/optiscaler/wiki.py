"""Look up install settings in the OptiScaler wiki compatibility list.

The wiki is a git-backed set of pages served as raw text, so we parse the
markdown table in Compatibility-List.md and, when a game has its own entry, the
AsciiDoc detail page that names the exact proxy filename to install as.
"""

import difflib
import hashlib
import json
import os
import re
import socket
import ssl
import threading
import time
import tempfile
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from functools import lru_cache
from pathlib import Path

from .constants import (
    COMPAT_CACHE_TTL,
    COMPAT_LIST_PAGE,
    DEFAULT_PROXY,
    PROXY_FILENAMES,
    WIKI_HTML_BASE,
    WIKI_RAW_BASE,
)

USER_AGENT = "decky-optiscaler/0.1 (+https://github.com/SteamDeckHomebrew)"

# How long to leave a detail page alone after it fails to download. Long enough
# that a wiki which is simply unreachable is asked once rather than on every
# question, short enough that coming back onto a network is noticed.
PAGE_RETRY_AFTER = 300
PARSER_VERSION = 5

NOISE_WORDS = {
    "the", "a", "an", "of", "and",
    "goty", "definitive", "remastered", "edition", "complete", "deluxe",
    "ultimate", "directors", "director", "cut", "enhanced", "hd", "remake",
}

ROW_RE = re.compile(r"^\|(.+)\|\s*$")
# `[Game name](Wiki-Page)`. The target has to allow one level of nested
# parentheses, because wiki page names carry them: "[Resident Evil 2
# (2019)](Resident-Evil-2-(2019))". A target of `[^)]+` stops at the *inner*
# closing bracket and yields the page "Resident-Evil-2-(2019", which the wiki
# does not serve — so the detail page for every parenthesised title silently
# never downloaded, and those are exactly the Resident Evil entries whose
# settings and REFramework instructions live on the page rather than in the
# notes column.
LINK_RE = re.compile(r"\[([^\]]+)\]\(((?:[^()]|\([^()]*\))+)\)")
# `dxgi.dll` / `OptiScaler.asi` in backticks, optionally quoted
FILENAME_RE = re.compile(
    r"`?\b(" + "|".join(re.escape(f).replace(r"\.", r"\.") for f in PROXY_FILENAMES) + r")\b`?",
    re.IGNORECASE,
)
PROXY_LOOKUP = {f.lower(): f for f in PROXY_FILENAMES}


# SteamOS images do not always expose a CA bundle where Python looks for one,
# and the Decky plugin runs with a trimmed environment, so the default context
# can fail with CERTIFICATE_VERIFY_FAILED even though the network is fine. Try
# every bundle we can find before giving up.
SYSTEM_CA_BUNDLES = (
    "/etc/ssl/certs/ca-certificates.crt",   # SteamOS / Arch / Debian
    "/etc/pki/tls/certs/ca-bundle.crt",     # Fedora / RHEL
    "/etc/ssl/ca-bundle.pem",               # openSUSE
    "/etc/ssl/cert.pem",                    # macOS / BSD
)

_ssl_context = None
_ssl_context_kind = None


def _candidate_contexts():
    """SSL contexts to try, most trustworthy first.

    Building a context can itself fail when the trust store is missing or
    unreadable, so every candidate is constructed defensively - one that cannot
    be built must not take the remaining fallbacks down with it.
    """
    try:
        yield "default", ssl.create_default_context()
    except Exception:
        pass

    try:
        import certifi
    except ImportError:
        pass
    else:
        try:
            yield "certifi", ssl.create_default_context(cafile=certifi.where())
        except Exception:
            pass

    for bundle in SYSTEM_CA_BUNDLES:
        if Path(bundle).is_file():
            try:
                yield f"system:{bundle}", ssl.create_default_context(cafile=bundle)
            except Exception:
                continue

    # Legacy callers may allow a fallback. Wiki refreshes use require_verified
    # because downloaded values can change installation instructions.
    #
    # Built without loading a trust store, and guarded like every other
    # candidate: `create_default_context` reads the system store, so on the one
    # machine where that is what is broken, the fallback meant to survive it
    # was the one construction that could throw the whole chain away.
    try:
        unverified = ssl._create_unverified_context()
    except Exception:
        return
    yield "unverified", unverified


def ssl_context_kind():
    """Which CA source the last successful fetch used, for diagnostics."""
    return _ssl_context_kind


def _is_tls_error(exc):
    """True when a request failed at the TLS layer rather than the network.

    urllib raises URLError with the SSLError as its .reason, so the SSLError
    never surfaces directly - checking only for ssl.SSLError silently skips
    every fallback context.
    """
    seen = set()
    while exc is not None and id(exc) not in seen:
        seen.add(id(exc))
        if isinstance(exc, ssl.SSLError):
            return True
        exc = getattr(exc, "reason", None) if isinstance(exc, urllib.error.URLError) else None
    return False


class _ipv4_only:
    """Resolve names to IPv4 for the duration of one request.

    The classic "works on my machine" network fault: a router advertises IPv6,
    the address resolves, and nothing routes. Python's urllib has no Happy
    Eyeballs, so it does not fall back the way a browser does — it sits on the
    first address until the timeout, every time, and the wiki simply never
    loads on that network while everything else on the Deck is fine.

    Requests overlap (a page, the list and a release check run on separate
    threads), so the resolver is replaced once for all of them and only the
    threads inside this block are limited. Saving and restoring it separately
    could put back another thread's replacement and leave IPv6 off for good.
    """

    _lock = threading.Lock()
    _local = threading.local()
    _active = 0
    _real = None

    def __enter__(self):
        cls = _ipv4_only
        with cls._lock:
            if not cls._active:
                real = cls._real = socket.getaddrinfo

                def resolve(host, port, family=0, *args, **kwargs):
                    if getattr(cls._local, "depth", 0):
                        family = socket.AF_INET
                    return real(host, port, family, *args, **kwargs)

                socket.getaddrinfo = resolve
            cls._active += 1
        cls._local.depth = getattr(cls._local, "depth", 0) + 1
        return self

    def __exit__(self, *exc):
        cls = _ipv4_only
        cls._local.depth -= 1
        with cls._lock:
            cls._active -= 1
            if not cls._active:
                socket.getaddrinfo, cls._real = cls._real, None
        return False


# The largest file fetched through here is a 13 MB archive.
DOWNLOAD_LIMIT = 64 * 1024 * 1024
TEXT_LIMIT = 16 * 1024 * 1024


def _open(request, timeout, context, binary=False, limit=None):
    limit = limit or (DOWNLOAD_LIMIT if binary else TEXT_LIMIT)
    with urllib.request.urlopen(request, timeout=timeout, context=context) as response:
        body = response.read(limit + 1)
    if len(body) > limit:
        raise ValueError(f"response larger than {limit} bytes")
    return body if binary else body.decode("utf-8", errors="replace")


def _is_retryable(exc):
    """True for a failure a second attempt could plausibly answer."""
    if isinstance(exc, (socket.timeout, TimeoutError)):
        return True
    if isinstance(exc, urllib.error.HTTPError):
        return False  # the server answered; asking again says the same thing
    if isinstance(exc, urllib.error.URLError):
        return isinstance(exc.reason, (socket.timeout, TimeoutError, ConnectionError, OSError))
    return isinstance(exc, (ConnectionError, OSError))


def _http_get(url, timeout=12, binary=False, require_verified=False, limit=None):
    global _ssl_context, _ssl_context_kind

    # Wiki page names contain characters such as U+2010 HYPHEN, which urllib
    # cannot put on the request line unencoded.
    url = urllib.parse.quote(url, safe=":/?#[]@!$&'()*+,;=%~")
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})

    def attempt(context):
        """One fetch, retried once over IPv4 when the network stalls.

        A TLS failure is re-raised for the caller to answer with a different
        trust store; anything else gets the IPv4 retry, because a stalled
        connection and a genuinely unreachable host look identical from here
        and only one of them is worth a second try.
        """
        try:
            return _open(request, timeout, context, binary, limit)
        except Exception as exc:
            if _is_tls_error(exc) or not _is_retryable(exc):
                raise
            with _ipv4_only():
                return _open(request, timeout, context, binary, limit)

    if _ssl_context is not None and (
        not require_verified or _ssl_context.verify_mode == ssl.CERT_REQUIRED
    ):
        try:
            return attempt(_ssl_context)
        except Exception as exc:
            if not _is_tls_error(exc):
                raise
            # The remembered context stopped verifying (image update, clock
            # skew); fall through and pick a working one again.
            _ssl_context, _ssl_context_kind = None, None

    last_error = None
    for kind, context in _candidate_contexts():
        if require_verified and context.verify_mode != ssl.CERT_REQUIRED:
            continue
        try:
            body = attempt(context)
        except Exception as exc:
            # urlopen wraps the SSLError in URLError, so catching ssl.SSLError
            # here would never fire and the fallbacks would never be reached.
            if not _is_tls_error(exc):
                raise
            last_error = exc
            continue
        # Only remember the context once it has actually completed a request.
        _ssl_context, _ssl_context_kind = context, kind
        return body

    raise last_error if last_error else urllib.error.URLError("no usable TLS context")


def download(url, dest, timeout=90, *, require_verified=True, limit=DOWNLOAD_LIMIT):
    """Fetch a binary file to `dest`, via the same transport the wiki uses.

    It lives here, in the module about the compatibility list, because the
    transport does: the IPv4 retry, the CA-bundle fallback chain and the rule
    that a server which *answered* is never retried are all lessons this plugin
    learned the hard way on real Decks, and a second downloader that had not
    learned them would fail on exactly the networks these were written for.

    Written to a temporary file and moved into place, so a download that dies
    half way through leaves no half a DLL behind for the next run to trust.

    Only a caller that compares the file with a pinned hash afterwards may pass
    ``require_verified=False``.
    """
    dest = Path(dest)
    dest.parent.mkdir(parents=True, exist_ok=True)
    body = _http_get(url, timeout=timeout, binary=True, require_verified=require_verified, limit=limit)
    if not body:
        raise ValueError(f"empty response from {url}")
    # Two downloads of the same file must not write into each other.
    handle = tempfile.NamedTemporaryFile(dir=dest.parent, prefix=dest.name + ".", suffix=".part", delete=False)
    partial = Path(handle.name)
    try:
        with handle:
            handle.write(body)
            handle.flush()
            os.fsync(handle.fileno())
        partial.replace(dest)
    finally:
        partial.unlink(missing_ok=True)
    return dest


def download_json(url, timeout=20, *, require_verified=True):
    """Fetch and parse JSON over the same transport."""
    return json.loads(_http_get(url, timeout=timeout, require_verified=require_verified))


def _write_cache(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    # Readers include concurrent background refreshes. Publish complete files only.
    handle = tempfile.NamedTemporaryFile(dir=path.parent, delete=False)
    temp = Path(handle.name)
    try:
        with handle:
            handle.write(text.encode("utf-8"))
        temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)


@lru_cache(maxsize=4096)
def _display_title(name):
    """Match gameSearch.ts before parsing editions, years and sequel numbers.

    NFKC would turn a trademark into a literal TM. Only normalize lookup
    strings here, keeping catalog labels and filesystem paths intact.
    """
    return unicodedata.normalize("NFKC", name.replace("™", "").replace("®", ""))


@lru_cache(maxsize=4096)
def _title_key(name):
    """Keep edition words when resolving titles that share a fuzzy key."""
    return re.sub(r"[\W_]+", "", _display_title(name).casefold())


# The wiki itself uses English titles. Only exact aliases choose a game
# automatically. Prefixes are useful while searching, never when installing.
GAME_ALIASES = {
    "Cyberpunk 2077": ("사이버펑크 2077", "사펑 2077"),
    "Dragon’s Dogma II": ("드래곤즈 도그마 2", "드래곤즈 도그마 II", "도그마 2", "Dragon's Dogma 2"),
    "Onimusha: Way of the Sword": ("귀무자 검의 길", "귀무자 웨이 오브 더 소드"),
    "Phantom Blade Zero": ("팬텀 블레이드 제로", "팬텀 블레이드 0", "PBZ"),
    "Stellar Blade": ("스텔라 블레이드",),
    "Red Dead Redemption": ("레드 데드 리뎀션", "레데리 1", "RDR1"),
    "Red Dead Redemption 2": ("레드 데드 리뎀션 2", "레데리 2", "RDR2"),
    "Monster Hunter Rise": ("몬스터 헌터 라이즈", "몬헌 라이즈", "MH Rise"),
    "Monster Hunter Wilds": ("몬스터 헌터 와일즈", "몬헌 와일즈", "MH Wilds"),
    "Black Myth: Wukong": ("검은 신화 오공",),
    "Horizon Zero Dawn Remastered": ("호라이즌 제로 던 리마스터", "호라이즌 제로 던 리마스터드"),
    "Horizon Zero Dawn Complete Edition": ("호라이즌 제로 던 컴플리트 에디션",),
    "Path of Exile 2": ("패스 오브 엑자일 2", "POE 2"),
    "Diablo IV": ("디아블로 IV", "디아블로 4"),
    "Diablo II: Resurrected": ("디아블로 II 레저렉션", "디아블로 2 레저렉션"),
    "The Last of Us Part I": ("더 라스트 오브 어스 파트 1", "라오어 1", "The Last of Us Part 1"),
    "The Last of Us Part II Remastered": ("더 라스트 오브 어스 파트 2 리마스터", "라오어 2 리마스터", "The Last of Us Part 2 Remastered"),
    "FINAL FANTASY VII REMAKE INTERGRADE": ("FINAL FANTASY VII REMAKE", "파이널 판타지 7 리메이크 인터그레이드"),
    "FINAL FANTASY VII REBIRTH": ("파이널 판타지 7 리버스",),
    "Elden Ring": ("엘든 링",),
    "Sekiro: Shadows Die Twice": ("세키로 섀도우 다이 트와이스", "세키로"),
    "Where Winds Meet": ("연운",),
    "Crimson Desert": ("붉은사막",),
    "Palworld": ("팰월드", "팔월드"),
    "Arknights: Endfield": ("명일방주 엔드필드",),
    "Infinity Nikki": ("인피니티 니키",),
    "Silver Palace": ("실버 팰리스",),
    "Clair Obscur: Expedition 33": ("클레르 옵스퀴르 33 원정대", "33 원정대"),
    "The Witcher 3: Wild Hunt - Remastered": ("위쳐 3 와일드 헌트", "더 위쳐 3 와일드 헌트"),
}
_ALIAS_TITLES = {_title_key(alias): game for game, aliases in GAME_ALIASES.items() for alias in aliases}

# Localized display/search only. Never feed unofficial abbreviations into
# automatic installation, directory detection or sequel recognition.
SEARCH_ALIASES = {
    **GAME_ALIASES,
    # Unity Bridge titles are search hints only, never install path rules.
    '1000xRESIST': ('천배 레지스트',),
    'Against the Storm': ('어게인스트 더 스톰',),
    'Atelier Resleriana RW': ('레스레리아나의 아틀리에',),
    'ATLYSS': ('아틀리스',),
    'Art of Rally': ('아트 오브 랠리',),
    'BALL x PIT': ('볼 엑스 핏',),
    'Bendy and the Dark Revival': ('벤디와 어둠의 부활',),
    'Between Horizons': ('비트윈 호라이즌스',),
    'Between Horizons (demo)': ('비트윈 호라이즌스 데모',),
    'Blue Prince': ('블루 프린스',),
    "Castlevania: Belmont's Curse": ('캐슬바니아 벨몬트의 저주',),
    'COCOON': ('코쿤',),
    'Contraband Police': ('콘트라밴드 폴리스',),
    'Cult of the Lamb': ('컬트 오브 더 램',),
    'Darkest Dungeon II': ('다키스트 던전 2',),
    "Death's Door": ('데스 도어',),
    'Death Must Die': ('데스 머스트 다이',),
    'Deep Rock Survivor': ('딥 록 갤럭틱 서바이버',),
    'Dinkum': ('딩컴',),
    'Dungeons of Hinterberg': ('던전스 오브 힌터베르크',),
    'Egging On': ('에깅 온',),
    'Echoes of Mystralia': ('에코즈 오브 미스트랄리아',),
    'FAR: Changing Tides': ('파 체인징 타이드',),
    'Frontier Hunter': ('프론티어 헌터',),
    'GTFO': ('지티에프오',),
    'Hell Clock': ('헬 클락',),
    'Hollow Knight: Silksong': ('할로우 나이트 실크송',),
    'Iron Harvest': ('아이언 하베스트',),
    'Kerbal Space Program': ('커벌 스페이스 프로그램',),
    'Life is Strange: Before the Storm Remastered': ('라이프 이즈 스트레인지 비포 더 스톰 리마스터',),
    'Lost in Random: The Eternal Die': ('로스트 인 랜덤 이터널 다이',),
    'Megabonk': ('메가봉크',),
    'NEBULOUS: Fleet Command (demo)': ('네뷸러스 플릿 커맨드 데모',),
    'Neptunia Riders VS Dogoos': ('넵튠 라이더즈 대 도구',),
    'Nine Sols': ('나인 솔즈',),
    'Nunholy': ('넌홀리',),
    'Neon White': ('네온 화이트',),
    'Nuclear Option': ('뉴클리어 옵션',),
    'Occupy Mars: The Game': ('오큐파이 마스',),
    'Outer Wilds': ('아우터 와일즈',),
    'Outward: Definitive Edition': ('아웃워드 디피니티브 에디션',),
    'Oxygen Not Included': ('산소 미포함',),
    'PEAK': ('피크',),
    'POSTAL: Brain Damaged': ('포스탈 브레인 데미지드',),
    'Prince of Persia: The Lost Crown': ('페르시아의 왕자 잃어버린 왕관',),
    'Prodeus': ('프로데우스',),
    'Project Warlock II': ('프로젝트 워록 2',),
    'Punishing: Gray Raven': ('퍼니싱 그레이 레이븐',),
    'Raft': ('래프트',),
    'Realm of Ink': ('렐름 오브 잉크',),
    'R.E.P.O.': ('레포',),
    'REPLACED': ('리플레이스드',),
    'Risk of Rain 2': ('리스크 오브 레인 2',),
    'Rogue Legacy 2': ('로그 레거시 2',),
    'Shape of Dreams': ('셰이프 오브 드림즈',),
    'shapez 2': ('셰이프즈 2',),
    'Slime Rancher': ('슬라임 랜처',),
    'Soulstone Survivors': ('소울스톤 서바이버즈',),
    'Stick it to the Stickman': ('스틱 잇 투 더 스틱맨',),
    'Subnautica': ('서브노티카',),
    'Subnautica: Below Zero': ('서브노티카 빌로우 제로',),
    'SULFUR': ('설퍼',),
    'SWORN': ('스원',),
    'The Last Hero of Nostalgaia': ('더 라스트 히어로 오브 노스탤가이아',),
    'The Long Dark': ('더 롱 다크',),
    'The Planet Crafter': ('플래닛 크래프터',),
    'The Rogue Prince of Persia': ('로그 프린스 오브 페르시아',),
    'The Stanley Parable: Ultra Deluxe': ('스탠리 패러블 울트라 디럭스',),
    'Timberborn': ('팀버본',),
    'Tormented Souls': ('토멘티드 소울즈',),
    'Tormented Souls 2': ('토멘티드 소울즈 2', '토먼티드 소울 2'),
    'Touhou Dystopian': ('동방 디스토피안',),
    'TUNIC': ('튜닉',),
    'Turbo Overkill': ('터보 오버킬',),
    'VED': ('베드',),
    'Untitled Goose Game': ('언타이틀드 구스 게임',),
    'ULTRA KILL': ('울트라킬',),
    'V Rising': ('브이 라이징',),
    'Valheim': ('발헤임',),
    'Viscerafest': ('비세라페스트',),
    'Warhammer 40,000: Rogue Trader': ('워해머 40000 로그 트레이더',),
    'Wasteland 3': ('웨이스트랜드 3',),
    'Windblown': ('윈드블로운',),
    "Atlas Fallen: Reign Of Sand": ("아틀라스 폴른 레인 오브 샌드",),
    "Blacktail": ("블랙테일",),
    "Bus Simulator 21": ("버스 시뮬레이터 21",),
    "DCS World": ("디씨에스 월드", "DCS 월드"),
    "EA Sports WRC": ("EA 스포츠 WRC", "이 에이 스포츠 WRC"),
    "Echo Point Nova": ("에코 포인트 노바",),
    "Empire of the Ants": ("엠파이어 오브 디 앤츠", "개미 제국"),
    "Gears of War: Reloaded": ("기어스 오브 워 리로디드",),
    "Marvel's Midnight Suns": ("마블 미드나잇 선즈", "마블 미드나이트 선즈"),
    "Minecraft RTX": ("마인크래프트 RTX", "마크 RTX"),
    "Neverness to Everness (NTE)": ("이환", "네버니스 투 에버니스"),
    "Satisfactory": ("새티스팩토리", "세티스팩토리"),
    "Wolfenstein: Youngblood": ("울펜슈타인 영블러드",),
    "Zenless Zone Zero": ("젠레스 존 제로", "젠존제", "ZZZ"),
    "Resident Evil 2 (2019)": ("바이오하자드 RE 2", "바하 RE2", "레지던트 이블 2", "바하 2"),
    "Resident Evil 3 (2020)": ("바이오하자드 RE 3", "바하 RE3", "레지던트 이블 3", "바하 3"),
    "Resident Evil 4 (2023)": ("바이오하자드 RE 4", "바하 RE4", "레지던트 이블 4", "바하 4"),
    "Resident Evil 7 Biohazard": ("바이오하자드 7", "바하 7", "레지던트 이블 7"),
    "Resident Evil 8 Village": ("바이오하자드 빌리지", "바하 8", "바이오하자드 8", "레지던트 이블 빌리지"),
    "Resident Evil 9 Requiem": ("바이오하자드 레퀴엠", "바하 9", "바이오하자드 9", "레지던트 이블 레퀴엠"),
    "Monster Hunter Stories 3: Twisted Reflection": ("몬스터 헌터 스토리즈 3", "몬헌 스토리즈 3"),
    "Dead Rising Deluxe Remaster": ("데드 라이징 디럭스 리마스터",),
    "Devil May Cry 5": ("데빌 메이 크라이 5", "데메크 5", "DMC5"),
    "PRAGMATA": ("프래그마타", "프라그마타"),
    "Alan Wake Remastered": ("앨런 웨이크 리마스터",),
    "Alan Wake 2": ("앨런 웨이크 2",),
    "Death Stranding: Director’s Cut": ("데스 스트랜딩 디렉터스 컷",),
    "DEATH STRANDING 2: ON THE BEACH": ("데스 스트랜딩 2", "데스 스트랜딩 2 온 더 비치"),
    "God of War (2018)": ("갓 오브 워 2018", "갓옵워 2018"),
    "God of War Ragnarok": ("갓 오브 워 라그나로크", "갓옵워 라그나로크"),
    "Grand Theft Auto V Enhanced": ("그랜드 테프트 오토 5 인핸스드", "GTA 5 인핸스드", "GTA5 Enhanced"),
    "Hogwarts Legacy": ("호그와트 레거시",),
    "Lies of P": ("P의 거짓", "피의 거짓"),
    "SILENT HILL 2 (2024)": ("사일런트 힐 2", "사힐 2"),
    "SILENT HILL f": ("사일런트 힐 f", "사힐 f"),
    "SILENT HILL: Townfall": ("사일런트 힐 타운폴",),
    "Starfield": ("스타필드",),
    "STAR WARS Jedi: Survivor": ("스타워즈 제다이 서바이버",),
    "STAR WARS Jedi: Fallen Order": ("스타워즈 제다이 오더의 몰락",),
    "Baldur’s Gate 3": ("발더스 게이트 3", "발더스 3", "발게 3"),
    "Dead Space (2023)": ("데드 스페이스 리메이크",),
    "Doom Eternal": ("둠 이터널",),
    "Doom: The Dark Ages": ("둠 더 다크 에이지",),
    "Dying Light 2": ("다잉 라이트 2",),
    "Dying Light The Beast": ("다잉 라이트 더 비스트",),
    "Forza Horizon 5": ("포르자 호라이즌 5", "포호 5"),
    "Forza Horizon 6": ("포르자 호라이즌 6", "포호 6"),
    "Forza Motorsport": ("포르자 모터스포츠",),
    "Ghost of Tsushima DIRECTOR'S CUT": ("고스트 오브 쓰시마 디렉터스 컷", "고스트 오브 츠시마", "고오쓰"),
    "Like A Dragon: Infinite Wealth": ("용과 같이 8",),
    "Like a Dragon: Ishin!": ("용과 같이 유신",),
    "Like a Dragon: Pirate Yakuza in Hawaii": ("용과 같이 8 외전", "용과 같이 해적"),
    "Like a Dragon Gaiden: The Man Who Erased His Name": ("용과 같이 7 외전",),
    "Nioh 2": ("인왕 2",),
    "Nioh 3": ("인왕 3",),
    "Wo Long: Fallen Dynasty": ("와룡 폴른 다이너스티",),
    "WUCHANG: Fallen Feathers": ("명말 공허의 깃털", "우창"),
    "NieR Automata": ("니어 오토마타",),
    "Assassin’s Creed Shadows": ("어쌔신 크리드 섀도우스", "어크 섀도우스"),
    "Assassin’s Creed Mirage": ("어쌔신 크리드 미라지", "어크 미라지"),
}
_SEARCH_TITLES = {_title_key(alias): game for game, aliases in SEARCH_ALIASES.items() for alias in aliases}

_ROMAN = {word: str(i) for i, word in enumerate(
    "i ii iii iv v vi vii viii ix x xi xii xiii xiv xv xvi xvii xviii xix xx".split(), 1)}


_STORE_SUFFIX = re.compile(
    r"(?:\s*[\[(]\s*|\s*[-–—]\s*|\s+)(?:Steam|GOG(?:\.com)?|Epic Games Store|PC)\s*[\])]?\s*$", re.I)
_YEAR = re.compile(r"[\[(]((?:19|20)\d{2})[\])]")


# Only remove packaging labels after trying the catalog spelling. "Complete",
# "Enhanced" and "Remastered" may identify separate releases and must remain.
_PACKAGES = ("digital deluxe", "deluxe", "standard", "ultimate", "game of the year", "steam")
_PACKAGE_SUFFIX = re.compile(r"[\s:–—-]+(?:" + "|".join(_PACKAGES) + r") edition$", re.I)
_JOINED_PACKAGES = {"goty", *(_title_key(label + " edition") for label in _PACKAGES)}


def _store_title(name):
    """Remove store annotations before exact matching, keeping release years and editions."""
    name = _display_title(name).strip()
    while True:
        trimmed = _STORE_SUFFIX.sub("", name).rstrip()
        if not trimmed or trimmed == name:
            return name
        name = trimmed


@lru_cache(maxsize=2048)
def _title_variants(name):
    """Try official names, then optional store, year and packaging labels."""
    title = _store_title(name)
    bare = _YEAR.sub("", title).strip()
    unpacked = _PACKAGE_SUFFIX.sub("", title).rstrip()
    return tuple(dict.fromkeys(key for item in (
        title, bare, unpacked, _PACKAGE_SUFFIX.sub("", bare), _YEAR.sub("", unpacked)
    ) if (key := _title_key(item))))


def _indexed_title(name, index):
    return next((index[k] for k in _title_variants(name) if k in index), None)


def _series_numbers(name):
    """A wrong sequel can require a different proxy or a separate framework."""
    name = _YEAR.sub("", _display_title(name).lower())
    return {_ROMAN.get(word, word) for word in re.findall(r"[a-z]+|[0-9]+", name)
            if word.isdecimal() or word in _ROMAN}


def _conflicting_title(query, name):
    # A folder alias must not undo an explicit release or subtitle in Steam.
    years, other_years = _YEAR.findall(query), _YEAR.findall(name)
    if years and other_years and years != other_years:
        return True
    # Compare the first divergent word after the series name. Possessives,
    # e.g. Assassin's Creed, can have apostrophes missing in Steam paths.
    words, other = (tokens(re.sub("['’]s\\b", "s", _YEAR.sub("", title), flags=re.I))
                    for title in (query, name))
    for index, (left, right) in enumerate(zip(words, other)):
        if _ROMAN.get(left, left) != _ROMAN.get(right, right):
            return index >= 2
    return False


_RELEASE_LABEL = re.compile(
    r"\b(remaster(?:ed)?|remake|enhanced|definitive)(?: edition)?$", re.I,
)


@lru_cache(maxsize=2048)
def _release_info(name):
    # Keep the existing store spellings for Wild Hunt and The Last of Us Part II.
    if name in ("The Witcher 3: Wild Hunt - Remastered", "The Last of Us Part II Remastered"):
        return None
    edition = _RELEASE_LABEL.search(name)
    if not edition:
        return None
    return (edition.group(1).lower().replace("remastered", "remaster"),
            normalize(name[:edition.start()]))


def _compatible_title(query, entry):
    numbers = _series_numbers(query)
    other_numbers = _series_numbers(entry["name"])
    if numbers and not numbers <= other_numbers:
        return False
    # A base game can be absent while only its sequel has a wiki entry.
    # Keep distinctive fragments like "Oblivion Remastered" and year suffixes.
    # A year label must not break prefix matching or contribute a sequel
    # number. Keep the year itself for the separate remake check below.
    # "The Witcher: Enhanced Edition" is still the first game, even
    # when a folder hint explicitly names The Witcher 3.
    base_title = _RELEASE_LABEL.sub("", _YEAR.sub("", query).strip())
    if (entry["key"].startswith(normalize(base_title))
            and any(re.fullmatch(r"[1-9][0-9]?", n) for n in other_numbers - numbers)):
        return False
    # A separate subtitle following a complete title is not positive evidence
    # of a match. For example Nightreign cannot inherit Elden Ring's plan.
    base = tokens(_YEAR.sub("", entry["name"]))
    query_words = tokens(_PACKAGE_SUFFIX.sub("", _YEAR.sub("", query).strip()))
    if base and len(query_words) > len(base) and query_words[:len(base)] == base:
        return False
    # A shortcut may be named after a folder with no spaces. Preserve the
    # same subtitle check for MonsterHunterWorld vs. Monster Hunter Wilds.
    if len(query_words) == 1 and len(base) >= 2:
        compact = query_words[0]
        series = "".join(base[:2])
        full = _title_key(_YEAR.sub("", entry["name"]))
        if (len(series) >= 6 and compact.isalpha() and compact.startswith(series)
                and full.startswith(series) and not full.startswith(compact)):
            if not compact.startswith(full) or compact[len(full):] not in _JOINED_PACKAGES:
                return False
    if re.search(r"\bremake\b", query, re.I) and not re.search(r"\bremake\b", entry["name"], re.I):
        return False
    # The HD version and the 2023 release use different game builds.
    if entry["name"] == "Resident Evil 4 (2023)" and re.search(r"\bHD\b", query, re.I):
        return False
    release = _release_info(entry["name"])
    if release and release[0] not in query.lower():
        return False
    return not _conflicting_title(query, entry["name"])


def tokens(name):
    """Word tokens of a game name, with noise words dropped."""
    text = _display_title(name).lower().replace("\u2019", "'").replace("\u2010", "-").replace("\u2013", "-")
    words = re.findall(r"[a-z0-9]+", text)
    return [w for w in words if w not in NOISE_WORDS]


_EDITION = re.compile(
    r"\b(?:goty|game of the year|definitive|remastered|edition|complete|deluxe|ultimate|director['’]?s cut)\b",
    re.I,
)


@lru_cache(maxsize=2048)
def normalize(name):
    """Fold a game name to a comparable key."""
    text = _display_title(name).lower()
    text = text.replace("’", "'").replace("‐", "-").replace("–", "-")
    text = re.sub(r"\b(the|a|an)\b", " ", text)
    text = _EDITION.sub(" ", text)
    text = re.sub(r"[^a-z0-9]+", "", text)
    return text


def _split_row(line):
    line = line.strip()
    # Markdown's final table pipe is optional. Several real game entries
    # omit it, so requiring it silently drops their settings/detail links.
    if line.startswith('|'):
        body = line[1:]
        if body.endswith('|'):
            body = body[:-1]
        return [c.strip() for c in body.split('|')]
    match = ROW_RE.match(line)
    if not match and _lost_its_leading_pipe(line):
        match = ROW_RE.match("|" + line)
    if not match:
        return None
    return [c.strip() for c in match.group(1).split("|")]


def _lost_its_leading_pipe(line):
    """Whether a line is a table row that was saved without its first pipe.

    The compatibility list is edited by hand through GitHub's wiki, and on
    16 September 2026 one entry — Metro Exodus: Enhanced Edition — went in
    without it. Markdown renders that one line as prose and closes the table
    over the gap, so there is nothing on the page to notice. A parser that
    reads the missing character as the end of the table drops every row after
    it instead: 297 of the 695 games, reported to the user one at a time as
    "no wiki entry matched", and the same 297 baked into the next bundled seed.

    Deliberately narrow. The line still has to end the way a row ends and carry
    enough separators to be one, because prose is allowed to contain a pipe.
    """
    return (
        bool(line)
        and not line.startswith("|")
        and line.endswith("|")
        and line.count("|") >= 3
    )


#: What a compatibility table's header calls each column, lowercased and
#: matched by substring. The page holds three tables and they do not share a
#: shape: the main one has an OptiPatcher column, and the two mod tables —
#: "Upscaler mods support" and "Luma Unreal Engine" — do not. Reading position
#: three as OptiPatcher there marked every game carrying a note as
#: OptiPatcher-supported, and printed the images cell as its notes.
COLUMN_ALIASES = (
    ("name", ("game",)),
    ("compatibility", ("compatibility",)),
    ("inputs", ("input",)),
    ("optipatcher", ("optipatcher",)),
    ("notes", ("note",)),
)

#: Where each column sits when the header named none of them — the main
#: table's own order, which is what every row was read as before.
DEFAULT_COLUMNS = {
    "name": 0, "compatibility": 1, "inputs": 2, "optipatcher": 3, "notes": 4,
}


def _columns(header_cells):
    """Which column holds what, read from the table's own header row.

    A header that named anything is trusted for everything: a column it did not
    name is a column that table does not have, which is the whole point — the
    mod tables have no OptiPatcher column and must not be read as though the
    fourth cell were one.
    """
    found = {}
    for position, cell in enumerate(header_cells):
        label = re.sub(r"<[^>]+>", " ", cell).strip().lower()
        for field, aliases in COLUMN_ALIASES:
            if field not in found and any(alias in label for alias in aliases):
                found[field] = position
                break
    return found or dict(DEFAULT_COLUMNS)


def _cell(cells, columns, field):
    """One named column of a row, or "" when this table has no such column."""
    position = columns.get(field)
    if position is None or position >= len(cells):
        return ""
    return cells[position]


def parse_compat_list(markdown, *, deduplicate=True):
    """Parse the compatibility table into structured entries."""
    entries = []
    seen_rows = set()
    bridge_rows = []
    bridge = False
    in_table = False
    columns = dict(DEFAULT_COLUMNS)
    for raw in markdown.splitlines():
        line = raw.strip()
        if line.startswith("|") and "Game" in line and "Compatibility" in line:
            in_table = True
            header = _split_row(line) or []
            columns = _columns(header)
            labels = [re.sub(r"<[^>]+>", " ", h).strip().lower() for h in header]
            bridge = "upscaling" in labels and "api" in labels
            if bridge:
                columns.update(mode=labels.index("upscaling"), api=labels.index("api"))
            continue
        if not in_table:
            continue
        if line.startswith("|") and set(line) <= set("|-: "):
            continue  # separator row
        cells = _split_row(line)
        if not cells or len(cells) < 2:
            if line and not line.startswith("|"):
                in_table = False
            continue

        name_cell = _cell(cells, columns, "name") or cells[0]
        page = None
        link = LINK_RE.search(name_cell)
        if link:
            name = link.group(1).strip()
            target = link.group(2).strip()
            # Some rows (Infinity Nikki) use the full official wiki URL.
            # Keep just a page slug, never fetch an external link from a row.
            target = target.split("#", 1)[0].split("?", 1)[0]
            prefix = WIKI_HTML_BASE + "/"
            if target.lower().startswith(prefix.lower()):
                target = target[len(prefix):]
            if target and not re.search(r"[:/\\]", target) and target not in (".", ".."):
                page = target
        else:
            name = re.sub(r"[\[\]]", "", name_cell).strip()
        if not name:
            continue

        # Repeated identical upstream rows must not duplicate search results.
        # Keep conflicting entries and different editions visible for review.
        row = tuple(cells)
        if deduplicate and row in seen_rows:
            continue
        seen_rows.add(row)
        entries.append(
            {
                "name": name,
                "key": normalize(name),
                "page": page,
                "compatibility": _cell(cells, columns, "compatibility"),
                "inputs": _cell(cells, columns, "inputs"),
                "optipatcher": bool(_cell(cells, columns, "optipatcher").strip()),
                "notes": _cell(cells, columns, "notes"),
            }
        )
        if bridge:
            entry = entries.pop()
            mode = _cell(cells, columns, "mode")
            api = _cell(cells, columns, "api")
            entry["bridge"] = " · ".join(v for v in (mode, api, entry["inputs"]) if v and v != "-") or "Unity"
            bridge_rows.append(entry)
    # Different installation methods must never share automatic launch flags.
    if not deduplicate:
        return entries + bridge_rows

    def title(row):
        return row["name"].replace("’", "'").casefold()

    native = {title(row): row for row in entries}
    for row in bridge_rows:
        primary = native.get(title(row))
        if primary is None:
            entries.append(row)
        else:
            primary["bridge_alternative"] = row["bridge"]
    return entries


def filenames_in_text(text):
    """Proxy filenames mentioned in a blob of text, in order of appearance."""
    found = []
    for match in FILENAME_RE.finditer(text or ""):
        canonical = PROXY_LOOKUP.get(match.group(1).lower())
        if canonical and canonical not in found:
            found.append(canonical)
    return found


def parse_detail_page(asciidoc):
    """Pull the labelled rows out of a wiki compatibility entry."""
    fields = {}
    label = None
    buffer = []

    def flush():
        if label:
            # Keep list/sentence boundaries. Flattening "Nukems" and the next
            # bullet "DLSSG via SL -> XeFG" invents a Nukem's -> XeFG pairing.
            value = "\n".join(v.strip() for v in buffer if v.strip())
            value = re.sub(r"^a\|", "", value).strip()
            fields[label] = value

    for raw in asciidoc.splitlines():
        line = raw.rstrip()
        m = re.match(r"^\|\s*\*\*(.+?)\*\*\s*\|?\s*$", line.strip())
        if m:
            flush()
            label = m.group(1).strip()
            buffer = []
            continue
        if label is not None:
            if line.strip() in ("|===", "|==="):
                break
            # List depth carries conditions and prerequisites for child steps.
            # Remove table-cell delimiters, retaining AsciiDoc bullet markers.
            buffer.append(re.sub(r"^\s*\|\s*", "", line))
    flush()
    return fields


def fingerprint(entries):
    """A short, stable id for one version of the compatibility list.

    Content rather than a counter: it survives the plugin being reloaded, and
    "the list changed" is then exactly "the content differs" — which is the
    question the UI asks when it decides whether a background refresh is worth
    redrawing for.
    """
    if not entries:
        return ""
    blob = json.dumps(entries, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(blob.encode("utf-8")).hexdigest()[:12]


class WikiClient:
    """The compatibility list, served from cache and refreshed behind it.

    The wiki is a network resource on a handheld that is regularly offline, in
    sleep, or on a network that resolves but does not route — so waiting for it
    is the wrong default. Reading is therefore **stale-while-revalidate**:
    whatever is already on disk is returned at once and the network is never on
    the path of a question the user asked. `revalidate()` is the fetch, run
    behind that answer by the service, and it replaces the cache only when it
    actually succeeds.

    Three sources, in order: the runtime cache written by the last successful
    fetch, the copy bundled with the plugin (so a Deck that has never had a
    connection still has a list), and finally the network. A failed refresh
    changes nothing but the error the UI is allowed to print.
    """

    def __init__(self, cache_dir, seed_path=None):
        self.cache_dir = Path(cache_dir)
        self.list_cache = self.cache_dir / "compat-list.json"
        self.seed_path = Path(seed_path) if seed_path else None
        seed = self._read_list_file(self.seed_path)
        self._seed_fetched_at = seed['fetched_at'] if seed else 0
        self.page_cache = self.cache_dir / "pages"
        try:
            self.page_cache.mkdir(parents=True, exist_ok=True)
        except OSError:
            # Optional runtime cache. A read-only mount must not prevent the
            # plugin from opening. The next actual write retries creation.
            pass
        # What the last refresh attempt did, so a cached answer can still say
        # that the list behind it is old and why.
        self.last_error = None
        self.last_attempt = None
        # Bumped whenever a background refresh actually brought something new —
        # a changed list, or a detail page that had not been seen. It rides in
        # the revision the UI watches, so a page landing behind an answer wakes
        # the same redraw a changed list does. A refresh that brought nothing
        # must not move it, or every watch would redraw for nothing.
        self.data_version = 0
        # When each detail page last failed to download, so one the wiki will
        # not serve is not asked for again on every single question.
        self._page_failed_at = {}

    # -- the cache -------------------------------------------------------
    @staticmethod
    def _read_list_file(path):
        try:
            if not path or not path.is_file():
                return None
            raw = path.read_text(encoding="utf-8-sig")
            payload = json.loads(raw)
            # json.loads accepts escaped lone surrogates, but the revision
            # hash and Decky responses must be encodable as UTF-8.
            if re.search(r"\\u[dD][89a-fA-F]", raw):
                json.dumps(payload, ensure_ascii=False).encode("utf-8")
        except (OSError, ValueError, RecursionError):
            return None
        entries = payload.get("entries") if isinstance(payload, dict) else None
        if not isinstance(entries, list) or not entries:
            return None
        fetched_at = payload.get("fetched_at", 0)
        parser = payload.get("parser_version", 1)
        # Also excludes NaN, Infinity, and integers too large for time arithmetic.
        if (type(fetched_at) not in (int, float) or not 0 <= fetched_at <= 253402300799
                or type(parser) is not int or not 1 <= parser <= PARSER_VERSION):
            return None
        for entry in entries:
            if (not isinstance(entry, dict) or not isinstance(entry.get("name"), str)
                    or not isinstance(entry.get("key"), str)
                    or not isinstance(entry.get("notes"), str)
                    or not isinstance(entry.get("compatibility"), str)
                    or not isinstance(entry.get("inputs"), str)
                    or not isinstance(entry.get("optipatcher"), bool)
                    or "page" not in entry or not isinstance(entry["page"], (str, type(None)))):
                return None
            # Rebuild both derived indexes from the title. A stale key would
            # otherwise give an unrelated game a perfect automatic match.
            entry["key"] = normalize(entry["name"])
            entry.pop("tokens", None)
        return {"entries": entries, "fetched_at": fetched_at, "parser_version": parser}

    @staticmethod
    def _incomplete(entries, previous):
        # A cache restored from disk must meet the same floor as a fresh download.
        return len(previous) >= 100 and (len(entries) < len(previous) * 0.8
                or sum(e["compatibility"] in ("✅", "❌", "➖") for e in entries) < len(previous) * 0.8)

    def cached(self):
        """The best list already on disk, without touching the network."""
        runtime = self._read_list_file(self.list_cache)
        seed = self._read_list_file(self.seed_path)
        if runtime and runtime["fetched_at"] > max(time.time(), self._seed_fetched_at) + COMPAT_CACHE_TTL:
            # A wrong clock at download time would suppress refresh indefinitely.
            if seed:
                runtime = None
            else:
                runtime["fetched_at"] = 0
        if seed and (not runtime or seed['parser_version'] > runtime['parser_version']
                     or seed["fetched_at"] > runtime["fetched_at"]
                     or self._incomplete(runtime["entries"], seed["entries"])):
            # Bundled with the plugin: what a Deck that has never reached the
            # wiki gets to work from, rather than nothing at all.
            return {**seed, "source": "bundled"}
        if runtime:
            return {**runtime, "source": "cache"}
        return None

    @staticmethod
    def _snapshot_age(cached):
        if not cached or not cached["fetched_at"]:
            return None
        return max(0.0, time.time() - cached["fetched_at"])

    def age(self):
        """Seconds since the cached list was fetched, or None when there is none."""
        return self._snapshot_age(self.cached())

    def is_stale(self):
        """Whether a refresh is worth starting. No cache at all counts."""
        age = self.age()
        return age is None or age >= COMPAT_CACHE_TTL

    def _retry_due(self):
        if not self.last_error or self.last_attempt is None:
            return True
        return not 0 <= time.time() - self.last_attempt < PAGE_RETRY_AFTER

    def list_needs_fetch(self):
        """Throttle automatic retries only; a manual refresh always runs."""
        return self._retry_due() and self.is_stale()

    def _snapshot_revision(self, cached):
        return f"{fingerprint(cached['entries'])}.{self.data_version}" if cached else ""

    def revision(self):
        return self._snapshot_revision(self.cached())

    def _meta(self, cached):
        # Do not reread the 700+ entry list twice for each status or match.
        # The metadata must also describe the same snapshot as the result.
        age = self._snapshot_age(cached)
        return {
            "entry_count": len(cached["entries"]) if cached else 0,
            "source": cached["source"] if cached else "none",
            "fetched_at": cached["fetched_at"] if cached else None,
            "error": self.last_error,
            "age": age,
            "stale": age is None or age >= COMPAT_CACHE_TTL,
            "revision": self._snapshot_revision(cached),
            "tls": ssl_context_kind(),
        }

    def revalidate(self):
        """Fetch the list and replace the cache. Blocking; run off the loop.

        Nothing is written unless the download both succeeded and parsed, so a
        failed refresh can never turn a working cache into an empty one — which
        is the only way this could make things worse than not refreshing.
        """
        self.last_attempt = time.time()
        try:
            markdown = _http_get(f"{WIKI_RAW_BASE}/{COMPAT_LIST_PAGE}", require_verified=True)
            entries = parse_compat_list(markdown)
        except Exception as exc:  # network, TLS, disk, decoding — all non-fatal
            self.last_error = f"{type(exc).__name__}: {exc}"
            return {"ok": False, "changed": False, "count": 0, "error": self.last_error}
        if not entries:
            self.last_error = "compatibility list downloaded but parsed to zero rows"
            return {"ok": False, "changed": False, "count": 0, "error": self.last_error}

        previous = (self.cached() or {}).get("entries") or []
        if self._incomplete(entries, previous):
            self.last_error = "incomplete compatibility list; retained previous snapshot"
            return {"ok": False, "changed": False, "count": len(entries), "error": self.last_error}
        after = fingerprint(entries)
        changed = after != fingerprint(previous)
        try:
            _write_cache(self.list_cache, json.dumps({
                "fetched_at": time.time(), "parser_version": PARSER_VERSION, "entries": entries
            }))
        except OSError as exc:
            self.last_error = f"{type(exc).__name__}: {exc}"
            return {"ok": False, "changed": False, "count": len(entries),
                    "error": self.last_error}
        self.last_error = None
        if changed:
            self.data_version += 1
        return {"ok": True, "changed": changed, "count": len(entries),
                "revision": self.revision(), "error": None}

    def status(self, force=False):
        """Whether the compatibility list is usable, and how old it is.

        The one question the UI could never answer: a failed download and a
        game that is genuinely not on the list produced the same empty result,
        so "the wiki is broken" and "your game is not in it" read identically.
        This says which, in the words of whatever actually failed — and, now
        that answers come from cache, whether the list behind one is old.
        """
        entries, meta = self.load_entries(force)
        return {
            "url": f"{WIKI_RAW_BASE}/{COMPAT_LIST_PAGE}",
            "entry_count": len(entries),
            "available": bool(entries),
            "source": meta.get("source"),
            "fetched_at": meta.get("fetched_at"),
            "age": meta.get("age"),
            "stale": meta.get("stale"),
            "revision": meta.get("revision"),
            "error": meta.get("error"),
            "last_attempt": self.last_attempt,
            "tls": meta.get("tls"),
            "cache_path": str(self.list_cache),
        }

    # -- compatibility list ---------------------------------------------
    def load_entries(self, force=False):
        """The entries to answer with, now.

        Never waits for the network when anything is cached: the caller is a
        question the user asked, and a Deck that is asleep, offline or on a
        network that resolves but does not route would otherwise make every one
        of them hang for the timeout. Keeping the cache current is
        `revalidate()`'s job, run behind this by the service.

        `force` is the explicit "download it again" button, and is the only
        path that puts the network in front of an answer.
        """
        if force:
            self.revalidate()
        cached = self.cached()
        if cached:
            return cached["entries"], self._meta(cached)
        # Nothing on disk at all — not even the bundled copy. One synchronous
        # attempt is better than reporting an empty list forever.
        if not force and self._retry_due():
            self.revalidate()
            cached = self.cached()
            if cached:
                return cached["entries"], self._meta(cached)
        return [], self._meta(None)

    def _page_file(self, page):
        return self.page_cache / f"{re.sub(r'[^A-Za-z0-9._-]', '_', page)}.adoc"

    @staticmethod
    def _usable_detail(text):
        # A captive portal or a partial first table is not a game page.
        # Older cached pages may be table fragments without an opening marker.
        boundaries = list(re.finditer(r"(?m)^[ \t]*\|===[ \t`\r]*$", text))
        if (len(boundaries) % 2 and not re.search(r"\|\s*\*\*", text[:boundaries[0].start()])):
            return False
        return any(parse_detail_page(text).values())

    def _runtime_detail(self, page, *, fresh_only=False):
        path = self._page_file(page)
        try:
            timestamp = path.stat().st_mtime
            age = time.time() - timestamp
            if (timestamp < self._seed_fetched_at or age < -COMPAT_CACHE_TTL
                    or (fresh_only and age >= COMPAT_CACHE_TTL)):
                return None
            text = path.read_text(encoding="utf-8-sig")
            return text if self._usable_detail(text) else None
        except (UnicodeError, OSError):
            return None

    def cached_page(self, page):
        """Use an intact local detail even if the runtime cache is unavailable."""
        text = self._runtime_detail(page)
        if text is not None or not self.seed_path:
            return text
        bundled = self.seed_path.parent / "wiki-pages" / self._page_file(page).name
        try:
            text = bundled.read_text(encoding="utf-8-sig")
            return text if self._usable_detail(text) else None
        except (UnicodeError, OSError):
            return None

    def page_needs_fetch(self, page):
        """Whether a background fetch of this page is worth starting.

        A page the wiki will not give up used to be re-attempted on every
        recommendation — and each attempt is two URLs deep, so on a Deck that
        stalls rather than refusing, a refresh was permanently in flight. The
        UI reads "a refresh is running" as "the answer may still change", so it
        never stopped waiting for one that was never going to arrive.
        """
        if not page or not self.page_is_stale(page):
            return False
        failed_at = self._page_failed_at.get(page)
        return failed_at is None or not 0 <= time.time() - failed_at < PAGE_RETRY_AFTER

    def page_is_stale(self, page):
        return self._runtime_detail(page, fresh_only=True) is None

    def fetch_page(self, page):
        """Download one detail page and cache it. Blocking; run off the loop."""
        previous = self.cached_page(page)
        for suffix in (".asciidoc", ".md"):
            try:
                text = _http_get(f"{WIKI_RAW_BASE}/{page}{suffix}", require_verified=True)
            except Exception:
                continue
            if not self._usable_detail(text):
                continue
            try:
                _write_cache(self._page_file(page), text)
            except OSError:
                # The next caller must see the same values as this caller.
                # Do not apply a transient page that could not be published.
                break
            self._page_failed_at.pop(page, None)
            if text != previous:
                self.data_version += 1
            return text
        # Nothing downloaded. Anything already cached stays exactly as it was,
        # and this page is not asked for again until the cooldown is up.
        self._page_failed_at[page] = time.time()
        return None

    def load_page(self, page, force=False, allow_fetch=True):
        """A wiki detail page, from cache first for the same reason the list is.

        `allow_fetch=False` is what the recommendation paths use, and it is the
        whole point: a page that has never been downloaded used to be fetched
        **in front of the answer**, two URLs deep, the second attempt starting
        only once the first had timed out. On a Deck whose route to the wiki is
        bad that is a lookup that never returns — the setup tab sat on
        "Checking the OptiScaler wiki…" for ever, for exactly the games whose
        page had not happened to be cached already.

        The list row alone is enough to answer with; the page makes the answer
        better and arrives behind it.
        """
        cached = self.cached_page(page)
        if cached is not None and not force:
            return cached
        if not allow_fetch:
            return cached
        return self.fetch_page(page) or cached

    # -- matching --------------------------------------------------------
    @staticmethod
    def _score(probe_key, probe_tokens, entry):
        """Similarity of one candidate name to one compatibility-list entry."""
        entry_key = entry["key"]
        if not entry_key or not probe_key:
            return 0.0
        if entry_key == probe_key:
            return 1.0

        # Steam's install folder is often a fragment of the full title, e.g.
        # "Expedition 33" for "Clair Obscur: Expedition 33". Substring rather
        # than prefix, but only when the fragment is substantial enough to be
        # distinctive.
        shorter, longer = sorted((probe_key, entry_key), key=len)
        if len(shorter) >= 6 and shorter in longer:
            return 0.80 + 0.15 * (len(shorter) / len(longer))

        # Token containment catches reordered or punctuation-heavy titles.
        entry_tokens = tokens(entry["name"])
        if probe_tokens and entry_tokens:
            probe_set, entry_set = set(probe_tokens), set(entry_tokens)
            overlap = probe_set & entry_set
            if overlap:
                if probe_set <= entry_set or entry_set <= probe_set:
                    small, large = sorted((len(probe_set), len(entry_set)))
                    # A single shared word is far too weak on its own.
                    if small >= 2 or (small == 1 and len(next(iter(overlap))) >= 8):
                        return 0.80 + 0.15 * (small / large)
                coverage = len(overlap) / max(len(probe_set), len(entry_set))
                if coverage >= 0.75:
                    return 0.78 + 0.12 * coverage

        return difflib.SequenceMatcher(None, probe_key, entry_key).ratio()

    def match(self, name, entries, extra_names=None):
        """Best compatibility-list entry for a game name, or None."""
        candidates = list(dict.fromkeys(_store_title(n) for n in [name] + list(extra_names or []) if n))
        primary = candidates[0] if candidates else None

        def consistent(candidate, entry):
            # A localized Steam title can be undecipherable to the English
            # matcher. A folder is useful then, but cannot overrule a known
            # conflict such as a different game number or release year.
            if candidate == primary:
                return True
            localized = _indexed_title(primary, _SEARCH_TITLES)
            if localized:
                # Search-only aliases cannot supply an install plan. They
                # can veto a different game inferred from a stale folder.
                return localized == entry["name"] and not _conflicting_title(primary, entry["name"])
            if not re.search("[a-z]", normalize(primary)):
                return (_series_numbers(primary) <= _series_numbers(entry["name"])
                        and not _conflicting_title(primary, entry["name"]))
            # A number alone does not connect two different English titles.
            # A stale RDR2 folder must not override "The Last of Us Part II".
            # Still allow abbreviated, localized and joined folder names.
            words = [t for t in tokens(primary) if t.isalpha() and t not in _ROMAN and len(t) > 1]
            if words and all(c.isascii() or not c.isalpha() for c in primary):
                if len(words) == 1 and len(words[0]) < 6:
                    # An abbreviation may match a word or initials (ER, DMC 5),
                    # not arbitrary letters inside another name (ER in Zero).
                    parts = tokens(entry["name"])
                    initials = "".join(t[0] for t in parts if t.isalpha() and t not in _ROMAN)
                    if words[0] not in parts and words[0] != initials and normalize(primary) != entry["key"]:
                        return False
                elif (sum(word in entry["key"] for word in set(words)) < min(2, len(words))
                      and entry["key"] not in normalize(primary)
                      and normalize(primary) not in entry["key"]):
                    return False
            # Two catalog editions can share a bare name (Horizon Zero
            # Dawn). An exact folder spelling can then break the tie.
            if (_title_key(candidate) == _title_key(entry["name"])
                    and normalize(primary) == entry["key"] and not _EDITION.search(primary)
                    and not _YEAR.search(primary)
                    and any(row["key"] == entry["key"] and row["name"] != entry["name"]
                            for row in entries)):
                return True
            return _compatible_title(primary, entry)

        for candidate in candidates:
            # Preserve an exact catalog year first. If the catalog title has
            # no date, a store-supplied year should not hide its edition.
            for title in _title_variants(candidate):
                if not title:
                    continue
                exact = next((e for e in entries if _title_key(e["name"]) == title), None)
                if not exact and title in _ALIAS_TITLES:
                    exact = next((e for e in entries if e["name"] == _ALIAS_TITLES[title]), None)
                if exact and consistent(candidate, exact):
                    return dict(exact, match_score=1.0)

            # A title matching a classic release must not fall through to
            # a less similar sequel or a stale folder after we excluded the
            # remaster. If two catalog editions exist, allow an explicit
            # folder to disambiguate them in consistent() above.
            if candidate == primary:
                # Remove dots first so the A in S.T.A.L.K.E.R. isn't
                # interpreted as a standalone English article.
                key = normalize(_YEAR.sub("", candidate).replace(".", ""))
                key = key.replace("chernobyl", "chornobyl")
                if key and sum(e["key"] == key for e in entries) < 2:
                    for row in entries:
                        release = _release_info(row["name"])
                        if (release and release[0] not in candidate.lower()
                                and release[1] == key):
                            return None

        best = None
        best_score = 0.0
        for candidate in candidates:
            # Digits shared only by date must not inflate fuzzy similarity,
            # especially on short names such as VEIN and Riven (2024).
            undated = _YEAR.sub("", candidate)
            if _indexed_title(candidate, _SEARCH_TITLES):
                # Mixed-script search aliases can retain just a few English tokens.
                continue
            probe_key = normalize(undated)
            probe_tokens = tokens(undated)
            if not probe_key or not re.search("[a-z]", probe_key):
                continue
            # _score accepts fragments anywhere from six characters onward.
            # Do not pick the shortest sibling for a shared suffix like
            # "Tomb Raider". A complete key, or a distinctive edition such
            # as "Spider-Man Remastered", can still identify a single row.
            related = [e for e in entries if e["key"].startswith(probe_key)
                       or (len(probe_key) >= 6 and probe_key in e["key"])]
            pool = entries
            if len(related) > 1 and sum(e["key"] == probe_key for e in related) != 1:
                # Articles alone ("The Unknown" vs. "Unknown") cannot
                # identify a release. Only use the unabridged spelling
                # when normalization removed an explicit edition label.
                if not _EDITION.search(undated):
                    continue
                specific = _title_key(undated)
                pool = [e for e in related if specific in _title_key(e["name"])]
                if len(pool) != 1:
                    continue
            for entry in pool:
                score = self._score(probe_key, probe_tokens, entry)
                if score < 0.78 or score < best_score or not _compatible_title(candidate, entry):
                    continue
                if not consistent(candidate, entry):
                    continue
                if score == best_score and (not best or best["name"] != entry["name"]):
                    best = None
                else:
                    best, best_score = entry, score
        if best:
            return dict(best, match_score=round(best_score, 3))
        return None

    def near_misses(self, name, entries, extra_names=None, limit=8):
        """Closest entries below the match threshold, for manual picking."""
        scored = []
        for candidate in [name] + list(extra_names or []):
            probe_key = normalize(candidate)
            probe_tokens = tokens(candidate)
            if not probe_key:
                continue
            for entry in entries:
                scored.append((self._score(probe_key, probe_tokens, entry), entry))
        scored.sort(key=lambda pair: -pair[0])
        out = []
        seen = set()
        for score, entry in scored:
            if entry["name"] in seen:
                continue
            seen.add(entry["name"])
            out.append({"name": entry["name"], "page": entry["page"],
                        "score": round(score, 3)})
            if len(out) >= limit:
                break
        return out

    def search(self, query, limit=30):
        """Free-text search over the compatibility list for manual selection."""
        entries, meta = self.load_entries()
        query = _display_title(query)
        needle = normalize(query)
        needle_tokens = set(tokens(query))
        title = _title_key(query)
        alias_targets = {game for alias, game in _SEARCH_TITLES.items()
                         if title and alias.startswith(title)}
        # A Korean query such as "레데리 2" must not return every title with a 2.
        if re.search("[가-힣]", query):
            needle, needle_tokens = "", set()
        # A written Roman sequel may correspond to a numbered catalog
        # entry. Promote that suggestion only in the manual picker.
        numeric = ""
        if needle_tokens.intersection(_ROMAN):
            numeric = _title_key(re.sub(r"\b[a-z]+\b", lambda m: _ROMAN.get(m[0], m[0]), query.lower()))
        results = []
        for entry in entries:
            key = entry["key"]
            if entry["name"] in alias_targets:
                score = 1.0 if _SEARCH_TITLES.get(title) == entry["name"] else 0.95
            elif numeric and numeric == _title_key(_YEAR.sub("", entry["name"])):
                score = 0.99
            elif needle and needle in key:
                score = 1.0 if key == needle else 0.9
            elif needle_tokens and needle_tokens <= set(tokens(entry["name"])):
                score = 0.85
            elif needle and (similarity := difflib.SequenceMatcher(None, needle, key).ratio()) > 0.6:
                score = similarity
            else:
                continue
            results.append({
                "name": entry["name"],
                "page": entry["page"],
                "compatibility": entry["compatibility"],
                "inputs": entry["inputs"],
                "score": round(score, 3),
            })
        # On equal scores, keep an explicitly typed edition ahead of
        # other games whose normalized key lacks the edition suffix.
        results.sort(key=lambda r: (_title_key(r["name"]) != title, -r["score"],
                                    title not in _title_key(r["name"]), r["name"]))
        return {"results": results[:limit], "meta": meta, "entry_count": len(entries),
                "match_count": len(results)}

    def entry_by_name(self, name, *, entries=None):
        """Exact lookup used when the user picks an entry by hand."""
        if entries is None:
            entries, _ = self.load_entries()
        for entry in entries:
            if entry["name"] == name:
                return entry
        if name == "Guns of Eschaton Demo":
            return next((e for e in entries if e["name"] == "Guns of Eschaton"), None)
        return None

    def recommend_entry(self, entry, force=False, *, snapshot=None, manual_meta=None):
        """Build a recommendation from an already-chosen compatibility entry."""
        if snapshot is not None:
            # Catalog previews use the already-read local snapshot. No refresh or pin.
            meta = self._meta(snapshot)
            force = False
        elif manual_meta is not None:
            # The pinned lookup has already selected a row from this exact list.
            meta = manual_meta
        else:
            _, meta = self.load_entries()
        result = {
            "matched": True,
            "searched": [],
            "entry_count": meta["entry_count"],
            "list_available": True,
            "near_misses": [],
            "game": entry["name"],
            "page": entry.get("page"),
            "filename": DEFAULT_PROXY,
            "filename_source": "default",
            "alternatives": [],
            "compatibility": entry.get("compatibility"),
            "inputs": entry.get("inputs"),
            "notes": entry.get("notes") or None,
            "bridge": entry.get("bridge"),
            "bridge_alternative": entry.get("bridge_alternative"),
            "optipatcher": entry.get("optipatcher", False),
            "wiki_url": (
                f"{WIKI_HTML_BASE}/{entry['page']}" if entry.get("page")
                else f"{WIKI_HTML_BASE}/Compatibility-List"
            ),
            "detail": {},
            # True when this game has a wiki page that is not cached yet: the
            # answer below is the list row, and a better one is on its way.
            "detail_pending": bool(entry.get("page")) and self.cached_page(entry["page"]) is None,
            # The real list meta, with "manual" recorded alongside rather than
            # instead of it. Inventing one here left it with no revision, and
            # the UI's watch compares revisions: against a missing one every
            # check said "something changed", so a pinned game reloaded its own
            # plan every two seconds for ever.
            "list_meta": {**meta, "source": "manual"} if snapshot is None else meta,
            "match_score": 1.0,
            "manual": snapshot is None,
        }
        return self._resolve_detail(result, entry, force)

    def _resolve_detail(self, result, entry, force):
        """Apply the same wiki details to automatic and manually pinned games."""
        if entry.get("page"):
            text = self.load_page(entry["page"], force=force, allow_fetch=force)
            if text:
                fields = parse_detail_page(text)
                result["detail"] = fields
                result["detail_pending"] = False
                if entry["page"] == "Path-of-Exile-2" and fields.get("Upscaler Inputs"):
                    result["inputs"] = fields["Upscaler Inputs"]
                names = filenames_in_text(fields.get("Filename", ""))
                # A Windows-tested page may list dxgi.dll first, even when
                # the list explicitly requires another proxy on Linux.
                for note in re.split(r"<br\s*/?>|[;\n]", entry.get("notes", ""), flags=re.I):
                    if re.search(r"\b(?:on|for) Linux\b|^\s*Linux:", note, re.I):
                        linux_names = filenames_in_text(note)
                        if len(linux_names) == 1 and re.search(r"\b(as|use|set)\b", note, re.I):
                            proxy = linux_names[0]
                            result.update(filename=proxy, alternatives=[n for n in names if n != proxy],
                                          filename_source="위키 Linux 설치 안내")
                            return result
                if names:
                    result.update(filename=names[0], alternatives=names[1:],
                                  filename_source="wiki entry")
                    return result
        notes = entry.get("notes", "")
        # Game Pass-only proxy instructions do not describe the Steam build.
        if re.search(r"\b(?:Game\s*Pass|MS Store)\b", notes, re.I) and "steam" not in notes.lower():
            return result
        names = filenames_in_text(notes)
        if names:
            result.update(filename=names[0], alternatives=names[1:],
                          filename_source="compatibility list notes")
        return result

    def recommend(self, name, extra_names=None, force=False):
        """Recommend an install filename for a game, with the evidence."""
        entries, meta = self.load_entries(force=force)
        searched = [n for n in ([name] + list(extra_names or [])) if n]
        result = {
            "matched": False,
            "searched": searched,
            "entry_count": len(entries),
            "list_available": bool(entries),
            "near_misses": [],
            "game": None,
            "page": None,
            "filename": DEFAULT_PROXY,
            "filename_source": "default",
            "alternatives": [],
            "compatibility": None,
            "inputs": None,
            "notes": None,
            "optipatcher": False,
            "wiki_url": None,
            "detail": {},
            "detail_pending": False,
            "list_meta": meta,
            "match_score": None,
        }
        if not entries:
            return result

        entry = self.match(name, entries, extra_names)
        if not entry:
            # Show what nearly matched so a wrong folder name is obvious.
            result["near_misses"] = self.near_misses(name, entries, extra_names)
            return result

        result.update(
            matched=True,
            game=entry["name"],
            # The wiki page behind this answer, so whoever asked can have it
            # refreshed behind them the same way the list is.
            page=entry["page"],
            compatibility=entry["compatibility"],
            inputs=entry["inputs"],
            notes=entry["notes"] or None,
            bridge=entry.get("bridge"),
            bridge_alternative=entry.get("bridge_alternative"),
            optipatcher=entry["optipatcher"],
            match_score=entry["match_score"],
            wiki_url=(
                f"{WIKI_HTML_BASE}/{entry['page']}" if entry["page"] else
                f"{WIKI_HTML_BASE}/Compatibility-List"
            ),
        )

        result["detail_pending"] = (
            bool(entry["page"]) and self.cached_page(entry["page"]) is None
        )

        return self._resolve_detail(result, entry, force)
