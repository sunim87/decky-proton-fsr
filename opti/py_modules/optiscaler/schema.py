"""Indexes and validation over the generated OptiScaler option schema.

`schema_generated.py` is produced by scripts/generate_schema.py from the
comments in defaults/OptiScaler.reference.ini, so it is the closest thing this
plugin has to a definition of what OptiScaler will accept. Anything that writes
an INI key goes through `valid()` first — the config writer for keys the user
picked in the UI, and the wiki plan builder for keys mined out of prose, where
the need is greater still.
"""

import json
import math
import re
from pathlib import Path

from .live import FFX_FG_MAX, FFX_UPSCALER_MAX
from .schema_generated import OPTIONS

#: (section, key) -> option metadata.
SCHEMA = {(o["section"], o["key"]): o for o in OPTIONS}

#: Options that are new in OptiScaler v10, or whose choices, limits or default
#: changed there. The frontend imports the same file, so both sides agree on
#: what a v10 install accepts. Only what differs is listed; every other key
#: keeps its 0.9.5 definition.
V10_OVERRIDES = {
    (o["section"], o["key"]): o
    for o in json.loads((Path(__file__).parent / "v10_options.json").read_text(encoding="utf-8"))
}

#: lowercased key name -> every option with that name. Most are unique, but a
#: dozen (Enabled, DebugView, MakeDepthCopy...) appear in several sections, and
#: a key mined from prose that lands on one of those cannot be resolved without
#: a section to go with it.
BY_KEY_NAME = {}
for _option in OPTIONS:
    BY_KEY_NAME.setdefault(_option["key"].lower(), []).append(_option)


def option(section, key):
    return SCHEMA.get((section, key))


def resolve(key_name, section=None):
    """Find the option a bare key name refers to.

    Returns (option, reason). ``reason`` is None on success and otherwise says
    why nothing was returned, so a caller can report "the wiki named a setting
    we could not place" instead of silently dropping it.
    """
    candidates = BY_KEY_NAME.get(str(key_name).strip().lower())
    if not candidates:
        return None, "not an OptiScaler setting"
    if section:
        wanted = str(section).strip().lower()
        exact = [o for o in candidates if o["section"].lower() == wanted]
        if exact:
            return exact[0], None
        return None, f"no [{section}] section has this setting"
    if len(candidates) > 1:
        sections = ", ".join(sorted(o["section"] for o in candidates))
        return None, f"ambiguous — exists in {sections}"
    return candidates[0], None


#: Options whose reference-ini enum is a snapshot rather than a closed set.
#:
#: ``FSR.FGIndex`` is written "0 = FSR 4.0.0 | 1 = FSR 3.1.6" in the shipped ini
#: because that is what the reference build's FidelityFX SDK offered. The list
#: is per-game — OptiScaler asks the SDK what it can provide and reports the
#: answer through the live channel, which is what the FFX FG control lists — so
#: validating a pick against the ini's two entries rejects any third generator a
#: game actually has. The write is then dropped *and never pushed live*, so the
#: control ends up showing a choice that reached neither the file nor the game.
#: The real constraint is that it is an index, bounded by the same ceiling the
#: live channel uses.
#:
#: ``FSR.UpscalerIndex`` is the same snapshot one step over: the ini documents
#: "0 = FSR 4.0.2 | 1 = FSR 3.1.5 | 2 = FSR 2.3.4" while the game in front of
#: you reports 4.1.1 and however many others its FidelityFX runtime carries.
INDEX_RANGES = {
    ("FSR", "FGIndex"): (0, FFX_FG_MAX - 1),
    ("FSR", "UpscalerIndex"): (0, FFX_UPSCALER_MAX - 1),
}


#: Limits of the numbers OptiScaler reads, for options that state none.
INT_RANGE = (-2**31, 2**32 - 1)
#: Windows virtual-key codes. OptiScaler reads -1 as "no shortcut key".
KEYCODE_RANGE = (1, 0xFE)


def valid(meta, value):
    """Validate a value against one option's metadata; 'auto' is always allowed."""
    if value == "auto":
        return True
    bounds = INDEX_RANGES.get((meta.get("section"), meta.get("key")))
    if bounds is not None:
        number = _as_int(value)
        return number is not None and bounds[0] <= number <= bounds[1]
    kind = meta.get("type")
    if kind == "list":
        # Comma separated ids. OptiScaler skips the ones it does not know, and
        # another build may know more, so they are kept rather than refused.
        # Outer spaces would be lost on the next read and could turn such an
        # entry into a real id. The panel puts a comma beside them instead.
        return (len(value) <= 2048 and value == value.strip(" \t")
                and not re.search(r"[\x00-\x08\x0a-\x1f\x7f]", value))
    if kind == "bool":
        return value.lower() in ("true", "false")
    if kind == "enum":
        return value in (meta.get("options") or [])
    if kind == "keycode":
        # Virtual-key codes are written in hex in OptiScaler's own reference ini
        # ("set ShortcutKey=0x08"), and the wiki quotes them the same way.
        number = _as_int(value)
        return number is not None and (number == -1 or KEYCODE_RANGE[0] <= number <= KEYCODE_RANGE[1])
    if kind == "int":
        number = _as_int(value)
        return number is not None and INT_RANGE[0] <= number <= INT_RANGE[1] and _in_range(meta, number)
    if kind == "float":
        # Python itself accepts underscores and non-ASCII numerals. A valid
        # INI number must also round-trip through the frontend numeric control.
        if not re.fullmatch(r"[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?", str(value).strip()):
            return False
        try:
            number = float(value)
        except (TypeError, ValueError, OverflowError):
            return False
        return math.isfinite(number) and _in_range(meta, number)
    return kind == "string"


def _as_int(value):
    """An int written in decimal or as 0x hex, or None."""
    text = str(value).strip()
    if not re.fullmatch(r"[+-]?(?:0[xX][0-9a-fA-F]+|[0-9]+)", text):
        return None
    try:
        return int(text, 16 if "x" in text.lower() else 10)
    except ValueError:
        return None


def _in_range(meta, number):
    if meta.get("min") is not None and number < meta["min"]:
        return False
    if meta.get("max") is not None and number > meta["max"]:
        return False
    return True
