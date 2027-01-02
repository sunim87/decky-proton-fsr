"""Shared downloads, local history and update notices of the faster FSR 4.1.2 Lite builds.

Nothing here reaches the network: every download and API answer is made up.
"""
import asyncio
import hashlib
import json
import time
import logging
import tempfile
import threading
import unittest
import urllib.request
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import Mock, patch

from tests import test_opti_features as base
from tests.test_opti_features import DECK, IniFile, constants, fsr4build, installer, service, wiki

updates = service.fsr4updates
DLL = constants.FFX_UPSCALER_DLL
TAG = constants.FSR4_FAST_TAG
NEWER = "dll-2099-01-02"
REAL_FETCH = fsr4build.fetch


def sha(data):
    return hashlib.sha256(data).hexdigest()


def release(tag, **values):
    return {"tag_name": tag, "name": f"Title {tag}", "body": "- faster", "draft": False, "prerelease": False, **values}


class Mirror:
    """A made-up release page: one archive per name, with both modes inside."""
    def __init__(self):
        self.files = {}
        self.downloads = []
        self.broken = None

    def add(self, build, archive, **members):
        self.files[build["sources"][0]["asset"]] = archive
        self.members = {**getattr(self, "members", {}), archive: members}

    def download(self, url, dest, timeout=90, **_):
        self.downloads.append(url)
        if self.broken:
            raise self.broken
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(self.files[url.rsplit("/", 1)[1]])

    def extract(self, archive, dest, _logger=None, member=None):
        variant = member.split("/")[0].removeprefix("4.1.2l-")
        path = Path(dest) / member
        path.parent.mkdir(parents=True)
        path.write_bytes(self.members[Path(archive).read_bytes()][variant])


class Builds(base.FastLite):
    """One install with the real service and both modes of the Deck's builds."""
    def setUp(self):
        super().setUp()
        self.runtime = self.api.runtime_dir
        self.api.fsr4_updates.log = Mock()
        self.target = str(self.game)
        self.mirror = Mirror()
        self.exact = self.build
        self.lossy = next(b for b in constants.FSR4_BUILDS if b.get("variant") == "lossy" and b["family"] == "igpu-rdna2")
        self.pin(self.exact, self.lossy, b"archive one", b"MZ exact one", b"MZ lossy one")
        for item in (patch.object(fsr4build, "fetch", REAL_FETCH),
                     patch.object(wiki, "download", side_effect=self.mirror.download),
                     patch.object(fsr4build.payload, "extract_archive", side_effect=self.mirror.extract)):
            item.start()
            self.addCleanup(item.stop)
        self.network = patch.object(wiki, "_http_get", side_effect=AssertionError("network used")).start()
        self.addCleanup(patch.stopall)

    def pin(self, exact, lossy, archive, exact_dll, lossy_dll):
        for build, data in ((exact, exact_dll), (lossy, lossy_dll)):
            source = {**build["sources"][0], "archive_sha256": sha(archive)}
            item = patch.dict(build, file_sha256=sha(data), file_bytes=len(data), sources=[source])
            item.start()
            self.addCleanup(item.stop)
        self.mirror.add(exact, archive, exact=exact_dll, lossy=lossy_dll)

    def answer(self, *releases):
        self.network.side_effect = None
        self.network.return_value = json.dumps(list(releases))

    def files(self):
        return {p.relative_to(self.game).as_posix(): p.read_bytes() for p in self.game.rglob("*") if p.is_file()}

    def at(self, moment):
        self.api.fsr4_updates.now = lambda: moment

    async def apply(self, build, **options):
        result = await self.api.set_fsr4_build(self.target, build["id"], **options)
        self.assertTrue(result["ok"], result)
        return result

    async def history(self):
        """A device that has downloaded one of these builds."""
        await self.api._fetch_fsr4(self.exact)
        self.mirror.downloads.clear()

    @contextmanager
    def newer_release(self):
        """A later plugin version that pins one more release."""
        made = []
        for build in (self.exact, self.lossy):
            source = {**build["sources"][0], "tag": NEWER, "asset": "newer.7z"}
            made.append({**build, "id": build["id"].replace("20261122", "20990102"), "release": NEWER, "sources": [source]})
        exact, lossy = made
        # builds() and every importer share this list object.
        with patch.object(updates, "FSR4_FAST_RELEASES", ((NEWER, ()), *constants.FSR4_FAST_RELEASES)):
            constants.FSR4_BUILDS[1:1] = made
            try:
                self.pin(exact, lossy, b"archive two", b"MZ exact two!", b"MZ lossy two!")
                yield exact, lossy
            finally:
                for build in made:
                    constants.FSR4_BUILDS.remove(build)


# The inherited tests already run in their own class.
for _name in [n for n in dir(base.FastLite) if n.startswith("test_")]:
    setattr(Builds, _name, None)


