"""Turn a wiki compatibility entry into a set-up plan the plugin can apply.

The compatibility list and its per-game entries already say, in prose, almost
everything a person does by hand: which filename to install OptiScaler as,
whether the game needs OptiPatcher, which launch option forces the right
graphics API, which frame-generation input the game can actually feed, and
which OptiScaler.ini keys have to be changed for it to work at all. This module
reads that back out.

Two rules run through all of it:

* **Nothing is guessed.** A key is only taken when its name resolves to a real
  option in the generated schema and its value validates against that option's
  type; a frame-generation name is only taken when it matches one of the names
  OptiScaler's own overlay uses. Anything else is reported in ``unresolved`` so
  the user can see what the wiki asked for that this could not do — silently
  dropping half a wiki entry would be worse than not offering the feature.
* **The user's three choices are never overridden.** Automatic mode exists so
  that frame generation on/off, the frame multiplier and the upscaler stay the
  user's, with everything around them set from the wiki. Keys belonging to
  those three are dropped even when a wiki entry names them.
"""

import re

from . import reframework, schema
from .constants import DEFAULT_PROXY
from .wiki import normalize

# Extra arguments a wiki entry may tell the user to launch the game with. These
# go after %command% — they are the game's own arguments, not Proton's.
LAUNCH_FLAGS = ("-dx12", "-dx11", "-d3d12", "-force-d3d12", "-vulkan", "-forceReflexMarkers")

# The keys automatic mode leaves to the user, whatever the wiki says about them.
USER_OWNED = {
    ("Upscalers", "Dx12Upscaler"),
    ("Upscalers", "Dx11Upscaler"),
    ("Upscalers", "VulkanUpscaler"),
    ("FSR", "Fsr4Update"),
    ("FSR", "Fsr4ForceEnableInt8"),
    ("FSR", "Fsr4GpuSupport"),
    ("FSR", "Fsr4Model"),
    ("FSR", "UpscalerIndex"),
    ("FSR", "FGIndex"),
    ("FrameGen", "Enabled"),
    ("XeFG", "InterpolationCount"),
}

# Wiki fields worth mining, most authoritative first. "Settings" and
# "FG-Settings" are where entries put explicit ini keys; the prose fields carry
# the rest, and are searched afterwards so a specific field wins a conflict.
DETAIL_FIELDS = ("Settings", "FG-Settings", "Known Issues", "Notes")

# Where a page stops describing the install this plugin performs.
#
# These entries lay out several *mutually exclusive* install methods — "INSTALL
# METHOD 1", then "METHOD 2", "METHOD 3", "Alternate Method 1" — and the ini
# settings inside each belong to that method alone. This plugin always performs
# the first one: OptiScaler as a proxy DLL, REFramework (where it is needed) as
# its own default `dinput8.dll`.
#
# Reading past that heading is what put `LoadReshade=true` into Monster Hunter
# Wilds. That setting is METHOD 3's, where REF's dll has been *renamed* to
# `ReShade64.dll` so OptiScaler loads it; applied on top of METHOD 1's files it
# tells OptiScaler to load a ReShade64.dll that is not there, while REF is
# already loaded through dinput8. The game stopped booting, and nothing on
# screen could have told anyone why.
ALT_METHOD_RE = re.compile(r"\b(?:alternat(?:e|ive)\s+method|method\s*[2-9])\b", re.I)

# Advice that is conditional, or an illustration rather than a value.
#
# "If applying Output Scaling is crashing the game, then ... set `Enabled=true`
# and the desired multiplier (e.g. `Multiplier=2.0`)" is not an instruction to
# turn on 2x output scaling. It is what to do *if* something else went wrong,
# with an example number. Applying it unconditionally is guessing that the
# condition holds, and on a Deck 2x output scaling is ruinous on its own.
#
# Refusing costs nothing: the key still reaches the user through `unresolved`,
# which is where everything this cannot place in good conscience goes.
# "otherwise" and "instead" are deliberately *not* here. "Requires disabling
# FSR3 inputs, otherwise it crashes - set Fsr3=false" is an instruction stating
# its consequence, not a condition, and refusing it would leave the crash the
# entry exists to prevent. A false refusal is not free: it means a setting the
# game needs is not written and nobody is told why in terms they can act on.
CONDITIONAL_RE = re.compile(
    r"\b(?:if|while|unless|in case|should you|only if|only works with|potentially|untested|optionally|you can|you may|try|"
    r"e\.?g\.?|for example|for instance|such as|desired|example)\b",
    re.I,
)
# How far back to read for one of those. A window rather than "the enclosing
# sentence": sentence splitting is defeated by the abbreviations that do the
# hedging in the first place — "e.g." ends a sentence by any rule simple enough
# to state, which orphaned `Multiplier=2.0` from the "e.g." four characters in
# front of it and applied it anyway.
HEDGE_LOOKBACK = 160

# `Key = value`, with or without backticks. The key has to resolve in the
# schema and the value has to validate, so this can afford to be broad.
SETTING_RE = re.compile(r"`?\b([A-Za-z][A-Za-z0-9_]{2,})\s*=\s*([A-Za-z0-9._+-]+)\b`?")
# An AsciiDoc/markdown mention of an ini section, used to disambiguate a key
# name that several sections share: "[FrameGen] `FGType = optifg`".
SECTION_RE = re.compile(r"[`\[]\s*\[?([A-Za-z][A-Za-z0-9-]{2,})\]\s*`?")

