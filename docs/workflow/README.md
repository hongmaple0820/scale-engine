# SCALE Engine 仓库工作流

这里描述的是 `scale-engine` 仓库自身的工程化工作流，不是终端用户如何使用 `scale` CLI。

## 入口

- 新维护者先读 [GETTING_STARTED.md](../guides/GETTING_STARTED.md)
- 日常开发读 [DEVELOPMENT_WORKFLOW.md](../guides/DEVELOPMENT_WORKFLOW.md)
- 下一代百倍效能工程架构见 [NEXT_GEN_WORKFLOW_ARCHITECTURE.md](NEXT_GEN_WORKFLOW_ARCHITECTURE.md)
- 机器可读分支策略看 [../../.scale/workspace.json](../../.scale/workspace.json)

## 最小命令面

```bash
make preflight
make new-task NAME=workflow-adaptation LEVEL=M
make plan NAME=workflow-adaptation LEVEL=M
make explore FILES='AGENTS.md CLAUDE.md README.md package.json' MSG='main contradiction'
make gate-workflow
make gate-quality
make verify PROFILE=default
scale gates status --json
scale score task --changed --json
scale prompt optimize --input "raw coding request" --json
scale vibe-index
npm run serve
```

`npm run build` now builds the TypeScript CLI/runtime, Unified Preact Studio (`dashboard/mcp-app` via `scripts/release/build-mcp-app.mjs`), multi-host plugin bundles (`scripts/release/build-plugin-bundles.mjs`), and `dist/release-manifest.json`. For daily agent operation, run `scale open --dir .` to start the resident control plane and open Agent Control, then run `scale smoke --dir .` for one-command acceptance. The daemon keeps the Studio UI, Agent Control APIs, Feishu/Lark route panel, health endpoint, PID files, restart count, and logs online. `npm run serve` remains available for temporary previews and prints the concrete dashboard URL, normally `http://localhost:3210/`. If the port is already occupied, either stop the stale process or set `SCALE_DASHBOARD_PORT=auto`.

### SCALE 2.0 引擎命令

```bash
# Scale Shield — 钩子拦截
scale shield compile          # 编译策略 + 安装 hook
scale shield status           # 验证 hook 注册 + .scale/ 完整性
scale shield test             # 运行 allow/block 测试

# Scale Orchestrator — 编排守护进程
scale orch start              # 启动 daemon
scale orch status             # 查看状态 + workspace 列表

# Scale Cortex — 持续进化
scale cortex evolve           # 完整进化周期
scale cortex extract          # 提取 Instincts
scale cortex inject --minimal # 预览 runtime/AI OS 会消费的 SessionStart 注入
scale cortex promote --to-skill # 将高置信度本能晋升为脱敏 SKILL.md 技能包
scale cortex metrics --days 30 # 治理 ROI 报告

# Scale Skill Governance — 依赖锁与包门禁
scale skill lock              # 生成 .scale/skills.lock.json
scale skill audit --check-lock # 核查技能解析、过载根与 SHA-256 漂移
scale skill audit --package-dir <dir> # 审计外部 Skill 仓库质量与防泄漏
```

PowerShell:

```powershell
pwsh -NoProfile -ExecutionPolicy Bypass -File scripts/workflow/verify.ps1 -Profile default
```

See [GATES_AND_SCORE.md](GATES_AND_SCORE.md) for gate catalog visibility, architecture standards gate scope, and deterministic task scoring.

## Documentation and Artifact Health

`docs-health` is a blocking governance gate for maintained documentation, workflow configuration, and generated artifacts. It checks:

- maintained entry docs for merge markers, mojibake, replacement characters, and secret-like literals
- JSON syntax and duplicate keys in `package.json`, `.agent/project.json`, `.scale/verification.json`, and related governance files
- source/workflow/config changes that do not update any entry, workflow, guide, or start document
- root-level runtime artifacts such as screenshots, logs, traces, videos, and archives
- changed files that exceed `.scale/resource-policy.json` size limits
- internal Markdown links in maintained and changed docs

Run it directly with:

```bash
make verify-docs-health
node scripts/workflow/docs-health.mjs --json
```

`learning-health` is the companion gate for self-learning governance. It checks that repo-local reusable skills live under `.scale/skills/`, release packages include those skills and the learning gate script, memory provider routing still requires evidence, and default/CI verification profiles run the learning gate. The canonical `.scale/skills/{planning,code-review,tdd}/SKILL.md` skills (`v2.0.0`) enforce Widest First capability-seam planning with 4-state ADRs, Anti-Slop boundary-trust code review with ratchet debt and copy hygiene, and high-signal real-component TDD with a cost-matched verification staircase.

