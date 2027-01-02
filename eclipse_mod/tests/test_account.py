import hashlib
import json
import struct
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from eclipse_mod import eclipse, operations
from eclipse_mod.steamdata import launch_options, shortcuts


class LaunchAccountTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.home = Path(temp.name)
        self.config = self.home/'.local/share/Steam/userdata/12/config/localconfig.vdf'
        self.config.parent.mkdir(parents=True)
        self.data = '"UserLocalConfigStore" { "Software" { "Valve" { "Steam" { "apps" { "123" { "LaunchOptions" "OPT %command%" } } } } } }'
        self.config.write_text(self.data, encoding='utf8')

    def test_account_selection_requires_specific_active_user(self):
        other = self.config.parents[2]/'99/config/localconfig.vdf'
        other.parent.mkdir(parents=True)
        other.write_text(self.data.replace('"123"', '"456"'), encoding='utf8')
        self.assertEqual(launch_options(self.home,'123','12'), 'OPT %command%')
        for account in ['99', '0', None, '../12', '4294967296']:
            self.assertIsNone(launch_options(self.home,'123',account))

    def test_vdf_comments_do_not_hide_options_or_modify_quoted_urls(self):
        option = 'OPT %command% https://example.invalid/path'
        data = self.data.replace('OPT %command%', option).replace('"LaunchOptions"', '"LaunchOptions" // comment\n')
        self.config.write_text('// header\n' + data + '\n// footer', encoding='utf8')
        self.assertEqual(launch_options(self.home, '123', '12'), option)

    def test_broken_shortcut_does_not_hide_a_second_games_options(self):
        self.config.with_name('shortcuts.vdf').touch()
        shortcuts = {'0': {'exe': 5}, '1': {'appid': 4000000000, 'appname': 'Test', 'exe': '"'+str(self.home/'game.exe')+'"',
                                            'launchoptions': 'ENV=1 %command%'}}
        with patch('eclipse_mod.steamdata.binary_vdf', return_value={'shortcuts': shortcuts}):
            self.assertEqual(launch_options(self.home, '4000000000', '12'), 'ENV=1 %command%')

    def test_disappearing_other_account_does_not_hide_installed_shortcuts(self):
        valid = self.config.with_name('shortcuts.vdf')
        valid.touch()
        other = self.config.parents[2]/'99/config/shortcuts.vdf'
        game = {'appid': 4000000000, 'appname': 'Example', 'exe': '"'+str(self.home/'game.exe')+'"'}
        with patch.object(Path, 'glob', return_value=[valid, other]), patch('eclipse_mod.steamdata.binary_vdf',
                return_value={'shortcuts': {'0': game}}):
            self.assertEqual([g['appid'] for g in shortcuts(self.home)], ['4000000000'])

    def test_failed_read_and_incomplete_parse_do_not_imply_empty_options(self):
        with patch.object(Path,'read_text',side_effect=OSError):
            self.assertIsNone(launch_options(self.home,'123','12'))
        self.config.write_text(self.data[:-2], encoding='utf8')
        self.assertIsNone(launch_options(self.home,'123','12'))
        self.config.write_text(self.data.replace('OPT %command%', ''), encoding='utf8')
        self.assertEqual(launch_options(self.home,'123','12'), '')


