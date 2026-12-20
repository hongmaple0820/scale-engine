# Dashboard Daemon and Watchdog

SCALE dashboard should be treated as a resident Agent OS control plane, not as a one-off preview server. The dashboard daemon keeps the visual panel, Agent Control queue, Feishu/Lark routing UI, and runtime APIs reachable while agents run in the background.

## Quick Start

 For daily use, use the product-level entry:

```bash
scale open --dir .
scale smoke --dir .
```

`scale open` starts the resident watchdog and opens the Agent Control page. `scale smoke` verifies that the project is initialized, the dashboard health endpoint is reachable, and the Agent Control message loop can send, claim, complete, reply, and summarize a dry-run task.

For local development, build once before using the daemon directly:

```bash
npm run build
scale dashboard daemon ensure --dir . --port 3210 --json
```

Or use the project script on Windows:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/dashboard-service.ps1 ensure -ProjectDir . -Port 3210 -Json
```

Open:

```text
http://127.0.0.1:3210/#agents
```

The Agent Control page shows **Dashboard service** with supervisor PID, server PID, last heartbeat, restart count, login-task installation state, and log paths.

## Commands

```bash
scale open --dir .
scale smoke --dir .
scale dashboard daemon status --dir . --json
scale dashboard daemon start --dir . --port 3210
scale dashboard daemon ensure --dir . --port 3210
scale dashboard daemon restart --dir . --port 3210
scale dashboard daemon stop --dir .
scale dashboard daemon logs --dir . --lines 120
```

On Windows, install or remove the login task:

```bash
scale dashboard daemon install --dir . --port 3210
scale dashboard daemon uninstall --dir .
```

`install` writes a launcher under `.scale/artifacts/dashboard-service/dashboard-service.ps1` and registers a Windows Task Scheduler task named `SCALE-Dashboard-<project>`.

## Files

The daemon is project-scoped:

```text
.scale/artifacts/dashboard-service/
  status.json
  supervisor.pid
  server.pid
  daemon.log
  server.log
  dashboard-service.ps1