Storage and disk-cleanup requests route through the bundled `storage-analyzer` skill under `.scale/skills/storage-analyzer`. The workflow treats it as a recommended capability with required read-only scan evidence, generated report evidence, and an explicit cleanup-confirmation boundary; destructive cleanup remains a user-confirmed action, not an automatic workflow step.

Hook-sensitive CLI commands must stay safe in agent hook contexts. `scale gate before-stop` defaults to a hook-safe fast path that does not initialize the artifact engine; use `scale gate before-stop --enforce` only in explicit verification flows such as preflight or manual release checks.

Adapter hook pipelines must preserve enough Bash metadata for verification evidence. `scale gate post-tool` records recognized lint, test, build, preflight, typecheck, and verify commands as runtime evidence and emits `verification.recorded`; `before-stop` relies on that event or the runtime evidence ledger to avoid false "claimed complete without verification" loops after edits.

`G8` runs the full docs-health gate and writes `.agent/logs/docs-health/g8-docs-health-report.json`. `docs:health` includes `site-release-sync`: it fails when `package.json`, `docs/releases.js` `current` and the latest `CHANGELOG.md` version section (including date) drift apart, when roadmap `zh` / `en` key trees, status enums, IDs or `ROADMAP.md` bilingual titles diverge, when website roadmap filter controls or the read-only GitHub Milestones mirror (`#milestoneSync` DOM, REST endpoint / milestones link, load functions, 15 `milestone*` i18n keys) are missing, or when narrow-viewport media queries hide the primary navigation (`.nav-links`) or drop its horizontal-scroll fallback, or when the fixed quick top/bottom jump controls (`#quickJump` / `#jumpTop` / `#jumpBottom`, bilingual labels, reduced-motion handling, print hiding) are missing. The `release-deployment-coupling` gate keeps the v2.9 dual-host deployment contract honest: it checks the pinned Wrangler spec, Secrets workflow variables, the `docs/site-links.js` single source of truth, both footer entries (`#siteLinks` with `data-site-link="primary"` / `"mirror"`), both URLs in READMEs and the release guide, and the `deploy:*` / `secrets:dry` one-click scripts. `G17` runs the link-health subset and writes `.agent/logs/docs-health/g17-link-health-report.json`. `npm run release:check` runs `npm run learning:health` and `npm run docs:health` before typecheck, lint, tests, smoke checks, build, package smoke, audit, diff hygiene, and package dry-run.

`npm run smoke:package` verifies that npm pack includes critical `dist/cli/*` command modules and that hook-sensitive commands such as `scale gate before-stop` and `scale meta-governance` start from the built package without creating `scale.db`.

GitHub source CI, published-package gate checks, and tag-based publish workflows also run `npm run learning:health` and `npm run docs:health` so Linux/macOS CI and release automation enforce the same documentation, artifact, skill-source, and memory-evidence policy as local verification.

### GitHub Actions CI Policy

Repository GitHub Actions follow the `dev -> master` branch policy from `.scale/workspace.json`. Source and package gate workflows run on pull requests and pushes to `dev` or `master`; no workflow should target a non-existent primary branch.

Every workflow must define explicit `permissions` and `concurrency`. Push and pull request checks cancel older in-progress runs for the same ref, while release and scheduled baseline jobs do not cancel in-progress runs because they publish or write baseline evidence.

Source CI runs learning health, docs health, lint, typecheck, build, tests, a high-severity production dependency audit, and the source fast-lane preflight before changes can land. The workflow is split into fan-out jobs: `check` gives the first lint/typecheck signal, `build` uploads the source `dist/` artifact, `test` and source `gate` consume that artifact on the OS matrix, and `audit` runs independently after `check`.

Coverage enforcement is a separate PR and `master` workflow. It runs `npm run coverage`, relies on Vitest coverage thresholds, appends a coverage table to the step summary, and uploads the generated coverage report as evidence.

Published-package gates install the package version declared in `package.json` first, then fall back to `@latest` only when that exact version is not yet published.

The deployment QA workflow fails fast when `deployment_status.target_url` is missing and caches Chromium browser downloads for Playwright-backed QA.

The performance baseline workflow uses typed `workflow_dispatch` inputs, emits warnings when gate timing regresses by more than 20% within the current measurement sample, and pushes baseline updates to the explicit `origin HEAD:master` ref.

