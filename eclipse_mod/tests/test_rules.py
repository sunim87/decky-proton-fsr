"""Rules and release lists are checked as a whole before they are used."""
import copy
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

from eclipse_mod import eclipse, operations
import test_eclipse as fixtures

ROOT = Path(__file__).parents[1]
URL = 'https://file.steamdeckbase.org/a.rar'


def rule():
    return dict(appid='10', version='1', builds=['1'], url=URL, sha256='a' * 64, size=1, unpacked_size=1,
                payload='Mod', files=['bin/a.dll'])


def extra(**changes):
    return dict(dict(url=URL, sha256='b' * 64, size=1, unpacked_size=1, payload='More', files=['bin/b.dll']), **changes)


class RuleTests(unittest.TestCase):
    def refuse(self, **changes):
        with self.subTest(changes), self.assertRaises(ValueError):
            eclipse.validate_recipes({'demo': dict(rule(), **changes)})

    def test_every_malformed_field_is_a_value_error(self):
        eclipse.validate_recipes({'demo': rule()})
        fields = ('appid', 'version', 'builds', 'url', 'sha256', 'size', 'unpacked_size', 'payload', 'files',
                  'notes', 'supersedes', 'approved_type', 'extras', 'anchors', 'anchor_dirs', 'remove',
                  'prefix_copies', 'launch', 'scope')
        for field in fields:
            for value in (-7, True, 'x\n', {'a': 1}, [None], [[]], 1.5, None, '\ud800'):
                if (field, value) == ('appid', None):
                    continue  # A release without a Steam version.
                self.refuse(**{field: value})
        for field in ('appid', 'version', 'builds', 'url', 'sha256', 'size', 'unpacked_size', 'payload', 'files'):
            broken = rule()
            del broken[field]
            with self.subTest(missing=field), self.assertRaises(ValueError):
                eclipse.validate_recipes({'demo': broken})
        for value in (None, [], {}, {'demo': None}, {'../x': rule()}, {'Demo': rule()}):
            with self.subTest(value), self.assertRaises(ValueError):
                eclipse.validate_recipes(value)

    def test_limits_and_duplicates(self):
        self.refuse(version=' ')
        self.refuse(builds=['1', '1'])
        self.refuse(notes=['x'] * 21)
        self.refuse(notes=['x' * 2001])
        self.refuse(files=['a%d' % n for n in range(eclipse.MAX_FILES + 1)])
        self.refuse(size=eclipse.LIMIT + 1)

    def test_destinations_may_not_collide(self):
        self.refuse(files=['bin/a.dll', 'BIN/A.DLL'])
        self.refuse(files=['bin', 'bin/a.dll'])
        self.refuse(extras=[extra(files=['Bin/A.dll'])])
        self.refuse(extras=[extra(files=['bin/a.dll/inner'])])
        self.refuse(remove=[{'path': 'BIN/a.dll'}])
        self.refuse(remove=[{'path': 'x'}, {'path': 'X'}])
        self.refuse(remove=[{'folder': 'bin', 'glob': '*a.d*'}])
        # By name and by pattern, in either order.
        both = [{'path': 'Bin/old.dll'}, {'folder': 'bin', 'glob': '*OLD*'}]
        self.refuse(remove=both)
        self.refuse(remove=both[::-1])
        self.refuse(remove=[both[1], dict(both[1], glob='*old*')])
        eclipse.validate_recipes({'demo': dict(rule(), remove=[both[1], {'path': 'bin/sub/old.dll'}, {'path': 'bin/new.dll'}])})
        self.refuse(prefix_copies=[{'source': 'bin/a.dll', 'path': 'a.dll'}, {'source': 'bin/a.dll', 'path': 'A.dll'}])
        eclipse.validate_recipes({'demo': dict(rule(), extras=[extra()], remove=[{'path': 'bin/c.dll'}])})

    def test_a_file_matched_by_two_patterns_is_removed_once(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder).resolve()
            (root / 'bin').mkdir()
            (root / 'bin/old_hq.dll').write_bytes(b'x')
            demo = dict(rule(), remove=[{'folder': 'bin', 'glob': '*old*'}, {'folder': 'bin', 'glob': '*hq*'}])
            eclipse.validate_recipes({'demo': demo})
            plans = operations.prepare_plans([demo], {'game': root})
            self.assertEqual([p for p in plans if plans[p]['action'] == 'remove'], [('game', 'bin/old_hq.dll')])

    def test_paths_cannot_act_as_a_pattern_or_leave_the_folder(self):
        for name in ('a*', 'a?', '../a', '/a', 'a//b', 'a/./b', 'C:a', 'a\\b', 'a\nb', ' a', 'a ', 'a.', 'a|b', '"a'):
            self.refuse(files=[name])
            self.refuse(payload=name)
        # glob() gives square brackets a meaning.
        for pattern in ('*[ab]*', '*a?b*', '*a*b*', '*', '**', '*../x*'):
            self.refuse(remove=[{'folder': 'bin', 'glob': pattern}])

    def test_one_broken_bundled_rule_does_not_lose_the_others(self):
        newer = dict(rule(), supersedes='old', sha256='c' * 64)
        recipes = {'old': dict(rule(), version=''), 'new': newer, 'fine': dict(rule(), sha256='d' * 64)}
        with self.assertLogs('eclipse_mod.eclipse', 'WARNING'):
            self.assertEqual(set(eclipse.usable_recipes(recipes)), {'fine'})
        recipes['old']['version'] = '1'
        self.assertEqual(eclipse.usable_recipes(recipes), recipes)

    def test_rules_written_for_a_later_version_are_left_out(self):
        self.assertEqual(set(eclipse.allowed_recipes({
            'a': rule(), 'b': dict(rule(), run_first='x'), 'c': dict(rule(), extras=[extra(mode=1)])})), {'a'})


