"""The entry point keeps other installers away for as long as files are being changed."""
import asyncio
import sys
import threading
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

with patch.dict(sys.modules, decky=SimpleNamespace(logger=Mock())):
    from eclipse_mod import bridge


class SharedLock(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.plugin = bridge.Plugin()
        self.plugin._mods_lock = asyncio.Lock()
        self.started, self.finish = threading.Event(), threading.Event()
        self.addCleanup(self.finish.set)
        self.ended = False

    def work(self, fail=False):
        self.started.set()
        self.finish.wait(10)
        self.ended = True
        if fail:
            raise OSError("disk full")
        return "done"

    async def cancelled(self, times, fail=False):
        task = asyncio.create_task(self.plugin._change_mod(self.work, fail))
        await asyncio.to_thread(self.started.wait, 10)
        for _ in range(times):
            task.cancel()
            await asyncio.sleep(0.02)
            self.assertTrue(self.plugin._mods_lock.locked())
            self.assertFalse(task.done())
        next_one = asyncio.create_task(self.plugin._change_mod(lambda: self.ended))
        await asyncio.sleep(0.02)
        self.assertFalse(next_one.done())
        self.finish.set()
        with self.assertRaises(asyncio.CancelledError):
            await task
        self.assertTrue(await next_one)  # It only started after the thread had ended.
        self.assertFalse(self.plugin._mods_lock.locked())

    async def test_repeated_cancellation_keeps_the_lock_until_the_thread_ends(self):
        for times in (1, 2, 5):
            with self.subTest(times):
                self.setUp()
                await self.cancelled(times)

    async def test_a_failure_after_the_cancellation_is_logged(self):
        bridge.decky.logger.error.reset_mock()
        await self.cancelled(2, fail=True)
        self.assertIn("disk full", str(bridge.decky.logger.error.call_args))

    async def test_result_and_errors_are_passed_on(self):
        self.finish.set()
        self.assertEqual(await self.plugin._change_mod(self.work), "done")
        with self.assertRaisesRegex(OSError, "disk full"):
            await self.plugin._change_mod(self.work, True)
        self.assertFalse(self.plugin._mods_lock.locked())


if __name__ == "__main__":
    unittest.main()
