"""Run from the project root with python -m unittest discover -s tests."""

import asyncio
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import stat
import struct
import subprocess
import sys
import tempfile
from types import ModuleType
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
with patch.dict(sys.modules, decky=ModuleType("decky")):
    import main


def put(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return path


def pe_dll():
    # A PE32+ header and one section that ends at byte 1024.
    data = bytearray(1024)
    data[:2] = b"MZ"
    struct.pack_into("<I", data, 60, 64)
    struct.pack_into("<4sHH12xHHH", data, 64, b"PE\0\0", 0x8664, 1, 240, 0x2022, 0x20b)
    struct.pack_into("<II", data, 64 + 24 + 240 + 16, 512, 512)
    return bytes(data)


def elf_layer(bits=64):
    data = bytearray(1024)
    data[:7] = b"\x7fELF" + bytes([2 if bits == 64 else 1, 1, 1])
    struct.pack_into("<H", data, 16, 3)  # Shared object
    if bits == 64:
        struct.pack_into("<Q", data, 32, 64)
        struct.pack_into("<HH", data, 54, 56, 1)
        struct.pack_into("<I28xQ", data, 64, 1, len(data))
    else:
        struct.pack_into("<I", data, 28, 52)
        struct.pack_into("<HH", data, 42, 32, 1)
        struct.pack_into("<I12xI", data, 52, 1, len(data))
    return bytes(data)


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


def replace_when_closed(path, data):
    original = Path.open

    @contextmanager
    def read(file, *args, **kwargs):
        with original(file, *args, **kwargs) as stream:
            yield stream
        if file.resolve() == path.resolve():
            replacement = file.with_name(file.name + ".new")
            with original(replacement, "wb") as stream:
                stream.write(data)
            replacement.replace(file)

    return patch.object(Path, "open", read)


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

    async def test_unreadable_eclipse_folder_does_not_stop_the_plugin(self):
        class Denied(type(Path())):
            def is_file(self, **kwargs):
                raise PermissionError(13, "denied")
        with patch.multiple(main.decky, create=True, DECKY_PLUGIN_RUNTIME_DIR=str(self.home), logger=Mock()), \
                patch.object(main, "Overlay"), patch.object(main, "Path", Denied):
            await self.backend._main()
            main.decky.logger.warning.assert_called_once()

    @unittest.skipUnless(hasattr(os, "fork"), "ends a real process")
    def test_power_loss_while_publishing_the_dll_does_not_lock_it(self):
        for step in ("receipt linked", "receipt published", "dll linked", "dll published"):
            with self.subTest(step):
                self.addCleanup(main._drop_interrupted.cache_clear)
                main._drop_interrupted.cache_clear()
                index = ("receipt linked", "receipt published", "dll linked", "dll published").index(step)
                pid = os.fork()
                if not pid:
                    try:
                        links, real = [], os.link

                        def link(*args):
                            real(*args)
                            links.append(1)
                            if len(links) == index // 2 + 1 and not index % 2:
                                os._exit(7)

                        publish, done = main._publish, []

                        def published(*args):
                            publish(*args)
                            done.append(1)
                            if len(done) == index // 2 + 1:
                                os._exit(7)

                        os.link, main._publish = link, published
                        main._manage(self.home, self.path, "install")
                    finally:
                        os._exit(1)
                self.assertEqual(os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1]), 7)
                self.assertTrue(list(self.path.parent.glob(".install-*")))
                self.assertEqual(main._manage(self.home, self.path, "install")[0], "installed")
                self.assertEqual(list(self.path.parent.glob(".install-*")), [])
                self.assertEqual(main._manage(self.home, self.path, "remove")[0], "missing")

    def test_unknown_files_in_a_staging_like_folder_are_kept(self):
        main._drop_interrupted.cache_clear()
        self.addCleanup(main._drop_interrupted.cache_clear)
        other = put(self.path.parent / ".install-abcd1234/notes.txt", b"mine")
        main._manage(self.home, self.path, "status")
        self.assertEqual(other.read_bytes(), b"mine")

    async def test_eclipse_status_distinguishes_idle_from_an_unreported_file_write(self):
        self.backend._mods_lock = asyncio.Lock()
        with patch.object(main.Plugin, "eclipse_manager") as manager:
            state = {"phase": "idle", "jobs": []}
            manager.downloads.status.return_value = state
            async with self.backend._mods_lock:
                self.assertTrue((await self.backend.eclipse_status(42))["file_busy"])
            self.assertFalse((await self.backend.eclipse_status(42))["file_busy"])
            self.assertNotIn("file_busy", state)

    async def test_eclipse_summary_and_priority_never_request_a_full_scan(self):
        with patch.object(main.Plugin, "eclipse_manager") as manager:
            summary = {"count": 1, "active": True}
            manager.downloads.transfer_count.return_value = summary
            manager.downloads.prioritize.return_value = True
            games = [dict(appid="123", title="Test", restore=True), dict(appid="345", title=None, restore=False)]
            manager.pending_launch_games.return_value = games
            self.assertEqual(await self.backend.eclipse_transfer_count(42), summary)
            self.assertTrue(await self.backend.eclipse_prioritize("game"))
            manager.downloads.prioritize.assert_called_once_with("game")
            self.assertEqual(await self.backend.eclipse_pending_launch_games(42), games)
            manager.pending_launch_games.assert_called_once_with(42)
            manager.downloads.status.assert_not_called()
            manager.launch_task.assert_not_called()

    async def test_snapshot_uses_the_same_shared_path_as_installation(self):
        with patch.object(main.diagnostics, "snapshot", return_value={}) as snapshot:
            await self.backend.game_snapshot(42)
            snapshot.assert_called_once_with(42, self.home.stat().st_uid, shared_dll=self.path)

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

    async def test_unreadable_helper_is_not_reported_as_network_failure(self):
        self.package.unlink()
        helper = put(self.home / "plugin/fetch_driver.py", b"# mock")
        with deny_path("open", helper), patch.object(main, "_system_python") as run:
            run.return_value = subprocess.CompletedProcess([], 2)
            result = await self.backend.install_dll()
            self.assertIn("모듈", result["message"])
            run.assert_not_called()
        self.assertFalse(self.path.exists())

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

    async def test_dll_swapped_after_verification_is_preserved(self):
        await self.backend.install_dll()
        inspect = main._inspect

        def swap(path, **kwargs):
            result = inspect(path, **kwargs)
            path.rename(path.with_name("old.dll"))
            path.write_bytes(b"replacement")
            return result

        with patch.object(main, "_inspect", side_effect=swap):
            self.assertEqual((await self.backend.remove_dll())["state"], "changed")
        self.assertEqual(self.path.read_bytes(), b"replacement")
        self.assertTrue(self.owner.is_file())

    async def test_cached_dll_must_still_be_readable(self):
        await self.backend.install_dll()
        with patch.object(main, "_hash", wraps=main._hash) as hashed:
            self.assertEqual((await self.backend.get_status())["state"], "installed")
            with deny_path("open", self.path):
                self.assertEqual((await self.backend.get_status())["state"], "error")
            self.assertEqual((await self.backend.get_status())["state"], "installed")
            hashed.assert_not_called()

    async def test_remove_preserves_replaced_marker(self):
        await self.backend.install_dll()
        unlink = Path.unlink

        def swap_marker(file, *args, **kwargs):
            unlink(file, *args, **kwargs)
            if file == self.path:
                self.owner.rename(self.owner.with_name("old-receipt"))
                self.owner.write_bytes(b"new receipt")

        with patch.object(Path, "unlink", swap_marker):
            self.assertFalse((await self.backend.remove_dll())["ok"])
        self.assertEqual(self.owner.read_bytes(), b"new receipt")

    async def test_explicit_removal_reports_missing_dll_when_receipt_cleanup_fails(self):
        await self.backend.install_dll()
        with deny_path("unlink", self.owner):
            result = await self.backend.remove_dll()
        self.assertFalse(self.path.exists())
        self.assertTrue(self.owner.exists())
        self.assertEqual(result["state"], "missing")
        self.assertIn("기록", result["message"])
        self.assertEqual((await self.backend.install_dll())["state"], "installed")

    async def test_do_not_erase_marker_that_appears_during_install(self):
        inspect = main._inspect
        calls = 0

        def add_foreign_marker(path, **kwargs):
            nonlocal calls
            result = inspect(path, **kwargs)
            calls += 1
            if calls == 2:
                put(self.owner, b"unrelated")
            return result

        with patch.object(main, "_inspect", side_effect=add_foreign_marker):
            self.assertFalse((await self.backend.install_dll())["ok"])
        self.assertEqual(self.owner.read_bytes(), b"unrelated")
        self.assertFalse(self.path.exists())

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

    async def test_marker_edited_after_publication_stops_dll_install(self):
        publish = main._publish

        def edit_receipt(src, dst):
            publish(src, dst)
            if dst == self.owner:
                dst.write_bytes(b"foreign receipt")

        with patch.object(main, "_publish", side_effect=edit_receipt):
            self.assertFalse((await self.backend.install_dll())["ok"])
        self.assertEqual(self.owner.read_bytes(), b"foreign receipt")
        self.assertFalse(self.path.exists())

    async def test_failed_publication_preserves_in_place_marker_edit(self):
        publish = main._publish

        def fail(src, dst):
            if dst == self.path:
                self.owner.write_bytes(b"foreign receipt")
                raise FileExistsError()
            publish(src, dst)

        with patch.object(main, "_publish", side_effect=fail):
            self.assertFalse((await self.backend.install_dll())["ok"])
        self.assertFalse(self.path.exists())
        self.assertTrue(self.owner.exists())
        self.assertEqual(self.owner.read_bytes(), b"foreign receipt")

    async def test_posix_publish_releases_staging_link_before_next_step(self):
        # An interruption between publishing the owner receipt and the DLL can
        # leave the staging directory behind. The receipt must be single-linked
        # at that point so the next install can recognize and reuse it.
        staged = put(self.home / ".install-example" / main.OWNER, b"receipt")
        target = self.home / main.OWNER
        if os.name == "nt":
            # The Windows sandbox disallows hard links. Simulate the second
            # name and check that the original is released by _publish itself.
            def link(src, dst):
                dst.write_bytes(src.read_bytes())
            with patch.object(os, "name", "posix"), patch.object(os, "link", side_effect=link):
                main._publish(staged, target)
        else:
            main._publish(staged, target)
        self.assertFalse(staged.exists())
        self.assertTrue(main._plain(target.stat()))
        self.assertEqual(target.read_bytes(), b"receipt")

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

    async def test_empty_mako_is_not_installed(self):
        put(self.home / ".local/bin/mako-run", b"").chmod(0o700)
        self.assertFalse((await self.backend.get_status())["mako"])

    async def test_empty_or_unreadable_proton_is_not_installed(self):
        tools = self.steam / "compatibilitytools.d"
        script = put(tools / "DW-Proton Latest/proton", b"")
        put(tools / "GE-Proton11-19/proton", b"#!/usr/bin/python3\n")
        self.assertEqual((await self.backend.get_status())["protons"], ["GE-Proton11-19"])
        script.write_bytes(b"#!/usr/bin/python3\n")
        with deny_path("open", script):
            self.assertEqual((await self.backend.get_status())["protons"], ["GE-Proton11-19"])
        self.assertEqual((await self.backend.get_status())["protons"], ["DW-Proton Latest", "GE-Proton11-19"])

    async def test_mako_only_distinguishes_missing_and_unreadable_lsfg(self):
        put(self.home / ".local/bin/mako-run", b"#!/bin/sh\n").chmod(0o700)
        self.assertTrue((await self.backend.get_status(19))["lsfgAbsent"])
        put(self.conf, b"[[invalid")
        self.assertFalse((await self.backend.get_status(19))["lsfgAbsent"])
        with deny_path("open",self.conf):
            self.assertFalse((await self.backend.get_status(19))["lsfgAbsent"])

    async def test_tool_hints(self):
        self.assertIsNone((await self.backend.get_status(19))["lsfgProfile"])
        put(self.home / ".local/bin/mako-run", b"#!/bin/sh\n").chmod(0o700)
        put(self.home / ".lsfg", b"#!/bin/sh\n").chmod(0o700)
        put(self.layer, manifest())
        self.assertFalse((await self.backend.get_status(19))["lsfgLayer"])
        put(self.library, elf_layer())
        put(self.conf, b'[[profile]]\nactive_in = ["19"]\n')
        for name in ("proton-cachyos-11", "dwproton-11", "irrelevant"):
            put(self.steam / "compatibilitytools.d" / name / "proton", b"#!/usr/bin/python3\n")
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
        put(self.library, elf_layer())
        for content in (b"", b"{", b"[]", b"{}", manifest(None), manifest(""),
                        manifest("missing.so"), manifest().replace(b"LSFGVK", b"OTHER")):
            with self.subTest(content=content):
                put(self.layer, content)
                self.assertFalse((await self.backend.get_status())["lsfgLayer"])
        custom = self.home / "other folder/liblsfg-vk-layer.so"
        put(self.layer, manifest(str(custom)))
        for content in (b"", b"not a library", b"\x7fEL", b"\x7fELF"):
            put(custom, content)
            self.assertFalse((await self.backend.get_status())["lsfgLayer"])
        put(custom, elf_layer())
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
        put(dll, pe_dll())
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

    async def test_lsfg_dll_cannot_be_a_text_file_truncated_header_or_executable(self):
        dll = self.home / "Lossless.dll"
        put(self.conf, ('[global]\ndll=' + json.dumps(str(dll))).encode())
        exe = bytearray(pe_dll())
        exe[64 + 23] &= ~0x20
        for data in (b"unrelated", b"MZ", pe_dll()[:64], exe):
            put(dll, data)
            self.assertIs((await self.backend.get_status())["lsfgDll"], False)

    async def test_lsfg_dll_rejects_incomplete_copy_after_headers(self):
        dll = self.home / "Lossless.dll"
        put(self.conf, ('[global]\ndll=' + json.dumps(str(dll))).encode())
        for length in (88, 512, 900):
            put(dll, pe_dll()[:length])
            self.assertFalse((await self.backend.get_status())["lsfgDll"])
        put(dll, pe_dll())
        self.assertTrue((await self.backend.get_status())["lsfgDll"])

    async def test_lsfg_layer_rejects_incomplete_copy_after_headers(self):
        put(self.layer, manifest())
        for bits in (32, 64):
            for length in (64, 128, 900):
                put(self.library, elf_layer(bits)[:length])
                self.assertFalse((await self.backend.get_status())["lsfgLayer"])
            put(self.library, elf_layer(bits))
            self.assertTrue((await self.backend.get_status())["lsfgLayer"])

    async def test_lsfg_layer_replaced_during_dependency_probe_is_not_ready(self):
        for changed in (self.layer, self.library):
            put(self.layer, manifest())
            put(self.library, elf_layer())
            with self.subTest(changed=changed), replace_when_closed(changed, b"incomplete"):
                self.assertFalse(main._lsfg_layer(self.home))
            self.assertEqual(changed.read_bytes(), b"incomplete")

    async def test_lsfg_dll_replaced_during_probe_is_not_ready(self):
        dll = put(self.home / "Lossless.dll", pe_dll())
        config = {"global": {"dll": str(dll)}}
        with replace_when_closed(dll, b"incomplete"):
            self.assertFalse(main._lsfg_dll(config))
        self.assertEqual(dll.read_bytes(), b"incomplete")

    async def test_profile_changed_while_checking_dll_refreshes_both_results(self):
        dll = put(self.home / "Lossless.dll", pe_dll())
        registered = ('[global]\ndll=' + json.dumps(str(self.home / "new.dll")) +
                      '\n[[profile]]\nactive_in=["19"]\n').encode()
        probe = main._lsfg_dll

        def update(config):
            result = probe(config)
            if result:
                put(self.conf.with_name("next.toml"), registered).replace(self.conf)
            return result

        for parser in (main.tomllib, None):
            put(self.conf, ('[global]\ndll=' + json.dumps(str(dll)) + '\n[[profile]]\nactive_in=[]').encode())
            with self.subTest(parser=parser), patch.object(main, "tomllib", parser), \
                    patch.object(main, "_lsfg_dll", side_effect=update):
                status = await self.backend.get_status(19)
                self.assertIs(status["lsfgProfile"], True)
                self.assertIs(status["lsfgDll"], False)

    async def test_lsfg_dll_unknown_without_explicit_absolute_path(self):
        self.assertIsNone((await self.backend.get_status())["lsfgDll"])
        for source in (b"[invalid", b"\xff", b"", b"[global]\ndll=5",
                       b'[global]\ndll="lsfg-vk.dll"', b'[[profile]]\nactive_in=["19"]'):
            with self.subTest(source=source):
                put(self.conf, source)
                self.assertIsNone((await self.backend.get_status(19))["lsfgDll"])
        self.assertTrue((await self.backend.get_status(19))["lsfgProfile"])

    async def test_lsfg_system_parser_matches_dll_and_profiles(self):
        dll = put(self.home / "한글 폴더" / "lsfg.dll", pe_dll())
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

    async def test_system_parser_keeps_valid_profiles_after_a_bad_entry(self):
        put(self.conf, b'profile=["bad entry",{active_in=["19"]}]\n')
        for parser in (main.tomllib, None):
            with patch.object(main, "tomllib", parser):
                self.assertTrue((await self.backend.get_status(19))["lsfgProfile"])
                self.assertIsNone((await self.backend.get_status(20))["lsfgProfile"])

    async def test_unfinished_and_malformed_registration_lists_are_unknown(self):
        for parser in (main.tomllib, None):
            with self.subTest(parser=parser), patch.object(main, "tomllib", parser):
                for data in (b"", b"\xef\xbb\xbf  \n", b'[[profile]]\nactive_in=[["19"]]',
                             b'[[profile]]\nactive_in=[false, 19.0, {id="19"}]',
                             b'[[profile]]\nactive_in=[2026-12-20]'):
                    put(self.conf, data)
                    self.assertIsNone((await self.backend.get_status(19))["lsfgProfile"], data)
                put(self.conf, b'[[profile]]\nactive_in=[false, ["20"],"19"]')
                self.assertTrue((await self.backend.get_status(19))["lsfgProfile"])
                self.assertIsNone((await self.backend.get_status(20))["lsfgProfile"])

    async def test_lsfg_configuration_saved_with_utf8_bom(self):
        dll = put(self.home / "한글" / "Lossless.dll", pe_dll())
        content = ('[global]\ndll = ' + json.dumps(str(dll), ensure_ascii=False) +
                   '\n[[profile]]\nactive_in = ["19"]\n')
        data = content.encode("utf-8-sig")
        put(self.conf, data)
        for parser in (main.tomllib, None):
            with self.subTest(parser=parser), patch.object(main, "tomllib", parser):
                status = await self.backend.get_status(19)
                self.assertTrue(status["lsfgProfile"])
                self.assertTrue(status["lsfgDll"])
        self.assertEqual(self.conf.read_bytes(), data)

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

    async def test_lsfg_comments_are_not_a_complete_profile_snapshot(self):
        for data in (b"# saving profiles\n", b"\xef\xbb\xbf  # comment\r\n"):
            put(self.conf, data)
            status = await self.backend.get_status(19)
            self.assertIsNone(status["lsfgProfile"])
            self.assertFalse(status["lsfgAbsent"])
        put(self.conf, b"profile = []\n")
        self.assertFalse((await self.backend.get_status(19))["lsfgProfile"])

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

    async def test_profile_changed_during_system_parse_reloads_before_return(self):
        put(self.conf, b'[[profile]]\nactive_in = ["20"]\n')
        original = main._system_python

        def replace_after_parse(*args, **kwargs):
            result = original(*args, **kwargs)
            if b'"20"' in kwargs["input"]:
                put(self.conf.with_name("next.toml"), b'[[profile]]\nactive_in = ["19"]\n').replace(self.conf)
            return result

        with patch.object(main, "tomllib", None), patch.object(main, "_system_python", side_effect=replace_after_parse):
            self.assertTrue((await self.backend.get_status(19))["lsfgProfile"])

    @unittest.skipIf(main.tomllib is None, "Requires the native TOML parser")
    async def test_profile_reload_after_incomplete_save_during_native_parse(self):
        put(self.conf, b'[[profile]]\nactive_in = ["19"')
        parse = main.tomllib.loads

        def finish_save(text):
            if not text.endswith("]"):
                put(self.conf.with_name("next.toml"), b'[[profile]]\nactive_in = ["19"]').replace(self.conf)
            return parse(text)

        with patch.object(main.tomllib, "loads", side_effect=finish_save):
            self.assertTrue((await self.backend.get_status(19))["lsfgProfile"])

    async def test_continuous_profile_replacement_is_bounded_and_unknown(self):
        put(self.conf, b'[[profile]]\nactive_in = ["20"]\n')

        def replace_after_parse(*args, **kwargs):
            put(self.conf.with_name("next.toml"), kwargs["input"] + b"\n").replace(self.conf)
            return subprocess.CompletedProcess([], 0, stdout=b'{"profile": []}')

        with patch.object(main, "tomllib", None), patch.object(main, "_system_python", side_effect=replace_after_parse) as run:
            status = await self.backend.get_status(19)
            self.assertIsNone(status["lsfgProfile"])
            self.assertLessEqual(run.call_count, 2)

    async def test_optional_file_errors_are_independent(self):
        mako = put(self.home / ".local/bin/mako-run", b"#!/bin/sh\n")
        wrapper = put(self.home / ".lsfg", b"#!/bin/sh\n")
        mako.chmod(0o700)
        wrapper.chmod(0o700)
        layer = put(self.layer, manifest(str(self.library)))
        library = put(self.library, elf_layer())
        profile = put(self.conf, b'[[profile]]\nactive_in = ["19"]\n')
        put(self.steam / "compatibilitytools.d/DW-Proton Latest/proton", b"#!/usr/bin/python3\n")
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
        put(self.steam / "compatibilitytools.d/DW-Proton Latest/proton", b"#!/usr/bin/python3\n")
        put(self.vdf, vdf('"LaunchOptions" "valid"'))
        other = self.home / ".steam/root"
        put(other / "userdata/42/config/localconfig.vdf", vdf('"LaunchOptions" "other"'))
        for method in ("stat", "resolve"):
            with self.subTest(method=method), deny_path(method, other):
                self.assertEqual((await self.backend.get_status())["protons"], ["DW-Proton Latest"])
                self.assertIsNone(await self.backend.read_options(19, 42))

    async def test_unreadable_proton_directory_or_entry(self):
        tools = self.steam / "compatibilitytools.d"
        put(tools / "DW-Proton Latest/proton", b"#!/usr/bin/python3\n")
        put(tools / "DW-Proton Latest/version", b"dwproton-11.0-19")
        bad = put(tools / "Proton-CachyOS Latest/proton", b"#!/usr/bin/python3\n")
        other = self.home / ".steam/root/compatibilitytools.d"
        put(other / "dwproton-11/proton", b"#!/usr/bin/python3\n")
        for method in ("is_dir", "iterdir"):
            with self.subTest(method=method), deny_path(method, other), deny_path("is_file", bad):
                status = await self.backend.get_status()
                self.assertEqual(status["protonVersions"], {"DW-Proton Latest": "11.0-19"})

    async def test_proton_model_hint_tracks_changes_and_incomplete_launchers(self):
        tools = self.steam / "compatibilitytools.d"
        launcher = tools / "GE-Proton Latest/proton"
        put(launcher, b"PROTON_FSR4_UPGRADE")
        put(tools / "dwproton-11/proton", b"PROTON_FSR4_UPGRADE FSR4_MODEL")
        self.assertEqual((await self.backend.get_status())["protonFsr"],
                         {"GE-Proton Latest": False, "dwproton-11": True})
        put(launcher, b"PROTON_FSR4_UPGRADE PROTON_FSR4_MODEL")
        self.assertTrue((await self.backend.get_status())["protonFsr"]["GE-Proton Latest"])
        put(launcher, b" " * (512 * 1024) + b"PROTON_FSR4_UPGRADE PROTON_FSR4_MODEL")
        self.assertFalse((await self.backend.get_status())["protonFsr"]["GE-Proton Latest"])

    async def test_proton_refresh_in_place(self):
        tools = self.steam / "compatibilitytools.d"
        dw = tools / "DW-Proton Latest"
        cachy = tools / "Proton-CachyOS Latest"
        put(dw / "version", b"1797266581 dwproton-11.0-18")
        self.assertEqual((await self.backend.get_status())["protons"], [])
        put(dw / "proton", b"#!/usr/bin/python3\n")
        put(cachy / "proton", b"#!/usr/bin/python3\n")
        put(cachy / "version", b"1797191455 cachyos-11.0-20261203-slr\n")
        initial = await self.backend.get_status()
        self.assertEqual(initial["protons"], [dw.name, cachy.name])
        self.assertEqual(initial["protonVersions"], {dw.name: "11.0-18", cachy.name: "11.0-20261203-slr"})
        put(dw / "version", b"1797266581 dwproton-11.0-19")
        self.assertEqual((await self.backend.get_status())["protonVersions"][dw.name], "11.0-19")
        (dw / "proton").unlink()
        self.assertEqual((await self.backend.get_status())["protons"], [cachy.name])

    async def test_mismatched_proton_metadata_does_not_leak_another_family_version(self):
        tools = self.steam / "compatibilitytools.d"
        dw = tools / "DW-Proton Latest"
        cachy = tools / "Proton-CachyOS Latest"
        for folder in (dw, cachy):
            put(folder / "proton", b"#!/usr/bin/python3\n")
        put(dw / "version", b"1797191455 cachyos-11.0-20261203-slr")
        put(cachy / "version", b"1797266581 dwproton-11.0-19")
        self.assertEqual((await self.backend.get_status())["protonVersions"], {dw.name: None, cachy.name: None})
        put(cachy / "version", b"1797191455 cachyos-11.0-20261203-slr-x86_64")
        put(dw / "version", b"1797266581 dwproton-11.0-19-x86_64")
        self.assertEqual((await self.backend.get_status())["protonVersions"],
                         {dw.name: "11.0-19", cachy.name: "11.0-20261203-slr"})

    async def test_duplicate_steam_root_does_not_erase_known_proton_version(self):
        other = self.home / ".steam/root"
        for root in (self.steam, other):
            put(root / "compatibilitytools.d/DW-Proton Latest/proton", b"#!/usr/bin/python3\n")
        put(self.steam / "compatibilitytools.d/DW-Proton Latest/version", b"dwproton-11.0-19")
        for roots in ([self.steam, other], [other, self.steam]):
            with patch.object(main, "_steam_roots", return_value=roots):
                self.assertEqual((await self.backend.get_status())["protonVersions"],
                                 {"DW-Proton Latest": "11.0-19"})

    async def test_ge_proton_latest_refresh(self):
        ge = self.steam / "compatibilitytools.d/GE-Proton Latest"
        put(ge / "version", b"1796087700 GE-Proton11-16\n")
        self.assertEqual((await self.backend.get_status())["protons"], [])
        put(ge / "proton", b"#!/usr/bin/python3\n")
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
            put(tools / name / "proton", b"#!/usr/bin/python3\n")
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
            put(folder / "proton", b"#!/usr/bin/python3\n")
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
            put(tools / name / "proton", b"#!/usr/bin/python3\n")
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

    async def test_unknown_account_cannot_select_out_of_range_user_directory(self):
        put(self.steam / "userdata/4294967296/config/localconfig.vdf", vdf('"LaunchOptions" "invalid"'))
        self.assertIsNone(await self.backend.read_options(19, 0))
        put(self.vdf, vdf('"LaunchOptions" "real"'))
        self.assertEqual(await self.backend.read_options(19, 0), "real")

    async def test_suppressed_permission_errors_do_not_hide_a_second_account(self):
        put(self.vdf, vdf('"LaunchOptions" "not necessarily current"'))
        other = self.steam / "userdata/43"
        put(other / "config/localconfig.vdf", vdf('"LaunchOptions" "other"'))
        original = Path.is_dir

        def quiet_is_dir(path):
            # Some pathlib versions return False for inaccessible paths.
            return False if path == other else original(path)

        with deny_path("stat", other), patch.object(Path, "is_dir", quiet_is_dir):
            self.assertIsNone(await self.backend.read_options(19, 0))
            self.assertEqual(await self.backend.read_options(19, 42), "not necessarily current")

    async def test_fail_closed(self):
        for invalid in (b"", vdf("unknown"), vdf("")[:-1], vdf('"LaunchOptions" { }'),
                        vdf('"LaunchOptions" "a" "LaunchOptions" "b"'), b"\xFF"):
            put(self.vdf, invalid)
            self.assertIsNone(await self.backend.read_options(19, 42))
        put(self.vdf, vdf(""))
        for appid, account in [(2**31, 42), (19, -1), (19, "../"), (19.0, 42), (19, 2**32)]:
            self.assertIsNone(await self.backend.read_options(appid, account))

    async def test_discard_options_when_steam_replaces_config_during_parse(self):
        put(self.vdf, vdf('"LaunchOptions" "old"'))
        original = main._options_from_vdf

        def replace(text, appid):
            result = original(text, appid)
            put(self.vdf.with_name("new-config"), vdf('"LaunchOptions" "new"')).replace(self.vdf)
            return result

        with patch.object(main, "_options_from_vdf", side_effect=replace):
            self.assertIsNone(await self.backend.read_options(19, 42))
        self.assertEqual(await self.backend.read_options(19, 42), "new")

    async def test_nul_in_config_is_not_a_valid_launch_command(self):
        put(self.vdf, vdf('"LaunchOptions" "start\0hidden"'))
        self.assertIsNone(await self.backend.read_options(19, 42))


if __name__ == "__main__":
    unittest.main()
