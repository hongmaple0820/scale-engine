# SCALE Unified AI OS Studio 架构与演进蓝图

> 本文档固化 SCALE Engine 控制面与内嵌 Studio 的 6 项架构决策、领域拆分、分级自愈边界、UI 设计 Token 与三期演进路线，作为 Phase 1–3 开发的统一契约。

---

## 1. 核心架构决策（`/grill-me` 共识）

| 维度 | 已锁定方案 | 解决的核心痛点 |
| --- | --- | --- |
| **产品定位** | 全功能 **AI OS 超级平台**，将原浏览器端 13 个页面能力分 3 期统一收口进 IDE 内嵌 Studio | 消除功能分散与内外体验不一致 |
| **信息架构（IA）** | **5 大领域工作台** + 顶部 L2 二级 Tab + 全局 `Cmd/Ctrl + K` 命令面板直达 13 个子模块 | 兼顾全功能覆盖与首屏克制降噪 |
| **双端统一架构** | **Preact（~4KB）组件库 + `DataTransport` 适配层**（内嵌 SEP-1865 MCP / 浏览器 HTTP+SSE），后端按领域拆分独立 Facade | 消灭 Vue SPA（8,590 行）与原生 DOM 双端重复开发与 `innerHTML` 全量重建失焦 |
| **分级自愈边界** | **L1 安全幂等自动修 + L2 漂移预览一键修 + L3 规则/回滚/卸载带 Diff 人工确认** | 兼具零摩擦自愈与高危操作安全边界 |
| **UI 与交互体系** | Linear / Raycast 工程控制面美学（中性底色、1px 发丝边框、宿主主题继承、`tabular-nums`、右侧滑出 Drawer、`Cmd+K`、纯 SVG 图表与 Diff 对比） | 告别粗糙后台表单，建立专业开发者控制面体验 |
| **交付节奏** | 3 期渐进落地，每期独立闭环并通过 `typecheck + lint + build + vitest + AGY E2E` 实测验收 | 风险可控，不破坏既有浏览器 SPA 与发版契约 |

---

## 2. 信息架构：5 大领域工作台 × 13 个子模块

| 一级工作台 (`WorkspaceDomainId`) | L2 二级子页面 | 对应原浏览器 13 页 | 落地阶段 |
| --- | --- | --- | --- |
| **指挥台 (`command`)** | `总览与自愈`、`Shield 拦截流`、`成本与指标` | `overview`、`monitoring`、`costs` | **已完成 (Phase 1)** |
| **治理进化 (`governance`)** | `规范中心`、`进化审核`、`多平台插件`、`项目与发布` | `standards`、`agents`（扩展） | **已完成 (Phase 1)** |
| **任务编排 (`work`)** | `工作流与产物`、`AgentOS 运行态`、`多会话拓扑` | `workflow`、`agentos`、`topology` | **已完成 (Phase 2)** |
| **通道集成 (`integrations`)** | `Agent 控制队列`、`飞书与外部通道` | `agents`、`integrations` | **已完成 (Phase 2)** |
| **知识与创作 (`knowledge`)** | `知识库与图谱`、`文档中心`、`Prompt 工坊`、`Media 工坊` | `knowledge`、`documents`、`prompts`、`media` | **已完成 (Phase 3)** |

> 全局 `Cmd/Ctrl + K` 命令面板始终可直接检索并跳转到上述全部 13 个子模块与高频动作（体检、自愈、同步、扫描、新建规范、外跳浏览器）。

---

## 3. 双端统一技术架构

```mermaid
flowchart LR
  UI["Preact Studio UI (~4KB JSX)"] --> TP{"DataTransport"}
  TP -->|"IDE 内嵌 (SEP-1865)"| MCP["McpStudioTransport (postMessage JSON-RPC)"]
  TP -->|"浏览器控制台"| HTTP["HttpStudioTransport (Fetch + SSE)"]
  MCP -->|"scale_app_state / scale_app_action"| FACADE["Domain Facades (GovernanceSelfHeal / CommandCenter / Workflow / Integrations / Knowledge)"]
  HTTP -->|"/api/app/state & /api/app/action"| FACADE
  FACADE --> CORE["Standards / Shield / Evolution / Memory / Prompts / Media Core"]
```

