"""Opt-in GitHub release discovery and checks before any game file is changed."""
import hashlib
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
from urllib.request import Request

ROOT = Path(__file__).resolve().parents[1] / "opti"
sys.path.insert(0, str(ROOT / "py_modules"))
from optiscaler import nightly, schema
sys.path.pop(0)
ARCHIVE = b"7z\xbc\xaf\x27\x1cabc"


def release(day):
    tag = f"nightly-202612{day}"
    name = f"OptiScaler_v10.0.1-pre1_202612{day}_43c528c9.7z"
    return dict(tag_name=tag, draft=False, prerelease=True, published_at=f"2026-12-{day}T12:00:00Z",
                assets=[dict(name=name, state="uploaded", size=len(ARCHIVE),
                             digest="sha256:" + hashlib.sha256(ARCHIVE).hexdigest(),
                             browser_download_url=f"https://github.com/{nightly.REPO}/releases/download/{tag}/{name}")])


class NightlyDownload(unittest.TestCase):
    def test_latest_is_published_v10_even_if_prerelease(self):
        version, url, size, _ = nightly._latest([release(22), dict(release(27), draft=True), release(23)])
        self.assertEqual((version, size), ("10.0.1-pre1_20261223_43c528c9", len(ARCHIVE)))
        self.assertEqual(url, release(23)["assets"][0]["browser_download_url"])

    def test_bad_current_asset_does_not_downgrade_or_follow_untrusted_url(self):
        for changes in [dict(state="new"), dict(size=0), dict(size=2**32), dict(digest=None),
                        dict(browser_download_url="https://example.org/file.7z"),
                        dict(name="OptiScaler_v10.2.3_20261201_badbad01.7z")]:
            current = release(24)
            current["assets"][0].update(changes)
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                nightly._latest([current, release(23)])
        with self.assertRaises(ValueError):
            nightly._latest([dict(release(24), assets=[]), release(23)])

    def test_download_must_match_both_length_and_digest(self):
        for payload in [ARCHIVE, ARCHIVE[:-1], ARCHIVE + b"x", ARCHIVE[:-3] + b"xyz"]:
            with self.subTest(payload=payload), tempfile.TemporaryDirectory() as tmp:
                path = Path(tmp) / "nightly.7z"
                with patch.object(nightly, "_open", side_effect=[
                    io.BytesIO(json.dumps([release(24)]).encode()), io.BytesIO(payload)
                ]):
                    if payload == ARCHIVE:
                        self.assertEqual(nightly._download(path), "10.0.1-pre1_20261224_43c528c9")
                        self.assertEqual(path.read_bytes(), payload)
                    else:
                        with self.assertRaisesRegex(ValueError, "SHA-256"):
                            nightly._download(path)

    def test_only_official_assets_can_be_redirected(self):
        redirect = nightly._GitHubRedirect().redirect_request
        url = release(24)["assets"][0]["browser_download_url"]
        asset = "https://release-assets.githubusercontent.com/asset"
        self.assertEqual(redirect(Request(url), None, 302, "", {}, asset).full_url, asset)
        for source, target in [(nightly.RELEASES, asset), (url, "http" + asset[5:]),
                               (url, "https://release-assets.githubusercontent.com.example.org/")]:
            with self.assertRaises(ValueError):
                redirect(Request(source), None, 302, "", {}, target)

    def test_check_does_not_authorize_different_build(self):
        with tempfile.TemporaryDirectory() as temp, patch.object(nightly, "_open") as request:
            request.return_value = io.BytesIO(json.dumps([release(24)]).encode())
            with self.assertRaisesRegex(ValueError, nightly.CHANGED):
                nightly._download(Path(temp) / "download.7z", nightly.Transfer("10.0.1-pre1_20261223_123abcd"))
            request.assert_called_once_with(nightly.RELEASES)
            self.assertFalse(list(Path(temp).iterdir()))

    def test_network_read_errors_are_not_reported_as_disk_failures(self):
        class Offline(io.BytesIO):
            def read1(self, size):
                raise OSError(101, "Network is unreachable")

        for failure in (OSError(101, "Network is unreachable"), Offline(b"abc")):
            with self.subTest(failure=failure), tempfile.TemporaryDirectory() as temp, \
                    patch.object(nightly, "latest", return_value=nightly._latest([release(24)])), \
                    patch.object(nightly, "_open", side_effect=[failure]), \
                    self.assertRaisesRegex(ValueError, nightly.NETWORK):
                nightly.prepare(temp)

    def test_low_space_preserves_earlier_download_before_switching_build(self):
        with tempfile.TemporaryDirectory(dir=Path.cwd() if sys.platform == "win32" else None) as temp:
            root = Path(temp)
            job = nightly.Transfer()
            job.cache = nightly.Partial(root, root, root, "123")
            version, _, size, digest = nightly._latest([release(23)])
            partial, _ = job.cache.select(version, size, digest)
            partial.write_bytes(b"ab")
            initial = job.cache.info()
            with patch.object(nightly.shutil, "disk_usage") as usage, \
                    patch.object(nightly, "latest", return_value=nightly._latest([release(24)])), \
                    patch.object(nightly, "_open") as request:
                usage.return_value.free = 0
                with self.assertRaisesRegex(ValueError, nightly.DISK):
                    nightly.prepare(root, transfer=job)
                self.assertEqual(initial, job.cache.info())
                self.assertEqual(partial.read_bytes(), b"ab")
                request.assert_not_called()

    def test_extraction_disk_failure_stops_instead_of_retrying_and_reporting_bad_archive(self):
        with tempfile.TemporaryDirectory() as temp, \
                patch.object(nightly, "_download", return_value="10.0.1"), \
                patch.object(nightly.payload, "_extractors", return_value=[(["7z"], "-o{dest}"), (["tar"], None)]), \
                patch.object(nightly.payload, "_run", return_value=(False, "write failed: No space left on device")) as run:
            with self.assertRaisesRegex(ValueError, nightly.DISK):
                nightly.prepare(temp)
            run.assert_called_once()

    def test_extractor_fallback_releases_partial_libraries_first(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)

            def extract(cmd, logger):
                if cmd[0] == "7z":
                    (root / "0" / "OptiScaler.dll").write_bytes(b"partial")
                    return False, "unsupported compression"
                self.assertFalse((root / "0").exists())
                return True, ""

            with patch.object(nightly, "_download", return_value="10.0.1"), \
                    patch.object(nightly.payload, "_extractors", return_value=[(["7z"], "-o{dest}"), (["tar"], None)]), \
                    patch.object(nightly.payload, "_run", side_effect=extract), \
                    patch.object(nightly, "_validate") as check:
                self.assertEqual(nightly.prepare(root), (root / "1", "10.0.1"))
                check.assert_called_once_with(root / "1")

    def test_cancel_between_blocks_stops_extraction_and_retry_fetches_new_data(self):
        job = nightly.Transfer()
        class Stream(io.BytesIO):
            def read1(self, size):
                job.cancelled.set()
                return self.read(1)
        raw = json.dumps([release(24)]).encode()
        with tempfile.TemporaryDirectory() as tmp, patch.object(nightly, "_open", side_effect=[
                io.BytesIO(raw), Stream(ARCHIVE), io.BytesIO(raw), io.BytesIO(ARCHIVE)]), \
                patch.object(nightly.payload, "_run") as extract:
            with self.assertRaisesRegex(ValueError, nightly.CANCELLED):
                nightly.prepare(tmp, transfer=job)
            extract.assert_not_called()
            retry = nightly.Transfer()
            nightly._download(Path(tmp) / "retry.7z", retry)
            self.assertEqual(retry.status["received"], len(ARCHIVE))

    def test_extraction_requires_all_libraries_correct_ini_and_no_scripts(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for name in nightly.MEMBERS:
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(b"MZ")
            with self.assertRaises(ValueError):
                nightly._validate(root)
            (root / "OptiScaler.ini").write_text(
                "[Upscalers]\nDx11Upscaler=auto\nDx12Upscaler=auto\nVulkanUpscaler=auto\n"
                "[FSR]\nFsr4GpuSupport=auto\nFsr4Model=auto\n", encoding="utf-8")
            nightly._validate(root)
            script = root / "setup_linux.sh"
            script.touch()
            with self.assertRaises(ValueError):
                nightly._validate(root)
            script.unlink()
            (root / nightly.LIBRARIES[0]).unlink()
            with self.assertRaises(ValueError):
                nightly._validate(root)

    def test_setting_ranges_and_legacy_wiki_names(self):
        for key, invalid in [("Fsr4GpuSupport", "5"), ("Fsr4Model", "4"), ("Fsr4Model", "12")]:
            meta, value = nightly.setting("FSR", key, invalid, None)
            self.assertFalse(schema.valid(meta, value))
            self.assertTrue(schema.valid(meta, "auto"))
            self.assertTrue(schema.valid(meta, "3"))
        for key, old, new in [("Dx11Upscaler", "fsr31", "fsr31"), ("Dx12Upscaler", "fsr31", "ffx"),
                               ("VulkanUpscaler", "fsr31_12", "ffx_12")]:
            stable = schema.option("Upscalers", key)
            meta, value = nightly.setting("Upscalers", key, old, stable)
            self.assertTrue(schema.valid(meta, value))
            self.assertTrue(schema.valid(stable, old))
            self.assertEqual(value, new)
