"""Update notices for the faster FSR 4.1.2 Lite builds.

Only people who downloaded one of these builds are asked about or told of a new
one. Everything is kept in settings.json on this device; the only request is a
plain read of the project's public release list.

Finding a release is not the same as trusting it. A release can be installed
once its hashes are pinned in constants.py, which takes a plugin update. Until
then it is only announced.
"""

import math
import re
import time
from datetime import date

from . import fsr4build, wiki
from .constants import FSR4_FAST_RELEASES, FSR4_FAST_REPO

RELEASES = f"https://api.github.com/repos/{FSR4_FAST_REPO}/releases?per_page=30"
DAY = 24 * 60 * 60
LATER = 3 * DAY
#: Betas, timing kits and other downloads share the list with the DLL releases.
_TAG = re.compile(r"dll-([0-9]{4})-([0-9]{2})-([0-9]{2})")
_CONTROL = re.compile(r"[\x00-\x08\x0b-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]")
NO_RELEASE = "GitHub에서 FSR 4 고속 빌드 버전을 확인하지 못했습니다."
NOT_LISTED = "이 플러그인에서 아직 검증되지 않은 버전입니다."
UNSAVED = "다운로드는 완료했지만 기록을 저장하지 못했습니다. 플러그인을 다시 열면 저장을 다시 시도합니다."
NOT_NOTED = "다운로드 기록을 저장할 수 없어 시작하지 않았습니다. 저장 공간을 확인한 뒤 다시 시도하세요."


def _text(value, limit):
    """Release text is shown as plain text and never trusted to be tidy."""
    if not isinstance(value, str):
        return ""
    value = value.encode("utf-8", "ignore").decode("utf-8").replace("\r\n", "\n")
    value = re.sub(r"\n{3,}", "\n\n", _CONTROL.sub("", value)).strip()
    return value if len(value) <= limit else value[:limit].rstrip() + "…"


def valid_tag(tag):
    match = _TAG.fullmatch(tag) if isinstance(tag, str) else None
    try:
        return bool(match and date(*map(int, match.groups())))
    except ValueError:
        return False


def page(tag):
    return f"https://github.com/{FSR4_FAST_REPO}/releases/tag/{tag}"


def newest(releases):
    """The newest finished DLL release in GitHub's answer."""
    found = [r for r in releases if isinstance(r, dict) and valid_tag(r.get("tag_name"))
             and r.get("draft") is False and r.get("prerelease") is False] if isinstance(releases, list) else []
    if not found:
        raise ValueError(NO_RELEASE)
    release = max(found, key=lambda r: r["tag_name"])
    return {"release": release["tag_name"], "title": _text(release.get("name"), 200),
            "notes": _text(release.get("body"), 1500)}


def _number(value):
    """A usable number from settings.json, where an integer can be of any size."""
    if not isinstance(value, (int, float)) or isinstance(value, bool):
        return None
    try:
        return value if math.isfinite(value) else None
    except OverflowError:
        return None


def _downloaded(value, now):
    """History holds the time of each download; anything else is not one.

    A day of leeway keeps real entries when the clock was set back a little.
    """
    value = _number(value)
    return value is not None and 0 < value <= now + DAY


