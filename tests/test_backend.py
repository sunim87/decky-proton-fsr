"""Run from the project root with python -m unittest discover -s tests."""

import asyncio
import hashlib
import json
import os
from pathlib import Path
import stat
import subprocess
import sys
import tempfile
from types import ModuleType
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
with patch.dict(sys.modules, decky=ModuleType("decky")):
    import main


def put(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return path


def manifest(library="../../../lib/liblsfg-vk-layer.so"):
    layer = {"name": "VK_LAYER_LSFGVK_frame_generation", "library_path": library}
    return json.dumps({"layer": layer}).encode()


def deny_path(method, denied):
    original = getattr(Path, method)

    def check(path, *args, **kwargs):
        if path == denied:
            raise PermissionError(path)
        return original(path, *args, **kwargs)

    return patch.object(Path, method, check)


def vdf(entry):
    return ('"UserLocalConfigStore" { "Software" { "VALVE" { "Steam" { "Apps" {\n'
            '// The app name or other subtrees can contain braces and escaped quotes.\n'
            '"18" { "LaunchOptions" "wrong" }\n"19" { "name" "example {game}" ' +
            entry + ' } } } } } }').encode()


class BackendTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.home = Path(temp.name)
        self.bin = b"test package"
        self.package = put(self.home / "plugin/assets" / main.DLL, self.bin)
        self.path = self.home / ".local/share/decky-fsr/4.1.2" / main.DLL
        self.owner = self.path.with_name(main.OWNER)
        self.steam = self.home / ".local/share/Steam"
        self.vdf = self.steam / "userdata/42/config/localconfig.vdf"
        self.layer = self.home / ".local/share/vulkan/implicit_layer.d/VkLayer_LSFGVK_frame_generation.json"
        self.library = self.home / ".local/lib/liblsfg-vk-layer.so"
        self.conf = self.home / ".config/lsfg-vk/conf.toml"
        self.backend = main.Plugin()
        self.enterContext(patch.multiple(main.decky, create=True, DECKY_USER_HOME=str(self.home),
                                         DECKY_PLUGIN_DIR=str(self.home / "plugin")))
        self.enterContext(patch.multiple(main, SIZE=len(self.bin),
                                         SHA256=hashlib.sha256(self.bin).hexdigest()))

    async def test_lifecycle(self):
        before = await self.backend.get_status()
        self.assertEqual(before["state"], "missing")
        self.assertEqual(before["path"], str(self.path))
        self.assertEqual(before["makopath"], str(self.home / ".local/bin/mako-run"))
        self.assertFalse(self.path.parent.exists())
        first, second = await asyncio.gather(self.backend.install_dll(), self.backend.install_dll())
        self.assertTrue(first["ok"] and second["ok"])
        self.assertEqual(first["state"], "installed")
        self.assertEqual(self.path.read_bytes(), self.bin)
        self.assertEqual((await self.backend.get_status())["state"], "installed")
        unrelated = put(self.path.with_name("other.txt"), b"keep")
        for _ in range(2):
            removed = await self.backend.remove_dll()
            self.assertTrue(removed["ok"])
            self.assertEqual(removed["state"], "missing")
        self.assertFalse(self.path.exists())
        self.assertFalse(self.owner.exists())
        self.assertEqual(unrelated.read_bytes(), b"keep")
        self.assertEqual(self.package.read_bytes(), self.bin)

    async def test_bad_package(self):
        self.package.write_bytes(b"x" * len(self.bin))
        self.assertFalse((await self.backend.install_dll())["ok"])
        self.assertFalse(self.path.exists() or self.owner.exists())
        self.package.unlink()
        self.assertFalse((await self.backend.install_dll())["ok"])
        self.assertFalse(self.path.exists() or self.owner.exists())

    async def test_download_only_on_explicit_install(self):
        self.package.unlink()
        helper = put(self.home / "plugin/fetch_driver.py", b"# mock")

        def download(command, **kwargs):
            self.assertEqual(command[1:], ["-I", "-B", str(helper)])
            self.assertEqual(kwargs["stdin"], subprocess.DEVNULL)
            self.assertIn("timeout", kwargs)
            kwargs["stdout"].write(self.bin)
            return subprocess.CompletedProcess(command, 0)

        with patch.object(main.subprocess, "run", side_effect=download) as request:
            self.assertEqual((await self.backend.get_status())["state"], "missing")
            self.assertTrue((await self.backend.remove_dll())["ok"])
            request.assert_not_called()
            for _ in range(2):
                self.assertTrue((await self.backend.install_dll())["ok"])
                self.assertEqual(self.path.read_bytes(), self.bin)
            self.assertTrue((await self.backend.remove_dll())["ok"])
            request.assert_called_once()

    async def test_failed_download_is_discarded(self):
        self.package.unlink()
        put(self.home / "plugin/fetch_driver.py", b"# mock")
        for code in (0, 2, 3, 4, 1, None):
            def fail(command, **kwargs):
                kwargs["stdout"].write(b"x" * len(self.bin))
                if code is None:
                    raise subprocess.TimeoutExpired(command, 180)
                return subprocess.CompletedProcess(command, code)
            with patch.object(main.subprocess, "run", side_effect=fail):
                self.assertFalse((await self.backend.install_dll())["ok"])
            self.assertEqual(list(self.path.parent.iterdir()), [])

    async def test_foreign_file_prevents_download(self):
        self.package.unlink()
        put(self.path, b"unrelated")
        with patch.object(main, "_download") as request:
            self.assertEqual((await self.backend.install_dll())["state"], "foreign")
            request.assert_not_called()
        self.assertEqual(self.path.read_bytes(), b"unrelated")

    async def test_no_clobber(self):
        put(self.path, self.bin)
        for action in (self.backend.install_dll, self.backend.remove_dll):
            blocked = await action()
            self.assertEqual(blocked["state"], "foreign")
            self.assertFalse(blocked["ok"])
            self.assertEqual(self.path.read_bytes(), self.bin)
        put(self.owner, b"unrelated")
        self.assertFalse((await self.backend.remove_dll())["ok"])
        self.assertEqual(self.owner.read_bytes(), b"unrelated")

    async def test_changed_dll(self):
        self.assertTrue((await self.backend.install_dll())["ok"])
        data = b"x" * len(self.bin)
        self.path.write_bytes(data)
        for action in (self.backend.install_dll, self.backend.remove_dll):
            blocked = await action()
            self.assertEqual(blocked["state"], "changed")
            self.assertFalse(blocked["ok"])
            self.assertEqual(self.path.read_bytes(), data)

    async def test_replaced_dll(self):
        await self.backend.install_dll()
        self.path.rename(self.path.with_name("old.dll"))
        self.path.write_bytes(self.bin)
        self.assertFalse((await self.backend.remove_dll())["ok"])
        self.assertEqual(self.path.read_bytes(), self.bin)

    async def test_file_changed_during_verification(self):
        await self.backend.install_dll()
        original_hash = main._hash

        def swap_after_read(path):
            digest = original_hash(path)
            self.path.rename(self.path.with_name("old.dll"))
            self.path.write_bytes(b"new")
            return digest

        with patch.object(main, "_hash", side_effect=swap_after_read):
            self.assertFalse((await self.backend.remove_dll())["ok"])
        self.assertEqual(self.path.read_bytes(), b"new")

    async def test_reinstall_if_user_removed_file(self):
        await self.backend.install_dll()
        self.path.unlink()
        self.assertTrue((await self.backend.install_dll())["ok"])
        self.assertEqual(self.path.read_bytes(), self.bin)

    async def test_install_interrupted(self):
        publish = main._publish

        def fail_publish(src, dst):
            if dst == self.path:
                put(dst, b"keep")
            return publish(src, dst)

        with patch.object(main, "_publish", side_effect=fail_publish):
            self.assertFalse((await self.backend.install_dll())["ok"])
        self.assertEqual(self.path.read_bytes(), b"keep")
        self.assertFalse(self.owner.exists())

    async def test_reject_extra_hardlink(self):
        await self.backend.install_dll()
        try:
            os.link(self.path, self.home / "unexpected")
        except PermissionError:
            # Restricted Windows hosts prohibit link creation. Exercise the
            # guard with the same metadata Linux reports for a second link.
            self.simulate_link(self.path, stat.S_IFREG, 2)
        self.assertFalse((await self.backend.remove_dll())["ok"])
        self.assertTrue(self.path.exists())

    def simulate_link(self, path, mode, links):
        getter = main._info
        meta = os.stat_result((mode, 1, 1, links, 0, 0, 0, 0, 0, 0))
        self.enterContext(patch.object(main, "_info", side_effect=lambda p: meta if p == path else getter(p)))

    async def test_no_symlinks(self):
        self.path.parent.mkdir(parents=True)
        target = put(self.home / "outside" / main.DLL, self.bin)
        try:
            self.path.symlink_to(target)
        except OSError:
            self.simulate_link(self.path, stat.S_IFLNK, 1)
            self.simulate_link(self.owner, stat.S_IFLNK, 1)
            self.assertFalse((await self.backend.install_dll())["ok"])
            self.assertFalse((await self.backend.remove_dll())["ok"])
            self.simulate_link(self.path.parent, stat.S_IFLNK, 1)
            self.assertFalse(main._directory_safe(self.home, self.path.parent, False))
            self.assertEqual(target.read_bytes(), self.bin)
            return
        for action in (self.backend.install_dll, self.backend.remove_dll):
            self.assertFalse((await action())["ok"])
            self.assertTrue(self.path.is_symlink())
        self.path.unlink()
        self.path.parent.rmdir()
        self.path.parent.symlink_to(target.parent, target_is_directory=True)
        self.assertEqual((await self.backend.install_dll())["state"], "foreign")
        self.assertFalse((await self.backend.remove_dll())["ok"])
        self.assertEqual(target.read_bytes(), self.bin)

    async def test_tool_hints(self):
        self.assertIsNone((await self.backend.get_status(19))["lsfgProfile"])
        put(self.home / ".local/bin/mako-run", b"").chmod(0o700)
        put(self.home / ".lsfg", b"#!/bin/sh\n").chmod(0o700)
        put(self.layer, manifest())
        self.assertFalse((await self.backend.get_status(19))["lsfgLayer"])
        put(self.library, b"\x7fELF" + bytes(60))
        put(self.conf, b'[[profile]]\nactive_in = ["19"]\n')
        for name in ("proton-cachyos-11", "dwproton-11", "irrelevant"):
            put(self.steam / "compatibilitytools.d" / name / "proton", b"")
        active = await self.backend.get_status(19)
        self.assertTrue(active["mako"] and active["lsfg"] and active["lsfgLayer"])
        self.assertTrue(active["lsfgProfile"])
        self.assertFalse((await self.backend.get_status(18))["lsfgProfile"])
        self.assertEqual(active["protons"], ["dwproton-11", "proton-cachyos-11"])
        put(self.conf, b'[[profile]]\nactive_in = "-345"\n')
        self.assertTrue((await self.backend.get_status(2**32 - 345))["lsfgProfile"])
        self.assertFalse((await self.backend.get_status(3))["lsfgProfile"])

    async def test_lsfg_wrapper_must_be_nonempty_and_executable(self):
        wrapper = put(self.home / ".lsfg", b"")
        wrapper.chmod(0o700)
        self.assertFalse((await self.backend.get_status())["lsfg"])
        wrapper.write_bytes(b"#!/bin/sh\n")
        with patch.object(os, "access", return_value=False):
            self.assertFalse((await self.backend.get_status())["lsfg"])
        self.assertTrue((await self.backend.get_status())["lsfg"])

    async def test_lsfg_manifest_must_reference_readable_elf(self):
        put(self.library, b"\x7fELF" + bytes(60))
        for content in (b"", b"{", b"[]", b"{}", manifest(None), manifest(""),
                        manifest("missing.so"), manifest().replace(b"LSFGVK", b"OTHER")):
            with self.subTest(content=content):
                put(self.layer, content)
                self.assertFalse((await self.backend.get_status())["lsfgLayer"])
        custom = self.home / "other folder/liblsfg-vk-layer.so"
        put(self.layer, manifest(str(custom)))
        for content in (b"", b"not a library", b"\x7fEL"):
            put(custom, content)
            self.assertFalse((await self.backend.get_status())["lsfgLayer"])
        put(custom, b"\x7fELF" + bytes(60))
        with deny_path("open", custom):
            self.assertFalse((await self.backend.get_status())["lsfgLayer"])
        self.assertTrue((await self.backend.get_status())["lsfgLayer"])

    async def test_lsfg_global_dll_independent_of_app_and_profile(self):
        dll = self.steam / "steamapps/common/Lossless Scaling/lsfg-vk.dll"
        config = '[global]\ndll = ' + json.dumps(str(dll)) + '\n[[profile]]\nactive_in = ["19"]\n'
        put(self.conf, config.encode())
        self.assertFalse((await self.backend.get_status())["lsfgDll"])
        put(dll, b"")
        self.assertFalse((await self.backend.get_status(19))["lsfgDll"])
        put(dll, b"MZtest")
        with deny_path("open", dll):
            status = await self.backend.get_status(19)
            self.assertFalse(status["lsfgDll"])
            self.assertTrue(status["lsfgProfile"])
        status = await self.backend.get_status(0)
        self.assertTrue(status["lsfgDll"])
        self.assertIsNone(status["lsfgProfile"])
        self.assertNotIn(str(dll), str(status))
        self.assertFalse((await self.backend.get_status(18))["lsfgProfile"])
        with deny_path("open", self.conf):
            self.assertIsNone((await self.backend.get_status(19))["lsfgDll"])

    async def test_lsfg_dll_unknown_without_explicit_absolute_path(self):
        self.assertIsNone((await self.backend.get_status())["lsfgDll"])
        for source in (b"[invalid", b"\xff", b"", b"[global]\ndll=5",
                       b'[global]\ndll="lsfg-vk.dll"', b'[[profile]]\nactive_in=["19"]'):
            with self.subTest(source=source):
                put(self.conf, source)
                self.assertIsNone((await self.backend.get_status(19))["lsfgDll"])
        self.assertTrue((await self.backend.get_status(19))["lsfgProfile"])

    async def test_lsfg_system_parser_matches_dll_and_profiles(self):
        dll = put(self.home / "한글 폴더" / "lsfg.dll", b"MZtest")
        data = ('[global]\ndll = ' + json.dumps(str(dll), ensure_ascii=False) +
                '\n[[profile]]\nactive_in = ["19", 20]\n[[profile]]\nactive_in = "-345"\n').encode()
        put(self.conf, data)
        with patch.object(main, "tomllib", None), patch.dict(os.environ, LD_LIBRARY_PATH="bundled"):
            with patch.object(subprocess, "run", wraps=subprocess.run) as run:
                status = await self.backend.get_status(19)
            self.assertTrue(status["lsfgDll"] and status["lsfgProfile"])
            run.assert_called_once()
            args, kwargs = run.call_args
            expected = sys.executable if os.name == "nt" else "/usr/bin/python3"
            self.assertEqual(args[0], [expected, "-I", "-B", "-c", main._LSFG_TOML])
            self.assertNotIn("LD_LIBRARY_PATH", kwargs["env"])
            self.assertEqual(kwargs["input"], data)
            self.assertGreater(kwargs["timeout"], 0)
            self.assertTrue((await self.backend.get_status(20))["lsfgProfile"])
            self.assertTrue((await self.backend.get_status(2**32 - 345))["lsfgProfile"])
            self.assertIs((await self.backend.get_status(18))["lsfgProfile"], False)
            self.assertIsNone((await self.backend.get_status())["lsfgProfile"])

    async def test_lsfg_system_parser_default_and_malformed(self):
        with patch.object(main, "tomllib", None):
            for data in (b'[global]\n', b'[[profile]]\nname = "Default"\nactive_in = []\n'):
                put(self.conf, data)
                self.assertIs((await self.backend.get_status(19))["lsfgProfile"], False)
            for data in (b"[invalid", b"\xff"):
                put(self.conf, data)
                status = await self.backend.get_status(19)
                self.assertIsNone(status["lsfgProfile"])
                self.assertIsNone(status["lsfgDll"])

    async def test_lsfg_skip_system_parser_when_unnecessary(self):
        with patch.object(subprocess, "run") as run:
            with patch.object(main, "tomllib", None):
                self.assertIsNone(main._lsfg_config(self.home))
                put(self.conf, b'[global]\n')
                with deny_path("open", self.conf):
                    self.assertIsNone(main._lsfg_config(self.home))
                with self.conf.open("wb") as f:
                    f.truncate(4_194_305)
                self.assertIsNone(main._lsfg_config(self.home))
            if main.tomllib is not None:
                put(self.conf, b'[global]\n')
                self.assertEqual(main._lsfg_config(self.home), {"global": {}})
            run.assert_not_called()

    async def test_lsfg_system_parser_unavailable(self):
        put(self.conf, b'[[profile]]\nactive_in = ["19"]\n')
        failures = [OSError(), subprocess.TimeoutExpired("python", 3),
                    subprocess.CompletedProcess([], 0, stdout=b"invalid")]
        with patch.object(main, "tomllib", None), patch.object(subprocess, "run", side_effect=failures):
            for _ in failures:
                status = await self.backend.get_status(19)
                self.assertTrue(status["ok"])
                self.assertIsNone(status["lsfgProfile"])
                self.assertIsNone(status["lsfgDll"])

    async def test_optional_file_errors_are_independent(self):
        mako = put(self.home / ".local/bin/mako-run", b"")
        wrapper = put(self.home / ".lsfg", b"#!/bin/sh\n")
        mako.chmod(0o700)
        wrapper.chmod(0o700)
        layer = put(self.layer, manifest(str(self.library)))
        library = put(self.library, b"\x7fELF" + bytes(60))
        profile = put(self.conf, b'[[profile]]\nactive_in = ["19"]\n')
        put(self.steam / "compatibilitytools.d/DW-Proton Latest/proton", b"")
        for denied in (mako, wrapper, layer, library, profile):
            with self.subTest(denied=denied), deny_path("is_file", denied):
                status = await self.backend.install_dll(19)
                self.assertEqual(status["state"], "installed")
                self.assertEqual(status["mako"], denied != mako)
                self.assertEqual(status["lsfg"], denied != wrapper)
                self.assertEqual(status["lsfgLayer"], denied not in (layer, library))
                self.assertIs(status["lsfgProfile"], None if denied == profile else True)
                self.assertEqual(status["protons"], ["DW-Proton Latest"])

    async def test_steam_hint_skips_unreadable_root_but_options_stay_conservative(self):
        put(self.steam / "compatibilitytools.d/DW-Proton Latest/proton", b"")
        put(self.vdf, vdf('"LaunchOptions" "valid"'))
        other = self.home / ".steam/root"
        put(other / "userdata/42/config/localconfig.vdf", vdf('"LaunchOptions" "other"'))
        for method in ("is_dir", "resolve"):
            with self.subTest(method=method), deny_path(method, other):
                self.assertEqual((await self.backend.get_status())["protons"], ["DW-Proton Latest"])
                self.assertIsNone(await self.backend.read_options(19, 42))

    async def test_unreadable_proton_directory_or_entry(self):
        tools = self.steam / "compatibilitytools.d"
        put(tools / "DW-Proton Latest/proton", b"")
        put(tools / "DW-Proton Latest/version", b"dwproton-11.0-19")
        bad = put(tools / "Proton-CachyOS Latest/proton", b"")
        other = self.home / ".steam/root/compatibilitytools.d"
        put(other / "dwproton-11/proton", b"")
        for method in ("is_dir", "iterdir"):
            with self.subTest(method=method), deny_path(method, other), deny_path("is_file", bad):
                status = await self.backend.get_status()
                self.assertEqual(status["protonVersions"], {"DW-Proton Latest": "11.0-19"})

    async def test_proton_refresh_in_place(self):
        tools = self.steam / "compatibilitytools.d"
        dw = tools / "DW-Proton Latest"
        cachy = tools / "Proton-CachyOS Latest"
        put(dw / "version", b"1797266581 dwproton-11.0-18")
        self.assertEqual((await self.backend.get_status())["protons"], [])
        put(dw / "proton", b"")
        put(cachy / "proton", b"")
        put(cachy / "version", b"1797191455 cachyos-11.0-20261203-slr\n")
        initial = await self.backend.get_status()
        self.assertEqual(initial["protons"], [dw.name, cachy.name])
        self.assertEqual(initial["protonVersions"], {dw.name: "11.0-18", cachy.name: "11.0-20261203-slr"})
        put(dw / "version", b"1797266581 dwproton-11.0-19")
        self.assertEqual((await self.backend.get_status())["protonVersions"][dw.name], "11.0-19")
        (dw / "proton").unlink()
        self.assertEqual((await self.backend.get_status())["protons"], [cachy.name])

    async def test_ge_proton_latest_refresh(self):
        ge = self.steam / "compatibilitytools.d/GE-Proton Latest"
        put(ge / "version", b"1796087700 GE-Proton11-16\n")
        self.assertEqual((await self.backend.get_status())["protons"], [])
        put(ge / "proton", b"")
        self.assertEqual((await self.backend.get_status())["protonVersions"], {ge.name: "11-16"})
        put(ge / "version", b"1797276370 GE-Proton11-19\r\n")
        self.assertEqual((await self.backend.get_status())["protonVersions"], {ge.name: "11-19"})
        (ge / "proton").unlink()
        self.assertEqual((await self.backend.get_status())["protonVersions"], {})

    async def test_ge_proton_release_directories(self):
        tools = self.steam / "compatibilitytools.d"
        versions = {"GE-Proton11-19-x86_64": "11-19", "GE-Proton11-19": "11-19",
                    "GE-Proton11-17-aarch64": "11-17", "geproton-10-28": "10-28",
                    "GE-Proton-Latest": "11-16", "GE Proton": None}
        for name in [*versions, "forge-proton11-19", "GE-ProtonOther", "Proton 11.0"]:
            put(tools / name / "proton", b"")
        put(tools / "GE-Proton-Latest/version", b"GE-Proton11-16-x86_64")
        put(tools / "GE Proton/version", b"invalid\xff")
        status = await self.backend.get_status()
        self.assertEqual(status["protons"], sorted(versions, key=str.lower))
        self.assertEqual(status["protonVersions"], versions)

    async def test_ge_proton_version_file_takes_priority(self):
        tools = self.steam / "compatibilitytools.d"
        ge = tools / "GE-Proton11-16-x86_64"
        latest = tools / "GE-Proton Latest"
        for folder in (ge, latest):
            put(folder / "proton", b"")
            put(folder / "version", b"GE-Proton11-19")
        self.assertEqual((await self.backend.get_status())["protonVersions"],
                         {ge.name: "11-19", latest.name: "11-19"})
        put(latest / "version", b"GE-Proton11-19" + b" " * 513)
        with deny_path("lstat", ge / "version"):
            self.assertEqual((await self.backend.get_status())["protonVersions"],
                             {ge.name: "11-16", latest.name: None})

    async def test_proton_names_without_usable_version(self):
        tools = self.steam / "compatibilitytools.d"
        names = ["DW Proton", "DW-Proton Latest", "dwPROTON-11", "dw_proton"]
        for name in names:
            put(tools / name / "proton", b"")
        put(tools / names[1] / "version", b"unrecognized metadata")
        put(tools / names[2] / "version", b"dwproton-11.0-19" + b" " * 513)
        (tools / names[3] / "version").mkdir()
        status = await self.backend.get_status()
        self.assertEqual(status["protons"], sorted(names, key=str.lower))
        self.assertEqual(status["protonVersions"], dict.fromkeys(names))

    async def test_options(self):
        data = vdf(r'"lAUnchOptions" "WINEDLLOVERRIDES=\"a=b\" %command% -path C:\\test"')
        put(self.vdf, data)
        expected = r'WINEDLLOVERRIDES="a=b" %command% -path C:\test'
        self.assertEqual(await self.backend.read_options(19, 0), expected)
        self.assertEqual(await self.backend.read_options(19, 42), expected)
        self.assertEqual(self.vdf.read_bytes(), data)
        self.assertIsNone(await self.backend.read_options(19, 43))
        self.assertIsNone(await self.backend.read_options(17, 42))
        other = self.steam / "userdata/43/config/localconfig.vdf"
        put(other, vdf(""))
        self.assertIsNone(await self.backend.read_options(19, 0))
        self.assertEqual(await self.backend.read_options(19, 42), expected)
        self.assertEqual(await self.backend.read_options(19, 43), "")

    async def test_fail_closed(self):
        for invalid in (b"", vdf("unknown"), vdf("")[:-1], vdf('"LaunchOptions" { }'),
                        vdf('"LaunchOptions" "a" "LaunchOptions" "b"'), b"\xFF"):
            put(self.vdf, invalid)
            self.assertIsNone(await self.backend.read_options(19, 42))
        put(self.vdf, vdf(""))
        for appid, account in [(2**31, 42), (19, -1), (19, "../"), (19.0, 42), (19, 2**32)]:
            self.assertIsNone(await self.backend.read_options(appid, account))


if __name__ == "__main__":
    unittest.main()
