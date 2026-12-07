# SCALE Studio v2 重构与生产就绪架构方案（M1–M4）

> 本文档定义 SCALE Unified AI OS Studio v2 的总体架构、6 项核心架构决策与 M1–M4 里程碑交付契约。目标：将控制面从“多 Tab 调试面板”升级为“多项目强隔离、Memloom 级视觉与信息密度、覆盖研发交付与内容创作全链路”的一体化 AI OS 工作台。

---

## 1. 总体目标与设计原则

1. **真实项目强隔离**：所有工作台快照（`commandCenter`、`workflow`、`integrations`、`knowledge`）及文档树严格绑定到当前激活的 `projectDir` 与 `memorySpace`，杜绝跨项目串台或误读插件安装目录。
2. **Memloom 级视觉与交互品质**：采用克制的 Light / Dark / System 双态 Token、16px 统一线性 SVG 图标体系、清晰层级与分栏布局，去除调试台式的冗余文案与视觉噪音；所有 UI 文案严格遵循需求，不添加原型外说明小字。
3. **双端一致的 SEP-1865 + HTTP 传输层**：同一套后端 Facade 与动作契约同时服务于 IDE 侧边栏（`scale_app_state` / `scale_app_action`）与独立浏览器控制台（`/api/app/*` + `/api/studio/*`）。
4. **安全优先与可验证交付**：路径穿越/敏感文件（`..`、`.env`、`secrets/`）零容忍拦截；绝不向前端暴露明文密钥；每个里程碑均需通过 `typecheck`、`docs:health`、单元/E2E 测试与异模型独立审计。

---

## 2. 六项核心架构决策

### 决策 1：项目分区彻底隔离（Project Partition Isolation）
- **注册表持久化**：新增 `src/dashboard/WorkspaceRegistry.ts`，将用户登记的业务项目持久化在 `~/.scale/workspaces.json`（测试支持 `homeDir` 注入），并与 `GovernanceSelfHeal` 的 `isPluginInstallPath` / `rememberWorkspaceDir` 复用联动。
- **元数据模型（`RegisteredWorkspace`）**：
  - `id`、`name`、`projectDir`、`alias?`、`memorySpace?`、`defaultAgent?`、`defaultChannelId?`、`pinned?`、`lastOpenedAt`、`createdAt`。
- **分区分区解析（`resolveWorkspacePartition`）**：按项目隔离 `.scale/memory/brain.sqlite`、`.scale/reports/workflow/`、`.scale/content/` 与工作流产物；切换工作区（`switch_workspace`）后，全量快照同步切换并过滤不属于当前项目的观测流与制品。
- **项目文档树（`docTree`）**：在 `KnowledgeStudioFacade` 中提供 `ProjectDocTreeGroup[]`（`root`、`docs`、`reports`、`content` 四个显式分区），允许在当前项目 `.scale/content/**/*.md` 内安全读写 Markdown 草稿，同时继续硬阻断 `..`、`.env`、`secrets/` 与非 `.md` 写入。

### 决策 2：Memloom 级记忆中枢（Memloom Memory Hub）
- **混合检索与分层治理**：基于 `MemoryBrain` 与外部记忆源探针（`gbrain`、`graphify`、`memloom`、`scale-memory`），支持关键词/语义混合检索、按 `layer` 与 `type` 多维过滤、节点详情与溯源展示。
- **图谱与时间线联动**：提供记忆节点关系脉络与按时间倒序的演化视图，支持 `approve` / `reject` / `stale` / `restore` 审核动作与进化候选规则互通。

### 决策 3：三域 Prompt 模板库与自定义 CRUD（3-Domain Prompt Library + Custom CRUD）
- **三大场景域分类**：
  1. **Coding / 架构研发域**（复用 `PhasePromptRegistry` 阶段模板）；
  2. **Image & Video / 视觉分镜域**（复用 `VibeTemplateGallery` 与分镜模板）；
  3. **Copywriting & Operations / 文案与运营域**（面向公众号、产品宣发与日常运营）。
- **自定义 CRUD 与结构化优化**：支持用户创建、编辑、删除与置顶个人/团队 Prompt 模板，并结合 `optimizeStudioPromptAction` 提供质量评分、缺失要素诊断与中英双语结构化改写。

