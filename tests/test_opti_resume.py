"""Exercise interrupted nightly downloads across fresh jobs, without a network."""
import hashlib
import io
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "opti/py_modules"))
from optiscaler import nightly
sys.path.pop(0)


VERSION = "10.0.1-pre1_20261228_43c528c9"
DATA = b"7z\xbc\xaf\x27\x1cghi"


class Response(io.BytesIO):
    def __init__(self, data, content_range=None, interrupt=False):
        super().__init__(data)
        self.status = 206 if content_range else 200
        self.headers = {"Content-Range": content_range} if content_range else {}
        self.interrupt = interrupt

    def read1(self, size):
        if self.interrupt and self.tell():
            raise ConnectionResetError("stream interrupted")
        return self.read(min(3, size) if self.interrupt else size)


class ResumeTests(unittest.TestCase):
    def setUp(self):
        # Windows sandbox TEMP + full release and digest may exceed MAX_PATH.
        temp = tempfile.TemporaryDirectory(dir=Path.cwd() if sys.platform == "win32" else None)
        self.addCleanup(temp.cleanup)
        self.game = Path(temp.name) / "game"
        self.target = self.game / "bin"
        self.runtime = Path(temp.name) / "runtime"
        self.target.mkdir(parents=True)
        self.runtime.mkdir()
        self.offsets = []

    def job(self, owner="123", target=None):
        job = nightly.Transfer()
        job.cache = nightly.Partial(self.runtime, self.game, target or self.target, owner)
        return job

    def download(self, *responses, job=None, version=VERSION, data=DATA):
        job = job or self.job()
        url = f"https://github.com/{nightly.REPO}/releases/download/nightly-{version.split('_')[1]}/OptiScaler_v{version}.7z"
        release = version, url, len(data), hashlib.sha256(data).hexdigest()
        replies = iter(responses)

        def request(address, offset=0):
            self.assertEqual(address, url)
            self.offsets.append(offset)
            reply = next(replies, None)
            self.assertIsNotNone(reply, "unexpected additional asset request")
            if isinstance(reply, Exception):
                raise reply
            return reply

        with tempfile.TemporaryDirectory(dir=self.runtime) as tmp, \
                patch.object(nightly, "latest", return_value=release) as latest, \
                patch.object(nightly, "_open", side_effect=request):
            path = Path(tmp) / "nightly.7z"
            self.assertEqual(nightly._download(path, job), version)
            latest.assert_called_once()
            self.assertEqual(path.read_bytes(), data)

    def interrupt(self, data=DATA):
        with self.assertRaises((ConnectionResetError, ValueError)):
            self.download(Response(data, interrupt=True))
        info = self.job().cache.info()
        self.assertEqual((info["version"], info["received"], info["total"]), (VERSION, 3, len(DATA)))
        return info

    def test_resume_after_interruption_and_reuse_verified_complete_file(self):
        self.interrupt()
        job = self.job()
        self.download(Response(DATA[3:], "bytes 3-8/9"), job=job)
        self.assertEqual((job.status["resumed"], job.status["received"]), (3, len(DATA)))
        self.download()
        self.assertEqual(self.offsets, [0, 3])
        self.assertEqual(self.job().cache.info()["received"], len(DATA))

    def test_ignored_range_restarts_with_full_body(self):
        self.interrupt()
        job = self.job()
        self.download(Response(DATA), job=job)
        self.assertEqual(job.status["resumed"], 0)
        self.assertEqual(self.offsets, [0, 3])

    def test_interrupted_full_restart_does_not_lose_a_longer_saved_prefix(self):
        self.interrupt()
        with self.assertRaisesRegex(ValueError, nightly.INTERRUPTED):
            self.download(Response(DATA[:1]))
        self.assertEqual(self.job().cache.info()["received"], 3)
        with self.assertRaisesRegex(ValueError, nightly.INTERRUPTED):
            self.download(Response(b""))
        self.download(Response(DATA[3:], "bytes 3-8/9"))
        self.assertEqual(self.offsets, [0, 3, 3, 3])

    def test_interrupted_full_retry_after_416_preserves_partial(self):
        self.interrupt()
        error = HTTPError("https://github.com/", 416, "Range Not Satisfiable", {}, io.BytesIO())
        self.addCleanup(error.close)
        with self.assertRaisesRegex(ValueError, nightly.INTERRUPTED):
            self.download(error, Response(DATA[:2]))
        self.download(Response(DATA[3:], "bytes 3-8/9"))
        self.assertEqual(self.offsets, [0, 3, 0, 3])

    def test_malformed_fallback_headers_never_replace_saved_prefix(self):
        initial = self.interrupt()
        for bad in ({"Content-Range": "bytes 3-8/9"}, {"Content-Encoding": "gzip"}):
            response = Response(DATA[3:])
            response.headers = bad
            with self.subTest(bad=bad), self.assertRaisesRegex(ValueError, nightly.RANGE):
                self.download(response)
            self.assertEqual(self.job().cache.info(), initial)

    def test_http_success_with_an_error_page_never_overwrites_saved_bytes(self):
        initial = self.interrupt()
        for kind in ("Text/HTML; charset=utf-8", "application/json"):
            response = Response(b"<html>")
            response.headers["Content-Type"] = kind
            with self.subTest(kind=kind), self.assertRaisesRegex(ValueError, nightly.NETWORK):
                self.download(response)
            self.assertEqual(self.job().cache.info(), initial)
        self.download(Response(DATA[3:], "bytes 3-8/9"))

    def test_untyped_error_body_keeps_partial_on_restart_and_upgrade(self):
        initial = self.interrupt()
        for version in (VERSION, "10.0.1-pre1_20261229_63c528c9"):
            with self.subTest(version=version), self.assertRaisesRegex(ValueError, nightly.NETWORK):
                self.download(Response(b"<html>"), version=version)
            self.assertEqual(self.job().cache.info(), initial)
        self.download(Response(DATA[3:], "bytes 3-8/9"))

    def test_unsatisfiable_range_retries_once_without_offset(self):
        self.interrupt()
        error = HTTPError("https://github.com/", 416, "Range Not Satisfiable", {}, io.BytesIO())
        self.addCleanup(error.close)
        self.download(error, Response(DATA))
        self.assertEqual(self.offsets, [0, 3, 0])

    def test_range_must_match_start_end_and_total_even_for_the_correct_body(self):
        for header in ("bytes 2-8/9", "bytes 3-7/9", "bytes 3-8/10", "bytes 3-8/*"):
            with self.subTest(header=header):
                if not self.job().cache.info():
                    self.interrupt()
                with self.assertRaises(ValueError):
                    self.download(Response(DATA[3:], header))
                info = self.job().cache.info()
                self.assertTrue(info is None or info["received"] == 3)

    def test_mismatched_content_length_does_not_modify_saved_bytes(self):
        initial = self.interrupt()
        response = Response(DATA[3:], "bytes 3-8/9")
        response.headers["Content-Length"] = "8"
        with self.assertRaisesRegex(ValueError, nightly.RANGE):
            self.download(response)
        self.assertEqual(self.job().cache.info(), initial)

    def test_short_resumed_body_keeps_all_received_bytes_for_next_attempt(self):
        self.interrupt()
        with self.assertRaisesRegex(ValueError, nightly.INTERRUPTED):
            self.download(Response(DATA[3:5], "bytes 3-8/9"))
        self.download(Response(DATA[5:], "bytes 5-8/9"))
        self.assertEqual(self.offsets, [0, 3, 5])

    def test_cancel_between_chunks_retains_completed_chunk(self):
        job = self.job()
        report = job.report

        def cancel(stage, **progress):
            report(stage, **progress)
            if stage == "downloading" and progress.get("received") == 3:
                job.cancelled.set()

        with patch.object(job, "report", side_effect=cancel), self.assertRaisesRegex(ValueError, nightly.CANCELLED):
            self.download(Response(DATA, interrupt=True), job=job)
        self.assertEqual(self.job().cache.info()["received"], 3)
        self.download(Response(DATA[3:], "bytes 3-8/9"))
        self.assertEqual(self.offsets, [0, 3])

    def test_cancelled_retry_keeps_previous_prefix(self):
        self.interrupt()
        job = self.job()
        job.cancelled.set()
        with self.assertRaisesRegex(ValueError, nightly.CANCELLED):
            self.download(job=job)
        self.download(Response(DATA[3:], "bytes 3-8/9"))
        self.assertEqual(self.offsets, [0, 3])

    def test_cancel_during_full_fallback_read_ignores_late_bytes(self):
        initial = self.interrupt()
        job = self.job()

        class LateResponse(Response):
            def read1(self, size):
                job.cancelled.set()
                return self.read(size)

        with self.assertRaisesRegex(ValueError, nightly.CANCELLED):
            self.download(LateResponse(b"x"), job=job)
        self.assertEqual(self.job().cache.info(), initial)
        self.download(Response(DATA[3:], "bytes 3-8/9"))
        self.assertEqual(self.offsets, [0, 3, 3])

    def test_cancel_during_extraction_keeps_verified_file_for_retry(self):
        self.download(Response(DATA))
        job = self.job()
        release = VERSION, "https://github.com/", len(DATA), hashlib.sha256(DATA).hexdigest()

        def cancel(*args):
            job.cancelled.set()
            return True, ""

        with tempfile.TemporaryDirectory(dir=self.runtime) as tmp, \
                patch.object(nightly, "latest", return_value=release), \
                patch.object(nightly, "_open", side_effect=AssertionError("unexpected network request")), \
                patch.object(nightly.payload, "_extractors", return_value=[(["tar"], None)]), \
                patch.object(nightly.payload, "_run", side_effect=cancel), \
                patch.object(nightly, "_validate") as validate, self.assertRaisesRegex(ValueError, nightly.CANCELLED):
            nightly.prepare(tmp, transfer=job)
        validate.assert_not_called()
        self.download()
        self.assertEqual(self.offsets, [0])

    def test_new_build_starts_from_zero_even_with_identical_digest(self):
        self.interrupt()
        self.download(Response(DATA), version="10.0.1-pre1_20261229_63c528c9")
        self.assertEqual(self.offsets, [0, 0])

    def test_replaced_same_size_partial_is_not_appended_or_deleted_while_waiting_for_range(self):
        self.interrupt()
        path, _ = self.job().cache._entry()
        class Replace(Response):
            def read1(self, size):
                other = path.with_suffix(".tmp")
                other.write_bytes(b"new")
                other.replace(path)
                return super().read1(size)
        with self.assertRaisesRegex(ValueError, nightly.STALE):
            self.download(Replace(DATA[3:], "bytes 3-8/9"))
        self.assertEqual(path.read_bytes(), b"new")

    def test_new_build_unavailable_preserves_existing_partial(self):
        initial = self.interrupt()
        for reply in (ConnectionError(), Response(b""), Response(DATA, "bytes 3-8/9")):
            with self.subTest(reply=reply), self.assertRaises(ValueError):
                self.download(reply, version="10.0.1-pre1_20261229_63c528c9")
            self.assertEqual(self.job().cache.info(), initial)
        self.download(Response(DATA[3:], "bytes 3-8/9"))

    def test_space_lost_while_connecting_keeps_previous_download(self):
        initial = self.interrupt()
        with patch.object(nightly.shutil, "disk_usage") as usage:
            usage.return_value.free = 100

            class Busy(Response):
                def read1(self, size):
                    usage.return_value.free = 0
                    return super().read1(size)

            with self.assertRaisesRegex(ValueError, nightly.DISK):
                self.download(Busy(DATA), version="10.0.1-pre1_20261229_63c528c9")
        self.assertEqual(self.job().cache.info(), initial)
        self.download(Response(DATA[3:], "bytes 3-8/9"))

    def test_older_metadata_cannot_replace_newer_saved_progress(self):
        initial = self.interrupt()
        with self.assertRaisesRegex(ValueError, nightly.OLDER):
            self.download(Response(DATA), version="10.0.1-pre1_20261227_99c528c9")
        self.assertEqual(self.job().cache.info(), initial)
        self.assertEqual(self.offsets, [0])

    def test_new_digest_starts_from_zero_even_with_same_build_and_size(self):
        self.interrupt()
        changed = DATA[:6] + b"new"
        self.download(Response(changed), data=changed)
        self.assertEqual(self.offsets, [0, 0])

    def test_corrupt_prefix_is_not_trusted_in_final_digest(self):
        self.interrupt()
        part, = self.runtime.rglob("*.part")
        part.write_bytes(b"xxx")
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            self.download(Response(DATA[3:], "bytes 3-8/9"))
        self.download(Response(DATA))
        self.assertEqual(self.offsets, [0, 3, 0])

    def test_completed_cache_must_pass_digest_again_on_reuse(self):
        self.download(Response(DATA))
        part, = self.runtime.rglob("*.part")
        part.write_bytes(DATA[::-1])
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            self.download()
        self.assertIsNone(self.job().cache.info())
        self.assertEqual(self.offsets, [0])

    def test_failed_digest_does_not_delete_a_concurrent_in_place_repair(self):
        self.download(Response(DATA))
        part, = self.runtime.rglob("*.part")
        part.write_bytes(DATA[::-1])
        os.utime(part, (100, 100))
        digest = hashlib.file_digest

        def repair(stream, algorithm):
            previous = digest(stream, algorithm)
            part.write_bytes(DATA)
            return previous

        with patch.object(hashlib, "file_digest", side_effect=repair), self.assertRaisesRegex(ValueError, nightly.STALE):
            self.download()
        self.assertEqual(part.read_bytes(), DATA)
        self.download()
        self.assertEqual(self.offsets, [0])

    def test_cache_change_while_hashing_cannot_authorize_other_bytes(self):
        job = self.job()
        file_digest = hashlib.file_digest

        def changed(stream, algorithm):
            actual = file_digest(stream, algorithm)
            stream.truncate(2)
            return actual

        with patch.object(hashlib, "file_digest", side_effect=changed), \
                self.assertRaisesRegex(ValueError, nightly.STALE):
            self.download(Response(DATA), job=job)
        self.assertIsNone(job.verified)
        self.assertIsNone(job.archive)

    def test_cache_change_during_extraction_invalidates_result(self):
        self.download(Response(DATA))
        job = self.job()
        release = VERSION, "https://github.com/", len(DATA), hashlib.sha256(DATA).hexdigest()

        def changed(*args):
            job.archive.write_bytes(b"another release")
            return True, ""

        with tempfile.TemporaryDirectory(dir=self.runtime) as tmp, \
                patch.object(nightly, "latest", return_value=release), \
                patch.object(nightly, "_open", side_effect=AssertionError("unexpected network request")), \
                patch.object(nightly.payload, "_extractors", return_value=[(["tar"], None)]), \
                patch.object(nightly.payload, "_run", side_effect=changed), \
                patch.object(nightly, "_validate") as validate, self.assertRaisesRegex(ValueError, nightly.STALE):
            nightly.prepare(tmp, transfer=job)
        validate.assert_not_called()

    def test_cache_change_before_extraction_never_reaches_extractor(self):
        self.download(Response(DATA))
        job = self.job()
        release = VERSION, "https://github.com/", len(DATA), hashlib.sha256(DATA).hexdigest()
        report = job.report

        def replace(stage, **progress):
            report(stage, **progress)
            if stage == "extracting":
                job.archive.write_bytes(b"unverified replacement")

        with tempfile.TemporaryDirectory(dir=self.runtime) as tmp, \
                patch.object(nightly, "latest", return_value=release), \
                patch.object(nightly, "_open", side_effect=AssertionError("unexpected network request")), \
                patch.object(nightly.payload, "_extractors", return_value=[(["tar"], None)]), \
                patch.object(nightly.payload, "_run", return_value=(True, "")) as run, \
                patch.object(job, "report", side_effect=replace), self.assertRaisesRegex(ValueError, nightly.STALE):
            nightly.prepare(tmp, transfer=job)
        run.assert_not_called()

    def test_cache_is_scoped_to_account_and_game_folder(self):
        first = self.interrupt()
        other = self.game / "different"
        other.mkdir()
        for job in [self.job(owner="456"), self.job(target=other)]:
            self.assertIsNone(job.cache.info())
            self.download(Response(DATA), job=job)
        self.assertEqual(self.offsets, [0, 0, 0])
        self.assertEqual(self.job().cache.info(), first)

    def test_stale_deletion_cannot_discard_resumed_data(self):
        initial = self.interrupt()
        self.download(Response(DATA[3:], "bytes 3-8/9"))
        cache = self.job().cache
        latest = cache.info()
        self.assertNotEqual(initial["revision"], latest["revision"])
        with self.assertRaises(ValueError):
            cache.discard(initial["revision"])
        self.assertEqual(cache.info(), latest)
        cache.discard(latest["revision"])
        self.assertIsNone(cache.info())
