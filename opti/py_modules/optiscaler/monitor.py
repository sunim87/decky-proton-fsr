"""Report evidence in the last OptiScaler log independently of INI settings.

The file may be from a previous launch, and creation attempts or lists of
available FFX providers are not proof that a particular model was used.
"""

from collections import deque
import hashlib
import json
import os
import re
import stat
from pathlib import Path

from .constants import INI_NAME, LOG_NAME
from .inifile import IniFile
from .schema import SCHEMA

MAX_BYTES = 512 * 1024
LINE_PREFIX = (
    r"(?:\[(\d{2}:\d{2}:\d{2}\.\d+)\]\s+\[([TDIWEC])\]|"
    r"(\d{2}:\d{2}:\d{2}\.\d+)\s+([TDIWEC]))\s+"
)
LINE_RE = re.compile(r"^" + LINE_PREFIX + r"(.*)$")
# OptiScaler 0.9.5 dllmain.cpp emits a warning-level version banner, followed
# later by the INFO marker. Only the latter is evidence of completed startup.
BANNER = re.compile(r"OptiScaler v(\d+\.\d+\.\d+[\w.-]*)(?: \([^()\n]*\))* loaded")
BANNER_LINE = re.compile(rb"(?:\xef\xbb\xbf)?" + (LINE_PREFIX + BANNER.pattern).encode() + rb"\s*$")
SHUTDOWN = ("DLL_PROCESS_DETACH", "Unloading OptiScaler")
SESSION_MARKERS = (" loaded", "Init done", *SHUTDOWN)
ATTEMPT = re.compile(r"(?:Creating new (.{1,80}?) upscaler|changing backend to (.{1,80}))$")
CHANGED = re.compile(r"init successful for (.{1,80}?), upscaler changed$")
FAILURE = re.compile(r"init failed with (.{1,80}?) feature$|Upscaler can't created$|CreateFeature failed(?:, returning to .+ upscaler)?$")
# NVNGX DX11 calls an upscaler a "feature". Only accept the upscalers
# selectable for this API, excluding DLSSD ray reconstruction.
DX11_FEATURE = re.compile(r"\b(Creating new|Can't create) ([a-zA-Z0-9_]+) feature$")
DX11_BACKENDS = frozenset(SCHEMA["Upscalers", "Dx11Upscaler"]["options"])
DRIVER = re.compile(r"\b(amd(?:xc|vk)ffx64\.dll) loaded from .+", re.I)

# Ordered: later matches overwrite earlier ones, so the newest state wins.
FACTS = [
    ("wine", re.compile(r"Running on Wine (.+?)!")),
    ("proxy", re.compile(r"OptiScaler working as (?:native upscaler: )?([\w-]+\.(?:dll|asi))(?=,|$)", re.I)),
    ("game_exe", re.compile(r"Game's Exe:\s*(.+)")),
    ("game_name", re.compile(r"Game Name:\s*(.+)")),
    ("game_version", re.compile(r"Game Version:\s*(.+)")),
    ("gpu", re.compile(r"Adapter Desc:\s*(.+)")),
]

# Some log entries describe a failed attempt or a disabled setting.
NEGATIVE_EVENT = re.compile(
    r"\b(?:no|not|never|failed|failure|false|disabled|unavailable|unsupported)\b"
    r"|\b(?:enabled|created|initialized)\s*[:=]\s*(?:0|off)\b", re.I,
)
# These are recorded events, not a claim that FG remains enabled.
FG_EVENT = r" .*\b(?:created|initialized|enabled)\b"
FG_SIGNALS = [
    ("XeFG", re.compile(r"\bXeFG (?:swapchain|context) created\b")),
    ("Nukem's dlssg-to-fsr3", re.compile(r"\bNukem's initialized\b")),
    ("FSR FG", re.compile(r"\bFSR(?:3)?\s*FG" + FG_EVENT, re.I)),
    ("OptiFG", re.compile(r"\bOptiFG" + FG_EVENT, re.I)),
    ("DLSSG via Streamline", re.compile(r"\bDLSSG" + FG_EVENT, re.I)),
]