# Frame-generation names as the wiki writes them, mapped to the ini values.
# Order matters: "Nukem's DLSSG" contains "DLSSG", and "OptiFG" would otherwise
# be swallowed by the FSR pattern.
FG_INPUT_PATTERNS = (
    ("nukems", r"\bnukem(?:'s|s)?(?:[ \t]+DLSS[ \t\-]*G)?"),
    ("upscaler", r"\boptifg\b|\boptiscaler\s*\(upscaler\)"),
    ("dlssg", r"\bdlss[\s\-]*g\b"),
    ("fsrfg30", r"\bfsr[\s\-]*3\.0[\s\-]*fg\b"),
    ("fsrfg", r"\bfsr[\s\-]*(?:3(?:\.1)?[\s\-/0-9]*)?[\s\-]*fg\b"),
    ("xefg", r"\bxefg\b"),
)
FG_OUTPUT_PATTERNS = (
    ("xefg", r"\bxefg\b"),
    ("nukems", r"nukem"),
    ("fsrfg", r"\bfsr[\s\-]*[0-9.]*[\s\-]*fg\b"),
)
# What a wiki entry means by "no frame generation through OptiScaler".
FG_NONE_RE = re.compile(r"^\s*(?:\*+\s*)?(?:none\b|n/?a\b|[-—]\s*$)", re.I)

# The output each input pairs with when the entry does not say. These follow
# OptiScaler's own defaults: Nukem's is its own output, and everything else
# lands on FSR FG, which is the output that needs no extra hardware support.
FG_DEFAULT_OUTPUT = {
    "nukems": "nukems",
    "dlssg": "fsrfg",
    "fsrfg": "fsrfg",
    "fsrfg30": "fsrfg",
    "upscaler": "fsrfg",
    "xefg": "xefg",
}

# The overlay's own names, so a plan reads the way the in-game menu does.
FG_INPUT_LABELS = {
    "nofg": "No Frame Generation",
    "nukems": "Nukem's DLSSG",
    "fsrfg": "FSR 3.1 FG",
    "dlssg": "DLSSG via Streamline",
    "upscaler": "OptiFG (Upscaler)",
    "fsrfg30": "FSR 3.0 FG",
    "xefg": "XeFG",
}
FG_OUTPUT_LABELS = {
    "nofg": "No Frame Generation",
    "nukems": "FSR3-FG via Nukem's",
    "fsrfg": "FSR FG",
    "xefg": "XeFG",
    "auto": "Auto (Nvngx replacement)",
    "dlssg": "DLSSG output",
}


# The overlay's shortcut is a Windows virtual-key code, and several entries ask
# for it to be changed because REFramework's overlay uses Insert too. Applying
# that silently is how "pressing Insert does nothing" gets reported as the
# overlay being broken — it is not, it moved. Only the keys an entry plausibly
# names are here; anything else is shown as its own code rather than guessed.
VK_NAMES = {
    0x08: "Backspace", 0x09: "Tab", 0x0D: "Enter", 0x13: "Pause",
    0x14: "Caps Lock", 0x1B: "Esc", 0x20: "Space", 0x21: "Page Up",
    0x22: "Page Down", 0x23: "End", 0x24: "Home", 0x2D: "Insert",
    0x2E: "Delete", 0x5D: "Menu", 0x90: "Num Lock", 0x91: "Scroll Lock",
    **{0x70 + n: f"F{n + 1}" for n in range(12)},
}


def key_name(value):
    """A shortcut code as something a person can press, or None."""
    try:
        code = int(str(value), 16 if str(value).lower().startswith("0x") else 10)
    except (TypeError, ValueError):
        return None
    return VK_NAMES.get(code)


def _hotkey(settings):
    """The overlay shortcut this plan changes, when it changes one."""
    for item in settings:
        if (item["section"], item["key"]) == ("Menu", "ShortcutKey"):
            return {
                "value": item["value"],
                "name": key_name(item["value"]),
                "source": item["source"],
            }
    return None


def _clean(text):
    """Strip the markup the wiki cells carry so patterns see plain words."""
    if not text:
        return ""
    # Deleted advice is still present in the raw wiki source (e.g. Frostpunk
    # 2's old Dxgi=false workaround). It must never become a current setting.
    text = re.sub(r"<(?:s|del|strike)\b[^>]*>.*?</(?:s|del|strike)>", "", text,
                  flags=re.I | re.S)
    text = re.sub(r"~~.*?~~", "", text, flags=re.S)
    text = re.sub(r"\[([^\]]+)\]\([^)]*\)", r"\1", text)      # markdown links
    text = re.sub(r"https?://\S+\[([^\]]*)\]", r"\1", text)   # asciidoc links
    text = re.sub(r"<br\s*/?>", " ", text, flags=re.I)
    return text.replace("’", "'").replace("–", "-").replace("—", "-")


def _this_method_only(text):
    """The part of a blob that describes the install this plugin performs.

    Everything from the first *alternative* method heading onward is a different
    way of setting the same game up — a rename, an ASI loader, SpecialK in a
    plugins folder — and its settings only make sense alongside its files.
    "INSTALL METHOD 1" is the one performed here, so it is not a boundary.
    """
    cut = ALT_METHOD_RE.search(text)
    return text[:cut.start()].rstrip(" -*_") if cut else text


def _linux_prose(text):
    """Keep common/Linux instructions when a page has explicit OS branches."""
    header = re.compile(r'^\s*[*_#\s]*(Windows|Linux|SteamOS|Bazzite)\b', re.I)
    if not any(header.match(line) and header.match(line).group(1).lower() != 'windows'
               for line in text.splitlines()):
        return text
    out = []
    windows = False
    for line in text.splitlines():
        match = header.match(line)
        if match:
            windows = match.group(1).lower() == 'windows' and 'linux' not in line.lower()
            # Headers can mention keys merely to say they do not work on Linux.
            continue
        if re.fullmatch(r'\s*[-_]{3,}\s*', line):
            windows = False
        if not windows:
            out.append(line)
    return '\n'.join(out)


