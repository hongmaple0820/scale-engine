<p align="center">
  <img src="assets/brand/scale-engine-logo.svg" alt="SCALE Engine — Build · Govern · Replay · Evolve" width="420" />
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-0.61.1-orange?style=flat-square" alt="version" />
  <img src="https://img.shields.io/badge/platforms-23-blue?style=flat-square" alt="platforms" />
  <img src="https://img.shields.io/badge/agents-23-blue?style=flat-square" alt="agents" />
  <img src="https://img.shields.io/badge/tests-verified-brightgreen?style=flat-square" alt="tests" />
  <img src="https://img.shields.io/badge/npm-0.61.1-cb3837?style=flat-square&logo=npm" alt="npm" />
</p>

[![RepoStars](https://repostars.dev/api/embed?repo=hongmaple0820%2Fscale-engine&theme=copper)](https://repostars.dev/?repos=hongmaple0820%2Fscale-engine&theme=copper)

# SCALE Engine v0.61.1

> **Author:** 鸿枫 / [hongmaple](https://scale-os.hongmaple.top/) · **Upstream:** [github.com/hongmaple0820/scale-engine](https://github.com/hongmaple0820/scale-engine)
> **License:** [SCALE Engine Community License v2.0](LICENSE) (published artifacts free including commercial use; commercial use of the source requires a paid license)
> **Author Website:** <https://scale-os.hongmaple.top/> · **Project Website:** <https://hongmaple0820.github.io/scale-engine/> · **Commercial Licensing:** [2496155694@qq.com](mailto:2496155694@qq.com)
> **Website entries:** Main <https://scale-engine.hongmaple.top/> (Cloudflare Pages) · Mirror <https://hongmaple0820.github.io/scale-engine/> (GitHub Pages) — if one host fails, the other stays reachable.

> \[ ✅ **Artifacts free (commercial use included, no application needed)** \] · 💼 \[ **Paid license for commercial use of the source code** \] · 📌 \[ **Attribution required in both cases** \] · [Full license](LICENSE)

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Community%20v2.0%20(artifacts%20free)-10b981.svg" alt="License"/></a>
  <a href="https://scale-engine.hongmaple.top/"><img src="https://img.shields.io/badge/Website-Cloudflare%20Pages-f6821f.svg" alt="Main Website"/></a>
  <a href="https://hongmaple0820.github.io/scale-engine/"><img src="https://img.shields.io/badge/Website-GitHub%20Pages-6366f1.svg" alt="Docs Website Mirror"/></a>
</p>

SCALE Engine turns AI-agent engineering discipline into executable commands, gates, and evidence files instead of relying on prompt discipline alone. It helps humans see what the agent explored, planned, verified, skipped, and why a task is or is not ready to ship.

Source: https://github.com/hongmaple0820/scale-engine
Mirror: https://gitee.com/hongmaple/scale-engine
npm: https://www.npmjs.com/package/@hongmaple0820/scale-engine
Language: [Chinese](README.md) | [English](README.en.md)
Changelog: [CHANGELOG.md](CHANGELOG.md) · [Roadmap (ROADMAP.md)](ROADMAP.md)
Project website: [Docs](https://hongmaple0820.github.io/scale-engine/#learn) · [Changelog](https://hongmaple0820.github.io/scale-engine/#changelog) · [Roadmap](https://hongmaple0820.github.io/scale-engine/#roadmap) · [Guestbook (GitHub + Gitee)](https://hongmaple0820.github.io/scale-engine/#guestbook)

## 30-Second Host Selector

| Host Platform | Recommended Command | Embedded Panel / Surface |
| :--- | :--- | :--- |
| **All 23 coding agents** (Cursor / Gemini / Windsurf / Cline, etc.) | `npx -y @hongmaple0820/scale-engine@latest install` (global default) | `scale open` local Unified Studio |
| **DeepSeek Harness (DSH)** | `dsh plugin add @hongmaple0820/dsh-scale` | Native Web UI slots + **41 tool cards** |
| **Antigravity / Magpie / ZCode / Claude Code / CodeBuddy / WorkBuddy / Codex** | `scale plugin install --detected --apply` | **SEP-1865 MCP Apps** (`ui://scale/dashboard.html`; fallback `scale open`) |
| **OpenCode / Orca** | `npm i @hongmaple0820/opencode-scale` / `scale plugin install orca --apply` | Native Shield hook + `scale open` |

## Shortest Agent-First Setup

If the docs feel too long for an end user, run the **global-first interactive installer** from any directory (arrow keys `↑/↓`, `Space` multi-select, `Enter` confirm, `Esc` back): `npx -y @hongmaple0820/scale-engine@latest install`. Use `--project` (or `--dir .`) only when you want per-repository `.scale/` governance. Open the project and paste the prompt from [Agent Full Workflow Setup](docs/start/agent-full-workflow.md) into the active coding agent only when you need full optional capability checks.

The core commands are:

```bash
npx -y @hongmaple0820/scale-engine@latest install
npx -y @hongmaple0820/scale-engine@latest install --project --agent recommended --pack core --lang en --dir .
npx -y @hongmaple0820/scale-engine@latest setup --pack full --memory-provider hrain --memory-mode local-only --apply --yes --dir .
npx -y @hongmaple0820/scale-engine@latest open --dir .
npx -y @hongmaple0820/scale-engine@latest smoke --dir .
```

## What It Solves

| Failure mode | SCALE mechanism |
| --- | --- |
| Agent says tests passed without running them | Verification profiles and evidence stores record actual commands and results |
| Agent skips discovery, design, TDD, or review | `scale context`, `scale diagnose`, `scale tdd`, and `scale status` produce required next actions |
| Agent accumulates uncommitted changes | Commit Discipline monitors git state with dual-threshold alerts and file grouping suggestions |
| Agent stages unrelated files or edits wrong repo | Review-gated shipping, MOE workspace rules, and child repo blockers control boundaries |
| Multi-session parallel work causes conflicts | Session Coordinator detects file overlaps, records conflicts, resolves dependency ordering |
| Multi-repo Git workflow is chaotic | Cross-Repo Orchestrator coordinates branches, merge plans, and ship pipelines across repos |

## See It In 3 Minutes

```bash
mkdir scale-demo && cd scale-demo
npx -y @hongmaple0820/scale-engine@latest install --agent recommended --pack core --lang en --dir .
npx -y @hongmaple0820/scale-engine@latest preflight --preflight-profile quick --dir .
```

This generates governance files you can commit to a project:

- `.scale/verification.json`: service matrix and verification profiles
- `.scale/skills.json`: skill routing, source roots, and evidence requirements
- `.scale/skills/`: committed source of truth for reusable workflow skills; legacy `skills/` is fallback-only
- `.scale/tools.json`: CLI/MCP/browser/desktop orchestration policy
- `docs/workflow/templates/`: Mini-PRD, plan, verification, review, and summary templates
- `docs/standards/`: engineering, Git collaboration, and resource governance rules

Continue with a full workflow loop:

```bash
scale context grill --task-id TASK-001 --task "Harden OAuth callback"
scale diagnose plan --task-id TASK-001 --symptom "callback returns 500 when state expires"
scale tdd slice --task-id TASK-001 --behavior "reject expired OAuth state" --failing-test "expired state returns 401"
```

Read [Agent Full Workflow Setup](docs/start/agent-full-workflow.md), [npx and Interactive Install](docs/start/npx-interactive-install.md), [Quickstart](docs/start/quickstart.md), [22-Agent Installation Guide](docs/start/agent-installation-guide.md), and [Agent Governance Demo](docs/start/agent-governance-demo.md) for the complete walkthrough. For positioning against other workflows and agent frameworks, see [Workflow Capability and Competitive Comparison](docs/workflow/competitive-comparison.md).

## Installation

For first-time evaluation, use `npx` without global install:

```bash
npx -y @hongmaple0820/scale-engine@latest install --dir .
```

For frequent use, install the global CLI:

```bash
npm install -g @hongmaple0820/scale-engine
scale --version
```

Node.js 22 or newer is required.

## Who It Is For

- Teams using Codex, Claude Code, Cursor, Gemini CLI, OpenCode, Aider, or similar agents on real projects.
- Teams with multi-service, multi-repository, MOE workspace, or frontend/backend needs.
- Teams that want agents to actively use skills, MCPs, CLIs, and browser automation with safety boundaries.
- Project owners who feel AI code is fast but hard to review, verify, and maintain.

## Core Capabilities

| Capability | Description |
|------|------|
| **Workflow Engine** | `define -> plan -> build -> verify -> review -> ship` phased delivery FSM |
| **Gate System** | build, lint, test, coverage, security, TDD, review gates |
| **AI OS Runtime** | `scale ai-os plan/run/status` — task planning, governed execution, dashboard |
| **Commit Discipline** | Monitors git state, dual-threshold alerts, auto-groups uncommitted files |
| **Session Coordinator** | Multi-session parallel coordination, file overlap detection, conflict recording |
| **Cross-Repo Orchestrator** | Multi-repo Git workflow orchestration, coordinated branch/merge/ship |
| **Task Dependency Graph** | DAG dependency declaration, topological sort, cycle detection |
| **Ship Pipeline** | 8-step ship closure with dry-run, skip, version bump |
| **Security Audit** | OWASP Top 10 + STRIDE security audit engine |
| **Role Skills** | 6 role-based review perspectives (eng-manager, security-reviewer, qa-lead, etc.) |
| **Memory Intelligence** | 6-signal quality scoring, cross-provider conflict detection, freshness decay |
| **Governance ROI** | End-to-end governance ROI — token cost vs quality vs gate friction |
| **Scale Shield** | Exit-code hook interception engine — YAML policy → compiled hook scripts, 40+ dangerous-command blocks (incl. PowerShell/cmd native forms), single rule source |
| **Scale Orchestrator** | Declarative orchestration daemon — SCALE_POLICY.md driven, git worktree isolation, coordination loop |
| **Scale Cortex** | Evidence-driven continuous evolution — instinct extraction (0.3-0.9), SessionStart injection, cross-harness adapters |
| **SDD Spec Ingestion** | `scale spec import-myspec` — MySpec-style SDD bundles into `.scale/specs/` (constitution invariants → constraints, EARS+ criteria → success criteria); `scale spec conformance` traceability gate (untraced criteria / phantom refs / open tasks fail with evidence) |
| **Output Governance** | `.scale/manifest.json` write registry + `scale doctor surface` four-class listing + `scale clean` (dry-run default, never touches evidence/specs) + `scale migrate` (v2 layout, rollback) + `scale uninstall` (evidence archived then removed) |
| **DSH Plugin** | DeepSeek Harness governance plugin `@hongmaple0820/dsh-scale` — tools/pre-execute interception (tool-name mapping + warn→ask), Cortex injection, async evidence, 6 slash commands, skills registry, 25 tool cards |

## AI OS Runtime

`scale ai-os run --mode guarded` runs the configured verification commands; it does not itself call an external Agent Executor. The report keeps agent roles, handoffs, and reviews in `planned` state until a connected Agent Runtime supplies independent execution and review evidence.

AI OS Runtime is SCALE's core runtime planning layer. `scale ai-os plan` generates governance mode, Context Compiler budget, Memory Provider recall, Skill Routing execution plan, and Governance ROI in one command — so the agent knows what context to load, what capabilities to use, and what evidence to collect before starting.

The dashboard Agent Control page is the visual entry for remote coding control: choose the agent platform, switch models, bind dashboard/Feishu message channels, queue messages, and expose the agent inbox/reply APIs.

```bash
scale ai-os plan \
  --task-id TASK-123 \
  --task "Fix OAuth callback auth token handling and verify browser callback flow" \
  --level L \
  --files src/auth/oauth.ts,src/ui/callback.tsx \
  --budget 8000 \
  --json
```

See [AI OS Runtime docs](docs/AI_ENGINEERING_OS_POSITIONING.md) for the full command reference.

## Learning Path

| Goal | Entry point | What you learn |
| --- | --- | --- |
| Let the agent take over | [Agent Full Workflow Setup](docs/start/agent-full-workflow.md) | Paste one prompt only when the agent should check full optional setup, CodeGraph, Graphify, rtk, browser/E2E, and Feishu messaging |
| Try without global install | [npx and Interactive Install](docs/start/npx-interactive-install.md) | Run the standardized `install` wizard with `npx` |
| Get running | [Quickstart](docs/start/quickstart.md) | Install CLI, init governance files, run preflight |
| Connect an agent | [22-Agent Installation Guide](docs/start/agent-installation-guide.md) | Initialize and verify Codex, Claude Code, Cursor, Cline, Windsurf, and other adapters |
| See full loop | [Demo Walkthrough](docs/start/agent-governance-demo.md) | Context, diagnosis, TDD, artifact, and verification evidence |
| Compare workflows | [Competitive Comparison](docs/workflow/competitive-comparison.md) | Position SCALE against LangGraph, AutoGen, CrewAI, gstack, Superpowers, ECC, and GitHub Agentic Workflows |
| Adopt in existing project | [Workflow Upgrade Guide](docs/start/workflow-upgrade.md) | `init`, `upgrade check/plan/apply`, local `make` wrappers |
| Choose governance pack | [Governance Pack docs](docs/start/README.md) | Which pack fits your project shape |
| Maintain or extend SCALE | [docs/README.md](docs/README.md) | Documentation map, internal modules, long-term maintenance |
| Develop this repo | [docs/guides/GETTING_STARTED.md](docs/guides/GETTING_STARTED.md) | `scale-engine` repo's own engineering workflow |

## Workflow Upgrade

```bash
scale upgrade check --dir . --lang en
scale upgrade plan --dir . --html --lang en
scale upgrade apply --dir . --confirm --lang en
```

SCALE splits upgrades into three layers: the CLI itself, generated governance pack files, and third-party skills/MCP/CLI capabilities. It only checks and generates plans by default — it never auto-overwrites user-edited files. See [Workflow Upgrade Guide](docs/start/workflow-upgrade.md).

## Developing This Repo

```bash
make preflight
make gate-workflow
make gate-quality
make verify PROFILE=default
```

Entry docs:
- [docs/guides/GETTING_STARTED.md](docs/guides/GETTING_STARTED.md) — 15-minute onboarding
- [docs/guides/DEVELOPMENT_WORKFLOW.md](docs/guides/DEVELOPMENT_WORKFLOW.md) — daily dev loop
- [docs/workflow/README.md](docs/workflow/README.md) — gates, branch policy, upgrade entry

## Community

| Platform | Link | Purpose |
| --- | --- | --- |
| Author Website | https://scale-os.hongmaple.top/ | Open-source ecosystem, knowledge base & commercial licensing |
| Project Website | https://hongmaple0820.github.io/scale-engine/ | Live static site, tutorials and changelog |
| GitHub | https://github.com/hongmaple0820/scale-engine | Source, issues, and PRs |
| Gitee | https://gitee.com/hongmaple/scale-engine | China mirror and feedback |
| npm | https://www.npmjs.com/package/@hongmaple0820/scale-engine | CLI package |
| X (Twitter) | https://x.com/hongmaple0820 | Updates and engineering notes |
| Bilibili | https://space.bilibili.com/435181713 | Video demos and walkthroughs |
| WeChat Official Account | 鸿枫技术栈 | Releases & AI engineering articles (QR below) |
| WeChat / QQ | WeChat `mapleCx330` · QQ `2496155694` | Commercial licensing & direct contact |
| Commercial Licensing Email | 2496155694@qq.com | Commercial source licensing & partnerships |
| QQ Group | 628043364 | Technical exchange only (use email, website, or author's WeChat/QQ for commercial licensing) |

<p align="center">
  <img src="image/wechat-public.jpg" alt="WeChat Official Account: 鸿枫技术栈" width="220" />
  &nbsp;&nbsp;
  <img src="image/wechat-id-qr.webp" alt="Personal WeChat" width="220" />
  &nbsp;&nbsp;
  <img src="image/feishu-group-qr.webp" alt="Feishu group" width="220" />
</p>

## Sponsors

> Tools we use ourselves and that complement SCALE Engine. They are sponsors, but the recommendation is based on genuine fit — clicking is entirely up to you.

**OpenDesign Router — one account for your team's models, credits and coding agents.**

If your team runs Claude Code, Codex or OpenCode across several people, model access and credits get messy fast. OpenDesign Router puts 100+ language, image and video models, per-member keys, shared budgets and automatic failover behind a single account — so you stop paying for empty seats. We recommend it because it solves a problem our own users hit: keeping a governed agent workflow affordable and predictable for a whole team, not just one developer.

- Unlimited seats · shared credits · 20+ agent integrations
- See what it covers: [OpenDesign Router ↗](https://go.open-design.ai/?utm_source=affiliate&utm_medium=creator&utm_campaign=affiliate_evergreen&utm_content=aff_097&ref=899f3749b63f4190961a5d37396e860a)

<sub>Disclosure: the link above carries a referral code. Subscribing through it may earn us a small commission at no extra cost to you, and never changes SCALE Engine's features or license terms.</sub>

## Sponsorship

If SCALE Engine saves engineering governance time for your team, or helps move AI-agent work into a verifiable, reviewable, and releasable loop, voluntary sponsorship is welcome. Sponsorship supports maintenance, examples, documentation, test coverage, and community support.

<p align="center">
  <img src="image/wxPay.jpg" alt="Sponsor with WeChat Pay" width="220" />
  &nbsp;&nbsp;
  <img src="image/zfb.jpg" alt="Sponsor with Alipay" width="220" />
</p>

## License

This project uses the [SCALE Engine Community License v2.0](LICENSE) (PolyForm Perimeter 1.0.1 + Additional Terms; the English text prevails). It splits two kinds of subject matter:

- ✅ **Free — use the artifacts, no authorization needed**: the npm packages (`@hongmaple0820/scale-engine`, `@hongmaple0820/dsh-scale`, `@hongmaple0820/opencode-scale`, `@hongmaple0820/magpie-scale`), GitHub Release bundles, `dist/` output and the static website. Any purpose, including commercial use, is free with no application and no fee.
- 💼 **Paid — commercial use of the source code**: forking, modifying, redistributing the source for a commercial purpose, shipping a closed-source derivative, or offering a paid hosted or white-labelled service built on the source requires a written commercial source license from the author ([2496155694@qq.com](mailto:2496155694@qq.com)).
- 📌 **Applies to both (attribution required)**: anyone distributing an artifact or derivative must keep the LICENSE and copyright notices, visibly credit the original author and upstream repository, avoid implying endorsement, and may not sell a product whose main purpose is to replace this project. See [LICENSE](LICENSE) for the full terms.

## ⭐ Star History

[![Star History Chart](https://api.star-history.com/svg?repos=hongmaple0820/scale-engine&type=Date)](https://star-history.com/#hongmaple0820/scale-engine&Date)
