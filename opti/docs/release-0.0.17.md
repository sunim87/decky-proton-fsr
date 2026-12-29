# Decky OptiScaler Korean edition v0.0.17

**English** · [한국어](release-0.0.17.ko.md)

- Removed the dedicated Dragon’s Dogma 2 profile and the restrictions on installation, saving settings, and resetting to defaults. The game now uses the standard settings.
- Stopped adding `SteamDeck=0` automatically for Dragon’s Dogma 2. Existing launch options saved in Steam remain intact.
- Updating the plugin leaves existing game DLLs and graphics settings unchanged. Exit the game and reinstall to use the standard defaults.
- Retained the stable OptiScaler 0.9.4 release and the experimental FSR 4.1.2 INT8 Lite–only DLL as the default configuration.
- REFramework installation sets the menu key to Home and starts with the menu closed. The OptiScaler menu uses Insert.
- Live settings changes remain disabled. Save settings and restart the game.
- The modified SDK file is a local experimental build for Lite only. AMD’s original DLL signature does not cover it. The `sdk24/` directory contains hashes and the change record.

See `README.upstream.md`, `LICENSE`, and `THIRD_PARTY_NOTICES.md` for information about the original project, copyright, and licenses.
