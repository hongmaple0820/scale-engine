# 更新日志 / Changelog

> 本项目遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 的组织方式与语义化版本。
> 官网同步展示：[hongmaple0820.github.io/scale-engine/#changelog](https://hongmaple0820.github.io/scale-engine/#changelog)
> 规划中的版本见 [ROADMAP.md](./ROADMAP.md)。

## [Unreleased]

### Unified Studio 100x Upgrade — UI/UX、分页多视图、极速缓存、E2EE 云同步与自媒体工作台

- **速度与缓存优化**：修复 `collectScaleAppState` 微缓存因传入 `artifacts/fsm` 永远穿透的问题，新增 `?slim=1` 轻量首屏、`ETag` / `304` 协商缓存、`SkillHubManager` 持久化磁盘索引（`~/.scale/cache/skill-hub-index.v1.json` + 相对/绝对 `scaleDir` 归一化键 + 启动后纯异步增量校对 `reconcileSkillHubAsync`）、`MemoryProviders`（gbrain 体检）、`WorkflowFacade`（CodeGraph 拓扑摘要）、`HostWorkspaceScanner`（宿主工作区）多级磁盘缓存及 `/api/skills/hub/query` 服务端毫秒分页；2,139 技能场景下冷重启首帧从 `4,364.8 ms` 压至 **`389.2 ms`**（**11.2x**），状态载荷从 `2.4 MB` 降至 `391 KB`，缓存命中 `7.9–16.0 ms`，`304` 协商 `1.6 ms`，技能分页检索 `2.6 ms`。
- **UI/UX 与全站分页多视图**：新增 `DESIGN.md` 设计规范、`PaginationBar`、`ViewModeToggle`、`ActivityProgressDock`、`Drawer` `Escape` 键与 `aria-modal` 无障碍支持、全局写操作防连点锁、超长页回顶按钮及 `390px` 窄屏与暗/亮双主题适配；修复草稿分页大小回调空实现，补全 Skills Hub、云市场、自媒体流水线、MemoryBrain、Prompt 工坊、Shield 观察流、Artifacts/AgentOS 与学习沉淀全站多视图分页。
- **Skills 安装 4 阶段实时进度**：新增 `SkillInstallTracker` 与 `SkillMarketClient` 分阶段进度回报（`fetch → audit → write → ledger`），支持刷新恢复历史回执与冲突项一键「覆盖重试」。
- **零配置多设备 E2EE 云同步**：新增 `src/sync/`（Folder/WebDAV/S3/Git 四驱动、Base-Ancestor 三方合并、AES-256-GCM 端到端加密、拉取前自动回滚快照、离线迁移包、Memloom 复用发现）与 `autoSyncOnChange` 2.5s 防抖自动静默同步，配套 `#sync` 配置页与 `/api/sync/*` 路由。
- **自媒体工作台与学习沉淀升级**：新增 `EditorialStore`、`writingLintAndGate`（实时去 AI 味体检与平台感知发布闸门、幽灵封面磁盘校验、三段发布态 `pushed → publishing → published`、按日 `MetricSnapshot` 真实趋势、身份锚点库、`beforeunload` `keepalive` 防丢稿）、画布一键分镜预设与学习沉淀/Token 硬门禁中心（`#learning`）。
- **UI/UX 架构重构与闭环修复**：重构为 224px 四组语义左侧导航（消灭 8–10 个顶栏 SubTab 与多层套娃，专属页面 0 顶栏标签、聚合页 ≤ 5 标签），升级暖纸白（`#faf9f7`）与深炭灰（`#121316`）双主题系统，并同步更新 `DESIGN.md`；稿件台重构为首屏直达三栏专注写作台（左栏选题/草稿列表 + 中栏编辑器 + 右栏排版预览/质检/多平台改编/AI 向导）；修复云市场「重装覆盖」未传 `overwrite=true` 及安装后状态延迟竞态、修复 `SkillHubAppActions` 写操作击穿 `slim` 分页、打通 `Pipeline ⇄ Desk ⇄ PublishDrawer ⇄ Adapt` 全链路回写与磁盘初稿落盘、打通画布连线角色与钉选身份锚点注入、补齐 `ConfirmDialog` 删除二次确认及 `CloudSyncView` 远端配置同步。
- **视觉降噪与多视图全覆盖（第二～四轮）**：按 `standards/modules/ui-ux-discipline.md` 覆盖全部 12 个主工作区——首页、技能中心、宿主/插件矩阵、原生会话/消息队列、项目文档与媒体画廊（`DeliveryView`）、模型通道配置（`ChannelEditorPanel`）、规范中心与进化审核（`GovernanceView`）、工作区页（`WorkspaceSubView`）、记忆中心（`MemoryHubSection`/`KnowledgeView` 补齐 `endpoint` 响应式同步、驳回 `ConfirmDialog` 与单卡 ≤ 2 Pill）、提示词工坊（`PromptLibrarySection` 补齐删除 `ConfirmDialog` 与中文领域/来源标签）、学习沉淀（`LearningDistillationView` 移除冗余开关胶囊、补齐重置今日计数 `ConfirmDialog` 与提示词候选分页）及 IM 通道（`ImChannelsSection` 压缩通道能力胶囊为单行文本、Outbox 补齐列表/表格多视图与分页、`FeishuQrModal` 补 `Escape` 关闭）；`studio100xE2e.test.ts` 将单卡 Pill ≤ 3 硬门禁扩展至全部 12 路由。
- **跨操作系统桌面控制演进 + 全场景项目规范模板与人设称呼**：
  - **跨 OS 电脑控制与工作流适配（参考 Freefall 与 Local MCP Hub）**：新增 `src/capabilities/OsPlatformProfile.ts`（统一 Windows / macOS / Linux + WSL 跨平台工作流画像 `getOsWorkflowProfile`、无副作用环境就绪诊断 `diagnoseOsControlReadiness`、`MacNativeBridge` 及 `LinuxDesktopBridge`）；升级 `WinNativeBridge.ts` 与 `ComputerCapability.ts` 完整对接 WinNative v0.2.0 全部 7 工具（含单次多步 `act` / `act_batch` 批量安全预检、`ui_elements` COM `role` 条件检索、`screenshot` `region` 局部高清裁剪、修复 Rust 侧车数组型 `rect: [x,y,w,h]` 解析，并自动将组合快捷键/拖拽/富文本剪贴板路由至 `act`）；`MacNativeBridge` 严格对齐 `local-mcp-hub` `mac-control.ts` 工具名与 Schema（`mac_window`、`mac_screenshot` 对象型 `region`、`mac_mouse`/`mac_keyboard`/`mac_clipboard`/`mac_ui_action` 精准参数映射、`act_batch` 逐步拆解与 `AXSecureTextField` 密码隔离）；`ComputerSafetyGuard` 落地 Freefall 三态控制模式（`dry-run` / `guide` 禁输入 / `drive`）与 Private 模式 `(pid, startTime)` fail-closed 防 PID 复用绑定；`ExternalUrlOpener` 新增 WSL 自动优先 `wslview`，`scale doctor` 新增「OS Desktop Control」与「Hybrid AI E2E Runtime」可选诊断项。
  - **人设称呼配置 + 36 套内置规范模板**：模板单一事实源收敛至 `src/shared/standardsTemplates.ts`，`GlobalStandardsManager` 与 `GovernanceView` 在「全局个人规范」新增 **Agent 称呼** 与 **用户称呼** 配置条（幂等写入/更新 `## 称呼与协作约定`，直接点击「保存并全平台同步」自动合并未手动写入的称呼变更，并自动注入全部 **8 套人设模板**）；「当前项目独立规范」扩充至 **28 套按「多语言技术栈（14）/ 架构与工具（6）/ 行业与业务场景（8）」分类且支持关键词实时检索的模板**（覆盖 TypeScript/Next.js、Vue 3/Nuxt 3、Go、Rust、Python AI/FastAPI、Java/Spring Boot、UniApp X/微信/Flutter、Electron/Tauri 桌面、C/C++、C#/.NET 8+、Swift/Kotlin、PHP 8.2+/Laravel、SQL/PG/Prisma/Drizzle、Solidity/Web3、SDK/CLI、AI Agent/MCP、Hybrid AI E2E、DevOps/K8s、RAG/LLM 评测、Kafka/RabbitMQ 事件驱动、电商支付、B2B SaaS、内容自媒体、游戏/WebGL 画布、数仓/ETL/BI、IM/WebRTC、医疗政务合规与 IoT/边缘/OTA）。
  - **Hybrid AI E2E 录制回放测试引擎（对标 TesterArmy `e2e` 架构）**：新增 `src/qa/HybridE2eReplay.ts`（`HybridE2eReplayRunner`、`auditReplayCache`、`pruneReplayCache`、`detectTesterArmyE2eRuntime`、`scaffoldHybridE2eSpec`、`createPlaywrightHybridExecutor`、`createCuaHybridExecutor`），支持 `agent_act` 首次 AI 规划录制 → 后续 UI 未变时 **0 LLM 调用 / 0 Token 确定性回放** → UI 漂移自动局部自愈，新增 `optimistic | strict` 状态指纹校验与落盘前密码/Token 敏感填充值自动脱敏（`valueRedacted: true` 阻断盲回放），并强制「全断言通过才提交缓存」；`src/qa/E2eAciAudit.ts` 新增 `hybrid-e2e-deterministic-assert` 门禁校验 `agent.act()`/`agent.assert()` 必须配套确定性 `expect()`/`assert()`；`scale qa hybrid` 与 `scale qa os-readiness` CLI 命令提供 Web/Mobile/SCALE-Replay 脚手架、缓存审计与跨 OS 运行时诊断（含 Windows WSL 与 Node 24.8+ 提示）。
- **发版前冒烟脚本 Windows 临时目录清理加固**：`scripts/workflow/install-smoke.mjs` 的 `finally` 清理增加重试（`maxRetries: 6, retryDelay: 100`）并对 Windows 瞬态 `EPERM`/`EBUSY`/`ENOTEMPTY` 容错，消除 6/6 安装断言全过后因临时目录句柄未释放导致的误报失败。
- **全站视觉降噪与 390px 触控热区硬门禁**：清除全站最后一处符号残留（`BootSplash` 改用线性矢量打钩与 CSS 精简状态点），精简 `HomeView`、`ContextDietCard`、`LearningDistillationView` 与 `CloudSyncView` 中的冗余灰色解释小字（收进悬停提示），在 `<= 768px` 移动端统一将全部筛选芯片、分页按钮、视图切换与文档树节点提升至 `≥ 34px` 触控热区，并将「15 路由零表情符号 + 390px 零 `<32px` 动作按钮」固化进 `studio100xE2e.test.ts`。
- **移动端原生化体验与两大全新平台（凭据保险库 + 人机共学认知成长台）**：
  - **移动端原生交互重构**：`<= 768px` 顶栏由 116px 三排拥挤换行收敛为 52px 单行精简栏，隐藏桌面窄侧栏释放 100% 正文宽度，新增 5 槽拇指底部导航栏（`MobileBottomNav`）与全量侧滑导航抽屉（`MobileNavDrawer`），全站接入 `viewport-fit=cover`、`100dvh` 与 `env(safe-area-inset-*)`，按钮/分段控件触控热区提升至 `≥ 34–40px`。
  - **端到端加密凭据保险库（`#vault`）**：新增 `VaultCatalogStore` + `VaultHubView`，覆盖 SSH 主机/密钥、云产品、网站账号、AI/API 密钥、数据库、`.env` 环境变量集与加密备忘 7 大场景；非敏元数据落 `~/.scale/vault-catalog.json`、明文全量经 AES-256-GCM 写入 `CredentialVault`；内置 24 位强口令生成器、90 天轮换/弱口令巡检、15 秒自动遮罩临时查看、**零明文 AI 提示词与 SSH/CLI 片段生成（支持复制或直派 Agent）**，并已打通 `CloudSyncEngine` `encryptedVault` 域 E2EE 多端漫游。
  - **人机共学认知成长台（`#academy`）**：新增 `HumanAcademyStore` + `LearningAcademyView`，融合标准 **SM-2 间隔重复算法**主动回忆闪卡、费曼复述输入、3 套内置实战成长路线与里程碑进度追踪、AI 引导导师（费曼苏格拉底追问 / 前沿调研提炼 / 刻意练习实战出题），并打通与项目 `MemoryBrain` 的双向沉淀及 `CloudSync` 多端同步。
- **Sprint 3 QQ 官方机器人 API v2、全模态模型通道与云同步加固**：
  - **QQ 官方机器人 & 全 8 大 IM 通道核验**：新增 `src/communication/QqBotClient.ts`，严格对接 QQ 开放平台 API v2（`getAppAccessToken` TTL 缓存、WebSocket `/gateway/bot` 与 Webhook Ed25519 `op:13`/请求头验签双模、群聊/私聊/频道路由、沙箱开关、`q.qq.com` 扫码引导与 AppID/Secret 加密入 Vault）；同步修复 Slack/Discord 纯文本错误响应吞报错、Telegram 缺 `chat_id` 空发与引导弹窗 `Escape` 关闭。
  - **全模态模型与供应商统一中心**：`ChannelEditorPanel` 与 `ContentStudioConfig` 升级覆盖 5 大模态（`llm` 语言/多模态、`image` 图像、`video` 视频、`audio` 语音音频、`embedding` 向量重排），内置 15 家全模态预设（新增 Anthropic Claude、DeepSeek、OpenRouter、本机 Ollama），支持按模态独立默认路由、5 模态映射表与 Anthropic `x-api-key` 连通探测。
  - **CloudSyncEngine 与四驱动深度加固**：新增进程内互斥 + `.scale/sync/.sync.lock` 排他并发锁（自动回收死亡/超时陈旧锁）、`.json` 配置字段级 Base-Ancestor 三方无冲突合并（`tryThreeWayJsonMerge` + `base-cache/`）、WebDAV/S3 15s 超时与 401/403 明确鉴权提示、S3 SigV4 `canonicalUri` 双斜杠归一化及 Git 报错 Token 脱敏。
- **Sprint 2 AIDE 资源治理、工程运行图谱与双层规范隔离**：
  - **项目资源治理 (AIDE)**：导航升级为「项目资源治理」，放开 `.ts`/`.tsx`/`.json`/`.yaml`/`.html`/`.css`/`.sql`/`.py`/`.go`/`.rs`/`.md` 等多格式白名单在线预览与编辑（持续严格阻断二进制与 `.env`/密钥文件），补齐一键「复制全文」与单文件「下载」（`/api/studio/knowledge/document/raw?download=1`），新增可拖拽调整左右侧栏宽度、编辑/预览分栏比例与底部工作区高度的分割条（支持双击复位与持久化记忆）。
  - **工程运行与架构图谱重塑**：修复 `TopologyGraph` 6 处失效旧 CSS 变量（`--border`/`--bg`/`--muted`/`--text`/`--surface`/`--accent`），重构为带中文分层筛选、关键词定位、上下游依赖（「谁依赖我 / 我依赖谁」）可点击跳转与并发写冲突清晰导览的交互图谱。
  - **全局个人规范 vs 当前项目独立规范**：`GovernanceView` 拆出严格隔离的「全局个人规范」（`~/.scale/custom-standards/rules.local.md`）与「当前项目规范」（`<project>/.scale/custom-standards.md`，`save_project_markdown`），内置 7 套默认工程人设与项目规则模板（支持一键追加与 `ConfirmDialog` 覆盖套用）。
- **Sprint 1 创作引擎全面升级**：稿件与排版台完整接入 14 套 `wewrite`/`ai-social-media` 官方公众号排版主题（含字号/行距微调），为小红书/知乎/掘金/X/短视频脚本提供原生端内版式预览，新增 AI 协同写作工具栏（选中或全文一键去 AI 味重写+撤销、提炼候选标题与摘要、补底部四件套、携带红线清单派发 Agent 精修）与完整稿件库管理（新建/复制/搜索/安全删除 `delete_wechat_draft`）；生图/视频/画布统一升级为供应商联动模型下拉选择器（`ModelDropdown`），生图侧栏内嵌 17 关节骨架姿势参考选择器（`InlinePosePicker` 一键注入参考图），ComfyUI 补齐 Agent 控制指令桥接，画布检查器支持连线用途编辑与一键断开。
- **主题化开机加载动画**：新增 `BootSplash`（默认 5.4s 矢量描边徽标 + 蓝图精密刻度环 + 5 阶段实时状态自检，零白屏闪烁同步暖纸白 `#faf9f7` 与深炭灰 `#121316` 双主题），支持右上角按钮或 `Esc` / `Space` 随时跳过，并可在 `Ctrl+K` 命令面板一键重播（自动化环境默认静默、支持 `?boot=1` 强测）。
- **验证**：`npm run typecheck`、`npm run lint`（0 errors）、`npm run build`、`docs:health` + `learning:health`、`tests/dashboard/studio100xE2e.test.ts`（含云市场重装覆盖、流水线→三栏稿件台→推送预填→多平台持久化→`ConfirmDialog` 真闭环、单卡 Pill ≤ 3 硬门禁与 `1440 / 768 / 390px × 暗色/亮色` 零报错零溢出）、`learningDistillationE2e`、`studio100xUtils`、`writingLintAndGate` 全部通过。

### P0 第一公里修复 — 安装可信度（v0.59 阶段）

- **P0-1 install 验收与 doctor env 依赖解析口径不一致**（真实安装烟测复现）：npx 安装时验收层
  因原生绑定在 npx 临时缓存（`C:\Program Files\nodejs\node_cache\_npx\...`）缺预构建二进制而报
  blocker 并 `exit 1`，而紧随其后的 `doctor env` 用全局解析对同一绑定报 `ok`；且验收层把该失败
  升级为 hard blocker，违反 `check-native-abi.mjs` 的 "never block an install" 契约。修复：
  `SetupVerification` 新增 `isAutoFixableRuntimeCheck`——`category==='runtime'` 且 `id` 以 `-native`
  结尾的可修复检查（rebuild 即恢复）降级为 warning + `autoFixCommands`，不再阻断安装；判据用 id
  后缀而非硬编码包名。`SetupVerificationReport` 新增 `autoFixCommands` 字段，install 报告渲染
  「可自动修复：<命令>」。`CustomerInstall` 同步透传。回归测试 `tests/setup/SetupVerification.test.ts`
  新增两条：`-native` 必需检查失败不产生 blocker + 带 autoFixCommand；非可修复的必需失败（git 缺失）
  仍正确阻断。
- **P0-2 Windows 安装文档**：`docs/start/npx-interactive-install.md` 与 `README.md` 补充
  PowerShell 默认执行策略导致 `npx.ps1` 被拒的说明（改用 `npx.cmd` 或
  `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`）——中文 Windows 首次安装最常见的一道坎。
- **P0-3 安装烟测进 release:check**：新增 `scripts/workflow/install-smoke.mjs`（隔离临时目录跑
  真实 install，断言 exit 0 / JSON 可解析 / ok=true / 无 hard blocker / `.scale` 与 agent 入口生成）
  与对应的 `npm run smoke:install`，纳入 `release:check` 流水线守护「首次安装 exit 0」这一 P0 不变量。
- **P0-5 能力阶梯 + agent 自装烟测**：`CustomerInstallReport` 新增 `capabilityTier`（Level 1 core /
  Level 2 full / Level 3 extreme），install 报告显式告知用户「装到了哪一档、怎么升级」；新增
  `scripts/workflow/agent-install-smoke.mjs`（`npm run smoke:agent-install`）模拟 agent 按
  `agent-full-workflow.md` 提示词自主安装，断言 `setup --verify --pack full` 必须显式暴露缺失/降级
  信号与可执行修复建议（不静默降级），纳入 `release:check`。
- **P0-4 自评体系补位**：`docs/workflow/EXECUTIVE_SUMMARY.md` 增加 Tier1 #14「安装第一公里」，
  记录此前 13 项改进无一指向首次安装成功率这一自评盲区。
- 验证：`tsc --noEmit` / `tsc` build 0 错误；`install-smoke` 6/6、`agent-install-smoke` 见下方结果；
  `tests/setup/SetupVerification.test.ts` 10/10（含 2 条新回归）。

### P1-A clean-context 独立审查（v0.60 阶段）

- **背景**：`FreshContextVerifier` 已实现隔离输入（仅 verificationSurface + diff + gate，
  无构建 agent 对话历史），但此前永远 advisory-only、无隔离证明、无门禁，能力未落地。
- **新增 `--isolated`**（`scale review`）：等价 `--mode fresh-subagent`，语义更直白。
- **新增 `--fresh-gate off|warn|block`**（默认 off，向后兼容）：由纯函数
  `src/review/freshReviewGate.ts#applyFreshGate` 决定处置——`unverified` 在 warn 下追加 LOW
  finding（不阻断），在 block 下追加 CRITICAL finding 并 `passed=false`（经既有 review 证据门禁
  阻断 ship）；`verified`/`uncertain` 永不阻断。off 保持原 advisory 语义。
- **隔离证明**：`ReviewRecord` 新增 `contextIsolation`（fedFields/excludedFields/diffHash/
  surfaceCount/gateSummaryIncluded）与 `freshGateEnforced`，随 review 落盘 `.scale/reviews/`，
  可审计「独立审查确实未看到作者解释」。
- **effort 提示**：`scale review` 在 L/CRITICAL 任务且用 ai-self 时主动建议
  `--isolated --fresh-gate block`（不改默认行为，避免破坏既有 ai-self 断言）。
- **文档**：新增 `docs/EFFORT_TUNED_VERIFICATION.md`（四级验证矩阵 + P1-A 用法 + P1-B/C/D roadmap）。
- **测试**：`tests/review/freshReviewGate.test.ts`（off/warn/block × verified/unverified/uncertain
  全覆盖）、`tests/workflow/reviewStore.test.ts` 新增 contextIsolation 落盘用例；`tests/review` +
  `reviewStore` 22/22 通过；phaseCli review 主流程（ship-before-review）回归通过。

### P1-B/C/D 验证深度（v0.61–v0.62 阶段）

- **P1-B 验收标准 → 可执行检查编译器**：新增 `src/spec/AcceptanceCompiler.ts`（纯函数）——把
  EARS+ 条款编译为 verification.json 可承载的 check（kind: command|property|checklist，含
  needsHuman 与 commandTemplate），并对每条 clause 建双向 traceability、输出 coverage
  （可自动化占比）。原则：可测句式编译为可执行 check，主观/模糊措辞降级 checklist 并标 needsHuman
  ——不假装都能自动化。新增 CLI `scale spec compile-checks <bundle|requirements.md> [--json]`。
  对标 CMU/Google SDD 研究（arXiv 2608.25202）点名的工具缺口。
- **P1-C spec↔code drift 持续检测**：新增 `src/spec/SpecDriftDetector.ts`（纯函数）——给定 spec
  条款与本次变更文件，若代码触及 spec 引用的路径/模块而 spec 文件未同步更新，产出 **append-only
  草拟更新建议**（人工确认，绝不自动改 spec），避免 CMU 研究指出的「完成后才查漂移」失败模式。
  新增 CLI `scale spec drift --spec-file <req.md> --changed <files>|--base <ref> [--json]`。
- **P1-D evals-in-CI 金数据集（确定性层）**：新增 `src/eval/GoldenEval.ts`（纯函数 runner）+
  `evals/golden/artifact-contracts.json`（9 case / 25 断言，校验本仓库关键产物契约）+
  CLI `scale eval golden [--suite <path>] [--json]`；`npm run eval:golden` 纳入 `release:check`
  （build 之后）。断言类型：file-exists / json-field / text-contains / markdown-section / regex。
  model-in-loop 层为后续 roadmap。
- **验证**：`tsc --noEmit`=0、`tsc` build=0；`tests/spec` 24/24（acceptanceCompiler 9 +
  specDriftDetector 6 + 既有 9）、`tests/eval/goldenEval` 全绿；真实 CLI：`scale eval golden --json`
  对仓库产物 25/25 断言通过。

### P2 产品体验层（v0.63–v0.64 阶段）

- **P2-A 面板产品化**：新增 `scale dashboard serve`（前台 HTTP server 正式入口，取代 `npm run serve`）
  与 `scale dashboard capabilities [--json]`（首屏「能力阶梯 + 数据源就绪」数据）。新增
  `src/dashboard/CapabilityOverview.ts`（纯函数）——复用能力阶梯，并把 runtime-evidence / command-runs /
  review-evidence（P1-A）/ model-usage / memory / knowledge / golden-evals（P1-D）七类数据源的就绪状态
  显式化，空态附原因，避免「空图表被当健康」。
- **P2-B dsh 插件能力矩阵**：新增 `scripts/qa/check-dsh-plugin-abi.mjs` + `docs/DSH_PLUGIN_CAPABILITY_MATRIX.md`。
  实测发现插件 README 的「Electron ABI 149 vs 主包 137 不兼容」前提**已随主包升级失效**——`better-sqlite3`
  已升至 13.x N-API（跨 ABI 稳定，`abiAssumptionStale=true`），插件核心治理能力（拦截/注入/证据/命令/
  skills/卡片）在 DSH 内满血，仅 Artifact store / Memory Brain 为可升级的降级；升级路径已文档化（代码
  改动 + 真实 Electron 验证）。
- **P2-C 场景 × 规范矩阵**：新增 `src/product/ScenarioMatrix.ts` + `scale product scenarios [--json]` +
  `docs/SCENARIO_MATRIX.md`——9 行覆盖编程/自媒体/办公/Agent OS × 单体/微服务/MOE/桌面，covered 6 /
  partial 3 / gap 0，partial（自媒体 content-media、办公 office-automation、MOE pack）的补齐策略成文。
- **P2-D 头脑风暴前置互操作**：新增 `src/spec/BrainstormIntake.ts`（纯函数）+ `scale spec intake-brainstorm
  <file> [--compile] [--json]`——把 superpowers/BMAD 头脑风暴产物（Given/When/Then、验收清单、既有 EARS）
  翻译为 EARS+ 并可直接喂 AcceptanceCompiler，形成「头脑风暴 → 可执行检查」的端到端衔接（只做翻译层，
  不重写头脑风暴）。
- **验证**：`tsc --noEmit`=0、`tsc` build=0；`tests/spec` + `tests/product` + `tests/dashboard` 全绿；
  真实 CLI 冒烟 `product scenarios` / `dashboard capabilities` / `spec intake-brainstorm --compile` /
  `eval golden`（回归 27/27）全部通过。

### P3/P4 生态分发与平台化收敛（v0.65–v0.66 阶段）

- **P3-A SKILL.md 打包**：新增 `skills-pack/`（3 个遵循 Anthropic Agent Skills 约定的 SKILL.md：
  scale-verify / scale-review-isolated / scale-acceptance-checks）+ `scripts/workflow/build-skill-pack.mjs`
  （校验 frontmatter name/description 并输出 manifest）。这是第七个分发入口（`npx skills add` 约定）。
- **P3-B spec-kit preset**：新增 `integrations/spec-kit-preset/`（preset.yaml + README）——把
  effort-tuned 验证 + isolated review 作为 spec-kit 工作流步骤的参考接入，诚实标注需按 spec-kit 当前
  preset schema 适配、社区 catalog 提交为外部账号操作。
- **P3-C MCP 符合性**：新增 `docs/MCP_COMPLIANCE.md`——审计 MCP 2026-07-28 stateless core 符合度
  （stdio 无协议级 session、无隐式跨调用状态，状态外置）。结论：stdio 场景基本符合，工具注解/HTTP
  transport 为增强项。
- **P3-D GitHub 集成 + 文档站**：新增 `src/integrations/GitHubIssuePlanner.ts`（纯函数）+ `scale github
  plan-issues [--input|--task-ids]`（默认 dry-run，不发 issue）+ `.github/workflows/docs.yml`
  （GitHub Pages 文档站 scaffold，启用 Pages 为仓库设置操作）。
- **P4-A lean/governed 双形态**：新增 `src/workflow/LeanPolicy.ts`——S/M 在 lean 下最小验证，L/CRITICAL
  永不降级（isolated review + block gate 保留）。
- **P4-B 上下文工程**：新增 `src/context/ContextCompaction.ts`（compaction：超预算保留尾部、前缀压成
  摘要占位）。
- **P4-C 沙箱与审计**：新增 `docs/SANDBOX_AUDIT.md`——确认全量运行时证据 + 事件流 + secrets/危险命令
  预阻断已具备，列 allow 动作全量审计/容器化/报表为增强项。
- **P4-D property-based**：新增 `src/verify/PropertyTemplates.ts`——对 kind=property 的检查生成
  fast-check / vitest 断言骨架。
- **P4-E 多模型升级路由**：新增 `src/routing/ModelEscalation.ts`——连续无进展达阈值时升级到更强模型
  做一次诊断（避免 fan-out 与升级循环）。
- **P4-F v1.0 收敛**：新增 `docs/V1.0_READINESS.md`——v1.0=能力承诺；四轴自评替换旧 13 项清单。
- **验证**：`tsc --noEmit`=0、`tsc` build=0；P3/P4 新增测试全绿；`build-skill-pack` 脚本 + `github
  plan-issues` dry-run 冒烟通过。

### 面板首屏能力阶梯 + workbuddy 安装冒烟（v0.67 阶段）

- **面板首屏能力阶梯视图**：`DashboardServer` 的 `/api/capabilities`（含 `/api/dashboard/capabilities`）
  新增 `tier` 字段（Level 1 core / 2 full / 3 extreme，复用 `CapabilityOverview.resolveCapabilityTier`），
  `App.vue` Overview 首屏渲染能力阶梯卡片（标签 + 说明 + 升级命令）。验证：`tsc` build=0、
  `vite build --config vite.dashboard.config.ts`=0、dashboardServer 根路由测试恢复通过（此前因缺
  Vue 构建产物 503）。
- **workbuddy 安装冒烟**：新增 `scripts/workflow/workbuddy-install-smoke.mjs`——真实临时目录跑
  `scale install --agent workbuddy --pack core --json --no-git`，断言 exit 0 / JSON ok=true /
  无 blocker / `.workbuddy/settings.json` 生成（5/5 通过）；`smoke:workbuddy` 纳入 `release:check`。

### Guardrail 修复 — issues #34 / #35 / #36

- **#36 PrematureDoneDetector 读 `.scale/verification.json`**：验证命令判定此前硬编码
  `test|lint|build|typecheck|tsc|vitest|jest|playwright|preflight|verify` 关键词正则且只认 `tool === 'Bash'`
  的事件——配置了不含这些字样验证入口的项目（如 `powershell -File tools/validate-patterns.ps1`）永远无法通过
  before-stop 门禁，只能靠命令尾部拼关键词「表演式」绕过。新增 `src/guardrails/verificationCommands.ts`
  共享目录：收集全部 profile + service 命令做规范化匹配（容忍 rtk 前缀、反斜杠路径、尾部追加参数、
  同一脚本不同参数值；读取容错 UTF-8 BOM——PowerShell 写出的配置文件实测带 BOM 会让 JSON.parse 抛错）；
  无矩阵/矩阵损坏时退回原关键词正则。事件与 runtime evidence 过滤不再限定 Bash（PowerShell 等 shell 类
  工具与 `verification.recorded` 都计入）；`scale gate post-tool` 的验证记账同步走 catalog；门禁建议文案
  优先输出 default profile 配置的命令（test>lint>build>typecheck>coverage>smoke 取前 3），pnpm 三连仅作
  无配置时的兜底。
- **#35 SecretLeakDetector 40 字符规则误报**：旧首条规则 `/['"]?[A-Za-z0-9+\/]{40}['"]?/` 字符类含斜杠且
  引号可选，任意 40+ 连续字母数字斜杠的路径/URL/lockfile 片段都会命中并以 block 硬阻塞编辑，形成
  「想改配置修误报、编辑本身又被拦」的死锁。现拆为两层：高置信规则（AWS Key、私钥（补 OPENSSH）、OpenAI、
  GitHub PAT、hardcoded password、新增 keyed credential `api_key|secret|token := "32+"`）保持 block；
  泛化 40+ 规则降级 warn（要求引号包裹、不含斜杠）。所有正则容忍 JSON.stringify 的 `\"` 转义形态。
  新增项目级开关 `SCALE_SECRET_LEAK_MODE`（默认 block，可 warn/off），供被误报阻塞的项目降级。
- **#34 ClaudeCodeAdapter hooks schema 无效**：`generateSettings()` 此前产出 `{matcher, command}` 平铺结构，
  不符合 Claude Code 官方 `{matcher, hooks:[{type:'command', command}]}` schema，`claude /doctor` 对每个
  hook 报 `Expected array, but received undefined` 且整条 hook 被静默忽略；命令还依赖 Claude Code 并不提供
  的 `$TOOL_INPUT_JSON/$TOOL_OUTPUT_JSON/$TOOL_EXIT_CODE/$CLAUDE_SESSION_ID` 环境变量（工具数据实际以
  JSON 从 stdin 传入）。现在：生成官方嵌套 schema；命令统一 `--stdin`（复用 gate 入口既有的 ZCode stdin
  协议，`session_id/tool_name/tool_input/tool_response` 全部从 stdin 读取）；matcher `Bash|PowerShell` 覆盖
  Windows PowerShell 工具；补 `PostToolUseFailure` 事件（`--exit-code 1` 喂 brute-retry）；`mergeSettings()`
  将旧平铺 SCALE hook 整体升级为嵌套形态，用户自定义 hook 保留。CLI 配套：`gate before-stop --stdin`、
  `scale context inject --stdin`、`scale session end --stdin`。`examples/claude-code/settings.json` 与
  `generate-skeleton.mjs` 模板同步；15 个 adapter 的 mergeSettings 判重因 `HookEntry.command` 变可选改
  可选链。升级已有项目需重跑 `scale init --agent claude-code` 刷新 `.claude/settings.json`。
- 相关发现同修：`src/shield/PolicyCompiler.ts patchClaudeSettings/registerStopHook` 此前也向
  `.claude/settings.json` 写平铺 `{type, command}` 条目（同属 #34 schema 病灶，`scale shield compile`
  注册的 Shield hook 在 Claude Code 里同样被静默忽略）。现在 Claude 路径写入官方嵌套形态，且重复 compile
  会把旧平铺 shield 条目（PreToolUse 与 Stop）**自动升级**为嵌套（保留 timeout、用户自定义 hook 原样不动）；
  codex/cursor 的平铺形态是各平台自身 schema，维持不变。`scale shield status` 的注册检测同步识别两种形态。
- 验证：`tsc --noEmit` / `tsc` build 0 错误；eslint 0 error；vitest 定向回归（guardrails 全套 11 文件 +
  adapter + sessionStart）**150/150**，shield 套件 settings 类用例全绿（idempotent 升级、Stop 升级、
  activation 幂等）；dist 端到端（真实 stdin JSON 协议）：无关键词验证命令记账
  `status: passed` → `before-stop --enforce` 放行（旧代码此处 exit 2），未验证路径 exit 2 且 Suggestion
  输出配置命令，pre-tool 危险命令 exit 2 / 安全命令 exit 0，session end / context inject stdin 正常；
  `scale shield compile` 端到端把旧平铺条目升级为嵌套且用户自定义 hook 保留。
  工件：`.scale/state/planning/tasks/2026-11-07-guardrail-issues-34-35-36/`。
  已知边界：本沙箱 workspace-write 下 Node spawn 一律 EPERM，execa 类 CLI e2e 与 vite dashboard 构建无法
  运行（`git stash` 基线复核同样失败，非本次回归）；真实 Claude Code 端 `/doctor` 实测未覆盖（schema 依据
  官方 hooks 文档 + 仓库内 ZCode/qoder 嵌套先例）。shield 套件的 13 个 spawn 型用例
  （runHookScript spawnSync node）同样受沙箱限制，settings 断言类用例已全绿且经 dist e2e 等效验证。
- 相关发现（未处理，建议另开任务）：`src/shield/PolicyCompiler.ts patchClaudeSettings` 也向
  `.claude/settings.json` 写平铺 `{type, command}` hook 条目，Shield 子系统有独立测试面，本次不动。

## 0.64.0 - 2026-12-31

### 新增 / Added

- **统一工作流中间表示与能力清单（Workflow IR v1 / Capability Manifest v1）**（`5ed5a5d`）：新增零依赖类型契约 `src/shared/workflowIrTypes.ts`、编译门面 `src/workflow/WorkflowFacade.ts` 与设计规范（`ADR-0007`、`WORKFLOW_IR_V1_SPEC.md`），支持 `P0–P3` 权限分级校验、12 套跨行业 Outcome Profile × 3 档合规天花板、确定性互斥裁决、`UserDecisionReceipt` 白盒回执与 `.scale/workflow.lock.json` 输出。
- **增量受影响测试图谱（Affected Test Graph v3）**（`79305f7`）：新增 `scripts/workflow/lib/affected-test-graph.mjs`、`scripts/workflow/run-affected-tests.mjs` 与 `npm run test:affected` / `test:affected:plan`，并在 `scripts/gates/G5-verify.sh` 接入 `--mode affected` / `--affected` 增量验证（变更全局配置时自动安全回退全量测试）。
- **Codex 原生 Marketplace 插件标准与 `.git/info/exclude` 零污染托管段**（`8e5de08`）：`catalog/source.json` 与 `scripts/sync-marketplace.mjs` 同步生成符合 `openai/plugins` 规范的 `.agents/plugins/marketplace.json` 与 `.codex-plugin/plugin.json` 并纳入 `docs:health` 校验；`GitGuardian.ts` 新增 `ensureLocalGitExclude()` / `removeLocalGitExclude()` 将 11 个个人宿主派生目录幂等写入仓库私有 `.git/info/exclude`（`# SCALE:BEGIN / # SCALE:END`），绝不篡改团队共享 `.gitignore`，`scale uninstall` 自动无痕回收。
- **Unified Studio 150ms 自适应瞬开与 Apple 级 Fluid Motion 体系**（`f725860`）：新增零依赖可打断进退场原语 `dashboard/mcp-app/src/hooks/usePresence.ts`（接入 `Drawer` / `ConfirmDialog` / `CommandPalette` / `MobileNavDrawer` / `ToastCard`）、统一 CSS `linear()` 弹簧动效 Token、按钮/胶囊 `:active` 微压反馈、Switch 拨块拉伸与 `prefers-reduced-transparency` 降级，配套 `tests/dashboard/studioFluidMotion.test.ts` 静态与产物门禁。

### 变更 / Changed

- **全局宿主插件默认切换为 SharedKernel 共享内核模式**（`69d82a1`）：`GlobalInstallFlow.ts` 与 `interactiveHub.ts` 默认由 `portable` 切换为 `shared`（指向 `~/.scale/kernel/runtime.json`，消除多宿主重复拷贝，保留 `portable` 为离线可选项）。
- **16 个轻量 Agent Adapter 声明式收敛**（`25c1fbb`）：将 16 个纯配置壳适配器收敛至 `src/adapters/DeclarativeAdapters.ts`，100% 保留具名类导出、23 平台顺序与 `WorkBuddyAdapter.buildMcpConfig()`。
- **构建前置清零 `dist/` 孤儿产物**（`25c1fbb`）：`cleanup-dashboard-legacy.mjs` 前置至 `npm run build` 的 `tsc` 之前（白名单保留 `platform-plugins` / `release-bundles`），清零 84 个历史无源编译产物，`npm pack` 体积缩至 1,918 文件 / 4.8 MB。
- **移除 5.4s 开机强制等待并清零 `transition: all`**（`f725860`）：`BootSplash.tsx` 改用 `BOOT_ADAPTIVE_THRESHOLD_MS = 150` 自适应瞬开（保留 `?boot=1` / `Ctrl+K` 1.8s 短重播），清零 `styles.css` 全部 5 处 `transition: all`。

### 移除 / Removed

- **退役遗留 Vue 依赖与废弃 SPA 文件**（`25c1fbb`）：删除已被屏蔽的 `src/dashboard/spa/index.html` 并从 `package.json` / `package-lock.json` 移除零引用的 `vue`、`@vitejs/plugin-vue`、`echarts`；同步清理 `DashboardServer.ts` 旧 Vue SPA 命名。

### 修复 / Fixed

- **消除 SSE 长连接与浏览器进程句柄泄漏，补齐多级探测缓存**（`1234482`）：`DashboardServer.ts` 与 `src/dashboard/routes/agents.ts` 新增 `activeStreamCleanups` / `registerCleanup` 与 `.unref()` 定时器，`stop()` 主动释放全部活跃 SSE 流；`FrameCapture.ts` 与 `playwrightTestHelper.ts` 补齐浏览器进程树强杀兜底；为 `ExternalCommand.ts`、`ToolCapabilityRegistry.ts`、`SkillHubManager.ts` 与 `MemoryProviders.ts` / `MemoryFabric.ts` / `AiOsRuntime.ts` 补齐探测与召回缓存。
- **macOS `/tmp` 系统软链别名兼容**：`GitGuardian.ts` 扩展 `resolveAllowedDarwinSystemSymlinkAlias()` 同时放行 macOS 固定系统别名 `/var -> /private/var` 与 `/tmp -> /private/tmp`，继续严格拒绝任意项目内符号链接。

### English Summary

- **Added**: Workflow IR v1, Capability Manifest v1, `WorkflowFacade`, and `ADR-0007` (`5ed5a5d`); Affected Test Graph v3 incremental runner & `G5-verify.sh --affected` (`79305f7`); native Codex `openai/plugins` marketplace & `.git/info/exclude` zero-pollution managed block (`8e5de08`); Unified Studio 150ms adaptive boot, interruptible `usePresence` hook, and Apple-grade CSS `linear()` spring motion tokens (`f725860`).
- **Changed & Removed**: Defaulted global host plugins to `SharedKernel` mode (`69d82a1`); consolidated 16 shell agent adapters into `src/adapters/DeclarativeAdapters.ts`, purged 84 orphan `dist/` artifacts pre-build, and retired obsolete Vue SPA legacy & unused `vue`/`@vitejs/plugin-vue`/`echarts` devDependencies (`25c1fbb`); removed the 5.4s artificial boot floor and all `transition: all` rules (`f725860`).
- **Fixed**: Eliminated SSE stream and browser process-tree handle leaks and added multi-layer probe caches across `ExternalCommand`, `ToolCapabilityRegistry`, `SkillHubManager`, and `MemoryProviders`/`MemoryFabric` (`1234482`); allowed the fixed macOS `/tmp -> /private/tmp` system symlink alias in `GitGuardian.ts`.

## 0.63.0 - 2026-12-29

### 新增

- **Cortex 晋升非退步回测与技能锁刷新**：新增 `src/cortex/SkillPromotionBacktest.ts` 实现 Baseline-vs-Candidate 非退步晋升回测门禁，增强 `SkillPromoter`、`MemloomBridge` 与 `cortexCommands` 编排闭环；`SkillsAudit.ts` 支持 `skills.lock.json` 确定性刷新，并同步收紧 `.scale/engineering-standards-baseline.json` 基线。
- **棘轮阻塞门禁与动态工作流画像解析**：`EngineeringStandards.ts` 新增 Ratchet 阻塞门禁防止工程规范技术债回流；新增 `src/workflow/WorkflowProfileResolver.ts` 与 `.scale/workflow.profile.json` 动态解析机制并接入工作流证据与升级命令。
- **企业治理模板、静态质量门禁与 ADR 复盘技能**：新增 `src/workflow/GovernanceTemplates.ts`（企业级 AGENTS/profile 脚手架）、`scripts/workflow/verify-adr-upgrade.mjs` / `verify-copy-slop.mjs` / `verify-test-antipatterns.mjs` 三项静态质量门禁，以及内置技能 `.scale/skills/decision-adr-and-postmortem/SKILL.md`。

### 变更

- **核心内置技能升级至 v2.0.0**：将 `planning`、`code-review` 与 `tdd` 三个内置技能升级至 `v2.0.0` 企业标准并同步技能索引与清单。
- **简化 Gitee 本地同步链路**：`local-release.mjs` 改为从本地直接推送分支与 Tag 至 `gitee`（不同步 Gitee Release），移除已废弃的 `scripts/release/sync-gitee-releases.mjs` 及对应 npm 脚本与单测。

### 修复

- **发布后回测与 E2E/UI 竞态加固**：加固 `scripts/release/post-publish-smoke.mjs` 的 npm Registry CDN 传播等待与重试机制（补齐 `tests/workflow/postPublishSmoke.test.ts`），放宽 `studio100xE2e.test.ts` 的 BootSplash 分离边界，并将 `tests/dashboard/studioV2Ui.test.ts` 改为轮询异步 `recordedActions` 以消除 CI 竞态失败。

## 0.62.0 - 2026-12-25

### 新增

- **零依赖 Raw-mode TUI 交互与全局安装默认流程**：新增无外部依赖的 Raw-mode 终端交互提示组件、全局安装默认路径与全生命周期 UX 回归测试，并同步新增安装-发版生命周期规范与交互式安装文档。
- **Unified Studio 骨架屏与 HTTP 安全加固**：新增首屏启动与分页骨架屏、UI 视觉降噪、宿主插件一键修复 CTA 及 Dashboard HTTP 安全响应头。
- **官网全站搜索、响应式导航与第一方遥测 HUD**：新增跨文档与官网章节的全站搜索、窄屏折叠导航与内容驱动 i18n 导航防溢出门禁，切换至第一方 Worker 遥测 HUD（`https://stats.hongmaple.top`）与 Shields.io Star 计数，并补充赞助商合规披露区块。
- **本地发版自动化增强**：`local-release.mjs` 接入单 Tag Gitee 同步与前置远端 Tag 校验，同时支持 `--plan-only --json` 静默输出纯 JSON 计划。

### 修复

- **宿主映射与全局安装注册**：将 `deepseek-tui` 映射至 `dsh` 并在全局安装流中注册 `orca`。
- **跨平台 CI 语义与门禁对齐**：修复 `verifySkillsLock()` 在 `includeGlobalRoots === false` 时对 `~/` 与外部路径误报、`LinuxDesktopBridge` 无头 Linux 干跑桥初始化失败、`checkQuickJumpDiscipline` 减动效校验作用域过宽及站点遥测断言过期问题，并在 `docs/workflow/NEXT_GEN_WORKFLOW_ARCHITECTURE.md` 补齐跨平台 CI 兼容契约。
- **Dashboard 表单草稿保护与云市场安装竞态**：`CloudSyncView` 新增 `dirtyRef` 防止父组件重渲染冲掉未保存配置；`SkillMarketPanel` 与 `main.tsx` 为 400ms 阶段轮询增加 `settled` / `stageSettled` 守卫与 `locallyInstalledSlugsRef` SWR 合并保护，根治在途轮询晚到回包锁死「重装覆盖」按钮或回退安装态的问题；`studio100xE2e.test.ts` 严格断言 `"overwrite":true` HTTP 200 响应与控件状态。
- **Git 对象快照隔离与全仓 Windows 清理加固**：`worktreeHygiene.test.ts` 显式关闭 `gc.auto` / `maintenance.auto` 并改为精确松散对象与 `.pack` 集合比对；将全仓 189 个无保护裸 `rmSync` 测试清理点统一迁移至 `tests/helpers/fs.ts#safeRmSync`（覆盖 220 个测试文件，无保护裸清理归零），消除 Windows 并行测试 `EPERM` / `EBUSY` 抖动。

## 0.61.1 - 2026-12-19

### 新增

- **伴生插件 R11 单一来源双语文档与门禁**：新增 `scripts/release/build-companion-docs.mjs` 自动生成 `@hongmaple0820/dsh-scale`、`@hongmaple0820/opencode-scale`、`@hongmaple0820/magpie-scale` 的双语 README、结构示意图 SVG、公众号二维码与同步 LICENSE；并在 `docs:health` 中新增 `companion-plugin-hygiene` 门禁（校验文档新鲜度、独立离线运行时存在与产物零本机路径泄漏）。
- **交互式 CLI 升级与 30 秒宿主速查表**：`interactiveHub` 新增「同步 10 平台原生插件」与「打开 Unified Studio」入口，`CliBrand` 页脚补齐微信/QQ 群/公众号/X/B 站出口，`README.md` / `README.en.md` 置顶按宿主选入口对照表。

### 修复

- **修复 `@hongmaple0820/magpie-scale` 独立安装无法启动**：切换为 `runtimeMode: 'portable'`，真正打包 `dist/bin/offline/scale-mcp.mjs`、`scale-gate.mjs`、`scale-shield.mjs`；同时在 `portable` 模式下清空 `AgentPluginManifest.ts` 与 `opencode-scale` 中的本机路径硬编码（零路径泄漏）。
- **修复 Shield Stop hook 在 Windows 并行测试下 `git ETIMEDOUT`**：移除冗余 `git --version` 探测循环，直接运行 `git status --porcelain`（仅在 `ENOENT` 时回退下一候选）。
- **伴生子包齐发**：同步升版 `@hongmaple0820/dsh-scale@0.1.4`、`@hongmaple0820/opencode-scale@0.1.1`、`@hongmaple0820/magpie-scale@0.1.1`。

## 0.61.0 - 2026-12-18

### 新增

- **下一代工作流门禁与验证并网**：新增 `scale orch audit`（`src/orchestrator/SwarmContractAudit.ts` 反 MAST 协作契约与常驻规则预算门禁）、`scale qa audit` / `scale qa evidence`（`E2eAciAudit.ts` / `FailureEvidenceBundle.ts` 实现 OSWorld/ACI E2E 反模式静态审计与脱敏失败取证包）、`scale skill audit --package-dir` / `scale skill lock`（`.scale/skills.lock.json` 确定性 SHA-256 哈希锁与 `>150` 扁平目录过载预警），并通过 `src/workflow/NextGenVerifyGates.ts` 与 `VerificationProfile` 统一接入 `scale verify`（`--orch-gate` / `--e2e-gate` / `--skills-lock-gate`）。
- **三层记忆-进化与编译型提示词闭环**：新增 `scale cortex promote --to-skill`（`src/cortex/SkillPromoter.ts` 自动脱敏晋升本能为可执行 Skill）、`scale cortex memloom-sync`（`src/cortex/MemloomBridge.ts` 双向同步 Memloom `file#Symbol` 反腐烂记忆并串联晋升）与 `scale prompt eval`（`src/prompts/DualLayerPromptEval.ts` 双语触发 Recall/Precision/F1 + 行为 Rubric + A/B 变体对比）。
- **架构文档与伴生技能库协同**：新增 `docs/workflow/NEXT_GEN_WORKFLOW_ARCHITECTURE.md`，对齐并注册 `hongmaple0820/skills`（`maple-skills` 插件），去除 `END_TO_END_PROJECT_PLAYBOOK.md` 冗余内容与本机路径硬编码。

### 修复

- **Dashboard E2E 零硬编码等待**：清零 `tests/dashboard/studioRealE2e.test.ts` 与 `studioV2Ui.test.ts` 中全部 11 处 `page.waitForTimeout`，改为 `/api/app/action` 响应断言、磁盘状态与哈希/DOM 事件等待，`scale qa audit --dir tests/dashboard --strict` 达成 0 错误 0 警告并通过真实 Playwright 套件。
- **类型与 lint 清理**：消除 `src/cli/qaCommands.ts` 预存 `any` 与告警。

## 0.60.0 - 2026-12-17

### 新增

- **提示词工程与 pstack 2.0 闭环**：统一 `PromptCatalog` 至 27 条模板（收编 `content-*` 5 条并新增 `pstack-git-archaeology` 与 `pstack-comment-slop-purge`），抽离共享变量提取/插值 `src/prompts/templateVars.ts` 与通过率遥测 `PromptTelemetryStore.ts`；升级 `PromptAlignmentEngine`（4 轴单问渐进采访，含 `questionIndex`/`totalQuestions`/`progressPct`）、`DomainReframer`（动效词典）、`CrossSessionBrief`（会话级 `/bro` 摘要）与 `ArenaWorkflow`（`evaluateArenaCandidates`）。
- **Studio v6 交互工作台与 MCP 工具**：新增 `scale_prompt_workbench` MCP 工具，在 `KnowledgeStudioFacade` 与 `src/dashboard/routes/prompts.ts` 暴露 7 个 pstack 与遥测动作，并交付交互式 `PstackWorkbench.tsx`。
- **RulesAuditor 规则预算与 Shield 下沉**：将 `GEMINI.md` 纳入常驻规则预算审计，分离 `optionalReferenceMatches`，新增 `buildShieldPromotionSnippets` 与 `--emit-shield`，实测常驻规则降至 1,428 / 1,500 tokens（`stackMismatches: 0`）。

### 变更

- **目录收敛与冗余清零**：删除重复的 `src/orchestration/` 与 `src/workflows/`，统一收敛至 `src/orchestrator/EffectsWiring.ts` 与 `src/workflow/dag/`；将 10 条内联 `/api/agent-control/*` 路由迁入 `src/dashboard/routes/agents.ts`，抽离 `src/dashboard/dashboardServerHelpers.ts`（`DashboardServer.ts` 缩至 5,685 行）与 `src/cli/cliUtils.ts`，清理 `GovernanceTemplatePacks.ts` 等模块死私有函数，并通过 `cleanup-dashboard-legacy.mjs` 清理遗留 `dist/dashboard/spa/assets/` 包体。

### 修复

- **前端零错误与路径安全修复**：清零 `dashboard/mcp-app` 全部 16 处预存 TypeScript 类型错误，修正 `DashboardServer.ts` `/assets/*` 静态路径穿越校验顺序；修复 `PromptOptimizer` 紧凑输出缺少 `## 验收标准` / `## 执行要求` 章节的问题。
- **Playwright 真实浏览器与跨仓门禁对齐**：抽离 `tests/dashboard/playwrightTestHelper.ts` 有界关闭工具，修复 Windows 浏览器 `afterAll` 超时并对齐新版 4 域导航与静默引导交互；补全 `docs/EXTERNAL_REFERENCES.md` 中的 `stablyai/orca` 记录与 `#readme` URL 归一化，并对齐 `memloomProvider.test.ts` 全局记忆空间隔离断言。

## 0.59.0 - 2026-12-16

### GitHub Milestones 只读同步（2026-12-16）

- **路线图只读镜像（`#milestoneSync`）**：官网 `#roadmap` 章节新增 GitHub Milestones 区块，页面打开时只 GET GitHub 公开 REST API（`/repos/hongmaple0820/scale-engine/milestones?state=all&per_page=100&sort=due_on&direction=asc`），不携带 token、不写回仓库、不伪造数据；展示 `[OPEN]` / `[CLOSED]` 文本状态标记、里程碑编号、截止日期、issue 关闭进度条（`role="progressbar"`）与 GitHub 直达链接。
- **三态与失败隔离**：加载 / 空（仓库尚无公开 Milestone）/ 失败（离线、限流或被拦截）三态齐全，状态区使用 `aria-live="polite"`；同步失败或为空时上方本地路线图照常渲染，并提供 GitHub 里程碑页直达入口；`#milestoneRefresh` 可手动重新同步。
- **门禁与测试**：`site-release-sync` 新增校验 `#milestoneSync` 区块、`#milestoneStatus` / `#milestoneList` / `#milestoneRefresh` / `#milestoneLink` 节点、状态区 `aria-live="polite"`、GitHub REST 端点与里程碑页链接、`renderMilestones` / `loadMilestones` / `bindMilestones` 加载链路，以及 15 个 `milestone*` i18n 键中英两侧齐全；补缺失区块、端点被删、i18n 键缺失等负向测试，并用 Playwright 路由拦截实测成功 / 空 / 失败三态与 390px 无溢出。
- **路线图回写**：`visual-roadmap` 条目从 `ROADMAP.md` 与 `docs/releases.js` 的 Later 阶段移除（已完成项一律回写本更新日志），`lastUpdated` 更新为 2026-12-16。

### 路线图筛选、版本三方门禁与 doctor 静态诊断（2026-12-16）

- **官网路线图状态筛选**：`#roadmap` 新增「全部 / 进行中 / 已发布 / 计划中」按钮组（`aria-pressed` + 状态计数 `aria-live`），按 `docs/releases.js` 的 `status` 过滤并隐藏空阶段，无匹配时展示空态；中英双语与深浅主题一致，顶部新增筛选控件缺失门禁。
- **版本三方一致性门禁**：`docs:health` / `site-release-sync` 要求 `package.json`、`docs/releases.js` 的 `current`、`CHANGELOG.md` 最新版本段（含日期）三方一致，缺失、倒序或日期漂移即失败。
- **路线图双语一致性加固**：校验每条路线图条目的 zh/en 键树一致、标题与描述非空、`status` 仅允许 `active/released/planned`、ID 唯一，且中英标题都同步出现在 `ROADMAP.md`。
- **doctor 本地静态检查**：`scale doctor` 的 Node 版本检查改为读取 `package.json` 的 `engines.node` 最低版本（`>=22.12.0`）并给出升级命令；原生绑定诊断显式输出当前 Node ABI，遇到 `NODE_MODULE_VERSION` 不匹配时给出 `npm rebuild better-sqlite3` 与 C++ 构建工具修复建议。
- **测试**：docs-health 新增版本段缺失、日期漂移、路线图 zh/en 键不一致、标题未同步 ROADMAP.md、非法状态、筛选控件缺失 6 条负向断言；Doctor 与 EnvironmentDoctor 覆盖 `engines.node` 失败、ABI 不匹配消息，`interactiveBrand` 覆盖筛选控件可访问性标记。

### README 顶部署名与官网区分（2026-12-17）

- **作者官网 / 项目官网分开标注**：按 [`magpie-plugin-pack`](https://github.com/hongmaple0820/magpie-plugin-pack) 的样板重写 `README.md` / `README.en.md` 顶部信息块为三行——作者 + 上游仓库、许可证、作者官网 + 项目官网 + 商业授权；作者名链接到作者官网 `https://scale-os.hongmaple.top/`，项目官网明确写成 `https://hongmaple0820.github.io/scale-engine/`，联系表也补上独立的项目官网行。纠正了此前只有作者官网、容易把两者混为一谈的问题。
- **规范与门禁同步**：`open-source-upgrade-prompt.md` 升 v1.9，R2 写明三行样板、作者官网与项目官网不得混用及英文对应词；`site-release-sync` 校验两份 README 顶部 30 行的作者官网 / 项目官网标签与 URL、上游仓库标签，并禁止错误作者名；`docsHealth.test.ts` 新增 2 条负向测试（缺项目官网标签、作者官网 URL 写错）。

### 站内文档中心、在线留言与访问统计（2026-12-15）

- **站内文档阅读器（`#doc/<slug>`）**：官网不再把 Markdown 与协议甩给 GitHub 页面展示。新增 [`scripts/docs/render-markdown.mjs`](scripts/docs/render-markdown.mjs)（零新增依赖，白名单清洗标签 / 去事件属性与 `javascript:`，改写站内 `#doc/<slug>` 链接、仓库根图片走 `raw.githubusercontent`）与 [`scripts/docs/build-pages.mjs`](scripts/docs/build-pages.mjs)（把教程 3 篇、指南 2 篇、`README.md`、`ROADMAP.md`、`CHANGELOG.md`、`LICENSE` 预渲染成 `docs/docs-manifest.js` + `docs/pages/<slug>.js`，带内容哈希并自动清理过期页面）。
- **阅读器交互**：`docs/index.html` 新增 `#docViewer` 全屏阅读器（侧栏分组目录 9 篇、标题与源文件路径、GitHub 原文链接、关闭按钮）；`docs/site.js` 支持按需加载清单与页面、`#doc/<slug>` 深链直达、Esc / 点遮罩关闭并恢复原 hash、正文图片复用灯箱放大、代码块复制按钮；教程卡片、协议卡、路线图 / 更新日志按钮与页脚 LICENSE 全部改为站内打开。
- **真实在线留言板（`#guestbook`）**：新增 `#guestbook` 章节并进顶部导航与页脚；同时聚合 GitHub（`hongmaple0820/scale-engine`）与 Gitee（`hongmaple/scale-engine`）两个仓库中标题前缀为 `[Guestbook]` 的真实 Issues，合并按时间倒序并为每条标注来源徽标与查看 issue 链接；GitHub Issues 列表接口 403 限流时自动回退到独立配额的 GitHub Search API；单源失败时另一源留言照常展示并单独提示失败来源，双源都失败才进入整体失败态并提供两站留言板直达入口；表单提供 GitHub / Gitee 发布仓库选择器——GitHub 打开预填标题与正文的 new-issue 页面，Gitee 如实说明需登录并先复制留言正文再打开新建 issue 页由用户粘贴提交（未登录访问 Gitee `/issues/new` 会被拦截，故不假装预填或已发布）；空内容校验聚焦、输入全部转义，不用 localStorage 伪造留言。
- **官网品牌 logo 对齐**：顶部 logo 与 favicon 从占位三横线改为官方品牌图标 [`assets/brand/scale-engine-icon.svg`](assets/brand/scale-engine-icon.svg)（治理盾牌 + S 执行路径 + 轨道验证点），按品牌规范只做等比缩放、不改色；副本放在 `docs/assets/scale-engine-icon.svg` 随静态站发布，`site-release-sync` 校验官网副本与品牌源文件一致且页面确实引用官方图标。
- **官网浏览量统计（Vercount）**：页脚新增「站点脉搏」条，展示本页浏览（`vercount_value_page_pv`）、全站访问（`vercount_value_site_pv`）与访客数（`vercount_value_site_uv`）；`docs/site.js` 异步加载 `events.vercount.one/js`，失败回退 `cn.vercount.one/js`，两端都不可达时保留 `—` 并双语标注不可用、不残留 Loading，不阻塞留言板与文档阅读器。
- **门禁与测试**：[`scripts/release/check-site-sync.mjs`](scripts/release/check-site-sync.mjs) 新增校验 `#guestbook` 章节、站内文档清单 / 页面与仓库源文件一致（过期或缺失即失败）、残留过期页面、`#doc/<slug>` 与 `data-open-doc` 指向合法 slug、`LEARN_DOCS` 的 slug 在清单中、阅读器 / 留言板 / 浏览量条所需 DOM id、Vercount 主备端点、留言板多仓库端点（GitHub 列表、GitHub Search 回退、Gitee API、Gitee 新建 issue）与仓库选择器 `name="gbTarget"`、官网品牌图标与 `assets/brand` 源文件一致且页面引用，以及 `docs/index.html` 中所有 `data-i18n*` 引用键必须存在（顺手补齐缺失的 `authorTitle`）；`package.json` 新增 `docs:pages` 并接入 `build` 链；`tests/workflow/docsHealth.test.ts` 增至 21 条测试（新增留言板章节缺失、文档页过期、深链指向清单外 slug、清单缺失、浏览量计数节点缺失、Vercount 主备端点缺失、Gitee 留言端点缺失、GitHub Search 回退端点缺失、仓库选择器缺失、占位 logo / 未引用官方图标、品牌图标副本过时 11 条负向断言）；Playwright 实测 44 项（计数成功 / 回退 / 双失败降级 / 留言表单预填 / 语言切换 / 28 组合无溢出）。
- **开源规范**：`open-source-upgrade-prompt.md` 升 v1.3 并新增 R10「站内文档中心、在线留言与访问统计」（站内预览、白名单清洗、预渲染同源校验、真实留言不造假、三态降级、Vercount 真实计数与失败降级、DOM / i18n 契约）与验收清单。

### 文档准确性与发版同步（2026-12-15）

- **官网成为发版硬门禁**：新增 [`scripts/release/check-site-sync.mjs`](scripts/release/check-site-sync.mjs)，校验 `docs/releases.js` 的版本与 `package.json` 一致、changelog 含当前版本、中英键集合相等、导航锚点与 JS 依赖的 DOM id 齐全、图片资源存在；同时挂到 `docs:health` 与构建期 `generate-release-manifest.mjs`，不只是本地测试断言；补 5 个负向测试守护版本漂移、断链锚点、未注册命令与过时 Node 要求。
- **文档命令契约校验**：`docs:health` 新增 `cli-command-contract`，从 `src/api/cli.ts` 提取注册命令，检查教程代码块里的 `scale <command>` 与 Node 版本表述是否漂移。修复 `scale evolution stats` / `scale serve` / `scale verify-task` / `scale create --level` / `scale config profile standard` / `cortex evolve --project` 等文档误写，统一 Node 要求为 22.12+。
- **官网细节校正**：更新日志的「当前版本」标记改为按版本号匹配（原来误标在 Unreleased 上）；导航 Overview 从 `#top` 改为 `#overview`。
- **图示补充**：新增 [工作闭环图](docs/assets/workflow-loop.svg) 并在快速开始中引用，用随源码走的 SVG 说明 define → plan → build → verify → review → ship 与证据回流。
- **发版格式修复**：`CHANGELOG.md` 当前版本标题统一为 `## 0.59.0 - 2026-12-16`（满足 `## 0.59.0 - YYYY-MM-DD` 契约），与发版脚本的 release notes 提取格式一致；验证 `awk` 能产出非空说明。

### 发布面升级 — 官网路线图与交互式 CLI（2026-12-15）

- **官网新增路线图与更新日志**：仓库根新增 `ROADMAP.md`（Now / Next / Later 中英双语）并修复 `CHANGELOG.md` 指向它的断链；静态官网（零构建 `docs/index.html` + `site.css` + `site.js`）新增 `#roadmap` 与 `#changelog` 章节并进入顶部导航，版本、路线图与日志数据集中在 `docs/releases.js` 单一数据源，当前版本通过 `[data-version]` 与 `package.json` 绑定，支持中英双语与深浅主题。
- **官网扩充教程 / FAQ / 核心能力**：能力区块从 3 张扩到 9 张，覆盖交付工作流、门禁验证、AI OS、三引擎、记忆上下文、多 Agent 与跨仓库、Studio 插件；新增 `#learn`（3 步快速上手 + 6 个指向真实 `docs/` 的入口卡）与 `#faq`（8 个 `<details>` 折叠双语问答），均进顶部导航、章节编号顺延至 01–07；顶部导航窄屏改为换行横滚，不再隐藏。
- **交互式安装 / 更新 / 卸载统一品牌体验**：无参数入口新增交互中心（`interactiveHub`），与 `install` / `update` / `uninstall` 共享品牌横幅（版本、一句话价值、作者「鸿枫 / hongmaple」、作者官网、项目官网、协议）、编号步骤与默认项标记；安装给出计划摘要与结果总结，更新先展示「当前版本 → 最新版本」，卸载预览清单、默认保留个人记忆数据且清除需二次确认。
- **非交互契约与可访问性**：非 TTY / `--yes` / `--json` 下 stdout 保持可直接 `JSON.parse` 的纯 JSON，提示与进度只在 TTY 分支输出；`NO_COLOR` 生效，无颜色时用 `[x]` / `>` / `✓` / `!` 表达状态；Ctrl+C 取消输出明确提示并返回退出码 130。
- **协议升级为社区许可协议 v2.0**：主 `LICENSE` 与三个子包 `packages/*/LICENSE` 统一为 [SCALE Engine Community License v2.0](LICENSE)（PolyForm Perimeter 1.0.1 + 附加条款，英文正文为准）——发布的制品（npm 包、Release 整包、`dist/`、静态官网）任何用途免费含商用，源码商业使用须书面授权；四份 LICENSE 哈希一致，`package.json` 与三个子包的 `license` 字段改为 `SEE LICENSE IN LICENSE`；`@hongmaple0820/dsh-scale` 升至 `0.1.3` 以同步发布 Community License v2.0 元数据，`scripts/release/build-platform-plugins.mjs` 中 10 平台离线插件 ZIP（含 `opencode` / `magpie`）统一对齐 `SEE LICENSE IN LICENSE`。两份 README 与官网同步协议三行结构、协议徽章与 Star History；官网二维码/赞赏图新增点击放大灯箱与加载失败兜底。
- **协议校验**：发版文档对 LICENSE 的校验按社区许可协议 v2.0 执行（原 MIT 说明作废；v2.0 之前取得的副本仍按 MIT 条款执行）。

### Added
- **Unified SCALE Studio v6 & SEP-1865 MCP App**: 交付单文件 Preact Studio v6（`dashboard/mcp-app`）与多宿主原生插件包（`build-mcp-app.mjs` / `build-plugin-bundles.mjs`）、6 步引导与多 IM 扫码接入、多工作区隔离、Command Center 自愈接口（`StandardsControlPlane`）、四轨内容创作提示词套件（`content-*`）与无 Mock E2E（`npm run test:e2e`）。
- **pstack Prompt Engine & CLI 原语**: 新增 `PromptCatalog`、`PromptAlignmentEngine`、`DomainReframer`、`PromptSharpener`、`CrossSessionBrief`、`ArenaWorkflow` 与 `RulesAuditor`；提供 `scale prompt align|reframe|sharpen|bro|arena` 及 `scale rules audit` 命令，并通过仓库常驻规则瘦身压缩常驻上下文 Token。
- **模块化 Dashboard 后端与本地一键发版流水线**: 拆分 `src/dashboard/routes/*` 模块化 Hono 路由，新增跨平台一键发版脚本 [scripts/release/local-release.mjs](scripts/release/local-release.mjs)（`npm run release:local`）与 [scripts/release/local-release.ps1](scripts/release/local-release.ps1)。
- **确定性工程与 Token 治理引擎套件**: 新增零依赖多栈输出压扁与原始日志归档（`scale compact` / `CommandOutputCompressor`）、`T0/T1/T2` 风险分流 + 7 栈左移静态门禁与 R1..R2 差量审查包（`scale review-delta` / `MultiLangLeftShiftGate` / `DeltaReviewPack`）、零写入隔离 `GIT_OBJECT_DIRECTORY` Squash 探测 + 四级 Fail-Closed 保护 + 可验证 `.bundle` Recovery Vault 与安全缓存瘦身（`scale git hygiene|slim|restore` / `WorktreeHygiene`）、多语言堆栈×Diff 交集与日志过筛/Fixture 发现引擎（`scale diagnose triage|stack-diff|log-sieve|fixture-hunt` / `DiagnosticForensics`）、免埋点多宿主 Token 与 `>=200k` 上下文雪球审计（`scale token audit` / `SessionTokenAuditor`）、稳定哈希定时巡检门禁（`scale orch precheck` / `StableHashPrecheck`），以及环境变量隔离执行与零明文 `env.contract.json`（含 `base64`/`double_base64` 漂移检测）对齐工具（`scale env clean-run|parity|doctor` / `EnvBridge`）。
- **10 平台共享内核插件化架构与三子包发布链路**: 新增 `~/.scale/kernel/runtime.json` 共享内核指针与离线单文件自动降级薄壳桥（`SharedKernel` / `PluginRegistry` / `PluginLifecycleManager`），覆盖 Antigravity (`agy`)、ZCode、Orca (`stablyai/orca`)、Claude Code、Codex、CodeBuddy、WorkBuddy、DSH、OpenCode 与 Magpie 10 大平台；新增 `scale plugin status|install|update|uninstall` CLI、Studio `Agents` 10 平台插件面板、`/api/standards/plugins/*` 控制面端点（含 428 二次确认门禁）、`npm run build:plugins` / `release:plugins` 10 平台离线 ZIP + `SHA256SUMS.txt` 产出，以及 `@hongmaple0820/opencode-scale` / `@hongmaple0820/magpie-scale` 独立伴生 npm 子包。

### Performance & Architecture
- **SQLite FTS5/BM25 与 CJK 双字索引**: `SQLiteKnowledgeBase` 启用 `knowledge_fts` FTS5 + BM25 + CJK bigrams 与缓存预编译语句，`TfidfIndex` 升级为倒排索引。
- **核心算法复杂度优化**: `MemoryBrain.detectContradictions()` 升级为 O(N) 极性位掩码 + 实体倒排索引，`refine()` 升级为单趟分桶扫描；`ContextCompiler` 引入价值密度 0-1 背包启发式；`InstinctStore` 迁移至 SQLite `instincts.db` 并实现单事务 `saveMany()` 批处理（同时保留单条 `.yaml` 镜像）；`PolicyCompiler` 接入 `js-yaml`；`TaskDependencyGraph` 与 `CodeIntelligence` 改用 O(1) 索引结构；`scale ai-os plan --json --compact` 支持 < 3 KB 精简输出。
- **Tier 2/3A/3C 瘦身与 SCALE 2.0 收敛**: 统一 14 个 Agent Adapter 至 `GenericProjectAgentAdapter` 并修复 `mergeSettingsEntries()` 丢弃次要钩子的缺陷；`DangerousCommandDetector` 复用 `ProtectedPaths` 核心规则；移除旧版 `src/dashboard/views/*.html` 与 `/legacy/:view` 路由、孤岛模块（`SelfImproveEngine.ts`、`SessionStateTracker.ts`）与重复根锁文件（`pnpm-lock.yaml`、`bun.lock`），`src/media/` 与公共导出全量兼容保留。

## 0.58.0 - 2026-11-03

### 1.0 readiness hardening
- Dashboard now binds to loopback by default; remote binding requires an explicit host setting. See `docs/guides/DASHBOARD_NETWORK_SECURITY.md` for the current exposure boundary.
- Add a build-generated release manifest with package version, source commit, build metadata, Node engine, and DSH plugin compatibility metadata; expose it through `scale version --json`.
- Tag publishing validates that the tag matches `package.json` and runs the complete `release:check` gate, including DSH plugin typecheck/build/pack, instead of a reduced typecheck/build-only path.
- Guarded verification is no longer reported as completed multi-agent execution. Agent roles, handoffs, and review gates remain pending until an Agent Executor produces their own evidence.

本版本把「受治理动作」从内核契约落成第一个完整域实现：媒体。此前 alpha.1 / alpha.2 的验证可靠性、
依赖升级与 AST 惰性加载修复已并入本版，条目见下方两节。

### 受治理动作平台 v2 — 媒体作为首个域（M0–M5）

- **M1 动作目录 + 异步语义**：`src/media/actions/manifests.ts` 成为媒体动作的唯一元数据源（id / risk / cost /
  approval / longRunning / availableIn / surfaces / paramsSchema）。`availableIn` 未到期的动作不会出现在
  `media_create_task` 的枚举、REST 类型或 DSH 卡片里，`tests/media/actions/registry.test.ts` 同时校验目录
  完整性与工具枚举漂移。长任务不再占用一次 MCP 调用：`create → run → wait` 三段式，60 秒同步工具上限只作便利包装。
- **M1 素材回流**：`asset://` 跨任务引用 + 渲染前物化，带路径穿越防护；纯图片 0.4 分镜仍走旧的
  capture/audio/encode 管线（`composedPipeline` 用例断言无 `compose_segments/mux`）。
- **M2 治理闸门**：审批（threshold / always / 过期语义）、每日预算预留与结算、存储配额守卫、统一成本账本
  （复用 `ExecutionLedger`，`metadata.domain='media'`，ADR-8 不建第二本账）。成本执行是「估算 → 预留 → 结算」，
  超支中止而不是事后记账。`JobService` 是 CLI / REST / MCP / DSH 四个入口共用的唯一业务层，带跨进程 run 锁、
  幂等键与中断任务恢复。
- **M2 provider 面**：OpenAI 兼容 image adapter（本地 mock server 做 wire 测试）、异步 video adapter
  （submit/poll/download + 持久化 handle）、speech adapter，按 provider 的特性开关 `MEDIA_FEATURE_VIDEO` /
  `MEDIA_FEATURE_SPEECH`（off / mock / live），默认全部关闭。
- **M3 成片**：clip composer、audio mixer、subtitle builder、overlay renderer、storyboard 模板（校验 + 展开）、
  Scene DSL 0.4（video / voiceover / subtitle）。视频场景间硬切，图片场景保留原有转场。
- **M4 交付层**：多规格导出（`media.export`）、纯本地的发布包（`media.publish_prepare`，只产包不直发第三方平台）、
  审批收件箱（只读列表，决定仍在 dashboard/CLI 的 approve/deny）、按 `ScaleSurface` 作用域的存储 GC
  （默认 dry-run，evidence/specs 永不清理）、`AssetIndex`。
- **M5 DSH 升维 + Cortex 回流**：dsh-scale 的 13 个媒体工具渲染结构化卡片（taskId + 状态 chip + 输出路径 + 错误码）
  而不是裸 JSON，兼容 flat / `wait {done,job}` / `list {tasks}` 三种载荷；`JobService` 把失败/取消/审批拒绝的
  媒体任务作为 gate observation 回流（domain `media`，按 job+attempt+kind 去重，写入尽力而为且从不抛错）。
- 全部新能力默认关闭，按里程碑逐项开启。设计、ADR 与逐项验收证据见
  [docs/plans/2026-10-29-media-platform-v2-plan.md](docs/plans/2026-10-29-media-platform-v2-plan.md)，
  使用说明见 [docs/guides/MEDIA_ACTIONS.md](docs/guides/MEDIA_ACTIONS.md)。

### 发版卫生

- `FALLBACK_SCALE_ENGINE_VERSION` 修正为与 `package.json` 一致。该常量在 0.58.0-alpha.3 时漏改，仍写着
  `0.58.0-alpha.2`：`package.json` 读取失败（打包异常、安装不完整）时 CLI 会自报旧版本号。`tests/version.test.ts`
  本来就是这条一致性的守卫，alpha.3 的手工发布绕过了它。
- README / README.en 的版本徽章与标题同步到 0.58.0。
- `@typescript-eslint/typescript-estree` 的 `minimatch` 覆盖到 `^11.0.4`：GHSA-g3hv-75wg-m249（globparts
  放大导致 DoS，moderate）影响 `minimatch <11.0.1`，而 typescript-estree 声明的 `^10.2.2` 解析到了 `10.2.5`。
  该包是生产依赖（AST 护栏），`npm audit --omit=dev` 因此从 0 变成 2 moderate 并让 `release:check` 失败。
  minimatch 11 仍提供 CJS 入口且 `minimatch()` 签名未变，覆盖后 `scale doctor env` 的 `guardrail-ast`
  仍报 AST 生效；`tests/guardrails` + `tests/env` 115/115 通过。

### 验证边界

- `npm run release:check` 在本机跑到全量测试阶段：`2578 passed / 5 failed / 9 skipped`。5 个失败中 4 个是已知的
  Windows 临时目录 `EPERM` 并发 flake（`memoryFabric`、`openclaw-adapter` ×2、`phaseCli`），串行复跑 66/67 通过；
  第 5 个是上文的版本常量 bug，已修复。
- live 视频 provider 未验证：本机无 `MEDIA_SEEDANCE_API_KEY` / `ARK_API_KEY` / `VOLCENGINE_API_KEY`，S0 的真实
  提交、轮询、结果 URL 与失败码无法执行，因此只交付 Mock 与契约测试，live 状态标记为未覆盖。

## 0.58.0-alpha.2 - 2026-10-27

### 原生依赖升级 — better-sqlite3 11 → 13（N-API）

- `better-sqlite3` `^11.10.0 → ^13.0.3`。11.x 是 V8 addon：预编译 `.node` 绑定单一 Node ABI，在非 Node 宿主里直接失效——DSH 桌面端的 Electron 44 运行时要 ABI 149，而 11.x 的预编译是 127，`new Database()` 报 `ERR_DLOPEN_FAILED`，artifact store / dashboard / knowledge base 全部不可用；11.10.0 的 C++ 源码又依赖已被 V8 14 移除的 API（`v8::External::Value()`、`v8::Context::GetIsolate` 等），无法为本机 Electron 重编。
- 13.x 改为 N-API（`node-addon-api`），预编译二进制跨 ABI 稳定，`engines.node` 为 `>=22`，与仓库既有的 `>=22.12.0` 一致。依赖树同时收缩：移除 `prebuild-install` / `bindings` / `node-abi` / `tar-fs` 等 **26** 个安装期包，仅新增 `node-addon-api@8.9.2`。
- 自检保留：`scripts/workflow/check-native-abi.mjs` 与 `scale doctor` / `scale status` 仍会在安装期和运行时真实打开 `:memory:` 句柄——ABI 不匹配不再是 13.x 的失败模式，但预编译缺失或损坏仍会在首个 `new Database()` 暴露。`docs/workflow/GATES_AND_SCORE.md` 的 Native Module Self-Check 一节同步改写。
- 验证：sqlite 相关 4 个测试文件（sqliteStore / sqliteKnowledgeBase / dashboardServer / environmentDoctor）**58/58**；全量 `npm test` **2378 passed / 1 skipped / 14 failed**，14 个失败全部是 Windows 临时目录 `EPERM` 与 `afterEach` hook 超时的并发 flake（openclaw/qcoder/trae/vsc adapter、memoryFabric、memoryLearning、agentOsMultiAgentOrchestrator 共 7 个文件），串行复跑 **65/65** 通过；`npm run typecheck`、`npm run build`（含 Vue SPA）通过；`npm run lint` **0 error**（2392 条既存 warning）；`npm audit --omit=dev`（registry.npmjs.org）**0** 漏洞；`npm run docs:health` 六项全过。

### 依赖安全修复 — 生产依赖漏洞清零（18 → 0）

- `npm audit --omit=dev` 此前报 **18 个漏洞（1 critical / 12 high / 5 moderate）**，全部来自随包发布的运行时依赖；其中 critical 是 `proxy-addr` 的 IPv4-mapped IPv6 信任子网绕过（经 `@modelcontextprotocol/sdk → express` 传递引入）。
- 根因之一是 `overrides.qs` 自己过期了：锁在 `6.15.2`，而该版本正落在漏洞区间 `2.2.5 - 6.16.0` 内，等于这条安全 override 反过来固定了一个已知有问题的版本。已升至 `6.17.0`。
- 升级（均无 breaking）：`@modelcontextprotocol/sdk` `1.29.0 → 1.32.2`（同时修掉 express / body-parser / ip-address / fast-uri 链路）、`js-yaml` `^4.2.0 → ^4.3.2`（CVE-2026-59870 系列 CPU 耗尽）、`vue` `^3.5.38 → ^3.5.44`（@vue/server-renderer）、`hono` `^4.5.0 → ^4.13.14` 与 `@hono/node-server` `^2.0.4 → ^2.1.5`（Windows 编码反斜杠路径遍历、重复请求头去重缺陷）。
- 移除 `zod` 直接依赖：全仓（`src`/`tests`/`scripts`/`dashboard`/`packages`）零 `import`、零动态引用，属于幽灵依赖；MCP SDK 自身的 `^3.25 || ^4.0` 约束会把传递版本解析到已修复的 `4.6.7`。保留它只会把一个未使用的包钉在漏洞区间。
- 同时修复本机 `better-sqlite3` 的 Node 24 ABI 不匹配（bindings 编译于 Node 22 / ABI 127，运行时 ABI 137）：`npm rebuild better-sqlite3` 后 `:memory:` 读写正常，`scale status` 不再因此 DEGRADED。该问题先于本次改动存在。
- 验证：`npm audit --omit=dev` = **0**；`npm run typecheck` 通过；`npm run lint` 0 error；覆盖 hono / js-yaml / MCP 面的 231 个测试全通过（dashboard、skills、shield、mcpTools、mcpStdioFilter）；`npm run build` 通过（含 Vue SPA）；`npm ci --dry-run` 确认锁文件一致。
- 剩余 8 个漏洞全部位于 dev 工具链（`vitest` 2.x、`vite` 5.x、`@vitest/coverage-v8`），不随包发布，CI 的 `--omit=dev` 审计门禁已可通过；其 breaking 升级见下一节。

### 测试与构建工具链升级 — vitest 5 / vite 8，全量审计归零

- `vitest` 2.1.9 → 5.0.5、`@vitest/coverage-v8` 2.1.9 → 5.0.5、`vite` 5.4.21 → 8.3.5、`@vitejs/plugin-vue` 5.2.4 → 6.0.10；`engines.node` 收紧到 `>=22.12.0`（三个新包共同的下限）。`npm audit` 由 **25 → 0**（此前 4 critical / 13 high / 8 moderate），生产与开发依赖均无遗留。最后一个 `brace-expansion` 用按父版本限定的 override 处理：`minimatch@3` 走 `1.1.21`、`minimatch@10` 走 `5.0.12`——不能跨 major 强推，否则会破坏 minimatch@3 依赖的 CJS 1.x API。
- 配置迁移：`poolOptions.forks.minForks/maxForks` 在 vitest 4 被移除，改为顶层 `maxWorkers: 8`（`minForks` 无替代）；`test:serial` 与 `run-vitest.mjs` 里的 `--minWorkers` 同步移除（vitest 4 已删除该参数，旧写法会直接报错）；`vitest.config.ts` 的 `__dirname` 改为 `import.meta.dirname`，消除 vite 8 原生配置加载器的迁移警告。
- 构建迁移：`vite.dashboard.config.ts` 从废弃的 `rollupOptions.output.manualChunks` 迁到 Rolldown 的 `codeSplitting.groups`（`includeDependenciesRecursively: false` 保持原先的逐模块归属语义，vue / naive-ui 用 priority 优先于 vendor）。产物布局与升级前一致：vue 78KB、naive-ui 579KB、vendor 550KB，无超大 chunk 警告；构建耗时 7.33s → **0.54s**（Rolldown）。
- 覆盖率：vitest 4 起 V8 覆盖率改用 AST 重映射，分支口径变化使 `npm run coverage` 从通过变为 64.88%（阈值 75%）。**没有下调门禁**，而是补齐 `tests/workflow/verificationProfile.test.ts`（+12 例，覆盖 policy 归一化兜底、缺失 profile/service 警告、绝对 scaleDir、无 matrix 回退、协议导入导出往返及错误路径），分支覆盖率回到 **86.3%**，语句 99.25%、行 99.15%、函数 100%。
- 超时语义：vitest 5 对 `testTimeout` 的强制执行比 v2 严格（v2 下事件循环阻塞期间计时器可能不触发，慢用例因此"超时但仍通过"）。仓库标准入口 `npm test` 本就传 `--testTimeout=180000`；现将同一上限写进 `vitest.config.ts`（`testTimeout: 180000`），让 `npx vitest`、`test:serial`、验证脚本等直接入口行为一致，避免 5 秒默认值误杀慢用例。
- 验证：全量 `npm test` **2391 passed / 1 skipped / 1 failed**，唯一失败是 `tests/memory/memoryLearning.test.ts` 的 `afterEach` 删除临时目录时 Windows `EPERM`——已知 flake，单独复跑 5/5 通过；`npm run build`（含 Vue SPA）、typecheck、lint 0 error、`npm run coverage` exit 0、`npm ci --dry-run` 锁文件一致。

### 严格安装环境下的启动崩溃 — AST 层改为惰性加载

- `src/guardrails/ast/parse.ts` 静态 `import` 了 `@typescript-eslint/typescript-estree`，而后者把 `typescript` 声明为 **peer**。在 `autoInstallPeers: false`（部分 pnpm 配置）、pnpm 非 hoisted 布局、或手工 `--ignore-scripts` 搭建的宿主里，`typescript` 不会被安装，静态 import 于是在**模块加载阶段**抛 `MODULE_NOT_FOUND`，把调用方一起带走——`src/workflow/EngineeringStandards.ts` 一行 import 就足以让整个 workflow 层（`scale status`、门禁、标准检查）无法加载。实测：屏蔽 `typescript` 后 `import('./dist/workflow/EngineeringStandards.js')` 直接 `MODULE_NOT_FOUND`。
- 改为 `createRequire` 惰性加载并缓存结果：工具链缺失时 `parseSource()` 返回 `null`，调用方按模块注释里早就写好的契约 fail open 回退到 regex。`walk()` 只做结构化遍历，完全不依赖解析器。
- 这条降级原先是**静默**的，等于安全护栏悄悄少了精度。新增 `isAstParsingAvailable()` 与 `EnvironmentDoctor.inspectAstGuardrailRuntime()`：`scale doctor env` 会显式报 `guardrail-ast` 项，正常为 `[OK] AST confirmation is active`，缺失时降为 `[WARN] regex-only mode` 并给出 `npm install typescript` 的修复指引，整体状态变 `DEGRADED` 而非 `broken`（该项 `required: false`）。
- 诊断探测刻意不复用全量加载路径：`require('@typescript-eslint/typescript-estree')` 实测 **393ms**（会拉入 TypeScript 编译器），不能塞进每次体检。改用 `require.resolve` 检查两个包是否可解析（约 1ms），只捕获现实中唯一的失败模式——peer 缺失。
- `package.json` 补 `peerDependencies.typescript` + `peerDependenciesMeta.typescript.optional: true`：不强制给 CLI 装 23MB 的 `typescript`，但让严格安装器知道这条可选依赖，也让 `pnpm` 在宿主已装 `typescript` 时正确 link。
- 验证：`tests/guardrails/astParse.test.ts`（5 例，覆盖 loader 为 null、注入解析、解析抛错、walk 不依赖解析器）× `tests/env/environmentDoctor.test.ts`（+4 例）共 25/25 通过；端到端用预加载钩子屏蔽 `typescript` 后 `scale status` exit 0、`scale doctor env` 报 `DEGRADED` 且 `guardrail-ast` 为 `[WARN]`，正常环境仍为 `HEALTHY`。

## 0.58.0-alpha.1 - 2026-10-26

### Verification reliability — a gate no longer hides its own test stage
- `scripts/workflow/verify.sh` stopped at the first failing check and silently skipped the rest: the loop reused one global `STATUS` as the "is this check runnable" signal, so after `docs-health` failed, `lint`, `typecheck` and `test` were `continue`d without a word. `G5` therefore reported a single docs failure while the 2,300-case suite had not run at all. Each check now fails independently, dependent stages are marked `skipped` with a reason (`test`/`coverage` depend on `build`), and the run always ends with a `passed / failed / skipped` summary.
- `EnvironmentDoctor.defaultNativeModuleProbe` only called `require('better-sqlite3')`, which evaluates the JS wrapper and never dlopens the `.node` binary. A binding built for another Node ABI was therefore reported healthy while `scale status` died with DEGRADED. The probe now opens `new Database(':memory:')` and closes it, and `probeNativeModule` is exported for tests (5 cases covering ABI mismatch, ESM default wrapping, missing module, and plain JS modules).
- `scripts/workflow/check-native-abi.mjs` (new `postinstall` hook, in `files` so tarball users get it) reports the runtime ABI versus the ABI the binding was built for, plus the fix, without ever blocking an install.
- Docs: `docs/workflow/GATES_AND_SCORE.md` documents the collect-all execution contract and the two-place native self-check.
- Verified: full build green; `environmentDoctor` 10/10, `sqliteStore` 14/14 (both previously failing or false-green on this box); `scale doctor` 0 failures; `scale status` exit 0; the no-short-circuit path observed live (`docs-health` failed, `learning-health`/`lint`/`typecheck`/`test` still ran).

## 0.57.0 - 2026-10-25

### Output governance — docs/workflow templates out of the user's docs/ (final T2.4 subtask)
- Workflow docs keep their logical governance.lock keys (`docs/workflow/...`) but their physical location now probes: projects with an existing docs/workflow keep it untouched (zero disruption), clean projects get `.scale/reports/workflow/` — the user's docs/ no longer receives generated output. The three lock-key/physical decoupling points are all mapped through `workflowDocPhysicalPath` (drift comparison, lock liveness filter, UpgradeManager backup/restore/changedFiles — the latter two were found by the suite and fixed before reaching users).
- Readers probe both locations: doctor template checks, TaskArtifactScaffolder, plan/new-task TEMPLATES (own scripts + templates generated for target projects). Target projects' generated `.scale/.gitignore` now ignores `reports/|tmp/|cache/`; legacy-location `docs/workflow/` writes are manifest-registered as regenerable so `scale uninstall` can reclaim them.
- Tests: fresh→new location with stable lock keys, legacy→in-place, upgradeManager/doctor/phaseCli 73 cases green; live fresh-init verified (clean user docs/, doctor probes 20 templates + 38 lock files clean).


### Concurrency phase 1 — cross-process FileLock + InstinctStore lost-update fix
- `src/core/FileLock.ts`: zero-dependency cross-process lock (mkdir atomicity, stale-TTL steal via atomic rename, `Atomics.wait` backoff, sync API to preserve InstinctStore's sync contract). Implements the spike's phase-1 recommendation (`docs/plans/2026-10-25-scale-concurrency-spike.md`).
- `InstinctStore.save`'s read-modify-write critical section (findByKey merge → unlink → write) is now lock-guarded, keyed by trigger+scope+project — the last-writer-wins lost-update the spike identified as the only real concurrency defect in `.scale/`.
- Acceptance (spike §4): 12 truly-parallel child processes × 10 increments on one shared file lose nothing (120/120); 10 parallel savers of the same trigger merge observations losslessly (10/10); crashed-holder locks stolen after TTL; release-on-throw. Note: children require the BUILT `dist/` — run `npx tsc` before the suite after touching FileLock/InstinctStore.
- Cortex suite 43/43, typecheck/lint clean.

### Verification speedup (P1) + concurrency spike (P2)
- Full-suite wall time 551s → **388s (-30%)**: `run-vitest.mjs` was hardcoding `--maxWorkers=2`, silently overriding the config's pool sizing — the wrapper now defers to `vitest.config.ts` (`maxForks: 8` on the 16-core dev box; override via `SCALE_VITEST_WORKERS=N`). Two consecutive full runs at 8 forks: 2300/2301 each (single failure = the known Windows workbuddy EPERM temp-dir flake; passes standalone every time).
- `npm run test:quick` — 250 governance-surface tests (shield/surface/spec/skills/dsh) in ~12s for the dev loop; `npm test` remains the full gate.
- Concurrency spike (`docs/plans/2026-10-25-scale-concurrency-spike.md`): writer-by-writer audit of `.scale/` concurrency — the only real lost-update point is `InstinctStore.save`'s read-modify-write (SQLite already WAL, EventBus appends are per-line atomic and its reader already tolerates torn lines, evidence ledger writes unique files). Recommendation: a ~100-line mkdir-based cross-process file lock for InstinctStore (phase 1, 0.5d); single-writer daemon and migrate-everything-to-SQLite both rejected with reasons.

### Governance self-heal — shield rule convergence + skills audit
- Shield rule-source convergence: the generated pre-tool hook now embeds its command rules from `ProtectedPaths.serializeCommandRules()` — one source of truth. The hook template previously hardcoded its own 18-rule list that had silently diverged from the function-mode 38-rule list (hook mode blocked fewer and different commands, e.g. `git branch -D` never blocked at hook level, `docker rm -f` blocked where function mode warns). The dead `BLOCKED_COMMANDS` hint array is gone; warn-severity rules now emit `[SCALE SHIELD WARN]` on stderr at hook level instead of being dropped. Pinned by `tests/shield/shieldSourceConvergence.test.ts` (verbatim embedding, block/warn count equality).
- PowerShell/cmd blind spot closed (verified during DSH adaptation): `Remove-Item -Recurse -Force` (any flag order), `rd /s`, and `del /s /q` are now block rules; `Remove-Item -Recurse` without `-Force` warns. Verified end-to-end against the compiled hook (exit 2 on the force form) — the POSIX-only patterns let these native forms slip through before.
- `scale doctor skills` — productized skills governance audit: REQUIRED references must resolve across configured roots, waivers must not be expired (exit 1 otherwise — gate-usable). Live on this repo: 32/60 present, REQUIRED all resolve, waivers valid.
- CI self-heal test (`tests/skills/skillsAudit.test.ts`): expired-waiver and config-health checks are machine-independent and always enforced (the exact debt that hid a three-month-expired waiver); full REQUIRED resolution is enforced wherever global skill roots exist. Plus fixture tests for missing/waived/expired semantics.

### Output governance T2+T3 — layout migration, state consolidation, uninstall
- `scale migrate` — moves flat `.scale/` entries into the six v2 buckets and leaves a compat link at every legacy path (directory junction / POSIX symlink; files get hard links — junctions cannot alias files), so the 129 hardcoded `join(scaleDir, …)` readers keep working unchanged; the planned literal→resolver sweep becomes non-blocking hygiene. Self-named buckets (evidence/specs/reports/cache/tmp) stay in place — moving them would rename a directory into itself. `--rollback` reverses from the recorded report. Live-verified: legacy reads intact through links, rollback restores flat layout with content untouched. Two Windows landmines fixed en route: junction targets must be absolute (relative targets re-resolve against the link's own dir), and file aliases need hard links.
- `.planning/` + `.agent/` consolidation: plan/new-task/checkpoint/resume/explore scripts and the script templates generated for target projects now probe — `.scale` projects keep workflow state under `.scale/state/planning|agent`, legacy projects keep their existing roots; generated bash + PowerShell preflight checks accept either location; a `.scale/state/planning/tasks/.gitkeep` pack entry replaces the `.planning` one for new installs.
- `scale uninstall` — dry-run by default: strips only the `SCALE:BEGIN/END` section from AGENTS.md/CLAUDE.md (orphan BEGIN tolerated), deletes regenerable generated docs, lists platform configs for manual review instead of blind-deleting them, and archives evidence/specs/config into `scale-archive-<date>.tar.gz` before removing `.scale/` (aborts without deletion if tar is unavailable). Live-verified end to end.
- docs/workflow template relocation re-scoped to its own task: governance.lock keys are the relative paths, so a single-point physical redirect would desync lock keys from real locations. `workflowDocsRoot()` probe helper is pre-staged for it.
- Known env note: on this machine git-bash `python3` intermittently exits 49 silently (WindowsApps stub alias) — affects `plan.sh`'s state step here only; bash-level behavior fully verified.

## 0.56.0 - 2026-10-24

### MySpec (SDD) spec ingestion + governance audit
- `scale spec import-myspec <dir>` — ingests a MySpec 4-file SDD bundle (constitution/requirements/solution/tasks) into both SCALE spec layers: originals + registry under `.scale/specs/myspec/<slug>/`, a session-injectable digest at `.scale/specs/<slug>.md`, and (unless `--no-artifacts`) a FSM-governed Spec → Plan → Tasks artifact hierarchy. Constitution invariants (`[INV-xx]` / MUST lines) become spec `constraints`; EARS+ acceptance criteria (`WHEN/WHILE/IF … THEN … SHALL`, FR-ids) become `successCriteria` + `verificationSurface`; error-pattern criteria also feed `edgeCases`.
- `scale spec conformance` — the gate-checkable traceability audit: every imported EARS+ criterion must be referenced by at least one task, task references must resolve to real requirement ids, and unchecked tasks fail unless `--allow-open-tasks`. Exits non-zero on failure and records a RuntimeEvidence gate record either way — wire it into any gate chain as a command.
- New module `src/spec/MySpecImporter.ts` (pure parser/mapper/traceability) + `src/cli/specCommands.ts`; registered as the `spec` command group. 8 unit tests against a faithful synthetic bundle (story grouping, criterion classification, invariant extraction, checkbox parsing, payload mapping, digest shape, traceability pass/fail); live-verified end-to-end (import → artifacts SPEC/PLAN/TASK created, conformance strict exit 1 / lenient exit 0, evidence recorded).
- Skills governance audit (2026-10-24): 64 skills referenced by `.scale/skills.json` domains, 27 present across the 7 configured roots, **37 missing** — including 4 requiredSkills (`impeccable`, `turix-cua`, `code-reviewer` ×2). The expired `mcp-chrome-devtools` waiver (2026-07-31) was renewed to 2027-01-22 with an updated reason (browser tooling on this machine comes from host agent plugins). Full list persisted to `.scale/reports/skills-audit-2026-10-24.txt`.
- The four missing requiredSkills were then installed after content review (prompt-level security scan of all 14 files incl. the turix shell script — no exfiltration/credential patterns): `impeccable` v4.7.1 from [pbakaus/impeccable](https://github.com/pbakaus/impeccable) (SKILL.md + 6 reference docs), `turix-cua` from [TurixAI/TuriX-CUA](https://github.com/TurixAI/TuriX-CUA) (SKILL.md + helper script; the underlying agent is macOS-only — on Windows it serves as routing/reference), and `code-reviewer` from [aiskillstore/marketplace 9tykeshav](https://github.com/aiskillstore/marketplace/tree/main/skills/9tykeshav/code-reviewer) (SKILL.md + 6 MERN reference docs). All installed into `~/.agents/skills/`; **all 7 requiredSkills references now resolve** (coverage 32/64, the remaining 32 are recommended-tier). Provenance registered in `docs/EXTERNAL_REFERENCES.md`.

### DeepSeek Harness (DSH) plugin — T2 + T3
- Slash commands (T2.1): six governance gates exposed as DSH commands — `/scale-preflight`, `/scale-gate-quality`, `/scale-verify`, `/scale-shield-status`, `/scale-cortex-metrics`, `/scale-doctor-env`. Each spawns the real `scale` CLI from the resolved main package with fixed allowlisted argv (user `rawInput` is never appended), a 120–300s timeout, and capped output; handlers always settle inside the dsh-commands `CommandResult` contract. Daemons (`open`/`dashboard`/`orch start`) stay excluded. Live-verified: all six register against the real commands service (`registered 6 slash commands`).
- Skills provider (T2.2): `.scale/skills/<PHASE>/<name>.md` phase-workflow skills enter the DSH skills registry through a `registerProvider` (sync registration per contract; bodies lazy-load in `get()`). Names are kebab-cased from the `# skill:` header, description from `## Purpose`, `whenToUse` from `## Triggers`; `_INDEX.md` is skipped. `skills.json` domain-routing metadata is deliberately not registered — those entries point at external skills in global roots that DSH's own filesystem discovery owns.
- Client half (T3): `exports["./client"]` + `dsh.client.platform: "web"` manifest; registers `tool.call.toolview` cards for all 25 exposed `mcp__scale__*` tools. Route decision closes plan U4: lightweight React via the client `React` global + `styles.insert` (no JSX, no Vue mounting bridge — the R6-sanctioned fallback), props consumed defensively, renders purely from conversation data (no filesystem, no new host RPC).
- New module `cliExecutor`: resolves the scale CLI by walking up `node_modules` to the installed `@hongmaple0820/scale-engine` (realpath through npm/pnpm symlinks) — `require.resolve` on the bare name always throws because the main package's exports map is import-only, a bug the new tests caught before it reached DSH.
- Plugin `inject` extended to `['tools', 'systemPrompt', 'commands', 'skills']`; config gains `enableCommands`/`enableSkills` (default on).
- Tests: command allowlist grammar + daemon exclusion + real-CLI handler settle, skills scan/kebab/provider list+get against a fixture tree, client registration count (25 keys, shell pair excluded), teardown, and graceful no-op without slots/React. `tests/dsh` now 34 tests, all green; live boot confirms no regression in the Shield self-test.

### DeepSeek Harness (DSH) plugin — T0 + T1
- MCP stdio entry (`src/api/mcpStdio.ts`, `npm run mcp:stdio`): wraps the 27-tool `ScaleMCPServer` behind `@modelcontextprotocol/sdk` `StdioServerTransport`. `shell_run`/`shell_plan` are omitted by default (`SCALE_MCP_EXPOSE_SHELL=1` restores them) so models cannot route dangerous commands around the Shield bridge via `mcp__scale__shell_run`; the filter lives in this DSH-only entry point, so other MCP clients keep the full tool list.
- Governance plugin `packages/dsh-scale/` (`@hongmaple0820/dsh-scale`, its own npm package outside the main `files`): one `apply()` mounts three bridges — `tools/pre-execute` (block→deny, warn→ask, `pwsh/write/edit/read → Bash/Write/Edit/Read` mapping, `mcp__scale__` prefix unpacking), `systemPrompt.context` (Cortex injection), `tools/post-execute` (evidence recording).
- Cortex bridge now reads instincts through `InstinctStore` + `SessionInjector` (real `<domain>/<id>.yaml` format); the first implementation read `manifest.json` + flat `.md` files that InstinctStore never writes and silently injected nothing.
- Evidence bridge writes asynchronously (`RuntimeEvidenceLedger.recordAsync`, new `fs/promises` entry point) through a serialized queue — the sync `writeFileSync` path would block the DSH Electron host on every tool call — and defaults to `failures-only` (`evidenceMode: 'all'` records everything; write volume unmeasured).
- Plugin hygiene: the §5.6 self-test driver now requires `SCALE_DSH_SELFTEST=1` (previously it fired `rm -rf` probes on every DSH start), `tools/post-execute` forwards through `next()` per waterfall semantics, imports use the package name instead of a relative `../../../dist/` path (broken once installed outside the repo), `main`/`files` point at prebuilt `lib/` (avoids the git-install build-authorization trap), and `packages/dsh-scale/` is tracked by git (was caught by the `packages/` ignore rule).
- Live DSH acceptance (dsh 0.2.1-rc.2, independent `scale-dev` profile) surfaced and fixed three load-time blockers invisible to static checks: `Config` must be a schemastery `Schema.object` (a plain object dies with `reading 'validate'`), `ctx.tools`/`ctx.systemPrompt` require `export const inject = ['tools', 'systemPrompt']`, and `tools.execute()` takes a typed exec object (`{name, arguments, signal}` — `signal` is required in 0.2.1; outcome is `{isError, content[]}`). R7 drift confirmed in the wild: `dsh-mcp-client@0.0.1-rc.1` is rejected against dsh 0.2.1-rc.2 — install the runtime-matched version (`@0.2.1-rc.2`).
- Acceptance results: T0 stdio end-to-end green (initialize `scale-engine 0.55.3`; 25 tools with `shell_run`/`shell_plan` narrowed away; 27 with `SCALE_MCP_EXPOSE_SHELL=1`; `capability_list` call returns live data; `mcp-scale` layer composes in `--dump-config`). T1 self-test on the live runtime: BLOCK (`rm -rf` → `[destructive]` deny) and PROTECT (`.scale/policy.yaml` → `[Protected Path]` deny) pass through the real `tools/pre-execute` pipeline, and both blocked calls landed as `RTE-*.json` evidence with `source: dsh-scale`. The ALLOW probe and warn→ask confirmation need a real session (boot-time contextless probes cannot see session-scoped tools like `read`) — unit-tested meanwhile.
- Main package exports for the plugin surface: `InstinctStore`, `SessionInjector`, `RuntimeEvidenceLedger` (+types), alongside the existing Shield helpers; new `checkWarnHits()` returns the warn-severity rules `checkToolInput` drops (the warn→ask mapping needs them).
- Tests: DSH bridge mapping assertions from the plan's T1.1 acceptance list (unmapped names silently allow — these pin the mapping), cortex format-compatibility against a real `InstinctStore.save()`, evidence failures-only/async-queue behavior, mcpStdio shell filtering, and `checkWarnHits` severity partition.
- Known gap surfaced while testing: the Shield blocklist matches POSIX forms only (`/\brm\s+-rf\b/`); PowerShell-native `Remove-Item -Recurse -Force` does not hit any rule. Existing Shield scope, not introduced here — tracked for a separate blocklist task.

### Agent Ecosystem
- Add ZCode adapter (23rd platform): writes `.zcode/config.json` with the nested `hooks.events` schema, force-enables `hooks.enabled`, and merges the SCALE section into `AGENTS.md` idempotently via `<!-- SCALE:BEGIN/END -->` markers.
- Register ZCode across detection (`detectPlatform`), SkillDiscovery, doctor (now understands nested `hooks.events`), dashboard platform matrix, ACP aliases, and the external agent catalog.
- Extend `scale gate pre-tool/post-tool` with `--stdin` to consume ZCode-style hook payloads (`tool_input`/`tool_response`/`session_id`), make the `tool` positional fall back to the payload `tool_name`, and silence pino logging inside hook processes so strict stdout validation never trips.
- Map ZCode-exclusive events: `PermissionRequest` runs the pre-tool gate with exit-code allow/deny semantics, and `PostToolUseFailure` records failures into `.scale/events/` for brute-retry detection.
- Register Shield hooks into `.zcode/config.json` (nested events format) and compile Shield scripts as `.cjs` so they also work in `type: module` projects (previously `const protected` made them fail to parse there); extend the SecurityGate shield-literal allowlist to `.cjs`.
- Dashboard chat loop one-click gate: new `POST /api/agent-control/sessions/:id/enable-local-executor`, a live-run button in the execution-mode banner (zh/en), fix the never-shown "local executor triggered" notice (`payload.willExecute`), and pass `localExecutor` through the admin model API.
- Integration workbench T2: replace copy-only command boxes with real actions wherever an API already exists — feishu route preview gains dry-run-send/event-consume buttons, agent message command plans gain an inline dry-run action (timeline and virtual list), verify commands gain a run-acceptance button, readiness stages gain a daemon-ensure button; genuinely terminal-only commands (auth completion) are now labeled with a "Requires terminal" hint instead of pretending to be in-panel actions.
- Integration workbench T2-P5: one-click `scale setup` from the panel via async `POST /api/integrations/setup/run` + `GET` status polling (spawn does not block the server thread), with confirm dialogs in Agent Connect and diagnostics; concurrent runs return 409.
- Agent OS tasks (T3): the workbench task list is now an operating surface — create tasks (name + level) and drive the lifecycle with start/checkpoint/resume/complete actions; completing requires validation evidence (one per line), mirroring the server-side governance rule that rejects completion without proof.
- Governance config management (T3): new Integrations "Governance" tab — view and edit `policy.yaml` (raw YAML with validation; saving recompiles Shield and re-registers hooks to every agent including ZCode), quality thresholds (coverage/retry/severity, kept in sync with gate G6), and memory provider routing (mode/order/external-write/evidence/max-results) via `GET|PUT /api/v1/governance/config*`.
- Real agent dispatch (cc-connect pattern): sessions gain an `executor` choice — `governed` (in-process plan, previous behavior) or `agent-cli`, which spawns the local agent CLI asynchronously, streams its stdout/stderr back as the chat reply, and enforces a 10-minute timeout plus one-agent-per-session mutual exclusion. Platform defaults map Claude Code/Codex/Gemini/OpenCode/Qwen to their non-interactive commands; `agentCommand` overrides the template with `{prompt}`. On Windows the executor auto-detects git-bash for the `claude` CLI (`CLAUDE_CODE_GIT_BASH_PATH`), which otherwise exits immediately.
- Feishu bridge (cc-connect pattern, inbound direction): a resident loop consumes `im.message.receive_v1` events, dedupes by message id, ignores its own replies to avoid echo loops, routes each message into the agent control plane, and sends the agent reply back to the originating chat via `lark-cli im +messages-send`. `GET|POST /api/integrations/feishu/bridge[/start|/stop]` plus a readiness check that lists concrete blockers (lark-cli missing, route target unconfigured, session not live-guarded, executor off) instead of starting a bridge that can never execute. Fire-and-forget completion is now exception-safe so a late child-process exit can no longer crash the server.
- Verification tooling for the new surfaces: `npm run verify:agent-dispatch` drives governance config, task lifecycle, agent dispatch (success + failure), and bridge readiness against a running dashboard; `verify-dashboard-browser.mjs` now covers the `agentos` and `integrations` pages (previously unchecked) and asserts the governance tab, bridge panel, task controls, and executor selector actually render.

### Fixed
- Feishu setup was a dead end: the panel only printed `lark-cli config init --new --lang zh` for the user to copy, and that command is **refused outright** in any environment with `HERMES_HOME`/`OPENCLAW_HOME` set (the normal case here). The panel now runs `lark-cli config init --new --force-init` in the background, extracts the real verification URL from its output, and renders it as a clickable "Open authorization page" button with live job status — matching lark-cli's documented agent guidance ("run it in the background and retrieve the verification URL from its output").
- Feishu auth flow is now two-step and real: `auth login --recommend --no-wait --json` returns an actionable URL plus device code, and a new "I have authorized" button runs `auth login --device-code <code>` to finish — instead of the old "go run config init first" wall.
- Windows spawn ENOENT: npm-installed CLIs (`lark-cli`, `claude`, `codex`, …) are `.cmd` shims, so spawning the extensionless resolved path failed with ENOENT. Added `buildSpawnInvocation()` in `src/core/ExternalCommand.ts` (resolve → shim → `cmd.exe /d /c call` wrapper) and applied it to all four spawn sites: agent dispatch, Feishu event consumption, Feishu config jobs, and the panel's `scale setup` runner. Without this, agent dispatch could never work on Windows even with valid CLI auth.
- Removed server-side English strings that leaked into the Chinese UI (Feishu next-action hints).
- Bridge conversation quality (cc-connect parity): inbound messages must start with the session's command prefix (`/scale` by default) — group small talk no longer triggers a full agent run; replies route to the exact originating chat via message-id→chat-id mapping instead of "most recent chat"; long replies chunk at newline boundaries with 【n/m】 markers instead of truncating at 2000 chars; and same-session agent-cli runs stay continuous (`claude --continue`, `codex exec resume --last`, `gemini --checkpoint` on second and later messages).

---

## 0.55.3 - 2026-07-03

### Dashboard Closure
- Split the Integration workbench into core Agent OS closure, remote channels, and optional upgrades so customers can distinguish local readiness from external Feishu/Bridge setup.
- Replace raw Feishu/Lark authorization JSON with concise reason, hint, and upgrade-command feedback.
- Improve desktop and mobile Integration layout with a clear current blocker, grouped next actions, and responsive closure score cards.

### Verification
- Rebuild the dashboard after the version bump, run dashboard API regression tests, and validate the updated Integration page against `E:\project\qwen-project\blog` with Playwright screenshots and `scale smoke`.

---

## 0.55.2 - 2026-07-02

### Customer Validation
- Add dashboard auto-port fallback for resident `scale open` / `scale smoke` flows so a blocked default port no longer traps customers in a restart loop.
- Wait briefly for the dashboard service to publish its resolved runtime port before rendering CLI URLs and next actions.

### Verification
- Add regression coverage for open/smoke reports after the service falls back from the requested port to a real available port.

---

## 0.55.1 - 2026-07-02

### Customer Validation
- Fix `scale install` next steps so fresh projects are guided to `scale open`, `scale smoke`, and a localized `scale define` command instead of lower-level doctor/status commands.
- Preserve non-default dashboard host/port values in `scale open` and `scale smoke` next actions, including `--no-dashboard` smoke reports, so customers are not sent back to the default port after a fallback.

### Verification
- Add regression coverage for localized install next steps and non-default dashboard port hints discovered while testing `E:\project\qwen-project\blog`.

---

## 0.55.0 - 2026-07-02

### Customer Experience
- Add `scale open` as the customer-facing Agent OS dashboard entry that starts the resident control plane and opens Agent Control without exposing daemon internals.
- Add `scale smoke` to verify project initialization, dashboard health, and the Agent Control send/claim/complete/reply/summary loop with a persisted `.scale/artifacts/smoke/` report.
- Simplify first-run documentation around `scale install`, `scale open`, and `scale smoke` so customers can validate a project without learning low-level daemon or preflight commands first.

### Installer and Templates
- Improve guided installation with language-aware onboarding, standardized choices, progress rendering, clearer exceptions, and multi-agent install options.
- Expand governance template packs for enterprise admin, Spring/Vue admin, microservice platforms, Python services, desktop apps, and Agent OS workbench scenarios.

### Verification
- Add regression coverage for the `scale open` URL/browser flow and `scale smoke` local Agent Control message-loop acceptance.
- Validate the built CLI smoke/open commands against a temporary real project and keep `--no-dashboard` / `--no-browser` behavior stable.

---

## 0.54.4 - 2026-06-30

### Installer
- Treat built-in `hrain` as a local memory provider during setup verification instead of probing it as an external skill, so published `scale install --pack memory-knowledge --memory-provider hrain --memory-mode local-only` can pass customer project validation without requiring an `hrain/SKILL.md`.

### Verification
- Add setup verification regression coverage for the built-in `hrain` customer install path discovered in `E:\project\qwen-project\blog`.

---

## 0.54.3 - 2026-06-30

### Local Memory
- Make `hrain` the default local-only memory provider path for install, setup, doctor, quickstart, and profile guidance so first-run memory does not depend on OpenAI or any external embedding service.
- Keep `gbrain` as an optional graph memory provider while preserving local-only routing and provider recall fallback behavior.

### Gate Reliability
- Record Bash verification commands as runtime evidence and emit `verification.recorded` events so `scale gate before-stop` can recognize real lint, test, build, preflight, and verify runs instead of looping on missing validation signals.
- Make hook session resolution more tolerant of missing adapter session ids while preserving evidence ordering after edits.

### Real Project Validation
- Validate the published-style preflight path against `E:\project\qwen-project\blog`, including build fixes for localized links and Markdown rendering without `dangerouslySetInnerHTML`.

---

## 0.54.2 - 2026-06-30

### Installer
- Add the customer-first `scale install` command so end users can install the workflow from inside a project with one guided entry instead of stitching together `init`, `setup`, and verification commands.
- Standardize interactive prompts, numbered selections, install progress, warning/error summaries, and JSON output for install/setup flows.
- Keep the `core` install path dependency-light by making an explicit empty dependency pack mean no optional third-party install planning.

### Agent OS
- Preserve the Agent OS kernel commands, capability registry, governed shell, bridge registry, delegation records, Cortex promotion flow, and dashboard workbench on top of the latest Agent Control and dashboard service baseline.
- Document the Agent OS runtime and CLI surface alongside Dashboard/Agent Control commands.

### Verification
- Add installer and setup wizard regression coverage, published-package style CLI install smoke coverage, and compatibility fixes for dashboard bootstrap preloading.

---

## 0.54.1 - 2026-06-26

### Loop Automation
- Add a first-class loop registry and `scale loop` CLI for listing event-driven workflow loops, running dry-run loop evidence, and inspecting summary cards.
- Cover permission, context-summary, long-task, and daily-brief loop templates with evidence output suitable for Hook-driven workflows.

### Feishu Integration
- Wire loop notification actions to the Feishu message-channel provider by generating guarded `lark-cli im +messages-send --dry-run` command plans.
- Add `--feishu-chat-id`, `--feishu-user-id`, and `--message` options for dry-run notification planning without sending live messages.
- Document Feishu CLI setup, memory-oriented third-party defaults, and the safe confirmation boundary for live message delivery.

### Verification
- Add CLI regression coverage for loop listing, loop dry-runs, Feishu command-plan generation, target warnings, and summary-card inspection.

---

## 0.53.0 - 2026-06-25

### Skill Ecosystem
- Bundle the `storage-analyzer` workflow skill under `.scale/skills/storage-analyzer` with disk-usage scan scripts, a guarded cleanup report, and explicit routing/doctor coverage for storage-cleanup requests.
- Keep the packaged skill surface clean by excluding Python bytecode caches from release artifacts.

### Security Hardening
- Stop embedding user-controlled file paths into inline `python -c` document-processing commands; `pdf_extract`, `pdf_merge`, `xlsx_analyze`, `docx_to_markdown`, and `pptx_to_markdown` now pass user input as literal argv entries.
- Sanitize workflow artifact IDs before building `.scale/state` file paths so plan and TDD evidence writes cannot escape the state directory even when CLI task IDs contain traversal tokens.
- Enforce project-root boundaries for memory-learning settlement so attacker-controlled `scaleDir` values cannot redirect candidate writes outside the repository.

### Verification
- Add regression coverage for installed-skill argv handling, workflow artifact path confinement, memory-learning scale-root validation, and storage-analyzer skill routing/doctor integration.

---

## 0.52.0 - 2026-06-25

### Runtime Baseline
- Raise the supported Node.js runtime and CI baseline to Node 22, with source CI matrix coverage for Node 22 and Node 24.
- Update bootstrap, environment doctor, generated GitHub Actions preflight templates, and user-facing docs so runtime guidance consistently points to Node.js 22+.

### Workflow Governance
- Harden ship disclosure so release reports include SQL/data/config/docs/resource impact, architecture compliance, runtime/dashboard evidence, and rollback notes.
- Require standards and architecture evidence for M/L/CRITICAL task artifacts, including fact-source and unsupported-claim sections to reduce hallucinated delivery claims.

### CI and Release
- Add JSON summary output to the coverage command and make CI coverage/performance scripts run as CommonJS under Node 22.
- Add publish prerequisite validation for `NPM_TOKEN`, keep publish verification focused on package health, and make CLI timeout/tool-doctor tests more deterministic.

### Reliability
- Make `scale gate before-stop` hook-safe by default and require `--enforce` for the full gateway path, preventing Claude Code Stop hooks from initializing the artifact engine.
- Run `scale meta-governance` without bootstrapping the full SQLite-backed engine and add doctor warnings for legacy before-stop hook commands.
- Add package smoke coverage for required `dist/cli/*` command modules, npm pack contents, and hook-sensitive CLI commands.
- Degrade `scale status` and environment doctor output gracefully when native `better-sqlite3` bindings are unavailable on unsupported Node/toolchain combinations.

---

## 0.51.0 - 2026-06-24

### Skill Ecosystem
- Add catalog, routing, tool policy, bootstrap, radar, repository, and documentation support for `impeccable`, `taste-skill`, `liteparse`, `d2-diagram`, and `opensquilla`.
- Make `impeccable` the required UI design gate and keep `taste-skill` as the recommended UI design-direction skill.
- Add `documentParsing`, `diagramming`, and `orchestration` skill domains with explicit verification expectations.

### CI and Quality Gates
- Parallelize source CI into fan-out jobs, add PR coverage threshold enforcement, and add Dependabot coverage for npm and GitHub Actions.
- Harden QA, publish, scale-gate, and performance-baseline workflows so missing deployment URLs, stale action versions, and regressions fail or warn explicitly.
- Give Cortex CLI integration tests an explicit timeout budget for multi-process CLI scenarios.

---

## 0.50.11 - 2026-06-23

### CI and Release
- Add Source CI lint and high-severity production dependency audit gates.
- Make published-package gates prefer the package version declared in `package.json` before falling back to `@latest`.
- Harden performance baseline dispatch inputs and push the generated baseline update to an explicit `origin HEAD:master` ref.
- Keep npm publish provenance and release-note generation behavior aligned with the current GitHub Actions and GitHub CLI capabilities.

---

## 0.50.10 - 2026-06-18

### Workflow Governance
- Move repo-local reusable workflow skills under `.scale/skills/` and keep legacy `skills/` as fallback-only.
- Add a blocking learning-health gate for skill source policy, memory evidence wiring, verification-chain coverage, package surface checks, and learning artifact templates.
- Wire learning-health into release checks, GitHub source and publish gates, generated verification profiles, and setup smoke expectations.
- Package `.scale/skills/manifest.json` and `scripts/workflow/learning-health.mjs` so installed projects keep the same governance surface.

---

## 0.50.9 - 2026-06-18

### CI and Workflow
- Add a blocking docs-health gate for maintained docs, workflow JSON duplicate keys, documentation coupling, root-level runtime artifacts, changed-file size limits, and internal Markdown links.
- Wire docs-health into G8, G17, local verification profiles, release checks, GitHub source CI, published-package gate checks, and tag-based publish workflows.
- Make artifact governance block by default and package the docs-health scripts in the npm tarball.

---

## 0.50.8 - 2026-06-16

### Agent Ecosystem
- Add ACP-first collaboration planning for common agent platforms so Codex, Claude Code, Gemini CLI, Cursor, Aider, OpenCode, and related tools can be coordinated with clear handoffs and review gates.
- Add an external agent role catalog plan for Agency Agents Chinese Edition, keeping the 215-role catalog reference-only by default with explicit conversion and installation gates.

### Product Scaffolding
- Add reusable product module templates for registration/login, license-card systems, and user/RBAC management with RuoYi-Plus-style extension points and custom template manifests.
- Add project blueprints for architecture standards, language standards, product design, technical implementation, common solution plans, and verification gates.
- Add existing-project onboarding for mature or legacy projects, generating codebase maps, project plans, module boundaries, risk registers, and development guides.

### Code Intelligence
- Make ProjectAnatomy respect the global max-files scan limit across nested directories so old-project codebase maps stay bounded.

---

## 0.50.7 - 2026-06-15

### Code Intelligence
- Add GitNexus as an optional code intelligence provider with project index detection, install/init guidance, tool doctor visibility, and include-only bootstrap review.
- Keep GitNexus non-default because its npm package is PolyForm-Noncommercial-1.0.0 and may run native grammar build scripts.
- Ignore generated `.gitnexus/` indexes so local code maps do not enter commits.

---

## 0.50.6 - 2026-06-15

### CI and Workflow
- Make workflow shell gates portable across Linux and stock macOS by removing Bash 4-only and GNU `find -printf` assumptions.
- Add macOS CI coverage for source and published-package gate workflows.
- Harden workflow preflight against LF line-ending regressions and dry-run success returning a failed exit code.

---

## 0.50.5 - 2026-06-15

### Tests
- Make the TaskScoreEngine test fixture self-contained so CI runners without local gbrain or CodeGraph installations still validate deterministic scoring behavior.

---

## 0.50.4 - 2026-06-15

### Setup and Ecosystem
- Enforce gbrain-only memory routing across setup, init guidance, doctor output, skill recommendations, workflow effectiveness, and AI OS status.
- Make setup verification fail closed when governed capabilities such as gbrain, CodeGraph, Graphify, or RTK are missing or uninitialized instead of silently falling back.
- Extend the setup smoke to exercise a fresh-project path from `scale init` through setup apply, setup verify, isolated gbrain initialization, CodeGraph indexing, and Graphify artifact generation.

### Documentation
- Update README, quickstart, Memory Fabric, third-party skill, and upgrade-management guidance so users follow the governed `scale setup ... --memory-provider gbrain ...` path.
- Remove current documentation references to legacy memory providers and old install-entry wording.

---

## 0.50.3 - 2026-06-14

### Dashboard
- Add resilient Vue dashboard bootstrap data so Prompt Studio, documents, knowledge, and status panels can show repo data even when one API source fails or the browser lacks standard fetch transport.
- Add safe dashboard Agent Plan generation and read-only JSON preview for AI OS `agentCollaboration` plans without enabling arbitrary shell execution.
- Keep Prompt Studio templates, multi-agent roles, handoffs, review gates, token reserve, copy, and download actions visible from the dashboard.

### AI OS and Prompts
- Add agent-collaboration planning surfaces across CLI, runtime, Prompt Studio, and status signals.
- Expand vibe coding templates for governed multi-agent collaboration, mutual review, budget-aware long tasks, and agentic company workflows.

---

## 0.50.2 - 2026-06-14

### Dashboard
- Promote the Vue dashboard to the root dashboard URL, keep legacy `/spa` and `/vue` paths as redirects, and retire the classic dashboard fallback.
- Add dashboard surfaces for prompt templates, knowledge/document previews, memory/knowledge export affordances, and clearer realtime status messaging.

### Cortex and Memory
- Harden Cortex observation parsing and SessionStart injection around evidence discipline and gbrain-only memory recall.
- Expand memory fabric and dashboard tests for provider recall, review state transitions, and exportable data packets.

---

## 0.50.1 - 2026-06-14

### CI and Workflow
- Stabilize Cortex governance metrics tests for tag-based Linux CI by avoiding right-open time-window boundary fixtures.
- Keep the 0.50 release payload unchanged while unblocking automated tag publish.

---

## 0.50.0 - 2026-06-14

### Features
- Add Agent Loop readiness measurement to workflow effectiveness and AI OS status, covering tool execution, recovery, guardrails, budgets, delegation, and termination evidence.
- Add ecosystem/readiness and deployment evidence surfaces for release evaluation, including append-only deployment ledgers.
- Add governed dashboard support for multi-project launch, auto-port probing, document previews, knowledge browsing, provider recall, token/cost visibility, and artifact/prototype discovery.
- Add dashboard knowledge review actions for local Memory Brain nodes with strict approve/reject/stale/restore transitions and runtime evidence recording.
- Keep memory provider strategy gbrain-only while preserving read-only recall and exportable dashboard packets.

### CI and Workflow
- Harden CI/source workflow checks and release evidence gates for workflow effectiveness, ecosystem readiness, and deployment metrics.
- Add segmented Vitest runner support for long-running test suites and release gates.
- Expand workflow tests for Agent Loop readiness, ecosystem readiness, deployment ledgers, dashboard APIs, memory providers, and Cortex candidate review flows.

### Documentation
- Update AI engineering OS positioning, memory fabric, Cortex, governance dashboard, CLI reference, workflow templates, and metrics documentation for the new measured signals.

---

## 0.49.0 - 2026-06-12

### Features
- Add the P0 spec six-element contract with draft/confirm lifecycle and verification-surface coverage.
- Enforce P0+ boundary and constraint checks under `ci`, `full`, and `strict` verification profiles while keeping default/auto advisory behavior.
- Add advisory LLM-as-Judge spec review and fresh-context verifier support.
- Add AST confirmation for code-smell guardrail pre-filters and align unsafe-exec confirmation behavior.
- Add the G23 Test Integrity gate and update gate performance evidence.
- Harden Cortex instincts with validation, scope/project-aware deduplication, audit history, restore commands, and evidence-discipline injection.
- Add workflow eval benchmark publishing and coarse verify progress events.

### CI and Documentation
- Add source CI for typecheck, build, tests, and advisory quality-gate evidence.
- Fix the SCALE gate workflow to install source dependencies before preflight and avoid running preflight twice.
- Add workflow template guide, E2E example, and expanded development workflow documentation.

### Fixes
- Keep evidence-discipline Cortex injection active in minimal SessionStart output.
- Update the Hono dependency lockfile to clear production npm audit advisories.

---

## 0.48.0 - 2026-06-05

### CLI Monolith Split & Community Skills

#### CLI Architecture Refactoring
- Split `src/api/cli.ts` from 6946 lines to 1660 lines (76% reduction)
- Extracted 16 command modules to `src/cli/`:
  - `engineBootstrap.ts` — engine singleton, shared helpers
  - `sessionCommands.ts` — session start/end
  - `gateInlineCommands.ts` — pre-tool/post-tool/before-stop hooks
  - `metaGovernanceCommands.ts` — G9-G15 meta governance gates
  - `artifactCrudCommands.ts` — create/list/show/suggest/createPRD
  - `transitionCommands.ts` — transition/verifyTask/role
  - `diagnoseHuntCommands.ts` — diagnose/hunt proactive scans
  - `dependencyTddCommands.ts` — dependency audit/TDD/stats/metrics
  - `contextCommands.ts` — context build/status/inject/glossary/budget
  - `codegraphCommands.ts` — code intelligence status/init/query/impact
  - `evalCommands.ts` — eval init/run/report/compare/replay
  - `evolveDoctorCommands.ts` — evolution cycle and doctor diagnostics
  - `workflowEvidenceCommands.ts` — workflow presets and evidence
  - `initConfigCommands.ts` — init/bootstrap/setup/config
  - `upgradeAssetsCommands.ts` — upgrade/assets/standards/artifact
  - `runtimeSkillCommands.ts` — runtime/memory/outOfScope/skill/token
  - `toolAgentCommands.ts` — tool/agent/team orchestration

#### Community Skills Integration
- Integrated 4 community skills into ExternalSkills registry:
  - `qiushi-skill` — materialist dialectics methodology (3.2k stars)
  - `pua` — high-agency persistent problem-solving (17.9k stars)
  - `nuwa-skill` — cognitive framework distillation (22.6k stars)
  - `agency-agents-zh` — 215 expert agent roles, 50 China-market (13.8k stars)

#### Phase 1 — Credibility Foundation
- ESLint: enable real TypeScript lint rules (1748 warnings, 0 errors)
- G0-verify.sh: structural integrity check (package.json, tsconfig, cli.ts)
- Version drift prevention test added

#### Community & Documentation
- Added QQ group (628043364) and email (2496155694@qq.com) to README and COMMUNITY.md
- Added Feishu group, WeChat ID, and WeChat public account QR codes
- Updated English README badges and version references

---

## 0.47.0 - 2026-06-04

### Improvement Roadmap: 8 Items Implemented

#### P0-1: Fast-lane Mode
- Added `PREFLIGHT_FAST_LANE_GATES` constant (G0, G3, G4, G5) for S-level task acceleration
- Extended `preflightGateStages()` with `'fast-lane'` profile support
- Shell runner (`scripts/gates/all.sh`) now accepts `--fast-lane` flag
- Per-gate timing added to gate runner output

#### P0-2: Upgrade Automation
- `createUpgradeRecommendReport()`: risk scoring (low=1, medium=3, high=5, blocker=+5), recommendation types (safe-to-apply / review-first / blocked)
- `createGitBackup()`: auto-stash, backup branch creation, restore
- `upgrade recommend` CLI command with `--auto-apply` flag
- `upgrade apply --auto-backup` for git-based rollback safety
- Full troubleshooting guide: `docs/guides/UPGRADE_AUTOMATION.md`

#### P1-5: Learning Path & Onboard Wizard
- Onboard wizard: 4 questions (experience, project-stage, team-size, priority) → profile recommendation with confidence scoring
- Profiles: minimal, standard, advanced, china-local
- `scale onboard` CLI command (interactive + `--json` mode)
- Learning path: 5 levels (Explorer → User → Configurator → Governor → Contributor)
- Guide: `docs/guides/LEARNING_PATH.md`

#### P1-7: Performance Baseline
- Measurement script: `scripts/performance/measure-gates.sh` (multi-run CSV)
- Baseline doc: `docs/PERFORMANCE_BASELINE.md` (G3=281ms, G4=1755ms, G5=467550ms)
- CI workflow: `.github/workflows/performance-baseline.yml` (weekly + manual)

#### P2-8: Multi-Agent Coordination (G13) Enforcement
- G13 now reads `.scale/coordinator/state.json` for real coordination evidence
- Checks activeSessions, overlaps, open conflicts → blocks on open conflicts
- Shell script: `scripts/gates/G13-verify.sh` (agent config, coordinator state, events)

#### P3-10: Token Budget (G21) Enforcement
- G21 ContextBudgetGate now adds `blockers[]` when tokens exceed budget
- Gate `passed` field is now dynamic (based on blockers length)
- Shell script: `scripts/gates/G21-verify.sh` exits non-zero on over-budget

#### P3-11: Session Health (G22) Fine-grained Signals
- G22 SessionHealthGate added Check 4 (.scale directory size via `du -sk`, warn >100MB)
- G22 SessionHealthGate added Check 5 (disk space via `df -k`, warn <1GB)
- Shell script: `scripts/gates/G22-verify.sh` with matching checks

#### P3-12: Documentation Link Hygiene (G17) Enforcement
- G17 DocumentationHygieneGate broken links now added to `blockers[]` (was advisory)
- Gate marked `blocking: true` in catalog
- Shell script: `scripts/gates/G17-verify.sh` exits non-zero on broken links

---

## 0.46.0 - 2026-06-03

### Tracker Adapters, SPA Components, VSCode Extension & Eval Benchmarks

#### Tracker Adapters

- Added `LinearTrackerAdapter` — full Linear GraphQL API integration (fetchCandidates, updateState, addComment, getIssue)
- Added `JiraTrackerAdapter` — full Jira REST API v3 integration with transition-based state management
- Wired both adapters into `OrchestratorDaemon.createTracker()` (env vars: `LINEAR_API_KEY`, `JIRA_API_TOKEN`, `JIRA_BASE_URL`)
- Added 18 unit tests for Mock/Linear/Jira tracker adapters

#### SPA Components

- Added 6 reusable dashboard components: `MetricCard`, `Panel`, `StatusBadge`, `DataTable`, `EventStream`, `LoadingState`
- Added component CSS (badges, data tables, loading spinners, empty states, event stream)
- Integrated component scripts into `index.html`

#### VSCode Extension

- Added `vscode-extension/` — full VS Code extension scaffold
- 7 commands: status, verify, context, dashboard, eval run, shield status, cortex evolve
- 3 Tree Views: Artifacts, Gates, Events
- Configuration: projectDir, dashboardPort, autoVerify

#### Eval Benchmarks

- Expanded `workflow-baseline` suite from 1 to 20 cases
- 10 bugfix, 5 feature, 3 refactor, 1 security, 1 smoke
- Covers: null safety, regex escape, JSON parse, event leak, path traversal, async timeout, concurrent write, empty array, UTF-8 BOM, API endpoint, CLI flag, webhook config, filter query, diff view, module extraction, complexity reduction, type consolidation, secret detection

#### Stub Code Elimination

- `PhasePromptRegistry.loadCustom()` — implemented `.scale/prompts/*.md` and `~/.claude/prompts/*.md` custom prompt loading
- `PhasePromptRegistry.exportPrompt()` — implemented file write
- `EvolutionEngine.HookGenerator` — implemented pattern-specific shell checks (secret detection, dangerous commands, error handling, verification requirements)
- `WorkflowOrchestrator.simulateExecution()` — implemented OpenAI-compatible LLM API call with fallback

#### Test Coverage

- Added `tests/guardrails/reviewEnforcer.test.ts` — 15 tests for ReviewEnforcer (enforce, rollback, iteration limit)
- Added `tests/guardrails/roles.test.ts` — 11 tests for 6 role definitions
- Added `tests/guardrails/detectorsExtended.test.ts` — 7 tests for BlameShiftDetector, IdleToolDetector
- Added `tests/hooks/hookDeployer.test.ts` — 19 tests for HookDeployer (validate, deploy, rollback, events)
- Total: 70 new tests, 1599 tests passing

## 0.45.0 - 2026-06-03

### Optimization Plan Completion & Memory Provider Integration

#### 5-Phase Optimization Plan

- **Phase 1 - Release Hygiene**: Version sync (v0.45.0), npm package slim (no images)
- **Phase 2 - CLI Refactor + Gates**: CLI split into `src/cli/` modules, gates G16-G22 implemented
- **Phase 3 - Documentation**: CLI reference (`docs/reference/cli.md`), architecture diagrams (`docs/architecture/README.md`), README updated
- **Phase 4 - E2E Verification**: Shield status (inject/verify), Orchestrator status --json, Cortex verify
- **Phase 5 - Version Migration**: Migration guide (`docs/migration/v0.38-to-v0.44.md`), governance.lock.json compatibleVersions

#### 3-Layer Memory Architecture

- Added `MemoryNodeLayer` type: `L1-trace` → `L2-policy` → `L3-world-model` → `crystallized`
- Added `refine()` method for knowledge extraction across layers
- SQLite schema migration from v1 to v2 with `layer` column
- Updated `query()` and `list()` to support `layer` filter parameter
- Updated `dream()` to include `byLayer` statistics

#### Memory Provider Integration

- Added MemOS (memtensor/MemOS) as memory provider
- Updated default provider order: `gbrain → memos → agentmemory → scale-local`
- Added `contextSavings` to `MemoryProviderRecallReport` for token savings estimation
- Added `estimateTokens()` helper for context size calculation

#### Code Intelligence

- Added code-review-graph (tirth8205/code-review-graph) as code intelligence provider
- Registered MCP tools as Skills: `code-change-detection`, `code-review-context`
- Added keyword matching in `recommendSkillWorkflow()` for review tasks

#### Hooks & Automation

- Added SessionStart hook with `scale cortex inject --minimal` and fallback
- Added CRG incremental update hook (PostToolUse) for automatic graph rebuild on file save

#### Documentation

- Added `docs/reference/cli.md` — complete CLI reference
- Added `docs/architecture/README.md` — 12 Mermaid diagrams (system overview, core engines, intelligence layer, workflow pipeline, data flow, storage architecture, integration points)
- Added `docs/migration/v0.38-to-v0.44.md` — migration guide covering breaking changes and new features
- Updated `docs/EXTERNAL_REFERENCES.md` with MemOS and code-review-graph entries
- Updated `README.md` badge versions to 0.45.0

#### Test & Quality

- Fixed memory provider order in 6 test files
- Added missing external references documentation
- All 167 test files / 1599 tests passing

## 0.44.0 - 2026-06-02

### Dashboard SPA & Code Topology

#### Dashboard SPA Frontend

- Added SPA frontend with 6 pages: overview, costs, documents, monitoring, topology, workflow.
- Added i18n support (English/Chinese).
- Replaced static dashboard server with Hono-based API backend.
- Added `@hono/node-server` and `echarts` dependencies.
- Added E2E verification scripts (`verify-dashboard.mjs`, `verify-dashboard-browser.mjs`).

#### Code Topology Visualization

- Added code topology visualization system (P1-P5).
- Added graphify `nodes[]/links[]` format support in topology dump.
- Fixed graphify manifest fallback in provider status check.

#### CI/CD

- Added GitHub Release creation to publish workflow.

## 0.43.0 - 2026-05-27

### Governance Hardening & Migration Readiness

#### Enhanced Gate System (G16-G22)

- Added 7 new enhanced gates: G16 (lock sync), G17 (architecture), G18 (performance), G19 (error handling), G20 (documentation), G21 (test coverage), G22 (dependency hygiene).
- Added `EnhancedGates.ts` with `GateActivation` modes (default/profile/optional/policy).
- Extended `GateCatalog` with `GateFamily` classification (core/meta/extension).
- Added `scripts/gates/G16-verify.sh` through `G22-verify.sh`.
- Updated `scripts/gates/all.sh` to include enhanced gate tier.

#### Migration & Deprecation

- Added `docs/guides/MIGRATION.md` — breaking changes and migration paths from v0.26.0 through v0.42.0.
- Added `DeprecationWarning` interface and `DEPRECATION_REGISTRY` in UpgradeManager with 4 deprecation entries.
- `scale upgrade plan` now shows deprecation warnings when upgrading from old versions.
- Updated CHANGELOG with breaking change notes for v0.42.0.

#### Governance Lock Sync

- Recalculated all 27 managed file SHA-256 hashes (was stale since v0.26.0).
- `scaleVersion` in `.scale/governance.lock.json` now matches installed package version.

#### Cortex Pipeline

- Added `scale cortex verify` command with 6 health checks (instinct store, observation data, pipeline connectivity, injection readiness, metrics computability, reflexion engine).
- Supports `--json` output for CI integration.

#### Test Coverage

- Added Shield tests: 50 tests (protectedPaths 41, shieldE2E 9).
- Added Cortex tests: 21 tests (instinct extractor, store, session injector).
- Added Orchestrator tests: 26 tests (policy loader, tracker adapter, workspace manager, reconciliation loop).
- Full suite: 164 files, 1572 tests, all passing.

#### Documentation

- Updated `docs/workflow/README.md` gate table: G0-G22 with three tiers (core/meta/enhanced).
- Updated `docs/guides/DEVELOPMENT_WORKFLOW.md` verification section with full 23-gate listing.
- Updated `docs/workflow/GATES_AND_SCORE.md` with enhanced gates section.
- Trimmed npm package docs from 18 to 4 files (deep reference readable from GitHub).

---

## 0.42.0 - 2026-05-25

### SCALE 2.0 — Three-Engine Architecture

This release introduces the SCALE 2.0 three-engine architecture, synthesizing patterns from three frontier projects into a unified governance runtime.

#### Breaking Changes

- **CLI restructuring**: `scale` CLI restructured to nested subcommand tree (66+ commands). `scale context inject` → `scale cortex inject`, `scale doctor` → `scale verify`.
- **Gate expansion**: G0-G8 (9 gates) → G0-G22 (23 gates). Existing gate configs remain compatible.
- **Hook protocol**: Exit-code protocol standardized: 0=allow, 2=block. Hooks using exit 1 for blocking should migrate to exit 2.
- **Source layout**: `src/` reorganized into `src/shield/`, `src/orchestrator/`, `src/cortex/`. Internal import paths changed.
- **Deprecations**: See `docs/guides/MIGRATION.md` for full deprecation timeline and migration steps.

> **Migration guide**: `docs/guides/MIGRATION.md`

#### Scale Shield — Hook-Based Deterministic Interception

- Added `PolicyCompiler` — YAML policy (`.scale/policy.yaml`) → executable hook scripts injected into Claude/Codex/Cursor settings.
- Added `ShieldProtocol` — exit-code protocol (exit 0=allow, exit 2=block) with stdin/stdout JSON for structured decisions.
- Added `ProtectedPaths` — 12 protected path rules guarding `.scale/`, `.hook-state/`, `.env`, credentials, and key files plus 40+ dangerous command blocklist (destructive, data-loss, security, governance-bypass categories).
- Added cross-hook state sharing via `.hook-state/` directory — `PreToolUse` writes, `PostToolUse` reads.
- Added CLI: `scale shield compile|status|test` with 18 test-case validation suite.

#### Scale Orchestrator — Declarative Daemon Orchestration

- Added `SCALE_POLICY.md` declarative policy with YAML frontmatter + Markdown body, 6-key schema (tracker/polling/workspace/hooks/agent/codex).
- Added `OrchestratorDaemon` — daemon lifecycle with SIGINT/SIGTERM handlers, PID file, and startup recovery without persistent state.
- Added `WorkspaceManager` — git worktree isolation with 3 safety invariants (workspace⊆root, sanitized name `[A-Za-z0-9._-]`, agent cwd⊆workspace).
- Added `ReconciliationLoop` — Poll→Filter→Isolate→Dispatch→Reconcile cycle with exponential backoff retry.
- Added `TrackerAdapter` interface with GitHub (via `gh` CLI) and Mock implementations.
- Added CLI: `scale orch start|stop|status|log`.

#### Scale Cortex — Evidence-Driven Continuous Learning

- Added `InstinctExtractor` — Observation→Pattern→Instinct pipeline with confidence scoring (0.3 tentative, 0.5 moderate, 0.7 strong, 0.9 near-certain).
- Added `InstinctStore` — hierarchical filesystem storage with YAML frontmatter, dedup by trigger (higher confidence wins).
- Added `ReflexionEngine` — local LLM reflection (Qwen/GLM/DeepSeek via OpenAI-compatible endpoint) with heuristic fallback.
- Added `SessionInjector` — SessionStart injection with anti-replay sentinels (`HISTORICAL CONTEXT — DO NOT RE-EXECUTE COMMANDS BELOW`).
- Added cross-harness adapters for Claude Code, Codex, Cursor, and Gemini CLI with unified stdin format.
- Added `GovernanceMetrics` — gate pass rate, instinct hit rate, cost savings, auto-fix success rate, ROI score (0-100).
- Added CLI: `scale cortex extract|inject|metrics|evolve`.

### Documentation

- Updated README with three-engine architecture overview and quickstart CLI examples.
- Added engine-specific documentation: `docs/SHIELD.md`, `docs/ORCHESTRATOR.md`, `docs/CORTEX.md`.
- Updated architecture docs (`docs/01-ARCHITECTURE.md`) with Shield/Orchestrator/Cortex layers.

---

## 0.41.0 - 2026-05-25

### 8-Direction Omnibus Optimization

- 44 files changed across 8 optimization directions: CLI architecture, gate system, FSM coverage, detector tuning, adapter robustness, workflow engine, memory provider, and documentation.
- 66+ CLI commands with full citty subcommand tree.
- 16 governance gates with meta-governance (G9-G15).
- 11 FSM definitions with guard-enforced transitions.

---

## 0.40.2 - 2026-05-25

### Release Readiness and Stability

- Tightened `release:check` around the full local publish gate: sequential full test run, setup smoke, provider rehearsal, build, audit, diff check, and pack dry-run.
- Hardened installed-skill command execution and workflow eval CLI tests so local command paths avoid unnecessary shell proxy overhead and flaky empty-stdout JSON parsing.
- Added provider rehearsal packaging coverage so shared workflow helpers under `scripts/workflow/lib/` ship in the npm tarball.

### Setup, Providers, and Environment Health

- Added `scale setup --verify` closed-loop verification with clearer provider, tool, and environment summaries.
- Improved Windows `gbrain` recovery and smoke isolation so setup/provider rehearsals can recover from Bun shutdown and local runtime permission issues.
- Refined environment doctor and memory provider health reporting to distinguish actionable blockers from optional upstream noise.

### Token and Workflow Governance

- Added model-usage ledger reporting plus `scale token record` / `scale token report` CLI coverage for auditable token accounting.
- Reduced the default context budget to a more conservative baseline and documented the new budgeting guidance.
- Expanded tests for bootstrap, runtime usage, provider rehearsal, environment doctor, and workflow stability paths.

---

## 0.40.1 - 2026-05-24

### Setup and Upgrade Experience

- Added a Chinese-first interactive `scale setup` flow for choosing dependency packs, memory provider routing, and selected third-party installs.
- Added real managed installers for `awesome-design-md` and `ui-ux-pro-max`, syncing upstream sources into `~/.scale/vendor` and writing local skill adapters under `~/.agents/skills`.
- Added a default `scale upgrade` wizard that generates an upgrade plan and keeps `check/plan/apply/rollback` available for CI and advanced workflows.

### Documentation and Validation

- Reworked quickstart and workflow-upgrade docs around setup/upgrade wizards instead of command-only flows.
- Unified skill doctor, tool registry, and third-party skill docs on the governed `scale setup --pack ui --include ... --apply` installation path.
- Added tests and smoke coverage for interactive setup, real UI skill installation, and the default upgrade wizard.

---

## 0.40.0 - 2026-05-24

### AI OS Runtime

- Added the MapleOS HTTP bridge surface for external AI OS integration.
- Hardened gbrain as the default memory provider with recall-ready degraded health handling, Windows CLI resolution, timeout-after-output parsing, and provider status coverage.
- Isolated AI OS CLI tests from real external memory providers by using test-scoped provider configuration.

### Knowledge Graph

- Switched graphify provider rehearsal to the no-model Python AST path (`graphify update --no-cluster`) by default.
- Added graph cleanup before graphify rehearsals so repeated runs do not accumulate duplicate generated edges.
- Documented graphify/codegraph behavior and generated-artifact boundaries for real-project knowledge graph use.

### Verification

- Added memory provider tests for gbrain health routing, unavailable brain handling, provider status, and timeout-tolerant recall parsing.
- Expanded provider rehearsal documentation and quickstart guidance for gbrain and graphify workflows.

---

## 0.39.0 - 2026-05-24

### Prompt Optimization

- Added deterministic `scale prompt optimize` to rewrite raw coding requests into structured execution prompts without a model call.
- `scale define` now optimizes user requirements before ambiguity scoring and spec creation, with `promptOptimization` included in JSON output.
- Added prompt optimization docs and tests covering Chinese/English output, vague request diagnostics, and DEFINE integration.

### Gate Catalog and Task Scoring

- Added `scale gates status --json` for machine-readable gate catalog, meta-governance, and extension-gate visibility.
- Added `scale score task --changed --json` for deterministic task quality, evidence, architecture, context, efficiency, and risk scoring.
- Scoped engineering standards checks to Git-changed files when a project is inside a Git worktree, while preserving full-scan behavior for non-Git projects.

---

## 0.38.0 - 2026-05-23

### Governed Bootstrap and Routing

- Added governed dependency bootstrap packs for `ui`, `external-cli`, `memory`, and `knowledge`, including apply mode, post-check summaries, and rollback hints.
- UI routing now defaults to `awesome-design-md` for brand and visual language plus `ui-ux-pro-max` for UX/accessibility review, with `frontend-design` kept as a recommended companion skill.

### RTK, Memory, and Knowledge Integration

- Added RTK-backed command wrapping and tool governance so CLI capability checks and orchestrated shell runs can use RTK consistently.
- Added external-first memory provider routing with `gbrain` as the default provider, plus governed provider switching and status reporting.
- Added `GraphifyKnowledgeBase`, code intelligence provider metadata for `colbymchenry/codegraph`, and default knowledge graph configuration built around `graphify-out/graph.json`.

### Doctor and Quickstart

- `scale doctor` now reports profile-aware bootstrap guidance, governed memory and knowledge status, and correctly recognizes repository shell hooks plus nested qoder-style hook commands.
- `quickstart` knowledge detection now uses the governed tool/code-intelligence bootstrap path instead of legacy `pip show graphifyy` probing.

---

## 0.37.0 - 2026-05-22

### Commit Discipline

- Added `CommitDiscipline` — commit discipline engine that prevents agents from accumulating uncommitted changes.
- Monitors git state: staged, unstaged, and untracked file counts; minutes since last commit.
- Dual-threshold enforcement: warn (default 10 files / 30 min) and block (25 files / 60 min).
- `suggestGroups()` groups uncommitted files by module path (workflow, memory, tests, docs, deps, etc.) with conventional commit message suggestions.
- `enforceBeforeTaskSwitch()` blocks or warns when switching tasks with uncommitted work.
- `recordCommit()` tracks commit cadence per session (commits count, avg files per commit).
- Task switch violation detection: warns when leaving a task without committing.
- Configurable thresholds and enforcement behavior via `CommitDisciplineConfig`.
- Graceful degradation for non-git directories.

---

## 0.36.0 - 2026-05-22

### Task Dependency Graph

- Added `TaskDependencyGraph` — DAG-based dependency declaration with cycle detection for parallel task coordination.
- Kahn's algorithm with level tracking for topological sort — identifies parallel execution groups.
- Cycle detection via DFS with back-edge identification; cycle path reconstruction for diagnostics.
- `getBlockedTasks()` / `getReadyTasks()` for real-time execution scheduling.
- Dependency types: `blocks` (hard), `soft-dep` (advisory), `data-flow` (informational).
- Capacity guard (`maxTasks`), self-dependency rejection, duplicate edge deduplication.
- JSON serialization roundtrip for state persistence.

### Session Coordinator

- Added `SessionCoordinator` — multi-session parallel task coordination with file overlap detection and conflict resolution.
- File overlap risk assessment: critical files (package.json, tsconfig, .env) → high risk; 3+ sessions on same file → high risk; 2 sessions → medium.
- Task dependency graph integration with topological ordering and cycle detection.
- Conflict recording with resolution tracking (accept/defer/split-files/manual).
- Enforcement levels: advisory (log only), warn (flag), block (prevent activation).
- Coordination status with active sessions, file overlaps, blocked tasks, and actionable recommendations.
- State persistence to `.scale/coordinator/state.json`.

### Cross-Repo Orchestrator

- Added `CrossRepoOrchestrator` — multi-repo (MOE) git workflow coordination for polyrepo and monorepo+submodule topologies.
- Coordinated branch management: create/delete branches across multiple repositories simultaneously.
- Change tracking with inter-repo dependency (`dependsOn`): register changes per repo with file lists and commit SHAs.
- Merge planning with topological sort of repo dependencies — ensures upstream repos merge first.
- Coordinated ship pipeline: merge branches → run tests → create tags → push across all repos in dependency order.
- Repo state inspection: dirty/clean detection, branch existence, commit status per repository.
- Loads topology from `.scale/workspace.json` for repo discovery.
- State persistence to `.scale/orchestrator/state.json`.

---

## 0.35.0 - 2026-05-22

### Memory Intelligence

- Added `MemoryIntelligence` — unified memory retrieval quality engine with cross-provider scoring, conflict detection, and freshness management.
- Quality scoring with 6 signals: confidence, relevance, freshness, evidence-backed, cross-provider, no-contradiction.
- Weighted overall score: confidence 25%, relevance 25%, freshness 20%, evidence-backed 15%, no-contradiction 10%, cross-provider 5%.
- Conflict detection by title normalization — same topic with different summaries triggers conflict resolution (newest-wins or highest-confidence).
- Freshness decay: expired items (>7 days) penalized 70%, stale items (>3.5 days) penalized 30%.
- Provider breakdown statistics with per-provider count and average quality.

### Adaptive Workflow Templates

- Added `WorkflowTemplates` — composable workflow template system with profile-based selection.
- 4 built-in templates: light-docs (3 steps), standard-code (5 steps), strict-feature (6 steps), critical-security (6 steps).
- Template selection by profile, task keywords (security/crypto/auth → critical), risk factor count, and task level.
- `customizeTemplate()` for overriding steps, exit criteria, and tags.
- `formatTemplateForAgent()` produces human-readable template descriptions with required/optional markers.
- `AdaptiveWorkflowRouter` now outputs `templateId` linking to the matched workflow template.

### Governance ROI Report

- Added `GovernanceRoi` — end-to-end governance ROI metrics: token cost vs quality vs gate friction.
- Aggregates from TaskMetricsStore, ModelUsageLedger, and EvidenceStore.
- Overall score (0-100): first-pass rate 30%, gate pass rate 20%, evidence completeness 20%, gate block rate 15%, context savings 10%, fix iteration bonus 5%.
- `compareRoiReports()` computes deltas between baseline and current reports.
- `summarizeGovernanceRoi()` produces formatted markdown report.
- Integrated into `AiOsRunReport` as `governanceRoi` field.

---

## 0.34.0 - 2026-05-22

### Cross-Agent Execution Ledger

- Added `ExecutionLedger` — unified execution timeline across all agents and sessions.
- Append-only JSONL storage at `.scale/ledger/events.jsonl`.
- Supports query by agentId, sessionId, taskId, event type, and timestamp.
- `summarize()` produces agent list, session list, task count, violation count, and timeline.
- Event types: agent.started/ended, task.started/completed/blocked, tool.invoked, gate.checked, evidence.recorded, policy.violation, mcp.health-check.

### Workspace Policy Runtime Enforcement

- Added `WorkspacePolicyEngine` — runtime workspace policy engine with file access rules, resource locks, and agent boundaries.
- Policies support: glob patterns, owner-only access, allowedAgents lists, enforcement levels (advisory/warn/block).
- Conflict resolution modes: first-wins, owner-priority, block-all.
- Policy violations tracked with timestamps and agent context.
- Loads configuration from `.scale/workspace-policy.yaml`.

### MCP Lifecycle Governance

- Added `McpGovernor` — MCP server lifecycle management with health checks, security scanning, and policy enforcement.
- Server registration with transport type, security level (trusted/review/untrusted), and capabilities.
- Health checks with latency tracking and status reporting.
- Security scanning detects: untrusted servers, command injection risks, insecure transport, missing capabilities.
- Policy enforcement: blocks untrusted servers when configured, checks tool capability access.
- Loads configuration from `.scale/mcp-servers.yaml`.

---

## 0.33.0 - 2026-05-21

### Role Skills

- Added `RoleSkills` — 6 role-based review perspectives: eng-manager, security-reviewer, qa-lead, release-engineer, design-reviewer, ceo-reviewer.
- Each role has a unique checklist, risk focus areas, and output format.
- `applyRolePerspective()` generates role-specific review prompts.
- `getRolesForPhase()` maps workflow phases to recommended reviewer roles.
- Integrated into `WorkflowGuidance` with role-based guidance items.
- Added `analyzeRoleReview()` to `ReviewAnalyzer` for role-specific diff analysis.

### Security Audit

- Added `SecurityAudit` — OWASP Top 10 + STRIDE security audit engine.
- Pattern-based detection for: SQL injection, hardcoded credentials, XSS (innerHTML, dangerouslySetInnerHTML), weak crypto, path traversal, sensitive logging, unsafe deserialization.
- Builds OWASP and STRIDE coverage maps from findings.
- Risk score calculation (0-100) weighted by severity.
- Test files exempt from hardcoded credential checks.
- Added `summarizeSecurityAudit()` for formatted reports.

---

## 0.32.0 - 2026-05-21

### Ship Pipeline

- Added `ShipPipeline` — full ship closure pipeline with 8 steps: sync-base → test → review-diff → bump-version → changelog → commit → push → create-pr.
- Supports `--dry-run` mode, `--skip` steps, and `--versionBump` (patch/minor/major).
- Reuses existing infrastructure: `runSafeCommand()`, `resolveVerificationTargets()`, `parseChangedFiles()`, `collectSessionPreamble()`.

### Diff-Based Test Selection

- Added `DiffTestSelector` — selects tests based on changed files using touchfile glob declarations.
- Supports `gate` and `periodic` tiers; global config changes trigger all tests.
- Added `formatTestSelection()` for human-readable selection reports.

---

## 0.31.0 - 2026-05-21

### Skill Frontmatter

- Added `SkillFrontmatter` — YAML-based declarative skill definitions parsed from SKILL.md files.
- Supports `name`, `description`, `preamble-tier`, `allowed-tools`, `triggers`, `domain`, `priority` fields.
- Integrated into `SkillRegistry.loadFromFrontmatter()` and `SkillDiscovery`.

### Session Learnings

- Added `SessionLearnings` — cross-session knowledge persistence in `.scale/learnings/{project-slug}.jsonl`.
- Categories: failure, pattern, preference, environment.
- Supports search by tags/category, pruning by age/relevance decay, JSONL export.
- `autoLearnFromRunReport()` extracts learnings from blocked runs and verification failures.

### Session Preamble

- Added `SessionPreamble` — automatic environment context collection before workflow execution.
- Collects: git branch, git root, project slug, scale version, active run count, learning count, verification profile, governance mode.
- Integrated into `AiOsRuntime.createAiOsPlan()`.

---

## 0.30.0 - 2026-05-21

### AI OS intelligence signals

- Added evaluator intelligence signal with risk/uncertainty scoring from governance gates, security threat models, and root-cause reviews.
- Added tool strategy planner signal with capability matching, risk-aware tool selection, and fallback reasoning.
- Added adaptive workflow router that maps evaluator risk and tool strategy signals to workflow profiles (`light`, `standard`, `strict`, `critical`) with escalation-only routing.
- Added evolution shadow promotion engine that creates shadow rule proposals from governance signals and evaluator gates, validated through `shadow` → `candidate-hook` → `approved-blocking` maturity stages before enforcement.
- Wired all four signals into `scale ai-os status`, `scale ai-os plan`, `scale ai-os run`, and `scale ai-os benchmark` with per-signal evidence and recommendations.
- Added evolution quality summary to AI OS intelligence report and benchmark output.

### Verification

- Verified the release candidate with `npm run release:check`, including full Vitest suite, typecheck, lint, build, production dependency audit, and `npm pack --dry-run`.

---

## 0.29.0 - 2026-05-21

### AI OS intelligence readiness

- Added `scale ai-os status` intelligence signals for memory recall, context savings, skill routing, and benchmark readiness.
- Added memory recall quality scoring based on confidence, relevance, evidence-backed items, missing evidence, and low-confidence recall.
- Added context compression quality reporting with omitted sections, omitted token totals, compression risk, and evidence-loss warnings.
- Downgraded context intelligence to warning when budgeted context compilation omits evidence-bearing runtime sections.
- Added CLI human output for AI OS intelligence and context risk so release reviewers do not need to inspect JSON manually.
- Added `npm run release:check` as the single reusable release readiness gate for typecheck, lint, full tests, build, production audit, and package dry-run.

### Verification

- Verified the release candidate with `npm run release:check`, including full Vitest suite, typecheck, lint, build, production dependency audit, and `npm pack --dry-run`.

---

## 0.28.0 - 2026-05-21

### AI OS closed-loop runtime

- Added `scale ai-os adopt` to run migration, first dry-run, benchmark, and doctor checks as one project adoption path.
- Added `scale ai-os status` to report closed-loop readiness across runtime directories, plan/run evidence, guarded verification, dashboard health, benchmark freshness, and adoption evidence.
- Added concrete verification recommendations from `.scale/verification.json` or `package.json` scripts so agents can choose the next governed `--verify` command without guessing.
- Extended `scale ai-os run --mode guarded --verify "<command>"` coverage with runtime evidence, failure-learning candidates, dashboard summaries, and non-zero exits for blocked runs.
- Wired AI OS adoption guidance into upgrade workflows, governance Makefile targets, quickstart docs, workflow docs, and the strategic AI Engineering OS roadmap.
- Improved Chinese and English documentation for AI OS adoption, status checks, upgrade guidance, and closed-loop runtime usage.

### Verification

- Verified the release candidate with full Vitest suite, typecheck, lint, build, production dependency audit, `git diff --check`, dist CLI smoke checks, and `npm pack --dry-run`.

---

## 0.27.1 - 2026-05-21

### AI OS adoption checks

- Added `scale ai-os doctor` to check AI OS runtime readiness, dashboard health, benchmark freshness, and migration state.
- Wired AI OS runtime readiness into `scale upgrade check` and `scale upgrade plan`, including migration and doctor steps when a project has not adopted the AI OS runtime directories yet.
- Updated Chinese and English documentation for AI OS runtime adoption, upgrade checks, and strategic positioning.
- Added CLI and runtime regression coverage for AI OS doctor, migration, dashboard, benchmark, and upgrade readiness reports.

### Verification

- Verified the release candidate with typecheck, lint, build, targeted AI OS/upgrade tests, full Vitest suite, `git diff --check`, dist CLI smoke checks, and `npm pack --dry-run`.

---

## 0.24.0 - 2026-05-20

### SCALE Engine V2 workflow hardening

- Added provider-aware prompt cache policy reporting and model-usage ledger support so static governance context can be measured and optimized instead of repeatedly paid for blindly.
- Added governance dashboard aggregation for recent token usage, gate failures, replay hotspots, and evolution metrics.
- Added readonly `BackgroundHunter` scanning that can surface engineering-standards findings and diagnostic inputs without mutating code automatically.
- Added dependency audit governance for supply-chain risk, including dependency metadata, vulnerability, dangerous API, and install-script checks.
- Added active security and visual gates for HTTP-surface red-team checks and UI screenshot/spec validation.
- Added evolution shadow mode: gate failures can create Defects after repeated failures, lessons propose shadow rules first, and blocking hooks require maturity evidence plus approval.
- Added V2 architecture and operational docs for context budget, hunter, dependency audit, active gates, dashboard, and evolution shadow mode.

### Verification

- Verified the release candidate with typecheck, lint, build, full Vitest suite, `git diff --check`, and `npm pack --dry-run`.

---

## 0.23.0 - 2026-05-20

### Memory and context hardening

- Added `scale context anatomy` to generate `.scale/anatomy.md` from a bounded project scan.
- Added `scale memory cerebrum` to maintain `.scale/cerebrum.md` do-not-repeat rules and preferences from the local knowledge base.
- Added executable hook smoke coverage for anatomy lookup, cerebrum checks, bug capture, and bug recall.
- Switched generated workflow hooks to `.cjs` so CommonJS hook templates run correctly under Node.js package `type: module`.
- Fixed `BugPatternDetector` TypeScript inference so `npm run typecheck` passes.
- Fixed anatomy/cerebrum markdown parsing to use ASCII separators and improved cerebrum tokenization for non-English text.
- Excluded lockfiles and nested `.claude/worktrees` from default context budget scans to reduce prompt inventory noise.
- Split `scale context doctor` into a real lazy task-pack budget check plus separate inventory-pressure warning, with compact task-pack JSON output.
- Cleared current standards-doctor blocking empty-catch findings and suppressed console false positives inside generated-script strings and regex literals.
- Replaced the remaining non-CLI `console.warn` in skill discovery with the project logger.

### Auto task level detection

- Added `TaskLevelDetector` that infers task level (S/M/L/CRITICAL) from git diff signals: file count, line delta, cross-module changes, and critical file hits.
- Integrated auto-detection into `scale build` — when `--level` is omitted, the level is inferred automatically instead of defaulting to M.
- Added keyword-based level escalation for high-risk terms (migration, auth, payment, refactor, security).

### One-click end-to-end workflow

- Added `scale run` command that chains define → plan → build → verify → review → ship in a single invocation.
- Added `WorkflowOrchestrator` that manages artifact ID passing between phases, phase timing, and failure handling.
- Supports `--skip-phases`, `--no-stop` (continue on failure), `--no-commit`, and `--json` output.
- Ambiguity analysis runs as a warning (not a hard block) so the orchestrator can proceed with caution.

### Local TF-IDF vector search

- Added `TfidfIndex` — a zero-dependency local vector search engine using TF-IDF + cosine similarity.
- Replaced placeholder `recallByVector` in `SQLiteKnowledgeBase` with real TF-IDF search.
- Supports CJK character-level tokenization and English stop-word filtering.
- Index updates automatically on knowledge entry insertion.

### Meta-governance gates

- Added 7 meta-governance gates (G9–G15): artifact completeness, evidence quality, plan coherence, FSM consistency, hook coverage, security baseline, and governance lock integrity.
- Registered meta-gates in `GateSystem` with `executeMetaGovernance()` method.

### Command output compression and run ledger

- Added native command output compression for verbose test, typecheck, lint, git diff/status, and generic failure outputs.
- Added `.scale/evidence/command-runs/<taskId>/` records with raw output hashes, bounded raw tails, compressed summaries, and estimated token savings.
- Wired command compression into `runShellCommand` while preserving full stdout/stderr for existing coverage and smoke-report parsers.
- Recorded command-run evidence from build, lint, test, coverage, and product-smoke gates when runtime evidence is configured.

### Doctor health checks and dashboard write APIs

- Extended `scale doctor` with governance lock, FSM state, and gate registration checks.
- Added dashboard write API endpoints for artifact mutation from the web UI.
- Enhanced dashboard HTML with interactive controls.

### Configuration profiles

- Added `src/config/` module for named configuration profiles (sandbox, standard, critical).

### Documentation and CI

- Added `CONTRIBUTING.md` with development setup, commit conventions, and PR guidelines.
- Added `docs/DOCUMENT_STANDARDS.md` and `docs/start/artifact-lifecycle.md`.
- Added `.github/` CI/CD workflow templates.
- Added `scripts/validate-docs.sh` for documentation structure validation.
- Stabilized full-suite `npm test -- --run` on Windows by using Vitest's fork pool with one worker.

---

## 0.21.2 - 2026-05-19

### Git workflow governance

- Added GitLab Flow branch policy defaults for `dev` integration, `master` production, short work branches, `release/*`, and `hotfix/*`.
- Made workspace lifecycle reports classify the current branch and block temporary worktree cleanup when local branch commits are neither pushed nor merged into `dev`/`master`.
- Made `scale ship` block direct governed commits on `dev`, `master`, `main`, and detached HEAD while preserving reviewed-file-only staging.
- Added GitLab Flow branch/worktree documentation and package inclusion for `docs/GITLAB_FLOW.md`.

---

## 0.21.1 - 2026-05-19

### Workflow governance

- Changed new task artifact scaffolding to use `.planning/tasks/<task>` by default instead of `docs/worklog/tasks/<task>`, while retaining legacy recognition for existing worklog artifacts.
- Added first-class `runtime.md`, `reality-check.md`, and `resource-cleanup.md` task artifacts so runtime truth, unverified claims, credential-gated paths, and cleanup decisions are explicit.
- Hardened task artifact completeness checks so L/CRITICAL plans must record human confirmation and reality checks must contain the required evidence sections.
- Updated generated workflow/resource guidance and tests for the new task artifact boundary.

---

## 0.21.0 - 2026-05-19

### Upgrade management

- Added guarded `scale upgrade check` and `scale upgrade plan` flows that read `.scale/governance.lock.json`, detect missing generated files, local template edits, SCALE version drift, and governance pack status.
- Added `scale upgrade apply --confirm` for the safe subset of upgrades: restore missing generated governance files, refresh the governance lock, and write `.scale/backups/upgrade-*` rollback evidence before changing files.
- Added `scale upgrade rollback` to restore the latest SCALE-managed safe apply without guessing Git history or touching unrelated manual changes.
- Added HTML upgrade plan output so teams can review update impact before applying changes.

### Tool and skill update governance

- Added `scale tools outdated` and `scale skill outdated` as check-only update surfaces for skills, MCP servers, browser tooling, desktop automation, and external CLI dependencies.
- Kept third-party updates explicit and non-installing by default, with trust level, source, update policy, and safety notes surfaced for review.

### Documentation and generated templates

- Added upgrade-management documentation and wired the guarded update flow into generated workflow guidance.
- Updated README quickstart guidance so users can check, plan, safely apply, and roll back workflow template updates.

### Verification

- Added unit and CLI coverage for upgrade check, plan, safe apply, rollback, and third-party outdated surfaces.
- Verified the release candidate with build, full Vitest suite, npm pack dry-run, and Git diff checks.

---

## 0.20.0 - 2026-05-19

### Agent Engineering OS governance

- Added Context Budget and Progressive Governance commands so agents can keep S-level work lightweight while escalating risky auth, data, security, deployment, and cross-module tasks.
- Added Code Intelligence with adapter-first CodeGraph/Graphify support, explicit source-scan fallback, impact/context queries, and exploration ROI metrics.
- Added Workflow Eval with baseline suites, pass@k metrics, token/tool-call counters, Failure Replay records, comparison reports, and improvement candidates.
- Added Skill Radar with capability confidence, safety level, evidence requirements, supply-chain checks, and guarded recommendations for UI/UX, browser, desktop, MCP, and external CLI work.
- Added Memory Brain for evidence-backed long-term memory, contradiction detection, dream maintenance, promotion review, export/import, and Failure Replay incident ingestion.
- Added Governance Dashboard to render runtime evidence, eval failures, memory health, resource findings, and HTML artifacts into a local review HTML report.

### Cross-project correctness

- Fixed new `--dir` aware commands so relative `.scale` state resolves inside the target project when `SCALE_DIR` is not set.
- Restored the docs index as readable UTF-8 Chinese and added entries for the new governance modules.
- Included new governance reference docs in the npm package manifest.

### Verification

- Added CLI coverage for context budget, progressive governance, code intelligence, workflow eval, skill radar, memory brain, and governance dashboard.
- Verified the final local release candidate with build, lint, full Vitest suite, `npm pack --dry-run`, and `git diff --check`.

---

## 0.19.0 - 2026-05-19

### Runtime evidence and product smoke gates

- Added product smoke governance gates that can auto-record passed runtime evidence for real product-path checks.
- Blocked final M/L delivery claims when `productSmokeGate=block` and no passed product smoke evidence exists.
- Rejected skipped product smoke reports so placeholder smoke scripts cannot be treated as passing verification.
- Added setup guidance to generated `.scale/product-smoke.json` and init next steps so projects are prompted to replace skipped probes with real user-path checks.

### Memory and learning loop

- Added runtime-evidence-backed memory learning settlement so completed tasks can produce reviewable learning candidates without promoting unverified claims.
- Added compact memory context pack support that combines task scope, runtime evidence, knowledge, and graph status within a token budget.

### Workspace safety

- Added a shared Git workspace safety check for unresolved merge conflicts.
- Made `scale preflight` block early when the root workspace has unresolved conflicts, skipping service targets and engineering standards scans.
- Made `scale doctor` surface unresolved Git conflicts as a core failure and skip noisy standards scans until the workspace is resolved.

### Release readiness and demos

- Added release-readiness demo smoke coverage and an official governance demo path through runtime evidence, memory settlement, and HTML artifact checks.
- Fixed scaffold/project preflight directory handling so generated demo projects run checks against the intended project root.

### Verification

- Added tests for product smoke evidence recording, skipped smoke rejection, runtime final checks, memory learning settlement, workspace conflict blocking, and release-readiness demo flows.

---

## 0.18.0 - 2026-05-18

### Governed HTML artifacts

- Added `scale artifact render`, `scale artifact doctor`, `scale artifact settle`, and `scale artifact open` for traceable HTML task outputs.
- Added a Markdown-source-to-HTML artifact layer for plan comparison, implementation plans, code reviews, status reports, incident reports, and release reports.
- Added `.scale/output-policy.json` to generated governance templates so projects can control HTML artifact sources, safety policy, theme, and Git retention behavior.
- Added HTML artifact manifests and index pages under task worklogs so generated reports stay tied to source Markdown, missing-source evidence, and generation metadata.

### Resource governance integration

- Classified task-scoped HTML artifacts and `artifact-manifest.json` as review-required task evidence instead of unmanaged generated files.
- Documented HTML artifacts in generated workflow guidance while keeping Markdown as the editable source of truth.

### Verification

- Added unit and CLI tests for HTML artifact rendering, safety checks, settlement evidence, governance template generation, and resource classification.

---

## 0.17.0 - 2026-05-18

### Cognitive workflow command gates

- Added `scale context init` and `scale context grill` to create project context templates, inspect current context docs, generate task-specific grill questions, and append evidence into task `explore.md`.
- Added `scale diagnose plan` to require reproducible failure evidence, hypotheses, verification commands, and blockers before bug-fix work proceeds.
- Added `scale tdd slice` to record RED/GREEN/REFACTOR command evidence and persist TDD state for behavior-changing work.

### Active workflow guidance

- Added workflow guidance generation during `scale build`, including required next commands for M/L/CRITICAL tasks.
- Persisted required command queues in `.scale/state/current.json.openTasks` so `scale status` can guide the next concrete action instead of returning generic advice.
- Blocked `scale verify` while required workflow open tasks remain, and cleared the verification open task after successful completion so status advances to review.

### Tool execution evidence

- Added safe default CLI version checks in the tool orchestrator so CLI capabilities can produce passed/failed evidence instead of only skipped placeholders.
- Added tests for CLI evidence execution, context governance, diagnostic loops, TDD slices, workflow guidance, open-task queue behavior, and the full CLI workflow path.

---

## 0.16.0 - 2026-05-17

### Governed skill orchestration

- Added a progressive skill repository with governed UI/UX, web access, browser automation, Chrome DevTools MCP, desktop automation, and external Agent CLI capabilities.
- Added skill recommendation and install-safety scanning for HTTPS source checks, dangerous shell patterns, script-review requirements, npm audit-signature guidance, and pinned-source verification.
- Added CLI flows for `scale skill repo`, `scale skill recommend`, and `scale skill safety`.

### Visual prompt and leadership workflows

- Added visual Vibe Coding prompt templates for product discovery, UI/UX direction, technical architecture, implementation slicing, and release verification.
- Added CLI flows for browsing, selecting, and rendering copyable prompt templates.
- Added CEO, CTO, product, UX, QA, security, and delivery leadership presets so generated governance can make role ownership explicit.

### Tool and resource governance

- Added tool capability orchestration, evidence capture, and policy gates for MCP, skills, browser automation, CLI tools, desktop automation, and external agent calls.
- Strengthened resource governance for maintained documents, durable specifications, task evidence, temporary outputs, generated reports, and repository hygiene.
- Extended engineering standards checks for noisy logs, sensitive-data handling, ORM/database conventions, framework boundaries, architecture consistency, UI/UX expectations, testing rigor, deployment readiness, and security controls.

### Verification

- Added tests covering skill repository safety, leadership presets, Vibe prompt templates, tool orchestration, resource governance, standards scanning, and CLI behavior.

---

## 0.15.1 - 2026-05-15

### Tool orchestration governance

- Added routing contracts for UI/UX, web research, browser automation, desktop automation, and external Agent CLI work.
- Registered `awesome-design-md`, `ui-ux-pro-max`, `web-access`, `agent-browser`, Chrome DevTools MCP, CUA, Codex CLI, Gemini CLI, and OpenCode CLI as governed capabilities.
- Extended generated skill-plan and skill-evidence templates so agents must explain tool selection, browser evidence, desktop automation evidence, and external CLI evidence.
- Verified `scale init --governance-pack project-scaffold` generates the new tool orchestration domains and evidence templates.

### Resource and engineering standards governance

- Added resource asset governance for maintained documents, versioned outputs, task evidence, temporary files, and generated reports.
- Added engineering standards governance for noisy logs, sensitive data redaction, secure input handling, ORM/database use, framework conventions, architecture boundaries, and test rigor.
- Added CLI and doctor coverage for resource scans, standards scans, generated policy drift, and verification gating.

### Runtime and release quality

- Silenced default test-environment logs while preserving explicit `SCALE_LOG_LEVEL` overrides.
- Added default logger redaction for password, token, authorization, cookie, secret, API key, and private key fields.
- Unified CLI, MCP, and HTML renderer version reporting through `package.json` to prevent release banner drift.
- Updated README release metadata and validation counts.

---

## 0.15.0 - 2026-05-15

### MOE workspace governance

- Added `.scale/workspace.json` as an explicit topology contract for single-repo, monorepo, polyrepo, submodule-workspace, and MOE projects.
- Added `scale workspace map` to inspect or generate starter workspace topology configuration.
- Added `moe-workspace` governance pack output with MOE collaboration guidance and workspace topology defaults.
- Extended workspace lifecycle checks so configured MOE child repositories are discovered even when they are too deep for generic nested-repo scanning.
- Added MOE finish-policy warnings for root pointer or integration metadata review after child repository changes.

---

## 0.14.0 - 2026-05-15

### Active skill routing and workflow gates

- Added workflow skill routing for UI, API, database, security, docs, review, release, skill-discovery, and full-stack prototype work.
- Added `scale skill doctor` to check whether required workflow skills are physically installed.
- Added `scale skill check --require-installed` and `scale verify --require-installed-skills` for optional required-skill installation gates.
- Added stricter skill evidence validation so required skills must be named with concrete executed, skipped, fallback, or verified status instead of template placeholders.
- Added generated skill-plan, skill-evidence, Mini-PRD, UI spec, visual review, API contract, security, database, docs, and E2E artifact templates.

### Service-aware verification

- Added `scale preflight --preflight-profile quick|full|ci` with a quick default that skips coverage and security gates for fast local checks.
- Added CI/full profiles that run build, lint, test, coverage, and security gates through the shared service matrix.
- Added service-aware verification template generation for Node, frontend, Go service-matrix, and project-scaffold governance packs.
- Fixed coverage command detection so missing coverage scripts are reported explicitly instead of falling back to an invalid test command.
- Added machine-readable JSON output for init, workflow list, skill scan, skill doctor, preflight, and related governance checks.

### Governance template packs

- Added versioned governance template packs for generated workflow scaffolds.
- Added `.scale/governance.lock.json` and `scale governance diff` for generated governance drift detection.
- Added `scale init --governance-pack <pack>` with `project-scaffold` and `go-service-matrix` support.
- Added optional `scale doctor` governance drift warnings.
- Added Go service-matrix defaults for `netdisk`, `auth`, and `gateway`, excluding reference modules from default gates.

### Review and release safety

- Derived Karpathy review context from task payload, verification evidence, and actual changed files instead of hardcoded pass values.
- Added JSON review output for Karpathy context, checks, advisory pass state, and violations.
- Added scoped ship protections so only files covered by passing review records are staged.
- Strengthened task metrics and artifact-gate recording for M/L/CRITICAL work.

### Workspace lifecycle

- Added `scale workspace status` and `scale workspace finish` to inspect root worktree state plus child repositories.
- Added `scale workspace cleanup` with dry-run by default, confirmation-token guarded apply, and registered linked-worktree safety checks.
- Added cleanup safety decisions so temporary worktrees are blocked when submodules or nested repositories still have uncommitted or unpushed work.
- Added linked-worktree detection that distinguishes real worktrees from submodules.

### Agent and external skill integration

- Added proactive skill discovery and external workflow skill catalog integration.
- Added multi-agent command and profile support for planner, implementer, reviewer, tester, debugger, security, and documentation roles.
- Added broader adapter compatibility for agent platforms and command generation.

---

## 0.13.0 - 2026-05-14

### Artifact-based Gate verification + Autonomous dev loop

**Workflow optimization — content + execution + checking triangle:**

- **WorkflowArtifactWriter** — structured JSON artifacts in `.scale/state/`
  - `explore.json`: file count, contradiction, ambiguity score, Socratic status
  - `plan-{id}.json`: boundary analysis, exception handling, rollback strategy
  - `tdd-{taskId}.json`: red/green/refactor/testFirst evidence
  - `checkpoint.json`: phase checkpoint data

- **GateSystem enhancement** — G1/G2/G3 prioritize structured artifacts, fallback to legacy proxy checks
  - G1 ExplorationGate: checks `explore.json` fileCount ≥ 3 and non-empty contradiction
  - G2 PlanningGate: checks `plan-*.json` boundary + exception + rollback flags
  - G3 TDDGate: checks `tdd-*.json` red/green/refactor/testFirst completion

- **CLI auto-artifact writing** — `scale define` writes `explore.json`, `scale plan` writes `plan-*.json`

- **Hook noise reduction** — `tmpl-explore-check` uses `exit 0` (warning) not `exit 2` (blocking)
- **Next step reminder** — `tmpl-next-step-reminder` Stop hook shows remaining SCALE phases

- **WorkflowEngine integration** — `explore()` and `plan()` methods auto-write artifacts via injected `WorkflowArtifactWriter`

**Autonomous development loop (cron-driven):**

- **WorklogManager** — parse/update markdown worklog with Pending/Done/In Progress/Blocked sections, priority P0-P2
- **AutonomousDevLoop** — 6-step cycle: readWorklog → runQA → fixDefects → developFeatures → updateWorklog → writeBaton
- **Baton System integration** — cross-session persistence via `.scale/baton/next-prompt.md`
- **EventBus events** — `autonomous.loop.start/end/defect/fix` lifecycle events

**Platform adapter:**

- **KiroAdapter** — Amazon Kiro platform (17th adapter)

**Quality improvements:**

- Doctor: mark optional checks (Python, Graphify) so core checks stay strict
- Interactive `scale init` mode with agent platform selection and scenario config
- New guardrail detectors for enhanced coverage
- `.gitignore`: add `.scale/state/` for runtime artifacts
- 59 new tests: artifactWriter (19), worklogManager (21), autonomousDevLoop (19)
- Fixed pre-existing `phaseCli` test failure caused by untracked files in working tree

**Verified:**

- `npx vitest run` — 649 tests passed (49 files), zero failures

---

## 0.12.1 - 2026-05-12

### ContextBuilder glossary injection

**Added:**

- ContextBuilder P1.9 layer: auto-injects `.scale/GLOSSARY.md` domain terms into every session context
- Agent sees "Use these domain terms exactly. Do not substitute synonyms." constraint
- 12 core terms (Artifact, FSM, Gate, Evidence, Detector, Hook, etc.) surfaced automatically

**Verified:**

- `npm run build` — tsc zero errors
- `npx vitest run tests/context/contextBuilder.test.ts` — 13 tests passed

---

## 0.12.0 - 2026-05-12

### DeepSeek TUI adapter + mattpocock/skills integration

**New platform adapter:**

- **DeepSeek TUI adapter** (13th platform) — `scale init --agent deepseek-tui`
  - Per-project config.toml overlay (#485) with sandbox_mode, approval_policy, allow_shell
  - `.deepseek/instructions.md` injection with SCALE phase workflow guide
  - Hook configuration guidance (global-only per deepseek-tui design)
  - Platform detection via `.deepseek/instructions.md`
  - `DeepSeekTuiAdapter` implements `IAgentAdapter` interface

**New features (inspired by mattpocock/skills):**

- **Out-of-Scope knowledge base** — Persistent rejected concept records (`.scale/out-of-scope/`)
  - `scale out-of-scope add|check|list|remove` CLI commands
  - Fuzzy concept matching by description keywords
  - Markdown format with title, reason, technical context, prior requests

- **Agent Brief structure** — Standardized agent-executable work specification
  - `AgentBrief` type: category, current/desired behavior, key interfaces, acceptance criteria, out-of-scope
  - Auto-generated during `scale build` phase
  - No file paths or line numbers (durability over precision)

- **Dual-axis Review — Spec dimension** — Check diff against original Spec/PRD requirements
  - `analyzeSpecConformance()`: keyword extraction, coverage scoring, missing/extra/mismatched detection
  - Integrated into `scale review` phase alongside existing Standards analysis
  - Stop word filtering, PascalCase + quoted term extraction

- **Project glossary** — Domain language system (mirrors CONTEXT.md)
  - `.scale/GLOSSARY.md` with 17 terms + 7 relationships + 3 flagged ambiguities
  - `scale context glossary` command (human + JSON output)

**Quality improvements:**

- 4 empty catch blocks fixed (AgentSourceLoader, phaseCommands, dashboard, SkillDiscovery)
- 63 new tests: phaseValidation (21), deepseek-adapter (18), outOfScopeStore (14), specConformance (9), shouldSkipCommit (1)
- deepseek-adapter Windows EBUSY file lock fix with retry mechanism

**Changes:**

- `AgentPlatform` type extended with `'deepseek-tui'`
- `TaskPayload` extended with `agentBrief?: AgentBrief`
- `ReviewRecord` extended with `specFindings?: string[]` and `specCoverage?: number`
- `SUPPORTED_AGENTS` now includes `'deepseek-tui'` (13 total)
- `SkillDiscovery` and `quickstart` updated for deepseek-tui detection

**Verified:**

- `npm run build` — tsc zero errors
- `npx vitest run` — 562 tests passed
- `scale context glossary` smoke test

---

# @hongmaple0820/scale-engine CHANGELOG

## 0.10.1 - 2026-05-10

### Phase workflow hardening

**Added:**

- `ship --no-commit` delivery reports without creating a Git commit.
- Optional strict TDD evidence gate with `--tdd-evidence` and `--tdd-strict`.
- Review analyzer regression coverage for empty `catch`, `@ts-ignore`, focused tests, dangerous shell/Git commands, G7 security evidence, scanner regex definitions, and risky test fixtures.
- Built-in G7 security scan with explainable file/line evidence for secrets, private keys, disabled TLS verification, unsafe runtime execution, raw HTML injection, dangerous shell commands, shell execution, and empty `catch` blocks.

**Changed:**

- `ship` now requires both passing verification evidence and passing review evidence.
- `ship` stages only files covered by passing review records instead of staging the whole workspace.
- `ship` blocks when new reviewable files appear after review.
- Gate command evidence now records cwd, timestamps, stdout/stderr tails, and output hashes.
- Deterministic review scanning now blocks high-risk source and process patterns before `ship`.
- G7 security scan blocks CRITICAL findings by default and can block HIGH findings in strict mode.
- README Chinese and English release docs now describe the hardened workflow and current test count.

**Verified:**

- `npm run build`
- `npx vitest run` - 461 tests passed
- `git diff --check`
- `npm pack --dry-run`

## 0.10.0 - 2026-05-10

### Phase workflow gates and scoped release safety

**Added:**

- Phase-aligned CLI workflow: `define -> plan -> build -> verify -> review -> ship`.
- FSM-backed Spec, Plan, and Task artifacts for the phase workflow.
- Persisted verification evidence under `.scale/evidence`.
- Persisted deterministic review records under `.scale/reviews`.
- npm package metadata normalized for the `scale` binary.

**Verified:**

- `npm run build`
- `npx vitest run`
- `npm pack --dry-run`

## 0.7.1 - 2026-05-06

### 工作流优化：SessionStart Hook 增强 + 自进化闭环自动化 + 记忆利用率提升

**新增功能：**

- **SessionStart Hook 增强**：Agent 主动感知 FSM 状态
  - 新增 `scale context inject --session-id <id>` CLI 命令
  - SessionStart hook 调用 FSMAgentBridge.getSessionContext()
  - 获取活跃 Artifact FSM 状态 + 相关 Lessons
  - 输出格式化上下文供 Agent 读取
  - `src/api/cli.ts` 新增 contextInject 命令
  - `src/fsm/FSMAgentBridge.ts` 新增 getSessionContext 方法
  - `src/adapters/ClaudeCodeAdapter.ts` 修改 SessionStart hook

- **AutoDefectCreator**：自进化闭环自动化
  - 监听 behavior.hallucination、behavior.ai_slop 等事件
  - 自动创建 Defect artifact（包含 rootCauseCategory、evidence、detector）
  - 5 种事件类型处理：hallucination、ai_slop、duplicate_edit、brute_retry、blame_shift
  - 发射 defect.auto_created 事件
  - `src/evolution/AutoDefectCreator.ts`

- **BehaviorTracker 增强**：自动触发进化周期
  - 新增 setAutoEvolve() 配置方法
  - bruteRetryCount >= threshold 时自动调用 EvolutionEngine.runCycle()
  - `src/evolution/BehaviorTracker.ts`

- **ContextBuilder 增强**：记忆利用率提升
  - 自动召回 lessons（基于 artifact.tags + role context）
  - 新增 recallRelevantLessons() 私有方法
  - Tag 匹配评分 + 过滤
  - 无 artifact 时也召回通用 lessons
  - `src/context/ContextBuilder.ts`

**改进：**

- `src/artifact/types.ts` 新增事件类型：`defect.auto_created`
- `src/index.ts` 导出新模块：AutoDefectCreator、IBehaviorTracker、AutoEvolveConfig、DefectPayload

## 0.7.0 - 2026-05-06

### 自进化循环增强：FSM 上下文桥接 + Hook 增强 + 检测器统计 + Lesson 验证 + Evolution 评估

**新增功能：**

- **FSMAgentBridge**：Agent FSM 上下文感知桥接
  - 提供 `getSnapshot()` 获取 Artifact FSM 状态快照
  - 提供 `getAllowedActions()` 获取当前状态允许的操作
  - 提供 `suggestNext()` 建议下一步操作
  - 提供 `formatForPrompt()` 格式化为 Agent 可读的上下文
  - `src/fsm/FSMAgentBridge.ts`

- **HookGeneratorEnhanced**：增强 Hook 生成器
  - 支持模板化 Hook 生成（变量替换）
  - 4 个内置模板：detector-trigger、lesson-learned、rule-enforcement、verification-gate
  - Detector 集成支持（从 DetectorStatistics 生成 Hook）
  - `src/hooks/HookGeneratorEnhanced.ts`

- **HookDeployer**：Hook 部署管理器
  - `deploy()` 部署 Hook 到 settings.json（备份原文件）
  - `rollback()` 回滚到备份版本
  - `validateForDeployment()` 验证 Hook 合规性
  - `src/hooks/HookDeployer.ts`

- **DetectorEnhanced**：增强检测器系统
  - `DetectorStatisticsTracker`：跟踪检测器触发统计
  - `DetectorRegistry`：检测器注册和配置管理
  - `AISlopDetector`：AI 生成代码痕迹检测（渐变滥用、emoji、模板布局）
  - `HallucinationDetector`：未验证成功声明检测（"测试通过"、"构建成功"等）
  - `DuplicateEditDetector`：重复编辑检测（同一内容编辑多次）
  - `EnhancedGatewayContext`：增强 Gateway 上下文（集成统计）
  - `src/guardrails/DetectorEnhanced.ts`

- **LessonValidator**：Lesson 提取验证系统
  - 4-Gate 验证：Trigger、Googleability、Context-Specific、Deduplication
  - 确保提取的 Lesson 不易搜索、上下文特定、无重复
  - 事件发射：`lesson.validated`
  - `src/evolution/LessonValidator.ts`

- **EvolutionEvaluator**：进化效果评估器
  - 收集 Lessons、Rules、Hooks、Detector 指标
  - 计算 Lesson 质量、Rule 效果、Detector 效果分数
  - 提供 `compareWithBaseline()` 对比基线
  - 提供 `getRecommendations()` 生成改进建议
  - Trend 分析：improving / stable / declining
  - `src/evolution/EvolutionEvaluator.ts`

- **DashboardServer**：Web Dashboard 可视化状态监控
  - Hono-based web server 提供实时状态监控
  - API routes: `/api/state`, `/api/artifacts`, `/api/evolution`, `/api/detectors`, `/api/events`
  - Artifact 状态树可视化（parent-child 关系）
  - Evolution metrics 实时展示（Lessons/Rules/Detectors 统计）
  - Detector statistics 展示（触发次数、severity 分布）
  - Recent events 流展示
  - 每 5 秒自动刷新
  - `src/dashboard/DashboardServer.ts`

**改进：**

- `src/artifact/types.ts` 新增事件类型：`hook.deployed`、`hook.rollback`、`behavior.ai_slop`、`behavior.hallucination`、`behavior.duplicate_edit`、`lesson.validated`、`evolution.evaluated`
- `src/index.ts` 导出所有新模块（FSMAgentBridge、HookGeneratorEnhanced、HookDeployer、DetectorEnhanced 组件、LessonValidator、EvolutionEvaluator、DashboardServer）
- SQLite tests 修复：`describe.skip` 在 Bun 环境中跳过 better-sqlite3 测试（Bun 不支持 better-sqlite3）

**测试：**

- 新增 FSMAgentBridge 测试（5 个）
- 新增 HookGeneratorEnhanced 测试（5 个）
- 新增 HookDeployer 测试（5 个）
- 新增 DetectorEnhanced 测试（15 个）
- 新增 LessonValidator 测试（10 个）
- 新增 EvolutionEvaluator 测试（10 个）
- 测试总数：323 passed（21 test files）

## 0.6.0 - 2026-04-29

### SQLite 持久化 KnowledgeBase + FSM 并发锁 + 第 9 检测器

**新增功能：**

- **SQLiteKnowledgeBase**：基于 better-sqlite3 的持久化知识库
  - WAL 模式 + busy_timeout 保证并发安全
  - 完整实现 `IKnowledgeBase` 接口：add / recall / recallByVector / markHelpful / markUseless / verify / decay / stats / close
  - 支持多类型过滤、标签过滤、最小相关度过滤、已验证过滤
  - 数据在 close + reopen 后完整保留
  - `src/knowledge/SQLiteKnowledgeBase.ts`
- **FSM 并发锁**：per-artifact Promise 链式锁
  - 防止同一 Artifact 的并发状态迁移产生竞态条件
  - 不同 Artifact 间可并行迁移
  - `pendingLocks` getter 用于监控
  - `src/artifact/fsm.ts`
- **ScopeCreep 检测器**（第 9 个）：范围蔓延检测
  - 跟踪单会话内编辑的不同文件数量
  - 超过阈值（默认 15 个文件 / 10 分钟窗口）时发出警告
  - 支持自定义 `maxFiles` 和 `windowMs` 参数
  - `src/guardrails/advancedDetectors.ts`

**改进：**

- CLI 默认使用 SQLiteKnowledgeBase（替代内存版 KnowledgeBase）
- CLI 注册 ScopeCreepDetector 为 preTool 检测器
- 公共 API 新增导出：`SQLiteKnowledgeBase`, `IKnowledgeBase`, `DangerousCommandDetector`, `SecretLeakDetector`, `RoleGateDetector`, `ScopeCreepDetector`, `BUILT_IN_ROLES`

**测试：**

- 新增 SQLiteKnowledgeBase 测试（19 个）：CRUD、过滤、持久化、事件发射
- 新增 FSM 并发锁测试（4 个）：序列化、跨 Artifact 并行、历史完整性
- 新增 ScopeCreep 检测器测试（5 个）：阈值、文件去重、Write 跟踪

## 0.5.0 - 2026-04-22

### 重大更新：7 Agent 适配器 + 场景模式 + 工作流预设 + 技能生态

**新增功能：**

- **7 种 Agent 适配器**：新增 OpenCode, Cursor, Gemini, OpenClaw, Hermes 适配器
  - 统一 `createAdapter()` 工厂函数
  - `SUPPORTED_AGENTS` 常量导出
  - `src/adapters/index.ts` 统一入口
- **3 种场景模式**：Sandbox / Standard / Critical
  - 不同检测器敏感度 (low/medium/high)
  - 不同验证要求、人工确认要求、最大重试次数
  - `ScenarioModeConfig` 类型 + `SCENARIO_MODE_CONFIGS` 预设
- **10 种工作流预设**：`src/workflows/presets.ts`
  - 基础开发流、TDD功能开发、Bug修复、SDD、代码审查
  - 安全审计、Ralph自主循环、快速原型、大规模重构、并行执行
  - `scale workflow list` CLI 命令
- **技能生态系统**：`src/skills/SkillDiscovery.ts`
  - 自动检测 Agent 平台
  - 扫描技能目录
  - 生成 skills.md
  - `scale skill scan` CLI 命令
- **SCALE v10.0 哲学**：ContextBuilder P1 系统规则层
  - v5.0 × v8.0 × v9.1 核心认知框架
  - 物理约束 (不可绕过)
  - 场景模式上下文注入
- **CLI 增强**：
  - `scale init --scenario <mode>` 场景模式选择
  - `scale workflow list [--scenario <mode>]` 工作流列表
  - `scale skill scan` 技能发现
  - 版本号 0.5.0
- **类型系统扩展**：
  - `AgentPlatform` 类型 (7 种)
  - `ScenarioMode` + `ScenarioModeConfig`
  - `SkillRef` + `SkillScanResult`
  - `WorkflowPreset` + `WorkflowStep`

### 改进

- ContextBuilder 导入修复：移除无效的 `ScenarioModeConfig` 类型导入
- 统一适配器导出：从 `ClaudeCodeAdapter` 改为 `adapters/index.ts`
- 完善公共 API 导出

## 0.4.0 - 2026-04-22

## 0.3.0 - 2026-04-21

### 新功能

- 新增 `scale context status --session-id <id>` 命令，显示 session-level 约束
  - 显示当前 role 允许/禁止的工具
  - 显示 active artifacts 列表
  - 显示关键 constraints（Spec 未 FROZEN、Plan 未 approve 等）
- 新增 `scale create-prd <title>` 命令，自动创建 Spec → Plan → Tasks 层级
  - 自动生成 artifact ID 层级树
  - 批量创建 Tasks（逗号分隔）
  - 输出下一步操作提示
- 在 maple-cart-mall 项目配置 hooks 集成（SessionStart/PreToolUse/PostToolUse/Stop）
  - PreToolUse 调用 `scale gate pre-tool` 拦截违规操作
  - PostToolUse 记录工具调用输出
  - Stop 调用 `scale gate before-stop` 防止 premature done

### Documentation

- 创建 docs/OPTIMIZATION_PLAN.md 优化方案文档

## 0.2.0 - 2026-04-21

### 新功能

- 新增 `scale suggest <id>` 命令，显示 Artifact 当前状态可执行的操作列表
  - 显示每个 action 的执行状态（✅ 可执行 / ❌ 被 Guard 拦截）
  - 显示 Guard 条件和拦截原因，降低用户认知负担
  - 支持 `--json` 输出用于脚本集成

## 0.1.0 - 2026-04-21

### Features

**六层架构完整实现：**

- **L1 Context** — Token 预算 + 上下文组装策略
- **L2 Guardrails** — 8 检测器 + Role 网关 + 模糊度阈值拦截
- **L3 Observability** — EventBus + BehaviorTracker 全链路追踪
- **L4 Orchestration** — TaskEngine + Effects 系统 + ModelRouter
- **L5 Memory** — KnowledgeBase + 衰减算法 + SQLite 持久化
- **L6 Evolution** — Defect→Lesson→Rule→Hook 四级自进化闭环

**核心模块：**

- **Artifact FSM** — 11 种 Artifact 类型，状态机驱动生命周期管理
- **Gateway** — 角色切换、权限控制、ambiguity 阈值物理拦截
- **TaskEngine** — 步骤执行、Checkpoint、失败恢复
- **EvolutionEngine** — 行为追踪、缺陷诊断、知识提取、Hook 生成
- **ModelRouter** — 多模型路由策略（Haiku/Sonnet/Opus）
- **Adapters** — Claude Code / Codex CLI 平台适配

**CLI 命令 (13 个)：**

- `scale init` — 初始化项目
- `scale doctor` — 环境诊断
- `scale create` — 创建 Artifact
- `scale list/show` — 查询
- `scale transition` — 状态迁移（含 guard）
- `scale role` — 角色切换
- `scale context` — 上下文组装
- `scale evolve` — 进化周期
- `scale stats/session/gate` — 统计与会话管理

**测试覆盖：**

- 148+ 单元测试通过
- 集成测试覆盖 Adapters、W11 完整流程

### Documentation

- 完整架构文档 (`docs/01-ARCHITECTURE.md`)
- 数据模型定义 (`docs/02-DATA-MODEL.md`)
- 核心模块详解 (`docs/03-CORE-MODULES.md`)
- 集成指南 (`docs/04-INTEGRATION.md`)
- Roadmap (`docs/05-ROADMAP.md`)
- 技术决策记录 (`docs/06-DECISIONS.md`)

---

*Initial release - AI engineering scaffold engine for constrained agent workflows*