class SharedDownloads(Builds):
    def old(self, build, *parts):
        """Where earlier plugin versions kept the files of one build."""
        return self.api.fsr4_build_cache().joinpath(build["id"], *parts)

    def put(self, path, data):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        return path

    def fetch(self, build):
        return fsr4build.fetch(build, self.api.fsr4_build_cache()).read_bytes()

    async def test_both_modes_and_every_game_use_one_download(self):
        other = self.game.parent / "other"
        other.mkdir()
        installer.install(other, self.payload, "dxgi.dll")
        results = await asyncio.gather(
            self.api.set_fsr4_build(self.target, self.exact["id"]),
            self.api.set_fsr4_build(str(other), self.lossy["id"]),
            self.api.set_fsr4_build(str(other), "unknown"))
        self.assertEqual([r["ok"] for r in results], [True, True, False])
        self.assertEqual((self.game / DLL).read_bytes(), b"MZ exact one")
        self.assertEqual((other / DLL).read_bytes(), b"MZ lossy one")
        await self.apply(self.lossy)
        self.assertEqual(len(self.mirror.downloads), 1)
        report = await self.api.verify_install(self.target)
        self.assertEqual([c["cached"] for c in report["fsr4_choices"]], [True, True])

    async def test_a_download_of_an_earlier_plugin_version_is_used_for_both_modes(self):
        kept = self.put(self.old(self.exact, self.exact["sources"][0]["asset"]), b"archive one")
        self.assertEqual(self.fetch(self.lossy), b"MZ lossy one")
        self.assertEqual(self.fetch(self.exact), b"MZ exact one")
        self.assertEqual(kept.read_bytes(), b"archive one")
        self.assertEqual(self.mirror.downloads, [])

    async def test_an_unpacked_dll_of_an_earlier_plugin_version_is_enough(self):
        self.put(self.old(self.exact, "unpacked", DLL), b"MZ exact one")
        self.assertEqual(self.fetch(self.exact), b"MZ exact one")
        self.assertEqual(self.mirror.downloads, [])

    async def test_damaged_files_are_never_used(self):
        for archive, dll, downloads in [(b"archive one", b"MZ exact 0ne", 0), (b"archive 0ne", b"MZ exact 0ne", 1),
                                        (b"", b"", 1), (b"archive one", None, 0), (b"arch", None, 1)]:
            with self.subTest(archive=archive, dll=dll):
                self.mirror.downloads.clear()
                shared = next(fsr4build._archives(self.api.fsr4_build_cache(), self.exact["sources"][0]))
                self.put(shared, archive)
                path = self.put(self.old(self.exact, "unpacked", DLL), dll or b"")
                if dll is None:
                    path.unlink()
                self.assertEqual(self.fetch(self.exact), b"MZ exact one")
                self.assertEqual(shared.read_bytes(), b"archive one")
                self.assertEqual(len(self.mirror.downloads), downloads)

    async def test_a_wrong_archive_or_dll_from_the_network_changes_nothing(self):
        before = self.files()
        name = self.exact["sources"][0]["asset"]
        self.mirror.files[name] = b"something else"
        self.assertFalse((await self.api.set_fsr4_build(self.target, self.exact["id"]))["ok"])
        self.assertEqual([p for p in self.api.fsr4_build_cache().rglob("*") if p.is_file()], [])
        self.assertFalse((await self.api.fsr4_update_status())["eligible"])
        self.mirror.files[name] = b"archive one"
        self.mirror.members[b"archive one"]["exact"] = b"MZ evil"
        self.assertFalse((await self.api.set_fsr4_build(self.target, self.exact["id"]))["ok"])
        self.assertFalse(self.old(self.exact, "unpacked", DLL).exists())
        self.mirror.broken = OSError("offline")
        with patch.dict(self.lossy, sources=[{**self.lossy["sources"][0], "archive_sha256": sha(b"other")}]):
            self.assertFalse((await self.api.set_fsr4_build(self.target, self.lossy["id"]))["ok"])
        self.assertEqual(self.files(), before)

    async def test_real_archives_hold_both_modes_of_one_gpu_family(self):
        patch.stopall()
        shared = {}
        for build in constants.FSR4_BUILDS:
            if build.get("family"):
                shared.setdefault(build["sources"][0]["asset"], set()).add((build["family"], build["release"]))
        self.assertTrue(all(len(owners) == 1 for owners in shared.values()), shared)
        ids = [b["id"] for b in constants.FSR4_BUILDS]
        self.assertEqual(len(ids), len(set(ids)))
        self.assertIn("cyboman-4.1.2l-exact-igpu-rdna2-20261122", ids)
        tags = [tag for tag, _ in constants.FSR4_FAST_RELEASES]
        self.assertEqual(tags, sorted(tags, reverse=True))
        self.assertTrue(all(map(updates.valid_tag, tags)))