Dependabot opens weekly non-major npm dependency updates and monthly GitHub Actions updates so dependency maintenance stays visible without automatically taking major-version risk.

The npm publish workflow runs on Node.js 22, uses npm cache, publishes with `NODE_AUTH_TOKEN`, and keeps npm provenance enabled with `npm publish --provenance`. Releases are tag-triggered by pushing a `vX.Y.Z` tag; the package version, changelog entry, release checks, commit, tag, and remote push are the local release evidence before GitHub Actions publishes. For direct local releases, use `npm run release:local` (`scripts/release/local-release.mjs` / `scripts/release/local-release.ps1`), which auto-inherits the Windows system proxy (`--proxy`), fails fast at Phase 3 entry on high/critical production advisories (`npm audit --omit=dev --audit-level=high`), uses interactive browser login (`--auth-type=web`), and retries transient `npm publish` network errors idempotently; see [../guides/RELEASE_DEPLOYMENT.md](../guides/RELEASE_DEPLOYMENT.md).

Gitee Release metadata sync has been retired; `local-release.mjs` only mirrors the release branch and tag locally via `git push gitee` (skippable with `--skip-gitee`) and never requires `GITEE_TOKEN`.

See [PROMPT_OPTIMIZATION.md](PROMPT_OPTIMIZATION.md) for the deterministic prompt rewrite layer used by `scale prompt optimize` and `scale define`.

See [../VIBE-TEMPLATES.md](../VIBE-TEMPLATES.md) for built-in vibe coding templates. The default live dashboard is the Vue 3 + Naive UI app at the server root `/`. The Vue dashboard includes Overview, Workflow, Topology, Monitoring, Token/Cost, Documents, Knowledge, Agent Control, Integrations, and Prompt Studio pages. Agent Control is the main product surface for remote coding control: it manages project-scoped agent sessions, platform selection, model selection, dashboard/Feishu message routing, queued/claimed/completed messages, agent replies, and runtime inbox API commands. Integrations is the connector control surface: it manages Feishu/Lark routes, Tencent ima knowledge provider config, and the Agent Connect workflow for cc-connect-style channel matrix, Bridge protocol, Management API, Webhook, Cron, Heartbeat, Provider presets, Skill presets, and daemon hooks; see [../guides/AGENT_CONNECT_WORKFLOW.md](../guides/AGENT_CONNECT_WORKFLOW.md). The Dashboard service card keeps this product surface operational by showing resident watchdog state, supervisor/server PIDs, heartbeat, restart count, OS login-task state, and log paths, with one-click ensure/restart actions. Prompt Studio covers templates, packs, custom prompts, copy/download/export, deterministic optimization, and safe one-click agent planning. The built-in Vibe packs include Agentic company flow, multi-agent governed delivery, and budget-aware long-task autopilot prompts that connect agent profiles, role reviews, runtime evidence, gbrain, repository knowledge, token budgets, and gates. For machine-readable orchestration, use `scale agent plan --task "<task>" --json`, `scale ai-os plan --task "<task>" --json`, or the dashboard `/api/agent/plan` action; all emit `agentCollaboration` with selected roles, DAG edges, handoffs, review gates, and per-role token budget. Agent runtimes can also use `scale agent-control inbox --session <session-id> --claim-first --json` and `scale agent-control reply --session <session-id> --message <message-id> --text "<result>" --json`, or call `GET /api/agent-control/sessions/<session-id>/inbox`, `POST /api/agent-control/sessions/<session-id>/messages/<message-id>/claim`, and `POST /api/agent-control/sessions/<session-id>/messages/<message-id>/complete`, so CLI automation and the visual dashboard stay in one loop. Guarded AI OS runs with verification commands add `agentExecution` settlement evidence for roles, handoffs, and review gates, and `scale ai-os status --json` reports the `agent-collaboration` intelligence signal. The Knowledge page separates repo knowledge base, gbrain memory, and graph visualization instead of treating memory as the whole knowledge system. Documents and knowledge documents support preview, copy, single-file download, and governed online editing; the Knowledge page can import new files into `.scale/knowledge/imports/`. The graph view uses an Apache ECharts graph workbench with a large canvas, force layout, wheel zoom, drag pan, draggable nodes, node-count limiting for large graphs, node inspector, document jump, and graph export.

For end users, start with [../start/agent-full-workflow.md](../start/agent-full-workflow.md) and paste the prompt into the active coding agent. See [../start/agent-installation-guide.md](../start/agent-installation-guide.md) for the 22-agent installation and usage guide, and [competitive-comparison.md](competitive-comparison.md) for SCALE's positioning against Agent SDKs, IDE agents, skill workflows, and GitHub Agentic Workflows.

