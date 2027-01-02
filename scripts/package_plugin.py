"""Build and exercise the public Decky ZIP without downloading or bundling AMD files."""
import asyncio
import hashlib
import importlib.util
import json
from pathlib import Path
import re
import shutil
import stat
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


# Every shipped file by name, and nothing else. A file that is not listed stops
# the build, so that a note, a local setting or a key left in these folders is
# never published. Add new modules and documents here. The wiki pages have their
# own list with hashes, written by audit_opti_wiki.py.
REQUIRED = frozenset("""
eclipse_mod/CHANGELOG.ko.md eclipse_mod/CHANGELOG.md eclipse_mod/LICENSE eclipse_mod/README.ko.md
eclipse_mod/README.md eclipse_mod/THIRD_PARTY_NOTICES.md eclipse_mod/__init__.py eclipse_mod/bin/7zzs
eclipse_mod/bin/License.txt eclipse_mod/bin/readme.txt eclipse_mod/bridge.py eclipse_mod/catalog.json
eclipse_mod/certs/LICENSE.certifi eclipse_mod/certs/cacert.pem eclipse_mod/diagnostics.py
eclipse_mod/docs/MAINTAINING.ko.md eclipse_mod/docs/MAINTAINING.md eclipse_mod/docs/SUPPORTED_GAMES.ko.md
eclipse_mod/docs/SUPPORTED_GAMES.md eclipse_mod/docs/archive-validation.json eclipse_mod/downloads.py
eclipse_mod/eclipse.py eclipse_mod/operations.py eclipse_mod/recipes.json eclipse_mod/steamdata.py
eclipse_mod/transfer.py opti/CHANGELOG.ko.md opti/CHANGELOG.md opti/LICENSE opti/README.ko.md opti/README.md
opti/README.upstream.md opti/THIRD_PARTY_NOTICES.md opti/__init__.py opti/bin/OptiPatcher.asi
opti/bin/Optiscaler_0.9.5-final.20261116.7z opti/defaults/OptiScaler.reference.ini opti/defaults/compat-list.json
opti/defaults/wiki-Compatibility-List.md opti/defaults/wiki-FSR4-Compatibility-List.md
opti/defaults/wiki-Unreal-Engine-Tweaks.md opti/defaults/wiki-install-paths.json opti/defaults/wiki-snapshot.json
opti/docs/github-game-audit.json opti/docs/optipatcher-provenance.json opti/docs/related-projects-0.0.27.ko.md
opti/docs/related-projects-0.0.27.md opti/docs/release-0.0.15.ko.md opti/docs/release-0.0.15.md
opti/docs/release-0.0.16.ko.md opti/docs/release-0.0.16.md opti/docs/release-0.0.17.ko.md opti/docs/release-0.0.17.md
opti/docs/runtime-provenance-0.0.15.json opti/docs/sdk24-default-0.0.13.ko.md opti/docs/sdk24-default-0.0.13.md
opti/docs/verification-0.0.27.ko.md opti/docs/verification-0.0.27.md opti/docs/wiki-audit.json
opti/docs/wiki-audit.ko.md opti/docs/wiki-audit.md opti/docs/wiki-update-0.0.12.ko.md opti/docs/wiki-update-0.0.12.md
opti/docs/wiki-update-0.0.14.ko.md opti/docs/wiki-update-0.0.14.md opti/licenses/AMD-FSR-SDK-2.4-license.md
opti/licenses/AMD-FSR-SDK-2.4-root-license.md opti/licenses/AMD-FSR-SDK-2.4-third-party.md
opti/licenses/OptiPatcher-LICENSE.txt opti/licenses/REFramework-LICENSE.txt opti/package.json
opti/py_modules/optiscaler/__init__.py opti/py_modules/optiscaler/anticheat.py opti/py_modules/optiscaler/autoplan.py
opti/py_modules/optiscaler/backups.py opti/py_modules/optiscaler/constants.py opti/py_modules/optiscaler/fsr4build.py
opti/py_modules/optiscaler/fsr4updates.py opti/py_modules/optiscaler/inifile.py
opti/py_modules/optiscaler/installer.py opti/py_modules/optiscaler/live.py opti/py_modules/optiscaler/live_fields.json
opti/py_modules/optiscaler/monitor.py opti/py_modules/optiscaler/nightly.py opti/py_modules/optiscaler/payload.py
opti/py_modules/optiscaler/profiles.py opti/py_modules/optiscaler/recovery.py opti/py_modules/optiscaler/ref_menu.py
opti/py_modules/optiscaler/reframework.py opti/py_modules/optiscaler/schema.py
opti/py_modules/optiscaler/schema_generated.py opti/py_modules/optiscaler/sdk24.py
opti/py_modules/optiscaler/sdk_runtime.py opti/py_modules/optiscaler/service.py opti/py_modules/optiscaler/settings.py
opti/py_modules/optiscaler/steam.py opti/py_modules/optiscaler/sysinfo.py opti/py_modules/optiscaler/v10_options.json
opti/py_modules/optiscaler/wiki.py
""".split())
WIKI_PAGES = "opti/defaults/wiki-pages/"
WIKI_AUDIT = "opti/docs/wiki-audit.json"
SECRET = re.compile(rb"-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{40}|"
                    rb"AKIA[0-9A-Z]{16}|xox[abprs]-[A-Za-z0-9-]{20}|npm_[A-Za-z0-9]{36})")