class History(Builds):
    async def test_people_without_a_download_cause_no_request_and_see_no_notice(self):
        for _ in range(3):
            status = await self.api.check_fsr4_updates()
            self.assertEqual((status["eligible"], status["due"], status["announce"]), (False, False, False))
        self.assertEqual(self.network.call_count, 0)
        # A check by hand is still possible, and still does not start notices.
        self.answer(release(NEWER))
        status = await self.api.check_fsr4_updates(True)
        self.assertEqual((status["latest"]["release"], status["announce"], status["eligible"]), (NEWER, False, False))
        await self.api.check_fsr4_updates()
        self.assertEqual(self.network.call_count, 1)
        self.assertFalse((await self.api.download_fsr4_update(TAG))["ok"])

    async def test_a_gpu_that_cannot_use_the_builds_is_left_alone(self):
        await self.history()
        with patch.object(service, "gpu_info", return_value=dict(DECK, vendor="nvidia")):
            status = await self.api.check_fsr4_updates()
        self.assertEqual((status["eligible"], status["supported"], status["due"]), (False, False, False))
        self.assertEqual(self.network.call_count, 0)

    async def test_history_stays_after_the_default_dll_is_back(self):
        await self.apply(self.exact)
        payload = {name: (self.payload / name).read_bytes() for name in base.sdk_runtime.FILES}
        with patch.dict(fsr4build.BUNDLED_BUILD, file_sha256=sha(payload[DLL])), \
                patch.object(base.sdk_runtime, "ready", return_value=True), \
                patch.object(base.sdk_runtime, "validate_source"):
            result = await self.api.restore_fsr4_build(self.target)
        self.assertTrue(result["ok"], result)
        self.assertEqual((self.game / DLL).read_bytes(), payload[DLL])
        self.assertTrue((await self.api.fsr4_update_status())["eligible"])
        report = await self.api.verify_install(self.target)
        self.assertEqual(report["fsr4_previous"]["id"], self.exact["id"])
        # Clearing the cache does not clear it, and neither does a restart.
        base.installer.shutil.rmtree(self.api.fsr4_build_cache())
        again = service.OptiScalerService(base.ROOT, self.api.settings.path.parent, self.runtime, self.runtime.parent,
                                          logging.getLogger("test.opti"))
        self.assertTrue((await again.fsr4_update_status())["eligible"])

    async def test_an_earlier_verified_download_counts_and_a_damaged_one_does_not(self):
        path = self.api.fsr4_build_cache() / self.lossy["id"] / "unpacked" / DLL
        path.parent.mkdir(parents=True)
        path.write_bytes(b"MZ lossy 0ne")
        self.assertFalse((await self.api.fsr4_update_status())["eligible"])
        path.write_bytes(b"MZ lossy one")
        self.api.fsr4_updates._scanned = False
        status = await self.api.fsr4_update_status()
        self.assertEqual((status["eligible"], status["current"]), (True, TAG))
        stored = json.loads(self.api.settings.path.read_text(encoding="utf8"))
        self.assertEqual(list(stored["fsr4_updates"]["history"]), [self.lossy["id"]])
        self.assertEqual(self.network.call_count, 0)

    def restarted(self):
        api = service.OptiScalerService(base.ROOT, self.api.settings.path.parent, self.runtime, self.runtime.parent,
                                        logging.getLogger("test.opti"))
        api.fsr4_updates.log = Mock()
        return api

    async def assert_silent(self):
        """No history: after a restart and a due day there is still no request and no notice."""
        self.answer(release(NEWER))
        for _ in range(2):
            api = self.restarted()
            status = await api.check_fsr4_updates()
            self.assertEqual((status["eligible"], status["due"], status["announce"], status["current"]),
                             (False, False, False, None))
        # Even with a newer release already known from a check by hand.
        self.assertFalse((await api.check_fsr4_updates(True))["announce"])
        self.assertFalse((await self.restarted().check_fsr4_updates())["announce"])
        self.assertEqual(self.network.call_count, 1)

    async def test_a_verified_archive_whose_dll_failed_is_not_history(self):
        self.mirror.members[b"archive one"]["exact"] = b"MZ evil"
        self.assertFalse((await self.api.set_fsr4_build(self.target, self.exact["id"]))["ok"])
        source = self.exact["sources"][0]
        self.assertTrue(next(fsr4build._archives(self.api.fsr4_build_cache(), source)).is_file())
        await self.assert_silent()

    async def test_an_archive_of_an_earlier_plugin_version_alone_is_not_history(self):
        path = self.api.fsr4_build_cache() / self.exact["id"] / self.exact["sources"][0]["asset"]
        path.parent.mkdir(parents=True)
        path.write_bytes(b"archive one")
        await self.assert_silent()

    async def test_only_a_real_download_time_counts(self):
        path = self.api.settings.path
        path.parent.mkdir(parents=True, exist_ok=True)
        for value in (False, True, None, 0, -1, "1", "", [], {}, 10**400, -10**400,
                      10**300, 1e300, 999999999999999, int(time.time()) + 30 * 86400):
            with self.subTest(value=value):
                path.write_text(json.dumps({"fsr4_updates": {"history": {self.exact["id"]: value}}}), encoding="utf8")
                self.network.reset_mock()
                await self.assert_silent()
        # A later verified download replaces the bad entry.
        api = self.restarted()
        await api._fetch_fsr4(self.exact)
        self.assertTrue((await self.restarted().fsr4_update_status())["eligible"])

    async def test_a_future_time_beside_a_real_one_is_ignored(self):
        path = self.api.settings.path
        path.parent.mkdir(parents=True, exist_ok=True)
        for real in (1234, int(time.time())):
            for bad in (10**300, 999999999999999):
                with self.subTest(real=real, bad=bad):
                    # A verified DLL left by the round before would count by itself.
                    base.installer.shutil.rmtree(self.api.fsr4_build_cache(), ignore_errors=True)
                    path.write_text(json.dumps({"fsr4_updates": {
                        "history": {self.exact["id"]: bad, self.lossy["id"]: real}}}), encoding="utf8")
                    api = self.restarted()
                    self.assertTrue((await api.fsr4_update_status())["eligible"])
                    self.assertEqual([b["id"] for b in api.fsr4_updates._owned(api.fsr4_updates._state())],
                                     [self.lossy["id"]])
                    self.assertTrue((await api.set_fsr4_build(self.target, self.exact["id"]))["ok"])
                    history = json.loads(path.read_text(encoding="utf8"))["fsr4_updates"]["history"]
                    self.assertEqual(history[self.lossy["id"]], real)
                    self.assertLessEqual(history[self.exact["id"]], time.time())

    async def test_an_impossible_time_beside_a_real_one_is_ignored(self):
        path = self.api.settings.path
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps({"fsr4_updates": {
            "history": {self.exact["id"]: 10**400, self.lossy["id"]: 1234},
            "checked": 10**400, "tried": 10**400, "later": {"release": self.exact["release"], "until": 10**400},
        }}), encoding="utf8")
        status = await self.restarted().fsr4_update_status()
        self.assertTrue(status["ok"])
        self.assertEqual((status["eligible"], status["current"], status["checked"], status["later"]),
                         (True, self.exact["release"], None, False))
        api = self.restarted()
        # The same build still installs, and only its own entry is replaced.
        result = await api.set_fsr4_build(self.target, self.exact["id"])
        self.assertTrue(result["ok"], result)
        history = json.loads(path.read_text(encoding="utf8"))["fsr4_updates"]["history"]
        self.assertEqual(history[self.lossy["id"]], 1234)
        self.assertTrue(0 < history[self.exact["id"]] < 10**11)
        self.assertEqual(self.network.call_count, 0)

    async def test_the_same_build_installs_over_an_impossible_time_alone(self):
        path = self.api.settings.path
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps({"fsr4_updates": {"history": {self.exact["id"]: 10**400}}}), encoding="utf8")
        await self.assert_silent()
        result = await self.restarted().set_fsr4_build(self.target, self.exact["id"])
        self.assertTrue(result["ok"], result)
        self.assertTrue((await self.restarted().fsr4_update_status())["eligible"])

    async def test_a_bad_entry_does_not_hide_an_earlier_verified_dll(self):
        path = self.api.settings.path
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps({"fsr4_updates": {"history": {self.exact["id"]: False}}}), encoding="utf8")
        dll = fsr4build.cached_path(self.api.fsr4_build_cache(), self.lossy)
        dll.parent.mkdir(parents=True)
        dll.write_bytes(b"MZ lossy one")
        self.assertTrue((await self.restarted().fsr4_update_status())["eligible"])

    async def test_an_unreadable_settings_file_stops_the_check_but_not_the_install(self):
        await self.history()
        self.api.settings.path.write_text("{ broken", encoding="utf8")
        self.assertFalse((await self.api.check_fsr4_updates())["ok"])
        self.assertFalse((await self.api.check_fsr4_updates()).get("due"))
        self.assertEqual(self.network.call_count, 0)
        await self.apply(self.exact)
        self.assertEqual(self.api.settings.path.read_text(encoding="utf8"), "{ broken")

    async def test_other_settings_and_damaged_records_survive(self):
        path = self.api.settings.path
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps({"prefs": {"a": 1}, "other": [1], "fsr4_updates": {
            "history": {self.exact["id"]: 5, "gone": 1, "bundled": 2}, "found": {"release": 7}, "later": [], "tried": "soon",
            "checked": True, "skipped": {}}}), encoding="utf8")
        self.api.settings.load()
        status = await self.api.fsr4_update_status()
        self.assertEqual((status["eligible"], status["due"], status["checked"], status["latest"]["release"]),
                         (True, True, None, TAG))
        await self.api.set_fsr4_updates("off")
        stored = json.loads(path.read_text(encoding="utf8"))
        self.assertEqual((stored["prefs"], stored["other"]), ({"a": 1}, [1]))
        self.assertIn("gone", stored["fsr4_updates"]["history"])


