"""Shared constants for the Decky OptiScaler plugin."""

OPTISCALER_VERSION = "0.9.5"
PAYLOAD_ARCHIVE = "Optiscaler_0.9.5-final.20261116.7z"
PAYLOAD_SHA256 = "77e3ed76bed04e1fb32bacb5a72799ff172f3da22ed5231c0cf3e84fe6761662"

INI_NAME = "OptiScaler.ini"
LOG_NAME = "OptiScaler.log"
# Written by this plugin so an install can be recognised later with certainty.
MANIFEST_NAME = ".decky-optiscaler.json"
# Anything OptiScaler would overwrite is moved here instead, and moved back on
# uninstall. Kept as a visible folder so it is obvious what happened.
BACKUP_DIR = "decky_optiscaler_backup_files"
# The same idea for the one thing that is not a file in this folder: the Steam
# launch options the game had before OptiScaler went in. Only the frontend can
# read them out of Steam, so they are handed here and written verbatim, and
# removing OptiScaler can then offer to put them back.
LAUNCH_RECORD_NAME = "decky_optiscaler_previous_launch_options.txt"

# Verify the official ASI independently of its release label.
OPTIPATCHER_NAME = "OptiPatcher.asi"
OPTIPATCHER_ARCHIVE = OPTIPATCHER_NAME
OPTIPATCHER_SHA256 = "55ff83c1f9c22aa2f57ac55d140edbdab7ddd506fa46d988861077407034fc04"
OPTIPATCHER_VERSION = "0.45 (2026-12-25 UTC, d92deb3)"

# The pd-upscaler fork requires manual installation. Only the official
# nightly pinned by tag and both digests below may install automatically.
REFRAMEWORK_AUTO_INSTALL = False
# What the plan says instead, in the sentence the checklist builds around it.
REFRAMEWORK_WITHHELD = (
    "this plugin no longer downloads it for you"
)
REFRAMEWORK_DLL = "dinput8.dll"
REFRAMEWORK_REVISION = "reframework_revision.txt"
# What may be taken out of an REFramework archive at all: this writes into a
# folder full of somebody's game, and "extract the zip" is not a thing to do on
# trust.
REFRAMEWORK_FILES = [REFRAMEWORK_DLL, REFRAMEWORK_REVISION]
# ...but only the DLL is placed next to the executable. The nightly's own
# release notes are blunt about it — "do NOT extract any file other than
# dinput8.dll into your game folder, or your game may become unstable" — so the
# revision stamp stays in the download cache and is recorded in our manifest
# instead, which is where we wanted to read it from anyway.
REFRAMEWORK_INSTALL_FILES = [REFRAMEWORK_DLL]

# praydog's own nightly, which is now one unified build covering every game it
# supports — hence a single asset rather than the per-game ones the wiki text
# still describes.
REFRAMEWORK_NIGHTLY_AUTO_INSTALL = True
REFRAMEWORK_NIGHTLY_REVISION = "d4611aef1d63effd3a736bdf9404ea702428017d"
REFRAMEWORK_NIGHTLY_TAG = "nightly-01433-" + REFRAMEWORK_NIGHTLY_REVISION
REFRAMEWORK_NIGHTLY_ARCHIVE_SHA256 = "b3ff4f497be6f108ef494c2c02156b61b8d04f3171378ecc0dc28c218ee296b3"
REFRAMEWORK_NIGHTLY_DLL_SHA256 = "cb1acc11be71184be1eb5c29ccea2db156a55eee861686b71bbc522865d2c98a"
REFRAMEWORK_NIGHTLY_URL = (
    "https://github.com/praydog/REFramework-nightly/releases/download/"
    + REFRAMEWORK_NIGHTLY_TAG + "/REFramework.zip"
)

REFRAMEWORK_NIGHTLY_PAGE = (
    "https://github.com/praydog/REFramework-nightly/releases/tag/" + REFRAMEWORK_NIGHTLY_TAG
)