class CatalogTests(unittest.TestCase):
    ITEM = {'slug': 'a', 'title': 'A', 'type': 'ready', 'modFileUrl': URL, 'modFileName': 'a.rar', 'modFileSize': 1}

    def test_damaged_entries_are_refused(self):
        eclipse.validate_catalog([self.ITEM])
        eclipse.validate_catalog([dict(self.ITEM, modFileUrl=None, modFileName=None, modFileSize=None, gameVersionEn='1\n2')])
        for change in (dict(slug='../a'), dict(slug=None), dict(title=' '), dict(title='a\x00'), dict(type=3),
                       dict(modFileUrl='http://x/a'), dict(modFileUrl='https://u@x/a'), dict(modFileName='../a'),
                       dict(modFileSize=-1), dict(modFileSize=True), dict(modFileSize='1'), dict(gameVersionEn=5)):
            with self.subTest(change), self.assertRaises(ValueError):
                eclipse.validate_catalog([dict(self.ITEM, **change)])
        with self.assertRaises(ValueError):
            eclipse.validate_catalog([self.ITEM, self.ITEM])

    def test_a_missing_type_is_not_the_same_as_a_wrong_one(self):
        for value in (None, 0, False, [], {}, '', 'Ready', 'a b'):
            with self.subTest(value), self.assertRaises(ValueError):
                eclipse.validate_catalog([dict(self.ITEM, type=value)])
        bare = {k: v for k, v in self.ITEM.items() if k != 'type'}
        eclipse.validate_catalog([bare])
        for given, stated in ((bare, False), (self.ITEM, True)):
            text = json.dumps(dict(id=1, status='published', **given))
            item, = eclipse.parse_catalog('<script>self.__next_f.push(' + json.dumps([1, text]) + ')</script>')
            self.assertEqual('type' in item, stated)

    def test_repeated_entries_must_agree(self):
        def page(*items):
            text = ''.join(json.dumps(dict(id=1, status='published', **i)) for i in items)
            return '<script>self.__next_f.push(' + json.dumps([1, text]) + ')</script>'
        self.assertEqual(len(eclipse.parse_catalog(page(self.ITEM, self.ITEM))), 1)
        with self.assertRaises(ValueError):
            eclipse.parse_catalog(page(self.ITEM, dict(self.ITEM, modFileSize=2)))

    def test_bundled_build_descriptions_match_the_rules(self):
        """The site text of these was compared with the archive, whose build is the right one."""
        known = {'the-blood-of-dawnwalker', 's-t-a-l-k-e-r-2-heart-of-chornobyl', 'reanimal',
                 'marvel-s-spider-man-2', 'gothic-1-remake'}
        recipes = json.loads((ROOT / 'recipes.json').read_text(encoding='utf8'))
        differs = set()
        for item in json.loads((ROOT / 'catalog.json').read_text(encoding='utf8')):
            listed = set(re.findall(r'\bbuild\s*[-: ]+\s*(\d+)', item.get('gameVersionEn') or '', re.I))
            builds = recipes.get(item['slug'], {}).get('builds')
            if listed and builds and not listed & set(builds):
                differs.add(item['slug'])
        self.assertEqual(differs, known)


