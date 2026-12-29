# v0.0.16 · Menu shortcuts

**English** · [한국어](release-0.0.16.ko.md)

- Installing REFramework, either as part of setup or separately, applies `MenuKey_V2=36` (Home), `MenuOpen=false`, and `RememberMenuState=true`.
- The plugin explicitly assigns Insert (`0x2D`) to the OptiScaler menu.
- Before the first change, the plugin backs up existing REFramework and OptiScaler configuration files with the suffix `.before-decky-menu` and keeps other settings intact.
- Reinstalling OptiScaler in a game that already has the REFramework DLL also applies the menu defaults.
- If you open REFramework with Home, close its menu before exiting the game to keep it closed on the next launch.
- The default OptiScaler 0.9.4 and FSR 4.1.2 INT8 Lite configuration is unchanged from v0.0.15. Restart the game to apply the settings.
