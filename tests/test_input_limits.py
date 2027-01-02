"""Values, files and answers from outside are bounded and checked before use."""
import hashlib
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

from test_backend import main

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "opti/py_modules"), str(ROOT / "scripts")]
import fetch_driver
import package_plugin
from optiscaler import nightly, payload, reframework, schema, settings, wiki
del sys.path[:3]


class TempCase(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)


class SharedDriver(unittest.TestCase):
    def test_every_part_expects_the_same_dll(self):
        """Other tests replace these, so only this one sees the real values."""
        self.assertEqual((main.SIZE, main.SHA256, main.DLL),
                         (fetch_driver.SIZE, fetch_driver.DLL_HASH, package_plugin.DLL))
        self.assertEqual(main.SHA256, package_plugin.DIGEST)
        self.assertRegex(main.SHA256, "^[0-9a-f]{64}$")


class Options(unittest.TestCase):
    def test_shortcut_keys_and_integers_have_limits(self):
        key = {"type": "keycode"}
        for value, ok in [("-1", 1), ("0x2D", 1), ("1", 1), ("254", 1), ("auto", 1), ("0", 0), ("255", 0), ("-2", 0),
                          ("99999", 0), ("x", 0)]:
            self.assertEqual(schema.valid(key, value), bool(ok), value)
        for value, ok in [("-2147483648", 1), ("4294967295", 1), ("4294967296", 0), ("-2147483649", 0), ("9" * 400, 0)]:
            self.assertEqual(schema.valid({"type": "int"}, value), bool(ok), value[:20])
        self.assertFalse(schema.valid({"type": "int", "min": 0, "max": 5}, "6"))
        self.assertFalse(schema.valid({"type": "enum", "options": []}, "x"))
        self.assertFalse(schema.valid({"type": "something new"}, "x"))
        self.assertTrue(schema.valid({"type": "string"}, "x"))

    def test_the_editor_uses_the_same_limits(self):
        source = (ROOT / "src/opti/components/OptionControl.tsx").read_text("utf-8")
        self.assertIn("numeric !== -1 && (numeric < 1 || numeric > 0xfe)", source)
        self.assertEqual(schema.KEYCODE_RANGE, (1, 0xfe))
        self.assertIn("numeric < -(2 ** 31) || numeric > 2 ** 32 - 1", source)
        self.assertEqual(schema.INT_RANGE, (-2**31, 2**32 - 1))

    def test_upstream_misspelling_is_kept(self):
        """OptiScaler itself writes and reads "strech". Correcting it would break the option."""
        for path in (ROOT / "tests/fixtures").glob("OptiScaler-*.ini"):
            self.assertIn("; strech - ", path.read_text("utf-8", "replace"), path.name)
        options = json.loads((ROOT / "opti/py_modules/optiscaler/v10_options.json").read_text("utf-8"))
        option = next(o for o in (options["options"] if isinstance(options, dict) else options) if o["key"] == "FillMode")
        self.assertTrue(schema.valid(option, "strech"))
        self.assertFalse(schema.valid(option, "stretch"))


class Builds(unittest.TestCase):
    def order(self, installed, latest="10.0.1-pre1_20261224_43c528c9"):
        try:
            nightly.check_build(installed, latest)
        except ValueError as exc:
            return str(exc)

    def test_an_update_never_goes_back_to_an_older_release(self):
        for installed in ("10.0.1-pre1_20261224_43c528c9", "10.0.1-pre1_20261223_aaaaaaaa", "10.0.0_20270101_aaaaaaaa",
                          "0.9.5", None, "10.0.1"):
            self.assertIsNone(self.order(installed), installed)
        for installed in ("10.0.1-pre1_20261225_aaaaaaaa", "10.0.2-pre1_20261201_aaaaaaaa", "10.1.0", "10.0.10_20260101_ab"):
            self.assertEqual(self.order(installed), nightly.OLDER, installed)
        for installed in ("10.x", "10.0", "10.0.1_2026_ab", "10.0.1 custom"):
            self.assertEqual(self.order(installed), nightly.UNKNOWN, installed)

    def test_prereleases_of_one_day_are_ordered_by_number(self):
        latest = "10.0.1-pre2_20261224_43c528c9"
        for installed in ("10.0.1-pre1_20261224_aaaaaaaa", "10.0.1-pre2_20261224_aaaaaaaa", "10.0.1-pre9_20261223_aaaaaaaa",
                          "10.0.1-custom", "10.0.1_20261224_aaaaaaaa"):
            self.assertIsNone(self.order(installed, latest), installed)
        for installed in ("10.0.1-pre3_20261224_aaaaaaaa", "10.0.1-pre10_20261224_aaaaaaaa"):
            self.assertEqual(self.order(installed, latest), nightly.OLDER, installed)