# The pd-upscaler branch, which the Resident Evil entries and DMC5 ask for by
# name. It is built per game, and PDPerfPlugin does not support the unified
# nightly above, so the two are genuinely different downloads rather than one
# being a newer version of the other. The official repo's artifact links expire,
# which is why the wiki points at this mirror.
REFRAMEWORK_PD_RELEASES = "https://api.github.com/repos/TheRazerMD/REFramework/releases"
REFRAMEWORK_PD_PAGE = "https://github.com/TheRazerMD/REFramework/releases"

# Which per-game asset each compatibility-list entry needs, by the entry's
# normalised key. Curated rather than guessed: the asset names are game codes
# ("RE2", "DMC5") that no amount of matching gets to from "Resident Evil 2
# (2019)", and installing the wrong game's REFramework build is a crash on
# launch. A game not in here reports that it could not be fetched and links the
# release page — it never falls back to a near-enough asset.
REFRAMEWORK_PD_ASSETS = {
    "devilmaycry5": "DMC5.zip",
    "dragonsdogmaii": "DD2.zip",
    "monsterhunterrise": "MHRISE.zip",
    "monsterhunterstories3twistedreflection": "MHSTORIES3.zip",
    "monsterhunterwilds": "MHWILDS.zip",
    "pragmata": "PRAGMATA.zip",
    "residentevil22019": "RE2.zip",
    "residentevil32020": "RE3.zip",
    "residentevil42023": "RE4.zip",
    "residentevil7biohazard": "RE7.zip",
    "residentevil8village": "RE8.zip",
    "residentevil9requiem": "RE9.zip",
}

# PureDark's UpscalerBasePlugin, which the pd-upscaler entries need alongside
# REFramework. It is on Nexus Mods behind a login, so it cannot be downloaded
# from here at all — the checklist names it, links it, and ticks when the file
# turns up next to the executable.
REFRAMEWORK_PD_PLUGIN = "PDPerfPlugin.dll"
REFRAMEWORK_PD_PLUGIN_NAME = "UpscalerBasePlugin 1.1.2"
REFRAMEWORK_PD_PLUGIN_URL = (
    "https://www.nexusmods.com/site/mods/502?tab=files&file_id=2293"
)

# The filenames OptiScaler may be installed under. Order matters: it is the
# order setup_linux.sh presents and the order we probe for existing installs.
PROXY_FILENAMES = [
    "dxgi.dll",
    "winmm.dll",
    "version.dll",
    "dbghelp.dll",
    "d3d12.dll",
    "wininet.dll",
    "winhttp.dll",
    "OptiScaler.asi",
]
DEFAULT_PROXY = "dxgi.dll"

# Support libraries copied next to the proxy dll.
PAYLOAD_FILES = [
    "amd_fidelityfx_dx12.dll",
    "amd_fidelityfx_framegeneration_dx12.dll",
    "amd_fidelityfx_upscaler_dx12.dll",
    "amd_fidelityfx_vk.dll",
    "amd_fidelityfx_upscaler_vk.dll",
    "amd_fidelityfx_framegeneration_vk.dll",
    "dlssg_to_fsr3_amd_is_better.dll",
    "fakenvapi.dll",
    "fakenvapi.ini",
    "libxell.dll",
    "libxess.dll",
    "libxess_dx11.dll",
    "libxess_fg.dll",
]
PAYLOAD_DIRS = ["D3D12_Optiscaler", "Licenses"]

# Extra files OptiScaler or its helpers create at runtime; removed on uninstall.
RUNTIME_ARTIFACTS = [
    "OptiScaler.log",
    "fakenvapi.log",
    "dlssg_to_fsr3.log",
    "nvngx.ini",
]

# Directories that never contain a game's shipping executable.
EXE_DIR_BLACKLIST = {
    "engine",
    "_commonredist",
    "commonredist",
    "directx",
    "dotnet",
    "vcredist",
    "redist",
    "installers",
    "support",
    "tools",
    "dxsetup",
}

# Launcher executables that are not the real render target.
EXE_NAME_BLACKLIST = {
    "unitycrashhandler64.exe",
    "unitycrashhandler32.exe",
    "crashreportclient.exe",
    "crashhandler.exe",
    "uninstall.exe",
    "vcredist_x64.exe",
    "vcredist_x86.exe",
    "dxsetup.exe",
    "eossdk-win64-shipping.exe",
    "epicwebhelper.exe",
    "activationui.exe",
    "touchup.exe",
    "notification_helper.exe",
}