class Interrupted(Builds):
    """Downloads and checks that end half way, or that another copy of the plugin took part in."""
    def another(self):
        api = service.OptiScalerService(base.ROOT, self.api.settings.path.parent, self.runtime, self.runtime.parent,
                                        logging.getLogger("test.opti"))
        api.fsr4_updates.log = Mock()
        return api

    async def test_one_failed_mode_is_still_an_update_and_can_be_tried_again(self):
        await self.history()
        await self.api._fetch_fsr4(self.lossy)
        before = self.files()
        for broken in ("exact", "lossy"):
            with self.subTest(broken=broken), self.newer_release() as made:
                base.installer.shutil.rmtree(self.api.fsr4_build_cache())
                self.api.settings.update("fsr4_updates", lambda state: {
                    "history": {k: v for k, v in state["history"].items() if k.endswith("20261122")}})
                self.mirror.downloads.clear()

                def extract(archive, dest, logger=None, member=None):
                    if broken in member:
                        raise OSError("disk full")
                    self.mirror.extract(archive, dest, logger, member)
                with patch.object(fsr4build.payload, "extract_archive", side_effect=extract):
                    result = await self.api.download_fsr4_update(NEWER)
                self.assertFalse(result["ok"])
                self.assertIn("disk full", result["error"])
                self.assertEqual([fsr4build.unpacked(b, self.api.fsr4_build_cache()) for b in made],
                                 [broken != "exact", broken != "lossy"])
                for api in (self.api, self.another()):
                    status = await api.fsr4_update_status()
                    self.assertEqual((status["current"], status["new"], status["announce"]), (TAG, True, True))
                done = await self.api.download_fsr4_update(NEWER)
                self.assertEqual((done["ok"], done.get("error"), done["current"], done["new"]), (True, None, NEWER, False))
                self.assertEqual(len(self.mirror.downloads), 1)
        self.assertEqual(self.files(), before)

    async def test_an_unsaved_batch_with_a_failing_mode_is_still_offered(self):
        await self.history()
        await self.api._fetch_fsr4(self.lossy)
        self.mirror.downloads.clear()

        def extract(archive, dest, logger=None, member=None):
            if "lossy" in member:
                raise OSError("disk full")
            self.mirror.extract(archive, dest, logger, member)
        with self.newer_release():
            with patch.object(fsr4build.payload, "extract_archive", side_effect=extract), \
                    patch.object(self.api.settings, "_commit", side_effect=OSError("disk full")):
                result = await self.api.download_fsr4_update(NEWER)
            self.assertEqual((result["ok"], result["error"]), (False, updates.NOT_NOTED))
            self.assertEqual(self.mirror.downloads, [])
            for api in (self.api, self.another()):
                status = await api.fsr4_update_status()
                self.assertEqual((status["current"], status["new"], status["announce"]), (TAG, True, True))
            # The note is saved, then the disk fills up: one mode is done, neither is recorded.
            commit, saved = self.api.settings._commit, []

            def full(key, value):
                if saved:
                    raise OSError("disk full")
                saved.append(key)
                commit(key, value)
            with patch.object(fsr4build.payload, "extract_archive", side_effect=extract), \
                    patch.object(self.api.settings, "_commit", side_effect=full):
                self.assertFalse((await self.api.download_fsr4_update(NEWER))["ok"])
            for api in (self.another(), self.api):
                status = await api.fsr4_update_status()
                self.assertEqual((status["current"], status["new"], status["announce"]), (TAG, True, True))
            done = await self.another().download_fsr4_update(NEWER)
            self.assertEqual((done["ok"], done.get("error"), done["current"], done["new"]), (True, None, NEWER, False))

    async def test_updating_one_mode_alone_is_not_an_unfinished_download(self):
        await self.history()
        await self.api._fetch_fsr4(self.lossy)
        with self.newer_release() as (exact, _):
            await self.apply(exact)
            status = await self.api.fsr4_update_status()
            self.assertEqual((status["current"], status["new"]), (NEWER, False))

    async def test_an_unsaved_record_is_reported_and_saved_later(self):
        await self.history()
        for restart in (False, True):
            with self.subTest(restart=restart), self.newer_release():
                self.api.settings.update("fsr4_updates", lambda state: {
                    "history": {k: v for k, v in state["history"].items() if k.endswith("20261122")}})
                with patch.object(self.api.settings, "_commit", side_effect=OSError("disk full")):
                    done = await self.api.download_fsr4_update(NEWER)
                self.assertEqual((done["ok"], done["error"], done["current"], done["new"]),
                                 (True, updates.UNSAVED, NEWER, False))
                api = self.another() if restart else self.api
                status = await api.fsr4_update_status()
                self.assertEqual((status["current"], status["new"]), (NEWER, False))
                self.assertFalse(api.fsr4_updates.unsaved)
                stored = json.loads(self.api.settings.path.read_text(encoding="utf8"))["fsr4_updates"]["history"]
                self.assertEqual(len(stored), 2)
                self.api.fsr4_updates._unsaved.clear()

    async def test_a_cancelled_download_that_was_verified_is_remembered(self):
        for broken in (True, False):
            with self.subTest(broken=broken):
                self.assertFalse((await self.api.fsr4_update_status())["eligible"])
                started, go = threading.Event(), threading.Event()

                def slow(*args, **options):
                    started.set()
                    go.wait(5)
                    if broken:
                        raise OSError("cut off")
                    self.mirror.download(*args, **options)
                with patch.object(wiki, "download", side_effect=slow):
                    task = asyncio.create_task(self.api._fetch_fsr4(self.exact))
                    self.assertTrue(await asyncio.to_thread(started.wait, 5))
                    task.cancel()
                    await asyncio.sleep(0)
                    go.set()
                    with self.assertRaises(asyncio.CancelledError):
                        await task
                # Only a verified file makes someone a user of these builds.
                self.assertIs((await self.api.fsr4_update_status())["eligible"], not broken)

    async def test_choices_and_checks_of_another_copy_count(self):
        await self.history()
        self.answer(release(NEWER))
        other = self.another()
        await other.set_fsr4_updates("off")
        status = await self.api.check_fsr4_updates()
        self.assertEqual((status["notify"], status["due"], self.network.call_count), (False, False, 0))
        await other.set_fsr4_updates("on")
        self.assertTrue((await self.api.fsr4_update_status())["due"])
        self.assertTrue((await other.check_fsr4_updates())["announce"])
        status = await self.api.check_fsr4_updates()
        self.assertEqual((status["announce"], status["due"], self.network.call_count), (True, False, 1))

    async def test_a_choice_saved_while_the_check_starts_is_respected(self):
        await self.history()
        self.answer(release(NEWER))
        other, read = self.another(), self.api.fsr4_updates._state

        def late():
            state = read()
            other.fsr4_updates.choose("off")
            return state
        with patch.object(self.api.fsr4_updates, "_state", side_effect=late):
            await self.api.check_fsr4_updates()
        self.assertEqual(self.network.call_count, 0)


