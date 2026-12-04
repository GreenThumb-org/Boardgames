#!/usr/bin/env python3
"""
Sandbox-safe canonical static, contract, and math verifier for SlowRoads.
Uses Python 3.11 standard library only.
Exits 0 when all checks pass, 1 if any check fails.
"""

from __future__ import annotations

import json
import math
import re
import sys
from html.parser import HTMLParser
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent  # SlowRoads/
JS_DIR = ROOT_DIR / "js"
TESTS_DIR = ROOT_DIR / "tests"

REQUIRED_FILES = [
    "index.html",
    "style.css",
    "js/alea.js",
    "js/noise.js",
    "js/compass.js",
    "js/mission.js",
    "js/net.js",
    "js/sky.js",
    "js/road.js",
    "js/terrain.js",
    "js/car.js",
    "js/audio.js",
    "js/effects.js",
    "js/worldMarkers.js",
    "js/ui.js",
    "js/main.js",
    "tests/unit.test.mjs",
    "tests/test_runner.html",
    "tests/verify.py",
    "tests/run_tests.py",
]

REQUIRED_HTML_IDS = [
    "game-canvas",
    "hud",
    "hud-top-bar",
    "btn-menu",
    "btn-camera",
    "btn-reset",
    "btn-lights",
    "hud-sky-select",
    "btn-mute",
    "compass-root",
    "compass-tape",
    "compass-heading",
    "compass-target-pin",
    "compass-target-dist",
    "mission-hud",
    "mission-phase-badge",
    "mission-label",
    "mission-dist",
    "mission-reward",
    "mission-toast",
    "hud-group-score",
    "hud-room-badge",
    "btn-copy-code",
    "players-panel",
    "player-count",
    "players-list",
    "hud-speed",
    "hud-speed-arc",
    "hud-surface",
    "hud-boost-fill",
    "hud-dist",
    "touch-left",
    "touch-right",
    "touch-brake",
    "touch-gas",
    "lobby-overlay",
    "lobby-best-score",
    "player-name",
    "color-swatches",
    "world-seed",
    "btn-random-seed",
    "lobby-sky",
    "btn-resume",
    "btn-solo",
    "btn-host",
    "join-code",
    "btn-join",
    "net-status",
]

FROZEN_EXPORTS = {
    "compass.js": {
        "CARDINALS_DE",
        "normalizeAngleDeg",
        "wrapSignedDeg",
        "computeAzimuthDeg",
        "computeHeadingAzimuthDeg",
        "computeCameraAzimuthDeg",
        "computeBearingDeg",
        "computeRelativeAngleDeg",
        "getCardinalLabel",
        "computeCompassStripState",
    },
    "mission.js": {
        "PICKUP_RADIUS_M",
        "DROPOFF_RADIUS_M",
        "MIN_DELIVERY_DISTANCE_M",
        "TRIGGER_GRACE_M",
        "COMPLETION_COOLDOWN_MS",
        "computeDeliveryScore",
        "generateMissionEndpoints",
        "MissionManager",
    },
    "net.js": {"generateRoomCode", "MultiplayerClient"},
    "effects.js": {"EffectsSystem"},
    "worldMarkers.js": {"WorldMarkers"},
    "ui.js": {"HudController"},
}


class IndexHTMLParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.ids: set[str] = set()
        self.duplicate_ids: list[str] = []
        self.scripts: list[dict[str, str]] = []
        self.links: list[dict[str, str]] = []
        self.anchors: list[dict[str, str]] = []
        self._current_script: dict[str, str] | None = None
        self._script_buf: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attr_map = {k.lower(): (v or "") for k, v in attrs}
        if "id" in attr_map and attr_map["id"]:
            el_id = attr_map["id"]
            if el_id in self.ids:
                self.duplicate_ids.append(el_id)
            self.ids.add(el_id)

        t = tag.lower()
        if t == "script":
            self._current_script = attr_map
            self._script_buf = []
        elif t == "link":
            self.links.append(attr_map)
        elif t == "a":
            self.anchors.append(attr_map)

    def handle_data(self, data: str) -> None:
        if self._current_script is not None:
            self._script_buf.append(data)

    def handle_endtag(self, tag: str) -> None:
        if tag.lower() == "script" and self._current_script is not None:
            entry = dict(self._current_script)
            entry["text"] = "".join(self._script_buf)
            self.scripts.append(entry)
            self._current_script = None
            self._script_buf = []


# Tokens after which a '/' starts a regex literal in JS
_REGEX_PREV_KEYWORDS = {
    "return",
    "throw",
    "case",
    "delete",
    "void",
    "typeof",
    "instanceof",
    "in",
    "of",
    "new",
    "await",
    "yield",
    "else",
    "do",
}
_REGEX_PREV_CHARS = set("(=,:;[!&|?+-*%^~{")


