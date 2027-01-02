"""The release ZIP holds exactly the listed files, and data refreshes are all or nothing."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]


def load(name):
    spec = importlib.util.spec_from_file_location("release_" + name, ROOT / f"scripts/{name}.py")
    module = importlib.util.module_from_spec(spec)
    with patch.object(sys, "path", list(sys.path)):
        spec.loader.exec_module(module)
    return module


package = load("package_plugin")


class SourceFiles(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        for name in package.REQUIRED:
            self.add(name)
        pages = {f"Page-{index}.adoc": hashlib.sha256(b"x").hexdigest() for index in range(200)}
        for name in pages:
            self.add("opti/defaults/wiki-pages/" + name)
        self.add(package.WIKI_AUDIT, json.dumps({"pages_sha256": pages}).encode())
        patcher = patch.object(package, "PROJECT", self.root)
        patcher.start()
        self.addCleanup(patcher.stop)

    def add(self, name, data=b"x"):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        return path

    def test_this_repository_is_complete(self):
        with patch.object(package, "PROJECT", ROOT):
            names = package.module_files()
            for name in names:
                package.read_source(name)
        self.assertFalse([n for n in names if "test" in n or "__pycache__" in n])

    def test_caches_and_tests_are_left_out(self):
        for name in ("eclipse_mod/__pycache__/a.pyc", "opti/py_modules/optiscaler/__pycache__/b.cpython-311.pyc",
                     "eclipse_mod/tests/test_x.py", "eclipse_mod/tests/tmp/secret.txt"):
            self.add(name)
        self.assertEqual(len(package.module_files()), len(package.REQUIRED) + 200)

    def test_unexpected_files_stop_the_build(self):
        for name in ("opti/.env", "eclipse_mod/.git/config", "opti/id_rsa", "opti/notes.txt", "eclipse_mod/x.zip",
                     "opti/bin/other.7z", "opti/bin/evil.so", "eclipse_mod/bin/7zz", "opti/defaults/key.pem",
                     "opti/defaults/wiki-pages/.hidden.adoc", "opti/defaults/wiki-pages/a.exe", "opti/py_modules/x.py",
                     "opti/docs/.private.md", "opti/docs/private.md", "eclipse_mod/docs/NOTES.md",
                     "eclipse_mod/local_config.py", "opti/py_modules/optiscaler/added.py", "opti/.hidden/a.md",
                     "opti/defaults/wiki-pages/Draft.adoc", "eclipse_mod/recipes.json.bak", "opti/.wiki-abc/new/a.adoc", "eclipse_mod/tests2/a.py"):
            with self.subTest(name):
                path = self.add(name)
                with self.assertRaisesRegex(ValueError, "Unexpected file"):
                    package.module_files()
                path.unlink()
        package.module_files()

    def test_missing_files_stop_the_build(self):
        for name in ("eclipse_mod/bin/7zzs", "opti/bin/OptiPatcher.asi", "opti/licenses/REFramework-LICENSE.txt"):
            with self.subTest(name):
                (self.root / name).unlink()
                with self.assertRaisesRegex(ValueError, "Missing files: " + name):
                    package.module_files()
                self.add(name)
        page = "opti/defaults/wiki-pages/Page-0.adoc"
        self.add(page, b"edited")
        with self.assertRaisesRegex(ValueError, "Unexpected content"):
            package.module_files()
        (self.root / page).unlink()
        with self.assertRaisesRegex(ValueError, "Missing files: " + page):
            package.module_files()

    def test_secrets_are_noticed(self):
        for data in (b"-----BEGIN OPENSSH PRIVATE KEY-----\n", b"-----BEGIN PRIVATE KEY-----", b"t='ghp_" + b"a" * 36 + b"'",
                     b"AKIA" + b"A" * 16):
            self.add("main.py", data)
            with self.subTest(data), self.assertRaisesRegex(ValueError, "secret"):
                package.read_source("main.py")

    def link(self, path, target):
        path.parent.mkdir(parents=True, exist_ok=True)
        if os.name == "nt":  # A junction needs no privilege. It stands for any link.
            import _winapi
            _winapi.CreateJunction(str(target), str(path))
        else:
            path.symlink_to(target, target_is_directory=True)

    def test_links_are_refused_wherever_they_are(self):
        outside = self.root / "outside"
        outside.mkdir()
        (outside / "a.md").write_bytes(b"x")
        for name in ("opti/docs/linked", "eclipse_mod/tests", "eclipse_mod/docs/linked", "opti/__pycache__"):
            with self.subTest(name):
                self.link(self.root / name, outside)
                with self.assertRaisesRegex(ValueError, "Links"):
                    package.module_files()
                (self.root / name).rmdir() if os.name == "nt" else (self.root / name).unlink()
        self.link(self.root / "src", outside)
        with self.assertRaisesRegex(ValueError, "Links"):
            package.read_source("src/a.md")
        (self.root / "opti").rename(self.root / "moved")
        self.link(self.root / "opti", self.root / "moved")
        with self.assertRaisesRegex(ValueError, "Links"):
            package.module_files()
        self.assertEqual((outside / "a.md").read_bytes(), b"x")


class Output(unittest.TestCase):
    def test_only_the_source_map_reference_at_the_end_is_removed(self):
        code = b"a='//# sourceMappingURL=x.map';b\n"
        self.assertEqual(package.without_source_map(code + b"//# sourceMappingURL=index.js.map\n"), code)
        self.assertEqual(package.without_source_map(code), code)

    def test_a_failed_replacement_keeps_the_previous_pair(self):
        with tempfile.TemporaryDirectory() as folder:
            folder = Path(folder)
            (folder / "work").mkdir()
            new, target = folder / "work/a.zip", folder / "a.zip"
            checksum = folder / "a.zip.sha256"

            def agree():
                return checksum.read_text().split() == [hashlib.sha256(target.read_bytes()).hexdigest(), "a.zip"]
            new.write_bytes(b"1")
            package.publish(new, target)
            self.assertTrue(agree())
            replace = Path.replace
            for failing in ("a.zip", "a.zip.sha256"):
                def broken(path, destination):
                    if path.name == failing:
                        raise OSError("in use")
                    return replace(path, destination)
                new.write_bytes(b"2" + failing.encode())
                with self.subTest(failing), patch.object(Path, "replace", broken):
                    with self.assertRaises(OSError):
                        package.publish(new, target)
                self.assertTrue(agree())
                self.assertEqual(target.read_bytes(), b"1")
            target.unlink()
            checksum.unlink()
            with patch.object(Path, "replace", broken), self.assertRaises(OSError):
                package.publish(new, target)
            self.assertFalse(target.exists() or checksum.exists())


class WikiSnapshot(unittest.TestCase):
    def setUp(self):
        self.audit = load("audit_opti_wiki")
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)

    def test_recorded_hashes_match_the_shipped_pages(self):
        recorded = json.loads((ROOT / "opti/docs/wiki-audit.json").read_text("utf-8"))
        folder = ROOT / "opti/defaults"
        self.assertEqual(recorded["pages_sha256"], {p.name: hashlib.sha256(p.read_bytes()).hexdigest()
                                                    for p in (folder / "wiki-pages").glob("*.adoc")})
        self.assertEqual(recorded["snapshot_sha256"], hashlib.sha256((folder / "compat-list.json").read_bytes()).hexdigest())

    def source(self):
        """A checkout made from the bundled snapshot."""
        source = self.root / "source"
        source.mkdir()
        defaults = ROOT / "opti/defaults"
        text = (defaults / "wiki-Compatibility-List.md").read_bytes()
        (source / "Compatibility-List.md").write_bytes(text)
        stored = {p.name: p for p in (defaults / "wiki-pages").glob("*.adoc")}
        for entry in self.audit.wiki.parse_compat_list(text.decode()):
            if page := entry.get("page"):
                name = self.audit.re.sub(r"[^A-Za-z0-9._-]", "_", page) + ".adoc"
                target = source / (self.audit.unquote(page).replace("/", "_") + ".adoc")
                target.write_bytes(stored[name].read_bytes().replace(b"\n", b"\r\n"))
        return source

    def files(self, folder):
        return {p.relative_to(folder).as_posix(): p.read_bytes() for p in folder.rglob("*") if p.is_file()}

    def test_refresh_reproduces_the_snapshot_and_bad_sources_change_nothing(self):
        source, stage = self.source(), self.root / "stage"
        stage.mkdir()
        current = ROOT / "opti/defaults"
        self.audit.stage_snapshot(source, current, stage)
        new, old = self.files(stage), self.files(current)
        self.assertEqual({k: v for k, v in new.items() if k.startswith("wiki-pages/")},
                         {k: v for k, v in old.items() if k.startswith("wiki-pages/")})
        self.assertEqual(new["wiki-FSR4-Compatibility-List.md"], old["wiki-FSR4-Compatibility-List.md"])
        self.assertEqual(json.loads(new["compat-list.json"])["entries"], json.loads(old["compat-list.json"])["entries"])

        # Run the whole command on a copy.
        opti = self.root / "opti"
        (opti / "docs").mkdir(parents=True)
        (opti / "docs/wiki-audit.json").write_bytes(b"old report")
        self.audit.shutil.copytree(current, opti / "defaults")
        before = self.files(opti)
        page = next(source.glob("*.adoc"))
        twin = page.with_suffix(".asciidoc")
        twin.write_bytes(b"other")
        with patch.object(self.audit, "ROOT", opti), patch.object(sys, "argv", ["audit", "--source-dir", str(source)]), \
                patch.object(self.audit, "print", create=True):
            with self.assertRaisesRegex(SystemExit, "Two source files"):
                self.audit.main()
            twin.unlink()
            with patch.object(self.audit, "audit", side_effect=ValueError("bad plan")), self.assertRaises(ValueError):
                self.audit.main()
            self.assertEqual(self.files(opti), before)
            self.audit.main()
        after = self.files(opti)
        self.assertEqual(set(after), set(before))
        self.assertNotEqual(after["docs/wiki-audit.json"], b"old report")

    def test_a_failed_swap_puts_every_file_back(self):
        live, stage = self.root / "live", self.root / "new"
        for folder, text in ((live, b"old"), (stage, b"new")):
            (folder / "pages").mkdir(parents=True)
            (folder / "pages/a").write_bytes(text)
            (folder / "list").write_bytes(text)
        (stage / "pages/b").write_bytes(b"new")
        (stage / "extra").write_bytes(b"new")
        before = self.files(live)
        pairs = [(p, live / p.name) for p in sorted(stage.iterdir())]
        replace = os.replace
        for step in range(1, 6):
            retired, work, count = self.root / f"old{step}", self.root / f"work{step}", 0
            retired.mkdir()
            self.audit.shutil.copytree(stage, work)

            def broken(source, target):
                nonlocal count
                count += 1
                if count == step:
                    raise OSError("in use")
                replace(source, target)
            with self.subTest(step), patch.object(self.audit.os, "replace", broken), self.assertRaises(OSError):
                self.audit.swap([(work / target.name, target) for _, target in pairs], retired)
            self.assertEqual(self.files(live), before)
        retired = self.root / "old"
        retired.mkdir()
        self.audit.swap(pairs, retired)
        self.assertEqual(set(self.files(live)), {"extra", "list", "pages/a", "pages/b"})
        self.assertEqual(set(self.files(live).values()), {b"new"})


if __name__ == "__main__":
    unittest.main()
