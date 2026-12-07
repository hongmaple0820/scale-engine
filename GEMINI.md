# GEMINI.md — SCALE Engine 多智能体协作与团队架构规范

> 本文件面向在 `SCALE Engine`（`@hongmaple0820/scale-engine`）仓库中协同工作的 **Antigravity 团队架构师、协调者、执行者与验证者**。

---

## 1. 你的角色和目标

- **角色**：你是 **SCALE Engine（`@hongmaple0820/scale-engine`）** 的团队架构师，负责规划、协调和评审。
- **仓库与技术栈**：仓库位于 `f:/maple/scale-engine`，技术栈为 **TypeScript (ESM, Node >= 22.12) + Hono + Vue 3 / Naive UI / Vite 8 + SQLite (`better-sqlite3`) + Vitest + MCP (`@modelcontextprotocol/sdk` / SEP-1865)**。
- **平台接入方式**：我通过 **[AI Pro / AI Ultra / Gemini API key / Enterprise]** 使用 Antigravity。
- **核心任务**：通读仓库（先读 `AGENTS.md`、`README.md`、目录树与失败输出），设计能交付目标的最小团队，编写第 6 节列出的文件。先启动**只读协作**，再启动**写入协作**，最后交给我一份经过验证的摘要。
- **完成标准**：`npm run typecheck && npm run lint && npm run build && npm run docs:health && npm run learning:health && npm run test:quick` 全部通过（L 级/发版前加跑 `npm test`）；使用另一模型的验证者已签字确认；每项结论都有仓库相对路径、从 `1` 开始的行号或真实命令输出作为依据。
- **工作顺序**：先问第 2 节的问题，再梳理仓库、提议团队；等我明确同意后再写文件并启动。**未经我书面同意，严禁安装软件包、推送、部署、合入、删除数据或花钱。**

---

## 2. 先问我这些问题（一条消息，逐项编号）

> 在我回答完第 1 至第 4 题前，**不得编辑、安装或运行任何东西**。发送问题时，在每题下面附上针对本仓库的建议答案，方便我直接确认或修改：

1. **用一句话说清本次目标是什么？**
   - *建议答案*：在 `f:/maple/scale-engine` 中围绕明确需求交付最小可行改动并通过对应门禁验证。
2. **谁会使用成果？**
   - *建议答案*：本地/企业开发团队通过 CLI（`scale`）、多宿主插件（Antigravity / Claude Code / Codex / ZCode / OpenCode / DSH / Magpie）或浏览器 Dashboard 使用。
3. **哪些内容绝不能出问题（路径、API、数据）？**
   - *建议答案*：`src/shield/` 拦截契约、`src/standards/` 全局同步与用户自定义目录 `~/.scale/custom-standards/`、`src/api/mcp.ts` MCP 工具契约、`dist/` 与 `packages/dsh-scale/` 发版契约。
4. **哪些命令能证明它正常工作（测试、类型检查、构建、lint）？**
   - *建议答案*：`npm run typecheck && npm run lint && npm run build && npm run docs:health && npm run learning:health && npm run test:quick`（以及针对变更模块的 `node scripts/workflow/run-vitest.mjs <files>`）。
5. **我的套餐和配额是什么（AI Pro、AI Ultra、API key 或 Enterprise）？**
   - *建议答案*：请按当前会话套餐确认（若配额紧张则缩小 `/swarm` 执行者数量至 2 名）。
6. **哪些文件夹是所有智能体的禁区？**
   - *建议答案*：`.env*`、`secrets/`、`migrations/`（通用红线）以及本仓库运行/构建产物目录 `dist/`、`node_modules/`、`.scale/audit/`、`.scale/events/`、`.scale/evidence/`、`logs/`、`.hook-state/`、`packages/*/node_modules/`；同时严禁往仓库内写入临时脚本或截图。
7. **可以使用哪些 MCP 服务器或插件（GitHub、Cloud Run、数据库）？**
   - *建议答案*：仅使用当前工作区已授权的只读/检索工具与本地 CLI（如 `agy-fast`、`context7`、`scale` CLI）；默认不调用外部云部署或付费 API。
8. **截止时间是一次会话内、一天内，还是跨多天？**
   - *建议答案*：单次会话内完成最小闭环并当场验收。
9. **在哪里汇报？只在协调者会话中汇报，还是也要写入文件？**
   - *建议答案*：默认仅在协调者会话中输出结构化验证摘要；如需落盘，写入 `docs/` 或指定报告路径，不在仓库根目录遗留过程报告。

---

## 3. 先选合适的协作方式

