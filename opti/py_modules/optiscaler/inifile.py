"""Minimal INI reader/writer that preserves comments, ordering and spacing.

OptiScaler.ini is ~1400 lines of documentation interleaved with keys. Python's
ConfigParser would discard all of it on write, so we edit lines in place and
only ever touch the ``Key=Value`` line that actually changes.
"""

import codecs
import hashlib
import os
import re
import stat
import tempfile
from contextvars import ContextVar
from functools import lru_cache
from pathlib import Path

# Random token of the running game folder operation, see recovery.py.
operation = ContextVar("optiscaler_operation", default=None)
# Files in which it and the operations around it list what they write.
records = ContextVar("optiscaler_records", default=())


def temporary(kind):
    """Prefix for a temporary name, which a recovery can trace to the operation."""
    token = operation.get()
    return f".decky-{kind}-{token}-" if token else f".decky-{kind}-"


def sync_directory(folder):
    """A rename only survives a power loss once its folder is on disk."""
    if os.name == "nt":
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


def record_write(data):
    """Note settings before they are published, so an edit made later is not taken for ours."""
    for path in records.get():
        flags = os.O_WRONLY | os.O_APPEND | os.O_CREAT | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_BINARY", 0)
        fd = os.open(path, flags, 0o600)
        with open(fd, "ab") as stream:
            stream.write(hashlib.sha256(data).hexdigest().encode() + b"\n")
            stream.flush()
            os.fsync(fd)


# Pasting another INI can leave its BOM on the next section header. Keep
# the marker in the original line without merging that section into ours.
SECTION_RE = re.compile(r"^[\s\ufeff]*\[([^\]]*)\]\s*(?:[;#].*)?$")
# Quoted paths may contain comment markers. Apostrophes inside words
# (Dragon's Dogma or player's note) cannot open or close a quoted path.
_VALUE_TOKENS = re.compile(r"""(?<!\w)'(?:[^']|(?<=\w)'(?=\w))*'(?!\w)|"[^"]*"|(?<=[ \t])[;#]""")

# UTF-32 LE's marker starts with the same two bytes as UTF-16 LE's.
_ENCODINGS = (
    (codecs.BOM_UTF32_LE, "utf-32-le"), (codecs.BOM_UTF32_BE, "utf-32-be"),
    (codecs.BOM_UTF16_LE, "utf-16-le"), (codecs.BOM_UTF16_BE, "utf-16-be"),
    (codecs.BOM_UTF8, "utf-8"),
)


_LEGACY_BYTE = re.compile(r"[\udc80-\udcff]")


@lru_cache(maxsize=1)
def _known_names():
    """Case-folded names of OptiScaler's own sections and options."""
    from . import nightly, schema
    sections, keys = {}, {}
    for section, key in (*schema.SCHEMA, *schema.V10_OVERRIDES, *nightly._MOVED.values(),
                         ("FSR", "Fsr4GpuSupport"), ("FSR", "Fsr4Model")):
        sections.setdefault(section.casefold(), section)
        keys.setdefault((section.casefold(), key.casefold()), key)
    return sections, keys


@lru_cache(maxsize=1)
def _list_names():
    from . import schema
    return {name for name, meta in schema.V10_OVERRIDES.items() if meta["type"] == "list"}


# OptiScaler reads only true, false and auto here. Anything else, including
# "true ; my note", leaves the option at its default.
# The only value the plugin ever sets on its own with a note.
_AUTOMATIC_VALUE = "true"
_STRICT_SWITCHES = {("Plugins", "LoadReshade"), ("Menu", "CustomTabEnabled")}


def _switch_parts(raw):
    """Split a strict switch into padding, value and trailing spaces, and the note after it."""
    note = re.search("[;#]", raw)
    body, note = (raw[:note.start()], raw[note.start():]) if note else (raw, "")
    value = body.strip(" \t")
    if not value:
        return body, "", "", note
    start = body.index(value)
    return body[:start], value, body[start + len(value):], note


