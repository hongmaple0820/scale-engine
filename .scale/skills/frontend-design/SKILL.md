---
name: frontend-design
version: 1.1.0
description: Production frontend design workflow (incl. zero-build static sites)
triggers:
  - "frontend"
  - "ui"
  - "ux"
  - "responsive"
  - "static site"
  - "navigation"
  - "search"
agents:
  - designer
  - implementer
---

# Frontend Design

Use this skill when a task changes user-facing screens, layout, navigation, visual hierarchy, interaction states, or responsive behavior. Applies to app UIs and to the repository's zero-build static site under `docs/`.

## Workflow

1. Identify the primary user workflow and the first screen the user should see.
2. Reuse the existing design system, spacing, typography, and component patterns.
3. Define empty, loading, error, disabled, hover, focus, and success states.
4. Keep operational tools dense and scannable; avoid marketing-style hero layouts unless the task is explicitly a landing page.
5. Verify desktop and mobile viewports with screenshots or browser evidence.

## Zero-Build Static Site Playbook (docs/)

The marketing/docs site is plain HTML+CSS+JS with no bundler. Learn from the SCALE Engine site — these rules prevent the failures hit during the sponsor banner / global search / collapsible nav work.

### 1. Cache busting is mandatory for every asset change
- `index.html` references `site.css`, `site.js`, `sponsors.js`, `search-index.js` with `?v=` query strings. **Bump the `?v=` value in `index.html` every time you edit an asset**, or users get stale scripts from browser/CDN cache and report "button doesn't work" while the source is correct.
- When one feature touches several assets, bump them to the same fresh value (e.g. `20261222d`) so there is no mixed-version state.
- Verify the deployed site with a cache-buster: `curl "https://<host>/?cb=$(date +%s)"` and confirm the new `?v=` and the new markers are present. A plain `curl` may show a cached old `index.html` and mislead you — cache-buster is the source of truth.
- If a user reports "I followed your fix but it's still broken", before deep debugging: confirm they hard-refreshed (Ctrl+F5). CDN caches `index.html` itself for minutes.

### 2. i18n keys must be synchronized by construction
- This site's `I18N` object has `en` and `zh` dictionaries with **identical key sets**; a release gate fails if they diverge. When adding a UI string: add the key to BOTH sides in the same edit.
- Any new `data-i18n` attribute in HTML must have a key defined in `I18N.en`; any `getElementById` in JS must have a matching DOM id. The gate checks these literal references — a missing key renders a silent blank.
- Labels embedded in JS-generated HTML must go through the same `t.key` table; do not hardcode one language into `innerHTML`.

### 3. Build-time index for search / large content
- Never load all pre-rendered doc pages into the browser for search — one file (`changelog.js`) is >200 KB. Generate a lightweight index at build time (`scripts/docs/build-pages.mjs` → `docs/search-index.js`): split by h1–h4, strip `<pre>` code blocks, decode entities, cap each chunk (~700 chars) and cap high-volume docs (changelog/license).
- Keep the index as a single data source. If you add a site section, add it to the `SITE_SECTIONS` list in the build script, otherwise search cannot find it.
- Because the index is generated from source Markdown, document the regenerate command (`npm run docs:pages`) in the maintainer guide — editing generated files by hand is a dead end.

### 4. Narrow-screen navigation: collapse, don't hide
- A long flat nav (many peer anchors) does not benefit from a 2-level menu — there is no parent/child relation. Use a single toggle (hamburger) that reveals all items in a grid/wrap.
- Constraint from the release gate: the primary `.nav-links` must NOT use `display:none` in any `@media (max-width:...)`, and at least one such media query must keep `overflow-x:auto` as a fallback. Collapse with `max-height:0 + visibility:hidden + overflow:hidden`; toggle `.is-open` to expand. Keep `overflow-x:auto` on the collapsed rule purely as the gate-satisfying fallback.
- Drive the toggle with `aria-expanded` + `aria-controls`, close on: link click, outside click, Escape, and resize back to desktop. Localize the toggle label via `data-i18n`.
- **Gate checks CSS source text, not rendered pixels.** A rule can pass the gate while the menu is still invisible/overlapping. Always verify actual visibility at 1440/1120/900/820/620/600/390 with a browser script that checks each link's bounding box is inside the viewport and no horizontal page overflow.

### 5. Sponsor / affiliate placement
- Affiliate links carry `utm_source=affiliate` / `ref=` — treat them as paid placement. Label `[ SPONSORED ]` and add one-line disclosure (may earn a small commission, no extra cost, does not change features/license). Honest disclosure reads as a peer recommendation; hiding the relationship reads as an ad and costs trust.
- Keep sponsor data in a single source file (`docs/sponsors.js`) with bilingual copy; 1 sponsor → single banner, N sponsors → auto-rotate. Respect `prefers-reduced-motion` and pause on hover/hidden tab.

### 6. Overview social proof: telemetry + GitHub stars
- Put traffic stats and GitHub star count in `#overview` as **static cards**, not a floating HUD and not the footer. A floating card competes with quick-jump controls and hides content on narrow screens; the overview is where social proof belongs.
- Vercount's `vercount_value_*` span ids are a third-party contract: move the container only, never rename the ids. Site-level counts are keyed by **hostname** — GitHub Pages mirrors under the same `*.github.io` account share site_pv/site_uv even when paths differ; distinct primary subdomains are separate. Document this so "same numbers" is not misread as a bug.
- **Do not rely on the anonymous GitHub API alone** for star count: `api.github.com/repos/<owner>/<repo>` is rate-limited to 60 req/hour per IP, so shared/NAT egress (common in mainland China) hits 403 and the card permanently shows `—`. Use **shields.io server-cached JSON as the primary endpoint** (`https://img.shields.io/github/stars/<owner>/<repo>.json`, CORS `*`, `max-age=1800`, real `value`, may be `1.2k` shorthand), fall back to the public GitHub API `stargazers_count`, cache in `sessionStorage` for ~30 minutes, and only keep `—` + direct Star CTA when both fail. Never hardcode or inflate with localStorage.
- Gate both placements: `#sitePulse` / `#starPulse` inside `#overview`, no `#sitePulse` in `<footer>`, no floating HUD CSS, and **both** the shields.io primary and GitHub API fallback strings present in `site.js`.

## Evidence

- Screenshot or browser snapshot for changed screens, at desktop AND narrow widths.
- For nav changes: a script asserting every link is visible and within the viewport at each breakpoint, plus no horizontal overflow.
- For search: assert results render, keyword is highlighted, Enter opens the doc viewer with highlighted terms, and section results scroll into view.
- Console/network check when the page is interactive — classify 403s (e.g. public API rate limits) as unrelated to the feature under test, don't silence them.
- Confirm deployed `?v=` versions with a cache-buster request after CI finishes.

## Anti-Patterns

- No decorative card nesting.
- No text that explains how to use obvious controls.
- No single-hue visual theme unless it is already the product system.
- No final UI claim without viewport evidence.
- No asset edit without bumping its `?v=` version in `index.html`.
- No adding an i18n key to only one language.
- No claiming "feature broken" from a plain cached `curl` or a non-hard-refreshed browser.
- No `display:none` on the primary nav in a narrow media query (release gate fails).
- No floating telemetry HUD, no stats in the footer, and no hardcoded/faked GitHub star count.
- No loading large generated docs into the browser for search — index at build time.
