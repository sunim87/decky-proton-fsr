"""Decky entry point. All blocking I/O runs outside the RPC event loop."""
import asyncio
from pathlib import Path
import decky


from .eclipse import EclipseManager


class Plugin:
    async def eclipse_available(self):
        return not (Path(__file__).resolve().parents[2] / "Decky Eclipse" / "plugin.json").is_file()

    @property
    def eclipse_manager(self):
        root = Path(__file__).resolve().parent
        if (root.parent.parent / "Decky Eclipse" / "plugin.json").is_file():
            raise RuntimeError("독립형 Decky Eclipse가 설치되어 있습니다. 기존 설정과 백업을 유지하고 독립형 플러그인을 제거한 뒤 다시 열어 주세요.")
        if not hasattr(self, "_eclipse"):
            settings = Path(decky.DECKY_PLUGIN_SETTINGS_DIR)
            legacy = settings.parent / "Decky Eclipse"
            local = settings / "eclipse"
            if local.is_dir() and (legacy / "backups").is_dir() and (local / "backups").is_dir():
                raise RuntimeError("두 위치에 이클립스 복구 기록이 있습니다. 설치 전 기록을 확인하세요.")
            target = legacy if legacy.is_dir() and not (local / "backups").is_dir() else local
            self._eclipse = EclipseManager(root, target, Path(decky.DECKY_PLUGIN_RUNTIME_DIR) / "eclipse",
                                            getattr(decky, "DECKY_USER_HOME", None) or decky.HOME)
        return self._eclipse

    async def eclipse_catalog(self, refresh=False):
        return await asyncio.to_thread(self.eclipse_manager.catalog, refresh)

    async def eclipse_games(self):
        return await asyncio.to_thread(self.eclipse_manager.games)

    async def eclipse_download_control(self, token, action):
        manager = self.eclipse_manager
        return manager.download_control(token, action) or manager.downloads.control(token, action)

    async def eclipse_download(self, slug, appid):
        return await asyncio.to_thread(self.eclipse_manager.downloads.start, slug, appid)

    async def eclipse_status(self):
        # Progress can still be idle while the file worker starts.
        busy = self._mods_lock.locked()
        state = await asyncio.to_thread(self.eclipse_manager.downloads.status)
        return dict(state, file_busy=busy or self._mods_lock.locked())

    async def _change_mod(self, action, *args):
        # A cancelled RPC must not let another installer start during file writes.
        async with self._mods_lock:
            worker = asyncio.create_task(asyncio.to_thread(action, *args))
            try:
                return await asyncio.shield(worker)
            except asyncio.CancelledError:
                await worker
                raise

    async def eclipse_apply(self, slug, appid, launch_before=None, allow_build_mismatch=False, owner=None, expected_build=None, expected_path=None):
        return await self._change_mod(self.eclipse_manager.apply, slug, appid, launch_before, allow_build_mismatch, owner, expected_build, expected_path)

    async def eclipse_restore(self, appid, owner=None, revision=None):
        return await self._change_mod(self.eclipse_manager.restore, appid, owner, revision)

    async def eclipse_launch_task(self, appid=None):
        return await asyncio.to_thread(self.eclipse_manager.launch_task, appid)

    async def eclipse_finish_launch(self, appid, task_id, phase):
        if not isinstance(task_id, str) or not task_id or phase not in ('install_launch_pending', 'restore_launch_pending'):
            return {'ok': False, 'error': '시작 옵션 작업을 확인할 수 없습니다.'}
        return await asyncio.to_thread(self.eclipse_manager.finish_launch, appid, task_id, phase)

    async def eclipse_fail_launch(self, message):
        return self.eclipse_manager.fail_launch(message)

    async def eclipse_read_launch_options(self, appid, account_id=None):
        from .steamdata import launch_options
        if not account_id:
            return None
        return await asyncio.to_thread(launch_options, self.eclipse_manager.home, str(appid), account_id)
