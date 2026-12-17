# SCALE Engine 多智能体协作与团队架构规范（完整手册）

> 本文件由根目录 `GEMINI.md` 外迁精简而来，供协调者、执行者与验证者按需读取。常驻入口见 [GEMINI.md](../../GEMINI.md) 与 [AGENTS.md](../../AGENTS.md)。

---

## 1. 你的角色和目标

- **角色**：你是 **SCALE Engine（`@hongmaple0820/scale-engine`）** 的团队架构师，负责规划、协调和评审。
- **仓库与技术栈**：**TypeScript (ESM, Node >= 22.12) + Hono + Preact (MCP App / Studio v6) + SQLite (`better-sqlite3`) + Vitest + MCP (`@modelcontextprotocol/sdk` / SEP-1865)**。
- **核心任务**：通读 `AGENTS.md`、`README.md`、目录树与失败输出，设计能交付目标的最小团队。先启动**只读协作**，再启动**写入协作**，最后交出经过实证的摘要。
- **完成标准**：`npm run typecheck && npm run lint && npm run build && npm run docs:health && npm run learning:health && npm run test:quick` 全部通过（L 级/发版前加跑 `npm test`）；使用另一模型的验证者已签字确认；每项结论都有仓库相对路径、从 `1` 开始的行号或真实命令输出作为依据。
- **工作顺序**：先问第 2 节的问题，再梳理仓库、提议团队；等明确同意后再写文件并启动。**未经书面同意，严禁安装软件包、推送、部署、合入、删除数据或花钱。**

---

## 2. 先问清楚这些问题（一条消息，逐项编号）

1. **用一句话说清本次目标是什么？**
   - *建议答案*：围绕明确需求交付最小可行改动并通过对应门禁验证。
2. **谁会使用成果？**
   - *建议答案*：通过 CLI（`scale`）、多宿主插件或浏览器 Studio Dashboard 使用。
3. **哪些内容绝不能出问题（路径、API、数据）？**
   - *建议答案*：`src/shield/` 拦截契约、`src/standards/` 全局同步与 `~/.scale/custom-standards/`、`src/api/mcp.ts` MCP 工具契约、`dist/` 与 `packages/` 发版契约。
4. **哪些命令能证明它正常工作（测试、类型检查、构建、lint）？**
   - *建议答案*：`npm run typecheck && npm run lint && npm run build && npm run docs:health && npm run learning:health && npm run test:quick`。
5. **套餐与配额限制是什么？**
   - *建议答案*：按当前会话套餐确认（若配额紧张则缩小 `/swarm` 执行者数量至 2 名）。
6. **哪些文件夹是禁区？**
   - *建议答案*：`.env*`、`secrets/`、`migrations/`、`dist/`、`node_modules/`、`.scale/audit/`、`.scale/events/`、`.scale/evidence/`、`logs/`、`.hook-state/`；同时严禁往仓库内写入临时脚本或截图。
7. **可以使用哪些 MCP 服务器或插件？**
   - *建议答案*：仅使用当前工作区已授权的只读/检索工具与本地 CLI。
8. **截止时间是一次会话内、一天内，还是跨多天？**
   - *建议答案*：单次会话内完成最小闭环并当场验收。
9. **在哪里汇报？**
   - *建议答案*：默认仅在协调者会话中输出结构化验证摘要；如需落盘，写入 `docs/`。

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

---

## 4. 团队成员与编制约束

- **`@coordinator`**：拆分任务、编写简报、裁决争议、最终汇报，**绝不直接改代码**。
- **执行者（2-5 名）**：按职责命名（`@api`、`@ui`、`@tests`），各管独立目录。
- **`@verifier`**：使用与执行者不同的模型（每 2-4 名执行者配 1 名）。
- **`@monitor`**：仅在未完成且全员沉默停滞时唤醒。
- **`research` / `browser`**：只读探索与真实浏览器截图验收子智能体。

---

## 5. 先摸清仓库，再组建团队

1. **10 行仓库概览**：列出 CLI/MCP/Server 入口（`src/api/cli.ts`、`src/api/mcp.ts`、`src/dashboard/DashboardServer.ts`）、核心模块（`src/adapters/`、`src/standards/`、`src/shield/`、`src/prompts/`、`dashboard/mcp-app/`、`packages/`）、测试与构建命令。
2. **风险最高的 3 个文件**：附相对路径与 1-based 行号。
3. **并行分工**：互不重叠的目录边界；若涉及同一文件必须合并由同一成员收敛。
4. **串行步骤**：依赖上一步产出的工作交给同一个智能体按序执行。

---

## 6. 团队配置文件结构

```text
GEMINI.md                       # 精简常驻入口与红线（<= 250 tokens）
AGENTS.md                       # 精简稳定的命令表、分工、完成标准与禁区
.agents/agents/*.md             # 执行角色与 verifier 定义
.agents/rules/never.md          # 硬性禁止事项
.agents/skills/<name>/SKILL.md  # 按需加载通道清单
```

---

## 7. 智能体文件模板与任务简报

- 工具名必须精确（`view_file`、`grep_search`、`run_command`、`replace_file_content`）；`model:` 仅填档位（`inherit`、`flash`、`pro`）。
- 看板简报公开流转：写清负责白名单、禁止目录、精确验证命令与退出码 0 要求；遇到阻碍发帖 `@coordinator`，绝不越权改他人目录。

---

## 8. 思考级别与模型注意

- **Low / Medium / High（默认）/ Extra High**：常规编码用 High，架构与最终验收用 Extra High。
- 通过 API 调用 **Neon** 时，**严禁传入 `thinking_budget`**，统一使用 `thinking_level`。

---

## 9. 两轮集群协作流程（只读梳理 → 构建交付）

1. **第一轮（只读梳理）**：`@map-api`、`@map-ui`、`@map-tests` 只读发布 5 项事实（含相对路径+行号）、3 项风险与文件清单；`@verifier` 抽查核对。若命中同一文件，合并分工后再写代码。
2. **第二轮（写入构建）**：`@tests` 先写可复现失败测试 → 执行者实现并过测试 → `@verifier` 独立重跑命令并贴出最后 20 行输出。

---

## 10. 验证者铁律与看板纪律

- 无精确路径/行号或无真实命令输出一律驳回。
- 发现 `it.skip`/`.only`、删弱断言、新增 `any` 逃避类型检查或 `eslint-disable` **一律驳回**。
- 同一分工连续驳回两轮升级 `@coordinator`。
- 看板使用固定前缀 `[started]`、`[blocked]`、`[done]`、`[approved]`；`kill` 执行者前必须先落地成果。

---

## 11. 全局禁止事项（`.agents/rules/never.md`）

1. 严禁擅自 `git push`、部署、`merge`、打 tag 或 `npm publish`。
2. 严禁擅自安装/升级依赖或修改 lockfile。
3. 严禁触碰 `.env*`、`secrets/`、`migrations/`、`dist/`、`node_modules/`、`.scale/audit/`，不在仓库内遗留临时脚本或截图。
4. 严禁跳过测试、删弱断言或修改当前分工范围外的文件。
5. 严禁无真实命令输出宣称通过；严禁向 Neon 传 `thinking_budget`。
