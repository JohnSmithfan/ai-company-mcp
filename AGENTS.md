# AGENTS.md

> Standing context for coding agents maintaining this repository. The human
> entry point is `README.md`; the runtime contract is `specs/*/spec.md`.

## What this repository is

`ai-company-mcp`: a framework-agnostic MCP server exposing AI virtual-company
governance (department routing, approval gates, audit, specification contracts).
**001 (`core-mcp-server`, v0.1): SDD complete and `Converged` (2026-11-17) —
implemented and published.** A second loop, `002-audit-persistence` (default-off
JSONL audit sink, target 0.1.1), is at Step 4: its spec and plan are accepted
and its task breakdown (T-01..T-08) awaits review; no 002 implementation code
exists.

## Commands

| Purpose | Command |
| --- | --- |
| Repository contract gate | `python -B scripts/check_repo.py --root .` |
| Spec authority | `specs/001-core-mcp-server/spec.md` (v0.1 contract, GREEN), `specs/002-audit-persistence/spec.md` (in-flight, RED-PENDING) |
| Method / phases | `docs/development-method.md` |
| Project principles | `CONSTITUTION.md` |
| Competitor evidence | `docs/research/competitive-analysis.md` |
| Test suite | `npm install && npm test` (Node 20/22, `node:test`, covers AT-001..AT-013) |
| Typecheck / sandbox scan | `npm run typecheck` / `npm run build && npm run sandbox:scan` |
| End-to-end stdio / bench | `npm run build && npm run e2e` / `npm run build && npm run bench` |

The gate needs no package installation or credentials. The Node commands do
(`npm install` first). Set `PYTHONDONTWRITEBYTECODE=1` so `__pycache__` never
enters the tree.

## Hard rules

- **Do not write implementation code before Step 5.** This step produces docs.
- **Do not edit `specs/`, `CONSTITUTION.md`, or the acceptance contract** unless
  a human explicitly asks for a spec change.
- Every `FR-*` must map to an `AT-*`; every `AT-*` fails before implementation.
- Reverse-verify new assertions: inject the defect into a temp copy and confirm
  the check fails. A vacuous pass is a defect.
- Never invent owner handles, emails, badge URLs, statistics, or license claims.
- The project is `GPL-3.0-or-later`. Every new `.py` file must carry
  `# SPDX-License-Identifier: GPL-3.0-or-later`; never add a conflicting
  license header. `LICENSE` is the verbatim FSF GPLv3 text.
- Identifiers stay English. Product-facing files are English; working documents
  may be Chinese. UTF-8 without BOM, LF endings, 2-space indent (4 for Python).
- No absolute user paths, no filenames with spaces, no dead code, no TODO debt.
- Generated documents carry AIGC three-layer labeling plus an audit trace ID.

## Definition of done for any change

`python -B scripts/check_repo.py --root .` passes; README repository map updated
if files were added or renamed; CHANGELOG updated; human review requested for
anything that changes the spec.