def _texts(recommendation):
    """Every blob of wiki prose worth reading, each with where it came from."""
    detail = recommendation.get("detail") or {}
    optional_ref = bool(re.search(
        r"REFramework\s+\*?\s*(?:isn't|is not|isn’t)\s+required",
        _clean(detail.get("Notes", "")), re.I))
    out = []
    for label in DETAIL_FIELDS:
        value = _this_method_only(_linux_prose(_clean(detail.get(label, "")).strip()))
        # Instructions for a separate mod combination aren't the base install.
        value = re.split(r"To make it work with\s+\*?Nioh 2 Mod Enabler",
                         value, maxsplit=1, flags=re.I)[0]
        if optional_ref and label == "Known Issues":
            # Rise's workaround renames REF to ReShade64.dll; we don't install
            # that optional combination. Loading it unconditionally is wrong.
            value = re.split(r"To avoid crashing when using OptiScaler\s*\+\s*REFramework",
                             value, maxsplit=1, flags=re.I)[0]
        if value and value not in ("-", "N/A"):
            out.append((f"wiki entry, “{label}”", value))
    notes = _this_method_only(_clean(recommendation.get("notes") or "").strip())
    if notes and not (re.search(r"\b(?:Game\s*Pass|MS Store)\b", notes, re.I)
                      and "steam" not in notes.lower()):
        out.append(("compatibility list notes", notes))
    return out


# -- ini settings ------------------------------------------------------------

LEGACY_INPUT_KEYS = {"fsr2": "EnableFsr2Inputs", "fsr3": "EnableFsr3Inputs", "ffx": "EnableFfxInputs"}


def _setting_context(text, match):
    """Keep conditions in the current top-level bullet, including parent steps."""
    start = 0
    boundary_pattern = r"(?m)^\s*\* (?!\*)|^\s*[-_]{3,}\s*$"
    for boundary in re.finditer(boundary_pattern, text[:match.start()]):
        start = boundary.start()
    end = re.search(boundary_pattern, text[match.end():])
    stop = match.end() + end.start() if end else len(text)
    return text[start:match.start()], text[match.start():stop]


def _mine_settings(sources):
    """INI keys the wiki names outright, resolved against the real schema."""
    settings = {}
    unresolved = []
    seen_unresolved = set()

    for origin, text in sources:
        for match in SETTING_RE.finditer(text):
            name, value = match.group(1), match.group(2)
            name = LEGACY_INPUT_KEYS.get(name.lower(), name)
            before, after = _setting_context(text, match)
            # Engine.ini CVars and DXVK assignments are not OptiScaler
            # keys even if the suffix happens to have a matching name.
            if (match.start() and text[match.start() - 1] == ".") or name.lower() == "cvars":
                continue
            prerequisite = (name in ("EnableFsr2Inputs", "EnableFsr3Inputs", "EnableFfxInputs")
                            and value.lower() == "true"
                            and re.search(r"Engine\.ini|read.only|add these|these lines", before, re.I))
            line = before.rsplit("\n", 1)[-1] + after.split("\n", 1)[0]
            context = before[-HEDGE_LOOKBACK:] + after.split('\n', 1)[0]
            hardware_only = (re.search(r"(?<!non-)\b(?:GTX|RTX|Nvidia|Intel (?:Arc|cards|GPUs))\b",
                                       line, re.I)
                             and not re.search(r"\b(?:AMD|Radeon)\b", line, re.I))
            if name in ("SpoofedVendorId", "SpoofedDeviceId", "SpoofedGPUName") and "Native XeFG" in before:
                continue
            if (name.lower() == "dxgi" and value.lower() == "auto"
                    and re.search(r"causes? (?:a |an )?.{0,18}performance penalty", line, re.I)):
                continue
            if prerequisite or hardware_only:
                reason = "requires external game configuration first" if prerequisite else "GPU-specific instructions"
                note = f"{name}={value} ({reason})"
                if note not in seen_unresolved:
                    seen_unresolved.add(note)
                    unresolved.append({"text": note, "source": origin})
                continue
            # Judged by the claim leading up to it. Erring towards refusal is
            # deliberate: a refused key is still shown to the user, and an
            # applied one is written into their game.
            hedge = CONDITIONAL_RE.search(before)
            if not hedge:
                hedge = re.search(r"\b(?:to enable RT/PT|native XeFG can be used by spoofing|"
                                  r"to use (?:Ray Tracing|Reflex)|FSR FG output only)\b", context, re.I)
            # A workaround for a separately chosen mod is not a base-game setting.
            if not hedge:
                hedge = re.search(r'\b(?:using|with)\b[^\n.]{0,80}\b(?:mod|community shaders)\b',
                                  before, re.I)
            if hedge:
                note = (f"{name}={value} (the entry states this conditionally — "
                        f"“{hedge.group(0)}” — so it is yours to decide)")
                if note not in seen_unresolved:
                    seen_unresolved.add(note)
                    unresolved.append({"text": note, "source": origin})
                continue
            # The nearest preceding [Section] marker, when there is one, is what
            # lets a shared key name like "Enabled" be placed at all.
            section = None
            for marker in SECTION_RE.finditer(text, 0, match.start()):
                section = marker.group(1)
            meta, why = schema.resolve(name, section)
            if meta is None:
                # A section guess that did not pan out is not evidence that the
                # key is unplaceable; try again without it before giving up.
                if section:
                    meta, why = schema.resolve(name)
            if meta is None:
                note = f"{name}={value} ({why})"
                if note not in seen_unresolved:
                    seen_unresolved.add(note)
                    unresolved.append({"text": note, "source": origin})
                continue

            identity = (meta["section"], meta["key"])
            if identity in USER_OWNED or identity in settings:
                continue
            normalised = value.lower() if meta["type"] == "bool" else value
            if meta["type"] == "enum":
                normalised = next((v for v in meta.get("options", [])
                                   if v.lower() == value.lower()), value.lower())
            if not schema.valid(meta, normalised):
                note = f"{meta['section']}.{meta['key']}={value} (not a valid value)"
                if note not in seen_unresolved:
                    seen_unresolved.add(note)
                    unresolved.append({"text": note, "source": origin})
                continue
            settings[identity] = {
                "section": meta["section"],
                "key": meta["key"],
                "value": normalised,
                "label": meta.get("label") or meta["key"],
                "source": origin,
            }
    return list(settings.values()), unresolved