class StoredSettings(TempCase):
    def test_odd_library_lists_do_not_break_the_page(self):
        path = self.root / "settings.json"
        for expanded, last, wanted in [("x", 5, ([], None)), ([1, "/a", None, ["b"]], "/a", (["/a"], "/a")), ({}, [], ([], None))]:
            path.write_text(json.dumps({"expanded_libraries": expanded, "last_library": last}), encoding="utf-8")
            stored = settings.Settings(path)
            self.assertEqual((stored.get("expanded_libraries"), stored.get("last_library")), wanted)


class Downloads(TempCase):
    def response(self, body):
        return patch.object(wiki.urllib.request, "urlopen", side_effect=lambda *a, **k: io.BytesIO(body))

    def test_answers_are_read_up_to_a_limit(self):
        target = self.root / "file"
        target.write_bytes(b"earlier")
        with self.response(b"x" * 11):
            with self.assertRaisesRegex(ValueError, "larger than 10"):
                wiki.download("https://example.org/a", target, limit=10)
            self.assertEqual(target.read_bytes(), b"earlier")
            wiki.download("https://example.org/a", target, limit=11)
        self.assertEqual(target.read_bytes(), b"x" * 11)
        self.assertEqual([p.name for p in self.root.iterdir()], ["file"])

    def test_an_unverified_connection_must_be_asked_for(self):
        for call in (lambda **k: wiki.download("https://example.org/a", self.root / "a", **k),
                     lambda **k: wiki.download_json("https://example.org/a", **k)):
            with patch.object(wiki, "_http_get", return_value=b"{}") as get:
                call()
                call(require_verified=False)
            self.assertEqual([c.kwargs["require_verified"] for c in get.call_args_list], [True, False])
        allowed = [path.name for path in (ROOT / "opti/py_modules/optiscaler").glob("*.py")
                   if "require_verified=False)" in path.read_text("utf-8").replace("require_verified=False, limit", "")]
        self.assertEqual(allowed, ["fsr4build.py"])  # It compares both files with pinned hashes.

    def test_reframework_without_hashes_is_refused_before_downloading(self):
        wanted = {"automatic": True, "asset": "a.zip", "variant": "RE2", "url": "https://example.org/a.zip",
                  "archive_sha256": "a" * 64, "dll_sha256": "b" * 64}
        for key in ("archive_sha256", "dll_sha256"):
            with patch.object(wiki, "download") as download, self.assertRaisesRegex(ValueError, "검증 정보"):
                reframework.fetch({**wanted, key: None}, self.root)
            download.assert_not_called()
        self.assertEqual(list(self.root.iterdir()), [])

    def test_an_archive_is_never_merged_into_other_files(self):
        def run(argv, _):
            (Path(argv[-1]) / "new.dll").write_bytes(b"new")
            return True, ""
        tools = patch.object(payload, "_extractors", lambda: [(["tar"], None)])
        empty, used = self.root / "empty", self.root / "used"
        empty.mkdir()
        used.mkdir()
        (used / "old.dll").write_bytes(b"old")
        with tools:
            payload._extract(Path("a.7z"), empty, run, None)
            with self.assertRaises(OSError):
                payload._extract(Path("a.7z"), used, run, None)
        self.assertEqual([p.name for p in empty.iterdir()], ["new.dll"])
        self.assertEqual([p.name for p in used.iterdir()], ["old.dll"])
        self.assertEqual({p.name for p in self.root.iterdir()}, {"empty", "used"})


class OverlayFile(TempCase):
    def setUp(self):
        super().setUp()
        for name, value in (("_home", self.root), ("_plugin_dir", self.root / "plugins/Decky Proton FSR")):
            patcher = patch.object(main, name, return_value=value)
            patcher.start()
            self.addCleanup(patcher.stop)
        self.hud = main.Overlay()

    def test_large_settings_are_neither_read_nor_written(self):
        self.hud.file.parent.mkdir(parents=True, exist_ok=True)
        with patch.object(main, "OVERLAY_LIMIT", 100):
            self.hud.file.write_bytes(b" " * 100)
            self.assertEqual(len(self.hud.read_file()), 100)
            self.hud.file.write_bytes(b" " * 101)
            with self.assertRaises(ValueError):
                self.hud.read_file()

    def test_a_file_that_grows_while_it_is_read_is_refused(self):
        path = self.root / "marker"
        path.write_bytes(b"x" * 129)
        with self.assertRaises(ValueError):
            main._read_limited(path, 128)
        path.write_bytes(b"x" * 128)
        self.assertEqual(len(main._read_limited(path, 128)), 128)

    def test_system_python_gets_no_loader_variables(self):
        with patch.dict(os.environ, {"LD_PRELOAD": "/x.so", "LD_LIBRARY_PATH": "/decky", "LD_AUDIT": "/a", "KEEP": "1"}), \
                patch.object(main.subprocess, "run") as run:
            try:
                main._system_python("pass")
            except Exception:
                pass
        if not run.called:
            self.skipTest("Windows has no SteamOS Python")
        env = run.call_args.kwargs["env"]
        self.assertEqual(env["KEEP"], "1")
        self.assertFalse([key for key in env if key.startswith("LD_")])


if __name__ == "__main__":
    unittest.main()
