"""Two per-install quality presets. Never copy INIs, binaries, or launch options."""

import hashlib
import json
import math
import os
import tempfile
import unicodedata
from decimal import Decimal, InvalidOperation
from pathlib import Path

from . import installer, sdk_runtime
from .constants import INI_NAME, MANIFEST_NAME, PROXY_FILENAMES
from .inifile import IniFile, sync_directory
from .schema import SCHEMA, _as_int, valid


# Only independent quality controls. An SDK change must never reselect a DLL,
# upscaler, frame generator, hook, path or input using an earlier profile.
_GROUPS = {
    "Framerate": "FramerateLimit",
    "Sharpness": "OverrideSharpness Sharpness",
    "V-Sync": "OverrideVsync ForceVsync SyncInterval",
    "OutputScaling": "Enabled Multiplier Downscaler",
    "CAS": "Enabled MotionSharpnessEnabled MotionSharpness MotionThreshold "
           "MotionScaleLimit ContrastEnabled Contrast",
    "Anisotropy": "AnisotropyOverride",
    "Mipmap": "MipmapBiasOverride MipmapBiasFixedOverride MipmapBiasScaleOverride MipmapBiasOverrideAll",
    "FSR": "Fsr4Preset",
}
_FIELDS = {f"{s}.{k}": (s, k) for s, keys in _GROUPS.items() for k in keys.split()}
_SLOTS = ("A", "B")


def _checked(key, value):
    field = _FIELDS.get(key)
    if field and isinstance(value, str) and 0 < len(value) <= 48 and value.isascii() and value.isprintable():
        value = value.lower()
        meta = SCHEMA[field]
        # Hand-edited INIs can use numeric toggles. Mirror the controls'
        # reading while keeping numeric enums (e.g. Downscaler) unchanged.
        if meta["type"] == "bool":
            value = {"1": "true", "0": "false"}.get(value, value)
        if valid(meta, value) and (value == "auto" or meta["type"] != "float" or math.isfinite(float(value))):
            return value
    raise ValueError("화질 프로필에서 사용할 수 없는 설정이 있습니다.")


def _same_setting(key, a, b):
    """Compare validated values while leaving the user's INI spelling intact."""
    if a == b:
        return True
    if a in (None, "auto") or b in (None, "auto"):
        return False
    kind = SCHEMA[_FIELDS[key]]["type"]
    if kind == "int":
        return _as_int(a) == _as_int(b)
    if kind == "float":
        try:
            # No rounding tolerance: a small intentional adjustment is a diff.
            return Decimal(a) == Decimal(b)
        except InvalidOperation:
            return False
    return False


def _checked_label(value):
    if not isinstance(value, str) or not value.isprintable():
        raise ValueError("프로필 이름에는 줄바꿈이나 제어 문자를 사용할 수 없습니다.")
    label = unicodedata.normalize("NFC", value).strip()
    if len(label) > 16:
        raise ValueError("프로필 이름은 16자 이내로 입력하세요.")
    return label


def _unique_fields(pairs):
    # A repeated slot or option would silently disappear on the next save.
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("화질 프로필에 중복된 항목이 있습니다. 파일을 확인하세요.")
    return result