# -- frame generation --------------------------------------------------------

def _match_fg(text, patterns, last=False):
    found = [(m.start(), m.end(), value) for value, pattern in patterns
             for m in re.finditer(pattern, text, re.I)]
    # "DLSSG" inside "Nukem's DLSSG" isn't a second, Streamline input.
    found = [m for m in found if not any(
        other[0] <= m[0] and other[1] >= m[1] and other[:2] != m[:2]
        for other in found)]
    if not found:
        return None
    return (max(found, key=lambda m: m[0]) if last else min(found, key=lambda m: m[0]))[2]


def _mine_framegen(recommendation, sources):
    """The frame-generation input and output the wiki recommends.

    The entry's own "FG Inputs" row is the statement of what the game can feed;
    "FG-Settings" is where a recommended pairing is written, usually with an
    arrow ("DLSSG via SL -> XeFG"), which is the only place an *output* is
    stated rather than implied.
    """
    detail = recommendation.get("detail") or {}
    inputs_field = _clean(detail.get("FG Inputs", "")).strip()
    fg_settings = _clean(detail.get("FG-Settings", "")).strip()
    if not inputs_field and re.search(r'\bonly works with\b', fg_settings, re.I) and re.search(r'\botherwise\b', fg_settings, re.I):
        # Input-dependent alternatives (e.g. native XeFG only with XeSS) do not
        # identify which branch the user's game currently supplies.
        return None

    if inputs_field and FG_NONE_RE.match(inputs_field):
        return {
            "input": "nofg",
            "output": "nofg",
            "input_label": FG_INPUT_LABELS["nofg"],
            "output_label": FG_OUTPUT_LABELS["nofg"],
            "source": "wiki entry, “FG Inputs”",
            "detail": inputs_field,
        }

    # "A -> B" states both halves at once and is the strongest evidence there is.
    for origin, text in (("wiki entry, “FG-Settings”", fg_settings),
                         ("wiki entry, “FG Inputs”", inputs_field)):
        if not text:
            continue
        arrow = re.search(r"(.{2,60}?)\s*-+>\s*(.{2,60})", text)
        if not arrow:
            continue
        chosen_input = _match_fg(arrow.group(1), FG_INPUT_PATTERNS, last=True)
        chosen_output = _match_fg(arrow.group(2), FG_OUTPUT_PATTERNS)
        if chosen_input and chosen_output:
            return _framegen(chosen_input, chosen_output, origin, text)

    # A supported-input list isn't a preference: A Plague Tale lists Nukem's
    # but explicitly recommends OptiFG to avoid HUD ghosting.
    for origin, text in sources:
        hint = re.search(r"[Rr]ecommend\w*[^.]{0,80}", text)
        if hint:
            chosen_input = _match_fg(hint.group(0), FG_INPUT_PATTERNS)
            if chosen_input:
                chosen_output = _match_fg(hint.group(0), FG_OUTPUT_PATTERNS)
                return _framegen(chosen_input, chosen_output or FG_DEFAULT_OUTPUT[chosen_input],
                                 origin, hint.group(0).strip())

    for origin, text in (("wiki entry, “FG Inputs”", inputs_field),
                         ("wiki entry, “FG-Settings”", fg_settings)):
        chosen_input = _match_fg(text, FG_INPUT_PATTERNS) if text else None
        if chosen_input:
            return _framegen(chosen_input, FG_DEFAULT_OUTPUT[chosen_input], origin, text)

    return None


def _framegen(chosen_input, chosen_output, source, detail):
    input_label = FG_INPUT_LABELS.get(chosen_input, chosen_input)
    output_label = FG_OUTPUT_LABELS.get(chosen_output, chosen_output)
    replacement = None
    if not schema.valid(schema.option('FrameGen','FGInput'), chosen_input) or not schema.valid(schema.option('FrameGen','FGOutput'), chosen_output):
        return None
    return {
        "input": chosen_input,
        "output": chosen_output,
        "input_label": input_label,
        "output_label": output_label,
        "replacement": replacement,
        "source": source,
        "detail": detail[:200],
    }


# -- launch options ----------------------------------------------------------

_LAUNCH_FAILURE = r"(?:crash(?:es|ing|ed)?|freez(?:e|es|ing)|hangs?|ctds?|black screen|instability|unstable|broken)"


def _recommends_flag(before, after):
    if CONDITIONAL_RE.search(before):
        return False
    # "Avoid -dx12, use -dx11 instead" recommends only the latter.
    before = re.split(r",\s*(?=(?:use|run|add|launch|force)\b)", before)[-1]
    # Keep warnings after a comma, but separate a different option or upscaler input.
    after = re.split(r"\b(?:instead of|rather than)\b|,\s*(?:otherwise\b|not\s+`?-)|"
                     r"launch (?:command|parameter),\s*(?:fsr|dlss|xess)[\d.]*\s+inputs?\b", after, maxsplit=1)[0]
    return not (CONDITIONAL_RE.search(after) or re.search(
        rf"\b(?:{_LAUNCH_FAILURE}|fails?|failure|error|unsupported|incompatible|not|never|"
        r"without|avoid|remove|disable|omit|only|no need|no longer|don'?t|doesn'?t|won'?t|isn'?t|"
        r"instead of|rather than|can be forced|possible to force)\b", before + " " + after))


