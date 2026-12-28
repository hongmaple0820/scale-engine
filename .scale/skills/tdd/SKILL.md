---
name: tdd
version: 2.0.0
description: High-signal TDD and staircase verification workflow favoring real components, red-test regression proof, and anti-bloat discipline
triggers:
  - "test"
  - "tdd"
  - "coverage"
  - "verification"
  - "regression"
  - "测试"
  - "单测"
  - "回归"
agents:
  - tester
  - implementer
---

# High-Signal TDD & Verification Workflow

Guard high-cost silent regressions with real components and deterministic proof, without test bloat or mock theater.

## Core Testing Philosophy

1. **Tests guard high-cost regressions**: Concentrate automated tests on parsers/codecs, security & permission boundaries, persistence & migrations, concurrency/state-machine invariants, cross-platform paths, and a small set of **Golden E2E** journeys.
2. **Real components first**: Run tests against real local ports, real temporary directories, and real SQLite/event stores. Stub only uncontrollable external boundaries (LLMs, third-party HTTP APIs, clocks). Automated unit tests must never require live internet access.
3. **Prove the failure mechanism**: Every bug fix must include a regression test that turns **red** on the broken mechanism and turns **green** only after the root-cause fix. Snapshots alone can freeze broken output as "passing" and do not substitute for behavioral assertions.
4. **Hardcode expected outputs**: Never copy production helpers into tests to compute expected values—expected results must be independent and explicit.

## RED -> GREEN -> REFACTOR Cycle

### 1. RED Phase

1. Write the smallest deterministic test expressing the contract or reproducing the defect.
2. Assert observable external state (return contract, persisted file/DB row, emitted event, error code), not internal call choreography.
3. Run the focused test and confirm it fails for the exact expected reason.

### 2. GREEN Phase

1. Implement the minimal root-cause fix at the owning scope (**Widest First**).
2. Re-run the focused test until it passes with zero skipped assertions.
3. Keep unrelated refactoring out of the green pass.

### 3. REFACTOR Phase

1. Tighten types (`Branded<T>`, discriminated unions + `assertNever`), remove duplication, and ensure deterministic disposal/teardown.
2. Verify all focused tests remain green and leave zero leaked handles, timers, temp files, or child processes.

## Verification Cost Staircase

Match verification evidence to the change's blast radius. Run locally in ascending cost order; let CI own full OS/Node matrices:

1. **Static & Lint Gates**: `typecheck`, `lint`, `docs:health`, `learning:health`, and repo `verify-*` checks (any new static gate must include a negative self-test).
2. **Focused Unit & Contract Tests**: Run affected unit, schema/protocol parity, and registry disposal tests.
3. **Built-Artifact Smoke**: Run the compiled entrypoint (`dist/` / `lib/`) under plain `node` (not `tsx` or dev wrappers) to catch packaging, ESM, and runtime failures hidden in dev mode.
4. **Real Integration / Golden E2E**: Assert post-action state (DOM/HTTP/DB/files), attach `pageerror` + `console.error` fail listeners, eliminate hardcoded sleeps (`waitForTimeout`), and run background/non-intrusive browser sessions.
5. **Performance Contracts (Isolated)**: Place perf tests in dedicated `*.performance.test.*` files using deterministic operation counts (frames, publishes, registrations, allocations) or thermally controlled alternating A/B benchmarks. Never assert wall-clock milliseconds inside normal unit tests.

## Gate Maturity & Reliability Discipline

- Promote new gates or E2E suites through `experimental -> soak (zero unexplained flake) -> blocking`.
- Deleting or weakening assertions invalidates prior green status (Audit Retire) and requires re-verification.
- Report exact commands run and observed exit codes/outputs; label anything unrun as **Not Checked** with its reason.

## Forbidden Test Anti-Patterns

- [ ] No `it.skip` / `.only` left in committed suites.
- [ ] No asserting mock call constants or private implementation details.
- [ ] No copying production code to calculate expected values.
- [ ] No wall-clock timing assertions (`expect(elapsedMs).toBeLessThan(...)`) in standard unit tests.
- [ ] No static DOM/class-name assertions pretending to cover visual layout or responsive overlap.
- [ ] No live external network calls in unit tests.
- [ ] No fire-and-forget teardown that leaks processes, open ports, or temp directories.
