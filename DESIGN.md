# SCALE Studio — Design System (`DESIGN.md`)

> Synthesized from `awesome-design-md/linear.app` visual craft discipline and `ui-ux-pro-max` UX/accessibility acceptance gates.
> Single source of visual truth for SCALE Studio (`dashboard/mcp-app/src/styles.css`).

## 1. Visual Direction & Personality

- **Aesthetic**: High-craft technical studio — dense, calm, precise, hairline-bordered panels inspired by Linear, tailored for AI agent governance and multimodal self-media creation.
- **Zero Noise**: Quiet-by-Default status surfaces; no decorative gradients or pulsing badges unless an async task is actively running.
- **Dual Theme Parity**: Warm paper **Light Mode** (`#faf9f7`) and eye-friendly charcoal **Dark Mode** (`#121316`) plus **System** auto-tracking.

## 2. Semantic Color Tokens

| Token | Light Mode | Dark Mode | Purpose |
| --- | --- | --- | --- |
| `--surface-0` | `#faf9f7` | `#121316` | App canvas background |
| `--surface-1` | `#ffffff` | `#191b20` | Primary cards, topbar, drawers |
| `--surface-2` | `#f3f2ee` | `#1f2228` | Sidebar rail, subtle insets, table header |
| `--surface-3` | `#e7e5df` | `#2a2e37` | Scrollbars, hover tracks, dividers |
| `--ink-1` | `#18181b` | `#f1f2f5` | Primary headings & data (contrast ≥ 12:1) |
| `--ink-2` | `#52525b` | `#a1a5b2` | Secondary body & descriptions (contrast ≥ 5.5:1) |
| `--ink-3` | `#71717a` | `#737887` | Tertiary labels & metadata (contrast ≥ 4.5:1) |
| `--line-1` | `#e6e4de` | `rgba(255,255,255,0.09)` | Primary hairline border |
| `--line-2` | `#efede8` | `rgba(255,255,255,0.05)` | Inner row / table divider |
| `--brand` | `#0f766e` | `#14b8a6` | Single primary accent (CTAs, active nav, focus rings) |
| `--brand-hover` | `#0d5e58` | `#2dd4bf` | Hover state for primary controls |
| `--brand-soft` | `rgba(15,118,110,0.09)` | `rgba(20,184,166,0.13)` | Active backgrounds & soft badges |
| `--ok` | `#059669` | `#34d399` | Success / verified / gate pass |
| `--warn` | `#b45309` | `#fbbf24` | Attention / conflict / skipped / yellow card |
| `--danger` | `#dc2626` | `#f87171` | Blocked / failed / destructive action |

## 3. Typography & Numeric Discipline

- **UI Font Stack**: System Chinese-friendly sans (`-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei UI", "Inter", "Segoe UI", sans-serif`) — zero external CDN fetches (single-file MCP App bundle requirement).
- **Mono / Numeric Stack**: `ui-monospace, SFMono-Regular, Menlo, Consolas, monospace` with `font-variant-numeric: tabular-nums` on all KPIs, byte counters, pagination ranges, durations, and table numbers.
- **Scale**:
  - Topbar brand / Drawer titles: `14px–15px` `font-weight: 650–700`
  - Card titles: `14px` `font-weight: 650`
  - Body / Table cells: `12.5px–13px` `line-height: 1.5`
  - Metadata / Pills / Monospace paths: `11px–12px`

## 4. Layout, Density & Responsive Grid

- **Spacing Scale**: `4 / 8 / 12 / 16 / 24px` increments.
- **Multi-View Support**: Every major collection (`已装技能`, `开放云市场`, `自媒体流水线`, `Artifacts`, `AgentOS 任务`, `媒体输出画廊`) provides persisted `grid` / `list` / `table` switching via `ViewModeToggle`.
- **Pagination Everywhere**: No arbitrary hard truncation (like `.slice(0, 120)`). Every list uses `PaginationBar` with range summary (`第 X–Y 项 / 共 Z 项`), page size selector (`12 / 24 / 48 / 96`), ellipsis navigation, and quick-jump.
- **Breakpoints**:
  - Desktop `>= 1024px`: full multi-column grids, sticky sidebar rail, compact tables.
  - Tablet `<= 960px`: 2-column / stacked workbench rails, horizontal scroll confined inside `.table-wrap`.
  - Mobile `<= 640px`: single-column cards, wrapped toolbars, zero document-level horizontal overflow.

## 5. Interaction, Motion & Async Feedback Rules

- **Non-Blocking Feedback**: Long-running operations (Skill installs, batch updates, Cloud Sync, Content generation) run with per-item inline progress + global collapsible `ActivityProgressDock` instead of locking unrelated UI controls.
- **No Silent Failures**: Every error or skipped target surfaces a structured receipt and clear next action (e.g. "已跳过：已存在同名技能 — 勾选覆盖重试").
- **Motion Curve**: `160–220ms cubic-bezier(0.2, 0.8, 0.2, 1)` on `transform` / `opacity` / `border-color` only.
- **Reduced Motion**: Respect `@media (prefers-reduced-motion: reduce)` globally.

## 6. Accessibility Acceptance Checklist (`ui-ux-pro-max`)

- [x] Visible `:focus-visible` ring (`2px solid var(--brand)`, `offset: 2px`) on every interactive element.
- [x] Semantic `aria-label`, `aria-pressed`, `aria-current="page"`, and `role="status"` / `aria-live="polite"`.
- [x] Color is never the sole indicator — every status pill pairs tone with icon or explicit text label.
- [x] Destructive actions require explicit confirmation drawer/dialog (`ConfirmDialog` / preview step).
- [x] Single-file HTML bundle invariant: zero external `<script src="http...">` or CDN stylesheets.