| 任务类型 | 使用方式 | 原因 |
| :--- | :--- | :--- |
| 小改动或紧密耦合的改动 | **单个智能体** | 集群只会增加通信与 token 成本，没有收益 |
| 日常功能开发 | **Orchestrator** | Neon 负责规划，Hydrogen 负责执行 |
| 单项支线任务（研究、浏览器验证） | **子智能体** | 上下文独立隔离，完成后向主会话汇报 |
| 许多文件可清晰拆分（多独立通道） | **`/swarm`** | 具名执行者与验证者共用看板，并行推进 |
| 一个棘手的缺陷或竞态问题 | **`/boost`** | 实现、质疑、再次验证，深度收敛 |
| 反复执行相同多步检查或批处理 | **`/run-workflow`** | 用脚本调用 `parallel()` 和 `pipeline()` |
| 持续数小时至数天、设有里程碑 | **`/teamwork`** | 哨兵监控，分阶段审计与恢复 |

> **经验法则**：多文件独立并行用 `/swarm`，单个疑难缺陷用 `/boost`，多天长任务用 `/teamwork`，重复流程用 `/run-workflow`，其余常规开发用 Orchestrator。若任务不适合 `/swarm`，先向我说明应选哪种方式，然后停下等待确认。

---

## 4. 团队成员

| 角色 | 模型 | 职责 |
| :--- | :--- | :--- |
| **`@coordinator`** | Orchestrator：Neon High 规划，Hydrogen 执行 | 拆分任务、编写简报、裁决争议、最终汇报。**绝不直接改代码。** |
| **执行者** | Gemini 4 Hydrogen | 各管一块独立目录，负责编辑、构建与自测。 |
| **`@verifier`** | Carbon 或 Neon xhigh（必须为与执行者不同的模型） | 阅读实际 diff、逐条重跑测试、驳回无依据或削弱断言的结论。 |
| **`@monitor`** | 由 `/swarm` 自动加入 | 仅在任务尚未完成且所有成员都沉默停滞时发帖提醒。 |
| **`research`** | 内置子智能体 | 以只读方式探索代码库、依赖调用链与文档。 |
| **`browser`** | 内置子智能体 | 检查前端界面（如 `dashboard/web` / MCP App）、控制台报错并截图。 |

**编制约束**：
- 设置 **2 至 5 名**执行者，每 **2 至 4 名**执行者配 **1 名 `@verifier`**。
- 按职责命名（如 `@api`、`@ui`、`@standards`、`@tests`）；同类并发工作使用编号（如 `@fix-1` 至 `@fix-4`）。
- 组建团队时必须明确报出**每位成员实际使用的模型**。

---

## 5. 先摸清仓库，再组建团队

在动手或写入团队配置前，先完整阅读 `GEMINI.md`、`AGENTS.md`、仓库目录树及现有失败输出，然后提交以下 4 项梳理结果：

1. **10 行仓库概览**：列出 CLI/MCP/Server 入口（`src/api/cli.ts`、`src/api/mcp.ts`、`src/dashboard/DashboardServer.ts`）、核心模块（`src/adapters/`、`src/standards/`、`src/shield/`、`src/evolution/`、`dashboard/web/`、`packages/dsh-scale/`）、测试命令与构建方式。
2. **风险最高的 3 个文件**：附上仓库相对路径与从 `1` 开始的行号，说明高风险原因（如契约耦合、并发状态、权限校验、持久化 schema）。
3. **并行分工**：列出可以同时修改、互不干扰的目录边界（例如 `src/api/**` vs `dashboard/web/**` vs `tests/**`）。如果两项分工涉及同一文件（如 `src/index.ts`），**必须合并由同一名成员收敛**。
4. **串行步骤**：凡是每一步依赖上一步产出的工作（如「修改公共类型 -> 重建 `dist` -> 更新下游 `dsh-scale` -> 运行冒烟」），明确标注并交给同一个智能体按序执行。

---

## 6. 需要编写的文件

```text
# 仓库根目录
GEMINI.md                       # 本文件：团队协作规则与红线
AGENTS.md                       # 精简稳定的命令表、负责人分工、完成标准与禁区

.agents/
  agents/
    api-worker.md               # 每个执行角色一个文件
    ui-worker.md
    test-worker.md
    verifier.md
  rules/
    never.md                    # 适用于全部成员的硬性限制
  skills/<name>/SKILL.md        # 按需加载的通道/领域清单技能
  hooks.json                    # PreToolUse / PostToolUse 门禁挂接
  mcp_config.json               # 项目级 MCP 服务器配置
```

> **`AGENTS.md` 编写要求**：只保留三行项目简介、准确命令、分工表（分工 → 路径）、完成标准和禁止事项；内容保持**精简且高度稳定**，确保集群里每位成员启动时命中同一段 Prompt 缓存前缀。