```

The service does not store Feishu/Lark app secrets. Feishu/Lark credentials stay in the machine-level `lark-cli` profile/keychain.

## Scope Model

The daemon uses three explicit scopes:

| Scope | Stored in | Examples |
| --- | --- | --- |
| Machine | `lark-cli` profile/keychain, OS task scheduler | Feishu/Lark app credentials, login task |
| Project | `.scale/integrations/`, `.scale/agents/`, `.scale/artifacts/dashboard-service/` | message route, selected platform/model/channel, queue files, daemon status |
| Session | `.scale/agents/messages/*.jsonl` | queued/claimed/completed messages, agent replies, evidence links |

Use one daemon per project/port when testing multiple projects. The dashboard can still display multiple project summaries, but Agent Control writes to the selected project so remote coding queues do not bleed across workspaces.

Use one session per active agent runtime when testing multiple agent platforms. Codex, Claude Code, Hermes, OpenClaw, and other adapters can share the same visual panel while keeping separate sessions and queue ownership.

## Hook Integration

The repository registers a Claude Code `SessionStart` hook:

```text
.claude/hooks/dashboard-service-ensure.sh
```

The hook calls `scripts/dashboard-service.ps1 ensure` when PowerShell is available. It is intentionally non-blocking: failures are written to `.scale/artifacts/dashboard-service/session-start-hook.log` and do not stop the coding agent from starting.

Use hooks as a lightweight self-healing trigger. Use the daemon as the real resident service.

## Blank Page Troubleshooting

If the browser opens a blank page:

1. Check the lightweight health endpoint:

   ```bash
   scale smoke --dir .
   ```

2. Check daemon status:

   ```bash
   scale dashboard daemon status --dir . --json
   ```

3. Restart the watchdog:

   ```bash
   scale dashboard daemon restart --dir . --port 3210
   ```

4. Read logs:

   ```bash
   scale dashboard daemon logs --dir . --lines 120
   ```

The dashboard root page uses a lightweight bootstrap so the HTML can render even when heavy capability, topology, knowledge, or metrics endpoints are slow. Those panels load asynchronously after the app starts.

## Browser Verification

The SPA shell has no unit-test coverage, so behavioural changes to `dashboard/web/src/App.vue` must be verified in a real browser:

```bash
npm run build
node verify-dashboard-browser.mjs
```

The script starts `DashboardServer` against a throwaway project directory (so seeded messages never touch the real `.scale`), loads the SPA shell once, then drives every page through the app's own `hashchange` routing. It asserts:

- every page renders and produces no JavaScript errors;
- the Agent Control console keeps the plain message list on a small session, and switches to the windowed `n-virtual-list` above the 50-message threshold.

Two environment prerequisites are worth knowing:

- Run it with the Node version in `.nvmrc` (24). `better-sqlite3` in `node_modules` is compiled for that ABI; a mismatched runtime turns the Agent OS workbench endpoint into a slow native-module failure instead of a clean result.
- The script launches Chromium with `--no-proxy-server`. Dev boxes that export `http_proxy` would otherwise route `localhost` through the proxy and every navigation would time out.

The screenshot is written to `.agent/logs/dashboard-e2e/dashboard-overview.png`. Keep runtime artifacts out of the repository root — the `root-artifact-placement` docs-health gate fails on any image or archive left there.

### Fixed: slow first paint from capability probing

`/api/v1/workbench` used to sit in the bootstrap snapshot, and building it called `inspectToolCapabilities`, which shells out to `where.exe <tool>` plus `<tool> --version` for **every** catalog entry on **every** request with no caching. On a machine with many CLIs installed that cost roughly 10 seconds and blocked the root HTML response.

Both fixes are in place:

- `/api/v1/workbench` is no longer part of the synchronous bootstrap snapshot; the SPA fetches it when the Agent OS page opens.
- `inspectToolCapabilities` is memoized per input signature with a 60s TTL. A caller that must observe a tool installed moments ago passes `fresh: true` (or calls `clearToolCapabilityCache()`).

Measured on the development machine (Windows, ~20 catalog entries, 13 installed CLIs):

| Measurement | Before | After |
| --- | --- | --- |
| Root HTML first paint (server) | ~10000 ms | ~540 ms |
| Root HTML first paint (browser, domcontentloaded) | 6200-30000 ms | ~790 ms |
| `/api/v1/workbench` first call | ~9500 ms | ~9500 ms (unchanged; the probe is genuinely slow) |
| `/api/v1/workbench` repeat call | ~9500 ms | ~64 ms |

The first Agent OS page visit still pays one probe pass, so the page shows its loading state while the data arrives. Do not "fix" that by warming the cache eagerly at server start: the probe is `spawnSync`-based, so warming blocks the event loop for the same duration and pushes the stall onto every request during startup (measured: browser first paint regressed from 787 ms to 6209 ms with an eager `setImmediate` warm-up).

### Unified Studio Performance, Pagination, Cloud Sync & Self-Media Workbench

SCALE Studio (`dashboard/mcp-app`, design tokens in `DESIGN.md`) adds:

- **Slim state, persistent disk caches & server-side skill pagination**: `GET /api/app/state?slim=1` cuts the initial payload from ~2.4 MB to ~391 KB with `ETag` / `304 Not Modified` negotiation and 15s revision-keyed micro-caching. Persistent disk caches for `SkillHubManager` (`~/.scale/cache/skill-hub-index.v1.json` with normalized `scaleDir` keys + non-blocking `reconcileSkillHubAsync` incremental validation), `MemoryProviders` (`~/.scale/cache/gbrain-health.v1.json`), `WorkflowFacade` (`.scale/cache/topology-summary.v1.json`), and `HostWorkspaceScanner` (`~/.scale/cache/host-discovery.v1.json`) bring cold-restart `GET /api/app/state?slim=1` from **4,364.8 ms down to 389.2 ms** (**11.2x**), warm cache hits to **7.9–16.0 ms**, `304` responses to **1.6 ms**, and `GET /api/skills/hub/query` to **2.6 ms** per page.
- **Multi-view, pagination & Pill-density discipline**: Unified `PaginationBar` and `ViewModeToggle` (`grid` / `list` / `table`) across all 12 primary Studio surfaces (Skills Hub, Cloud Skill Market, Self-Media Pipeline, Artifacts, AgentOS Tasks, Media Galleries, MemoryBrain, Prompt Library, Shield Observations, WeChat Drafts, Learning Distillation, Host Agent Matrix, Plugin Fleet, Native Host Sessions, Project Documents & Asset Gallery, Model Discovery, Governance Rules & Evolution, Workspace Findings, and IM Outbox Receipts), enforcing **≤ 3 pills per card/row** across all 12 primary routes plus `ConfirmDialog` safety guards on every destructive/reset/unsaved-switch action.
- **4-stage skill install progress & recovery**: `SkillInstallTracker` + `ActivityProgressDock` track `fetch → audit → write → ledger` progress, persist recent receipts across page reloads, and expose one-click overwrite retry for skipped existing targets.
- **Zero-config E2EE Cloud Sync**: `/api/sync/*` and `#sync` support Folder (OneDrive/iCloud/Nutstore), WebDAV, S3/R2, and Git private repos with Base-Ancestor 3-way merge, AES-256-GCM encryption, pre-pull snapshots, portable packs, and debounced `autoSyncOnChange`.
- **Grouped navigation & first-screen 3-column Desk**: 224px grouped left sidebar (`总览 / 内容创作 / 能力与资产 / 系统配置`) replaces the old 8–10 top sub-tab strips; dedicated views render zero top sub-tabs and cluster views stay ≤ 5 tabs. The Editorial Desk (`#wechat`) uses a 3-column first-screen layout (collapsible topic/draft rail, distraction-free Markdown editor, and 4-tab preview/gate/adapt/wizard inspector) under warm paper light (`#faf9f7`) and charcoal dark (`#121316`) tokens.
- **Closed-loop Self-Media & Canvas (Sprint 1)**: Creating a topic in `#pipeline` materializes a `.scale/content/wechat/<slug>.md` draft; Desk supports full 14 `wewrite` / `ai-social-media` inline themes with live font-size/line-height controls, platform-native previews (Xiaohongshu cards, X threads, Zhihu/Juejin/video-script), inline AI co-writing (De-AI rewrite, title/digest extraction, 4-piece ending, Agent refine dispatch), and full draft library CRUD (`delete_wechat_draft` + `ConfirmDialog`). Image/Video/Canvas tracks use cascading `ModelDropdown` selectors, Image embeds an `InlinePosePicker` (17-joint FK skeleton injection), ComfyUI includes an Agent control bridge, and Canvas supports edge-role editing, edge disconnect, and pinned Identity Anchors.
- **Cross-OS Desktop Control & Expanded Standards Templates**: `src/capabilities/OsPlatformProfile.ts` + upgraded `WinNativeBridge.ts` & `ComputerCapability.ts` unify Windows (`win-native-mcp` v0.2.0: 7 tools including single-RPC `act`, `role` COM filter, `region` 1:1 crop, array `rect` & `virtual_screen` parsing), macOS (`MacNativeBridge` with `AXSecureTextField` isolation, global shortcut guard, and permission hints), and Linux (`LinuxDesktopBridge` auto-detecting Wayland Portal/PipeWire, X11, and headless + WSL). `#standards` adds configurable **Agent 称呼 & 用户称呼** addressing (`extractPersonaAddressing`/`upsertPersonaAddressing`), 8 persona templates, and 28 categorized project ruleset templates spanning 14 languages/runtimes, architecture, and business domains.
- **Mobile-Native Shell, Encrypted Vault Hub & Human+AI Learning Academy**: Responsive shell (`<= 768px`) collapses the topbar to a single `52px` row, hides the desktop sidebar for full-width content, and adds a 5-tab `MobileBottomNav` + slide-out `MobileNavDrawer` with `100dvh` and `env(safe-area-inset-*)`. `#vault` (**凭据保险库**) manages SSH, Cloud, Website, API Key, Database, `.env`, and Secure Note entries with local AES-256-GCM encryption (`VaultCatalogStore`), 15s auto-masking reveal, 24-char strong secret generator, zero-plaintext AI prompt builder, and `CloudSyncEngine` E2EE roaming. `#academy` (**认知成长台**) pairs SM-2 spaced repetition active recall, 3 starter learning roadmaps, Feynman + Socratic AI coaching prompts, and bidirectional `MemoryBrain` promotion.
- **QQ Official Bot API v2, Full-Modality Model Hub & Cloud Sync Hardening (Sprint 3)**: Multi-IM expands to **8 platforms** with official QQ Bot API v2 (`bots.qq.com/app/getAppAccessToken`, `/gateway/bot` WebSocket + Ed25519 Webhook dual mode, group/C2C/guild routes, sandbox toggle, QR onboarding to `q.qq.com`) alongside plain-text error preservation for Slack/Discord and missing `chat_id` pre-checks for Telegram. Model Providers (`#providers`) upgrade to a **5-modality hub** (`llm` / `image` / `video` / `audio` / `embedding`, 15 presets including Anthropic, DeepSeek, OpenRouter, Ollama, and per-modality default routing + Anthropic `x-api-key` probing). `CloudSyncEngine` adds an exclusive `.sync.lock` concurrency guard, lossless field-level 3-way JSON merging (`tryThreeWayJsonMerge` + `base-cache/`), 15s WebDAV/S3 timeouts, S3 `canonicalUri` slash normalization, and Git token redaction.
- **AIDE Resource Governance, Topology & Dual-Layer Standards (Sprint 2)**: `#documents` is upgraded to **项目资源治理 (AIDE)** with draggable sidebar width, editor/preview split ratio, and workspace height resizers (persisted in `localStorage`), multi-format safe online editing (Markdown, TypeScript/JS, JSON, YAML, HTML, CSS, SQL, Python, Go, Rust, Shell, etc. while blocking secrets/binaries), one-click copy full text, and single-file download (`?download=1`). `#topology` fixes legacy CSS variables and adds Chinese architectural layer filters, search, and clickable upstream/downstream drill-down. `#standards` strictly separates **全局个人规范** (`~/.scale/custom-standards/rules.local.md`) from **当前项目独立规范** (`<project>/.scale/custom-standards.md`) with 7 built-in persona & project ruleset templates.
- **Theme-matched boot splash**: `BootSplash` plays a 5.4s vector line-draw emblem & 5-stage live telemetry boot choreography on launch (synced to warm paper `#faf9f7` light and charcoal `#121316` dark tokens via zero-flash inline theme boot), supports instant skip via button / `Esc` / `Space` plus replay from `Ctrl+K`, and auto-skips under `navigator.webdriver` unless forced with `?boot=1`.
- **Playwright verification**: `npx vitest run tests/dashboard/studio100xE2e.test.ts` exercises end-to-end closed loops (including boot splash >=5s + skip, market reinstall/overwrite, pipeline→desk→publish prefill→adapt writeback, `ConfirmDialog` delete guards, and `1440px` / `768px` / `390px` × light/dark zero-overflow parity).