def _load(path):
    if path.is_symlink() or path.parent.is_symlink():
        raise ValueError("프로필 저장 위치가 연결된 경로입니다.")
    if not path.exists():
        return {}, {}, None
    if not path.is_file() or path.stat().st_size > 16384:
        raise ValueError("화질 프로필 파일을 확인하세요.")
    try:
        # Compare the actual file, not just normalized slot values. An editor
        # or a backup restore can replace the file with the same settings.
        with path.open("rb") as stream:
            info = os.fstat(stream.fileno())
            raw = stream.read(16385)
        if len(raw) > 16384:
            raise ValueError("화질 프로필 파일을 확인하세요.")
        source = (info.st_dev, info.st_ino, hashlib.sha256(raw).hexdigest())
        data = json.loads(raw.decode("utf-8-sig"), object_pairs_hook=_unique_fields)
    except (json.JSONDecodeError, UnicodeDecodeError, RecursionError) as exc:
        raise ValueError("화질 프로필 파일을 읽지 못했습니다. 파일 형식을 확인하세요.") from exc
    # Versions 0.0.28–29 stored a bare mapping. Do not rewrite it on read.
    names = {}
    if isinstance(data, dict) and "schema" in data:
        if data["schema"] != 2 or set(data) != {"schema", "slots", "names"}:
            raise ValueError("지원하지 않는 화질 프로필 형식입니다.")
        data, names = data["slots"], data["names"]
    if (not isinstance(data, dict) or not set(data).issubset(_SLOTS)
            or not isinstance(names, dict) or not names.keys() <= data.keys()):
        raise ValueError("화질 프로필 형식이 올바르지 않습니다.")
    names = {slot: _checked_label(label) for slot, label in names.items()}
    for values in data.values():
        if not isinstance(values, dict) or not values:
            raise ValueError("화질 프로필 내용을 확인하세요.")
        for key, value in values.items():
            values[key] = _checked(key, value)
    return data, names, source


def _store(path, data, names, verify):
    # Commit labels and settings together. Clearing the last label restores
    # the legacy format, which also lets the previous plugin read the slots.
    if names:
        data = {"schema": 2, "slots": data, "names": names}
    path.parent.mkdir(exist_ok=True, parents=True)
    fd, name = tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            json.dump(data, stream)
            stream.flush()
            os.fsync(stream.fileno())
        verify()
        os.replace(name, path)
        sync_directory(path.parent)
    finally:
        Path(name).unlink(missing_ok=True)


def _managed_install(target):
    manifest = installer.read_manifest(target) or {}
    proxy = manifest.get("filename")
    path = target / INI_NAME
    files = manifest.get("files")
    if ((target / MANIFEST_NAME).is_symlink() or manifest.get("plugin") != "decky-optiscaler"
            or not isinstance(files, list) or proxy not in files or INI_NAME not in files
            or proxy not in PROXY_FILENAMES or not manifest.get("installed_at")
            or not installer._nonempty_file(target / proxy) or not installer._nonempty_file(path)
            or (target / proxy).is_symlink() or path.is_symlink()):
        raise ValueError("이 플러그인으로 설치한 게임의 DLL과 설정 파일을 확인하세요.")
    installer._check_install_record(target, manifest)
    installer.require_base_runtime(target, manifest)
    detected = installer.detect(target, include_fsr4=False)
    if not detected["managed"]:
        raise ValueError("이 플러그인으로 설치한 게임의 DLL과 설정 파일을 확인하세요.")
    if detected["extra_proxies"]:
        raise ValueError("중복된 OptiScaler DLL을 먼저 정리하세요.")
    return manifest


def _protected_sections(target, plan, manifest):
    # Reserve the entire related group for the wiki when its main switch or
    # a dependent value is required. Leave all other unrelated settings intact.
    protected = {entry["section"] for entry in plan.get("settings", [])}
    protected.update(sdk_runtime.compatibility_defaults(target))
    # The game's 100% output scale is separate. Keep OptiScaler's second
    # scaling stage untouched here as well, including when identified by EXE.
    if plan.get("game") == "Phantom Blade Zero" or (target / "PBZ.exe").is_file():
        protected.add("OutputScaling")
    if manifest.get("fsr4_build"):
        protected.add("FSR")
    return protected


