"""Games installed with the INI that an official OptiScaler release ships.

The two nightly files in fixtures are the unmodified OptiScaler.ini of those
archives. 0.9.5 uses the copy bundled with the plugin. Run as a script, this
serves the real settings backend to the browser check in scripts/ini-settings.mjs.
"""
import asyncio
import json
import logging
import sys
import tempfile
from pathlib import Path
from unittest.mock import Mock, patch

TESTS = Path(__file__).resolve().parent
ROOT = TESTS.parent / "opti"
sys.path.insert(0, str(ROOT / "py_modules"))
from optiscaler import installer, nightly, service
sys.path.pop(0)

STABLE = "0.9.5"
EARLIER = "10.0.1-pre1_20261228_43c528c9"
LATEST = "10.0.1-pre1_20270102_0f89b7d9"


def official_ini(version):
    if version == STABLE:
        return (ROOT / "defaults" / "OptiScaler.reference.ini").read_bytes()
    return (TESTS / "fixtures" / f"OptiScaler-{version}.ini").read_bytes()


def install(home, version, **kwargs):
    """Install ``version`` into home/game, or update the game that is there."""
    payload = Path(home) / ("payload-" + version)
    game = Path(home) / "game"
    game.mkdir(exist_ok=True)
    if not payload.is_dir():
        payload.mkdir()
        (payload / "OptiScaler.dll").write_bytes(b"OptiScaler " + version.encode())
        (payload / installer.INI_NAME).write_bytes(official_ini(version))
        for name in () if version == STABLE else nightly.LIBRARIES:
            (payload / name).parent.mkdir(parents=True, exist_ok=True)
            (payload / name).write_bytes(b"MZ " + name.encode())
    with patch.object(installer, "MIN_OPTISCALER_SIZE", 4):
        installer.install(game, payload, "dxgi.dll", version=version, **kwargs)
    return game


def backend(home):
    api = service.OptiScalerService(ROOT, Path(home) / "settings/opti", Path(home) / "runtime", Path(home),
                                    logging.getLogger("test.opti"))
    api.log = Mock()
    return api


def serve():
    with tempfile.TemporaryDirectory() as home, patch.object(installer, "MIN_OPTISCALER_SIZE", 4):
        api = backend(home)
        game = None
        for line in sys.stdin:
            method, args = json.loads(line)
            if method == "install":
                folder = tempfile.mkdtemp(dir=home)
                game = install(folder, args[0])
                for old, new in args[1:]:
                    text = (game / installer.INI_NAME).read_bytes().decode()
                    if text.count(old) != 1:
                        raise ValueError(f"{old!r} appears {text.count(old)} times")
                    (game / installer.INI_NAME).write_bytes(text.replace(old, new).encode())
                reply = str(game)
            elif method == "switch":
                install(game.parent, args[0])
                reply = str(game)
            elif method == "edit":
                text = (game / installer.INI_NAME).read_bytes().decode()
                if text.count(args[0]) != 1:
                    raise ValueError(f"{args[0]!r} appears {text.count(args[0])} times")
                (game / installer.INI_NAME).write_bytes(text.replace(*args).encode())
                reply = True
            elif method == "ini":
                reply = (game / installer.INI_NAME).read_bytes().decode()
            elif method == "write_config":
                reply = asyncio.run(api.write_config(str(game), args[0], expected=args[1]))
            else:
                reply = asyncio.run(api.read_config(str(game)))
            print(json.dumps(reply), flush=True)


if __name__ == "__main__":
    serve()