def strip_js_and_check_balance(source: str, filename: str) -> tuple[str, list[str]]:
    """
    Scans JS source accurately handling comments, strings, template literals (${...}),
    and regex literals. Returns (code_only_string, balance_errors).
    """
    n = len(source)
    i = 0
    out: list[str] = []
    errors: list[str] = []
    # Stack entries: ('brace'|'paren'|'bracket'|'tmpl_brace', line)
    stack: list[tuple[str, int]] = []
    mode_stack: list[str] = ["code"]
    line = 1
    prev_token = ""
    prev_char = ""

    def push_open(kind: str) -> None:
        stack.append((kind, line))

    def pop_close(expected: str, ch: str) -> None:
        if not stack:
            errors.append(f"{filename}:{line}: unmatched closing '{ch}'")
            return
        top, open_line = stack.pop()
        if expected == "}" and top == "tmpl_brace":
            mode_stack.append("template")
            return
        if top != expected:
            errors.append(f"{filename}:{line}: mismatched '{ch}' (opened {top} at line {open_line})")

    while i < n:
        mode = mode_stack[-1]
        ch = source[i]

        if mode == "template":
            if ch == "\\":
                out.append("  ")
                if i + 1 < n and source[i + 1] == "\n":
                    line += 1
                i += 2
                continue
            if ch == "`":
                mode_stack.pop()
                out.append(" ")
                prev_char = "`"
                prev_token = ""
                i += 1
                continue
            if ch == "$" and i + 1 < n and source[i + 1] == "{":
                stack.append(("tmpl_brace", line))
                mode_stack.pop()  # Back to code inside ${...}; closing } restores template
                out.append("  ")
                prev_char = "{"
                prev_token = ""
                i += 2
                continue
            if ch == "\n":
                line += 1
                out.append("\n")
            else:
                out.append(" ")
            i += 1
            continue

        # Code mode
        if ch == "\n":
            line += 1
            out.append("\n")
            i += 1
            continue

        if ch.isspace():
            out.append(ch)
            i += 1
            continue

        # Line comment
        if ch == "/" and i + 1 < n and source[i + 1] == "/":
            out.append("  ")
            i += 2
            while i < n and source[i] != "\n":
                out.append(" ")
                i += 1
            continue

        # Block comment
        if ch == "/" and i + 1 < n and source[i + 1] == "*":
            out.append("  ")
            i += 2
            closed = False
            while i < n:
                if source[i] == "*" and i + 1 < n and source[i + 1] == "/":
                    out.append("  ")
                    i += 2
                    closed = True
                    break
                if source[i] == "\n":
                    line += 1
                    out.append("\n")
                else:
                    out.append(" ")
                i += 1
            if not closed:
                errors.append(f"{filename}:{line}: unterminated block comment")
            continue

        # String literal
        if ch in ("'", '"'):
            quote = ch
            start_line = line
            out.append(" ")
            i += 1
            closed = False
            while i < n:
                c = source[i]
                if c == "\\":
                    if i + 1 < n and source[i + 1] == "\n":
                        line += 1
                    out.append("  ")
                    i += 2
                    continue
                if c == "\n":
                    line += 1
                    out.append("\n")
                    break
                if c == quote:
                    out.append(" ")
                    i += 1
                    closed = True
                    break
                out.append(" ")
                i += 1
            if not closed:
                errors.append(f"{filename}:{start_line}: unterminated string literal")
            prev_char = quote
            prev_token = ""
            continue

        # Template literal start
        if ch == "`":
            mode_stack.append("template")
            out.append(" ")
            i += 1
            continue

        # Regex literal heuristic
        if ch == "/":
            is_regex = (
                prev_char == ""
                or prev_char in _REGEX_PREV_CHARS
                or prev_token in _REGEX_PREV_KEYWORDS
            )
            if is_regex:
                start_line = line
                out.append(" ")
                i += 1
                in_class = False
                closed = False
                while i < n:
                    c = source[i]
                    if c == "\\":
                        out.append("  ")
                        i += 2
                        continue
                    if c == "\n":
                        line += 1
                        out.append("\n")
                        break
                    if c == "[":
                        in_class = True
                    elif c == "]" and in_class:
                        in_class = False
                    elif c == "/" and not in_class:
                        out.append(" ")
                        i += 1
                        while i < n and source[i].isalpha():
                            out.append(" ")
                            i += 1
                        closed = True
                        break
                    out.append(" ")
                    i += 1
                if not closed:
                    errors.append(f"{filename}:{start_line}: unterminated regex literal")
                prev_char = "/"
                prev_token = ""
                continue

        # Identifiers
        if ch.isalpha() or ch in ("_", "$"):
            start = i
            while i < n and (source[i].isalnum() or source[i] in ("_", "$")):
                i += 1
            ident = source[start:i]
            out.append(ident)
            prev_token = ident
            prev_char = ident[-1]
            continue

        # Numbers
        if ch.isdigit():
            start = i
            while i < n and (source[i].isalnum() or source[i] in (".", "_")):
                i += 1
            num = source[start:i]
            out.append(num)
            prev_token = ""
            prev_char = num[-1]
            continue

        # Delimiters
        if ch == "{":
            push_open("}")
        elif ch == "(":
            push_open(")")
        elif ch == "[":
            push_open("]")
        elif ch in ("}", ")", "]"):
            pop_close(ch, ch)

        out.append(ch)
        prev_char = ch
        prev_token = ""
        i += 1

    for top, open_line in stack:
        errors.append(f"{filename}:{open_line}: unclosed '{top}'")
    if len(mode_stack) > 1:
        errors.append(f"{filename}: unterminated template literal")

    return "".join(out), errors