The dashboard reads `GET /api/dashboard/capabilities` before rendering capability claims. Empty panels should have an explicit source and reason: missing model usage means no `.scale/model-usage/usage.jsonl`; missing knowledge base means no knowledge docs, `.scale/knowledge.db`, or `graphify-out/graph.json`; missing gbrain memory means no `.scale/memory/brain.sqlite` nodes; missing dashboard service means `scale open --dir .` or `scale dashboard daemon ensure --dir . --port 3210 --json` has not been started; partial Agent Control means no ready platform/message route has been selected; when `.scale/scale.db` exists, `npm run serve` (`src/api/http.ts`) and `scale dashboard serve` automatically inject `EventBus`, `SQLiteArtifactStore`, and `FSM` so workflow artifact transitions stay active without legacy Vanilla-JS SPA assets (which have been retired). Agent Control conversation history is first-class workflow evidence: use `scale agent-control transcript`, `scale agent-control search`, and `scale agent-control summary` or the `/#agents` History/Summary tabs to review, export, and import long-running agent conversations into the knowledge base.

CLI commands in `src/api/cli.ts` use `citty` lazy `subCommands` dynamic imports (with inline commands extracted to `src/cli/coreInlineCommands.ts`) to minimize cold-start overhead on hook and version invocations; interactive onboarding/setup/update commands share unified branding, step-progress UX, and non-TTY JSON guards via `src/cli/CliBrand.ts`, `src/cli/CliUx.ts`, and `src/setup/SetupWizard.ts`. `scale define` evaluates `AmbiguityScorer` against the raw user prompt and explicit `--success-criteria` before applying `PromptOptimizer` structure, preventing boilerplate from masking vague requirements.

The Unified Studio UI (`dashboard/mcp-app/src/*`) renders a single-file Preact + SEP-1865 MCP App bundle (`build-mcp-app.mjs`) alongside multi-host plugin bundles (`build-plugin-bundles.mjs`), paired with live SSE run streaming (`/api/agents/runs/:sessionId/stream`), HTTP 206 Range media streaming, Command Center self-heal endpoints (`StandardsControlPlane`), and modular Hono route sub-apps under `src/dashboard/routes/`.

Wave 3 upgrades core storage and algorithmic pipelines: `SQLiteKnowledgeBase` uses FTS5 + BM25 + CJK bigrams and cached prepared statements (with `TfidfIndex` inverted-index fallback), `MemoryBrain` uses O(N) polarity/entity-indexed `detectContradictions()` and single-pass bucketed `refine()`, `ContextCompiler` ranks optional context by token value density, `InstinctStore` persists to SQLite `instincts.db` with half-life decay and Shield promotions, `PolicyCompiler` parses `.scale/policy.yaml` via `js-yaml`, `TaskDependencyGraph` and `CodeIntelligence` use O(1) indexed structures, and `scale ai-os plan --json --compact` emits sub-3 KB summaries.

Wave 4 completes Tier 2/3A/3C convergence: shared `GenericProjectAgentAdapter` + `mergeSettingsEntries()` fixes per-entry hook merging across 15+ platform adapters without dropping secondary hooks, `DangerousCommandDetector` shares canonical SQL/RCE/permission patterns with `ProtectedPaths.ts`, legacy `src/dashboard/views/*.html` + `/legacy/:view`, dead workflow islands (`SelfImproveEngine.ts`, `SessionStateTracker.ts`), and duplicate root lockfiles (`pnpm-lock.yaml`, `bun.lock`) are retired while keeping `src/media/` and all `src/index.ts` exports intact, and `EvolutionEngine` bridges verified lessons into `proposeShieldPromotion()`. Run `npm run test:e2e` for zero-mock Studio v6 browser/MCP App E2E verification, backed by single-transaction batched `InstinctStore.saveMany()` persistence (with `.yaml` mirror sync on single-record `persistInstinct()`), `realpathSync.native` normalization for Windows shadow evidence paths, system Chrome/Edge fallback (system-wide Edge/Chrome preferred over per-user Chrome + `setContent` fallback + `--headless=new`, `--no-sandbox`, `--disable-gpu`, `domcontentloaded`, bounded close, `--maxWorkers=2` in `npm run test:quick`) in `FrameCapture`, multi-Python `graphify` interpreter resolution in `DependencyBootstrap`, `shouldUsePrettyTransport()` gating of `pino-pretty` `thread-stream` workers in `src/core/logger.ts` (disabled in `test`/`VITEST`/`silent`/`CI`/plain/standalone modes to avoid Windows `VirtualAlloc` exhaustion under `npm run test:quick`), `scale-shield-status` vs `process.cwd()` execution in `tests/dsh/commandsBridge.test.ts`, single-pass + 30s TTL cached `gbrain` health probing in `KnowledgeStudioFacade` / `MemoryProviders`, synchronous in-app hash routing + non-blocking passive Studio reads in `dashboard/mcp-app/src/main.tsx`, and `DashboardServer.start()` awaiting real `'listening'` / atomic `port: 0` binding alongside `closeAllConnections()` HTTP teardown.

