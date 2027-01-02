import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from eclipse_mod import eclipse


ROOT = Path(__file__).resolve().parents[1]


class DiscoveryTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        # Match steamdata.shortcuts(), including Windows runners with 8.3 TEMP aliases.
        self.base = Path(tmp.name).resolve()
        self.home = self.base / 'home'
        self.apps = self.home / '.local/share/Steam/steamapps'
        self.apps.mkdir(parents=True)
        self.settings = self.base / 'settings'
        self.manager = self.reopen()
        self.items = json.loads((ROOT/'catalog.json').read_bytes())

    def reopen(self):
        return eclipse.EclipseManager(ROOT, self.settings, self.base / 'runtime', self.home)

    def steam(self, appid, name, build='1'):
        root = self.apps / 'common' / name
        root.mkdir(parents=True)
        (self.apps / f'appmanifest_{appid}.acf').write_text(
            f'"appid" "{appid}" "name" "{name}" "installdir" "{name}" "buildid" "{build}"',
            encoding='utf8')
        return root

    def test_fix4_running_signed_shortcut_blocks_changes(self):
        proc = self.base / "proc"
        pid = proc / "789"
        pid.mkdir(parents=True)
        (pid / "environ").write_bytes(b"SteamAppId=-123\0")
        (pid / "cmdline").write_bytes(b"wine")
        with patch.object(eclipse, "Path", return_value=proc):
            with self.assertRaisesRegex(ValueError, "게임을 완전히 종료"):
                self.manager.stopped(str(2**32-123),self.home)

    def test_running_wine_game_matches_directory_not_prefix(self):
        proc = self.base / "proc"
        pid = proc / "789"
        pid.mkdir(parents=True)
        (pid / "environ").write_bytes(b"")
        root = "/home/deck/steamapps/common/Example"
        with patch.object(eclipse, "Path", return_value=proc):
            (pid / "cmdline").write_bytes(b"wine\0/home/deck/steamapps/common/Example Demo/Game.exe\0")
            self.manager.stopped("123", root)
            for path in [root + "/Game.exe", "Z:" + root.replace("/", "\\") + "\\Game.exe", root + "\0Game.exe"]:
                (pid / "cmdline").write_bytes(b"wine\0" + path.encode() + b"\0")
                with self.assertRaisesRegex(ValueError, "게임을 완전히 종료"):
                    self.manager.stopped("123", root)

    def test_wine_game_is_detected_even_when_process_environment_denied(self):
        proc = self.base / "proc"
        pid = proc / "789"
        pid.mkdir(parents=True)
        (pid / "cmdline").write_bytes(b"wine\0/home/deck/Example/Game.exe\0")
        read = Path.read_bytes
        def restricted(path):
            if path.name == "environ":
                raise PermissionError("environment unreadable")
            return read(path)
        with patch.object(eclipse, "Path", return_value=proc), patch.object(Path, "read_bytes", restricted):
            with self.assertRaisesRegex(ValueError, "게임을 완전히 종료"):
                self.manager.stopped("123", "/home/deck/Example")
            self.manager.stopped("123", "/home/deck/Other")

    def test_only_root_steam_fields_select_game_and_build(self):
        self.steam("42", "True Game", "101")
        (self.apps / "common/Other Game").mkdir()
        manifest = self.apps / "appmanifest_42.acf"
        manifest.write_text('"AppState" { ' + manifest.read_text() +
                            ' "UserConfig" { "buildid" "777" "installdir" "Other Game" } }')
        game = self.manager.steam_games(self.home)["42"]
        self.assertEqual(game["build"], "101")
        self.assertEqual(Path(game["path"]).name, "True Game")
        manifest.write_text(manifest.read_text()[:-1])
        self.assertNotIn("42", self.manager.steam_games(self.home))

    def duplicates(self, *owners, connected=True, damaged=False):
        """Two copies of one game. ``owners`` are the libraries Steam names for it."""
        appid, name = '1091500', 'Cyberpunk 2077'
        inner, card = self.steam(appid, name, '27201887'), self.base / 'z-SD Card'
        outer = card / 'steamapps/common' / name
        if connected:
            outer.mkdir(parents=True)
            (card / 'steamapps/appmanifest_1091500.acf').write_text(
                (self.apps / 'appmanifest_1091500.acf').read_text(encoding='utf8'), encoding='utf8')
        rows = ''.join('"%d" { "path" "%s" "apps" { %s } }' % (
            i, path.as_posix(), '"1091500" "999"' if label in owners else '"7" "1"')
            for i, (label, path) in enumerate([('inner', self.apps.parent), ('card', card)]))
        (self.apps / 'libraryfolders.vdf').write_text(
            '"libraryfolders" { ' + rows + ('' if damaged else ' }'), encoding='utf8')
        return inner, outer

    def test_the_copy_steam_uses_is_the_only_target(self):
        for owner in ('inner', 'card'):
            with self.subTest(owner=owner):
                inner, outer = self.duplicates(owner)
                game = self.manager.game('1091500')
                self.assertEqual(game['path'], str(inner if owner == 'inner' else outer))
                self.assertTrue(game['can_install'])
                self.assertNotIn('copies', game)
            self.doCleanups()
            self.setUp()

    def test_an_unclear_copy_is_never_a_target(self):
        for options in (dict(owners=['inner', 'card']), dict(owners=[]), dict(owners=['card'], connected=False),
                        dict(owners=['inner'], damaged=True)):
            with self.subTest(**options):
                self.duplicates(*options.pop('owners'), **options)
                shortcut = dict(appid='1091500', name='Cyberpunk 2077', source='shortcut', build='', path=str(self.base))
                with patch('eclipse_mod.steamdata.shortcuts', return_value=[shortcut]):
                    game = self.manager.game('1091500', owner=15)
                self.assertEqual(game['source'], 'steam')
                self.assertFalse(game['can_install'])
                self.assertIn('하나로 정할 수 없습니다', game['blocked_reason'])
                with patch.object(self.manager, 'download') as download:
                    self.assertFalse(self.manager.apply(game['mod_slug'], '1091500', None, True)['ok'])
                    download.assert_not_called()
            self.doCleanups()
            self.setUp()

    def test_an_installed_copy_stays_restorable_when_the_choice_becomes_unclear(self):
        for name in ('inner', 'card'):
            with self.subTest(copy=name):
                inner, outer = self.duplicates('inner', 'card')
                root = str(inner if name == 'inner' else outer)
                journal = self.manager.journal('1091500')
                journal.parent.mkdir(parents=True)
                journal.write_text(json.dumps(dict(appid='1091500', root=root, slug='')), encoding='utf8')
                game = self.manager.game('1091500')
                self.assertTrue(game['installed'])
                self.assertEqual(game['path'], root)
                self.assertFalse(game['can_install'])
            self.doCleanups()
            self.setUp()

    def test_one_copy_needs_no_assignment(self):
        self.duplicates(connected=False)
        self.assertTrue(self.manager.game('1091500')['can_install'])

    def shortcut(self, exe, start):
        import struct
        def text(key, value):
            return b'\x01' + key + b'\0' + str(value).encode() + b'\0'
        file = self.apps.parent / 'userdata/15/config/shortcuts.vdf'
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_bytes(b'\x00shortcuts\0\x000\0\x02appid\0' + struct.pack('<I', 3012345678)
                         + text(b'AppName', 'Alan Wake 2') + text(b'Exe', exe) + text(b'StartDir', start)
                         + b'\x08\x08\x08')
        return self.manager.game('3012345678', owner=15)

    def test_shortcut_paths_with_spaces_lead_to_the_game_folder(self):
        folder, start = self.base / 'Games/Alan Wake 2', self.base / 'Launchers'
        folder.mkdir(parents=True)
        start.mkdir()
        exe = folder / 'AlanWake2.exe'
        exe.write_bytes(b'MZ')
        launcher = start / 'my launcher'
        launcher.write_bytes(b'#!')
        for command, wanted in ((f'"{exe}"', folder), (exe, folder), (f'{exe} -fullscreen', folder),
                                (f'"{launcher}" "{exe}"', start), (f'{launcher} run {exe}', start)):
            with self.subTest(command=str(command)):
                game = self.shortcut(command, start)
                self.assertEqual(game['path'], str(wanted))
                self.assertTrue(game['can_install'])
                self.assertNotIn('exe_problem', game)

    def test_a_broken_or_unconfirmed_shortcut_path_is_not_a_target(self):
        folder, start = self.base / 'Games/Alan Wake 2', self.base / 'Launchers'
        folder.mkdir(parents=True)
        start.mkdir()
        exe, unrelated = folder / 'AlanWake2.exe', folder.parent / 'Alan'
        again, gone = '다시 지정한 뒤', '실행 파일이 없습니다'
        for present in (True, False):
            for other in (True, False):
                exe.write_bytes(b'MZ') if present else exe.unlink(missing_ok=True)
                unrelated.write_bytes(b'old') if other else unrelated.unlink(missing_ok=True)
                cases = [(f'"{exe}', again), (f'"{exe} -dx12', again), (f'""{exe}""', again),
                         (f'"{exe} -name "my game"', again)]
                if not present:
                    cases += [(f'{exe}"', again), (str(exe), gone), (f'{exe} -dx12', gone), (f'"{exe}"', gone),
                              (str(exe).replace('AlanWake2', 'Alan - Wake'), gone)]
                for command, reason in cases:
                    with self.subTest(command=command, present=present, other=other):
                        game = self.shortcut(command, start)
                        self.assertFalse(game['can_install'])
                        self.assertIn(reason, game['blocked_reason'])
                        self.assertNotIn('exe_problem', game)
        # Guidance is still shown when the working directory is unusable.
        game = self.shortcut(f'"{exe}', self.base / 'nowhere')
        self.assertEqual(game['path'], str(folder))
        self.assertIn(again, game['blocked_reason'])

    def refused(self, command, start, reason):
        """The list, the download and the installation itself all refuse this shortcut."""
        game = self.shortcut(command, start)
        self.assertFalse(game['can_install'])
        self.assertIn(reason, game['blocked_reason'])
        before = sorted(self.base.rglob('*'))
        with patch.object(self.manager, 'download') as download, patch.object(self.manager, 'stopped'):
            reply = self.manager.apply('alan-wake-2', '3012345678', None, True, owner=15)
            self.assertFalse(reply['ok'])
            self.assertIn(reason, reply['error'])
            download.assert_not_called()
        self.assertFalse(self.manager.downloads.start('alan-wake-2', '3012345678', owner=15)['ok'])
        self.assertEqual([p for p in sorted(self.base.rglob('*')) if p not in before and self.settings not in p.parents
                          and self.base / 'runtime' not in (p, *p.parents) and p != self.settings], [])
        return game

    def test_an_empty_shortcut_target_is_refused(self):
        start = self.base / 'Launchers'
        start.mkdir()
        for command in ('', '   ', '""', '" "', '"" -dx12'):
            with self.subTest(command=command):
                self.assertEqual(self.refused(command, start, '다시 지정한 뒤')['path'], str(start))

    def test_a_quote_closed_inside_the_path_is_refused(self):
        folder, start = self.base / 'Games/Alan Wake 2', self.base / 'Launchers'
        folder.mkdir(parents=True)
        start.mkdir()
        games, exe = folder.parent, folder / 'AlanWake2.exe'
        for present in (True, False):
            exe.write_bytes(b'MZ') if present else exe.unlink()
            for other in (False, True):
                (games / 'Alan').write_bytes(b'old') if other else (games / 'Alan').unlink(missing_ok=True)
                for command in (f'"{games / "Alan"}" Wake 2/AlanWake2.exe', f'"{games / "Alan"}" Wake 2/AlanWake2.exe -dx12',
                                f'"{games / "Alan Wake"}" 2/AlanWake2.exe', f'"{games / "Alan"}" "Wake 2/AlanWake2.exe"',
                                f'"{games / "Al"}"an Wake 2/AlanWake2.exe', f'"{folder / "AlanWake2"}".exe'):
                    with self.subTest(command=command, present=present, other=other):
                        self.refused(command, start, '다시 지정한 뒤')

    def test_a_missing_launcher_is_refused(self):
        start = self.base / 'Launchers'
        start.mkdir()
        gone = start / 'MissingLauncher'
        for command in (f'"{gone}"', f'"{gone}" run game', str(gone), f'{gone} run game', f'"{start}"'):
            with self.subTest(command=command):
                self.refused(command, start, '실행 파일이 없습니다')

    def test_intact_shortcuts_keep_their_target(self):
        folder, start = self.base / 'Games/Alan Wake 2', self.base / 'Launchers'
        folder.mkdir(parents=True)
        start.mkdir()
        exe, launcher = folder / 'AlanWake2.exe', start / 'my launcher'
        exe.write_bytes(b'MZ')
        launcher.write_bytes(b'#!')
        for command, wanted in ((f'"{exe}"', folder), (f'"{exe}" -dx12 -name "my game"', folder), (str(exe), folder),
                                (f'{exe} -dx12', folder), (f'"{launcher}"', start), (f'"{launcher}" "{exe}"', start),
                                (f'"{launcher}" run Game.exe', start), (f'"{launcher}" my/Game.exe', start),
                                ('flatpak run com.example.Game', start), ('"flatpak" run com.example.Game', start)):
            with self.subTest(command=command):
                game = self.shortcut(command, start)
                self.assertEqual((game['path'], game['can_install'], game['blocked_reason']), (str(wanted), True, None))

    def test_launcher_arguments_do_not_look_like_a_missing_game(self):
        start = self.base / 'Launchers'
        (start / 'my game').mkdir(parents=True)
        (start / 'my game/Game.exe').write_bytes(b'MZ')
        launcher = start / 'my launcher'
        launcher.write_bytes(b'#!')
        for arguments in ('', ' run com.example.Game', ' --exe Game.exe', ' run app/com.example/x86_64/stable',
                          ' lutris:rungameid/12', ' heroic://launch/Game.exe', r' C:\Games\Game.exe', ' /opt/gone/Game.exe',
                          ' my game/Game.exe', ' run my game/Game.exe -dx12', ' "Game.exe"', ' PREFIX=/opt/pfx Game.exe'):
            for command in (f'{launcher}{arguments}', f'"{launcher}"{arguments}'):
                with self.subTest(command=command):
                    game = self.shortcut(command, start)
                    self.assertEqual(game['path'], str(start))
                    self.assertTrue(game['can_install'])
        game = self.shortcut('flatpak run com.example.Game', start)
        self.assertTrue(game['can_install'])

    def test_a_mod_put_in_the_launcher_folder_earlier_can_still_be_restored(self):
        start = self.base / 'Launchers'
        start.mkdir()
        exe = self.base / 'Games/Alan Wake 2/AlanWake2.exe'
        exe.parent.mkdir(parents=True)
        (self.base / 'Games/Alan').write_bytes(b'old')
        journal = self.manager.journal('3012345678')
        journal.parent.mkdir(parents=True)
        journal.write_text(json.dumps(dict(appid='3012345678', root=str(start), shortcut_root=str(start),
                                           slug='', launch_owner=15)), encoding='utf8')
        for command in (f'"{exe}', str(exe), '', f'"{self.base / "Games/Alan"}" Wake 2/AlanWake2.exe',
                        f'"{start / "gone"}"'):
            game = self.shortcut(command, start)
            self.assertEqual((game['installed'], game['path'], game['can_install']), (True, str(start), False))

    def test_a_shortcut_without_its_executable_is_not_a_target(self):
        folder, start = self.base / 'Games/Alan Wake 2', self.base / 'Launchers'
        folder.mkdir(parents=True)
        start.mkdir()
        for command in (f'"{folder / "AlanWake2.exe"}"', folder / 'AlanWake2.exe'):
            game = self.shortcut(command, start)
            self.assertEqual(game['path'], str(folder))
            self.assertFalse(game['can_install'])
            self.assertIn('실행 파일이 없습니다', game['blocked_reason'])
        folder.rmdir()
        self.assertIsNone(self.shortcut(command, start))

    def test_steam_id_must_match_and_shortcut_only_cannot_claim_steam_app(self):
        self.steam('99', 'Dying Light The Beast', '20432820')
        self.steam('98', 'Alan Wake 2')
        for game in self.manager.games():
            self.assertFalse(game['can_install'])
        self.assertIsNone(self.manager.game('99', 'dying-light-the-beast'))
        with patch.object(self.manager, 'download') as download:
            self.assertFalse(self.manager.apply('dying-light-the-beast', '99', None, True)['ok'])
            download.assert_not_called()

    def test_unavailable_download_is_pending_not_installable(self):
        self.steam('555', 'Dragon Age The Veilguard')
        # A future release may add a URL. Simulate the pre-release catalog here.
        item = dict(slug='dragon-age-the-veilguard', title='Dragon Age: The Veilguard', modFileUrl=None)
        with patch.object(self.manager, 'catalog', return_value={'items': [dict(item, supported=False)]}):
            game = self.manager.game('555')
        self.assertTrue(game['verification_pending'])
        self.assertEqual(game['pending_reason'], 'link')
        self.assertFalse(game['can_install'])

    def test_pending_release_without_a_version_has_a_localizable_notice(self):
        self.steam("1285190", "Borderlands 4", "26007962")
        items = self.manager.catalog()["items"]
        release = next(x for x in items if x["slug"] == "borderlands-4")
        for version in (None, "  ", " 1.12 "):
            with self.subTest(version=version):
                pending = dict(release, slug="unreviewed-variant", appid=None, supported=False,
                               gameVersionEn=version)
                with patch.object(self.manager, "catalog", return_value={"items": [release, pending]}):
                    game = self.manager.game("1285190")
                expected = "새 배포본 1.12 · 설치 규칙 대기" if version and version.strip() else "새 배포본 · 설치 규칙 대기"
                self.assertIn(expected, game["notes"])
                self.assertEqual(game["mod_slug"], "borderlands-4")
                pending["modFileUrl"] = None
                with patch.object(self.manager, "catalog", return_value={"items": [release, pending]}):
                    game = self.manager.game("1285190")
                self.assertIn(expected.replace("설치 규칙", "다운로드 링크"), game["notes"])

    def test_changed_release_distinguishes_link_and_rule_waits_without_old_file_details(self):
        self.steam("1285190", "Borderlands 4", "26007962")
        release = next(x for x in self.manager.catalog()["items"] if x["slug"] == "borderlands-4")
        for url, why in ((None, 'link'), ('  ', 'link'), ('https://example.invalid/new', 'rules')):
            pending = dict(release, supported=False, modFileUrl=url, gameVersionEn="Updated edition")
            with patch.object(self.manager, 'catalog', return_value={'items':[pending]}):
                game = self.manager.game("1285190")
            self.assertEqual(game["pending_reason"], why)
            self.assertEqual(game["mod_version"], "Updated edition")
            self.assertTrue(game["verification_pending"])
            self.assertFalse(game["can_install"] or game["download_size"] or game["launch_required"])
        self.assertIsNone(self.manager.game("1285190")["pending_reason"])

    def test_malformed_library_item_journal_and_cache_are_isolated(self):
        self.steam('2358720', 'Game A', '21393610')
        self.steam('123', 'Game B')
        (self.apps/'appmanifest_456.acf').write_bytes(b'\xff')
        (self.apps/'appmanifest_789.acf').write_text(
            '"appid" "789" "installdir" "../bad" "name" "Broken" "buildid" "123"')
        bad = self.manager.journal('123')
        bad.parent.mkdir(parents=True)
        bad.write_bytes(b'{')
        with patch.object(eclipse, 'fetch_json', side_effect=[self.manager.recipes, self.items]):
            self.assertIsNone(self.manager.catalog(True)['error'])
        (self.settings/'proton-fsr-catalog-v2.json').write_bytes(b'[{}]')
        manager = self.reopen()
        self.assertTrue(manager.catalog()['needs_refresh'])
        self.assertTrue(manager.game('2358720')['can_install'])
        self.assertTrue(manager.game('123')['blocked_reason'])
        self.assertEqual(len(manager.games()), 2)
        self.assertEqual(bad.read_bytes(), b'{')

    def test_split_and_truncated_nextjs_data(self):
        item = dict(id=1, slug='one', title='One', status='published', modFileUrl=None)
        text = '1:' + json.dumps([item, dict(item, id=2, slug='two', title='Two')])
        def push(s):
            return '<script>self.__next_f.push(' + json.dumps([1, s]) + ')</script>'
        cut = text.rindex('modFileUrl') + 4
        self.assertEqual(len(eclipse.parse_catalog(push(text[:cut]) + push(text[cut:]))), 2)
        with self.assertRaises(ValueError):
            eclipse.parse_catalog(push(text[:cut]))
        with self.assertRaises(ValueError):
            eclipse.parse_catalog(push(text) + '<script>self.__next_f.push(')

    def test_integrated_source_and_independent_cache(self):
        marker = self.settings/'refresh-version.json'
        eclipse.save(marker, "0.2.8")
        old = self.settings/'recipes-v1.json'
        eclipse.save(old, {"legacy": True})
        manager = self.reopen()
        self.assertTrue(manager.catalog()["needs_refresh"])
        with patch.object(eclipse, 'fetch_json', side_effect=[manager.recipes, self.items]) as fetch:
            self.assertIsNone(manager.catalog(True)["error"])
        self.assertEqual(fetch.call_args_list[0].args[0],
            "https://raw.githubusercontent.com/sunim87/decky-proton-fsr/main/eclipse_mod/recipes.json")
        self.assertEqual(fetch.call_args_list[1].args[0], "https://steamdeckbase.org/optimization")
        self.assertEqual(json.loads(old.read_bytes()), {"legacy": True})
        self.assertEqual(json.loads(marker.read_bytes()), "0.2.8")
        self.assertFalse(self.reopen().catalog()["needs_refresh"])

    def test_initial_refresh_keeps_local_holds_and_anchor_checks_on_old_feed(self):
        self.steam('1222680', 'Need For Speed Heat')
        self.steam('3008130', 'Dying Light The Beast', '20432820')
        self.assertTrue(self.manager.catalog()['needs_refresh'])
        stale = dict(self.manager.recipes)
        stale['dying-light-the-beast'] = dict(stale['dying-light-the-beast'], anchor_dirs=[], anchors=[])
        stale['need-for-speed-heat'] = dict(stale['dying-light-the-beast'], appid='1222680',
                                            sha256=eclipse.BLOCKED_HASH)
        with patch.object(eclipse, 'fetch_json', side_effect=[stale, self.items]):
            self.assertFalse(self.manager.catalog(True)['needs_refresh'])
        eclipse.save(self.manager.recipe_cache, stale)
        manager = self.reopen()
        self.assertFalse(manager.catalog()['needs_refresh'])
        self.assertNotIn('need-for-speed-heat', manager.recipes)
        self.assertTrue(manager.game('1222680')['blocked_reason'])
        with patch.object(manager, 'download') as download:
            self.assertFalse(manager.apply('need-for-speed-heat', '1222680', '', True)['ok'])
            self.assertFalse(manager.apply('dying-light-the-beast', '3008130')['ok'])
            download.assert_not_called()

    def test_steam_and_shortcut_variants_include_previous_release(self):
        self.steam('1091500', 'Cyberpunk 2077', '27201887')
        other = self.base / 'shortcut'
        other.mkdir()
        shortcut = dict(appid='4000000000', name='Cyberpunk 2077', source='shortcut', build='', path=str(other))
        with patch('eclipse_mod.steamdata.shortcuts', return_value=[shortcut]):
            for appid in ('1091500', '4000000000'):
                game = self.manager.game(appid, owner=12)
                self.assertEqual(game['mod_slug'], 'cyberpunk-2077-2')
                self.assertEqual({v['mod_slug'] for v in game['variants']}, {'cyberpunk-2077', 'cyberpunk-2077-2'})
                self.assertTrue(self.manager.game(appid, 'cyberpunk-2077', 12)['can_install'])
                self.assertIsNone(self.manager.game(appid, 'black-myth-wukong', 12))

    def test_unchanged_shortcut_restores_without_catalog_or_recipe(self):
        root = self.home / 'Games' / 'Silent Hill 2'
        recipe = self.manager.recipes['silent-hill-2']
        for sub in recipe['anchor_dirs']:
            (root / sub).mkdir(parents=True, exist_ok=True)
        exe = root / recipe['anchors'][0]
        exe.parent.mkdir(parents=True, exist_ok=True)
        exe.write_bytes(b'original')
        appid = '4000000000'
        shortcut = dict(appid=appid, name='Silent Hill 2', source='shortcut', build='', path=str(exe.parent))
        def extract(archive, dest):
            for rel in self.manager.extraction_files:
                path = dest / rel
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(b'mod')
        self.manager.download = lambda asset, target: target.write_bytes(b'test')
        self.manager.extractor = lambda: 'fixture'
        self.manager.extract = extract
        with patch('eclipse_mod.steamdata.shortcuts', return_value=[shortcut]):
            self.assertEqual(Path(self.manager.game(appid, owner=12)['path']), root)
            result = self.manager.apply('silent-hill-2', appid, owner=12)
            self.assertTrue(result['ok'], result)
            self.manager.recipes.clear()
            with patch.object(self.manager, 'catalog', return_value={'items': []}):
                result = self.manager.restore(appid, owner=12)
            self.assertTrue(result['ok'], result)
            self.assertEqual(exe.read_bytes(), b'original')