class Managed(unittest.TestCase):
    def setUp(self):
        fixture = fixtures.ManagerTests()
        fixture.setUp()
        self.addCleanup(fixture.tearDown)
        self.fixture, self.root, self.manager = fixture, fixture.root, fixture.manager


class RefreshTests(Managed):
    def fetch(self, recipes, items):
        def answer(url, host, parse):
            value = recipes if url == eclipse.RECIPES_URL else items
            if isinstance(value, Exception):
                raise value
            return parse(json.dumps(value)) if url == eclipse.RECIPES_URL else copy.deepcopy(value)
        return patch.object(eclipse, 'fetch_json', side_effect=answer)

    def restarted(self):
        m = self.manager
        return eclipse.EclipseManager(m.plugin, m.settings, m.runtime, m.home)

    def setUp(self):
        super().setUp()
        new = 'https://file.steamdeckbase.org/new.rar'
        self.rules = {'test': dict(self.fixture.recipe, url=new, version='2')}
        self.items = [{'slug': 'test', 'title': 'Test', 'type': 'ready', 'modFileUrl': new}]

    def test_half_a_refresh_changes_nothing(self):
        for recipes, items in ((self.rules, OSError('offline')), (OSError('offline'), self.items),
                               (self.rules, [dict(self.items[0], title='')])):
            with self.subTest(), self.fetch(recipes, items), self.assertLogs('eclipse_mod.eclipse', 'WARNING'):
                self.assertTrue(self.manager.catalog(True)['error'])
                for manager in (self.manager, self.restarted()):
                    self.assertEqual(manager.recipes['test']['version'], '1.0')
                    self.assertTrue(manager.catalog()['items'][0]['supported'])

    def test_a_failed_write_never_mixes_old_and_new(self):
        with self.fetch(self.rules, self.items):
            self.assertIsNone(self.manager.catalog(True)['error'])
        self.assertEqual(self.restarted().recipes['test']['version'], '2')
        self.rules['test'] = dict(self.rules['test'], version='3', url=URL)
        self.items[0]['modFileUrl'] = URL
        real = os.replace
        for broken in ('proton-fsr-recipes-v1.json', 'proton-fsr-catalog-v2.json', 'proton-fsr-refresh-version.json'):
            def replace(source, target):
                if Path(target).name == broken:
                    raise OSError('full')
                real(source, target)
            with self.subTest(broken), self.fetch(self.rules, self.items), patch.object(eclipse.os, 'replace', replace), \
                    self.assertLogs('eclipse_mod.eclipse', 'WARNING'):
                self.assertTrue(self.manager.catalog(True)['error'])
            for manager in (self.manager, self.restarted()):
                result = manager.catalog()
                self.assertTrue(result['items'][0]['supported'])
                self.assertTrue(result['needs_refresh'])
            self.assertEqual(list(self.manager.settings.glob('*.new')), [])


    def test_one_damaged_cache_file_gives_up_both(self):
        """Also in the running session, and with either file, missing or damaged."""
        names = 'proton-fsr-catalog-v2.json', 'proton-fsr-recipes-v1.json'
        for name in names:
            for damage in ('{', None):
                with self.fetch(self.rules, self.items):
                    self.assertIsNone(self.manager.catalog(True)['error'])
                self.assertEqual(self.restarted().recipes['test']['version'], '2')
                path = self.manager.settings / name
                path.unlink() if damage is None else path.write_text(damage)
                with self.assertLogs('eclipse_mod.eclipse', 'WARNING'):
                    managers = [self.restarted()]
                if name == names[0]:  # Rules are only read at the start.
                    managers.append(self.manager)
                for manager in managers:
                    with self.subTest(name=name, damage=damage, restarted=manager is not self.manager):
                        for _ in range(2):
                            result = manager.catalog()
                            self.assertTrue(result['items'][0]['supported'])
                            self.assertTrue(result['needs_refresh'])
                            self.assertEqual(manager.recipes['test']['version'], '1.0')

    def test_an_install_stops_if_the_rules_fall_back_meanwhile(self):
        with self.fetch(self.rules, self.items):
            self.manager.catalog(True)
        (self.manager.settings / 'proton-fsr-catalog-v2.json').write_text('{')
        before = (self.root / 'game.exe').read_bytes()
        self.assertFalse(self.manager.apply('test', '123')['ok'])
        self.assertEqual((self.root / 'game.exe').read_bytes(), before)
        self.assertEqual(self.manager.recipes['test']['version'], '1.0')

    def lose_cache(self):
        (self.manager.settings / 'proton-fsr-catalog-v2.json').write_text('{')

    def test_rules_that_fall_back_during_an_install_undo_it(self):
        """After extraction, and before, between and after the writes."""
        before = {p.relative_to(self.root): p.read_bytes() for p in self.root.rglob('*') if p.is_file()}
        extract, update, verify = self.manager.extract, self.manager.update, operations.verify_journal

        def extract_then_lose(archive, dest):
            extract(archive, dest)
            self.lose_cache()

        def at_message(number):
            seen = []

            def report(phase, message, *args, **options):
                update(phase, message, *args, **options)
                if phase == 'apply':
                    seen.append(message)
                    if len(seen) == number:  # Another request looks at the list.
                        self.lose_cache()
                        self.manager.catalog()
            return report

        def after_the_last_write(path, identity):
            verify(path, identity)
            if (self.root / 'game.exe').read_bytes() == b'MODDED' and (self.root / 'mods/new.pak').exists():
                self.lose_cache()
                self.manager.catalog()
        with self.fetch(self.rules, self.items):
            self.assertIsNone(self.manager.catalog(True)['error'])
            self.assertTrue(self.manager.apply('test', '123')['ok'])  # Nothing is lost here.
            self.assertTrue(self.manager.restore('123')['ok'])
        for target, name, change in ((self.manager, 'extract', extract_then_lose),
                                     *((self.manager, 'update', at_message(n)) for n in (1, 2, 3)),
                                     (operations, 'verify_journal', after_the_last_write)):
            with self.subTest(name=name), self.fetch(self.rules, self.items):
                self.assertIsNone(self.manager.catalog(True)['error'])
                with patch.object(target, name, change):
                    result = self.manager.apply('test', '123')
                self.assertEqual(self.manager.recipes['test']['version'], '1.0')
                self.assertFalse(result['ok'])
                self.assertIn('설치 규칙이 일치하지 않습니다', result['error'])
                self.assertEqual({p.relative_to(self.root): p.read_bytes() for p in self.root.rglob('*') if p.is_file()},
                                 before)
                self.assertFalse(self.manager.journal('123').exists())
                self.assertTrue(self.manager.apply('test', '123')['ok'])  # With the bundled rule.
                self.assertTrue(self.manager.restore('123')['ok'])

    def test_falling_back_to_the_same_rule_does_not_stop_an_install(self):
        bundled = self.manager.recipes['test']
        with self.fetch({'test': bundled}, [dict(self.items[0], modFileUrl=bundled['url'])]):
            self.assertIsNone(self.manager.catalog(True)['error'])
        extract = self.manager.extract

        def extract_then_lose(archive, dest):
            extract(archive, dest)
            self.lose_cache()
        self.manager.extract = extract_then_lose
        result = self.manager.apply('test', '123')
        self.assertTrue(result['ok'], result)
        self.assertFalse(self.manager.use_catalog_cache)