### Deterministic Engineering & Token-Hygiene CLI Surface

- `scale compact --cmd "<cmd>"`: Zero-dependency multi-stack (`vitest`, `go test`, `pytest`, `cargo test`, `mvn`/`gradle`) output compaction (`<=25` lines) with full raw log archival under `.scale/evidence/logs/` (`CommandOutputCompressor`, `GateSystem`).
- `scale review-delta --base <sha>`: Diff risk-tier classification (`T0`/`T1`/`T2`), 7-stack left-shift static defect checks (`MultiLangLeftShiftGate`, also integrated into `ReviewAnalyzer` for non-TS/JS stacks), and bounded R1..R2 delta review packs (`DeltaReviewPack`, compatible with `FreshContextVerifier`).
- `scale git hygiene | slim | restore`: Zero-write isolated `GIT_OBJECT_DIRECTORY` squash/cherry merge probing (`WorktreeHygiene`), 4-tier fail-closed classification, verified `.bundle` Recovery Vault + JSONL receipts, and symlink/tracked-safe cache slimming.
- `scale diagnose triage | stack-diff | log-sieve | fixture-hunt`: Multi-language stack-to-diff hunk intersection (`EXACT_DIFF_HUNK_HIT`), probe-noise log sieving with fast-fail clustering, reusable test fixture discovery, and 3-turn circuit-breaker triage (`DiagnosticForensics`).
- `scale token audit`: Zero-config privacy-safe multi-harness token and `>=200k` context snowball audit across Claude Code, Codex, and `.scale/model-usage/usage.jsonl` (`SessionTokenAuditor`).
- `scale orch precheck`: Volatile-field-normalized SHA-256 precheck gate (`exit 10` unchanged/cooldown skip, `exit 0` wake/remind, `exit 1` new error) (`StableHashPrecheck`).
- `scale env clean-run | parity | doctor`: Isolated command execution stripping `PG*`/`DATABASE_URL`/`KUBECONFIG`/`*_SECRET` (plus `GOWORK=off` when `go.work` exists) and zero-plaintext `env.contract.json` parity checks including `raw`/`base64`/`double_base64` drift detection (`EnvBridge`).
- `scale standards ratchet [--changed] [--tighten] [--fail-on-stale]`: Enforces per-file count-capped Ratchet baseline absorption, three-stage rule maturity (`experimental` / `soak` / `blocking`), AST-confirmed `unknown-cast` detection, and monotonic debt tightening over `.scale/engineering-standards.json` and `.scale/engineering-standards-baseline.json`.
- `scale workflow profile [--intent <feature|bugfix|refactor|perf|release|audit>] [--risk <local|cross-module|public-contract|persistence-or-security>] [--changed] [--init]`: Composes `.scale/workflow.profile.json` project profile presets, intent overlays, blast-radius escalations, execution-mode guardrails, and repo patches into a deterministic orchestration plan (`WorkflowProfileResolver`).
- `scale cortex promote` & `scale cortex memloom-sync --promote-skills [--evals-file <path>] [--require-backtest] [--min-delta <n>]`: Executes Memloom-compatible (`skills/evals.json`) Baseline vs Candidate non-regression backtesting (`SkillPromotionBacktest` + `promoteSkillWithBacktest`) before writing `SKILL.md` + `evals/backtest-report.json` and refreshes `.scale/skills.lock.json` via `upsertSkillsLockEntry()` (failing closed on `must` regressions or score drops without mutating existing skill files or lock hashes).
- Zero-dependency static quality gates (`--negative-test` self-tested): `scripts/workflow/verify-copy-slop.mjs` (`npm run verify:copy-slop`, exempting read-only upstream federation snapshots `(docs|site)/assets/maple-(ecosystem-layer|portal-fallback|data-client).js`), `scripts/workflow/verify-test-antipatterns.mjs` (`npm run verify:test-antipatterns`), and `scripts/workflow/verify-adr-upgrade.mjs` (`npm run verify:adr`, paired with `.scale/skills/decision-adr-and-postmortem/SKILL.md`); `writeGovernanceTemplates()` scaffolds both the concise enterprise `AGENTS.md` charter and `.scale/workflow.profile.json` without overwriting existing user-owned `AGENTS.md`.
- `scale plugin status | install | update | uninstall`: Shared-kernel multi-agent plugin lifecycle across 10 platforms (`antigravity`, `zcode`, `orca`, `claude-code`, `codex`, `codebuddy`, `workbuddy`, `dsh`, `opencode`, `magpie`). Plugins default to a thin-shell bridge pointing at `~/.scale/kernel/runtime.json` (`SharedKernel`) with automatic fallback to bundled offline binaries (`--mode portable`), SHA-256 drift detection, and user-data-preserving uninstall; `npm run build:plugins` / `npm run release:plugins` (`scripts/release/build-platform-plugins.mjs`) generate all 10 standardized bundles and offline ZIPs, aligning package metadata to `SEE LICENSE IN LICENSE` with root `LICENSE` (SCALE Engine Community License v2.0) bundled in every ZIP. Companion npm subpackages (`@hongmaple0820/dsh-scale`, `@hongmaple0820/opencode-scale`, `@hongmaple0820/magpie-scale`, also aligned to `SEE LICENSE IN LICENSE` with `LICENSE` included in each tarball) build via `npm run build:subpackages` and publish alongside the main package in `local-release.mjs`, while the Studio `Agents` view (`GovernanceSubViews.tsx`) exposes the 10-platform shared-kernel plugin matrix alongside `/api/standards/plugins/*` and `GlobalLifecycleManager`.

