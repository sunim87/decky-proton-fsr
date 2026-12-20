"""Build and exercise the public Decky ZIP without downloading or bundling AMD files."""
import asyncio
import hashlib
import importlib.util
import json
from pathlib import Path
import re
import sys
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import patch
from zipfile import ZipInfo, ZipFile, ZIP_DEFLATED

PROJECT = Path(__file__).resolve().parents[1]
DIST = PROJECT / "dist"
DLL = "amdxcffx64.dll"
DIGEST = "c33a287f3048bf02311cae430b6a977500b94ca7b315cd7bff751e6b03e483e3"
PKG = json.loads((PROJECT / "package.json").read_text("utf-8"))
PLUGIN = json.loads((PROJECT / "plugin.json").read_text("utf-8"))
FOLDER = PLUGIN["name"]
VERSION = PKG["version"]


def check(ok, description):
    if not ok:
        raise ValueError(description)


def digest(file):
    with file.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def zip_member(zipfile, name, data):
    member = ZipInfo(f"{FOLDER}/{name}", date_time=(2026, 12, 16, 0, 0, 0))
    member.create_system = 3
    member.external_attr = 0o100644 << 16
    zipfile.writestr(member, data, compress_type=ZIP_DEFLATED, compresslevel=6)


async def exercise(folder, home, *, live=False):
    decky = SimpleNamespace(DECKY_PLUGIN_DIR=str(folder), DECKY_USER_HOME=str(home))
    spec = importlib.util.spec_from_file_location("decky_proton_fsr_package", folder / "main.py")
    backend = importlib.util.module_from_spec(spec)
    with patch.dict(sys.modules, decky=decky):
        spec.loader.exec_module(backend)
        check(backend.SHA256 == DIGEST and backend.DLL == DLL, "Unexpected backend DLL")
        check(not (folder / "assets" / DLL).exists(), "Driver must not be bundled")
        check((folder / "fetch_driver.py").is_file(), "Download helper missing")
        if not live:
            sample = b"test-only payload"
            backend.SIZE = len(sample)
            backend.SHA256 = hashlib.sha256(sample).hexdigest()
            backend._download = lambda stream: stream.write(sample)
        plugin = backend.Plugin()
        await plugin._main()
        check((await plugin.get_status())["state"] == "missing", "Unexpected initial DLL")
        installed = await plugin.install_dll(2358720)
        check(installed["state"] == "installed", installed["message"])
        target = Path(installed["path"])
        check(target == home / ".local/share/decky-fsr/4.1.2" / DLL, "Unexpected target")
        check(digest(target) == backend.SHA256, "Installed hash mismatch")
        check((await plugin.install_dll())["state"] == "installed", "Idempotent install failed")
        check((await plugin.remove_dll())["state"] == "missing", "Removal failed")
        check(not target.exists() and not target.with_name(backend.OWNER).exists(), "Bad removal")
        await plugin._unload()


def build(*, live=False):
    DIST.mkdir(exist_ok=True)
    name = f"{FOLDER.replace(' ', '-')}-v{VERSION}.zip"
    target = DIST / name
    js = (PROJECT / "dist/index.js").read_bytes().split(b"//# sourceMappingURL=")[0]
    check(b"as default" in js and b"\x00" not in js and VERSION.encode() in js
          and FOLDER.encode() in js, "Build JS first")
    files = {
        "plugin.json": (PROJECT / "plugin.json").read_bytes(),
        "package.json": json.dumps({k: PKG[k] for k in ("name", "version", "type", "description")},
                                   ensure_ascii=False, indent=2).encode(),
        "dist/index.js": js,
        "main.py": (PROJECT / "main.py").read_bytes(),
        "fetch_driver.py": (PROJECT / "fetch_driver.py").read_bytes(),
        "README.md": re.sub(
            r"<!-- screenshots:start -->.*?<!-- screenshots:end -->\n*",
            "", (PROJECT / "README.md").read_text("utf-8"), flags=re.DOTALL,
        ).encode(),
        "THIRD_PARTY.md": (PROJECT / "THIRD_PARTY.md").read_bytes(),
        "licenses/MangoPeel-BSD-3-Clause.txt": (PROJECT / "src/overlay/LICENSE").read_bytes(),
        "licenses/RemixIcon-Apache-2.0.txt": (PROJECT / "src/overlay/RemixIcon-Apache-2.0.txt").read_bytes(),
        "licenses/decky-LGPL-2.1.txt": (PROJECT / "node_modules/@decky/api/LICENSE").read_bytes(),
    }
    files["OVERLAY.md"] = (PROJECT / "OVERLAY.md").read_bytes()
    for dep in ("color", "color-string", "color-name", "color-convert", "merge-anything", "is-what", "react-icons"):
        files[f"licenses/{dep}.txt"] = (PROJECT / "node_modules" / dep / "LICENSE").read_bytes()
    with TemporaryDirectory(dir=DIST) as work:
        folder = Path(work)
        out = folder / name
        with ZipFile(out, "w") as z:
            for file, data in files.items():
                zip_member(z, file, data)
        with ZipFile(out) as z:
            check(z.testzip() is None, "ZIP CRC failed")
            check(z.namelist() == [FOLDER+"/"+n for n in files], "Bad layout")
            check(not any(n.lower().endswith((".dll", ".exe", ".bin")) for n in z.namelist()), "Bundled binary")
            z.extractall(folder)
        home = folder / "deck"
        home.mkdir()
        asyncio.run(exercise(folder / FOLDER, home, live=live))
        result = digest(out)
        out.replace(target)
        target.with_suffix(".zip.sha256").write_bytes(f"{result}  {name}\n".encode())
        print("ZIP, CRC, temporary installation and uninstall passed.", "AMD download verified." if live else "Simulated download.")
        print(name, target.stat().st_size, result)


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument("--live", action="store_true", help="Test the extracted ZIP with a real AMD download")
    build(live=parser.parse_args().live)