def _read_value(section, key, raw):
    """What the panels show for an assignment of a canonical name."""
    if (section, key) in _STRICT_SWITCHES:
        value = raw.strip(" \t")
        # The game ignores an unusable value, so it is not a setting of the user.
        return value if value.lower() in ("true", "false", "auto") else "auto"
    return _display_value(_option_parts(section, key, raw)[1])


def _section_name(section):
    """OptiScaler ignores case. Use one spelling for its names and leave others alone."""
    return _known_names()[0].get(section.casefold(), section)


def _key_name(section, key):
    return _known_names()[1].get((section.casefold(), key.casefold()), key)


def option_name(section, key):
    """The spelling under which the panels and the schema list an option."""
    section = _section_name(section)
    return section, _key_name(section, key)


def _display_value(value):
    # Keep undecodable bytes in self.lines, never in a UTF-8 RPC response.
    return _LEGACY_BYTE.sub("\ufffd", value)


def _file_id(info):
    return (info.st_dev, info.st_ino) if info else None


class IniConflict(OSError):
    """The original changed independently of the file operation being rolled back."""
    def __init__(self, path):
        self.path = path.parent.resolve() / path.name
        super().__init__(f"설정 파일이 변경되었습니다. 다시 확인하세요. (INI file changed while editing: {path})")


def _require_unchanged(path, expected, expected_id):
    try:
        current = path.read_bytes()
        current_id = _file_id(path.stat())
    except FileNotFoundError:
        current = current_id = None
    if current != expected or current_id != expected_id:
        raise IniConflict(path)


def _value_parts(raw):
    """Split text after '=' into padding, value and trailing spaces/comment."""
    end = len(raw)
    for token in _VALUE_TOKENS.finditer(raw):
        if token.group() in (";", "#"):
            end = token.start()
            break
    body = raw[:end]
    left = len(body) - len(body.lstrip())
    right = len(body.rstrip())
    if not right:
        # An empty assignment may have only spaces separating it from a note.
        return body, "", raw if end < len(raw) else ""
    return body[:left], body[left:right], raw[right:]


def _option_parts(section, key, raw):
    """Value parts of a canonical name.

    OptiScaler has no notes after a value. "theme ; mine" is one entry of a list
    that matches nothing, so calling theme selected would be wrong. Only the
    spaces and tabs around a list are not part of it.
    """
    if (section, key) not in _list_names():
        return _value_parts(raw)
    value = raw.strip(" \t")
    left = raw[:len(raw) - len(raw.lstrip(" \t"))]
    return left, value, raw[len(left) + len(value):]