class Updates:
    def __init__(self, settings, cache_dir, logger=None, now=time.time):
        self.settings = settings
        self.cache_dir = cache_dir
        self.log = logger
        self.now = now
        self._scanned = False
        #: Verified here, but settings.json could not be written. Saved later.
        self._unsaved = set()

    # -- what was downloaded here -----------------------------------------
    def record(self, build):
        """Remember a verified download. Failing to save it must not fail the install.

        Returns whether it was saved; if not, the next reading tries again.
        """
        def change(state):
            history = state["history"] = self._history(state)
            if not _downloaded(history.get(build["id"]), self.now()):
                history[build["id"]] = int(self.now())
            return state
        try:
            self.settings.update("fsr4_updates", change)
        except OSError as exc:
            self._unsaved.add(build["id"])
            if self.log:
                self.log.warning("FSR 4 download history was not saved: %s", exc)
            return False
        self._unsaved.discard(build["id"])
        return True

    @property
    def unsaved(self):
        return bool(self._unsaved)

    def begin(self, release, modes=2):
        """Note that every mode used here is about to get this release.

        One finished mode must not pass for all of them when another one fails,
        is cancelled or is cut off by a restart. Without this note that could not
        be told later, so several modes are not started then.
        """
        try:
            self.settings.update("fsr4_updates", lambda state: {**state, "batch": release})
        except OSError as exc:
            if self.log:
                self.log.warning("FSR 4 download was not noted: %s", exc)
            if modes > 1:
                raise OSError(NOT_NOTED) from exc

    @staticmethod
    def _history(state):
        history = state.get("history")
        return dict(history) if isinstance(history, dict) else {}

    def _owned(self, state):
        """The faster builds whose DLL was downloaded and verified on this device."""
        now = self.now()
        ids = {id: True for id, when in self._history(state).items() if _downloaded(when, now)}
        ids.update(dict.fromkeys(tuple(self._unsaved), True))
        return [b for b in map(fsr4build.find, ids) if b and b.get("family")]

    def _current(self, state, owned):
        """The newest release here; while a download is unfinished, that of the mode left behind."""
        modes = {}
        for build in owned:
            modes[build["variant"]] = max(build["release"], modes.get(build["variant"], ""))
        batch = state.get("batch")
        behind = [tag for tag in modes.values() if valid_tag(batch) and tag < batch]
        return min(behind) if behind else max(modes.values(), default=None)

    def _due(self, state, gpu):
        """Whether an automatic check may run now, from this state alone."""
        now, tried = self.now(), _number(state.get("tried"))
        return bool(self._owned(state) and fsr4build.gpu_family(gpu) and state.get("notify") is not False
                    and not (tried is not None and now - DAY < tried <= now))

    def _state(self):
        # Another copy of the plugin may have saved a choice or a check since.
        # An unreadable file may hold "off", so it is not replaced by defaults.
        error = self.settings.load()
        if error:
            raise OSError(error)
        # Downloads made before this history existed count as well, but only by
        # their DLL. An archive also stays when the DLL inside was refused, and
        # one archive holds both modes, so it does not prove a finished download.
        # The same goes for one whose record could not be saved before a restart.
        missing = [b for b in map(fsr4build.find, tuple(self._unsaved)) if b]
        if not self._scanned:
            self._scanned = True
            known = {b["id"] for b in self._owned(self.settings.get("fsr4_updates"))}
            missing += [b for b in fsr4build.builds() if b.get("family") and b["id"] not in known
                        and fsr4build.unpacked(b, self.cache_dir)]
        for build in missing:
            self.record(build)
        return self.settings.get("fsr4_updates")

    # -- answers ------------------------------------------------------------
    def status(self, gpu):
        state = self._state()
        now = self.now()
        family = fsr4build.gpu_family(gpu)
        owned = self._owned(state)
        pinned = FSR4_FAST_RELEASES[0][0]
        found = state.get("found") if isinstance(state.get("found"), dict) else {}
        latest = found if valid_tag(found.get("release")) and found["release"] >= pinned else {"release": pinned}
        release = latest["release"]
        current = self._current(state, owned)
        installable = release == pinned and bool(family)
        later = state.get("later") if isinstance(state.get("later"), dict) else {}
        until = _number(later.get("until"))
        checked = _number(state.get("checked"))
        eligible = bool(owned and family)
        notify = state.get("notify") is not False
        skipped = state.get("skipped") == release
        # A clock that was set back must not postpone anything for years.
        waiting = later.get("release") == release and until is not None and now < until <= now + LATER
        new = bool(current and release > current)
        return {
            "eligible": eligible, "supported": bool(family), "notify": notify,
            "checked": checked, "current": current,
            "latest": {"release": release, "title": _text(latest.get("title"), 200),
                       "notes": _text(latest.get("notes"), 1500), "url": page(release),
                       "installable": installable},
            "new": new, "skipped": skipped, "later": waiting,
            "announce": eligible and notify and new and not skipped and not waiting,
            "due": self._due(state, gpu),
        }

    def check(self, automatic_for=None):
        """One request. Returns an error message; earlier results are kept.

        With a GPU this is the automatic check, which the saved state can refuse.
        """
        self._state()
        allowed = []

        def begin(state):
            # Decided on what is on disk, in the same save that uses up the day.
            if automatic_for is not None and not self._due(state, automatic_for):
                return state
            allowed.append(True)
            return {**state, "tried": int(self.now())}
        # Saved first, so a cut or unsaved check cannot repeat on every opening.
        self.settings.update("fsr4_updates", begin)
        if not allowed:
            return None
        try:
            found = newest(wiki.download_json(RELEASES, timeout=12, require_verified=True))
        except Exception as exc:
            if self.log:
                self.log.warning("FSR 4 release check failed: %s", exc)
            return NO_RELEASE
        self.settings.update("fsr4_updates", lambda state: {**state, "found": found, "checked": int(self.now())})
        return None

    def choose(self, action, release=None):
        if action in ("skip", "later") and not valid_tag(release):
            raise ValueError(NO_RELEASE)

        def change(state):
            if action in ("on", "off"):
                state["notify"] = action == "on"
            elif action == "skip":
                state["skipped"] = release
            elif action == "later":
                state["later"] = {"release": release, "until": int(self.now() + LATER)}
            elif action == "resume":
                state.pop("skipped", None)
                state.pop("later", None)
            else:
                raise ValueError(f"unknown action: {action}")
            return state
        self.settings.update("fsr4_updates", change)

    def to_download(self, gpu, release):
        """The pinned builds of the newest release, in the modes used here so far."""
        status = self.status(gpu)
        if not status["eligible"] or release != FSR4_FAST_RELEASES[0][0]:
            raise ValueError(NOT_LISTED)
        used = {b["variant"] for b in self._owned(self._state())}
        return [fsr4build.find(c["id"]) for c in fsr4build.choices(gpu) if c["variant"] in used]
