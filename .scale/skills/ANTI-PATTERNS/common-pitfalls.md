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
- Treating identical Vercount numbers on two sites as a bug without checking hostnames: site_pv/site_uv are keyed by hostname, so GitHub Pages mirrors under the same `*.github.io` account share counts even when paths differ.
- Fetching GitHub star count from `api.github.com/repos/...` alone on a static site: anonymous limit is 60 req/hour per IP, so shared egress returns 403 and the card shows `—` for real visitors. Primary must be shields.io server-cached JSON (`img.shields.io/github/stars/<owner>/<repo>.json`), with GitHub API only as fallback; gate both endpoints.
- Using a fixed `@media (max-width:...)` breakpoint to collapse a bilingual nav: English nav is ~1.5x wider than Chinese, so at 1440px the `white-space:nowrap` items get squeezed and paint over the right-side buttons while `header.scrollWidth` stays unchanged (overflow is still inside the header box). Collapse by measured `nav.scrollWidth > nav.clientWidth`, re-check on language switch + `document.fonts.ready`, and gate with a real browser in both languages.
- Leaving i18n-exposed flex children at default `min-width:auto` or fixed `flex:0 0 <px>` / `min-width:<px>`: long English strings / paths / URL tokens refuse to wrap and overflow or clip the brand name. Give containers `min-width:0`, secondary text `text-overflow:ellipsis`, free text & list items `overflow-wrap:anywhere`, and keep the primary name `flex:0 0 auto`.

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
- Shipping telemetry as a floating HUD or footer strip when the product asks for an overview card — floating cards cover content and compete with quick-jump controls on narrow screens.
- Hardcoding or localStorage-inflating GitHub star counts; the public API value must be read from `stargazers_count` with a neutral `—` fallback.

## Prevention

- Follow phase verification gates
- Use checklists religiously
- Document anti-patterns encountered
- Add to this file when discovered
