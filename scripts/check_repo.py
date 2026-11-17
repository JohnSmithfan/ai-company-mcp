#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Repository contract gate for ai-company-mcp.

Enforces the mechanical parts of CONSTITUTION.md:
  - required GitHub community health files exist
  - LICENSE is the verbatim GNU GPLv3 text (SHA-256 pinned)
  - every license declaration and Python source header agrees on the SPDX id
  - no version-restricted or permissive license wording survives
  - all text files are UTF-8 without BOM and use LF endings
  - no absolute user paths leak into tracked documents
  - issue forms carry the name/description keys GitHub requires
  - every spec under specs/*/spec.md has all mandatory sections
  - every FR-* requirement is covered by the ATDD acceptance contract of its spec
  - FR-* and AT-* IDs are unique repo-wide; each scenario row has Given/When/Then
  - every AT-* not in RED-PENDING has a matching executable test
    (test/atNNN-*.test.ts); a spec with any scenario past RED-PENDING must
    also carry its plan.md / tasks.md / convergence-report.md

Stdlib only. No network, no writes, no third-party dependencies.
"""

from __future__ import annotations

import argparse
import hashlib
import re
import sys
from pathlib import Path

REQUIRED_FILES = (
    "README.md",
    "README.zh.md",
    "LICENSE",
    "CONTRIBUTING.md",
    "CODE_OF_CONDUCT.md",
    "SECURITY.md",
    "SUPPORT.md",
    "CHANGELOG.md",
    "CONSTITUTION.md",
    "AGENTS.md",
    ".gitignore",
    ".gitattributes",
    ".editorconfig",
    "docs/development-method.md",
    "docs/research/competitive-analysis.md",
    "specs/001-core-mcp-server/spec.md",
    "specs/001-core-mcp-server/plan.md",
    "specs/001-core-mcp-server/tasks.md",
    "specs/001-core-mcp-server/convergence-report.md",
    "scripts/check_repo.py",
    ".github/ISSUE_TEMPLATE/bug_report.yml",
    ".github/ISSUE_TEMPLATE/feature_request.yml",
    ".github/ISSUE_TEMPLATE/config.yml",
    ".github/CODEOWNERS",
    ".github/PULL_REQUEST_TEMPLATE.md",
    ".github/workflows/ci.yml",
    ".github/dependabot.yml",
)

MANDATORY_SECTIONS = (
    "## User Scenarios & Testing",
    "## Requirements",
    "## Success Criteria",
    "## Assumptions",
    "## ATDD Acceptance Contract",
)

SKIP_DIRS = {
    ".git",
    "__pycache__",
    ".pytest_cache",
    ".venv",
    "venv",
    "node_modules",
    ".workbuddy",
    ".skill-upgrade",
    "htmlcov",
    "dist",
    "build",
}

SPDX = "GPL-3.0-or-later"
SPDX_HEADER = f"# SPDX-License-Identifier: {SPDX}"
# Verbatim FSF text, fetched from https://www.gnu.org/licenses/gpl-3.0.txt
# on 2026-11-16. The GPL forbids modifying the license document itself; the
# `or later` option is a project-level grant, not an edit to LICENSE.
GPLV3_SHA256 = "3972dc9744f6499f0f9b2dbf76696f2ae7ad8af9b23dde66d6af86c9dfb36986"
GPLV3_MARKERS = (
    "GNU GENERAL PUBLIC LICENSE",
    "Version 3, 29 June 2007",
    "TERMS AND CONDITIONS",
)
# These files state the project's own license, so they must all agree.
SPDX_DECLARATION_FILES = (
    "README.md",
    "README.zh.md",
    "CONSTITUTION.md",
    "CONTRIBUTING.md",
    "AGENTS.md",
    "CHANGELOG.md",
    "scripts/check_repo.py",
)
# Character classes keep this detector from matching its own source. CHANGELOG
# and competitor research legitimately record superseded decisions, so they are
# deliberately excluded from the stale-wording scan.
STALE_VERSION_RE = re.compile(
    r"GPL-3\.0-onl[y]|no[ ]`or later`|[Nn]ot[ ]granted|仅[该]版本|未[授]予"
)
STALE_VERSION_FILES = (
    "README.md",
    "README.zh.md",
    "CONSTITUTION.md",
    "CONTRIBUTING.md",
    "AGENTS.md",
    "scripts/check_repo.py",
)
STALE_CLAIM_FILES = ("README.md", "README.zh.md", "CONSTITUTION.md")

# "Us[e]rs" is a character class so this detector never matches its own source.
USER_PATH_RE = re.compile(
    r"(?:[A-Za-z]:[\\/]Us[e]rs[\\/]|/c/Us[e]rs/|/Us[e]rs/|/home/[A-Za-z0-9_.-]+/)"
)
FR_RE = re.compile(r"\*\*(FR-\d{3})\*\*")
SCENARIO_ROW_RE = re.compile(r"^\|\s*(AT-\d{3})\s*\|")
# Status lives in the contract row's last cell. Matching the cell (anchored at
# end of line) instead of the whole line keeps mentions of "RED-PENDING" inside
# Given/When/Then text from flipping a GREEN/RED row into the pending phase.
STATUS_RE = re.compile(r"\|\s*RED-PENDING\s*\|\s*$")


def iter_text_files(root: Path):
    for path in sorted(root.rglob("*")):
        if not path.is_file() or any(part in SKIP_DIRS for part in path.parts):
            continue
        yield path


def section(text: str, heading: str) -> str:
    """Return the body of a section, up to the next heading at the same level."""
    start = text.find(heading)
    if start < 0:
        return ""
    level = len(heading) - len(heading.lstrip("#"))
    body_start = text.find("\n", start)
    if body_start < 0:
        return ""
    match = re.search(rf"^#{{1,{level}}} ", text[body_start + 1 :], re.MULTILINE)
    end = body_start + 1 + match.start() if match else len(text)
    return text[body_start + 1 : end]


def check_license(root: Path) -> tuple[list[str], int]:
    """Verify LICENSE bytes and the consistency of license declarations."""
    errors: list[str] = []
    verified = 0
    license_file = root / "LICENSE"
    if license_file.is_file():
        data = license_file.read_bytes()
        if hashlib.sha256(data).hexdigest() != GPLV3_SHA256:
            errors.append("LICENSE is not the verbatim GNU GPLv3 text (sha256 mismatch)")
        else:
            verified = 1
        text = data.decode("utf-8", errors="replace")
        for marker in GPLV3_MARKERS:
            if marker not in text:
                errors.append(f"LICENSE missing GPLv3 marker: {marker!r}")
        if "Apache License" in text:
            errors.append("LICENSE still contains Apache License text")
    else:
        errors.append("LICENSE not found (also reported as a missing required file)")

    for rel in SPDX_DECLARATION_FILES:
        path = root / rel
        if not path.is_file():
            continue
        if SPDX not in path.read_text(encoding="utf-8"):
            errors.append(f"license declaration missing {SPDX}: {rel}")
    for rel in STALE_VERSION_FILES:
        path = root / rel
        if not path.is_file():
            continue
        if STALE_VERSION_RE.search(path.read_text(encoding="utf-8")):
            errors.append(f"stale version-restricted license wording: {rel}")
    for rel in STALE_CLAIM_FILES:
        path = root / rel
        if not path.is_file():
            continue
        if "Apache-2.0" in path.read_text(encoding="utf-8"):
            errors.append(f"stale Apache-2.0 license claim: {rel}")
    return errors, verified


def check(root: Path) -> tuple[list[str], dict[str, int]]:
    errors: list[str] = []
    stats: dict[str, int] = {}

    for rel in REQUIRED_FILES:
        if not (root / rel).is_file():
            errors.append(f"missing required file: {rel}")

    files = list(iter_text_files(root))
    stats["files_checked"] = len(files)
    python_files = 0
    for path in files:
        rel = path.relative_to(root).as_posix()
        data = path.read_bytes()
        if data.startswith(b"\xef\xbb\xbf"):
            errors.append(f"UTF-8 BOM present: {rel}")
        if b"\r\n" in data:
            errors.append(f"CRLF line endings: {rel}")
        try:
            text = data.decode("utf-8")
        except UnicodeDecodeError as exc:
            errors.append(f"not valid UTF-8: {rel} ({exc})")
            continue
        if path.suffix == ".py":
            python_files += 1
            if SPDX_HEADER not in text:
                errors.append(f"missing SPDX header: {rel}")
        if USER_PATH_RE.search(text):
            errors.append(f"absolute user path leaked: {rel}")
    stats["spdx_headers"] = python_files

    license_errors, stats["license_verified"] = check_license(root)
    errors.extend(license_errors)

    template_dir = root / ".github" / "ISSUE_TEMPLATE"
    forms = sorted(template_dir.glob("*.yml")) if template_dir.is_dir() else []
    stats["issue_forms"] = len([p for p in forms if p.name != "config.yml"])
    for form in forms:
        if form.name == "config.yml":
            continue
        content = form.read_text(encoding="utf-8")
        for key in ("name:", "description:"):
            if not re.search(rf"^{re.escape(key)}", content, re.MULTILINE):
                errors.append(f"issue form missing top-level {key} {form.name}")

    # Spec contract checks: every specs/*/spec.md is validated independently
    # (mandatory sections, FR -> AT coverage, GWT rows, per-contract AT
    # uniqueness). AT/FR IDs are unique repo-wide; the executable-test mapping
    # is phase-aware: scenarios still in RED-PENDING have no test file yet,
    # scenarios marked RED/GREEN must have one (development-method.md section 2).
    specs_dir = root / "specs"
    spec_paths = sorted(specs_dir.glob("*/spec.md")) if specs_dir.is_dir() else []
    if not spec_paths:
        errors.append("no spec found under specs/*/spec.md")
        return errors, stats
    stats["specs"] = len(spec_paths)
    stats["requirements"] = 0
    stats["scenarios"] = 0
    stats["clarifications"] = 0
    scenario_status: dict[str, str] = {}
    fr_owner: dict[str, str] = {}
    for spec_path in spec_paths:
        spec_name = spec_path.parent.name
        spec_text = spec_path.read_text(encoding="utf-8")
        for heading in MANDATORY_SECTIONS:
            if heading not in spec_text:
                errors.append(f"spec {spec_name} missing mandatory section: {heading}")

        fr_body = section(spec_text, "### Functional Requirements")
        fr_ids = FR_RE.findall(fr_body)
        contract = section(spec_text, "## ATDD Acceptance Contract")
        scenario_rows = [
            (SCENARIO_ROW_RE.match(line).group(1), "RED-PENDING" if STATUS_RE.search(line) else "ACTIVE")
            for line in contract.splitlines()
            if SCENARIO_ROW_RE.match(line)
        ]
        at_ids = [scenario for scenario, _ in scenario_rows]
        stats["requirements"] += len(set(fr_ids))
        stats["scenarios"] += len(set(at_ids))
        stats["clarifications"] += spec_text.count("NEEDS CLARIFICATION")

        if not fr_ids:
            errors.append(f"spec {spec_name} has no FR-* requirements")
        if not at_ids:
            errors.append(f"spec {spec_name} has no AT-* acceptance scenarios")
        if len(at_ids) != len(set(at_ids)):
            errors.append(f"duplicate AT-* IDs in acceptance contract: {spec_name}")
        if len(fr_ids) != len(set(fr_ids)):
            errors.append(f"duplicate FR-* IDs in requirements: {spec_name}")
        for fr_id in sorted(set(fr_ids)):
            owner = fr_owner.get(fr_id)
            if owner is not None and owner != spec_name:
                errors.append(
                    f"FR id used by multiple spec contracts: {fr_id} ({owner} and {spec_name})"
                )
            fr_owner[fr_id] = spec_name
            if fr_id not in contract:
                errors.append(f"orphan requirement (no AT-* coverage): {spec_name} {fr_id}")
        for scenario, status in scenario_rows:
            if scenario in scenario_status:
                errors.append(f"AT id used by multiple spec contracts: {scenario}")
            scenario_status[scenario] = status
        for line in contract.splitlines():
            row = SCENARIO_ROW_RE.match(line)
            if not row:
                continue
            for keyword in ("Given", "When", "Then"):
                if keyword not in line:
                    errors.append(f"scenario row missing {keyword}: {line[:60]}")

        # Convergence completeness: once any scenario of a spec leaves
        # RED-PENDING, that spec must carry its full SDD artifact set.
        if any(status != "RED-PENDING" for _, status in scenario_rows):
            for artifact in ("plan.md", "tasks.md", "convergence-report.md"):
                if not (spec_path.parent / artifact).is_file():
                    errors.append(
                        f"spec {spec_name} is in implementation phase but missing: {artifact}"
                    )

    # A specs/ subdirectory carrying other artifacts but no spec.md means an
    # SDD step started without its contract in place.
    for entry in sorted(specs_dir.iterdir()):
        if entry.is_dir() and not (entry / "spec.md").is_file() and any(entry.glob("*.md")):
            errors.append(f"spec directory without spec.md: {entry.name}")

    # Traceability (development-method.md section 4): every AT-* that has left
    # RED-PENDING must have a matching executable test file named
    # atNNN-*.test.ts.
    test_dir = root / "test"
    at_test_re = re.compile(r"^at(\d{3})-.*\.test\.ts$")
    matched: set[str] = set()
    if test_dir.is_dir():
        for path in sorted(test_dir.glob("*.test.ts")):
            match = at_test_re.match(path.name)
            if not match:
                continue
            at_id = f"AT-{match.group(1)}"
            if at_id not in scenario_status:
                errors.append(f"test file names an unknown AT id: {path.name}")
            else:
                matched.add(at_id)
    for at_id in sorted(scenario_status):
        if scenario_status[at_id] != "RED-PENDING" and at_id not in matched:
            errors.append(f"no executable test found for: {at_id}")
    stats["at_tests"] = len(matched)

    return errors, stats


def main() -> int:
    parser = argparse.ArgumentParser(description="Repository contract gate")
    parser.add_argument(
        "--root",
        type=Path,
        default=Path(__file__).resolve().parent.parent,
        help="Repository root (defaults to the parent of scripts/)",
    )
    args = parser.parse_args()
    root = args.root.resolve()
    errors, stats = check(root)

    summary = " ".join(f"{key}={value}" for key, value in sorted(stats.items()))
    if errors:
        print(f"FAIL ({len(errors)} issue(s)) — {summary}")
        for error in errors:
            print(f"  - {error}")
        return 1
    print(f"PASS — {summary}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