# FSR4 comes from amd_fidelityfx_upscaler_dx12.dll (the FidelityFX SDK), which
# IS bundled in the OptiScaler release — 4.1.2 in v0.9.5. amdxcffx64.dll is the
# alternative, driver-provided FSR4 source; OptiScaler only falls back to it when
# the SDK does not supply the effect. It is optional, not required.
FSR4_SUPPORT_FILES = ["amdxcffx64.dll", "amdxc64.dll"]

# The FidelityFX SDK dll that actually carries FSR4. FSR 4 arrived with the
# 4.0.2 build (FFX SDK 2.0), so that is the floor for "this file is a FSR 4
# library at all"; the INT8 model specifically needs 4.1.1, which is what
# OptiScaler's own menu asks for before it will offer the FSR 3.X/4 entry off
# the back of Fsr4ForceEnableInt8 (menu_common.cpp).
FFX_UPSCALER_DLL = "amd_fidelityfx_upscaler_dx12.dll"
FSR4_MIN_SDK_VERSION = (4, 0, 2, 0)
FSR4_INT8_MIN_SDK_VERSION = (4, 1, 1, 0)

# Places a user is likely to already have those DLLs.
FSR4_SOURCE_HINTS = [
    "fgmod",
    "fgmod/fsr4-rdna2-3",
    "fgmod/fsr4-rdna4",
    "fgmod/fsr4-rdna3-4-official-411",
    "fgmod/fsr4-rdna2-valve-411-pre10",
    "Downloads",
    "decky-optiscaler",
]

# Community RDNA2 upscaler, pinned independently of the bundled runtime.
# Version resources are identical to stock 4.1.1; identify by SHA-256.
FSR4_BUILD_PRIMARY = "the3rdparty1917/fsr4xyz"
FSR4_BUILD_MIRROR = "Optiscaler-Client/OptiScaler-Extras"
FSR4_BUNDLED_BUILD_ID = "bundled"
#: The released SDK build, identified by hash like any other. Not downloadable:
#: it is already in bin/ and is what "reinstall" and "restore" put back.
FSR4_BUNDLED_FILE_SHA256 = (
    "aad4fccccb29084a655f9a4f9f613bd22c8c03fb4a0f8840148cc6543b4ccace"
)
FSR4_BUNDLED_FILE_BYTES = 57664272
FSR4_BUILDS = [
    {
        "id": "4.1.1b",
        "label": "4.1.1b (INT8, RDNA 2 ghosting fix)",
        "note": "Community INT8 build with the RDNA2 ghosting fix.",
        "sources": [
            {
                "repo": FSR4_BUILD_PRIMARY,
                "tag": "4.1.1b",
                "asset": "FSR_4.1.1b_INT8_with_RDNA2_fix.7z",
                "archive_sha256": "66e9a818e0c914def7712c8dac06b08e64a64dbcfe77f3162d43ea6de93869ff",
            },
            {
                "repo": FSR4_BUILD_MIRROR,
                "tag": "FSR_4.1.1b",
                "asset": "FSR4_INT8_4.1.1b.7z",
                "archive_sha256": "ddedf6fd452904c4598719feac33f098644de7e1f0ed53c54274aedb0a586be1",
            },
        ],
        "file": "amd_fidelityfx_upscaler_dx12.dll",
        "file_sha256": "0dd77d9c78d1ef9bc330cf4697ab3ffe24bc1aa7850e4130263dc922107fbd75",
        "file_bytes": 34013696,
        "reaches_fsr4_by": "int8",
    },

]