## 模板与示例

- 不知道一个任务该用哪些模板、模板和哪个门禁挂钩，先读 [TEMPLATE_GUIDE.md](TEMPLATE_GUIDE.md)（按等级 + 按改动类型的选择矩阵，含模板↔门禁映射）。
- 想看从 `make new-task` 到提交的完整一遍真实命令，读 [E2E_EXAMPLE.md](E2E_EXAMPLE.md)。
- FSM Guard（物理阻止「未验证就 COMPLETE」）的状态机示例见 [../TASK_GUARD_WORKFLOW_DEMO.md](../TASK_GUARD_WORKFLOW_DEMO.md)。

## 门禁说明

SCALE 2.0 共 23 个门禁，分三层：核心门禁（G0-G8）、元治理门禁（G9-G15）、增强门禁（G16-G22）。

### 核心门禁（G0-G8）

| Gate | 作用 | 默认 | 阻断 |
| --- | | --- | --- |
| G0 | 构建命令或配置的验证命令必须通过 | ✅ | ✅ |
| G1 | 探索是否记录到状态文件，且至少读了 3 个文件 | ✅ | — |
| G2 | 计划是否包含边界、异常、回滚、现实校验 | ✅ | — |
| G3 | `src/` 行为改动是否伴随测试改动 | ✅ | ✅ |
| G4 | lint 命令必须通过 | ✅ | ✅ |
| G5 | 测试命令必须通过 | ✅ | ✅ |
| G6 | 覆盖率、任务证据和 diff hygiene 必须满足当前 profile | profile | ✅ |
| G7 | 安全和依赖风险检查必须通过 | profile | ✅ |
| G8 | 产品冒烟命令必须通过 | profile | ✅ |

### 元治理门禁（G9-G15）

| Gate | 作用 | 默认 | 阻断 |
| --- | | --- | --- |
| G9 | 知识库和 recall 能力是否被使用 | ✅ | — |
| G10 | 改进候选是否有证据支撑 | — | — |
| G11 | 护栏结果是否可见且可操作 | ✅ | — |
| G12 | 工作流阶段和制品是否完整 | ✅ | — |
| G13 | 多 Agent 协作是否有协调证据 | — | — |
| G14 | 必需 skill 是否被选择和验证 | — | — |
| G15 | 经验教训是否安全进入学习循环 | — | — |

### 增强门禁（G16-G22）

