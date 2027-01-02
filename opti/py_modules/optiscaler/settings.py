"""Persistent plugin settings (custom libraries, per-game install targets)."""

import json
import math
import os
import tempfile
import threading
from pathlib import Path

from .inifile import sync_directory


def _unique_object(pairs):
    # A normal JSON load quietly drops earlier keys, including per-game pins.
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("duplicate settings key")
    return result


def _finite_number(text):
    # Python's JSON reader accepts NaN/Infinity and converts 1e999 to infinity.
    # Decky's JSON transport cannot return any of these numbers.
    value = float(text)
    if not math.isfinite(value):
        raise ValueError("non-finite settings value")
    return value


def _valid_text(value):
    # JSON permits escaped lone surrogates. They cannot be sent back to
    # Decky as UTF-8 or safely used as library names or filesystem paths.
    if not isinstance(value, str) or not value.strip() or "\0" in value:
        return False
    try:
        value.encode("utf-8")
    except UnicodeEncodeError:
        return False
    return True


def _library_key(record):
    # Match the spelling returned by list_libraries, even for an unplugged
    # drive. Do not resolve symlinks or collapse different mount points.
    raw = record.get("path") if isinstance(record, dict) else None
    return str(Path(raw)) if _valid_text(raw) else None


class Settings:
    DEFAULTS = {
        "custom_libraries": [],   # [{"path": str, "name": str}]
        "game_targets": {},       # game_path -> chosen install directory
        "wiki_entries": {},        # game_path -> pinned compatibility entry name
        "expanded_libraries": [],
        "last_library": None,
        "prefs": {},              # small UI choices the user asked to remember
        "fsr4_updates": {},       # faster FSR 4 Lite downloads and update notices, never sent
    }

    def __init__(self, path):
        self.path = Path(path)
        self._lock = threading.Lock()
        self._data = dict(self.DEFAULTS)
        self._stored = {}
        self._source = None
        self.load()

    def _read(self):
        if self.path.is_symlink():
            raise OSError("설정 파일이 연결된 경로입니다.")
        try:
            return self.path.read_bytes()
        except FileNotFoundError:
            return None

    def _sync(self):
        """Under the instance lock, merge only into a readable, current document."""
        try:
            raw = self._read()
            if raw == self._source:
                return
            stored = {} if raw is None else json.loads(
                raw.decode("utf-8-sig"), object_pairs_hook=_unique_object,
                parse_constant=_finite_number, parse_float=_finite_number)
            if not isinstance(stored, dict):
                raise ValueError("expected settings object")
        except (ValueError, OSError, RecursionError) as exc:
            # Callers browsing a game can still inspect its files after a
            # failed reload. Do not supply an earlier install target or pin.
            # Forget the byte snapshot too, so an identical repair reloads.
            self._accept({}, None)
            raise OSError("settings.json을 읽지 못했습니다. 원본을 보존하기 위해 설정 저장을 중단했습니다.") from exc
        self._accept(stored, raw)

    def _accept(self, stored, raw):
        # Keep the source separate from the normalized view. Changing a UI
        # preference must not rewrite unrecognized records from other games.
        merged = dict(self.DEFAULTS)
        merged.update(stored)
        # A damaged optional field must not break every game lookup.
        for key in ("game_targets", "wiki_entries", "prefs", "fsr4_updates"):
            if not isinstance(merged[key], dict):
                merged[key] = {"remember_choices": False} if key == "prefs" else {}
        for key in ("game_targets", "wiki_entries"):
            merged[key] = {
                k: v for k, v in merged[key].items()
                if _valid_text(k) and _valid_text(v)
            }
        expanded = merged["expanded_libraries"]
        merged["expanded_libraries"] = ([path for path in expanded if _valid_text(path)]
                                        if isinstance(expanded, list) else [])
        if not _valid_text(merged["last_library"]):
            merged["last_library"] = None
        libraries = merged["custom_libraries"]
        visible = {}
        if isinstance(libraries, list):
            for lib in libraries:
                path = _library_key(lib)
                if path is not None and path not in visible:
                    visible[path] = {**lib, "name": lib.get("name") if _valid_text(lib.get("name")) else None}
        merged["custom_libraries"] = list(visible.values())
        prefs = merged["prefs"] = dict(merged["prefs"])
        if prefs.get("remember_choices", True) is not True:
            prefs["remember_choices"] = False
            prefs.pop("launch_options", None)
            prefs.pop("remove_launch_options", None)
        self._stored = stored
        self._data = merged
        self._source = raw

    def load(self):
        with self._lock:
            try:
                self._sync()
            except OSError as exc:
                # Let the library open. Choices must not be reused on a failed read.
                return str(exc)
        return None

    def _commit(self, key, value, **related):
        """Called under the lock. Publish changes only after the file is saved."""
        for field in (key, *related):
            if field in ("game_targets", "wiki_entries", "prefs", "custom_libraries", "fsr4_updates"):
                self._collection(field)
        data = {**self.DEFAULTS, **self._stored}
        data[key] = value
        data.update(related)
        encoded = json.dumps(data, indent=2, allow_nan=False).encode("utf-8")
        self.path.parent.mkdir(parents=True, exist_ok=True)
        handle = tempfile.NamedTemporaryFile(mode="wb", dir=self.path.parent,
                                             prefix=".decky-settings-", delete=False)
        tmp = Path(handle.name)
        try:
            with handle:
                handle.write(encoded)
                handle.flush()
                os.fsync(handle.fileno())
            if self._read() != self._source:
                raise OSError("저장 중 설정 파일이 변경되었습니다. 다시 읽은 후 시도하세요.")
            tmp.replace(self.path)
            sync_directory(self.path.parent)
            self._accept(data, encoded)
        finally:
            tmp.unlink(missing_ok=True)

    def get(self, key, default=None):
        with self._lock:
            return self._data.get(key, default if default is not None else self.DEFAULTS.get(key))

    def set(self, key, value):
        with self._lock:
            self._sync()
            self._commit(key, value)

    def update(self, key, change):
        """Change one collection from its latest stored state, as a single save."""
        with self._lock:
            self._sync()
            before = self._collection(key)
            after = change(json.loads(json.dumps(before)))
            if after != before:
                self._commit(key, after)
            return after

    # -- remembered UI choices -------------------------------------------
    def get_pref(self, key, default=None):
        value = self.get("prefs", {}).get(str(key), default)
        # A damaged escaped character can be nested in an older preference.
        # Keep the record on disk, but never send a lone surrogate over RPC.
        try:
            json.dumps(value, ensure_ascii=False, allow_nan=False).encode("utf-8")
        except (TypeError, ValueError, RecursionError):
            return default
        return value

    def set_pref(self, key, value):
        """Store one remembered answer. ``None`` forgets it, so that unticking
        "remember my choice" puts the question back."""
        with self._lock:
            self._sync()
            prefs = dict(self._data.get("prefs", {}))
            if value is None:
                prefs.pop(str(key), None)
            else:
                prefs[str(key)] = value
            # Disable and forget atomically, including across panel restarts.
            if prefs.get("remember_choices") is False:
                prefs.pop("launch_options", None)
                prefs.pop("remove_launch_options", None)
            self._commit("prefs", prefs)

    # -- custom libraries ------------------------------------------------
    def add_library(self, path, name=None):
        path = str(Path(path))
        with self._lock:
            self._sync()
            libraries = list(self._collection("custom_libraries"))
            if any(_library_key(lib) == path for lib in libraries):
                return False
            libraries.append({"path": path, "name": name or Path(path).name or path})
            self._commit("custom_libraries", libraries)
        return True

    def remove_library(self, path):
        path = str(Path(path))
        with self._lock:
            self._sync()
            stored = self._collection("custom_libraries")
            libraries = [lib for lib in stored if _library_key(lib) != path]
            changed = len(libraries) != len(stored)
            if changed:
                self._commit("custom_libraries", libraries)
        return changed

    def _collection(self, key):
        """Read unfiltered records. Writers copy before editing a collection."""
        default = self.DEFAULTS[key]
        table = self._stored.get(key, default)
        if not isinstance(table, type(default)):
            raise OSError(f"settings.json의 {key} 항목 형식을 확인하세요. 기존 데이터를 유지했습니다.")
        return table

    # -- per game wiki entry --------------------------------------------
    def get_wiki_entry(self, game_path):
        if not game_path:
            return None
        return self.get("wiki_entries", {}).get(str(game_path))

    def current_wiki_entry(self, game_path):
        """Read the latest manual selection before using it for a file change."""
        with self._lock:
            self._sync()
            key = str(game_path)
            # Setup also records the chosen folder and automatic preference.
            # Check those collections before any game files are changed.
            self._collection("game_targets")
            self._collection("prefs")
            entries = self._collection("wiki_entries")
            if key in entries and key not in self._data["wiki_entries"]:
                raise OSError("settings.json에서 게임별 위키 선택을 읽을 수 없습니다. 위키 항목을 다시 지정하거나 고정을 해제하세요.")
            return self._data["wiki_entries"].get(key)

    def set_wiki_entry(self, game_path, entry_name):
        with self._lock:
            self._sync()
            entries = dict(self._collection("wiki_entries"))
            if entry_name:
                entries[str(game_path)] = entry_name
            else:
                entries.pop(str(game_path), None)
            self._commit("wiki_entries", entries)

    # -- per game install target ----------------------------------------
    def get_target(self, game_path):
        return self.get("game_targets", {}).get(str(game_path))

    def _setup_choices(self, game_path, mode_key):
        # Compare the three stored choices, not their display defaults. A new
        # explicit false or an unrecognized record must not look like absence
        # to an install that started before another editor wrote it.
        def selected(field, key):
            values = self._collection(field)
            return json.dumps(values[key], sort_keys=True) if key in values else None

        key = str(game_path)
        return (selected("game_targets", key),
                selected("prefs", mode_key),
                selected("wiki_entries", key))

    def setup_choices(self, game_path, mode_key):
        """Only choices for this game can supersede its pending request."""
        with self._lock:
            self._sync()
            return self._setup_choices(game_path, mode_key)

    def set_install_mode(self, game_path, target_dir, mode_key, enabled, *, expected=None):
        """The chosen folder and wiki mode describe one completed setup."""
        with self._lock:
            self._sync()
            if expected is not None and expected != self._setup_choices(game_path, mode_key):
                raise OSError("게임의 설치 폴더 또는 자동 설정이 변경되었습니다. 게임 정보를 다시 열어 주세요.")
            if enabled is None:  # Manual installation keeps the existing wiki preference.
                self._set_target(game_path, target_dir)
                return
            prefs = dict(self._data.get("prefs", {}))
            if enabled:
                prefs[mode_key] = True
            else:
                prefs.pop(mode_key, None)
            # Reapplying just the wiki settings must not choose a new DLL folder.
            if target_dir is None:
                self._commit("prefs", prefs)
            else:
                targets = dict(self._collection("game_targets"))
                targets[str(game_path)] = str(target_dir)
                self._commit("game_targets", targets, prefs=prefs)

    def set_target(self, game_path, target_dir):
        with self._lock:
            self._sync()
            self._set_target(game_path, target_dir)

    def _set_target(self, game_path, target_dir):
        targets = dict(self._collection("game_targets"))
        if target_dir:
            if targets.get(str(game_path)) == str(target_dir):
                return
            targets[str(game_path)] = str(target_dir)
        else:
            targets.pop(str(game_path), None)
        self._commit("game_targets", targets)
