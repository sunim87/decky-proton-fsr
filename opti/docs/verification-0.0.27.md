# Decky OptiScaler Korean edition v0.0.27 · Verification scope

**English** · [한국어](verification-0.0.27.ko.md)

The plugin version was v0.0.27. Its defaults were OptiScaler 0.9.5, OptiPatcher 0.42 (`4acc9a6`), SDK 2.4, and FSR 4.1.2 INT8 Lite.

## Package and version checks

- The ZIP filename, plugin information screen, and diagnostic summary use the version from `package.json`.
- The frontend, Python backend, default settings, executables, and licenses in the distribution ZIP had to match the final verified build.
- The plugin tracks its own version separately from the OptiScaler version used for each game.

## Features checked

- Per-game paths and wiki recommendations, proxy switching, Steam launch option backup and restoration, and preservation of other mods’ files.
- Saving FPS inputs when the game starts or stops and when switching tabs, A/B profiles, and preservation of sections and comments in merged INI files.
- Per-session log diagnostics, SDK file restoration, and distinguishing older OptiPatcher builds from files replaced by the user.

File and settings checks used temporary folders and a simulated UI on a PC. In-game performance and physical controls on each device require separate checks.