class SelectionTests(Managed):
    def test_a_rule_without_builds_is_marked_and_does_not_hide_a_match(self):
        note = '지원 빌드 정보가 없는 배포본입니다. 설치 전에 게임 버전을 직접 비교하세요.'
        self.assertNotIn(note, self.manager.game('123')['notes'])
        self.manager.recipes['test']['builds'] = []
        game = self.manager.game('123')
        self.assertIn(note, game['notes'])
        self.assertFalse(game['build_mismatch'])
        items = [dict(slug='any', title='Test', appid='123', builds=[], supported=True),
                 dict(slug='exact', title='Test', appid='123', builds=['456'], supported=True)]
        self.assertEqual([i['slug'] for i in eclipse.match_variants(dict(appid='123', name='Test', build='456'), items)],
                         ['exact', 'any'])


class ReusedBackupTests(Managed):
    def test_a_failed_install_keeps_an_earlier_backup_that_is_still_needed(self):
        exe, journal = self.root / 'game.exe', self.manager.journal('123')
        backup = journal.parent / 'original/game/game.exe'
        backup.parent.mkdir(parents=True)
        backup.write_bytes(exe.read_bytes())
        os.chmod(backup, exe.stat().st_mode)
        real = operations.reusable_backup

        def changed_after_reuse(path, entry):
            found = real(path, entry)
            self.assertTrue(found)
            exe.write_bytes(b'UPDATED BY STEAM')
            return found
        with patch.object(operations, 'reusable_backup', changed_after_reuse):
            self.assertFalse(self.manager.apply('test', '123')['ok'])
        self.assertFalse(journal.exists())
        self.assertEqual(backup.read_bytes(), b'ORIGINAL')
        self.assertEqual(exe.read_bytes(), b'UPDATED BY STEAM')