class IniFile:
    def __init__(self, path):
        self.path = Path(path)
        self._loaded_path = self.path
        self.lines = []
        self.newline = "\n"
        self._endings = []
        self._original = None
        self._original_id = None
        self._bom = b""
        self._codec = "utf-8"
        self.read_error = None
        self._load()

    def _load(self):
        try:
            with self.path.open("rb") as stream:
                self._original = stream.read()
                self._original_id = _file_id(os.fstat(stream.fileno()))
        except FileNotFoundError:
            return
        for marker, codec in _ENCODINGS:
            if self._original.startswith(marker):
                self._bom, self._codec = marker, codec
                break
        # Preserve legacy bytes in comments and mixed line endings, including
        # an unterminated last line. Text mode would translate CRLF twice.
        errors = "surrogateescape" if self._codec == "utf-8" else "strict"
        try:
            text = self._original[len(self._bom):].decode(self._codec, errors=errors)
        except UnicodeDecodeError:
            self.read_error = "OptiScaler.ini의 문자 인코딩을 읽을 수 없습니다. 원본 파일을 확인하세요."
            return
        if "\x00" in text:
            self.read_error = "OptiScaler.ini에 널 문자가 포함되어 있습니다. 파일 형식과 인코딩을 확인하세요."
            return
        parts = re.split(r"(\r\n?|\n)", text)
        self.lines = parts[::2]
        self._endings = parts[1::2]
        if self._endings:
            self.newline = self._endings[0]
        if self.lines[-1]:
            self._endings.append("")
        else:
            self.lines.pop()

    # -- reading ---------------------------------------------------------
    def to_dict(self):
        """Return {section: {key: value}}. The last assignment wins, in any spelling of a known name."""
        return self.parse(self.lines)

    @staticmethod
    def parse(lines):
        out = {}
        section = None
        for line in lines:
            if line.lstrip().startswith((";", "#")):
                continue
            m = SECTION_RE.match(line)
            if m:
                section = m.group(1)
                # Invalid identifiers cannot be edited through Decky. Do not
                # merge them with a real name or with the previous section.
                if not section.strip() or _LEGACY_BYTE.search(section):
                    section = None
                else:
                    section = _section_name(section)
                    out.setdefault(section, {})
                continue
            if "=" in line and section is not None:
                key, raw = line.split("=", 1)
                if not _LEGACY_BYTE.search(key):
                    name = _key_name(section, key.strip())
                    out[section][name] = _read_value(section, name, raw)
        return out

    def get(self, section, key, default=None):
        return self.to_dict().get(section, {}).get(key, default)

    def has_settings(self, values=None):
        """A valid section needs at least one named key, even if its value is empty."""
        if values is None:
            values = self.to_dict()
        return any(section.strip() and any(fields) for section, fields in values.items())

    @staticmethod
    def _assigns(line, section, key):
        return ("=" in line and not line.lstrip().startswith((";", "#"))
                and _key_name(section, line.partition("=")[0].strip()) == key)

    # -- writing ---------------------------------------------------------
    def remove(self, section, key):
        """Take every assignment of one option out again."""
        if self.read_error:
            raise ValueError(self.read_error)
        section, key = _section_name(section), _key_name(section, key)
        inside, found = False, []
        for index, line in enumerate(self.lines):
            if m := SECTION_RE.match(line):
                inside = _section_name(m.group(1)) == section
            elif inside and self._assigns(line, section, key):
                found.append(index)
        for index in reversed(found):
            del self.lines[index], self._endings[index]

    @staticmethod
    def _automatic_note(section, key):
        return "; Decky set {}.{} automatically for v10".format(*option_name(section, key))

    def _notes(self, section, key):
        start = self._automatic_note(section, key)
        return [i for i, line in enumerate(self.lines) if line.strip().startswith(start)]

    def _assignment(self, section, key):
        """Line of the assignment that counts, which is the last one."""
        section, key = _section_name(section), _key_name(section, key)
        inside, found = False, None
        for index, line in enumerate(self.lines):
            if m := SECTION_RE.match(line):
                inside = _section_name(m.group(1)) == section
            elif inside and self._assigns(line, section, key):
                found = index
        return found

    def automatic(self, section, key):
        """The value 0.9.5 had before ``set_automatic``, or None if it is the user's own.

        Other programs edit this file and leave comments alone. The note only
        speaks for the assignment right below it, while that still holds the
        value that was written with it.
        """
        notes = self._notes(section, key)
        index = self._assignment(section, key) if notes else None
        if index is None or self.get(*option_name(section, key)) != _AUTOMATIC_VALUE:
            return None
        while index and (not self.lines[index - 1].strip() or self.lines[index - 1].lstrip().startswith((";", "#"))):
            index -= 1
            if index in notes:
                match = re.search(r"\(0\.9\.5: (auto|true|false)\)", self.lines[index])
                return match and match[1]
        return None

    def set_automatic(self, section, key, before="auto"):
        """Switch an option on that nobody asked for, with a note so that it can be taken back.

        The note is a comment in the same file. It stays with the value through
        edits, updates and a removal, and ``set`` drops it with the next change.
        """
        self.set(section, key, _AUTOMATIC_VALUE)
        self.keep(section, key)
        self._insert(self._assignment(section, key), [
            f"{self._automatic_note(section, key)} (0.9.5: {before}). Delete this line to keep the value."])

    def keep(self, section, key):
        """Treat the current value as the user's choice."""
        for index in reversed(self._notes(section, key)):
            del self.lines[index], self._endings[index]

    def drop_stale_note(self, section, key):
        """Forget a note that no longer fits. True if there was one."""
        if not self._notes(section, key) or self.automatic(section, key) is not None:
            return False
        self.keep(section, key)
        return True

    def _insert(self, index, lines):
        endings = [self.newline] * len(lines)
        if index == len(self.lines) and self._endings and not self._endings[-1]:
            self._endings[-1] = self.newline
            endings[-1] = ""
        self.lines[index:index] = lines
        self._endings[index:index] = endings

    def set(self, section, key, value):
        """Set section/key to value, creating either if needed."""
        if self.read_error:
            raise ValueError(self.read_error)
        value = "auto" if value is None else str(value)
        if any(re.search(r"[\r\n\x00]", part) for part in (section, key, value)):
            raise ValueError("INI settings must fit on a single line")
        if any(re.search(r"[\ud800-\udfff]", part) for part in (section, key, value)):
            raise ValueError("INI 설정에 읽을 수 없는 문자가 있습니다.")
        if (not section.strip() or "]" in section or not key or key != key.strip()
                or key.startswith((";", "#")) or "=" in key or SECTION_RE.match(key + "=")):
            raise ValueError("INI 섹션 이름 또는 항목 이름을 확인하세요.")
        known_section, known_key = _section_name(section), _key_name(section, key)
        if self._notes(known_section, known_key) and self.get(known_section, known_key) != value:
            self.keep(known_section, known_key)
        in_section = False
        section_end = None
        effective = None

        # Read and write the same assignment, even across repeated sections.
        for idx, line in enumerate(self.lines):
            m = SECTION_RE.match(line)
            if m:
                if in_section:
                    section_end = idx
                in_section = _section_name(m.group(1)) == known_section
            elif in_section and self._assigns(line, known_section, known_key):
                effective = idx

        if effective is not None and (known_section, known_key) in _STRICT_SWITCHES:
            self._set_switch(effective, value)
            return
        name, left, right = key, "", ""
        if effective is not None:
            name, raw = self.lines[effective].split("=", 1)
            left, old, right = _option_parts(known_section, known_key, raw)
            if _display_value(old) == value:
                return
            if value and right.startswith((";", "#")):
                right = " " + right  # An empty value leaves its padding before the note.
            if _LEGACY_BYTE.search(old) and "\ufffd" in value:
                raise ValueError("기존 값에 읽을 수 없는 문자가 있습니다. 새 값을 모두 입력하세요.")
        raw = left + value + right
        listed = (known_section, known_key) in _list_names()
        if _option_parts(known_section, known_key, raw)[1] != (value if listed else value.strip()):
            raise ValueError("설정값 일부가 주석으로 해석됩니다. 경로를 큰따옴표로 감싸세요.")
        assignment = f"{name}={raw}"
        if effective is not None:
            self.lines[effective] = assignment
            return

        if in_section:
            section_end = len(self.lines)
        if section_end is not None:
            while section_end > 0 and not self.lines[section_end - 1].strip():
                section_end -= 1
            self._insert(section_end, [assignment])
            return

        spacer = [""] if self.lines and self.lines[-1].strip() else []
        self._insert(len(self.lines), spacer + [f"[{section}]", assignment])

    def _set_switch(self, index, value):
        """Write a value the game accepts. A note behind the old one moves to its own line above."""
        name, raw = self.lines[index].split("=", 1)
        if raw.strip(" \t") == value:
            return
        left, _, right, note = _switch_parts(raw)
        if value.strip(" \t").lower() not in ("true", "false", "auto"):
            raise ValueError("설정값은 true, false 또는 auto여야 합니다.")
        self.lines[index] = f"{name}={left}{value}{'' if note else right}"
        if note:
            indent = name[:len(name) - len(name.lstrip())]
            self._insert(index, [indent + note])

    def update_flat(self, changes):
        """Update all occurrences in a sectionless file such as re2_fw_config.txt."""
        if self.read_error:
            raise ValueError(self.read_error.replace("OptiScaler.ini", self.path.name))
        for key, value in changes.items():
            if not key or any(c in key + value for c in "\r\n\x00") or "=" in key:
                raise ValueError("설정 이름과 값을 확인하세요.")
        found = set()
        for index, line in enumerate(self.lines):
            field, sep, raw = line.partition("=")
            key = field.strip()
            if not sep or key not in changes:
                continue
            prefix, _, suffix = _value_parts(raw)
            self.lines[index] = field + "=" + prefix + changes[key] + suffix
            found.add(key)
        missing = [f"{k}={v}" for k, v in changes.items() if k not in found]
        if missing:
            self._insert(len(self.lines), missing)

    def update(self, changes):
        """Apply {(section, key): value} or {section: {key: value}}."""
        if not changes:
            return
        first = next(iter(changes))
        if isinstance(first, tuple):
            for (section, key), value in changes.items():
                self.set(section, key, value)
        else:
            for section, entries in changes.items():
                for key, value in entries.items():
                    self.set(section, key, value)

    def require_unchanged(self):
        """Check the loaded file before an operation that can replace or delete it."""
        _require_unchanged(self._loaded_path, self._original, self._original_id)

    def save(self, *, before_commit=None):
        """Verify optional external dependencies after staging, before the final file checks."""
        if self.read_error:
            raise ValueError(self.read_error)
        text = "".join(
            line + (self._endings[i] if i < len(self._endings) else self.newline)
            for i, line in enumerate(self.lines)
        )
        data = self._bom + text.encode(self._codec, errors="surrogateescape")
        # Installer transactions point .path at a new staging file. Save-as
        # must create it even when the selected settings already match.
        same_destination = self.path == self._loaded_path
        target = self.path.parent.resolve() / self.path.name
        if self.path.is_symlink() or self.path.resolve() != target:
            raise ValueError("OptiScaler.ini가 다른 파일에 연결되어 있습니다. 원본 경로를 확인하세요.")
        if same_destination and data == self._original:
            if before_commit is not None:
                before_commit()
            self.require_unchanged()
            return

        self.path.parent.mkdir(parents=True, exist_ok=True)
        try:
            original_stat = target.stat()
        except FileNotFoundError:
            original_stat = None
        if original_stat is not None and not os.access(target, os.W_OK):
            raise PermissionError(f"INI file is read-only: {target}")

        expected = self._original
        expected_id = self._original_id
        if not same_destination:
            expected_id = _file_id(original_stat)
            expected = target.read_bytes() if original_stat is not None else None
            if original_stat is None and self._loaded_path.is_file():
                original_stat = self._loaded_path.stat()

        # Stage beside the INI, so an interrupted write cannot truncate it.
        fd, name = tempfile.mkstemp(prefix=temporary("ini"), dir=target.parent)
        try:
            with os.fdopen(fd, "wb") as stream:
                stream.write(data)
                stream.flush()
                if hasattr(os, "fchmod"):
                    if original_stat is not None:
                        current = os.fstat(fd)
                        if (current.st_uid, current.st_gid) != (original_stat.st_uid, original_stat.st_gid):
                            os.fchown(fd, original_stat.st_uid, original_stat.st_gid)
                        os.fchmod(fd, stat.S_IMODE(original_stat.st_mode))
                    else:
                        # Decky may create this file as root for an unprivileged game.
                        os.fchmod(fd, 0o644)
                os.fsync(fd)

            if before_commit is not None:
                before_commit()
            # When staging an edited copy, the installer will copy it back
            # over the source. Check both files before publishing that copy.
            if not same_destination:
                self.require_unchanged()
            if self.path.is_symlink() or self.path.resolve() != target:
                raise ValueError("OptiScaler.ini 경로가 변경되어 저장을 중단했습니다.")
            staged_id = _file_id(Path(name).stat())
            record_write(data)
            _require_unchanged(target, expected, expected_id)
            os.replace(name, target)
            sync_directory(target.parent)
            self._original = data
            self._original_id = staged_id
            self._loaded_path = self.path
        finally:
            Path(name).unlink(missing_ok=True)