def _linked(path):
    # Path.is_junction only exists since Python 3.12.
    info = path.lstat()
    return stat.S_ISLNK(info.st_mode) or bool(getattr(info, "st_reparse_tag", 0))


def read_source(name):
    """Read a project file that is really inside the project."""
    path = PROJECT
    for part in name.split("/"):
        path /= part
        check(path.exists() or path.is_symlink(), f"Missing file: {name}")
        check(not _linked(path), f"Links are not packaged: {path.relative_to(PROJECT).as_posix()}")
    check(path.is_file(), f"Not a file: {name}")
    data = path.read_bytes()
    check(not SECRET.search(data), f"Looks like a secret: {name}")
    return data


def module_files():
    """Names of the files shipped from the two module folders."""
    pages = json.loads(read_source(WIKI_AUDIT))["pages_sha256"]
    check(len(pages) >= 200, "Wiki pages are missing")
    expected = REQUIRED | {WIKI_PAGES + page for page in pages}
    found = []

    def visit(folder):
        for path in sorted(folder.iterdir()):
            name = path.relative_to(PROJECT).as_posix()
            check(not _linked(path), f"Links are not packaged: {name}")
            if path.is_dir():
                if path.name != "__pycache__" and name != "eclipse_mod/tests":
                    visit(path)
            elif name in expected:
                found.append(name)
            else:
                raise ValueError(f"Unexpected file in the package sources: {name}")
    for name in ("eclipse_mod", "opti"):
        check(not _linked(PROJECT / name), f"Links are not packaged: {name}")
        visit(PROJECT / name)
    missing = sorted(expected.difference(found))
    check(not missing, f"Missing files: {', '.join(missing)}")
    for page, recorded in pages.items():
        check(hashlib.sha256(read_source(WIKI_PAGES + page)).hexdigest() == recorded, f"Unexpected content: {page}")
    return found


def without_source_map(js):
    """Drop the reference at the end only. The same text may be part of the code."""
    return re.sub(rb"(?m)^//# sourceMappingURL=\S+\s*\Z", b"", js)


def publish(archive, target):
    """Replace the ZIP and its checksum, or keep both.

    The old checksum goes first. Even a stop half way never leaves a pair that disagrees.
    """
    checksum = target.with_suffix(".zip.sha256")
    staged = archive.with_suffix(".zip.sha256")
    result = digest(archive)
    staged.write_bytes(f"{result}  {target.name}\n".encode())
    former = archive.with_name("former.zip") if target.exists() else None
    if former:
        shutil.copy2(target, former)
    previous = checksum.read_bytes() if checksum.exists() else None
    checksum.unlink(missing_ok=True)
    try:
        archive.replace(target)
        staged.replace(checksum)
    except OSError:
        if not archive.exists():  # It is in place already.
            former.replace(target) if former else target.unlink()
        if previous is not None:
            checksum.write_bytes(previous)
        raise
    return result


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
    js = without_source_map((PROJECT / "dist/index.js").read_bytes())
    check(b"as default" in js and b"\x00" not in js and VERSION.encode() in js
          and FOLDER.encode() in js, "Build JS first")
    files = {
        "plugin.json": read_source("plugin.json"),
        "package.json": json.dumps({k: PKG[k] for k in ("name", "version", "repository", "type", "description")},
                                   ensure_ascii=False, indent=2).encode(),
        "dist/index.js": js,
        "main.py": read_source("main.py"),
        "fetch_driver.py": read_source("fetch_driver.py"),
        "LICENSE": read_source("LICENSE"),
        "licenses/MangoPeel-BSD-3-Clause.txt": read_source("src/overlay/LICENSE"),
        "licenses/RemixIcon-Apache-2.0.txt": read_source("src/overlay/RemixIcon-Apache-2.0.txt"),
        "licenses/decky-LGPL-2.1.txt": (PROJECT / "node_modules/@decky/api/LICENSE").read_bytes(),
    }
    for suffix in (".md", ".ko.md"):
        readme = "README" + suffix
        files[readme] = re.sub(
            r"<!-- screenshots:start -->.*?<!-- screenshots:end -->\n*",
            "", read_source(readme).decode().replace("\r\n", "\n"), flags=re.DOTALL,
        ).encode()
        for guide in ("OVERLAY", "THIRD_PARTY"):
            files[guide + suffix] = read_source(guide + suffix)
    files.update((file, read_source(file)) for file in module_files())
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
            check(all(z.read(FOLDER+"/"+n) == data for n, data in files.items()), "Packaged file differs")
            check(len({n.casefold() for n in files}) == len(files), "Names differ only in case")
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
        result = publish(out, target)
        print("ZIP, CRC, temporary installation and uninstall passed.", "AMD download verified." if live else "Simulated download.")
        print(name, target.stat().st_size, result)


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument("--live", action="store_true", help="Test the extracted ZIP with a real AMD download")
    build(live=parser.parse_args().live)