# Faster FSR 4.1.2 Lite shaders in AMD's SDK 2.3 DLL, one archive per GPU family.
# Every DLL works on every supported card; the one for the card is the fastest.
# "exact" draws AMD's own Lite picture, "lossy" runs the network every other frame.
# These DLLs hold one INT8 model, so OptiScaler selects Lite with 1 and not 3.
FSR4_FAST_REPO = "zgauthier2000/fsr4-shader-performance-overrides"
FSR4_FAST_TAG = "dll-2026-11-22"
_FAST_20261122 = (
    # family, name, asset, archive sha256, (variant, DLL sha256, bytes)...
    ("igpu-rdna2", "Steam Deck / RDNA 2 APU", "fsr4.1.2-igpu-cyboman-rdna2-2026-11-22.7z",
     "8dd65d22b20f968f0d6529716cbcd05b12ca93d8e543f1e878fc5e08bbb1099c",
     ("exact", "b0bcbcac5b81b7b6cf1718f092bda066e00e5a4bba1f260c4c3931efa25a7c07", 39603200),
     ("lossy", "851b95d11dd007691f3743999f634e5ce20816843d6c2b63f31be0f65ed9f2a9", 52067840)),
    ("igpu-rdna3", "RDNA 3 APU", "fsr4.1.2-igpu-cyboman-rdna3-2026-11-22.7z",
     "0443047f44cbfb9670dbc719e069df77be37cabcde02b76176d59f682d79091d",
     ("exact", "23f6f431a31064f9e5f657216786f1148014b44b99be1252169eb34d24ab1ca8", 39603200),
     ("lossy", "29785bbb18e2f32a5574138b635ff7ace8dd3c4d1eebe469036d9e6e3343b8db", 52067840)),
    ("rx6000", "RX 6000", "fsr4.1.2-cyboman-rx6000-2026-11-22.7z",
     "4dfb9c0cec1267aae759ed787aaac70d5dd0ef1a8125fcb8cef259bcc24f0181",
     ("exact", "90e0117837dad1282ac4e788191a252314461e40b50f305648430028eb4d26f6", 39603200),
     ("lossy", "5f17b595b5abd9fbe19178f21912a4046bbe560929383ef889a43f7109110a43", 52067840)),
    ("rx7000", "RX 7000", "fsr4.1.2-cyboman-rx7000-2026-11-22.7z",
     "bcd719dca0bfb791aec8987bad796eceb65fc887b3d1d45a4969d7b55e6f195d",
     ("exact", "07e549564506b74026ca5230b0af70fc33e49e6e2caed2d812a4eb8d1210affc", 39603200),
     ("lossy", "33c0c1c8bfc18d6c8cfcd9e2701edb72e661fbea096f93538d845616f305f6a4", 75287040)),
)
# Newest first. To add a release, put its tag and verified hashes on top and
# keep the older ones: a game that uses one can only be reinstalled, and go back
# to it, while its hashes are still listed here.
FSR4_FAST_RELEASES = ((FSR4_FAST_TAG, _FAST_20261122),)
FSR4_BUILDS += [
    {
        "id": f"cyboman-4.1.2l-{variant}-{family}-{tag[4:].replace('-', '')}",
        "release": tag,
        "label": f"cyboman 4.1.2 Lite {variant} ({name})",
        "note": "Third-party FSR 4.1.2 Lite build with faster shaders.",
        "family": family,
        "variant": variant,
        "sources": [{"repo": FSR4_FAST_REPO, "tag": tag, "asset": asset, "archive_sha256": archive}],
        "file": "amd_fidelityfx_upscaler_dx12.dll",
        "member": f"4.1.2l-{variant}/amd_fidelityfx_upscaler_dx12.dll",
        "file_sha256": digest,
        "file_bytes": size,
        "reaches_fsr4_by": "int8",
        # The driver upgrade path would load another DLL instead of this one.
        "ini": {"Fsr4Update": "false", "Fsr4ForceEnableInt8": "1"},
    }
    for tag, families in FSR4_FAST_RELEASES
    for family, name, asset, archive, *variants in families
    for variant, digest, size in variants
]


WIKI_RAW_BASE = "https://raw.githubusercontent.com/wiki/optiscaler/OptiScaler"
WIKI_HTML_BASE = "https://github.com/optiscaler/OptiScaler/wiki"
COMPAT_LIST_PAGE = "Compatibility-List.md"
COMPAT_CACHE_TTL = 24 * 60 * 60  # seconds

STEAM_ROOTS = [
    ".steam/steam",
    ".local/share/Steam",
    ".steam/root",
    ".var/app/com.valvesoftware.Steam/data/Steam",
]
