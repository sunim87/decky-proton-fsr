"""LoadReshade/LoadReShade, the Custom tab and INI names in any spelling."""
import json
import tempfile
import unittest
from pathlib import Path

from opti_ini_game import EARLIER, LATEST, STABLE, backend, install, official_ini
from optiscaler import installer, live, nightly, schema
from optiscaler.inifile import IniFile

CARDS = ("Menu", "CustomTabCards")
ENABLED = ("Menu", "CustomTabEnabled")
RESHADE = ("Plugins", "LoadReshade")


def change(name, value):
    return dict(section=name[0], key=name[1], value=value)


class IniNames(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)
        self.api = backend(self.home)

    def install(self, version, **kwargs):
        self.game = install(self.home, version, **kwargs)
        self.ini = self.game / installer.INI_NAME

    def replace(self, old, new):
        text = self.ini.read_bytes().decode()
        self.assertEqual(text.count(old), 1, old)
        self.ini.write_bytes(text.replace(old, new).encode())

    def lines(self, name):
        return [line for line in self.ini.read_bytes().decode().splitlines()
                if line.partition("=")[0].strip().casefold() == name.casefold()]

    async def values(self):
        reply = await self.api.read_config(str(self.game))
        self.assertTrue(reply["ok"], reply)
        self.revision = reply["revision"]
        return reply["values"]

    async def save(self, *changes, expected=None):
        return await self.api.write_config(str(self.game), list(changes), False, expected=expected)

    async def changed_lines(self, *changes):
        """Save and return the lines that differ. Everything else must stay as it was."""
        before = self.ini.read_bytes().decode().splitlines(keepends=True)
        reply = await self.save(*changes)
        self.assertEqual((reply["ok"], reply["rejected"]), (True, []), reply)
        after = self.ini.read_bytes().decode().splitlines(keepends=True)
        self.assertEqual(len(before), len(after))
        return [new.rstrip("\r\n") for old, new in zip(before, after) if old != new]

    async def test_reshade_is_read_and_saved_in_the_spelling_of_each_release(self):
        for version, line in [(STABLE, "LoadReshade=true"), (EARLIER, "LoadReshade=true"),
                              (LATEST, "LoadReShade = true")]:
            with self.subTest(version=version):
                self.home = Path(tempfile.mkdtemp(dir=self.home))
                self.install(version)
                plugins = (await self.values())["Plugins"]
                self.assertEqual([k for k in plugins if k.casefold() == "loadreshade"], ["LoadReshade"])
                self.assertEqual(plugins["LoadReshade"], "auto")
                self.assertEqual(await self.changed_lines(change(RESHADE, "true")), [line])
                self.assertEqual((await self.values())["Plugins"]["LoadReshade"], "true")
                self.assertEqual(await self.changed_lines(change(RESHADE, "auto")), [line.replace("true", "auto")])

    async def test_a_request_in_another_spelling_changes_the_same_line(self):
        for version, kept in [(STABLE, "LoadReshade=true"), (LATEST, "LoadReShade = true")]:
            with self.subTest(version=version):
                self.home = Path(tempfile.mkdtemp(dir=self.home))
                self.install(version)
                await self.values()
                expected = {"revision": self.revision, "values": {"plugins.LOADRESHADE": "auto"}}
                reply = await self.save(change(("plugins", "LOADRESHADE"), "true"), expected=expected)
                self.assertEqual(reply["applied"], [change(("plugins", "LOADRESHADE"), "true")])
                self.assertEqual(self.lines("LoadReshade"), [kept])
                # The same preview is stale now and must not be written again.
                reply = await self.save(change(("plugins", "LOADRESHADE"), "false"), expected=expected)
                self.assertFalse(reply["ok"])
                self.assertEqual(self.lines("LoadReshade"), [kept])

    async def test_an_added_line_uses_the_installed_spelling(self):
        for version, line in [(STABLE, "LoadReshade=true"), (EARLIER, "LoadReshade=true"), (LATEST, "LoadReShade=true")]:
            with self.subTest(version=version):
                self.home = Path(tempfile.mkdtemp(dir=self.home))
                self.install(version)
                self.replace(self.lines("LoadReshade")[0], "; removed by hand")
                await self.save(change(RESHADE, "true"))
                self.assertEqual(self.lines("LoadReshade"), [line])
                self.assertEqual((await self.values())["Plugins"]["LoadReshade"], "true")

    async def test_hand_written_case_twins_follow_the_last_one(self):
        self.install(LATEST)
        self.replace("LoadReShade = auto", "LoadReShade = false\nloadreshade = true ")
        self.assertEqual((await self.values())["Plugins"]["LoadReshade"], "true")
        self.assertEqual(await self.changed_lines(change(RESHADE, "false")), ["loadreshade = false "])
        self.assertEqual((await self.values())["Plugins"]["LoadReshade"], "false")

    async def test_a_note_behind_a_switch_is_kept_above_the_value_the_game_reads(self):
        for version, name, key, sep in [(STABLE, RESHADE, "LoadReshade", "="), (EARLIER, RESHADE, "LoadReshade", "="),
                                        (LATEST, RESHADE, "LoadReShade", " = "), (LATEST, ENABLED, "CustomTabEnabled", " = ")]:
            self.home = Path(tempfile.mkdtemp(dir=self.home))
            self.install(version)
            clean = self.ini.read_bytes()
            plain = key + sep + "auto"
            for old, note in [("auto ; old note", "; old note"), ("true ; old note", "; old note"),
                              ("FALSE\t# a = b ; c", "# a = b ; c"), ("true;x", ";x"), ("; only", "; only")]:
                for value in ("true", "false", "auto"):
                    with self.subTest(version=version, key=key, old=old, value=value):
                        self.ini.write_bytes(clean)
                        self.replace(plain, "  " + key + sep + old)
                        # OptiScaler takes the whole text as the value and ignores it.
                        self.assertEqual((await self.values())[name[0]][name[1]], "auto")
                        reply = await self.save(change(name, value))
                        self.assertEqual((reply["ok"], reply["rejected"]), (True, []), reply)
                        nl = "\r\n" if b"\r\n" in clean else "\n"
                        self.assertEqual(self.ini.read_bytes().decode(), clean.decode().replace(
                            plain, f"  {note}{nl}  {key}{sep}{value}"))
                        self.assertEqual((await self.values())[name[0]][name[1]], value)
                        # A second save adds no further line.
                        saved = self.ini.read_bytes()
                        await self.save(change(name, value))
                        self.assertEqual(self.ini.read_bytes(), saved)

    async def test_an_unusable_switch_is_shown_as_the_default_and_left_alone(self):
        self.install(LATEST)
        for old, shown in [("yes", "auto"), ("1", "auto"), ('"true"', "auto"), ("", "auto"), ("TRUE", "TRUE"), ("\tfalse ", "false")]:
            with self.subTest(old=old):
                self.install(LATEST)
                self.ini.write_bytes(official_ini(LATEST))
                self.replace("CustomTabEnabled = auto", "CustomTabEnabled =" + old)
                before = self.ini.read_bytes()
                self.assertEqual((await self.values())["Menu"]["CustomTabEnabled"], shown)
                self.assertEqual(self.ini.read_bytes(), before)
                # Changing something else does not touch it.
                await self.save(change(RESHADE, "true"))
                self.assertEqual(self.ini.read_bytes(), before.replace(b"LoadReShade = auto", b"LoadReShade = true"))

    async def test_notes_behind_other_options_stay_where_they_are(self):
        self.install(LATEST)
        self.replace("LoadAsiPlugins = auto", "LoadAsiPlugins = true ; mine")
        self.assertEqual((await self.values())["Plugins"]["LoadAsiPlugins"], "true")
        self.assertEqual(await self.changed_lines(change(("Plugins", "LoadAsiPlugins"), "false")),
                         ["LoadAsiPlugins = false ; mine"])

    async def test_custom_tab_exists_only_where_the_release_has_it(self):
        for version, present in [(STABLE, False), (EARLIER, False), (LATEST, True)]:
            with self.subTest(version=version):
                self.home = Path(tempfile.mkdtemp(dir=self.home))
                self.install(version)
                menu = (await self.values())["Menu"]
                self.assertEqual([menu.get(ENABLED[1]), menu.get(CARDS[1])], ["auto", "auto"] if present else [None, None])
                before = self.ini.read_bytes()
                reply = await self.save(change(ENABLED, "false"), change(CARDS, "logging"))
                self.assertEqual(len(reply["applied"]), 2 if present else 0)
                self.assertEqual(len(reply["rejected"]), 0 if present else 2)
                if not present:
                    self.assertEqual(self.ini.read_bytes(), before)

    async def test_an_empty_list_is_not_auto(self):
        self.install(LATEST)
        for value, line in [("upscaler,logging", "CustomTabCards = upscaler,logging"), ("", "CustomTabCards = "),
                            ("vsync", "CustomTabCards = vsync"), (None, "CustomTabCards = auto")]:
            self.assertEqual(await self.changed_lines(change(CARDS, value)), [line])
            self.assertEqual((await self.values())["Menu"]["CustomTabCards"], "auto" if value is None else value)
        # Every other option still takes an empty value as auto.
        self.assertEqual(await self.changed_lines(change(ENABLED, "false")), ["CustomTabEnabled = false"])
        self.assertEqual(await self.changed_lines(change(ENABLED, "")), ["CustomTabEnabled = auto"])

    async def test_cards_keep_unknown_entries_comments_and_spelling(self):
        self.install(LATEST)
        self.replace("CustomTabCards = auto", "customtabcards\t=  Future_Box,logging, vsync  ; mine \t")
        self.replace("[Menu]", "[MENU] ; section note")
        self.assertEqual((await self.values())["Menu"]["CustomTabCards"], "Future_Box,logging, vsync  ; mine")
        self.assertEqual(await self.changed_lines(change(CARDS, "Future_Box,logging, vsync  ; mine,theme")),
                         ["customtabcards\t=  Future_Box,logging, vsync  ; mine,theme \t"])
        await self.changed_lines(change(CARDS, ""))
        self.assertEqual((await self.values())["Menu"]["CustomTabCards"], "")
        await self.changed_lines(change(CARDS, "theme"))
        self.assertEqual((await self.values())["Menu"]["CustomTabCards"], "theme")
        for bad in ("theme\nLoadReShade=true", "a\x01b", "x" * 2049, " vsync", "vsync\t", " auto", " "):
            reply = await self.save(change(CARDS, bad))
            self.assertEqual(reply["applied"], [])
        self.assertEqual((await self.values())["Menu"]["CustomTabCards"], "theme")

    async def test_list_entries_mean_the_same_after_a_reload(self):
        self.install(LATEST)
        line = "CustomTabCards = auto"
        for written, read in [(" , vsync,Future_Box", ", vsync,Future_Box"), (" ,auto", ",auto"), (" vsync ,", "vsync ,"),
                              (" auto ; mine", "auto ; mine"), (" theme ; mine", "theme ; mine"), (" ; mine", "; mine"),
                              (" \u00a0vsync ", "\u00a0vsync"), ("\tAUTO ", "AUTO"), (" ", ""), (' "theme"', '"theme"')]:
            with self.subTest(written=written):
                self.replace(line, "CustomTabCards =" + written)
                line = "CustomTabCards =" + written
                self.assertEqual((await self.values())["Menu"]["CustomTabCards"], read)
                # Saving what was read must change nothing, apart from spaces.
                before = self.ini.read_bytes()
                reply = await self.save(change(CARDS, read or ""))
                self.assertEqual(len(reply["applied"]), 1, reply)
                self.assertEqual(self.ini.read_bytes(), before)

    async def test_unreadable_list_entry_is_refused_not_rewritten(self):
        self.install(LATEST)
        self.ini.write_bytes(self.ini.read_bytes().replace(b"CustomTabCards = auto", b"CustomTabCards = upscaler,\xff_box"))
        value = (await self.values())["Menu"]["CustomTabCards"]
        self.assertEqual(value, "upscaler,\ufffd_box")
        before = self.ini.read_bytes()
        reply = await self.save(change(CARDS, "\ufffd_box"))
        self.assertFalse(reply["ok"])
        self.assertIn("읽을 수 없는 문자", reply["error"])
        self.assertEqual(self.ini.read_bytes(), before)

    async def test_updates_keep_cards_and_hide_them_where_unsupported(self):
        self.install(EARLIER)
        await self.save(change(RESHADE, "true"))
        self.install(LATEST)
        values = await self.values()
        self.assertEqual(values["Plugins"]["LoadReshade"], "true")
        self.assertEqual(values["Menu"]["CustomTabCards"], "auto")
        self.assertEqual(self.lines("CustomTabCards"), [])
        await self.save(change(CARDS, "Future_Box,theme"), change(ENABLED, "false"))
        self.assertEqual(self.lines("LoadReshade"), ["LoadReshade=true"])
        self.assertEqual(self.lines("CustomTabCards"), ["CustomTabCards=Future_Box,theme"])
        # The same file under a build without the tab: unseen, unwritable, untouched.
        manifest = installer.read_manifest(self.game)
        installer._write_manifest(self.game, dict(manifest, v10_ini=official_ini(EARLIER).decode()))
        before = self.ini.read_bytes()
        self.assertNotIn("CustomTabCards", (await self.values())["Menu"])
        self.assertEqual(len((await self.save(change(CARDS, "")))["rejected"]), 1)
        self.assertEqual(self.ini.read_bytes(), before)

    async def test_a_value_set_for_v10_alone_does_not_stay_in_0_9_5(self):
        """The driver DLL stays blocked only if that is what the user asked for."""
        name = ("FSR", "Fsr4DoNotLoadAmdxc64")
        lite = [change(("Upscalers", "Dx12Upscaler"), "ffx"), change(("FSR", "Fsr4GpuSupport"), "4"),
                change(("FSR", "Fsr4Model"), "3"), dict(change(name, "true"), automatic=True)]
        # Before v10, edits in v10, what v10 must read, what 0.9.5 must read again.
        for before, edits, during, after in (
                ("auto", [], "true", "auto"),
                ("true", [], "true", "true"),
                ("false", [], "false", "false"),
                ("auto", [[change(name, "false")]], "false", "false"),
                ("auto", [[change(name, "true")]], "true", "true"),
                ("auto", [[change(name, "false")], [change(name, "true")]], "true", "true"),
                ("auto", [[change(name, "auto")]], "auto", "auto"),
                ("auto", [lite], "true", "auto"),
                ("true", [lite], "true", "true"),
                ("auto", [[change(name, "auto")], lite], "true", "auto"),
                ("false", [lite], "true", "false"),
                ("auto", [[change(RESHADE, "true")]], "true", "auto")):
            with self.subTest(before=before, edits=[len(e) for e in edits], after=after):
                self.home = self.home / "next"
                self.home.mkdir()
                self.api = backend(self.home)
                self.install(STABLE)
                if before != "auto":
                    await self.save(change(name, before))
                stable = self.ini.read_bytes()
                self.install(EARLIER)
                for items in edits:
                    self.assertEqual((await self.save(*items))["rejected"], [])
                self.assertEqual((await self.values())["FSR"][name[1]], during)
                self.install(LATEST)  # An update keeps the file, and with it where the value came from.
                self.assertEqual((await self.values())["FSR"][name[1]], during)
                self.install(STABLE)
                self.assertEqual(self.lines(name[1]), [name[1] + "=" + after])
                self.assertNotIn(b"Decky set", self.ini.read_bytes())
                if not edits or edits == [lite]:
                    self.assertEqual(self.ini.read_bytes(), stable)

    async def test_the_origin_of_a_value_survives_a_reset_and_other_tools(self):
        name = ("FSR", "Fsr4DoNotLoadAmdxc64")
        self.install(LATEST)
        await self.save(change(name, "false"))
        self.assertTrue((await self.api.reset_config(str(self.game)))["ok"])
        self.assertEqual(self.lines(name[1]), [name[1] + " = true"])
        # Another program writes the file without the spaces, and leaves comments.
        self.replace(name[1] + " = true", name[1] + "=true")
        self.install(STABLE)
        self.assertEqual(self.lines(name[1]), [name[1] + "=auto"])
        # A note removed by hand, or a file written by an earlier plugin version: nobody knows, so it stays.
        self.install(LATEST)
        note, = [line for line in self.ini.read_bytes().decode().splitlines() if line.startswith("; Decky set")]
        self.replace(note, ";")
        self.install(STABLE)
        self.assertEqual(self.lines(name[1]), [name[1] + "=true"])

    async def test_stable_update_leaves_a_v10_only_choice_alone(self):
        self.install(STABLE)
        self.replace("[Menu]", "[Menu]\nCustomTabCards=theme\nOldName=1")
        manifest = installer.read_manifest(self.game)
        installer._write_manifest(self.game, dict(manifest, optiscaler_version="0.9.4"))
        self.install(STABLE)
        self.assertEqual(self.lines("CustomTabCards"), ["CustomTabCards=theme"])
        self.assertEqual(self.lines("OldName"), ["OldName=auto"])

    def test_cards_and_names_match_the_official_ini(self):
        text = official_ini(LATEST).decode()
        meta = schema.V10_OVERRIDES[CARDS]
        self.assertIn("Default (auto) is " + meta["default"], text)
        self.assertEqual(len(meta["options"]), len(set(meta["options"])))
        self.assertNotIn("custom_tab", meta["options"])
        names = nightly._template_spelling(text)
        self.assertEqual(names["plugins", "loadreshade"], ("Plugins", "LoadReShade"))
        self.assertEqual(len(names), 381)

    def test_live_control_reads_and_maps_any_spelling(self):
        path = self.home / installer.INI_NAME
        for text, wanted in [("[plugins]\nloadasiplugins = TRUE\n", True), ("[Plugins]\nLoadAsiPlugins=auto\n", False),
                             ("[Plugins]\nLoadAsiPlugins=false\n[PLUGINS]\nLOADASIPLUGINS=true ; on\n", True),
                             ("[Menu]\nLoadAsiPlugins=true\n", False)]:
            path.write_text(text)
            self.assertIs(live.load_enabled(self.home), wanted, text)
        self.assertTrue(live.is_live_key("menu", "SHOWFPS"))
        self.assertFalse(live.is_live_key(*RESHADE))


if __name__ == "__main__":
    unittest.main()