LISTING = '''7-Zip

--
Path = a.7z
Type = 7z
Physical Size = 99999999999

----------
Path = Test/a
Size = %d
Attributes = %s
%s
'''
TOOL = r'''
import os, sys, time
mode, command, dest = sys.argv[1], sys.argv[2], [a[2:] for a in sys.argv if a.startswith('-o')]
if command == 'l':
    sys.stdout.write(open(os.path.join(os.path.dirname(__file__), 'listing'), encoding='utf8').read())
    sys.exit()
os.makedirs(os.path.join(dest[0], 'Test'), exist_ok=True)
path = os.path.join(dest[0], 'Test', 'a')
if mode == 'endless':
    with open(path, 'wb', buffering=0) as f:
        for _ in range(600):
            f.write(b'x' * 65536)
            time.sleep(0.05)
with open(path, 'wb') as f:
    f.write(b'x' * 100)
if mode == 'hardlink':
    os.link(path, path + '2')
if mode == 'symlink':
    os.symlink('/etc/passwd', path + '2')
sys.exit(2 if mode == 'damaged' else 0)
'''


class ExtractionTests(Managed):
    """Runs a stand-in for 7-Zip as a real process."""

    def setUp(self):
        super().setUp()
        self.work = Path(tempfile.mkdtemp(dir=self.fixture.base))
        (self.work / 'tool.py').write_text(TOOL, encoding='utf8')
        self.dest = self.work / 'out'
        del self.manager.extract
        self.manager.extractor = lambda: 'tool'
        self.manager.extraction_files = ['Test/a']
        self.manager.extraction_limit = 1 << 20

    def run_tool(self, mode, size=100, attributes='A', more=''):
        (self.work / 'listing').write_text(LISTING % (size, attributes, more), encoding='utf8')
        self.dest.mkdir(exist_ok=True)
        popen, seen = subprocess.Popen, []

        def start(command, **options):
            self.assertEqual(command[0], 'tool')
            seen.append(command[1])
            return popen([sys.executable, str(self.work / 'tool.py'), mode, *command[1:]], **options)
        with patch.object(subprocess, 'Popen', side_effect=start):
            try:
                self.manager.extract(self.work / 'a.7z', self.dest)
            finally:
                self.assertEqual(list(self.work.glob('include-*')), [])
        return seen

    def test_a_normal_archive_is_listed_then_extracted(self):
        self.assertEqual(self.run_tool('good', more='Symbolic Link = \nHard Link = '), ['l', 'x'])
        self.assertEqual((self.dest / 'Test/a').stat().st_size, 100)

    def test_the_listing_alone_stops_large_files_and_links(self):
        for listing in (dict(size=(1 << 20) + 1), dict(attributes='A_ lrwxrwxrwx'), dict(more='Symbolic Link = /etc'),
                        dict(more='Hard Link = Test/b')):
            with self.subTest(listing), self.assertRaises(ValueError):
                self.run_tool('good', **listing)
            self.assertFalse(self.dest.exists())

    def test_an_archive_that_lies_about_its_size_is_stopped_while_it_is_written(self):
        started = time.monotonic()
        with self.assertRaisesRegex(ValueError, '크기 제한'):
            self.run_tool('endless')
        self.assertLess(time.monotonic() - started, 15)  # Left alone it writes for at least 30 seconds.
        self.assertFalse(self.dest.exists())

    def test_damaged_archives_and_links_leave_nothing_behind(self):
        with self.assertRaises(subprocess.CalledProcessError):
            self.run_tool('damaged')
        self.assertFalse(self.dest.exists())
        with self.assertRaisesRegex(ValueError, '링크'):
            self.run_tool('hardlink')
        self.assertFalse(self.dest.exists())

    @unittest.skipIf(os.name == 'nt', 'Windows needs a privilege to create symbolic links')
    def test_symbolic_links_are_refused(self):
        with self.assertRaisesRegex(ValueError, '링크'):
            self.run_tool('symlink')
        self.assertFalse(self.dest.exists())

    def test_one_byte_more_than_declared_is_refused(self):
        self.manager.extraction_limit = 100
        self.run_tool('good')
        for limit, size in ((99, 100), (99, 1)):  # Stated in the listing, or only seen on disk.
            self.manager.extraction_limit = limit
            with self.subTest(size=size), self.assertRaisesRegex(ValueError, '크기 제한'):
                self.run_tool('good', size=size)
            self.assertFalse(self.dest.exists())

    def test_every_archive_is_limited_to_its_own_declared_size(self):
        limits = []

        def extract(archive, dest):
            limits.append(self.manager.extraction_limit)
            self.fixture.extract(archive, dest)
        self.manager.extract = extract
        self.assertTrue(self.manager.apply('test', '123')['ok'])
        self.assertEqual(limits, [1000])
        # Together they never exceed what the space check reserved for them.
        recipe = self.manager.recipes['test']
        recipe['extras'] = [extra(sha256='f' * 64, unpacked_size=50), extra(sha256='d' * 64, unpacked_size=7, files=['bin/c.dll'])]
        self.assertTrue(self.manager.restore('123')['ok'])
        limits.clear()
        self.manager.extract = lambda archive, dest: limits.append(self.manager.extraction_limit)
        with patch.object(operations, 'validate_files', side_effect=lambda dest, asset: {}):
            self.manager.apply('test', '123')
        self.assertEqual(limits, [1000, 50, 7])
        self.assertEqual(sum(limits), operations.unpacked_bytes([recipe, *recipe['extras']]))


if __name__ == '__main__':
    unittest.main()