LEVELS = {"T": "trace", "D": "debug", "I": "info", "W": "warning", "E": "error", "C": "critical"}

# Log lines that have a known cause worth explaining rather than just showing.
HINTS = [
    (
        re.compile(r"Failed to load amd(?:xc|vk)ffx64\.dll", re.I),
        "AMD FSR 드라이버를 불러오지 못한 기록이 있습니다. 설치 화면에서 FSR 4 파일과 경로를 확인하세요.",
    ),
    (
        re.compile(r"Failed to load.*nvngx", re.I),
        "nvngx 로드 실패 기록이 있습니다. DLSS 입력을 쓰는 게임이라면 GPU 위장 설정을 확인하세요.",
    ),
    (
        re.compile(r"No supported.*(upscaler|feature)", re.I),
        "지원하는 업스케일러를 찾지 못했습니다. 게임의 업스케일링 설정과 Steam 시작 옵션의 DLL 이름을 확인하세요.",
    ),
]


def _log_window(handle, size, max_bytes):
    start = max(0, size - max_bytes - 1)
    handle.seek(start)
    data = handle.read(size - start)
    if len(data) != size - start:
        raise OSError("읽는 동안 로그 파일이 변경되었습니다.")
    return data


def _log_revision(metadata, size, data):
    # Remember the bytes used for this preview, not later appends.
    identity = f"{metadata.st_dev}:{metadata.st_ino}:".encode()
    return f"{size}:" + hashlib.sha256(identity + data).hexdigest()


def _banner_offset(row):
    if b"OptiScaler v" in row:
        banner = BANNER_LINE.search(row)
        if banner and (banner[2] or banner[4]) in (b"I", b"W"):
            return banner.start()
    return None


def _visible_bytes(data, max_bytes):
    if len(data) > max_bytes:
        first, _, rest = data.partition(b"\n")
        # The clipped row may still contain the next run's entire banner.
        offset = _banner_offset(first)
        return data[offset:] if offset else rest
    return data


def _decode_window(data, max_bytes):
    return _visible_bytes(data, max_bytes).decode("utf-8", errors="replace")


def tail(path, max_bytes=MAX_BYTES):
    """Bound reads even when a game is appending data while we read."""
    with open(path, "rb") as handle:
        size = os.fstat(handle.fileno()).st_size
        return _decode_window(_log_window(handle, size, max_bytes), max_bytes)


def _log_rows(text):
    """Keep real byte positions even if the previous run left a partial line."""
    data = text if isinstance(text, bytes) else text.encode("utf-8")
    rows = data.splitlines(keepends=True)
    if b"OptiScaler v" in data:
        for idx in range(len(rows) - 1, -1, -1):
            row = rows[idx]
            offset = _banner_offset(row)
            if offset is not None:
                # Discard a broken UTF-8 prefix before decoding the banner.
                rows[idx] = row[offset:]
                break
    return rows, [row.decode("utf-8", errors="replace") for row in rows]


def _latest_session(raw_lines):
    """Return first row, version and launch marker row in a visible log window."""
    # Appended sessions must not inherit a previous game's successful startup.
    init_at = None
    for idx in range(len(raw_lines) - 1, -1, -1):
        raw = raw_lines[idx]
        if not raw.rstrip().endswith(SESSION_MARKERS):
            continue
        m = LINE_RE.match(raw.lstrip("\ufeff"))
        if not m or (m[2] or m[4]) not in ("I", "W"):
            continue
        message = m[5].strip()
        if banner := BANNER.fullmatch(message):
            return idx, banner[1], idx
        if (m[2] or m[4]) == "I":
            if message == "Init done":
                init_at = idx
            elif init_at is not None and message in SHUTDOWN:
                # Another launch initialized after teardown without a visible banner.
                return idx + 1, None, init_at
    return 0, None, None