- **双端单文件构建**：[build-mcp-app.mjs](../../scripts/release/build-mcp-app.mjs) 使用 `rolldown` 将 `dashboard/mcp-app/src/main.tsx` 与 `styles.css` 统一打包为零外部请求的 `dist/plugin-bundle/dashboard-app.html` 与 `dist/dashboard/spa/index.html`；IDE 内嵌自动走 `McpStudioTransport`，`scale open` 浏览器访问自动走 `HttpStudioTransport` + URL Hash 路由。
- **后端领域收口**：[CommandCenterFacade.ts](../../src/dashboard/CommandCenterFacade.ts)、[WorkflowFacade.ts](../../src/dashboard/WorkflowFacade.ts)、[IntegrationsFacade.ts](../../src/dashboard/IntegrationsFacade.ts)、[KnowledgeStudioFacade.ts](../../src/dashboard/KnowledgeStudioFacade.ts) 与 [GovernanceSelfHeal.ts](../../src/standards/GovernanceSelfHeal.ts) 为 HTTP 控制面与 MCP App 提供完全一致的数据结构与事务动作。

---

## 4. L1 / L2 / L3 分级自愈机制

| 级别 | 定位 | 包含检查项 / 场景 | 执行策略 |
| --- | --- | --- | --- |
| **L1** | 安全幂等修复 | `custom-standards-integrity`（备份损坏 `overrides.json` 后重建）、`evolution-dirs-integrity`（补齐 `.scale/evolution` 目录） | 初始化采集状态与执行 `diagnoseGovernanceHealth` 时自动无感修复，并将修复项记入 `autoHealedL1` 与生命周期审计日志 |
| **L2** | 配置漂移同步 | `detected-agents-synced`（已安装宿主规则漂移）、`antigravity-plugin-integrity`（AGY 插件资产损坏/缺失） | 通过 `preview_self_heal` 在右侧 Drawer 预览影响宿主列表与预期分值，用户确认后一键重同步 |
| **L3** | 高风险 / 人工裁决 | `pending-evolution-candidates`（规则入库审核）、`workspace-gate-status`（增量门禁阻塞）、`rollback_evolution`、`uninstall_apply` | 禁止自动静默变更；必须经由 Diff 对比或卸载影响清单抽屉由人工显式确认 |

---

## 5. Linear / Raycast UI 与交互规范

- **色彩与宿主融合**：优先继承 SEP-1865 宿主下发的 `--color-background-*`、`--color-text-*`、`--color-border-*` CSS 变量；无注入时回退中性深/浅色板（dark `#0b0d12` / light `#f7f8fa`）与 `1px` 发丝边框。
- **数据排版**：所有分值、命中计数、Token 与 USD 成本使用 `font-variant-numeric: tabular-nums` 等宽对齐，杜绝列表数值抖动。
- **渐进式披露**：主画布保留三层金字塔（健康 Hero → 4 张可点击 KPI + SVG Sparkline → 高信号行动列表），新建规则、L2 自愈预览、L3 规则 Diff 审核、卸载清单与文档编辑一律收口到右侧 460px **Slide-over Drawer**。

---

## 6. 三期交付计划与验收标准

- **Phase 1（已完成）**：安装 `preact`，落地 `CommandCenterFacade`、分级自愈 `GovernanceSelfHeal`、Preact Studio 架构（指挥台完全体 + 治理进化完全体 + `Cmd+K` + Drawer + DiffViewer + SVG Sparkline）。
- **Phase 2（已完成）**：拆出 `WorkflowFacade` 与 `IntegrationsFacade`，原生接管 `work`（Artifact 状态流转、AgentOS、SVG 拓扑）与 `integrations`（Agent 控制队列、飞书路由配置、一键通道自愈）。
- **Phase 3（已完成）**：落地 `KnowledgeStudioFacade` 与原生 `KnowledgeView`，实现浏览器 `HttpStudioTransport` 双端切换与 URL Hash 路由，正式退役旧版 Vue SPA。