def _mine_launch_flags(sources):
    """Game arguments the wiki says to launch with, e.g. -dx12."""
    found = []
    for _, text in sources:
        # A crash can precede its cause. Keep explicit remedies such as "to avoid crashes".
        text = re.sub(r"\b(?:avoid|fix|prevent|resolve)\s+(?:[\w.]+\s+){0,3}" + _LAUNCH_FAILURE + r"\b",
                      "", text.lower().replace("*", ""))
        sentences = re.split(r"[\n;!?]|(?<!e\.g)\.(?=\s)", text)
        for flag in LAUNCH_FLAGS:
            if flag in found:
                continue
            # Exclude non-DX11, paths and switches with a longer name.
            token = r"(?<![\w/\\=-])" + re.escape(flag.lower()) + r"(?![\w/\\=-]|\.\w)"
            if any(_recommends_flag(s[:m.start()], s[m.end():])
                   for s in sentences for m in re.finditer(token, s)):
                found.append(flag)
    # Alternative renderers in wiki prose are not a combined launch command.
    renderers = [flag for flag in found if flag != "-forceReflexMarkers"]
    if len(renderers) > 1:
        return [flag for flag in found if flag not in renderers]
    return found


def launch_options(filename, flags, overrides=()):
    """The full Steam launch options string for a filename and extra arguments.

    Proton's DLL override has to come before %command% because it is an
    environment variable for the process; the game's own arguments go after it,
    where Steam appends them to the command line.

    ``overrides`` is for DLLs this plugin installs that are not OptiScaler's own
    proxy — REFramework's `dinput8`, so far. They need the identical treatment
    for the identical reason, and Proton shipping its own dinput8 is why an
    REFramework install that looks perfect in the folder does nothing at all in
    the game. They are written as separate `stem=n,b` clauses rather than the
    shorter `a,b=n,b` form, because that is the form the removal path
    recognises when it takes them back out again.
    """
    stems = [] if str(filename).lower().endswith(".asi") else [
        filename[:-4] if filename.lower().endswith(".dll") else filename
    ]
    stems += [stem for stem in overrides if stem and stem not in stems]
    head = f'WINEDLLOVERRIDES="{";".join(f"{s}=n,b" for s in stems)}" %command%' if stems \
        else "%command%"
    return " ".join(["SteamDeck=0", head, *flags])


# -- the plan ----------------------------------------------------------------

# Exact titles listed by OptiPatcher v0.45 but not flagged by the wiki.
OPTIONAL_PATCHER = {
    'amid evil',
    'a plague tale: requiem',
    'doom: the dark ages',
    'judgment',
    'like a dragon: infinite wealth',
    'like a dragon: pirate yakuza in hawaii',
    'like a dragon gaiden: the man who erased his name',
    'lost judgment',
    'runescape: dragonwilds',
}


def blocked_reason(recommendation):
    """Shared exclusion policy for the offline catalog and the actual plan."""
    reason = None
    if "❌" in (recommendation.get("compatibility") or ""):
        reason = "공식 위키에 미작동으로 등록돼 자동 설치를 지원하지 않습니다."
    elif recommendation.get("bridge"):
        mode = (str(recommendation["bridge"]).replace("DLAA only", "DLAA 전용")
                .replace("Yes", "업스케일링 지원").replace("check notes", "주의사항 확인")
                .replace("Automatic", "자동").replace("Force TAA", "TAA 강제"))
        reason = f"Unity Upscaler Bridge가 별도로 필요한 게임입니다. {mode}. 위키에서 설치 방법을 확인한 후 수동으로 설정하세요."
    elif normalize(recommendation.get("game") or "") == "minecraftrtx" and "incompatible with linux" in (recommendation.get("notes") or "").lower():
        reason = "Minecraft RTX는 Windows UWP 전용입니다. 위키에는 Linux 미지원이며 비율 강제 조정 시 화면이 깨질 수 있다고 안내되어 있습니다."
    return reason