def _window_session(data, max_bytes):
    # A second identical banner may begin on the same physical line. Compare
    # byte positions from the common start of the two windows, not row numbers.
    rows, lines = _log_rows(_visible_bytes(data, max_bytes))
    _, version, marker = _latest_session(lines)
    if marker is not None:
        return len(data) - sum(map(len, rows[marker:])), version
    return None


def parse_log(text, recent=80, *, metadata=None):
    """Summarize the latest visible session, newest event per field."""
    state = dict.fromkeys([key for key, _ in FACTS] + [
        "upscaler", "upscaler_event", "optiscaler_version", "startup", "driver",
    ])
    counts = {name: 0 for name in LEVELS.values()}
    fg_paths = []
    problems = deque(maxlen=25)
    lines = deque(maxlen=recent)
    hints = []
    # An incomplete UTF-8 sequence or local-codepage game name can decode
    # into one or more replacement characters. Positions must use the bytes
    # on disk, otherwise an ordinary append looks like a different launch.
    byte_lines, raw_lines = _log_rows(text)
    start, version, marker = _latest_session(raw_lines)
    if version:
        state.update(optiscaler_version=version, startup="loaded")
    session = None
    if marker is not None and metadata is not None:
        # Absolute byte position, independent of appends or the moving tail.
        # Two launches can have the same timestamp, version, and DLL.
        suffix_length = sum(map(len, byte_lines[marker:]))
        position = metadata.st_size - suffix_length
        session = _log_revision(metadata, position, raw_lines[marker].strip().encode("utf-8"))

    for idx in range(start, len(raw_lines)):
        raw = raw_lines[idx].lstrip("\ufeff")
        m = LINE_RE.match(raw)
        if m:
            timestamp, level, message = m[1] or m[3], LEVELS[m[2] or m[4]], m[5].strip()
        else:
            timestamp, level, message = None, "info", raw.strip()
        if not message:
            continue

        if idx == start and state["startup"] == "loaded":
            level = "info"  # the normal banner is not a diagnostic issue
        counts[level] += 1
        entry = {"time": timestamp, "level": level, "message": message[:1024]}
        lines.append(entry)
        if level in ("error", "critical", "warning"):
            problems.append(entry)
        for pattern, explanation in HINTS:
            if explanation not in hints and pattern.search(message):
                hints.append(explanation)

        if not m:
            continue
        if level == "info" and message == "Init done":
            state["startup"] = "initialized"
        elif level == "info" and message in SHUTDOWN:
            state["startup"] = "ended"
        feature = DX11_FEATURE.search(message) if message.endswith(" feature") else None
        if feature and feature[2].lower() not in DX11_BACKENDS:
            feature = None
        if feature and feature[1] == "Can't create" and level in ("error", "critical"):
            state.update(upscaler=feature[2], upscaler_event="failed")
        elif failure := FAILURE.search(message):
            # A generic failure may fall back to the last successful backend.
            # Only attribute it to a named attempt or an explicit failure.
            if failure[1] or state["upscaler_event"] not in ("attempt", "failed"):
                state["upscaler"] = failure[1]
            state["upscaler_event"] = "failed"
        if level not in ("debug", "info"):
            continue
        driver = DRIVER.search(message)
        affirmative = not NEGATIVE_EVENT.search(message[:driver.start()] if driver else message)
        if affirmative and (change := CHANGED.search(message)):
            state.update(upscaler=change[1], upscaler_event="changed")
        elif affirmative and (attempt := ATTEMPT.search(message)):
            state.update(upscaler=attempt[1] or attempt[2], upscaler_event="attempt")
        elif affirmative and feature and feature[1] == "Creating new":
            state.update(upscaler=feature[2], upscaler_event="attempt")
        if affirmative and driver:
            state["driver"] = driver[1]
        for key, pattern in FACTS:
            found = pattern.search(message)
            if found and (key != "proxy" or affirmative):
                state[key] = found.group(1).strip()[:256]
        for label, pattern in FG_SIGNALS:
            if affirmative and "?" not in message and pattern.search(message) and label not in fg_paths:
                fg_paths.append(label)

    return {
        "state": state, "counts": counts, "frame_generation": fg_paths,
        **({"log_session": session} if session else {}),
        "problems": list(problems), "recent": list(lines),
        "hints": hints, "total_lines": sum(counts.values()),
    }