| Gate | 作用 | 默认 | 阻断 |
| --- | | --- | --- |
| G16 | 未提交文件数量和大文件阈值检查 | ✅ | ✅ |
| G17 | 变更的文档链接有效性检查 | ✅ | — |
| G18 | 运行时证据记录和退出码匹配 | ✅ | ✅ |
| G19 | L/CRITICAL 任务需要代码审查记录 | profile | ✅ |
| G20 | 无 CRITICAL/HIGH 漏洞；lock 文件一致性 | ✅ | ✅ |
| G21 | 上下文 token 预算检查（advisory） | ✅ | — |
| G22 | 会话健康检查：worktree 泄露和状态一致性 | ✅ | — |

## 分支策略

当前仓库采用 GitLab Flow 风格：

```text
feature/fix/docs/chore/codex -> dev -> master
```

约束：

- `dev` 是集成分支。
- `master` 是生产基线。
- `release/*` 只在必须从生产基线隔离发版时使用。
- `hotfix/*` 用于生产紧急修复，并要求回流 `dev`。

## 升级入口

如果要把仓库工作流继续升级到更新的 `scale-engine` 版本，先跑：

```bash
make bootstrap-scale
make workflow-upgrade-check
make workflow-upgrade-plan
make workflow-aios-adopt
```

先审计划，再决定是否 `make workflow-upgrade-apply`。如果计划提示 AI OS runtime 尚未接入，使用 `make workflow-aios-adopt` 生成运行态目录、首份 dry-run、benchmark 和 doctor 报告。

## 技能中心、开放云市场与动态工作流编排

SCALE Engine 现已提供三层一体化 Skills 能力（对应 Unified Studio `#skills` 栏目、`scale skill` 子命令与 MCP 工具）：

1. **多 Agent 平台 Unified Skills Hub**（`SkillHubManager`）
   - 统一扫描项目 `.scale/skills`、通用 `~/.agents/skills`、各宿主全局目录与插件容器（带 15s 内存缓存与超载 `>150` 告警）。
   - 支持重复技能与内容漂移（SHA-256）检测、原子启停（`.disabled` 目录）、在线查看/编辑 `SKILL.md`、跨平台同步分发与可恢复回收站卸载。
2. **开放云市场与安全安装器**（`SkillMarketClient` + `SkillInstaller`）
   - 支持 6 类来源：`maple-official`（`@hongmaple0820/maple-skills` 官方精选 + 离线内置）、`curated`（`SKILL_REPOSITORY` / `SkillCatalog`）、`skills-sh`（含 JSDelivr 兜底）、`github`、`well-known`、`registry-json`。
   - 内置 HTTPS/SSRF 校验、30 分钟磁盘缓存、离线降级、`evaluateSkillInstallSafety` 供应链安全阻断（`curl | bash` / `iex` 硬阻断）与多平台原子写入。
3. **动态双语检索、DAG 组合编排与胜率回流**（`SkillDynamicIndex` + `SkillComposer` + `SkillOutcomeStore`）
   - 按中英文分词（ASCII + CJK 二元组）与 Okapi BM25 动态索引**本机全部已启用技能**，并结合政策必选、`SkillRadar` 风险建议与 `.scale/skill-outcomes.jsonl` 贝叶斯平滑胜率加权。
   - 自动拼装 `DEFINE → PLAN → BUILD → VERIFY → REVIEW → SHIP` 无环阶段流水线（DAG），输出 Mermaid 流程图、按需加载 `promptBundle`，并支持一键存为工作台 Playbook。

```bash
scale skill hub --json                                    # 多平台技能总览与重复/漂移检测
scale skill toggle <slug> --platform universal --disable  # 原子停用 / 启用
scale skill sync <slug> --from universal --to claude-code,codex
scale skill market search --query release --offline       # 检索开放云市场（支持离线）
scale skill compose --task "前端设计并完成发版验证" --save-playbook
scale skill outcome --skills impeccable,webapp-testing --domain ui --success --gate-passed
```

对应 MCP 工具：`skill_hub_list`、`skill_market_search`、`skill_compose_workflow`。

## P0–P3 运行时效能与原生能力升级

- **P0 — Skills 全生命周期与云市场 SWR 秒开**（`SkillLedger`、`SkillHubManager`、`SkillMarketClient`、`SkillMarketPanel`）：
  - 云市场挂载采用 SWR（先读本地缓存秒开并静默刷新远端）；`~/.scale/skill-ledger.json` 持久化来源与哈希，支持 `up-to-date` / `update-available` / `modified-locally` 三向更新检测与批量更新（保留本地改写且绝不绕过安全审计阻断）；`SkillHubManager` 提供回收站恢复（含路径穿越/符号链接/覆盖保护）与安全去重治理。
