"""Opt-in SDK 2.4 DX12 trial with verified files and a persistent rollback copy."""
import hashlib
import json
import shutil
import tempfile
from pathlib import Path

from .inifile import IniFile
from .constants import INI_NAME, MANIFEST_NAME

BUILD_ID = 'sdk24-official'
BACKUP = '.decky-sdk24-backup'
FILES = {
    'OptiScaler/amd_fidelityfx_loader_dx12.dll': ('e2191d3c0828be45eb8affd4e3ec0378f2293adc345b772a7170edcf3b021ecb', 39184),
    'OptiScaler/amd_fidelityfx_upscaler_dx12.dll': ('aad4fccccb29084a655f9a4f9f613bd22c8c03fb4a0f8840148cc6543b4ccace', 57664272),
}
SETTINGS = {
    'Upscalers': {'Dx12Upscaler': 'ffx'},
    'FSR': {'UpscalerIndex': '0', 'Fsr4GpuSupport': '4', 'Fsr4Model': '3', 'Fsr4DoNotLoadAmdxc64': 'true'},
    'Libraries': {'FfxDx12Path': r'.\OptiScaler\amd_fidelityfx_loader_dx12.dll',
                  'FfxDx12SRPath': r'.\OptiScaler\amd_fidelityfx_upscaler_dx12.dll'},
}


def _safe(target, relative):
    root = Path(target).resolve()
    path = root / relative
    if not path.resolve().is_relative_to(root):
        raise ValueError('SDK trial path points outside the game folder')
    return path


def _hash(path):
    with Path(path).open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def validate_source(plugin_root):
    from . import schema
    for section, values in SETTINGS.items():
        for key, value in values.items():
            meta = schema.option(section, key)
            if meta is None or not schema.valid(meta, value):
                raise ValueError('Invalid SDK trial setting: ' + section + '.' + key)
    root = Path(plugin_root) / 'sdk24'
    for rel, (digest, size) in FILES.items():
        p = root / Path(rel).name
        if not p.is_file() or p.stat().st_size != size or _hash(p) != digest:
            raise ValueError('SDK 2.4 checksum mismatch: ' + p.name)
    return root


def status(target):
    from .installer import read_manifest
    active = bool((read_manifest(target) or {}).get('sdk24'))
    valid = active and all(_safe(target, rel).is_file() and _hash(_safe(target, rel)) == digest
                           for rel, (digest, _) in FILES.items())
    return {'active': active, 'valid': bool(valid), 'backup_present': _safe(target, BACKUP).is_dir(),
            'id': BUILD_ID if active else None}


def _transaction(target, action):
    """Stage originals before mutation and restore them on an ordinary failure."""
    from .installer import atomic_copy
    names = [*FILES, INI_NAME, MANIFEST_NAME]
    with tempfile.TemporaryDirectory(prefix='.decky-sdk24-txn-', dir=target) as temp:
        temp = Path(temp)
        existing = {name: _safe(target, name).is_file() for name in names}
        for name in names:
            if existing[name]:
                dest = temp / name
                dest.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(_safe(target, name), dest)
        try:
            action(temp)
        except Exception:
            for name in names:
                dest = _safe(target, name)
                if existing[name]:
                    atomic_copy(temp / name, dest)
                else:
                    dest.unlink(missing_ok=True)
            raise