def process(settings_dir, target_dir, plan, action, slot, revision, label=None, *, before_commit=None):
    """Call with the service mutation lock held. Each action commits at most one file."""
    target = Path(target_dir).resolve(strict=True)
    identity = installer.install_revision(target)
    manifest = _managed_install(target)
    proxy = manifest["filename"]
    path = target / INI_NAME

    protected = _protected_sections(target, plan, manifest)
    ini = IniFile(path)
    values = ini.to_dict()
    if not ini.has_settings(values):
        # Absent options mean auto only when the document itself is readable.
        raise ValueError(ini.read_error or "OptiScaler.ini에서 설정 항목을 찾지 못했습니다. 파일을 확인하세요.")
    current = {
        key: _checked(key, values.get(section, {}).get(name, "auto") or "auto")
        for key, (section, name) in _FIELDS.items() if section not in protected
    }
    if not current:
        raise ValueError("이 게임에는 따로 저장할 수 있는 화질 설정이 없습니다.")

    # Reinstalling into the same path starts fresh. An old panel, a second
    # controller and external edits cannot silently invalidate the preview.
    scope = json.dumps([str(target), manifest["installed_at"], manifest.get("optiscaler_version"), proxy])
    digest = hashlib.sha256(scope.encode()).hexdigest()
    file = settings_dir / "quality-profiles" / f"{digest}.json"
    data, names, source = _load(file)
    # A different wiki game can protect exactly the same keys. Invalidate
    # the old confirmation without moving or discarding the saved slots.
    preview = [digest, identity, plan.get("game"), current, source]
    token = hashlib.sha256(json.dumps(preview, sort_keys=True).encode()).hexdigest()

    def changes(saved):
        return [{"id": key, "before": value, "after": saved[key]}
                for key, value in current.items() if key in saved and not _same_setting(key, saved[key], value)]

    if action == "list":
        compare = []
        if "A" in data and "B" in data:
            # A missing key in an older slot means "leave unchanged", not "auto".
            for key, value in current.items():
                a, b = data["A"].get(key), data["B"].get(key)
                if not _same_setting(key, a, b):
                    compare.append({"id": key, "a": a, "b": b, "current": value})
        return {"ok": True, "revision": token, "count": len(current), "comparison": compare, "slots": [
            {"slot": key, "saved": key in data, "label": names.get(key, ""),
             "changes": changes(data.get(key, {})),
             "partial": key in data and not current.keys() <= data[key].keys()}
            for key in _SLOTS
        ]}
    if action not in ("save", "restore", "rename", "delete") or slot not in _SLOTS:
        raise ValueError("화질 프로필 작업을 확인하세요.")
    if revision != token:
        raise ValueError("설정이 바뀌었습니다. 다시 불러와 차이를 확인하세요.")
    if action != "save" and slot not in data:
        raise ValueError("비어 있는 프로필입니다.")
    stop_message = "화질 프로필을 변경하기 전에 게임을 종료하세요."
    installer.require_game_stopped(target, stop_message)

    def verify():
        installer.require_game_stopped(target, stop_message)
        if before_commit is not None and action in ("save", "restore"):
            before_commit()
        # An external editor can change the slot or INI during the process
        # scan or while a handheld is flushing the replacement file.
        if (installer.install_revision(target) != identity
                or _managed_install(target) != manifest or IniFile(path).to_dict() != values
                or _protected_sections(target, plan, manifest) != protected
                or _load(file) != (data, names, source)):
            raise ValueError("설정이 바뀌었습니다. 다시 불러와 차이를 확인하세요.")

    if action != "restore":
        updated, labels = data.copy(), names.copy()
        if action == "save":
            # Only replace fields in the current save preview. Temporarily
            # wiki-protected values in an existing slot must not disappear.
            updated[slot] = {**data.get(slot, {}), **current}
        elif action == "delete":
            updated.pop(slot)
            labels.pop(slot, None)
        else:
            new_name = _checked_label(label)
            if new_name:
                labels[slot] = new_name
            else:
                labels.pop(slot, None)
        _store(file, updated, labels, verify)
        return {"ok": True, "count": len(current) if action == "save" else 0}
    diff = changes(data[slot])
    if diff:
        ini.update({_FIELDS[item["id"]]: item["after"] for item in diff})
        ini.save(before_commit=verify)
    else:
        verify()
    return {"ok": True, "count": len(diff)}