### 决策 4：四轨内容创作工坊（4-Track Content Studio）
- **统一创作 Facade（`ContentStudioFacade`）**：
  - **Track 1 — 公众号 / 自媒体（`wewrite`）**：探测 `SkillPolicy` 定义的 10 个 `wechatContent` 技能就绪度，管理 `<projectDir>/.scale/content/wechat/` 项目隔离草稿与 5 阶段提示词编排。
  - **Track 2 — 图像生成（Image）**：统一接入媒体 Provider 注册表与成本估算。
  - **Track 3 — 视频与分镜（Video & Storyboard / `huashu-motion`）**：结构化分镜脚本生成与渲染任务调度。
  - **Track 4 — 音乐与语音（Music / Suno & Speech / TTS）**：本地安全任务持久化与状态跟踪，未配置密钥时安全降级、绝不伪造外部付费调用或泄露环境变量。
- **工程闭环**：支持造价估算（`estimateContentCostAction`）、审批门禁（`decideContentApprovalAction`）、资产安全预览与内容包导出（`exportContentPackageAction`）。

### 决策 5：飞书扫码接入 + 多 IM 六大协同场景（Feishu QR + Multi-IM 6 Scenarios）
- **飞书低门槛接入**：提供二维码引导/一键绑定与 `healIntegrationsReadiness` 就绪自愈诊断，降低团队配置成本。
- **多 IM 通道与六大场景**：覆盖飞书、微信、Slack、Discord、Telegram、Webhook 适配状态，聚焦 6 大闭环场景——**远程任务派发、Shield 高危审批、每日治理日报、异常/构建告警、内容审校发布、随手记忆采集**，并打通 Agent 控制会话队列。

### 决策 6：Memloom 级 5 视图工作台 UI（Memloom-Grade 5-View UI）
- **五大核心场景域**：
  1. `home`：首页启动台（Governance ScoreRing、7 日健康趋势图、5 张一键场景启动卡、待办收件箱）；
  2. `delivery`：研发交付台（左折叠分区文档树 + 右侧 Markdown 编辑器、AgentOS 任务队列与 Shield 自动跳转、Artifact FSM、分层拓扑图与观察流）；
  3. `memory-prompts`：记忆与 Prompt 中枢（Memloom 风格检索过滤 + 三域 Prompt 模板库 CRUD + 优化器）；
  4. `content`：四轨内容创作工坊（公众号 / 图像 / 视频分镜 / 音乐语音）；
  5. `channels-governance`：通道接入、三层规范控制面、进化 Diff 审核、23 平台宿主矩阵与生命周期管理。
- **全局交互与兼容性**：顶部集成 `WorkspaceSwitcher`、Light/Dark/System 主题切换与 `Ctrl+K` 命令面板；保留 `#overview`、`#knowledge`、`#documents`、`#agentos`、`#monitoring` 等历史 Hash 路由别名，保证旧入口与回归测试平滑兼容。

---

## 3. M1–M4 里程碑与交付契约

| 里程碑 | 核心范围 | 关键产物 | 门禁标准 |
| --- | --- | --- | --- |
| **M1** | 项目分区隔离 + 文档树 + Memloom 视觉基底（Home 启动台 + Delivery 分区文档树） | `WorkspaceRegistry.ts`、`KnowledgeStudioFacade.ts` 升级、`mcpAppDashboard.ts` / `StandardsControlPlane.ts` 工作区接口、`HomeView.tsx`、`DeliveryView.tsx` | `typecheck`、`docs:health`、工作区隔离与 UI Playwright 测试全绿 |
| **M2** | Memloom 记忆中枢 + 三域 Prompt 模板库与自定义 CRUD | `MemoryHub` 检索/图谱接口、`PromptLibrary` 3 域 CRUD 持久化与 `MemoryPromptsView` | 混合检索、CRUD 单测与前端交互 E2E 全绿 |
| **M3** | 四轨内容工坊前后端闭环 | `ContentStudioFacade.ts`、`ContentView.tsx`、4 轨任务与草稿链路打通 | `contentStudioFacade.test.ts` + UI 4 轨端到端验证通过 |
| **M4** | 飞书扫码 + 多 IM 六大场景 + 治理进化融合 + 文档与全仓收口 | 飞书 QR / 多 IM 6 场景面板、`ChannelsGovernanceView.tsx`、`README.md` 同步 | `typecheck`、`lint`、`build`、`docs:health`、`learning:health`、`test:quick` 与全量验证通过 |

---

## 4. 安全与质量红线

- **路径与敏感配置保护**：所有文件读写统一经路径归一化与沙箱边界校验，严格拦截 `..`、绝对路径越界、`.env*` 与 `secrets/`。
- **零泄露策略**：任何 Snapshot、API 响应或日志中只返回 Provider `id / kind / enabled / envHints` 元信息，绝不读取或回传环境变量密钥明文。
- **代码工艺门禁**：单函数 `<= 80` 行、嵌套 `<= 3` 层、公共导出 API 具备清晰中文 JSDoc、测试严禁 `skip`/`only` 或削弱断言。