- **P1 — Token Slim 2.0、大输出溢出压缩与本地批处理工具**（`mcpToolProfiles`、`OutputSpillCompressor`、`FastLocalBatchTools`）：
  - MCP Server 支持 `SCALE_MCP_PROFILE=slim`（或 `toolProfile: 'slim'`）延迟加载，将默认暴露面收敛为 6 个常驻核心工具 + `scale_tool_search`（中英双语检索完整 `inputSchema`）+ `scale_tool_dispatch`（默认仍为 `full`）；`compressToolOutput()` 在超过阈值时将原始大输出落盘至 `spill-*.log` 并提取错误/堆栈/摘要；`scale_fast_batch` 统一提供并行范围读取（`batchReadFileRanges`）、并行检索（`fastParallelSearch`）与多语言代码大纲（`quickCodeOutline`）。
- **P2 — 混合桌面控制 CUA**（`ComputerControlProtocol`、`WinNativeBridge`、`ComputerCapability`）：
  - 优先使用 UIA/Accessibility Tree 并通过 `dedupePerceptionElements()`（IoU 去重）融合视觉框；`tryInstantShortcut()` 实现 1ms 本地快捷旁路（含非浏览器保护）；`FrameChangeGate` 以 SHA-256 过滤静态帧；`ComputerSafetyGuard` 强制高风险动作确认、坐标边界校验与 1000ms 内双击 `Esc` 急停；`recordCuaClockTrace()` 将 6 段时钟遥测写入 `.scale/telemetry/cua-clocks.jsonl`，并通过 `WinNativeMcpBridge` / `FreefallMcpBridge` 解耦底层传输（默认离线安全干跑）。
- **P3 — 零 CLI 内置 AST RepoMap 与多源搜索路由器**（`AstRepoMap`、`CodeIntelligence`、`SearchCapability`）：
  - `buildAstRepoMap()` / `queryAstRepoMap()` 基于 `@typescript-eslint/typescript-estree` 与 Python/Go/Rust 提取器构建文件依赖图并执行确定性迭代 PageRank（`damping=0.85`, 20 轮，支持 `focusFiles`/`query` 个性化加权与严格 `maxTokens` 预算），作为内置 `ast-repomap` 提供者接入 `CodeIntelligence`；`UnifiedSearchRouter` 按查询意图自动路由 Context7（库文档）、Exa/Tavily（代码研究）与 DuckDuckGo/Tavily（通用检索），附带 SSRF/HTTPS 校验、HTML-to-Text 字节限流提取、URL 去重、引用元信息与 `.scale/cache/search/` 30 分钟磁盘缓存。

## 统一工作流中间表示与能力清单（Workflow IR v1 & Capability Manifest v1）

为消除多编排器并立、技能同质化冲突与跨行业接入瓶颈，SCALE Engine 引入以 `WorkflowFacade`（`src/workflow/WorkflowFacade.ts`）为核心的 Strangler-Fig 编译门面与零依赖共享类型契约（`src/shared/workflowIrTypes.ts`），详设见 [ADR-0007](../adr/proposed/ADR-0007-workflow-ir-v1-and-capability-manifest.md) 与 [WORKFLOW_IR_V1_SPEC.md](../architecture/WORKFLOW_IR_V1_SPEC.md)：

- **Capability Manifest v1**：为技能与工具声明 `P0–P3` 权限分级（`fs / network / shell / secrets / sideEffect`）、商用许可与数据驻留策略（`commercialUse` / `dataResidency`）、生态位（`canonical | alternative | legacy`）及互斥组（`mutexGroup`），由 `validateCapabilityManifest()` 强校验防权限虚低申报。
- **12 套跨行业 Outcome Profile × 3 档 ComplianceTier**：在 100% 兼容原有 6 套研发画像（`ProjectProfileId`）基础上，新增 `content-studio`、`legal-review`、`finance-analysis`、`market-research`、`education-career`、`personal-ops` 6 套行业画像，搭配 `personal-lite` / `opensource-pure`（默认）/ `enterprise-strict` 合规天花板。
- **确定性互斥裁决与白盒回执**：包裹 `WorkflowProfileResolver`、`AdaptiveWorkflowRouter`、`SkillPlanner` 与 `SkillOutcomeStore`（贝叶斯胜率与成对协同加权），确保每个 `mutexGroup` 至多激活 1 个胜出者，并输出 `UserDecisionReceipt`（前端单卡解释）与可复现的 `.scale/workflow.lock.json`（支持 `claude-code` / `codex` / `opencode` / `antigravity` / `dsh` / `magpie` 6 端与通用 `AGENTS.md` 编译）。