class Checks(Builds):
    async def asyncSetUp(self):
        await self.history()
        self.at(1_000_000)

    async def test_one_automatic_request_a_day(self):
        self.answer(release(NEWER))
        results = await asyncio.gather(*(self.api.check_fsr4_updates() for _ in range(4)))
        self.assertTrue(all(r["announce"] and not r["due"] for r in results))
        self.assertEqual(self.network.call_count, 1)
        for moment, calls in [(1_000_000 + updates.DAY - 1, 1), (1_000_000 + updates.DAY, 2),
                              (1_000_000 - updates.DAY // 2, 3)]:  # the clock was set back
            self.at(moment)
            await self.api.check_fsr4_updates()
            self.assertEqual(self.network.call_count, calls, moment)
        await self.api.check_fsr4_updates(True)
        self.assertEqual(self.network.call_count, 4)

    async def test_a_failed_check_keeps_what_was_known_and_is_not_repeated(self):
        self.answer(release(NEWER))
        await self.api.check_fsr4_updates()
        self.at(1_000_000 + updates.DAY)
        self.network.side_effect = OSError("offline")
        failed = await self.api.check_fsr4_updates()
        self.assertEqual((failed["ok"], failed["error"]), (True, updates.NO_RELEASE))
        self.assertEqual((failed["latest"]["release"], failed["checked"], failed["announce"]), (NEWER, 1_000_000, True))
        await self.api.check_fsr4_updates()
        self.assertEqual(self.network.call_count, 2)
        await self.apply(self.exact)

    async def test_answers_that_make_no_sense_are_refused(self):
        bad = ["", "null", "{}", "[]", "<html>", '{"message":"API rate limit exceeded"}', "[null, 1, []]",
               *(json.dumps([release(tag)]) for tag in
                 (None, 5, "", "dll-", "dll-2099-13-01", "dll-2099-1-2", "xdll-2099-01-02", "dll-2099-01-02\n", "../dll-2099-01-02")),
               *(json.dumps([release(NEWER, **change)]) for change in
                 ({"draft": True}, {"prerelease": True}, {"draft": None}, {"prerelease": "false"}))]
        for text in bad:
            with self.subTest(text=text):
                self.network.side_effect, self.network.return_value = None, text
                status = await self.api.check_fsr4_updates(True)
                self.assertEqual((status["ok"], status["error"]), (True, updates.NO_RELEASE))
                self.assertEqual(status["latest"]["release"], TAG)
                self.assertFalse(status["new"])

    async def test_betas_kits_and_older_releases_are_not_updates(self):
        self.answer(release("beta-lossy-2099-12-26", prerelease=True), release("timing-kit-2099-12-04"),
                    release("dll-2026-11-05"), release(TAG), release("dll-2099-02-01", prerelease=True))
        status = await self.api.check_fsr4_updates()
        self.assertEqual((status["latest"]["release"], status["new"]), (TAG, False))
        self.assertEqual(status["latest"]["title"], "Title " + TAG)
        self.answer(release("dll-2026-11-05"))
        self.assertEqual((await self.api.check_fsr4_updates(True))["latest"]["release"], TAG)

    async def test_release_text_is_plain_and_bounded(self):
        self.answer(release(NEWER, name=["x"], body="a\r\n\r\n\r\n\r\nb\x00\x1b[31m\u202ec \ud800" + "x" * 9000))
        latest = (await self.api.check_fsr4_updates())["latest"]
        self.assertEqual(latest["title"], "")
        self.assertTrue(latest["notes"].startswith("a\n\nb[31mc x"))
        self.assertLessEqual(len(latest["notes"]), 1501)
        self.assertEqual(latest["url"], f"https://github.com/{constants.FSR4_FAST_REPO}/releases/tag/{NEWER}")

    async def test_the_request_is_verified_and_says_nothing_about_the_user(self):
        sent = []

        def fake(request, timeout, context, binary=False, limit=None):
            sent.append((request, context))
            return json.dumps([release(NEWER)])
        patch.stopall()
        with patch.object(wiki, "_open", side_effect=fake), patch.object(service, "gpu_info", return_value=DECK):
            await self.api.check_fsr4_updates(True)
        (request, context), = sent
        self.assertEqual(request.full_url, updates.RELEASES)
        self.assertEqual((request.get_method(), request.data), ("GET", None))
        self.assertEqual(dict(request.header_items()), {"User-agent": wiki.USER_AGENT})
        self.assertEqual(context.verify_mode.name, "CERT_REQUIRED")

    async def test_notices_can_be_turned_off_skipped_and_postponed(self):
        self.answer(release(NEWER))
        self.assertTrue((await self.api.check_fsr4_updates())["announce"])
        off = await self.api.set_fsr4_updates("off")
        self.assertEqual((off["announce"], off["due"]), (False, False))
        self.at(1_000_000 + 5 * updates.DAY)
        await self.api.check_fsr4_updates()
        self.assertEqual(self.network.call_count, 1)
        on = await self.api.set_fsr4_updates("on")
        self.assertEqual((on["announce"], on["due"]), (True, True))

        skipped = await self.api.set_fsr4_updates("skip", NEWER)
        self.assertEqual((skipped["announce"], skipped["skipped"], skipped["new"]), (False, True, True))
        self.answer(release("dll-2099-03-01"))
        self.assertTrue((await self.api.check_fsr4_updates())["announce"])
        self.assertTrue((await self.api.set_fsr4_updates("resume"))["announce"])

        later = await self.api.set_fsr4_updates("later", "dll-2099-03-01")
        self.assertEqual((later["announce"], later["later"]), (False, True))
        start = 1_000_000 + 5 * updates.DAY
        for moment, shown in [(start + updates.LATER - 1, False), (start + updates.LATER, True), (start - updates.DAY, True)]:
            self.at(moment)
            self.assertEqual((await self.api.fsr4_update_status())["announce"], shown, moment)
        for action, tag in [("skip", None), ("later", "../x"), ("delete", NEWER), (None, None)]:
            self.assertFalse((await self.api.set_fsr4_updates(action, tag))["ok"])


class Releases(Builds):
    async def test_a_release_without_pinned_hashes_cannot_be_installed(self):
        await self.history()
        self.answer(release(NEWER))
        status = await self.api.check_fsr4_updates()
        self.assertEqual((status["new"], status["latest"]["installable"]), (True, False))
        before = self.files()
        self.assertEqual((await self.api.download_fsr4_update(NEWER))["error"], updates.NOT_LISTED)
        for wanted in (NEWER, self.exact["id"].replace("20261122", "20990102")):
            self.assertFalse((await self.api.set_fsr4_build(self.target, wanted))["ok"])
        self.assertEqual(self.mirror.downloads, [])
        self.assertEqual(self.files(), before)

    async def test_update_keeps_the_mode_and_backend_and_can_be_undone(self):
        await self.apply(self.lossy)
        ini = IniFile(self.game / installer.INI_NAME)
        ini.update({"Upscalers": {"Dx12Upscaler": "xess"}})
        ini.save()
        kept = (self.game / installer.INI_NAME).read_bytes()
        with self.newer_release() as (exact, lossy):
            status = await self.api.fsr4_update_status()
            self.assertEqual((status["announce"], status["current"], status["latest"]["installable"]), (True, TAG, True))
            self.assertEqual(self.network.call_count, 0)
            report = await self.api.verify_install(self.target)
            self.assertEqual([c["id"] for c in report["fsr4_choices"]], [exact["id"], lossy["id"]])
            self.assertEqual((report["fsr4_update"]["id"], report["fsr4_previous"]), (lossy["id"], None))

            # Downloading is separate from applying.
            self.mirror.downloads.clear()
            before = self.files()
            done = await self.api.download_fsr4_update(NEWER)
            self.assertEqual((done["ok"], done["new"], done["current"]), (True, False, NEWER))
            self.assertEqual(self.files(), before)

            await self.apply(lossy, revision=report["sdk_revision"], keep_settings=True)
            self.assertEqual(len(self.mirror.downloads), 1)
            self.assertEqual((self.game / DLL).read_bytes(), b"MZ lossy two!")
            self.assertEqual((self.game / installer.INI_NAME).read_bytes(), kept)
            report = await self.api.verify_install(self.target)
            self.assertEqual((report["fsr4_update"], report["fsr4_previous"]["id"]), (None, self.lossy["id"]))

            # Reinstalling keeps the way back.
            installer.install(self.game, self.payload, "dxgi.dll")
            report = await self.api.verify_install(self.target)
            self.assertEqual(report["fsr4_previous"]["release"], TAG)
            await self.apply(self.lossy, keep_settings=True)
            self.assertEqual((self.game / DLL).read_bytes(), b"MZ lossy one")
            report = await self.api.verify_install(self.target)
            self.assertEqual((report["fsr4_update"]["id"], report["fsr4_previous"]["id"]), (lossy["id"], lossy["id"]))
            installer.install(self.game, self.payload, "dxgi.dll")
        # An earlier plugin version does not know that build any more.
        self.assertIsNone((await self.api.verify_install(self.target))["fsr4_previous"])

    async def test_applying_the_same_build_again_keeps_the_way_back(self):
        await self.apply(self.exact)
        await self.apply(self.lossy)
        for keep in (False, True):
            await self.apply(self.lossy, keep_settings=keep)
            report = await self.api.verify_install(self.target)
            self.assertEqual(report["fsr4_previous"]["id"], self.exact["id"])
        await self.apply(self.exact)
        self.assertEqual((await self.api.verify_install(self.target))["fsr4_previous"]["id"], self.lossy["id"])

    async def test_update_and_previous_say_whether_a_download_is_needed(self):
        await self.apply(self.exact)
        with self.newer_release() as (exact, _):
            self.assertIs((await self.api.verify_install(self.target))["fsr4_update"]["cached"], False)
            await self.api.download_fsr4_update(NEWER)
            self.assertIs((await self.api.verify_install(self.target))["fsr4_update"]["cached"], True)
            await self.apply(exact, keep_settings=True)
            self.assertIs((await self.api.verify_install(self.target))["fsr4_previous"]["cached"], True)
            base.installer.shutil.rmtree(self.api.fsr4_build_cache())
            self.assertIs((await self.api.verify_install(self.target))["fsr4_previous"]["cached"], False)

    async def test_choosing_lite_selects_it_and_keep_settings_needs_a_faster_dll(self):
        ini = IniFile(self.game / installer.INI_NAME)
        ini.update({"Upscalers": {"Dx12Upscaler": "xess"}})
        ini.save()
        # From AMD's own DLL the options have to change as well.
        await self.apply(self.exact, keep_settings=True)
        self.assertEqual(self.fsr()["Fsr4ForceEnableInt8"], "1")
        self.assertEqual(IniFile(self.game / installer.INI_NAME).to_dict()["Upscalers"]["Dx12Upscaler"], "fsr31")

    async def test_a_running_game_or_a_failed_write_leaves_everything_as_it_was(self):
        await self.apply(self.exact)
        before = self.files()
        self.mirror.downloads.clear()
        with patch.object(installer, "require_game_stopped", side_effect=RuntimeError("running")):
            self.assertFalse((await self.api.set_fsr4_build(self.target, self.lossy["id"]))["ok"])
            self.assertFalse((await self.api.restore_fsr4_build(self.target))["ok"])
        self.assertEqual(self.files(), before)
        with patch.object(IniFile, "save", side_effect=OSError("full")):
            self.assertFalse((await self.api.set_fsr4_build(self.target, self.lossy["id"]))["ok"])
        self.assertEqual(self.files(), before)
        # A game that starts while the file is downloading is refused as well.
        seen = []

        def started(*_args):
            seen.append(1)
            if len(seen) > 1:
                raise RuntimeError("running")
        with patch.object(installer, "require_game_stopped", side_effect=started):
            self.assertFalse((await self.api.set_fsr4_build(self.target, self.lossy["id"]))["ok"])
        self.assertEqual(len(seen), 2)
        self.assertEqual(self.files(), before)

    async def test_games_show_their_mode_and_update(self):
        rows = [dict(name="A", path=self.target, appid="1", installed=True, managed=True, install_path=self.target),
                dict(name="B", path="/b", installed=False, install_path=None),
                dict(name="C", path="/c", installed=True, managed=True, install_path=str(self.game / "missing"))]
        with patch.object(self.api, "list_all_games", new=self.rows(rows)):
            self.assertEqual((await self.api.fsr4_games())["games"], [])
            await self.apply(self.exact)
            game, = (await self.api.fsr4_games())["games"]
            self.assertEqual((game["name"], game["variant"], game["release"], game["changed"], game["update"]),
                             ("A", "exact", TAG, False, None))
            with self.newer_release():
                self.assertEqual((await self.api.fsr4_games())["games"][0]["update"], NEWER)
            (self.game / DLL).write_bytes(b"MZ by hand")
            self.assertTrue((await self.api.fsr4_games())["games"][0]["changed"])

    @staticmethod
    def rows(rows):
        async def read():
            return rows
        return read


del Builds  # only a base class

if __name__ == "__main__":
    unittest.main()