def install(target_dir, plugin_root):
    from .installer import require_stopped_install, require_game_stopped, atomic_copy
    target = Path(target_dir).resolve()
    manifest = require_stopped_install(target)
    if manifest.get('sdk24'):
        raise ValueError('SDK 2.4 trial is already active. Restore it before applying again.')
    if not _safe(target, INI_NAME).is_file():
        raise ValueError('OptiScaler.ini is missing; reinstall OptiScaler first.')
    # Only replace files already managed by this install.
    if not set(FILES).issubset(set(manifest.get('files', []))):
        raise ValueError('Reinstall OptiScaler before applying SDK 2.4.')
    source = validate_source(plugin_root)
    backup = _safe(target, BACKUP)
    if backup.exists():
        raise ValueError('An SDK 2.4 backup already exists. Restore or inspect it first.')
    originals = [*FILES, INI_NAME, MANIFEST_NAME]
    # All preconditions must pass before creating the persistent backup.
    for name in originals:
        if not _safe(target, name).is_file():
            raise ValueError('Cannot back up missing file: ' + name)
    backup.mkdir()
    hashes = {}
    backup_complete = False
    try:
        for name in originals:
            dest = backup / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(_safe(target, name), dest)
            hashes[name] = _hash(dest)
        (backup / 'snapshot.json').write_text(json.dumps(hashes, indent=2), encoding='utf-8')
        backup_complete = True
        ini = IniFile(backup / INI_NAME)
        ini.update(SETTINGS)
        def apply(temp):
            require_game_stopped(target)
            for name in FILES:
                atomic_copy(source / Path(name).name, _safe(target, name))
            ini.path = temp / 'sdk24.ini'
            ini.save()
            atomic_copy(ini.path, _safe(target, INI_NAME))
            manifest['sdk24'] = {'id': BUILD_ID, 'backup': BACKUP}
            manifest['fsr4_build'] = {'id': BUILD_ID, 'label': '공식 SDK 2.4 / FSR 4.1.2 시험판'}
            dest = temp / 'sdk24.json'
            dest.write_text(json.dumps(manifest, indent=2), encoding='utf-8')
            atomic_copy(dest, _safe(target, MANIFEST_NAME))
        _transaction(target, apply)
    except Exception:
        # No target files were touched if the initial snapshot did not finish.
        # Otherwise retain the complete backup for explicit recovery.
        if not backup_complete:
            shutil.rmtree(backup)
        raise
    return {'path': str(target), 'sdk24': status(target), 'restart_required': True}


def restore(target_dir):
    from .installer import require_stopped_install, require_game_stopped, atomic_copy
    target = Path(target_dir).resolve()
    current = require_stopped_install(target, allow_sdk_trial=True)
    if not current.get('sdk24') and not _safe(target, BACKUP).is_dir():
        raise ValueError('SDK 2.4 trial is not active.')
    backup = _safe(target, BACKUP)
    hashes = json.loads((backup / 'snapshot.json').read_text(encoding='utf-8'))
    names = [*FILES, INI_NAME, MANIFEST_NAME]
    if set(hashes) != set(names):
        raise ValueError('SDK 2.4 backup manifest is invalid.')
    for name in names:
        saved = _safe(backup, name)
        if not saved.is_file() or _hash(saved) != hashes[name]:
            raise ValueError('SDK 2.4 backup checksum mismatch: ' + name)
    old_manifest = json.loads((backup / MANIFEST_NAME).read_text(encoding='utf-8'))
    old_ini = IniFile(backup / INI_NAME)
    ini = IniFile(_safe(target, INI_NAME))
    # Preserve unrelated settings changed by the user during the trial.
    ini.update({section: {key: old_ini.get(section, key, 'auto') for key in values}
                for section, values in SETTINGS.items()})
    current.pop('sdk24', None)
    current['fsr4_build'] = old_manifest.get('fsr4_build', {})
    def apply(temp):
        require_game_stopped(target)
        for name in FILES:
            atomic_copy(backup / name, _safe(target, name))
        ini.path = temp / 'restored.ini'
        ini.save()
        atomic_copy(ini.path, _safe(target, INI_NAME))
        dest = temp / 'restored.json'
        dest.write_text(json.dumps(current, indent=2), encoding='utf-8')
        atomic_copy(dest, _safe(target, MANIFEST_NAME))
    _transaction(target, apply)
    shutil.rmtree(backup)
    return {'path': str(target), 'restored_sdk24': True, 'restart_required': True}