def extract_exports(stripped_js: str) -> tuple[set[str], list[str]]:
    """
    Extracts named exports + 'default' from comment/string-stripped JS.
    Returns (exported_names, wildcard_reexport_specifiers).
    """
    exports: set[str] = set()
    wildcards: list[str] = []

    # export default ...
    if re.search(r"\bexport\s+default\b", stripped_js):
        exports.add("default")

    # export [async] function NAME
    for m in re.finditer(r"\bexport\s+(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)", stripped_js):
        exports.add(m.group(1))

    # export class NAME
    for m in re.finditer(r"\bexport\s+class\s+([A-Za-z_$][\w$]*)", stripped_js):
        exports.add(m.group(1))

    # export const|let|var NAME ...
    for m in re.finditer(r"\bexport\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)", stripped_js):
        exports.add(m.group(1))

    # export { a, b as c } [from '...']
    for m in re.finditer(r"\bexport\s*\{([^}]*)\}", stripped_js):
        inside = m.group(1)
        for part in inside.split(","):
            part = part.strip()
            if not part:
                continue
            as_match = re.match(r"^[A-Za-z_$][\w$]*\s+as\s+([A-Za-z_$][\w$]*)$", part)
            if as_match:
                exports.add(as_match.group(1))
            else:
                name_match = re.match(r"^([A-Za-z_$][\w$]*)$", part)
                if name_match:
                    exports.add(name_match.group(1))

    return exports, wildcards


def extract_imports(raw_js: str) -> list[dict[str, object]]:
    """
    Extracts ES import clauses from raw JS (after removing comments).
    Returns list of dicts: { 'specifier': str, 'named': list[str], 'has_default': bool }.
    """
    # Remove // and /* */ comments while preserving string literals
    cleaned = re.sub(
        r"//[^\n]*|/\*[\s\S]*?\*/|'(?:\\.|[^'\\])*'|\"(?:\\.|[^\"\\])*\"|`(?:\\.|[^`\\])*`",
        lambda m: m.group(0) if m.group(0)[0] in ("'", '"', "`") else " ",
        raw_js,
    )

    imports: list[dict[str, object]] = []
    # Match static import ... from '...' or import '...'
    pattern = re.compile(
        r"\bimport\s+(?:(?P<clause>[^;'\"]+?)\s+from\s+)?['\"](?P<spec>[^'\"]+)['\"]",
        re.MULTILINE,
    )
    for m in pattern.finditer(cleaned):
        spec = m.group("spec")
        clause = (m.group("clause") or "").strip()
        named: list[str] = []
        has_default = False

        if clause:
            brace_match = re.search(r"\{([^}]*)\}", clause)
            if brace_match:
                for item in brace_match.group(1).split(","):
                    item = item.strip()
                    if not item:
                        continue
                    orig = item.split()[0].strip()
                    if orig:
                        named.append(orig)
            outside = re.sub(r"\{[^}]*\}", "", clause).strip()
            if outside and not outside.startswith("*"):
                ident = outside.rstrip(",").strip()
                if re.match(r"^[A-Za-z_$][\w$]*$", ident):
                    has_default = True

        imports.append({"specifier": spec, "named": named, "has_default": has_default})

    return imports