class ShortcutOwnerTests(unittest.TestCase):
    appid = '4000000000'

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.home = Path(temp.name).resolve()
        self.manager = eclipse.EclipseManager(self.home, self.home/'settings', self.home/'runtime', self.home)
        self.pool = self.manager.downloads
        self.manager.catalog = lambda: dict(items=[dict(slug='demo', title='Example', supported=True,
                                                       modFileUrl='https://example.invalid/game')])
        self.key = hashlib.sha256(b'archive').hexdigest()
        self.ready = self.manager.runtime/(self.key+'.ready')
        self.manager.recipes = {'demo': dict(appid='123', size=7, sha256=self.key, version='1', files=['file'])}
        self.root = self.shortcut(12)
        self.other = self.shortcut(99)

    def executable(self, root):
        file = root/'game.exe'
        file.touch()
        return file

    def shortcut(self, owner, root=None):
        root = root or self.home/str(owner)/'Example'
        root.mkdir(parents=True, exist_ok=True)
        file = self.home/'.local/share/Steam/userdata'/str(owner)/'config/shortcuts.vdf'
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_bytes(b'\x00shortcuts\x00\x000\x00\x02appid\x00'+struct.pack('<I', int(self.appid))+
                         b'\x01AppName\x00Player '+str(owner).encode()+b'\x00\x01exe\x00"'+
                         str(self.executable(root)).encode()+b'"\x00\x01LaunchOptions\x00private\x00\x08\x08\x08')
        return root

    def test_only_own_shortcuts_are_listed_and_estimated(self):
        m = self.manager
        for invalid in (None, 0, -1, 20, True, 12.0, '12', '../12', 4294967296):
            self.assertEqual(m.games(invalid), [])
            self.assertIsNone(m.game(self.appid, owner=invalid))
        for owner, root in ((12, self.root), (99, self.other), (12, self.root)):
            game, = m.games(owner)
            self.assertEqual((game['name'], game['path']), ('Player '+str(owner), str(root)))
            self.assertNotIn('private', json.dumps(game))
            self.assertIsNotNone(operations.estimate_space(m, 'demo', self.appid, '', str(root), owner))
        self.assertIsNone(operations.estimate_space(m, 'demo', self.appid, '', str(self.root), 99))
        self.assertFalse(m.apply('demo', self.appid, owner=99, expected_path=str(self.root))['ok'])

    def test_same_id_and_even_same_folder_cannot_steal_another_accounts_journal(self):
        m = self.manager
        journal = m.journal(self.appid)
        state = dict(appid=self.appid, slug='demo', root=str(self.root), shortcut_root=str(self.root),
                     phase='restore_launch_pending', launch_owner=12, task_id='id',
                     launch_before='old', launch_after='new', entries=[])
        eclipse.save(journal, state)
        self.assertEqual(m.launch_task(self.appid, 12)['options'], 'old')
        for path in (self.other, self.root):
            self.shortcut(99, path)
            game = m.game(self.appid, owner=99)
            self.assertEqual(game['path'], str(path))
            self.assertFalse(game['installed'] or game['launch_pending'] or game['can_install'])
            self.assertFalse(m.pending_launch_games(99))
            self.assertIsNone(m.launch_task(self.appid, 99))
            self.assertFalse(m.restore(self.appid, 99)['ok'])
            with self.assertRaises(ValueError):
                m.finish_launch(self.appid, 'id', state['phase'], 99)
            self.assertEqual(json.loads(journal.read_bytes()), state)
        self.shortcut(12, self.other)
        self.assertFalse(m.game(self.appid, owner=12)['installed'])
        self.assertFalse(m.restore(self.appid, 12)['ok'])
        with self.assertRaises(ValueError):
            m.launch_task(self.appid, 12)
        with self.assertRaises(ValueError):
            m.finish_launch(self.appid, 'id', state['phase'], 12)
        self.assertEqual(json.loads(journal.read_bytes()), state)
        self.shortcut(12)
        self.assertTrue(m.finish_launch(self.appid, 'id', state['phase'], 12)['ok'])
        self.assertFalse(journal.exists())

    def test_legacy_shortcut_needs_the_recorded_folder(self):
        m = self.manager
        state = dict(appid=self.appid, slug='demo', root=str(self.root), phase='install_launch_pending',
                     launch_before='old', launch_after='new')
        eclipse.save(m.journal(self.appid), state)
        self.assertEqual(m.launch_task(self.appid, 12)['options'], 'new')
        self.assertFalse(m.game(self.appid, owner=99)['installed'])
        with self.assertRaises(ValueError):
            m.launch_task(self.appid, 99)
        (self.root/"game.exe").unlink()
        self.root.rmdir()
        self.assertTrue(m.pending_launch_games(12))
        with self.assertRaises(ValueError):
            m.launch_task(self.appid, 12)

    def test_shared_shortcut_archive_remains_protected_across_accounts(self):
        p = self.pool
        self.ready.write_bytes(b'archive')
        p.remember_label(self.ready, self.manager.game(self.appid, owner=12), self.manager.recipes['demo'])
        self.assertEqual(p._label(self.ready)['name'], 'Example')
        self.assertFalse(p.old_downloads()['items'])
        for owner in (12, 99):
            info = p.download_files('demo', self.appid, owner)
            self.assertEqual((info['count'], info['shared']), (0, 7))
            self.assertFalse(p.delete_download('demo', self.appid, info['revision'], owner)['ok'])
        self.assertIsNone(p.download_files('demo', self.appid, 0))
        (self.other/"game.exe").unlink()
        self.other.rmdir()
        info = p.download_files('demo', self.appid, 12)
        self.assertEqual(info['count'], 1)
        self.assertFalse(p.old_downloads()['items'])
        self.shortcut(99)
        self.assertFalse(p.delete_download('demo', self.appid, info['revision'], 12)['ok'])
        (self.root/"game.exe").unlink()
        self.root.rmdir()
        self.assertFalse(p.delete_download('demo', self.appid, info['revision'], 99)['ok'])
        self.assertEqual(self.ready.read_bytes(), b'archive')

    def test_current_profile_read_failure_keeps_archive_shared_with_steam_game(self):
        self.ready.write_bytes(b'archive')
        (self.other/"game.exe").unlink()
        self.other.rmdir()
        file = self.home/'.local/share/Steam/userdata/12/config/shortcuts.vdf'
        game = dict(name='Example', appid='123', source='steam', path=str(self.home), build='')
        with patch.object(self.manager, 'steam_games', side_effect=lambda *_: {'123': game.copy()}):
            file.unlink()
            ticket = self.pool.download_files('demo', '123', 12)['revision']
            self.shortcut(12)
            self.assertEqual(self.pool.download_files('demo', '123', 12)['shared'], 7)
            file.write_bytes(b'')
            self.assertEqual(self.manager.games(12)[0]['appid'], '123')
            self.assertIsNone(self.pool.download_files('demo', '123', 12))
            self.assertFalse(self.pool.delete_download('demo', '123', ticket, 12)['ok'])
            self.assertEqual(self.ready.read_bytes(), b'archive')

    def test_legacy_shared_path_cannot_reveal_launch_commands_but_file_only_restore_works(self):
        m = self.manager
        self.shortcut(99, self.root)
        state = dict(appid=self.appid, slug='demo', root=str(self.root), entries=[])
        journal = m.journal(self.appid)
        eclipse.save(journal, dict(state, phase='install_launch_pending', task_id='id',
                                   launch_before='old', launch_after='new'))
        original = journal.read_bytes()
        for owner in (12, 99):
            with self.assertRaises(ValueError):
                m.launch_task(self.appid, owner)
            with self.assertRaises(ValueError):
                m.finish_launch(self.appid, 'id', 'install_launch_pending', owner)
            self.assertFalse(m.restore(self.appid, owner)['ok'])
            self.assertEqual(journal.read_bytes(), original)
        eclipse.save(journal, dict(state, phase='installed'))
        self.assertTrue(m.restore(self.appid, 12)['ok'])
        self.assertFalse(journal.exists())

    def test_unreadable_profile_cannot_release_a_shared_archive_or_legacy_command(self):
        m, p = self.manager, self.pool
        self.ready.write_bytes(b'archive')
        (self.other/"game.exe").unlink()
        self.other.rmdir()
        revision = p.download_files('demo', self.appid, 12)['revision']
        self.shortcut(99, self.root)
        file = self.home/'.local/share/Steam/userdata/99/config/shortcuts.vdf'
        state = dict(appid=self.appid, slug='demo', root=str(self.root), entries=[],
                     phase='install_launch_pending', task_id='id', launch_before='old', launch_after='new')
        journal = m.journal(self.appid)
        eclipse.save(journal, state)
        for damaged in (b'', b'\x00shortcuts\x00\x000\x00\x02appid\x00'):
            file.write_bytes(damaged)
            self.assertEqual(m.game(self.appid, owner=12)['name'], 'Player 12')
            with self.assertRaises(ValueError):
                m.launch_task(self.appid, 12)
            self.assertFalse(p.delete_download('demo', self.appid, revision, 12)['ok'])
            self.assertFalse(p.old_downloads()['items'])
            self.assertEqual(self.ready.read_bytes(), b'archive')
            self.assertEqual(json.loads(journal.read_bytes()), state)
        read = Path.read_bytes
        def deny_other(path):
            if path == file:
                raise PermissionError()
            return read(path)
        with patch.object(Path, 'read_bytes', deny_other):
            with self.assertRaises(ValueError):
                m.launch_task(self.appid, 12)
            self.assertIsNone(p.download_files('demo', self.appid, 12))
            self.assertFalse(p.old_downloads()['items'])
        file.write_bytes(b'\x00shortcuts\x00\x08\x08')
        self.assertEqual(m.launch_task(self.appid, 12)['options'], 'new')
        self.assertEqual(p.download_files('demo', self.appid, 12)['count'], 1)

    def test_background_jobs_resume_only_with_their_original_owner(self):
        p = self.pool
        m = self.manager
        marker = m.runtime/('job-'+self.key+'.json')
        record = dict(hash=self.key, slug='demo', appid=self.appid)
        with patch('threading.Thread.start') as start:
            for owner in (None, 0, 20, '12', True):
                eclipse.save(marker, dict(record, owner=owner))
                p.resume()
                start.assert_not_called()
            eclipse.save(marker, dict(record, owner=12))
            p.resume()
            start.assert_called_once()
            self.assertFalse(p.start('demo', self.appid, owner=99)['ok'])
            self.assertEqual(json.loads(marker.read_bytes())['owner'], 12)
        worker = p.jobs[self.appid]['worker']
        with patch.object(worker, 'download_control', return_value=True) as control:
            self.assertFalse(p.control('x', 'pause', 99))
            control.assert_not_called()
            self.assertTrue(p.control('x', 'pause', 12))
        self.assertEqual(len(p.status(owner=12)['jobs']), 1)
        self.assertEqual(p.transfer_count(12)['count'], 1)
        m.update('launch', 'private', 99, self.appid, 12)
        for other in (0, 99):
            self.assertFalse(p.transfer_count(other)['active'])
            status = p.status(owner=other)
            self.assertFalse(status['jobs'])
            self.assertEqual(status['phase'], 'idle')
            self.assertIsNone(status['appid'])
            m.fail_launch('stale', other)
            self.assertEqual(m.progress['phase'], 'launch')
