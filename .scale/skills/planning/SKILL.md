---
name: planning
version: 2.0.0
description: Enterprise architecture planning with Widest First, Capability Seams, Minimal Entropy, and 4-state ADR lifecycle
triggers:
  - "plan"
  - "design"
  - "architecture"
  - "adr"
  - "seam"
  - "规划"
  - "架构"
agents:
  - planner
---

# Architecture Planning

Design the owning structure and contracts before editing code.

## Core Design Principles

1. **Widest First**: Fix root causes and whole defect classes at their true owning scope. Settle structure before details; never patch symptoms locally.
2. **Minimal Entropy (SSOT)**: Every piece of state has one owner, one read path, and one authoritative definition. Never maintain parallel implementations or persist derivable fields.
3. **Correct by Construction**: Make illegal states unrepresentable through discriminated unions, exhaustive `switch` (`assertNever`), ownership, and control flow. Brand opaque cross-boundary IDs (`Branded<T>`) instead of raw `string`.
4. **Strict Upgrade**: Treat trade-offs as unsolved design problems until proven otherwise; avoid regressions in correctness, performance, or clarity.

## Step 1: Read-Only Discovery & Blast Radius

- Read the actual owning source files before proposing changes; cite repository-relative paths and 1-based line numbers.
- Record the top 3 risk files, core invariants that must not break, explicit **In Scope** and **Out of Scope (non-goals)**, and the exact verification commands.
- For multi-agent or cross-module work, assign non-overlapping file ownership lanes; merge edits touching the same file under one owner.

## Step 2: Capability Seam & Boundary Design

- Model replaceable capabilities as a 3-part seam: **Contract** (interface/schema) + **Provider** (driver/adapter) + **Consumer** (caller/tool). Extend via registries instead of hardcoding `if/else` branches into core loops.
- Push OS differences, vendor/LLM quirks, and runtime workarounds into dedicated boundary adapters; keep shared domain logic environment-agnostic.
- Resolve defaults explicitly once at the owner entry (`resolve(request) -> Spec`), never via hidden `?? default` deep inside execution paths.
- Keep public APIs free of callback parameters: return `Promise` (single result) or `AsyncIterable<Event>` (streams). Every registration or subscription must return a deterministic disposer.
- For persistent formats or wire protocols, evolve via immutable generations and adjacent migrations (`vN -> vN+1`); never mutate historical files in place.

## Step 3: Four-State ADR & Breaking-Change Discipline

For significant architectural or contract decisions, record an ADR using path-encoded lifecycle states (`.agents/notes/{proposed,implemented,rejected,archived}/yyyy-mm-dd-topic.md` or the repo's ADR directory):

- **Lifecycle states**:
  - `proposed`: Active design proposal awaiting alignment.
  - `implemented`: Delivered reality written in present tense (strip proposal/plan prose once merged).
  - `rejected`: Retained only when it prevents repeating an attractive mistake.
  - `archived`: Frozen historical record; do not edit after archival.
- **Mandatory section — `## Alternatives considered`**: Always document rejected options and why they lost, preventing repeated relitigation.
- **Immediate upgrade guide**: Breaking changes require a concise (`<= 500`-word) upgrade guide written in the same change, never deferred to release day.

## Step 4: Failure Paths, Idempotency & Control Boundaries

- Enumerate expected failures, explicit stable error codes (`UPPER_SNAKE_CASE`), and earliest fail-loud validation points.
- For async, remote, or agent-driven actions, distinguish **dispatched** from **effective** (verified by readback or new state), separate `ABORTED_BEFORE_DISPATCH` from `OUTCOME_UNKNOWN`, and require idempotency keys before retrying side effects.
- Define rollback/disable paths and human confirmation gates for `L` and `CRITICAL` tasks.

## Step 5: Atomic Task Breakdown & Verification Ladder

- Break work into ordered, minimal, testable slices with explicit acceptance criteria and dependencies.
- Match verification cost to blast radius: `static/lint -> typecheck/build -> focused unit & built-artifact smoke -> Golden E2E -> isolated perf/A-B`.
- Require a static gate (`verify-*` script with negative self-test) for any new mechanical rule.

## Output Artifacts

- `spec.md` — WHAT, WHY, invariants, and acceptance criteria
- `plan.md` — HOW: seam contracts, blast radius, failure/rollback paths, and verification ladder
- `tasks.md` — Ordered atomic slices with file ownership lanes
- ADR (`proposed` -> `implemented`) with `## Alternatives considered` when introducing or changing architecture/contracts

## Anti-Patterns

- Planning from memory without reading owning files and line numbers.
- Designing parallel fallback paths that duplicate state ownership.
- Adding a new rule only as prose when a static check or test can enforce it.
- Omitting `## Alternatives considered` or deferring breaking-change upgrade notes.