def build(recommendation):
    """A complete set-up plan, or one that reports itself unavailable."""
    plan = {
        "available": False,
        "blocked_reason": None,
        "game": None,
        "source": None,
        "wiki_url": None,
        "filename": DEFAULT_PROXY,
        "filename_source": "default",
        "optipatcher": False,
        "launch_flags": [],
        "launch_options": launch_options(DEFAULT_PROXY, []),
        "settings": [],
        "framegen": None,
        "hotkey": None,
        "reframework": None,
        "unresolved": [],
        "warnings": [],
    }
    if not recommendation or not recommendation.get("matched"):
        return plan

    game_key = normalize(recommendation.get("game") or "")
    reason = blocked_reason(recommendation)
    if reason:
        plan.update(game=recommendation.get("game"), wiki_url=recommendation.get("wiki_url"),
                    blocked_reason=reason, warnings=[reason], launch_options="")
        return plan

    sources = _texts(recommendation)
    settings, unresolved = _mine_settings(sources)
    flags = _mine_launch_flags(sources)
    filename = recommendation.get("filename") or DEFAULT_PROXY
    if game_key == "tormentedsouls2":
        # DX12 and DLSSG both depend on manual game settings outside OptiScaler.
        flags = []
    if game_key == "zenlesszonezero":
        # Game-local Proton installation, not the separate system32/umu build.
        filename, flags = "d3d12.dll", ["-use-d3d12"]
        settings = [s for s in settings if s["key"].lower() != "dxgi"]
        unresolved = [u for u in unresolved if not u["text"].lower().startswith(("dxvk_config_file=", "d3d12=n"))]
        plan["warnings"].append("Steam 시작 옵션을 켜면 런처를 건너뛰고 DX12와 DXVK GPU 설정을 적용합니다. 게임 업데이트가 필요하면 시작 옵션을 잠시 해제하세요.")
    if game_key in ("satisfactory", "palworld") and not any(f != "-forceReflexMarkers" for f in flags):
        flags.append("-dx12")
    # A few RE Engine games are on the list as working and are — but only with
    # REFramework already in the folder. Without it OptiScaler loads, reports
    # nothing wrong and changes nothing on screen, so this belongs in the plan
    # next to the install rather than in the prose nobody reads.
    ref = reframework.requirement(sources, game_key)
    overrides = [ref["override"]] if ref else []
    if ref:
        # The Korean plugin assigns Home to REF and Insert to OptiScaler.
        # A wiki suggestion to move OptiScaler to Home would collide with REF.
        settings = [item for item in settings
                    if (item['section'], item['key']) != ('Menu', 'ShortcutKey')]
        settings.append({'section': 'Menu', 'key': 'ShortcutKey', 'value': '0x2D',
                         'label': 'ShortcutKey', 'source': 'REFramework menu key allocation'})

    plan.update(
        available=True,
        game=recommendation.get("game"),
        # A dedicated entry has been written up by hand; a bare list row has
        # only its notes column, so say which one this came from.
        source="wiki entry" if recommendation.get("detail") else "compatibility list",
        wiki_url=recommendation.get("wiki_url"),
        filename=filename,
        filename_source=recommendation.get("filename_source") or "default",
        optipatcher=bool(recommendation.get("optipatcher")),
        launch_flags=flags,
        launch_options=launch_options(filename, flags, overrides),
        settings=settings,
        framegen=_mine_framegen(recommendation, sources),
        hotkey=_hotkey(settings),
        reframework=ref,
        unresolved=unresolved,
    )
    if not plan["optipatcher"] and (recommendation.get("game") or "").casefold() in OPTIONAL_PATCHER:
        plan["warnings"].append("OptiPatcher 0.45 지원 목록에는 있지만 위키 권장 항목은 아닙니다. 필요하면 수동 설치에서 OptiPatcher를 선택하세요.")
    if recommendation.get("bridge_alternative"):
        plan["warnings"].append("Unity Upscaler Bridge를 사용하는 별도 방법도 있습니다. 이 설정은 게임 기본 입력 기준입니다.")
    notes = recommendation.get("notes") or ""
    if re.search(r"\boffline mode\b", notes, re.I):
        plan["warnings"].append("위키에서 오프라인 모드 사용을 요구하는 게임입니다. 온라인 플레이 전에는 모드 적용 여부를 확인하세요.")
    elif re.search(r"\bown risk\b|\bEAC\b", notes, re.I):
        plan["warnings"].append("온라인 게임 또는 안티치트 관련 주의사항이 있습니다. 게임의 모드 허용 범위를 먼저 확인하세요.")
    if game_key in ("diabloiv", "diabloiiresurrected"):
        plan["warnings"].insert(0, "게임 업데이트 이후 OptiScaler 0.9.5 호환 문제가 보고됐습니다. 위키는 서명된 v10을 권장합니다. 최신 개발판이 서명됐는지는 확인되지 않았습니다.")
    elif game_key == "silverpalace":
        plan["framegen"] = None
        plan["warnings"].append("위키 테스트 환경은 Windows의 v10 개발판입니다. 0.9.5 안정판과 SteamOS에서의 호환성은 확인되지 않았습니다.")
        unresolved.append({"text": "DLSSG·Nvngx 입력과 XeFG 출력을 쓰려면 게임의 Engine.ini를 별도로 설정해야 합니다. 프레임 생성은 수동 선택으로 유지합니다.",
                           "source": "wiki entry, “Known Issues”"})
    elif game_key == "infinitynikki":
        # The page explicitly warns of startup crashes when changing FG or
        # spoofing. Keep these conditional tweaks out of an unattended install.
        plan["framegen"] = None
        plan["settings"] = [item for item in settings if item["section"] not in ("Spoofing", "FrameGen")]
        unresolved[:] = [n for n in unresolved if not n["text"].startswith("Dxgi=")]
        plan["warnings"].append("위키에 따르면 서명된 빌드가 필요합니다. 프레임 생성과 GPU 위장 설정을 변경하면 로딩 중 종료될 수 있어 기존 값을 유지합니다.")
    elif game_key == "wutheringwaves":
        unresolved.append({"text": "위키의 Intel GPU 위장 예시는 네이티브 XeFG를 사용하는 경우에만 해당합니다. Steam 버전의 기본 설정에는 적용하지 않습니다.",
                           "source": "wiki entry, “Notes”"})
    elif game_key == "phantombladezero":
        unresolved.append({"text": "설치 위치는 PBZ/platform/steam입니다. 게임 내 초해상도 출력 배율은 100%로 유지하세요. 이전 빌드를 설치했다면 Reflex 호환성 수정이 포함된 OptiPatcher로 업데이트하세요.",
                           "source": "https://github.com/optiscaler/OptiPatcher/pull/69"})
    elif game_key == "nevernesstoevernessnte":
        unresolved.append({"text": "위키의 테스트 버전은 v10입니다. Linux에서 version.dll을 쓰면 dxvk.conf는 선택 사항입니다.",
                           "source": "wiki entry, “Known Issues”"})
        unresolved.append({"text": "Windows용 0.9.5에서 Radeon의 FSR NativeAA 사용 중 UI가 어긋난다는 보고가 있습니다. 같은 증상이 보일 때만 품질(Quality) 이하로 바꿔 보세요.",
                           "source": "https://github.com/optiscaler/OptiScaler/issues/1397"})
    elif game_key == "ascendtozero":
        plan["settings"] = [item for item in settings if (item["section"], item["key"]) != ("Spoofing", "Dxgi")]
        unresolved.append({"text": "DLSS 입력은 Dxgi=true, FSR 3.1 입력은 Dxgi=false를 선택하세요. FSR FG 출력은 시작 시 충돌이 보고됐습니다.",
                           "source": "compatibility list notes"})
    elif game_key == "systemshock2023":
        plan["warnings"].append("DX12를 강제하면 일부 구역에서 충돌할 수 있어 기본 DX11을 유지합니다.")
    elif game_key == "tormentedsouls2":
        plan["framegen"] = None
        plan["settings"] = [item for item in settings if item["section"] != "FrameGen"]
        plan["warnings"].append("DX11에서는 DLSS 입력을 사용하세요. 실행할 때마다 게임 설정을 한 번 열어야 업스케일러가 켜집니다.")
        unresolved.append({"text": "DX12에서 FSR 3.1 입력을 쓰려면 충돌 방지를 위해 먼저 Engine.ini의 [SystemSettings]에 다음 두 줄을 설정하세요.\n"
                                   r"%LOCALAPPDATA%\TormentedSouls2\Saved\Config\Windows\Engine.ini" "\n"
                                   "r.FidelityFX.FSR3.UseNativeDX12=1\nr.FidelityFX.FSR3.UseRHI=0",
                           "source": "wiki entry, “Known Issues”"})
        unresolved.append({"text": "DLSSG 프레임 생성은 자동으로 켜지지 않습니다. 사용하려면 위키의 Notes를 참고해 Engine.ini를 추가로 설정하세요.",
                           "source": "wiki entry, “Notes”"})
    elif game_key == "oddroom":
        unresolved.append({"text": "DLSS 입력이 동작하지 않을 때만 시작 옵션에 -dx12를 추가하세요.",
                           "source": "compatibility list notes"})
    elif game_key == "monsterhunterwilds":
        unresolved.append({"text": "Insert 메뉴나 프레임 생성이 간헐적으로 작동하지 않으면 게임을 다시 실행해 보세요. 관련 수정은 v10 개발판에 반영됐습니다.",
                           "source": "https://github.com/optiscaler/OptiScaler/pull/1398"})
    elif game_key == "ambulancelifeparamedicsimulator":
        plan["warnings"].append("위키의 OptiPatcher 표시와 달리 공식 패치 지원 목록에는 이 게임이 없습니다. 적용 여부는 게임 안에서 확인하세요.")
    elif game_key == "warhammer40000dawnofwariv" and "spoofing enabled" in (recommendation.get("notes") or "").lower():
        plan["settings"] = [item for item in settings
                            if (item["section"], item["key"]) != ("Spoofing", "Dxgi")]
        plan["settings"].append({"section": "Spoofing", "key": "Dxgi", "value": "true",
                                 "label": "Dxgi", "source": "compatibility list notes"})
    elif game_key == "slitterhead":
        plan["optipatcher"] = True
        plan["warnings"].append("FSR3 입력에는 OptiPatcher가 필요합니다. 위키 검증 환경은 Windows의 v10 Nightly 1209이며, 동봉한 0.9.5 안정판과 다릅니다.")
    elif game_key == "arknightsendfield":
        unresolved.append({"text": "Nvngx FG 입력 사용 시에만 원본 파일 13개를 OptiScaler/backup에 백업한 후 OptiScaler/streamline의 대응 파일로 교체하는 절차가 필요합니다. 버전과 파일 목록은 위키에서 확인하세요. 자동 교체하지 않습니다.",
                           "source": "wiki entry, “Known Issues”"})
    elif game_key == "pathofexile2":
        plan["warnings"].insert(0, "위키에서는 dxgi.dll을 권장합니다. 다른 파일명은 부정행위로 감지될 수 있습니다.")
        # The preferred XeFG output is conditional. Dynamic resolution and
        # the active FG input are unknown when preparing an offline install.
        plan["framegen"] = None
        unresolved.append({"text": "Vulkan에서 화면 표시 모드(Present Mode)를 강제하면 충돌할 수 있으니 기본값을 유지하세요. 이 문제를 다루는 v10의 보정 기능은 0.9.5에 포함되지 않습니다.",
                           "source": "https://github.com/optiscaler/OptiScaler/commit/935ec633668b516e6f0a9208264faf05d21b0d37"})
        unresolved.append({"text": "XeFG를 사용하면 동적 해상도를 꺼야 합니다. 위키는 가능한 경우 DLSSG via Streamline → XeFG를 권장합니다. OptiFG의 HUDFix는 Limit 4와 Immediate Capture를 사용하고, 문제가 생기면 엔진 멀티스레딩 설정을 확인하세요.",
                           "source": "wiki entry, “Known Issues” / “Notes”"})
    elif game_key in {"amidevil", "plaguetalerequiem", "doomdarkages", "runescapedragonwilds"} and not plan["optipatcher"]:
        note = "OptiPatcher 지원 목록에는 있으나 위키에서 필수로 지정하지 않아 수동 선택으로 유지합니다."
        if game_key == "doomdarkages":
            note += " Vulkan FSR-FG 사용 시 OptiPatcher는 테두리 없는 창 모드를 권장합니다. 위키에 네이티브 프레임 생성 문제가 보고되어 있습니다."
        unresolved.append({"text": note, "source": "OptiPatcher GameSupport.md"})
    elif game_key == "reddeadredemption2":
        if filename.lower() != "optiscaler.asi":
            plan["optipatcher"] = False
        unresolved.append({"text": "Steam Deck에서는 게임 내 그래픽 API를 DirectX 12로 선택하고 FSR 2 입력을 사용하세요. Vulkan에서 DLSS와 OptiPatcher를 쓰는 구성은 별도 ASI 로더가 필요합니다.",
                           "source": "wiki entry, “Known Issues”"})
        unresolved.append({"text": "Windows에서 0.9.5의 DX12 시작 중 ERR_GFX_D3D_DEFERRED_MEM 오류가 보고됐습니다. 같은 오류가 반복될 때만 OverlayMenu=false를 시험하세요. Steam Deck 재현 여부는 확인되지 않았습니다.",
                           "source": "https://github.com/optiscaler/OptiScaler/issues/1381"})
    elif game_key == "wherewindsmeet":
        unresolved.append({"text": "2027-01-01자 v10은 글로벌판(wwm.exe)과 중국판(yysls.exe)을 모두 인식하고 DXGI 스푸핑을 기본으로 끕니다.",
                           "source": "OptiScaler v10, nightly-20270101"})
        plan["settings"] = [item for item in settings
                            if (item["section"], item["key"]) != ("Plugins", "LoadAsiPlugins")]
        unresolved.append({"text": "위키는 XeSS 입력과 OptiFG를 대체 조합으로 안내합니다. 외부 스푸핑 플러그인의 사용 여부는 게임별 주의사항을 확인하세요.",
                           "source": "wiki entry, “Known Issues”"})
    elif game_key == "finalfantasyxvi":
        unresolved.append({"text": "2027-01-01자 v10은 본편과 체험판에서 XeLL 대기 시간이 GPU 작업 시간에 포함되던 문제를 수정했습니다.",
                           "source": "OptiScaler v10, nightly-20270101"})
    elif game_key == "nierautomata":
        unresolved.append({"text": "DLSS 입력을 제공하는 별도 모드가 필요합니다. YoRHa Protocol Launcher를 사용하면 DLL 위치도 달라집니다. 위키 테스트 환경은 Windows의 OptiScaler v10 Nightly입니다.",
                           "source": "wiki entry, “Notes”"})
    elif game_key == "raymanlegendsretold":
        unresolved.append({"text": "FSR 2·3 입력 비활성화와 DXGI 스푸핑 해제를 적용합니다. 위키 테스트 환경은 Windows의 OptiScaler v10 Nightly입니다.",
                           "source": "wiki entry, “Known Issues”"})
    if game_key == 'persona3reload':
        plan['warnings'].append('P3R Enhanced 모드를 먼저 수동 설치해야 합니다. 플러그인은 이 외부 모드를 설치하지 않습니다.')
        plan['unresolved'].append({'text':'Required external mod: P3R Enhanced. Install it into P3R/Binaries/Win64 before using OptiScaler.', 'source':'wiki entry, Notes'})

    if ref and not ref["automatic"]:
        plan["warnings"].append(
            f"This game needs REFramework, and {ref['reason']}.")
    if ref and ref.get("plugin"):
        plan["warnings"].append(
            f"This game also needs {ref['plugin']} from {ref['plugin_name']}, which is on "
            "Nexus Mods and cannot be downloaded from here — add it next to the executable "
            "yourself.")
    # These files come from the game/mod's own setup and cannot be inferred
    # or safely downloaded as part of an OptiScaler INI plan.
    manual_files = set()
    for origin, text in sources:
        for line in text.splitlines():
            if re.search(r"\boptional if using", line, re.I):
                continue
            if not re.search(r'\b(?:download\w*|cop(?:y|ied)|renam\w*|creat\w*|provid\w*)\b', line, re.I):
                continue
            for filename in re.findall(r'\b(?:nvngx(?:_dlss)?\.dll|dxvk\.conf)\b', line, re.I):
                if game_key == "zenlesszonezero" and filename.lower() == "dxvk.conf":
                    continue
                if filename.lower() in manual_files:
                    continue
                manual_files.add(filename.lower())
                plan['unresolved'].append({'text': 'Manual file setup required: ' + filename + '. ' + line[:260], 'source': origin})
    if manual_files:
        plan['warnings'].append('The wiki requires external file/launcher setup that this plugin does not perform: '
                                + ', '.join(sorted(manual_files)) + '. Read the wiki instructions before playing.')
    fg_settings = _clean((recommendation.get('detail') or {}).get('FG-Settings', ''))
    if plan['framegen'] is None and re.search(r'\bonly works with\b', fg_settings, re.I) and re.search(r'\botherwise\b', fg_settings, re.I):
        plan['unresolved'].append({'text': 'Frame-generation choices depend on the game input. Select the matching wiki branch manually.',
                                   'source': 'wiki entry, “FG-Settings”'})
    if recommendation.get("detail", {}).get("Known Issues", "").strip() not in ("", "-"):
        plan["warnings"].append(
            "This game has known issues on the wiki that may need steps outside "
            "this plugin — read them on the Setup tab before playing.")
    return plan


def framegen_changes(plan):
    """The INI changes that select the wiki's recommended FG method."""
    framegen = (plan or {}).get("framegen")
    if not framegen or framegen["input"] == "nofg":
        return []
    changes = [
        {"section": "FrameGen", "key": "FGInput", "value": framegen["input"]},
        {"section": "FrameGen", "key": "FGOutput", "value": framegen["output"]},
    ]
    if framegen.get("replacement"):
        changes.append({"section": "FrameGen", "key": "FGNvngxReplacement",
                        "value": framegen["replacement"]})
    return changes


def setting_changes(plan):
    """The INI changes for everything the wiki asked for bar the user's choices."""
    return [
        {"section": item["section"], "key": item["key"], "value": item["value"]}
        for item in (plan or {}).get("settings", [])
    ]
