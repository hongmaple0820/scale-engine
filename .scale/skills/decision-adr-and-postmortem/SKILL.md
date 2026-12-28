---
name: decision-adr-and-postmortem
version: 2.0.0
description: Four-state ADR lifecycle with mandatory Alternatives Considered, immediate <=500-word breaking-change upgrade guides, and systemic escape postmortems
triggers:
  - "adr"
  - "postmortem"
  - "upgrade guide"
  - "breaking change"
  - "decision record"
  - "决策记录"
  - "复盘"
  - "升级指南"
agents:
  - planner
  - reviewer
---

# Decision ADR, Upgrade Guide & Postmortem Protocol

Record architectural decisions so rejected options stay rejected, write breaking-change upgrade paths immediately, and convert systemic escapes into automated gates.

## 1. Four-State ADR Lifecycle

Store architecture decision records in path-encoded lifecycle directories under `.agents/notes/{proposed,implemented,rejected,archived}/yyyy-mm-dd-topic.md` (or `docs/adr/`):

| State Directory | Required `Status:` Line | Authoring Rule |
| --- | --- | --- |
| `proposed/` | `Status: proposed` | Active design proposal under review. |
| `implemented/` | `Status: implemented` | Delivered reality written in present tense; remove `Proposal`, `Implementation Plan`, `Acceptance Criteria`, and `TBD` draft prose upon merge. |
| `rejected/` | `Status: rejected` | Keep only when the record prevents repeating an attractive mistake. |
| `archived/` | `Status: archived` | Frozen historical snapshot; never edit after archival. |

### Mandatory ADR Sections

1. **Title & `Status:`** matching the directory state.
2. **`## Decision`** — concrete contract, owning module, and invariants.
3. **`## Alternatives considered`** — every option that lost and the exact reason it lost. Skipping this section invites repeated relitigation.

## 2. Immediate Breaking-Change Upgrade Guide (`<= 500` words)

When changing public CLI flags, API contracts, config schemas, or persisted file formats, write a guide under `docs/upgrade-guides/<version-or-topic>.md` in the **same change**—never defer to release day:

- **Word budget**: `<= 500` words (concise, scannable, action-first).
- **Required content**:
  1. What changed (before -> after).
  2. Who is affected.
  3. Exact migration commands or code edits.
  4. Verification command proving the upgrade succeeded.

## 3. Systemic Escape Postmortem

Write a postmortem under `docs/postmortem/<nnnn>-<topic>.md` only for escapes that are **subtle, systemic, and expensive to rediscover**:

1. **`## Executive Summary`** (30-second top summary: impact, root cause, prevention).
2. **Safety-Net Analysis**: Explain why every existing layer (types, static gates, tests, review) failed to catch the defect.
3. **Mandatory Prevention Link**: Link the exact new static gate (`scripts/workflow/verify-*.mjs`) or red-to-green regression test (`tests/...`) added to prevent recurrence.

## 4. Automated Verification Gate

Validate ADRs, postmortems, and upgrade guides with zero external dependencies:

```bash
node scripts/workflow/verify-adr-upgrade.mjs --dir .
node scripts/workflow/verify-adr-upgrade.mjs --negative-test
```

## Anti-Patterns

- Moving an ADR to `implemented/` while leaving `Status: proposed` or `TBD` sections intact.
- Recording a decision without `## Alternatives considered`.
- Deferring breaking-change migration steps until release day or exceeding 500 words with filler.
- Writing a postmortem that promises "be more careful next time" instead of linking a new automated gate or regression test.
