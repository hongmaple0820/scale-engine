---
Phase: ALL
Purpose: Avoid common implementation mistakes
Triggers:
  - During any phase
  - Self-check before gates
Prerequisites:
  - Active implementation
---

# Common Anti-Patterns

## DEFINE Phase Pitfalls

- Vague requirements ("make it better")
- Missing acceptance criteria
- No rollback plan
- Assuming user context

## PLAN Phase Pitfalls

- Over-engineering
- Missing dependencies
- No parallel execution opportunities
- Ignoring existing solutions
- Skipping the lazy ladder: existing code -> standard library -> platform capability -> installed dependency -> minimal implementation

## BUILD Phase Pitfalls

- Writing code before tests
- Adding helper/adapter/manager files before proving reuse is not enough
- Adding dependencies before checking the standard library, platform capability, and installed packages
- Premature optimization
- Deep nesting (>4 levels)
- Large functions (>50 lines)
- Hardcoded values
- Mutation instead of immutability

## VERIFY Phase Pitfalls

- Testing only happy paths
- Skipping coverage analysis
- Ignoring performance baseline
- Missing edge cases
- Trusting a plain `curl` of a deployed site: CDN caches `index.html` itself, so you may read a stale page and misdiagnose a shipped fix as broken. Append `?cb=<timestamp>` to fetch the origin version.
- Claiming a UI fix works from CSS source/gate checks alone — gates check text, not rendered pixels. Verify real element visibility/bounding boxes in a browser at every breakpoint.
- Treating console 403s as caused by the feature under test — classify them first (e.g. public GitHub API rate limits on the guestbook/milestones are pre-existing and unrelated to search/nav).
- Editing generated site assets (`docs/pages/*.js`, `docs/search-index.js`, `docs/docs-manifest.js`) by hand instead of regenerating from source with `npm run docs:pages`.

## REVIEW Phase Pitfalls

- Skipping security checklist
- Ignoring N+1 queries
- Missing auth boundaries
- Hardcoded secrets

## SHIP Phase Pitfalls

- Committing without tests
- Missing rollback plan
- No monitoring after deploy
- Skipping staging verification
- Editing a static-site asset (`site.css`/`site.js`/`sponsors.js`/`search-index.js`) without bumping its `?v=` version in `index.html` — users keep the cached old file and report "it doesn't work" even though the source and CI are correct.
- Adding a UI string to only one language in a bilingual i18n table — the release gate fails on key-set mismatch, or the label renders blank. Add both `en` and `zh` in the same edit.
- Not hard-refreshing (Ctrl+F5) before debugging a "my fix didn't appear" report on a CDN-hosted page.

## Prevention

- Follow phase verification gates
- Use checklists religiously
- Document anti-patterns encountered
- Add to this file when discovered