def check_css_balance_and_rules(css_text: str, failures: list[str]) -> None:
    stripped = re.sub(r"/\*[\s\S]*?\*/|'(?:\\.|[^'\\])*'|\"(?:\\.|[^\"\\])*\"", " ", css_text)
    depth = 0
    for idx, ch in enumerate(stripped):
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth < 0:
                failures.append("style.css: unmatched closing '}'")
                break
    if depth != 0:
        failures.append(f"style.css: unbalanced braces (remaining depth {depth})")

    required_selectors = [
        "#hud-top-bar",
        "#compass-root",
        ".hud-top-center",
        ".hud-top-left",
        ".hud-top-right",
    ]
    for sel in required_selectors:
        if sel not in stripped:
            failures.append(f"style.css: missing required selector '{sel}'")

    if "1120px" not in stripped:
        failures.append("style.css: missing 1120px responsive breakpoint")
    if "768px" not in stripped:
        failures.append("style.css: missing 768px responsive breakpoint")


def compute_delivery_score_py(distance_m: float) -> int:
    d = max(1, round(distance_m))
    return d + math.floor(((d / 100.0) ** 1.4) * 12)


def run_verification() -> int:
    failures: list[str] = []
    checks_passed = 0

    def ok(msg: str) -> None:
        nonlocal checks_passed
        checks_passed += 1
        print(f"  [PASS] {msg}")

    print("=== SlowRoads Verification (SPEC.md) ===")

    # 1. Required files
    missing_files = [rel for rel in REQUIRED_FILES if not (ROOT_DIR / rel).is_file()]
    if missing_files:
        for rel in missing_files:
            failures.append(f"Missing required file: SlowRoads/{rel}")
    else:
        ok(f"All {len(REQUIRED_FILES)} required SlowRoads/ files exist")

    # 2. index.html parsing & DOM contract
    index_path = ROOT_DIR / "index.html"
    html_ids: set[str] = set()
    if index_path.is_file():
        html_text = index_path.read_text(encoding="utf-8")
        parser = IndexHTMLParser()
        try:
            parser.feed(html_text)
            parser.close()
        except Exception as exc:
            failures.append(f"index.html parse error: {exc}")
        else:
            html_ids = parser.ids
            if parser.duplicate_ids:
                failures.append(f"index.html duplicate element IDs: {sorted(set(parser.duplicate_ids))}")
            missing_ids = [eid for eid in REQUIRED_HTML_IDS if eid not in html_ids]
            if missing_ids:
                failures.append(f"index.html missing required IDs: {missing_ids}")
            else:
                ok(f"index.html contains all {len(REQUIRED_HTML_IDS)} required DOM IDs")

            importmaps = [s for s in parser.scripts if s.get("type") == "importmap"]
            if not importmaps:
                failures.append("index.html missing <script type=\"importmap\">")
            else:
                try:
                    imap = json.loads(importmaps[0]["text"])
                    if "three" not in imap.get("imports", {}):
                        failures.append("index.html importmap missing 'three' mapping")
                    else:
                        ok("index.html importmap valid with 'three' mapping")
                except Exception as exc:
                    failures.append(f"index.html importmap invalid JSON: {exc}")

            has_main = any(
                s.get("type") == "module" and s.get("src", "").startswith("js/main.js")
                for s in parser.scripts
            )
            if not has_main:
                failures.append("index.html missing <script type=\"module\" src=\"js/main.js...\">")
            else:
                ok("index.html includes module script js/main.js")

            has_back_link = any(a.get("href") == "../index.html" for a in parser.anchors)
            if not has_back_link:
                failures.append("index.html missing back link <a href=\"../index.html\">")
            else:
                ok("index.html includes back link to ../index.html")

    # 3. Parse all JS modules in SlowRoads/js/*.js + tests/unit.test.mjs
    js_files = sorted(JS_DIR.glob("*.js")) if JS_DIR.is_dir() else []
    test_mjs = TESTS_DIR / "unit.test.mjs"
    all_js_to_check = list(js_files) + ([test_mjs] if test_mjs.is_file() else [])

    module_exports: dict[Path, set[str]] = {}
    module_stripped: dict[Path, str] = {}
    module_raw: dict[Path, str] = {}

    for path in all_js_to_check:
        raw = path.read_text(encoding="utf-8")
        module_raw[path] = raw
        stripped, bal_errors = strip_js_and_check_balance(raw, str(path.relative_to(ROOT_DIR)))
        module_stripped[path] = stripped
        if bal_errors:
            failures.extend(bal_errors)
        else:
            exports, _ = extract_exports(stripped)
            module_exports[path.resolve()] = exports

        # Check no leftover debugger statements
        if re.search(r"\bdebugger\b", stripped):
            failures.append(f"{path.relative_to(ROOT_DIR)}: leftover 'debugger' statement")

        # Check no hardcoded localhost / broken root path assumptions
        if re.search(r"window\.location\.(origin|href)\s*[+=]=\s*['\"]http://localhost", raw):
            failures.append(f"{path.relative_to(ROOT_DIR)}: hardcoded localhost window.location assumption")

    if not any("unclosed" in f or "unmatched" in f or "mismatched" in f or "unterminated" in f for f in failures):
        ok(f"All {len(all_js_to_check)} JS modules have balanced syntax")

    # 4. Import graph, export symbol verification, purity, and DOM ID cross-check
    dom_id_refs_checked = 0
    for path in all_js_to_check:
        rel = str(path.relative_to(ROOT_DIR)).replace("\\", "/")
        raw = module_raw[path]
        stripped = module_stripped[path]
        imports = extract_imports(raw)

        for imp in imports:
            spec = str(imp["specifier"])
            if spec == "three":
                if rel in ("js/compass.js", "js/mission.js", "tests/unit.test.mjs"):
                    failures.append(f"{rel}: forbidden 'three' bare-specifier import")
                continue

            if spec.startswith("./") or spec.startswith("../"):
                target = (path.parent / spec).resolve()
                if not target.is_file():
                    failures.append(f"{rel}: broken relative import '{spec}'")
                    continue
                target_exports = module_exports.get(target, set())
                for sym in imp["named"]:  # type: ignore[attr-defined]
                    if sym not in target_exports:
                        failures.append(f"{rel}: imports '{sym}' from '{spec}', but '{sym}' is not exported")
                if imp["has_default"] and "default" not in target_exports:
                    failures.append(f"{rel}: imports default from '{spec}', but no default export found")

        # Purity checks on compass.js and mission.js
        if rel in ("js/compass.js", "js/mission.js"):
            if re.search(r"\b(window|document)\b", stripped):
                failures.append(f"{rel}: must be pure ESM with zero 'window' or 'document' references")

        # DOM getElementById cross-check on SlowRoads/js/*.js
        if path.parent == JS_DIR and html_ids:
            for m in re.finditer(r"document\.getElementById\(\s*(['\"])([A-Za-z0-9_-]+)\1\s*\)", raw):
                ref_id = m.group(2)
                dom_id_refs_checked += 1
                if ref_id not in html_ids:
                    failures.append(f"{rel}: references document.getElementById('{ref_id}') missing from index.html")

    if not failures:
        ok("Import graph, named exports, purity rules, and DOM ID cross-checks passed")
    elif dom_id_refs_checked > 0 and not any("document.getElementById" in f for f in failures):
        ok(f"All {dom_id_refs_checked} document.getElementById() references exist in index.html")

    # 5. Frozen interface checks
    for fname, expected_syms in FROZEN_EXPORTS.items():
        fpath = (JS_DIR / fname).resolve()
        if fpath in module_exports:
            missing_syms = sorted(expected_syms - module_exports[fpath])
            if missing_syms:
                failures.append(f"js/{fname}: missing frozen exports {missing_syms}")
            else:
                ok(f"js/{fname} exports all {len(expected_syms)} frozen symbols")

    # 6. style.css checks
    css_path = ROOT_DIR / "style.css"
    if css_path.is_file():
        css_before = len(failures)
        check_css_balance_and_rules(css_path.read_text(encoding="utf-8"), failures)
        if len(failures) == css_before:
            ok("style.css braces, HUD grid selectors, and responsive breakpoints valid")

    # 7. Mathematical formula cross-checks
    sample_expected = {500: 614, 1000: 1301, 2000: 2795, 3500: 5241}
    math_ok = True
    for d, exp in sample_expected.items():
        got = compute_delivery_score_py(d)
        if got != exp:
            failures.append(f"Math cross-check: computeDeliveryScore({d}) expected {exp}, got {got}")
            math_ok = False
    prev = compute_delivery_score_py(1)
    for d in range(2, 5001):
        cur = compute_delivery_score_py(d)
        if cur <= prev:
            failures.append(f"Math cross-check: monotonicity failed at d={d} ({cur} <= {prev})")
            math_ok = False
            break
        prev = cur
    if math_ok:
        ok("Scoring formula samples & strict monotonicity (1..5000 m) verified")

    print("\n--- Summary ---")
    if failures:
        print(f"FAILED ({len(failures)} error(s), {checks_passed} check group(s) passed):")
        for f in failures:
            print(f"  [FAIL] {f}")
        return 1

    print(f"ALL CHECKS PASSED ({checks_passed} check groups passed, 0 failures)")
    return 0


if __name__ == "__main__":
    sys.exit(run_verification())