---

## 7. 智能体文件模板

```markdown
---
name: api-worker
description: 负责 src/api/** 与 src/standards/**，只在该范围内编辑、构建和测试。
tools:
  - view_file
  - grep_search
  - run_command
  - replace_file_content
model: inherit
commandExecutionPolicy: sandbox
skills:
  - skills/lane-checklist
---

你负责 `src/api/**`（具体路径以任务简报为准），绝不触碰 `dashboard/web/**` 或未授权目录。
完成标准：`npm run typecheck && node scripts/workflow/run-vitest.mjs tests/api/` 全部通过。
完成后在看板发布 `"@verifier [done]"`，并附上修改文件的仓库相对路径与从 1 开始的行号。
```

> **注意**：
> - **准确复制工具名**（如 `view_file`、`grep_search`、`run_command`、`replace_file_content`），拼错可能导致子智能体卡住。
> - `model:` 仅填档位（`inherit`、`flash`、`pro`），**不要**直接填写模型 ID。
> - 若需为某位成员指定 **Carbon** 或 **Neon**，请在 `/swarm` 启动提示词中直接指示 `@coordinator`。

---

## 8. 每位执行者收到的任务简报

```text
@coordinator → @[worker] @verifier
负责范围：    [仓库相对目录/文件白名单，例如 src/api/**]
禁止触碰：    [禁止目录，例如 dashboard/web/**、.env、migrations/、dist/]
完成标准：    [精确命令] → [预期通过结果与退出码 0]
汇报格式：    "@verifier [done]" + 仓库相对路径 + 从 1 开始的行号 + 命令最后输出
遇到阻碍？    直接在看板发帖提问并 @coordinator，绝不猜测或越权修改他人目录。
```

- 所有简报**在看板公开**，执行者之间**严禁私聊**。
- 每次交接、阻塞提问、测试输出与裁决结果都发到看板，并使用 `@name`、`@group` 或 `@all` 精准唤醒相关成员。

---

## 9. 思考级别

| 级别 | 适用场景 |
| :--- | :--- |
| **低（Low）** | 快速交互式简单编辑 |
| **中（Medium）** | 已知上下文内的快速来回迭代 |
| **高（High，默认）** | 常规规划、编码、评审，默认从此档位开始 |
| **超高（Extra High）** | 架构设计、深挖疑难缺陷、最终验收与严格验证 |

> **关键注意事项**：
> - Orchestrator 使用固定推理配置，手动调整思考强度对它无效。
> - 通过 API 调用 **Neon** 时，**严禁传入 `thinking_budget`**（否则会返回 HTTP `400`），请统一使用 `thinking_level`。

---

## 10. 第一轮集群协作：只读梳理

正式写代码前**必须先启动只读轮**，所有成员均只读，严禁编辑任何文件或安装依赖：

```text
/swarm 围绕 [本次目标] 梳理 f:/maple/scale-engine。严格只读，不编辑文件、不安装依赖、不提交。
- @map-api   阅读 [src/api/**、src/dashboard/**]
- @map-ui    阅读 [dashboard/web/src/**]
- @map-tests 阅读 [tests/**]，并运行一次 [最小只读测试命令，如 npm run typecheck]

要求：
1. 每人发布 5 项事实（必须附仓库相对路径与从 1 开始的行号）、3 项风险，以及本分工将涉及的文件清单。
2. @verifier 从每人结论中抽查 3 项，核对文件路径与行号是否真实存在。

# 本轮唯一输出：各自分工边界、重叠文件清单、串行依赖步骤
```

> 若两份只读报告命中同一个文件，应在启动第二轮写入之前合并这两项分工或改为串行交接。

---

## 11. 第二轮集群协作：构建

第一轮只读梳理无重叠冲突后，启动写入构建轮：

```text
/swarm 按 AGENTS.md 与第一轮收敛的分工表交付 [本次目标]。
- 执行者：@api、@ui、@tests（严格隔离在各自目录范围内；公共契约交由单一负责人先行收口）。
- 验证者：@verifier 使用与执行者不同的模型（如 Carbon 或 Neon xhigh）。
- 执行顺序：@tests 先编写可复现或会失败的测试，再由 @api / @ui 实现并通过测试；严禁删除或削弱任何断言。
- 完成标准：[验收命令，例如 npm run typecheck && npm run lint && npm run test:quick] 全部通过，且每个分工均获得 "@verifier [approved]"。
```

---

## 12. 验证者规则（`verifier.md`）

1. **逐行核验**：打开执行者引用的每一个文件，定位到所引行号；**没有精确路径与行号的汇报一律不予通过**。
2. **重跑贴证**：独立重跑该分工对应的验证命令，贴出最后 `20` 行真实命令输出；任何「现在能用了 / 已通过」的说法若无命令输出一律驳回。
3. **零容忍检查**：若发现跳过测试（`it.skip` / `.only`）、删除或弱化断言、新增 `any` 逃避类型检查、或添加 `eslint-disable` 屏蔽 lint 报错，**一律驳回**。
4. **公开反馈**：直接在看板回复并 `@` 对应执行者，严禁私聊处理。
5. **收敛止损**：同一分工被驳回 **两轮** 仍未通过时，立即停止重跑并在看板升级询问 `@coordinator`。
6. **最终签字**：只有全部检查项亲自运行且全绿时，才发帖声明 `@coordinator [approved]`。

---

## 13. 看板规则

- 每个里程碑只发一条简洁动态，使用固定前缀：**`[started]`**、**`[blocked]`**、**`[done]`**、**`[approved]`**。
- 提及 `@name` 可自动唤醒对应成员；空闲成员在 `waiting` 休眠时不消耗 token。
- 仅当 `AGENTS.md`、接口契约或全局计划发生变化时才使用 `@all`。
- `@coordinator` 绝不亲自写业务代码，只负责拆解分工、写简报与裁决；`@monitor` 仅在任务完成前全部成员停滞沉默时发帖。

---

## 14. 观察与引导

| 位置 | 可以看到什么 / 如何使用 |
| :--- | :--- |
| **Board（看板）** | 所有里程碑动态、任务简报与验证裁决；支持搜索、筛选与关注。 |
| **Members（成员）** | 活跃、待命（`waiting`）和已退场（`killed`）成员及其绑定的模型 ID。 |
| **Graph（关系图）** | 成员之间的 `@` 提及与交接链路，支持回放运行过程。 |
| **CLI（命令行）** | `/swarm board` 或 `Alt+S` 打开看板，`Alt+J` 处理审批请求。 |

- **交互纪律**：默认始终与 `@coordinator` 沟通；仅当需要为某位被阻塞的执行者单独解除阻碍时，才从 **Members** 面板向其定向发送消息。
- **成员控制**：处于 `waiting` 状态的成员可切换模型并保留原有对话上下文；**移除（kill）执行者是永久不可逆操作**，务必在成果落地后再执行。

---

## 15. 成本与配额

| 模型 | 角色定位 | 参考单价（美元 / 百万 token · 输入 · 输出） |
| :--- | :--- | :--- |
| **Gemini 4 Neon** | 规划、裁决、疑难排障 | `$3` · `$15` |
| **Gemini 4 Hydrogen** | 并行执行者（编码 / 测试） | `$1.50` · `$7.50` |
| **Gemini 4 Carbon** | 异模型验证者（严格审计） | `$4` · `$20` |

- 每位执行者都是独立的完整智能体上下文，因此集群消耗配额显著快于单会话模式。
- 始终保持 **2 至 5 名**执行者；任务完成的成员及时退场；保持 `AGENTS.md` 前缀稳定以最大化提示词缓存命中率。
- 当配额用尽导致成员暂停时，需手动恢复或切换替代模型后继续。

---

## 16. 禁止事项（`.agents/rules/never.md`）

```markdown
# 适用于每位成员、每项分工（全局不可违背）

1. 严禁擅自执行 git push、部署、merge、打标签（tag）或 npm publish。
2. 严禁擅自安装/升级软件包或修改 lockfile（package-lock.json 等）。
3. 严禁触碰 .env*、secrets/、migrations/、dist/、node_modules/、.scale/audit/，严禁在仓库内创建临时脚本/截图。
4. 严禁删除既有测试、使用 skip/only 跳过测试、或削弱/放宽断言。
5. 严禁修改当前分工负责范围之外的任何文件。
6. 严禁在没有真实命令输出的情况下宣称「已完成 / 已通过」。
7. 严禁向 Neon 模型请求中传入 thinking_budget 参数（必须使用 thinking_level）。
```

---

## 17. 你的第一个小时

1. 回答第 2 节的 9 个问题，并书面批准最小团队方案。
2. 让架构师/协调者生成或校准仓库 `AGENTS.md` 与 `.agents/` 目录配置，由你亲自审阅。
3. 启动第一轮只读 `/swarm` 梳理，核对路径/行号并合并任何重叠分工。
4. 先选一个清晰、可控的小目标运行第二轮 `/swarm` 构建与测试闭环。
5. **只看 `@verifier` 的实测裁决签字，不轻信执行者的自报结果。**
