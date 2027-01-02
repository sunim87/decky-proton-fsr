"""Minimal INI reader/writer that preserves comments, ordering and spacing.

OptiScaler.ini is ~1400 lines of documentation interleaved with keys. Python's
ConfigParser would discard all of it on write, so we edit lines in place and
only ever touch the ``Key=Value`` line that actually changes.
"""

import codecs
import os
import re
import stat
import tempfile
from pathlib import Path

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
        """Return {section: {key: value}}. The last assignment wins."""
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
                    out.setdefault(section, {})
                continue
            if "=" in line and section is not None:
                key, raw = line.split("=", 1)
                if not _LEGACY_BYTE.search(key):
                    out[section][key.strip()] = _display_value(_value_parts(raw)[1])
        return out

    def get(self, section, key, default=None):
        return self.to_dict().get(section, {}).get(key, default)

    def has_settings(self, values=None):
        """A valid section needs at least one named key, even if its value is empty."""
        if values is None:
            values = self.to_dict()
        return any(section.strip() and any(fields) for section, fields in values.items())

    # -- writing ---------------------------------------------------------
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
        in_section = False
        section_end = None
        effective = None

        # Read and write the same assignment, even across repeated sections.
        for idx, line in enumerate(self.lines):
            m = SECTION_RE.match(line)
            if m:
                if in_section:
                    section_end = idx
                in_section = m.group(1) == section
            elif in_section and "=" in line and not line.lstrip().startswith((";", "#")):
                if line.partition("=")[0].strip() == key:
                    effective = idx

        name, left, right = key, "", ""
        if effective is not None:
            name, raw = self.lines[effective].split("=", 1)
            left, old, right = _value_parts(raw)
            if _display_value(old) == value:
                return
            if _LEGACY_BYTE.search(old) and "\ufffd" in value:
                raise ValueError("기존 값에 읽을 수 없는 문자가 있습니다. 새 값을 모두 입력하세요.")
        raw = left + value + right
        if _value_parts(raw)[1] != value.strip():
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
        fd, name = tempfile.mkstemp(prefix=".decky-ini-", dir=target.parent)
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
            _require_unchanged(target, expected, expected_id)
            os.replace(name, target)
            self._original = data
            self._original_id = staged_id
            self._loaded_path = self.path
        finally:
            Path(name).unlink(missing_ok=True)
