"""Exercise the AMD download and raw decoder without network access or AMD assets."""

import hashlib
import io
import lzma
from pathlib import Path
import sys
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import fetch_driver as driver


class Response(io.BytesIO):
    def __init__(self, body, status=206, **headers):
        super().__init__(body)
        self.status = status
        self.getheader = headers.get


class DriverTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.prefix = b"discard" * 9
        cls.dll = bytes(range(256)) * 7
        cls.block = lzma.compress(cls.prefix + cls.dll + b"trailer", format=lzma.FORMAT_RAW,
                                  filters=driver.FILTERS)

    def setUp(self):
        self.enterContext(patch.multiple(
            driver, LAST=driver.FIRST + len(self.block) - 1, CHUNK=31,
            OFFSET=len(self.prefix), SIZE=len(self.dll),
            BLOCK_HASH=hashlib.sha256(self.block).hexdigest(),
            DLL_HASH=hashlib.sha256(self.dll).hexdigest(),
        ))
        self.connect = self.enterContext(patch.object(driver.http.client, "HTTPSConnection"))
        self.connection = self.connect.return_value
        self.headers = {"Content-Range": f"bytes {driver.FIRST}-{driver.LAST}/{driver.LAST + 5}"}
        self.output = io.BytesIO()
        self.reply()

    def reply(self, body=None, status=206, **headers):
        self.connection.getresponse.return_value = Response(
            self.block if body is None else body, status, **(self.headers | headers))

    def test_only_requested_dll_is_written(self):
        self.reply(**{"Content-Length": str(len(self.block))})
        self.assertEqual(driver.main(self.output), 0)
        self.assertEqual(self.output.getvalue(), self.dll)
        self.connect.assert_called_once_with("drivers.amd.com", timeout=20)
        args, kwargs = self.connection.request.call_args
        self.assertEqual(args, ("GET", driver.PATH))
        self.assertEqual(kwargs["headers"]["Range"], f"bytes={driver.FIRST}-{driver.LAST}")
        self.connection.close.assert_called_once()

    def test_reject_redirect_full_response_and_network_error(self):
        for status in (302, 200, 403):
            self.reply(status=status)
            self.assertEqual(driver.main(self.output), 2)
        self.connection.getresponse.side_effect = TimeoutError()
        self.assertEqual(driver.main(self.output), 2)
        self.assertEqual(self.connect.call_count, 4)
        self.assertEqual(self.connection.close.call_count, 4)
        self.assertFalse(self.output.getvalue())

    def test_reject_incorrect_range_and_length(self):
        for headers in ({"Content-Range": ""}, {"Content-Range": "bytes 1-4/100"},
                        {"Content-Range": f"bytes {driver.FIRST}-{driver.LAST}/{driver.LAST}"},
                        {"Content-Length": "1"}):
            self.reply(**headers)
            self.assertEqual(driver.main(self.output), 3)
        self.assertFalse(self.output.getvalue())

    def test_unsatisfiable_range_is_a_driver_mismatch(self):
        self.reply(status=416)
        self.assertEqual(driver.main(self.output), 3)
        self.assertFalse(self.output.getvalue())

    def test_range_unit_is_case_insensitive(self):
        self.reply(**{"Content-Range": self.headers["Content-Range"].replace("bytes", "Bytes")})
        self.assertEqual(driver.main(self.output), 0)
        self.assertEqual(self.output.getvalue(), self.dll)

    def test_reject_truncated_oversize_and_modified_download_before_decode(self):
        for body in (self.block[:-1], self.block + b"extra", bytes(len(self.block))):
            self.reply(body)
            with patch.object(driver.lzma, "LZMADecompressor") as decoder:
                self.assertEqual(driver.main(self.output), 3)
                decoder.assert_not_called()
        self.assertFalse(self.output.getvalue())

    def test_reject_short_decoded_stream_and_dll_hash_mismatch(self):
        with patch.object(driver, "SIZE", len(self.dll) + 50):
            self.assertEqual(driver.main(self.output), 3)
        self.reply()
        with patch.object(driver, "DLL_HASH", "0" * 64):
            self.assertEqual(driver.main(self.output), 3)

    def test_reject_decoder_error(self):
        with patch.object(driver.lzma, "LZMADecompressor", side_effect=lzma.LZMAError()):
            self.assertEqual(driver.main(self.output), 3)

    def test_disk_error(self):
        out = Mock()
        out.write.return_value = 0
        self.assertEqual(driver.main(out), 4)
        self.reply()
        out.write.side_effect = OSError("disk full")
        self.assertEqual(driver.main(out), 4)
