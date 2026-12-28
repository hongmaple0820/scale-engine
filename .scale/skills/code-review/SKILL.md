---
name: code-review
version: 2.0.0
description: Enterprise Anti-Slop code review covering boundary trust, type safety, ratchet gates, copy hygiene, and honest verification
triggers:
  - "review"
  - "check"
  - "quality"
  - "audit"
  - "anti-slop"
  - "评审"
  - "审查"
agents:
  - reviewer
---

# Code Review Checklist

Review every change for root-cause soundness, strict boundary validation, honest verification, and zero regression debt before merge.

## Review Discipline

- **Diff surface equals review surface**: Reject opportunistic refactors outside task scope and hand-edited generated artifacts (edit the source and run its generator).
- **Evidence-backed findings**: Every finding must cite `relative/path:line` and the concrete failure mechanism.
- **Four-state honest reporting**: Classify every inspected area explicitly as **Checked — No Findings**, **Fixed**, **Unfixed**, or **Not Checked (reason)**. Never report pass without observed command output.

## 1. Boundary Trust & Anti-Slop Coding

- [ ] **Strict validation at real external boundaries only**: User input, HTTP/WS/IPC payloads, config files, filesystem, DB/persistence deserialization, LLM JSON output, external subprocesses, and native FFI are validated strictly.
- [ ] **No over-defense on trusted internal paths**: Same-process paths already guaranteed by static types or upper contracts are trusted directly—no speculative null chains, fake fallbacks, dead retry loops, or out-of-spec clamping.
- [ ] **Fail loud**: Configuration errors and invariant violations throw at the earliest parse point; never silently swallow or return fabricated empty success.
- [ ] **Clean `catch` discipline**: No silent empty `catch`. Any intentionally ignored `catch` names the error, explains why in one line, and wraps a single statement.
- [ ] **No type degradation**: Zero new `any`, `as unknown`, or nested ternaries; closed union `switch` statements end with `assertNever`; opaque cross-boundary IDs use branded types where applicable.
- [ ] **Explicit ownership & teardown**: Defaults resolved once at owner entry (`resolve(request) -> Spec`); registrations/listeners return disposers; teardown awaits true quiescence instead of fire-and-forget.
- [ ] **High-signal comments only**: Comments explain **Why**, invariants, or edge pitfalls in one concise line. Reject comments that narrate What the code does, dump reasoning stories, or leave iteration tags (`Phase 2`, `W14`, `CR-123`).

## 2. Architecture, Ratchet Debt & Hygiene

- [ ] **Seam & platform isolation**: OS/vendor/provider quirks stay inside boundary adapters; shared domain code does not accumulate environment `if/else` branches.
- [ ] **Ratchet baseline enforced**: Existing registered baseline debt only shrinks; zero new violations against repo standards or static gates.
- [ ] **Cohesive sizing without wrapper bloat**: New responsibilities split along natural cohesion boundaries; reject both god-file growth and pointless single-forwarding wrappers.
- [ ] **Public API contracts**: Prefer `Promise` / `AsyncIterable<Event>` over callback parameters; preserve backward compatibility or include a `<= 500`-word upgrade guide in the same change.

## 3. Security & Data Boundaries

- [ ] No hardcoded secrets, tokens, cookies, or PII in code, logs, diagnostics, URLs, fixtures, or frontend storage.
- [ ] SQL uses parameterized queries; no XSS or unescaped HTML injection.
- [ ] Subprocesses use argument arrays (`shell: false`), bounded stdout/stderr buffers, and explicit timeout/cancellation handling.
- [ ] Auth, authorization, and high-risk confirmation surfaces fail closed and cannot be bypassed by untrusted themes, plugins, or external callers.

## 4. Test Signal & Anti-Cheat Gate

- [ ] **No test cheating**: Block `it.skip`, `.only`, weakened assertions, or `eslint-disable` added to silence genuine defects.
- [ ] **Bug fixes prove red-to-green**: Regression tests genuinely fail against the broken mechanism and pass with the fix.
- [ ] **High-signal assertions**: Expected values are hardcoded (never copied from production helpers); no asserting mock call constants; no wall-clock timing assertions inside normal unit tests; no static DOM class checks substituting for visual/layout checks.

## 5. Honest UX & Copy Slop Checklist

Apply to UI copy, error messages, docs, comments, and commit messages:

- [ ] **Honest status claims**: "Verified / completed / protected" reflects real observed results, never optimistic pre-claims; async actions distinguish **dispatched** from **effective**.
- [ ] **No AI slop**: Strip false contrasts ("not A, but B" when nobody raised B), empty reassurances ("rest assured", "seamlessly", "gracefully", "reliably"), obvious UI narration ("click the button below"), and redundant filler.
- [ ] **Actionable errors**: Error messages state **what failed + next recovery step**; verbose details go to logs.
- [ ] **Chinese UI verbs**: Action controls use clear two-character verbs (`询问/查看/修改/选择/填写/停止/更换`), avoiding clipped single-character verbs (`问/看/改/选`).

## Severity & Verifier Rules

| Level | Action |
|-------|--------|
| CRITICAL | Block merge immediately (security, data loss, silent corruption, test cheating, unverified pass claims) |
| HIGH | Fix before merge (invariant violation, boundary validation gap, ratchet regression, broken teardown) |
| MEDIUM | Fix or explicitly track with owner and reason |
| LOW | Optional polish |

Reject and return to author when:
- Any claim lacks relative path + line numbers or real command output.
- New mechanical rules were added only as prose without a gate or test.
- Two consecutive rejections on the same slice occur — escalate to coordinator/architect.
