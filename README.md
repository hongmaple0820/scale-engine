<p align="center">
  <img src="assets/brand/scale-engine-logo.svg" alt="SCALE Engine — Build · Govern · Replay · Evolve" width="420" />
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-0.64.0-orange?style=flat-square" alt="version" />
  <img src="https://img.shields.io/badge/platforms-23-blue?style=flat-square" alt="platforms" />
  <img src="https://img.shields.io/badge/agents-23-blue?style=flat-square" alt="agents" />
  <img src="https://img.shields.io/badge/tests-verified-brightgreen?style=flat-square" alt="tests" />
  <img src="https://img.shields.io/badge/npm-0.64.0-cb3837?style=flat-square&logo=npm" alt="npm" />
</p>

[![RepoStars](https://repostars.dev/api/embed?repo=hongmaple0820%2Fscale-engine&theme=copper)](https://repostars.dev/?repos=hongmaple0820%2Fscale-engine&theme=copper)

# SCALE Engine v0.64.0

> **作者：** 鸿枫 / [hongmaple](https://scale-os.hongmaple.top/) · **上游仓库：** [github.com/hongmaple0820/scale-engine](https://github.com/hongmaple0820/scale-engine)
> **许可证：** [SCALE Engine 社区许可协议 v2.0](LICENSE)（使用发布的制品免费，含商业使用；源码商用需付费授权）
> **作者官网：** <https://scale-os.hongmaple.top/> · **项目官网：** <https://hongmaple0820.github.io/scale-engine/> · **商业授权：** [2496155694@qq.com](mailto:2496155694@qq.com)
> **官网入口：** 主站 <https://scale-engine.hongmaple.top/>（Cloudflare Pages） · 镜像 <https://hongmaple0820.github.io/scale-engine/>（GitHub Pages）— 任一托管故障时另一入口仍可达。

> \[ ✅ **制品免费（含商业使用，无需申请）** \] · 💼 \[ **源码商用需付费书面授权** \] · 📌 \[ **两种情形都必须署名与上游链接** \] · [完整协议](LICENSE)

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Community%20v2.0%20(%E5%88%B6%E5%93%81%E5%85%8D%E8%B4%B9)-10b981.svg" alt="License"/></a>
  <a href="https://scale-engine.hongmaple.top/"><img src="https://img.shields.io/badge/Website-Cloudflare%20Pages-f6821f.svg" alt="Main Website"/></a>
  <a href="https://hongmaple0820.github.io/scale-engine/"><img src="https://img.shields.io/badge/Website-GitHub%20Pages-6366f1.svg" alt="Docs Website Mirror"/></a>
</p>

## 30 秒按宿主选入口

| 你使用的宿主平台 | 推荐安装命令（直接复制） | 内置面板 / 交互形态 |
| :--- | :--- | :--- |
| **通用 23 种 Agent**（Cursor / Gemini / Windsurf / Cline 等） | `npx -y @hongmaple0820/scale-engine@latest install`（纯全局默认） | `scale open` 本地浏览器 Unified Studio |
| **DeepSeek Harness (DSH)** | `dsh plugin add @hongmaple0820/dsh-scale` | 原生 Web 插槽 + **41 张工具卡片**（含浮层面板） |
| **Antigravity / Magpie / ZCode / Claude Code / CodeBuddy / WorkBuddy / Codex** | `scale plugin install --detected --apply` | **SEP-1865 MCP Apps**（`ui://scale/dashboard.html`，不支持时回退 `scale open`） |
| **OpenCode / Orca** | `npm i @hongmaple0820/opencode-scale` / `scale plugin install orca --apply` | 原生 Shield 拦截钩子 + `scale open` |

> **零参数交互式总入口**：直接运行 `npx -y @hongmaple0820/scale-engine@latest`，即可用方向键 `↑/↓` + `Space` + `Enter` 完成全局安装、单项目接入、10 平台插件同步、打开 Studio、更新与双作用域安全卸载。

## 客户安装入口

**全局一键安装（推荐默认，任意目录可直接运行）**：一次安装，对本机 23+ AI 宿主与所有项目生效，支持方向键/空格复选交互与品牌产品卡片：

```bash
npx -y @hongmaple0820/scale-engine@latest install
```

如需为某个仓库单独接入项目级 `.scale/` 工作流治理（可选）：

```bash
cd your-project
npx -y @hongmaple0820/scale-engine@latest install --project
```

已全局安装时：

```bash
scale install              # 全局安装/同步本机所有已探测宿主
scale install --project    # 为当前仓库接入项目级 .scale 治理（等价 --dir .）
```

`scale install` 会统一完成项目检测、标准化编号选择、Git 仓库准备、工作流初始化、第三方能力规划/确认、安装进度显示、异常反馈和验收摘要。新建仓库在安装结束后只提交 `.gitignore` 和明确生成的配置文件，不自动纳入用户已有文件；已有仓库和父仓库的暂存区、提交及忽略规则保持不变。缺少 Git 身份时保留安装结果并提示手工提交，不伪造身份。CI/临时环境可用 `--no-git` 跳过 Git 操作。底层的 `scale init`、`scale setup`、`scale setup --verify` 仍保留给高级维护和 CI 拆分步骤。

Git 治理入口（要求 Git 2.28+）：

```bash
scale git status --dir . --json
scale git init --dir . --dry-run --json
scale git subrepo add packages/app https://example.com/team/app.git --no-clone --dir .
```

`--no-clone` 只登记，不访问远端；去掉该参数会执行 `git submodule add`。详细边界和首次提交规则见 [开发工作流的 GitGuardian 说明](docs/guides/DEVELOPMENT_WORKFLOW.md#gitguardian-仓库准备与子仓库)。

CI 或团队模板推荐显式参数：

```bash
scale install --agent recommended --profile standard --governance-pack frontend-app --pack core --lang zh --dir . --json
```

SCALE Engine 让 AI Agent 不再只靠"自觉"遵守工程规范。它把探索、规划、实现、验证、评审、发版这些要求变成可执行的命令、门禁和证据文件，让人类可以看见 Agent 做了什么、跳过了什么、为什么能交付或不能交付。

**DeepSeek Harness（DSH）用户**额外有治理插件（Shield 拦截 / Cortex 注入 / 证据链 / 斜杠命令 / skills / 工具卡片）：

```bash
dsh plugin --profile <your-profile> add @hongmaple0820/dsh-scale
dsh --profile <your-profile> --dump-config   # 确认 scale-governance 层未被跳过
```

源码仓库：https://github.com/hongmaple0820/scale-engine
国内镜像：https://gitee.com/hongmaple/scale-engine
npm：https://www.npmjs.com/package/@hongmaple0820/scale-engine
语言：[中文](README.md) | [English](README.en.md)
更新记录：[CHANGELOG.md](CHANGELOG.md) · [更新路线图 ROADMAP.md](ROADMAP.md)
项目官网：[站内文档](https://hongmaple0820.github.io/scale-engine/#learn) · [更新日志](https://hongmaple0820.github.io/scale-engine/#changelog) · [更新路线图](https://hongmaple0820.github.io/scale-engine/#roadmap) · [在线留言（GitHub + Gitee）](https://hongmaple0820.github.io/scale-engine/#guestbook)

## 给 Agent 的最短用法

如果用户反馈“文档太多、看不到重点”，先不要让用户逐条执行命令。打开项目后，把 [Agent 满血工作流一键接入](docs/start/agent-full-workflow.md) 里的提示词发给当前 coding agent，让 Agent 自己检查 SCALE、gbrain、CodeGraph、Graphify、rtk、浏览器/E2E 和飞书消息通道状态，再输出安装计划和验证证据。

核心命令是：

```bash
npx -y @hongmaple0820/scale-engine@latest install --agent recommended --pack core --lang zh --dir .
npx -y @hongmaple0820/scale-engine@latest setup --pack full --memory-provider hrain --memory-mode local-only --apply --yes --dir .
npx -y @hongmaple0820/scale-engine@latest open --dir .
npx -y @hongmaple0820/scale-engine@latest smoke --dir .
```

面板默认走常驻守护模式。打开 `http://127.0.0.1:3210/#agents` 后，用户在 Agent Control 里配置 agent 平台、模型、消息通道、会话队列和飞书 route；Agent runtime 通过 `scale agent-control inbox/reply` 消费队列，不需要用户手写 JSON。

## 它解决什么问题

| 常见问题 | SCALE 的处理方式 |
| --- | --- |
| Agent 没验证却说"测试通过" | 通过 verification profile 和 evidence store 记录真实命令与结果 |
| Agent 跳过需求澄清、设计、TDD 或 review | 通过 `scale context`、`scale diagnose`、`scale tdd`、`scale status` 生成下一步动作 |
| Agent 攒代码不提交，最后难以分段 | 通过 Commit Discipline 监控 git 状态，双阈值告警，自动分组建议 |
| Agent 误提交无关文件或跨仓库改错位置 | 通过 review-gated ship、MOE workspace 和子仓库 blocker 控制边界 |
| 多会话并行开发产生冲突 | 通过 Session Coordinator 文件重叠检测、冲突记录、依赖拓扑排序 |
| 多仓库项目 Git 工作流混乱 | 通过 Cross-Repo Orchestrator 协调分支、合并计划、ship 流水线 |

## 3 分钟看到效果

```bash
mkdir scale-demo && cd scale-demo
npx -y @hongmaple0820/scale-engine@latest install --agent recommended --pack core --lang zh --dir .
npx -y @hongmaple0820/scale-engine@latest preflight --preflight-profile quick --dir .
```

你会得到一套可提交到项目里的治理文件：

- `.scale/verification.json`：服务矩阵和验证 profile
- `.scale/skills.json`：skill 路由、统一来源和证据要求
- `.scale/skills/`：随仓库提交的通用 workflow skills 主来源；旧 `skills/` 仅作为兼容 fallback
- `.scale/tools.json`：CLI/MCP/browser/desktop 工具编排规则
- `.scale/reports/workflow/`：Mini-PRD、plan、verification、review、summary 模板（生成物，不进你的 docs/；已有 `docs/workflow/` 的旧项目原地续写）
- `.scale/manifest.json`：SCALE 在本项目写入的全部产出登记（`scale doctor surface` 可视化）
- `docs/standards/`：工程规范、Git 协作、资源治理规则

继续体验完整闭环：

```bash
scale context grill --task-id TASK-001 --task "加固 OAuth callback"
scale diagnose plan --task-id TASK-001 --symptom "callback 在 state 过期时返回 500"
scale tdd slice --task-id TASK-001 --behavior "拒绝过期 OAuth state" --failing-test "expired state returns 401"
```

完整教程见 [Agent 满血工作流一键接入](docs/start/agent-full-workflow.md)、[npx 与交互式安装指南](docs/start/npx-interactive-install.md)、[3 分钟快速开始](docs/start/quickstart.md)、[23 种 Agent 安装与使用教程](docs/start/agent-installation-guide.md) 和 [官方 Demo Walkthrough](docs/start/agent-governance-demo.md)。如果你在评估 SCALE 和其他工作流的差异，先看 [工作流能力与横向对比](docs/workflow/competitive-comparison.md)。

## 安装

首次试用推荐 `npx`，不需要全局安装：

```bash
npx -y @hongmaple0820/scale-engine@latest install --dir .
```

> **Windows 提示**：若 PowerShell 报 `npx.ps1 … 禁止运行脚本`，改用 `npx.cmd -y @hongmaple0820/scale-engine@latest install --dir .`，或先执行 `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`。

长期高频使用再安装全局 CLI：

```bash
npm install -g @hongmaple0820/scale-engine
scale --version
```

需要 Node.js 22 或更高版本。

如果你希望把 UI skills、RTK、记忆/知识图谱这类第三方能力一起补齐，使用显式 bootstrap，而不是依赖静默自动安装：

```bash
scale setup --pack full --memory-provider hrain --memory-mode local-only --json
scale setup --pack full --memory-provider hrain --memory-mode local-only --apply --yes
scale setup --verify --pack full --json
```

`setup` 默认先出计划；只有显式加 `--apply --yes` 才会执行安装命令。默认记忆供应商是本地 `hrain`，不依赖外部线上服务；知识/代码图谱能力由 knowledge 包验证 CodeGraph 和 Graphify 的真实可用性。

安装入口变更后，先跑安装烟测：

```bash
npm run smoke:setup
make setup-smoke
```

它会验证中英文安装输出、运行时依赖诊断、记忆供应商切换，以及 Graphify/CodeGraph 状态路径；不会执行真实第三方安装。

如果用户机器出现 Windows/Unix 命令差异、PATH 不对、缺 Python/Bun/Cargo/RTK 等问题，先跑：

```bash
scale doctor env --json
```

`scale doctor --json` 会按 `package.json` 的 `engines.node` 校验 Node 版本最低要求并给出升级命令；原生绑定加载失败时会显式输出当前 Node ABI，遇到 `NODE_MODULE_VERSION` 不匹配时提示 `npm rebuild better-sqlite3` 与构建工具修复路径。官网更新路线图支持按状态（全部 / 进行中 / 已发布 / 计划中）筛选，并通过 GitHub 公开 REST API 只读同步仓库 Milestones（无需 token、不写回，失败时不影响本地路线图）。

## 适合谁

- 正在用 Codex、Claude Code、Cursor、Gemini CLI、OpenCode、Aider 等 Agent 写真实项目的团队。
- 有多服务、多仓库、MOE workspace、前后端分离需求的团队。
- 希望 Agent 主动使用 skills、MCP、CLI、浏览器、E2E，但又需要安全边界和证据闭环的团队。
- 经常遇到"AI 改得快，但难审、难验、难维护"的项目负责人。

## 核心能力

| 能力 | 说明 |
|------|------|
| **Workflow Engine** | `define → plan → build → verify → review → ship` 阶段化交付状态机 |
| **Gate System** | build、lint、test、coverage、security、TDD、review 门禁 |
| **AI OS Runtime** | `scale ai-os plan/run/status` — 任务规划、受控运行、治理仪表盘 |
| **Commit Discipline** | 监控 git 状态，双阈值告警，自动分组未提交文件 |
| **Session Coordinator** | 多会话并行协调，文件重叠检测，冲突记录 |
| **Cross-Repo Orchestrator** | 多仓库 Git 工作流编排，协调分支/合并/ship |
| **Task Dependency Graph** | DAG 依赖声明，拓扑排序，环检测 |
| **Ship Pipeline** | 8 步 ship 闭环，支持 dry-run、skip、version bump |
| **Security Audit** | OWASP Top 10 + STRIDE 安全审计引擎 |
| **Role Skills** | 6 个角色化审查视角（eng-manager、security-reviewer、qa-lead 等） |
| **Memory Intelligence** | 6 信号质量评分，跨 provider 冲突检测，新鲜度衰减 |
| **Governance ROI** | 端到端治理 ROI 度量 — token 成本 vs 质量 vs 门禁摩擦 |
| **Scale Shield** | 退出码钩子拦截引擎 — YAML 策略 → hook 脚本编译，40+ 危险命令阻断（含 PowerShell/cmd 原生形态），退出码协议，单一规则源 |
| **Scale Orchestrator** | 声明式编排守护进程 — SCALE_POLICY.md 策略驱动，git worktree 隔离，协调循环 |
| **Scale Cortex** | 证据驱动持续进化 — 本能提取 (Instincts 0.3-0.9)，SessionStart 注入，跨 harness 适配器 |
| **SDD 规范摄取** | `scale spec import-myspec` — MySpec 等 SDD 产物进 `.scale/specs/`（宪法不变量→约束，EARS+ 验收标准→成功标准）；`scale spec conformance` 可追溯性门禁（未追踪标准/幽灵引用/未完成任务即失败，落证据） |
| **产出治理** | `.scale/manifest.json` 写入登记 + `scale doctor surface` 四类可视化 + `scale clean`（dry-run 默认，永不碰 evidence/specs）+ `scale migrate`（v2 布局可回滚）+ `scale uninstall`（证据归档后回收） |
| **DSH 插件** | DeepSeek Harness 治理插件 `@hongmaple0820/dsh-scale` — tools/pre-execute 拦截（工具名映射 + warn→ask）、Cortex 注入、异步证据、6 个斜杠命令、skills 注册、25 张工具卡片 |

## SCALE 2.0 三引擎架构

SCALE 2.0 引入三层引擎，对齐业界前沿项目的核心模式：

| 引擎 | 对标项目 | 核心能力 |
|------|---------|---------|
| **Scale Shield** | agent-hooks-in-depth | 退出码阻断 (exit 0/2)、stdin/stdout JSON 协议、40+ 危险命令拦截、`.scale/` 完整性保护 |
| **Scale Orchestrator** | Symphony WORKFLOW.md | 声明式策略驱动、git worktree 隔离、协调循环、多轮 Worker |
| **Scale Cortex** | ECC Instincts | 观察→模式→本能提取 (置信度 0.3-0.9)、SessionStart 注入、跨 harness (Claude/Codex/Cursor/Gemini) |

```bash
# Shield: 编译策略并安装 hook
scale shield compile
scale shield status

# Orchestrator: 启动声明式编排守护进程
scale orch start
scale orch status

# Cortex: 从失败中学习
scale cortex evolve
scale cortex metrics --days 30
scale cortex inject --minimal
```

## AI OS Runtime

Agent role planning is available through `scale agent plan --task "<task>" --json` and the dashboard Prompt Studio; the generated `agentCollaboration` plan includes selected agent profiles, DAG edges, handoff contracts, review gates, and per-role token budget. The dashboard Agent Control page is the visual entry for remote coding control: choose the agent platform, switch models, bind dashboard/Feishu message channels, queue messages, and expose the agent inbox/reply APIs. Use `scale open --dir .` to keep that control surface resident with health checks, restart count, PID files, and logs, then run `scale smoke --dir .` for one-command acceptance. The same plan is embedded in `scale ai-os plan/run`; `ai-os run --mode guarded` executes only the configured verification commands; it does not invoke an external Agent Executor. Its `agentExecution` section therefore remains `planned` until a real Agent Runtime adapter supplies role, handoff, and review evidence. `scale ai-os status --json` reports the plan and the outstanding execution evidence separately. Dashboard Agent Control's default `governed` runner is also not an Agent executor: it records a governed run as `blocked/not-configured`; select `executor: agent-cli` with a configured CLI command to dispatch to a real local Agent.

AI OS Runtime 是 SCALE 的核心运行时规划层。`scale ai-os plan` 在一次命令里生成风险治理模式、Context Compiler 预算、Memory Provider 召回、Skill Routing 执行计划和 Governance ROI，让 Agent 在开始任务前就知道应该加载什么上下文、调用什么能力、补什么证据。

```bash
scale ai-os plan \
  --task-id TASK-123 \
  --task "修复 OAuth callback auth token 并验证浏览器回调流程" \
  --level L \
  --files src/auth/oauth.ts,src/ui/callback.tsx \
  --budget 8000 \
  --json
```

详细命令见 [AI OS Runtime 文档](docs/AI_ENGINEERING_OS_POSITIONING.md)。

## Unified AI OS Studio

SCALE 提供基于 Preact + SEP-1865 MCP Apps + Hono HTTP 控制面的单文件统一工作台（`scale open --dir .` 或宿主内嵌 MCP App），支持多项目工作区切换与分区隔离、亮色/暗色/系统主题切换、`Ctrl+K` 全局命令面板与首次引导，覆盖 5 大场景域：

- **首页 (`home`)**：治理健康环、交互式 7 日健康趋势图、5 大场景一键启动卡（直接跳转 + 复制/下发 Agent 指令）与待办收件箱（阻塞任务、待审进化、L1/L2 自愈预览）。
- **研发交付 (`delivery`)**：项目分区文档树（`root` / `docs` / `reports` / `.scale/content/`）与实时 Markdown 分栏编辑器、AgentOS 任务队列、11 种 Artifact 状态机、多会话拓扑图与 Shield 拦截观察流。
- **记忆与 Prompt (`memory-prompts`)**：以 **Memloom #1** 为首的多源记忆 Hub（Space 绑定、优先级排序、跨源实时召回测试台、MemoryBrain 毫秒检索与审核），以及 3 域 Prompt 库（工程全周期 / 专家排障审计 / 内容创作）+ 全局/项目自定义模板 CRUD 与变量工作台。
- **内容创作 (`content`)**：4 轨内容工坊（公众号 `wewrite` 五阶段向导与草稿预览、AI 生图与成本估算、视频分镜 `huashu-motion` 与发布包导出、Suno 音乐与 TTS 配音），支持「直接执行」与「Agent 指令」双模式。
- **通道与治理 (`channels-governance`)**：飞书一键扫码授权与群聊选择、6 大 IM 闭环场景开关与每日巡检日报、多平台 IM 矩阵（飞书 / 企业微信 / 钉钉 / Telegram / Slack / 微信只读），以及 23 平台插件同步、规则中心与进化 Diff 审核。

架构与契约细节见 [Unified Studio 架构指南](docs/guides/UNIFIED_STUDIO_ARCHITECTURE.md) 与 [Studio v2 重构方案](docs/plans/STUDIO_V2_REDESIGN_PLAN.md)。

## 学习路径

| 目标 | 入口 | 你应该学会什么 |
| --- | --- | --- |
| 让 Agent 直接接管 | [Agent 满血工作流一键接入](docs/start/agent-full-workflow.md) | 复制提示词，让 Agent 检查 full setup、gbrain、CodeGraph、Graphify、rtk、浏览器/E2E 和飞书消息通道 |
| 无全局安装试用 | [npx 与交互式安装指南](docs/start/npx-interactive-install.md) | 用 `npx` 跑 `onboard`、`init --interactive`、`setup` |
| 先跑起来 | [3 分钟快速开始](docs/start/quickstart.md) | 安装 CLI、初始化治理文件、运行 preflight |
| 接入具体 Agent | [23 种 Agent 安装与使用教程](docs/start/agent-installation-guide.md) | Codex、Claude Code、Cursor、ZCode、Cline、Windsurf 等 23 个 adapter 的初始化、验证和面板入口 |
| 看完整闭环 | [官方 Demo Walkthrough](docs/start/agent-governance-demo.md) | 任务上下文、诊断、TDD、artifact 和验证证据如何串起来 |
| 横向评估 | [工作流能力与横向对比](docs/workflow/competitive-comparison.md) | 与 LangGraph、AutoGen、CrewAI、gstack、Superpowers、ECC、GitHub Agentic Workflows 的定位差异 |
| 接入已有项目 | [SCALE 工作流升级指南](docs/start/workflow-upgrade.md) | `init`、`upgrade check/plan/apply`、本地 `make` 包装入口 |
| 选择治理包 | [Governance Pack 文档](docs/start/README.md) | 不同项目形态应该选哪个 pack |
| 维护或扩展 SCALE | [docs/README.md](docs/README.md) | 文档地图、内部模块和长期维护资料 |
| 开发本仓库 | [docs/guides/GETTING_STARTED.md](docs/guides/GETTING_STARTED.md) | `scale-engine` 仓库自身的工程化工作流 |

## 更新工作流

```bash
scale upgrade check --dir . --lang zh
scale upgrade plan --dir . --html --lang zh
scale upgrade apply --dir . --confirm --lang zh
```

SCALE 把升级分成三层：CLI 自身、已生成到项目里的 governance pack 文件、第三方 skills/MCP/CLI 能力。默认只检查和生成计划，不自动覆盖用户改过的文件。详见 [SCALE 工作流升级指南](docs/start/workflow-upgrade.md)。

## 开发本仓库

```bash
make preflight
make gate-workflow
make gate-quality
make verify PROFILE=default
```

入口文档：
- [docs/guides/GETTING_STARTED.md](docs/guides/GETTING_STARTED.md) — 15 分钟上手
- [docs/guides/DEVELOPMENT_WORKFLOW.md](docs/guides/DEVELOPMENT_WORKFLOW.md) — 日常开发闭环
- [docs/workflow/README.md](docs/workflow/README.md) — 门禁、分支策略和升级入口

## 进阶交付套件：Maple Skills Pro（闭源商业版，独立可选）

开源版 **SCALE Engine** 与免费版 **Maple Skills** 保持完整可用；**本仓库及开源工作流不会自动引入、下载或内置闭源版 `skills-pro`**。

若你是独立开发者、一人公司（OPC）或前置交付工程师（FDE），需要一套覆盖全生命周期的产品交付与商业审计技能包，可了解独立闭源商业版 **Maple Skills Pro v2.0**（18 项高阶技能 · 15 套可执行审计引擎 · 24 宿主矩阵 · Markdown 交付报告导出 · Ed25519 离线授权）：涵盖九阶段闭环、文案与功能歧义审计、Web/App/桌面/小程序/游戏多平台适配、前端工艺去 AI 味与去技术泄露、品牌灵魂与后端选型 ADR、部署与内网穿透安全、零 Cookie 统计与 Hub 降级、反脆 E2E 门禁及声明合规体系。

- 作者官网：[https://scale-os.hongmaple.top/](https://scale-os.hongmaple.top/) · 商业授权：`2496155694@qq.com` · 微信：`mapleCx330` · QQ：`2496155694`

## 社区与推广

| 平台 | 链接 | 说明 |
|------|------|------|
| 作者官网 | https://scale-os.hongmaple.top/ | 开源生态、知识库与商业授权入口 |
| 项目官网 | https://hongmaple0820.github.io/scale-engine/ | 在线静态官网、教程与更新日志 |
| GitHub | https://github.com/hongmaple0820/scale-engine | 源码、Issues、PR |
| Gitee | https://gitee.com/hongmaple/scale-engine | 国内镜像与反馈 |
| npm | https://www.npmjs.com/package/@hongmaple0820/scale-engine | CLI 包下载 |
| X (Twitter) | https://x.com/hongmaple0820 | 英文更新与工程动态 |
| B 站（Bilibili） | https://space.bilibili.com/435181713 | 演示视频与实战教程 |
| 微信公众号 | 鸿枫技术栈 | 版本发布与 AI 工程深度文章（见下方二维码） |
| 个人微信 / QQ | 微信号 `mapleCx330` · QQ `2496155694` | 商业授权与一对一沟通 |
| 商业授权邮箱 | 2496155694@qq.com | 商业源码授权、合作与反馈 |
| QQ 群 | 628043364 | 仅限技术交流（商业授权请走邮箱、官网或联系作者微信/QQ） |

<p align="center">
  <img src="image/wechat-public.jpg" alt="微信公众号：鸿枫技术栈" width="220" />
  &nbsp;&nbsp;
  <img src="image/wechat-id-qr.webp" alt="个人微信" width="220" />
  &nbsp;&nbsp;
  <img src="image/feishu-group-qr.webp" alt="飞书交流群" width="220" />
</p>

## 赞助商 / Sponsors

> 这些工具我们自己也在用，并且和 SCALE Engine 的使用场景互补。它们是赞助伙伴，但推荐基于真实契合度——点不点完全随你。

**OpenDesign Router — 一个账户，管好团队的模型、额度与编码 Agent。**

团队里一旦多人同时跑 Claude Code、Codex 或 OpenCode，模型接入和额度管理很快就会乱。OpenDesign Router 把 100+ 语言 / 图像 / 视频模型、成员独立 Key、共享预算与自动故障转移收进一个账户，不用再为空座位买单。我们推荐它，是因为它正好解决自己用户常遇到的问题：让一套受治理的 Agent 工作流在团队里也能成本可控、可预期。

- 无限席位 · 共享额度 · 20+ Agent 集成
- 查看它覆盖什么：[OpenDesign Router ↗](https://go.open-design.ai/?utm_source=affiliate&utm_medium=creator&utm_campaign=affiliate_evergreen&utm_content=aff_097&ref=899f3749b63f4190961a5d37396e860a)

<sub>披露：以上链接带推荐参数，通过它订阅可能给我们带来少量佣金，不会增加你的价格，也不影响 SCALE Engine 的功能或开源协议。</sub>

## 赞赏与支持

如果 SCALE Engine 节省了你的工程治理时间，或帮助你的团队把 AI Agent 工作流落到可验证、可复盘、可发版的闭环里，欢迎赞赏支持。赞赏用于持续维护、示例项目、文档、测试矩阵和社区支持。

<p align="center">
  <img src="image/wxPay.jpg" alt="微信赞赏" width="220" />
  &nbsp;&nbsp;
  <img src="image/zfb.jpg" alt="支付宝赞赏" width="220" />
</p>

## 开源协议 / License

本项目采用 [SCALE Engine 社区许可协议 v2.0](LICENSE)（PolyForm Perimeter 1.0.1 + 附加条款；英文正文为准）。协议区分两类标的：

- ✅ **免费 —— 使用制品，无需任何授权**：npm 包（`@hongmaple0820/scale-engine`、`@hongmaple0820/dsh-scale`、`@hongmaple0820/opencode-scale`、`@hongmaple0820/magpie-scale`）、GitHub Release 离线整包、`dist/` 输出、静态官网。任何用途免费含商业使用、无需申请、无需付费。
- 💼 **付费 —— 使用源码进行商业活动**：为商业目的 fork / 改造 / 再分发源码、发布闭源衍生品、基于源码提供收费托管或白标服务，须先取得作者书面商业源码授权（[2496155694@qq.com](mailto:2496155694@qq.com)）。
- 📌 **两种情形都适用（署名义务）**：分发制品或衍生作品须保留 LICENSE 与版权声明、显著署名原作者与上游仓库，不得暗示背书，不得售卖以替代本项目为主要目的的竞品。完整条款见 [LICENSE](LICENSE)。

## ⭐ Star History

[![Star History Chart](https://api.star-history.com/svg?repos=hongmaple0820/scale-engine&type=Date)](https://star-history.com/#hongmaple0820/scale-engine&Date)