def _toggle(value):
    return {"1": "true", "0": "false"}.get(value, value.lower())


def _other_log_mode(settings):
    # Never follow a user-provided location for reading or truncation.
    name = settings.get("LogFileName", "auto").strip().replace("\\", "/")
    separate = _toggle(settings.get("SingleFile", "auto")) == "false"
    if name.lower() not in ("", "auto") and name not in (LOG_NAME, "./"+LOG_NAME):
        return "custom_session" if separate else "custom"
    if separate:
        return "session"
    return None


def logging_revision(installation, settings):
    """No paths or other INI fields are needed by the logging toggle."""
    choices = [settings.get(key) for key in ("LogToFile", "LogLevel", "SingleFile", "LogFileName")]
    return hashlib.sha256(json.dumps([installation, choices]).encode()).hexdigest()


def status(target_dir, *, installation=None):
    """Full monitoring snapshot for an install directory."""
    target = Path(target_dir)
    log_path = target / LOG_NAME
    ini_path = target / INI_NAME

    report = {
        "path": str(target),
        "log_path": str(log_path),
        "log_present": False,
        "log_size": 0,
        "log_modified": None,
        "logging_enabled": None,
        "state": {},
        "counts": {},
        "frame_generation": [],
        "problems": [],
        "recent": [],
        "hints": [],
        "configured": {},
    }

    ini_mtime = None
    try:
        if not ini_path.is_file():
            raise FileNotFoundError
        ini_mtime = ini_path.stat().st_mtime_ns
        ini = IniFile(ini_path)
        values = ini.to_dict()
        if not ini.has_settings(values):
            report["config_error"] = ini.read_error or "OptiScaler.ini에 읽을 수 있는 설정이 없습니다. 설치 상태를 확인하세요."
    except FileNotFoundError:
        report["config_error"] = "OptiScaler.ini 파일이 없습니다. 설치 상태를 확인하세요."
    except (OSError, ValueError):
        report["config_error"] = "OptiScaler.ini를 읽지 못했습니다. 파일 접근 권한을 확인하세요."
    else:
        if not report.get("config_error"):
            settings = values.get("Log", {})
            report["logging_enabled"] = _toggle(settings.get("LogToFile", "auto"))
            if installation:
                report["logging_revision"] = logging_revision(installation, settings)
            fsr = values.get("FSR", {})
            model = fsr.get("Fsr4Model", fsr.get("Fsr4ForceEnableInt8", "auto"))
            report["configured"] = {
                "fsr4_int8": "FP8" if model == "0" and "Fsr4Model" in fsr else model,
                "fg_enabled": _toggle(values.get("FrameGen", {}).get("Enabled", "auto")),
                "fg_input": values.get("FrameGen", {}).get("FGInput", "auto"),
                "fg_output": values.get("FrameGen", {}).get("FGOutput", "auto"),
                "dx11_upscaler": values.get("Upscalers", {}).get("Dx11Upscaler", "auto"),
                "dx12_upscaler": values.get("Upscalers", {}).get("Dx12Upscaler", "auto"),
                "vulkan_upscaler": values.get("Upscalers", {}).get("VulkanUpscaler", "auto"),
                "framerate_limit": values.get("Framerate", {}).get("FramerateLimit", "auto"),
                "output_scaling": _toggle(values.get("OutputScaling", {}).get("Enabled", "auto")),
                "sharpness_override": _toggle(values.get("Sharpness", {}).get("OverrideSharpness", "auto")),
            }

            mode = _other_log_mode(settings)
            if mode:
                report["log_mode"] = mode
                return report

    try:
        if not log_path.is_file():
            return report
        report["log_present"] = True
        with log_path.open("rb", buffering=0) as handle:
            metadata = os.fstat(handle.fileno())
            data = _log_window(handle, metadata.st_size, MAX_BYTES)
            current = log_path.stat()
            # A longer file may have been truncated and rewritten in place.
            # Only recheck the bounded window if it grew during this read.
            if (not os.path.samestat(metadata, current) or current.st_size < metadata.st_size
                    or (current.st_size == metadata.st_size and current.st_mtime_ns != metadata.st_mtime_ns)
                    or (current.st_size > metadata.st_size
                        and _log_window(handle, metadata.st_size, MAX_BYTES) != data)):
                raise OSError("읽는 동안 로그 파일이 변경되었습니다. 다시 확인하세요.")
        report["log_file_id"] = _log_revision(metadata, 0, b"")
        # A shared log can be inspected, but clear_log cannot truncate it.
        if metadata.st_nlink == current.st_nlink == 1 and not log_path.is_symlink():
            report["log_revision"] = _log_revision(metadata, metadata.st_size, data)
        report["log_size"] = metadata.st_size
        report["log_modified"] = metadata.st_mtime
        report["log_partial"] = metadata.st_size > MAX_BYTES
        report["older_than_ini"] = ini_mtime is not None and ini_mtime > metadata.st_mtime_ns
        report.update(parse_log(_visible_bytes(data, MAX_BYTES), metadata=metadata))
    except FileNotFoundError:
        report["log_present"] = False
    except OSError as exc:
        report["error"] = str(exc)
    return report


