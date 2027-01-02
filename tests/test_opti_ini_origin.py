"""Who chose Fsr4DoNotLoadAmdxc64: only what the plugin set on its own goes away with v10."""
import tempfile
import unittest
from pathlib import Path

from opti_ini_game import EARLIER, LATEST, STABLE, backend, install
from optiscaler import installer

RESHADE = ("Plugins", "LoadReshade")
AMDXC64 = ("FSR", "Fsr4DoNotLoadAmdxc64")
NOTE = "; Decky set FSR.Fsr4DoNotLoadAmdxc64"


def change(name, value):
    return dict(section=name[0], key=name[1], value=value)


def batch(dx12, model="3", gpu="4", **extra):
    """What the Lite preset writes in one request. ``automatic=True`` is how the preset itself sends it."""
    return [change(("Upscalers", "Dx12Upscaler"), dx12), change(("FSR", "Fsr4GpuSupport"), gpu),
            change(("FSR", "Fsr4Model"), model), dict(change(AMDXC64, "true"), **extra)]


LITE = batch("ffx", automatic=True)


class IniOrigin(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.tmp = Path(tmp.name)

    def install(self, version):
        self.game = install(self.home, version)
        self.ini = self.game / installer.INI_NAME

    def replace(self, old, new):
        text = self.ini.read_bytes().decode()
        self.assertEqual(text.count(old), 1, old)
        self.ini.write_bytes(text.replace(old, new).encode())

    def lines(self, name):
        return [line for line in self.ini.read_bytes().decode().splitlines() if line.partition("=")[0].strip() == name]

    async def values(self):
        reply = await self.api.read_config(str(self.game))
        self.assertTrue(reply["ok"], reply)
        return reply["values"]

    async def save(self, *changes):
        return await self.api.write_config(str(self.game), list(changes), False)

    async def start(self, before, version=EARLIER):
        """0.9.5 with this value, then v10."""
        self.home = Path(tempfile.mkdtemp(dir=self.tmp))
        self.api = backend(self.home)
        self.install(STABLE)
        if before != "auto":
            await self.save(change(AMDXC64, before))
        self.install(version)

    def notes(self):
        return [line for line in self.ini.read_bytes().decode().splitlines() if line.startswith(NOTE)]

    def edit(self, value):
        """Another program changes the value and leaves every comment."""
        line, = self.lines(AMDXC64[1])
        self.replace("\n" + line, "\n" + line.partition("=")[0] + "=" + value)

    async def test_values_from_another_editor_are_not_taken_back(self):
        # 0.9.5 before, whether Lite is applied in v10, the edit outside, 0.9.5 afterwards.
        for before, lite, value, after in (
                ("auto", False, "false", "false"), ("auto", False, " false ", " false "), ("auto", False, "auto", "auto"),
                ("false", True, "auto", "auto"), ("false", True, "false", "false"),
                ("auto", False, "true", "auto"), ("false", True, "true", "false")):  # Same value: nobody can tell.
            for updated in (False, True):
                with self.subTest(before=before, lite=lite, value=value, updated=updated):
                    await self.start(before)
                    if lite:
                        self.assertEqual((await self.save(*LITE))["rejected"], [])
                    self.assertEqual(len(self.notes()), 1)
                    self.edit(value)
                    if updated:
                        self.install(LATEST)
                        self.assertEqual((await self.values())["FSR"][AMDXC64[1]], value.strip())
                        self.assertEqual(len(self.notes()), value == "true")
                    self.install(STABLE)
                    self.assertEqual(self.lines(AMDXC64[1])[0].partition("=")[2].strip(), after.strip())
                    self.assertEqual(self.notes(), [])

    async def test_a_second_assignment_from_another_editor_counts(self):
        """The last line wins, and the note belongs to the one below it."""
        for value in ("true", "false"):
            with self.subTest(value=value):
                await self.start("auto")
                line, = self.lines(AMDXC64[1])
                self.replace("\n" + line, "\n" + line + "\nUpscalerIndex=0\n" + AMDXC64[1] + "=" + value)
                self.install(STABLE)
                self.assertEqual((await self.values())["FSR"][AMDXC64[1]], value)
                self.assertEqual(self.notes(), [])

    async def test_an_outdated_note_does_not_claim_a_later_value(self):
        """false outside, any save or update, then true outside: the last one is the user's as well."""
        for step in ("save", "update", "same value"):
            with self.subTest(step=step):
                await self.start("auto")
                self.edit("false")
                if step == "update":
                    self.install(LATEST)
                else:
                    await self.save(change(RESHADE, "true") if step == "save" else change(AMDXC64, "false"))
                self.assertEqual(self.notes(), [])
                self.edit("true")
                self.install(STABLE)
                self.assertEqual(self.lines(AMDXC64[1]), [AMDXC64[1] + "=true"])
        # Lite after an edit outside goes back to that edit, not to what an older note says.
        await self.start("auto")
        self.edit("false")
        await self.save(*LITE)
        self.install(STABLE)
        self.assertEqual(self.lines(AMDXC64[1]), [AMDXC64[1] + "=false"])

    async def test_saving_the_values_of_lite_by_hand_is_a_choice(self):
        # Only the preset marks its value. Everything else, even the very same values, is the user's.
        for changes, lite in (
                (batch("xess"), False), (batch("ffx"), False), (batch("auto"), False), (list(reversed(batch("xess"))), False),
                (batch("xess", automatic=True), False), (batch("ffx", "2", automatic=True), False),
                (batch("ffx", automatic="true"), False), ([dict(change(AMDXC64, "true"), automatic=True)], False),
                (LITE, True), (list(reversed(LITE)), True)):
            for before in ("auto", "false", "true"):
                with self.subTest(before=before, lite=lite, changes=changes):
                    await self.start(before)
                    self.assertEqual((await self.save(*changes))["rejected"], [])
                    self.assertEqual((await self.values())["FSR"][AMDXC64[1]], "true")
                    self.install(STABLE)
                    self.assertEqual(self.lines(AMDXC64[1]), [AMDXC64[1] + "=" + (before if lite else "true")])
                    self.assertEqual(self.notes(), [])

    async def test_lite_leaves_a_value_that_was_already_on(self):
        for value in ("true", "True", "1"):
            with self.subTest(value=value):
                await self.start("auto")
                await self.save(change(AMDXC64, "false"))
                self.edit(value)
                await self.save(*LITE)
                self.install(STABLE)
                self.assertEqual(self.lines(AMDXC64[1]), [AMDXC64[1] + "=true"])

    async def test_rebuilding_a_mixed_v10_file_keeps_the_origin(self):
        for before, lite, after in (("false", True, "false"), ("auto", True, "auto"), ("true", True, "true"), ("false", False, "false")):
            with self.subTest(before=before, lite=lite):
                await self.start(before)
                if lite:
                    await self.save(*LITE)
                line, = self.lines("Fsr4Model")
                # A key of 0.9.5 that v10 no longer has: the file is written again from the release.
                self.replace("\n" + line, "\nFsr4Update=false\n" + line)
                self.install(LATEST)
                self.assertEqual(self.lines("Fsr4Update"), [])
                self.install(STABLE)
                self.assertEqual(self.lines(AMDXC64[1]), [AMDXC64[1] + "=" + after])
                self.assertEqual(self.notes(), [])

    async def test_a_value_without_a_note_is_never_changed(self):
        """v10 files of earlier plugin versions: their "true" can be the user's."""
        for value in ("true", "false", "auto"):
            with self.subTest(value=value):
                await self.start("auto")
                self.replace(self.notes()[0], ";")
                self.edit(value)
                before = self.ini.read_bytes()
                self.install(LATEST)
                self.assertEqual(self.ini.read_bytes(), before)
                self.install(STABLE)
                self.assertEqual(self.lines(AMDXC64[1]), [AMDXC64[1] + "=" + value])


if __name__ == "__main__":
    unittest.main()
