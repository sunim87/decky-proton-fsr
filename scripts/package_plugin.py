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
    member.external_attr = (0o100755 if name == "eclipse_mod/bin/7zzs" else 0o100644) << 16
    zipfile.writestr(member, data, compress_type=ZIP_DEFLATED, compresslevel=6)


async def exercise(folder, home, *, live=False):
    import logging
    decky = SimpleNamespace(DECKY_PLUGIN_DIR=str(folder), DECKY_USER_HOME=str(home),
                            DECKY_PLUGIN_SETTINGS_DIR=str(home / "settings"),
                            DECKY_PLUGIN_RUNTIME_DIR=str(home / "runtime"),
                            logger=logging.getLogger("opti-test"))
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
        check(await plugin.eclipse_available(), "Unexpected standalone Eclipse")
        check((await plugin.eclipse_status(42))["phase"] == "idle", "Eclipse did not initialize")
        check(await plugin.eclipse_transfer_count(42) == {"count": 0, "active": False}, "Unexpected transfer count")
        check(await plugin.eclipse_pending_launch_games(42) == [], "Unexpected pending games")
        check(await plugin.eclipse_prioritize(None), "Eclipse priority reset failed")
        check(isinstance(await plugin.eclipse_games(42), list), "Eclipse game scan failed")
        check(any(item["supported"] for item in (await plugin.eclipse_catalog())["items"]), "Missing Eclipse catalog")
        check(await plugin.eclipse_launch_task(None, 42) is None, "Unexpected Eclipse launch task")
        check((folder / "eclipse_mod/bin/7zzs").is_file(), "Missing Eclipse extractor")
        with patch("opti.OptiScalerService.prime_wiki"):
            info = await plugin.opti_get_status()
            check(info["plugin_version"] == "0.0.27", "Wrong OptiScaler version")
            check(isinstance(await plugin.list_all_games(), list), "OptiScaler library")
            check(plugin.service.plugin_dir == folder / "opti", "Wrong OptiScaler path")
            check(plugin.service._mutation_lock is plugin._mods_lock, "Mod writes are not serialized")
            game_root = home / "test-mod-record"
            game_root.mkdir()
            launch_record = game_root / "decky_optiscaler_previous_launch_options.txt"
            launch_record.write_text("")
            row = {"name":"Test", "path":str(game_root)}
            plugin.service._annotate_install(row)
            check(row.get("pending_launch_dir") == str(game_root), "Missing empty Opti launch backup")
            launch_record.unlink()
            plugin.service._annotate_install(row)
            check(not row.get("pending_launch_dir"), "Removed backup still listed")
            journal = plugin.eclipse_manager.journal("12345")
            journal.parent.mkdir(parents=True, exist_ok=True)
            journal.write_text(json.dumps({"root":str(home),"entries":[{"path":"bin/DXGI.dll"}]}))
            try:
                plugin.service._check_eclipse_files(home/"bin", "dxgi.dll", False, False)
            except ValueError as exc:
                check("이클립스" in str(exc), "Unexpected mod conflict")
            else:
                raise AssertionError("OptiScaler would overwrite Eclipse")
            plugin.service._check_eclipse_files(home/"bin", "version.dll", False, False)
            payload_probe = home / "payload-probe"
            payload_probe.mkdir()
            extra = "amd_fidelityfx_upscaler_dx12.dll"
            (payload_probe / extra).write_bytes(b"test")
            journal.write_text(json.dumps({"root":str(home),"entries":[{"path":"bin/"+extra}]}))
            try:
                plugin.service._check_eclipse_files(home/"bin", "version.dll", False, False, payload_probe)
            except ValueError as exc:
                check(extra in str(exc), "Wrong companion conflict")
            else:
                raise AssertionError("OptiScaler would overwrite an Eclipse companion")
            def expect_sdk_conflict(restore):
                try:
                    plugin.service._check_eclipse_sdk(home/"bin", restore)
                except ValueError as exc:
                    check("이클립스" in str(exc), "Wrong SDK conflict")
                else:
                    raise AssertionError("SDK switch would overwrite an Eclipse file")
            expect_sdk_conflict(False)
            expect_sdk_conflict(True)
            private = "DeckyOptiFFX24/"
            (home/"bin").mkdir(exist_ok=True)
            sdk_record = home/"bin"/".decky-optiscaler.json"
            sdk_record.write_text(json.dumps({"plugin":"decky-optiscaler","files":[private+extra]}))
            plugin.service._check_eclipse_sdk(home/"bin", True)
            journal.write_text(json.dumps({"root":str(home),"entries":[{"path":"bin/"+private+"amd_fidelityfx_dx12.dll"}]}))
            plugin.service._check_eclipse_sdk(home/"bin", False)
            expect_sdk_conflict(True)
            sdk_record.unlink()
            journal.unlink()
            plugin.service.payload.verify_archive()
            check(plugin.service.optipatcher_path(), "Invalid OptiPatcher")
            catalog = await plugin.service.compatibility_catalog()
            check(catalog["ok"], "Bundled compatibility catalog unavailable")
            entries = {row["name"]: row for row in catalog["entries"]}
            check(len(entries) == len(catalog["entries"]), "Duplicate OptiScaler game")
            check(entries["1000xRESIST"]["status"] == "bridge", "Missing Unity Bridge indicator")
            check(entries["Cities: Skylines II"]["status"] == "working", "Native plan hidden")
            for title in ("1000xRESIST", "Cities: Skylines II", "Judgment", "Yakuza Kiwami 2", "FINAL FANTASY XVI"):
                detail = await plugin.service.compatibility_detail(title, catalog["revision"])
                check(detail["ok"], "Offline wiki lookup failed for " + title)
                plan = detail["plan"]
                if title == "1000xRESIST":
                    check(not plan["available"] and not plan["launch_options"] and "DLAA" in plan["blocked_reason"],
                          "Unity Bridge treated as native")
                elif title == "Cities: Skylines II":
                    check(plan["available"] and "-force-d3d12" in plan["launch_options"], "Native flags lost")
                elif title == "Judgment":
                    check(not plan["optipatcher"] and "OptiPatcher" in str(plan["warnings"]), "Optional patch forced")
                else:
                    check(plan["optipatcher"], "Missing new patcher support")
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
        "package.json": json.dumps({k: PKG[k] for k in ("name", "version", "repository", "type", "description")},
                                   ensure_ascii=False, indent=2).encode(),
        "dist/index.js": js,
        "main.py": (PROJECT / "main.py").read_bytes(),
        "fetch_driver.py": (PROJECT / "fetch_driver.py").read_bytes(),
        "LICENSE": (PROJECT / "LICENSE").read_bytes(),
        "licenses/MangoPeel-BSD-3-Clause.txt": (PROJECT / "src/overlay/LICENSE").read_bytes(),
        "licenses/RemixIcon-Apache-2.0.txt": (PROJECT / "src/overlay/RemixIcon-Apache-2.0.txt").read_bytes(),
        "licenses/decky-LGPL-2.1.txt": (PROJECT / "node_modules/@decky/api/LICENSE").read_bytes(),
    }
    for suffix in (".md", ".ko.md"):
        readme = "README" + suffix
        files[readme] = re.sub(
            r"<!-- screenshots:start -->.*?<!-- screenshots:end -->\n*",
            "", (PROJECT / readme).read_text("utf-8"), flags=re.DOTALL,
        ).encode()
        for guide in ("OVERLAY", "THIRD_PARTY"):
            files[guide + suffix] = (PROJECT / (guide + suffix)).read_bytes()
    for path in sorted((PROJECT / "eclipse_mod").rglob("*")):
        if path.is_file() and not {"tests","__pycache__"}.intersection(path.parts) and path.suffix != ".pyc":
            files[path.relative_to(PROJECT).as_posix()] = path.read_bytes()
    for path in sorted((PROJECT / "opti").rglob("*")):
        if path.is_file() and "__pycache__" not in path.parts and path.suffix != ".pyc":
            files[path.relative_to(PROJECT).as_posix()] = path.read_bytes()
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
            manifest = json.loads(z.read(f"{FOLDER}/plugin.json"))
            package = json.loads(z.read(f"{FOLDER}/package.json"))
            check(manifest.get("name") == "Decky Proton FSR", "Plugin name differs from the DeckyHub listing")
            check(isinstance(manifest.get("flags"), list), "Packaged plugin.json needs a flags list")
            version = manifest.get("version") or package.get("version")
            check(version and version == VERSION, "Packaged DeckyHub version differs from the build version")
            check(package.get("repository") == "https://github.com/sunim87/decky-proton-fsr",
                  "Missing or incorrect DeckyHub repository in packaged package.json")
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