def clear_log(target_dir, revision=None):
    log_path = Path(target_dir) / LOG_NAME
    if _other_log_mode(IniFile(Path(target_dir) / INI_NAME).to_dict().get("Log", {})):
        return False
    # Avoid truncating a linked file or a device, even if the path changes
    # between opening and the check. Linux supports O_NOFOLLOW.
    if log_path.is_symlink() or not log_path.is_file():
        return False
    flags = os.O_RDWR | getattr(os, "O_BINARY", 0) | getattr(os, "O_NOFOLLOW", 0)
    fd = os.open(log_path, flags)
    try:
        metadata = os.fstat(fd)
        if not stat.S_ISREG(metadata.st_mode) or metadata.st_nlink != 1:
            return False
        if revision is not None:
            if not isinstance(revision, str) or not re.fullmatch(r"[0-9]{1,20}:[0-9a-f]{64}", revision):
                return False
            end = int(revision.split(":", 1)[0])
            if not end or metadata.st_size < end:
                return False
            extra = metadata.st_size - end
            if extra > MAX_BYTES:
                return False  # require a fresh preview instead of scanning an unbounded append
            with os.fdopen(fd, "rb", closefd=False) as handle:
                data = _log_window(handle, end, MAX_BYTES)
                if revision != _log_revision(metadata, end, data):
                    return False
                if extra:
                    # A game can append a whole new launch to the existing
                    # log before the next poll. Include a split last line.
                    added = handle.read(extra)
                    if len(added) != extra:
                        return False
                    prior = _window_session(data, MAX_BYTES)
                    if prior != _window_session(data + added, MAX_BYTES + extra):
                        return False
            latest = os.fstat(fd)
            if latest.st_size != metadata.st_size or latest.st_mtime_ns != metadata.st_mtime_ns:
                return False
        # A rotation can leave the original descriptor valid while the path
        # points at another file. Never truncate a now-archived log.
        try:
            current = log_path.lstat()
        except FileNotFoundError:
            return False
        if (not os.path.samestat(metadata, current) or current.st_nlink != 1
                or current.st_size != metadata.st_size or current.st_mtime_ns != metadata.st_mtime_ns):
            return False
        os.ftruncate(fd, 0)
        return True
    finally:
        os.close(fd)
