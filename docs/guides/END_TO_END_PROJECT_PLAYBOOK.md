<!--
  Version: 1.0
  Last Updated: 2026-12-17
  Scope: 端到端项目开发、调研、多供应商、多端构建、治理清理、发版统计与开源/闭源推广标准手册
  Maintainer: 鸿枫 (hongmaple)
-->

# 端到端项目研发与运营标准手册（End-to-End Project Playbook）

本文档聚焦 `SCALE Engine` 自身（仓库相对入口：`./`）的研发、测试、多供应商、多端构建与发版治理标准；跨仓库通用的可复用工程技能包（前端设计去模板味、开源发布面 R1–R11、多供应商交集审计、2K 宣传片、跨 OS 电脑控制与 E2E、多 Agent 工作流契约）已统一沉淀于伴生技能库 [hongmaple0820/skills](https://github.com/hongmaple0820/skills)（`maple-skills` 插件），两端互链不重复维护。下一代 8 维百倍效能架构蓝图见 [NEXT_GEN_WORKFLOW_ARCHITECTURE.md](../workflow/NEXT_GEN_WORKFLOW_ARCHITECTURE.md)。

---

## 1. 核心资产地图（仓库相对路径）

- **主仓工作区**：当前仓库根目录（`./`）
- **工程总入口**：[AGENTS.md](../../AGENTS.md)、[GEMINI.md](../../GEMINI.md)、[README.md](../../README.md)、[README.en.md](../../README.en.md)、[package.json](../../package.json)
- **核心源码与前端**：`src/`（引擎、CLI、MCP、Dashboard HTTP 服务）、`dashboard/mcp-app/`（单文件 Preact Studio v6 前端）
- **多端扩展与子包**：`packages/dsh-scale/`、`packages/opencode-scale/`、`packages/magpie-scale/`、`vscode-extension/`、`skills-pack/`
- **文档、规范与自动化脚本**：`docs/`、`rules/`、`standards/`、`.scale/skills/`、`catalog/`、`scripts/`、`evals/`、`tests/`

---

## 2. 开发核心经验与提示词工程技巧

1. **纠错倒金字塔（口头约束下沉为硬门禁）**
   - 投资回报率从高到低：**调整代码架构 > 类型校验/Lint/单元测试/Shield 拦截 > 实证验收（实测/截图/前后指标对比） > 纯文字规则（AGENTS.md） > 人工逐行审查**。
   - 任何 Agent 反复踩坑的问题，优先固化到 `tsc`、ESLint、Vitest 或 Shield 规则中，避免只靠文字补充。
2. **常驻上下文预算控制（`<= 1,500 tokens`）**
   - 常驻规则（如 [GEMINI.md](../../GEMINI.md) 与 `rules/`）严格控制总 Token 预算在 `1,500` 以内；长篇指南（如 [TEAM_ORCHESTRATION_PLAYBOOK.md](../workflow/TEAM_ORCHESTRATION_PLAYBOOK.md)）全部拆出按需加载。
   - 定期运行 `scale rules audit --emit-shield`（实现见 [RulesAuditor.ts](../../src/prompts/RulesAuditor.ts)），将可机械阻断的文字规则下沉为 Shield 策略并清理冗余规则。
3. **提示词工程 5 原语（pstack 2.0 闭环）**
   - **`align`**：动手前先用 3 句话复述目标/核心矛盾/非目标，再按 4 轴每次只问 1 题补齐前置条件。
   - **`reframe`**：缺乏准确表达时，借助领域词汇表把模糊想法改写为工程规格（如动效 `hitstop` / `Spring Physics`、前端 `Optimistic UI`）。
   - **`sharpen`**：聚焦单一核心模块纵深打磨，从根因彻底理顺而非添加凑合补丁。
   - **`/bro`**：并行处理多任务切回时，用 30 秒大白话摘要同步进度与需要拍板的决策项。
   - **`arena`**：存在多个可选方向时，基于统一基线并排生成并量化评分选优。
4. **单一数据源（SSOT）与定期做减法**
   - 提示词模板统一收口在 [PromptCatalog.ts](../../src/prompts/PromptCatalog.ts)，变量提取/插值、站内文档、市场清单全部「一处定义、生成同步、门禁防漂移」。
   - 定期做结构收敛：删除重复目录（如已将旧 `src/orchestration/` 与 `src/workflows/` 合并入 `src/orchestrator/` 和 `src/workflow/dag/`），拆分超大文件（如从 [DashboardServer.ts](../../src/dashboard/DashboardServer.ts) 抽离 [dashboardServerHelpers.ts](../../src/dashboard/dashboardServerHelpers.ts) 与 `src/dashboard/routes/*`），清理死私有函数。
- **相关文档**：[docs/workflow/README.md](../workflow/README.md)、[PROMPT_OPTIMIZATION.md](../workflow/PROMPT_OPTIMIZATION.md)、[CONTEXT_BUDGET.md](../CONTEXT_BUDGET.md)、[SHIELD.md](../SHIELD.md)、[CORTEX.md](../CORTEX.md)

---

## 3. 素材、资源搜索与外部项目 / 论文 / 文章调研流程

1. **三层检索与吸收转化**
   - **标杆开源项目对标**：按核心维度横向比对成熟项目（如编排参考 LangGraph/AutoGen/CrewAI，工作流参考 gstack/superpowers/ECC，提示词参考 `cursor/plugins/pstack`，代码智能参考 CodeGraph/Graphify/GitNexus），**只吸收设计思想与接口契约，不盲目整包抄代码**。
   - **学术论文转化**：提取论文指出的真实工程缺口并转为确定性检查工具（例如结合 CMU/Google SDD 研究落地的 [AcceptanceCompiler.ts](../../src/spec/AcceptanceCompiler.ts) 与 [SpecDriftDetector.ts](../../src/spec/SpecDriftDetector.ts)）。
   - **社区文章与案例验证**：先对标当前工程实测瓶颈（Token 体积、构建体积、冷启动耗时、测试通过率），再验证新思路是否带来真实净收益，不做「纸面搬运」。
2. **品牌素材与 UI 规范搜集**
   - 品牌主视觉（SVG 矢量源码）统一保存在 `assets/brand/`（规范见 [BRAND_GUIDELINES.md](../../assets/brand/BRAND_GUIDELINES.md)），外部副本由发布脚本校验哈希一致。
   - UI 设计体系与反模式检测借助技能库（`.scale/skills/frontend-design/SKILL.md` 及 `ui-ux-pro-max`、`awesome-design-md`、`impeccable`）。
3. **外部引用强制登记台账（版权与合规门禁）**
   - 凡在技能、工具、适配器或文档中引入外部 GitHub 仓库或文章参考，必须同步写入 [EXTERNAL_REFERENCES.md](../EXTERNAL_REFERENCES.md)（标注上游地址、角色、使用状态、License 审查状态、来源模块）。
   - 由单元测试 [externalReferences.test.ts](../../tests/docs/externalReferences.test.ts) 自动扫描 `src/skills/`、`src/tools/`、`src/adapters/`、`README*` 与相关文档，发现未登记的 GitHub slug 直接拦截失败。
- **相关文档**：[EXTERNAL_REFERENCES.md](../EXTERNAL_REFERENCES.md)、[THIRD_PARTY_SKILLS.md](../THIRD_PARTY_SKILLS.md)、[competitive-comparison.md](../workflow/competitive-comparison.md)、[COMPARATIVE_ANALYSIS.md](../workflow/COMPARATIVE_ANALYSIS.md)、[SKILL-REPOSITORY.md](../SKILL-REPOSITORY.md)、[SKILL_RADAR.md](../SKILL_RADAR.md)

---

## 4. 多供应商（Multi-Provider）策略与降级治理

面对大模型、记忆库、代码图谱、IM 通道与多模态媒体服务，统一执行 **「统一抽象 + 优先级路由 + 显式探测 + 失败隔离 + 零静默降级」**：

1. **分级能力阶梯（Capability Tier）**：划分 `Level 1 core`（零外部服务可闭环）→ `Level 2 full` → `Level 3 extreme`。外部高阶供应商不可用时，核心工作流保持可用，不连带崩溃。
2. **优先级编排与隔离**：如 [MemoryProviders.ts](../../src/memory/MemoryProviders.ts) 管理 Memloom（#1）、SCALE MemoryBrain（#2）、gbrain、MemOS、Custom HTTP 等多源，支持热开关、自定义排序、单源超时隔离与跨源召回聚合。
3. **拒绝静默降级**：探针失败或依赖缺失时，安装与体检命令必须显式上报阻塞原因与可执行的修复命令（`autoFixCommands`），禁止表面显示 `ok` 掩盖缺省能力。
4. **凭据与高成本动作治理**：密钥只走环境变量或本机加密 Vault，绝不落盘进状态快照、测试日志或前端 JSON；高成本生图/生视频动作采用 `create → run → wait` 异步状态机 + 审批与预算阈值控制。
5. **外部真实演练烟测**：使用 [provider-rehearsal.mjs](../../scripts/workflow/provider-rehearsal.mjs) 对外部供应商做端到端真实探测演练。
- **相关文档**：[MEMORY_FABRIC.md](../MEMORY_FABRIC.md)、[MEMORY_BRAIN.md](../MEMORY_BRAIN.md)、[CODE_INTELLIGENCE.md](../CODE_INTELLIGENCE.md)、[TOOL_ORCHESTRATION.md](../TOOL_ORCHESTRATION.md)、[MEDIA_ACTIONS.md](MEDIA_ACTIONS.md)、[FEISHU_INTEGRATION.md](FEISHU_INTEGRATION.md)

---

## 5. 产品设计、方案设计与最优解比对权衡

### 产品设计流程
1. **先对齐需求再写代码**：利用 `.scale/skills/DEFINE/`（[ambiguity-scoring.md](../../.scale/skills/DEFINE/ambiguity-scoring.md) → [deep-interview.md](../../.scale/skills/DEFINE/deep-interview.md) → [spec-generation.md](../../.scale/skills/DEFINE/spec-generation.md)）把口头需求收敛到清晰边界。
2. **场景 × 规范矩阵覆盖度审计**：参照 [SCENARIO_MATRIX.md](../SCENARIO_MATRIX.md) 检查产品在编程 / 自媒体 / 办公 / 多端形态中的 `covered / partial / gap`，先补 `gap` 再扩功能。
3. **需求模板与 EARS+ 可验收化**：按 [mini-prd.md](../workflow/templates/mini-prd.md) 与 [spec.md](../workflow/templates/spec.md) 输出结构化规格，区分可自动化编译的验收断言与需人工确认项（`needsHuman`）。

### 方案设计与最优解权衡（Trade-off）
1. **按影响面定级交付**：按 `S / M / L / CRITICAL` 级别匹配工作流模板（位于 `docs/workflow/templates/`，用法见 [TEMPLATE_GUIDE.md](../workflow/TEMPLATE_GUIDE.md)）。
2. **Spike 实验与量化对照**：
   - 高不确定性技术选型先做轻量 Spike 验证真实瓶颈（示例：[scripts/media-spike/REPORT.md](../../scripts/media-spike/REPORT.md)、[2026-10-25-scale-concurrency-spike.md](../plans/2026-10-25-scale-concurrency-spike.md)）。
   - 多实现方案用 [ArenaWorkflow.ts](../../src/prompts/ArenaWorkflow.ts) 按**正确性、性能/体积、复杂度与长期维护成本**量化对比后择优。
3. **架构决策留痕（ADR）**：关键选型结论、被放弃方案与触发重评条件沉淀至 [06-DECISIONS.md](../06-DECISIONS.md) 与 `docs/plans/`。
- **相关文档**：[00-OVERVIEW.md](../00-OVERVIEW.md)、[01-ARCHITECTURE.md](../01-ARCHITECTURE.md)、[06-DECISIONS.md](../06-DECISIONS.md)、[PRODUCT_MODULE_TEMPLATES.md](../PRODUCT_MODULE_TEMPLATES.md)、[2026-11-07-scale-engine-v0.59-to-v1.0-upgrade-plan.md](../plans/2026-11-07-scale-engine-v0.59-to-v1.0-upgrade-plan.md)

---

## 6. 工程规范与多语言规范体系

采用 **「宪章总纲 + 跨语言通用层 + 技术栈按需加载层」**，既保证严格门禁，又防止跨语言规范互相污染：

1. **宪章与基线**：[constitution.md](../../standards/constitution.md)、[ENGINEERING_STANDARDS.md](../ENGINEERING_STANDARDS.md)、[DOCUMENT_STANDARDS.md](../DOCUMENT_STANDARDS.md)、[SCALE_POLICY.md](../../SCALE_POLICY.md)。
2. **跨语言通用规范（`rules/common/`）**：
   - 编码风格：[coding-style.md](../../rules/common/coding-style.md)
   - 实证纪律：[evidence-discipline.md](../../rules/common/evidence-discipline.md)
   - Git 分支与提交：[git-workflow.md](../../rules/common/git-workflow.md) + [GITLAB_FLOW.md](../GITLAB_FLOW.md)
   - 安全基线：[security.md](../../rules/common/security.md)
   - 测试规范：[testing.md](../../rules/common/testing.md)
3. **多语言与技术栈专用模块**：
   - **TypeScript / Node / Preact**：[coding-style.md](../../rules/typescript/coding-style.md)、[security.md](../../rules/typescript/security.md)、[testing.md](../../rules/typescript/testing.md)
   - **Java / Vue / UniApp 多栈规则**：[stack-java-vue-uniapp.md](../../standards/modules/stack-java-vue-uniapp.md)
   - **横向专项规范模块**（按需引用，不入常驻上下文）：[architecture-patterns.md](../../standards/modules/architecture-patterns.md)、[coding-craftsmanship.md](../../standards/modules/coding-craftsmanship.md)、[product-requirements.md](../../standards/modules/product-requirements.md)、[resource-governance.md](../../standards/modules/resource-governance.md)、[ui-ux-discipline.md](../../standards/modules/ui-ux-discipline.md)

---

## 7. 临时脚本、缓存与产出物清理治理

1. **位置强隔离**：临时脚本、测试截图、中间缓存只允许落在 `.tmp/`、`.tmp-shots/` 或系统临时目录，禁止直接堆放在仓库根目录。
2. **忽略规则与发布白名单三重保护**：
   - [.gitignore](../../.gitignore) 屏蔽 `.vitest/`、`.tmp/`、`.logs/`、`coverage/` 等运行时目录；
   - [package.json](../../package.json) 通过 `files` 白名单精确控制 `npm pack` / 发布产物内容，杜绝测试缓存或临时脚本打进 npm tarball。
3. **构建期自动清旧产物**：
   - `npm run build` 自动调用 [cleanup-dashboard-legacy.mjs](../../scripts/workflow/cleanup-dashboard-legacy.mjs) 清除废弃 SPA 资源（曾实测清除 1.24 MB 冗余文件）；
   - [build-pages.mjs](../../scripts/docs/build-pages.mjs) 自动清理已移除文档对应的旧 `docs/pages/*.js`。
4. **门禁守卫与周期清理**：[docs-health.mjs](../../scripts/workflow/docs-health.mjs) 检查根目录残留 placement 与变更文件大小上限（配合 [RESOURCE_GOVERNANCE.md](../RESOURCE_GOVERNANCE.md) 与 [resource-cleanup.md](../workflow/templates/resource-cleanup.md)）。
   - 发布前可用以下 PowerShell 命令自检并清理根目录常见构建时间戳/缓存残留：

```powershell
# 检查未跟踪临时文件并清理测试缓存目录
if (Test-Path .vitest) { Remove-Item -Recurse -Force .vitest }
git status --short
```

---

## 8. 多端应用与多宿主插件构建

核心理念：**「一个共享内核（Shared Kernel）+ 多层轻量适配壳（Thin Adapters）」**，所有端口复用同一套门禁、状态机与契约。

1. **Web / 桌面内嵌统一面板（Studio v6 + SEP-1865 MCP App）**
   - 源码在 `dashboard/mcp-app/`，由 [build-mcp-app.mjs](../../scripts/release/build-mcp-app.mjs) 编译为单文件零外链 HTML（同时产出 `dist/plugin-bundle/dashboard-app.html` 与 `dist/dashboard/spa/index.html`），同时服务于浏览器 HTTP 访问与 AI IDE 内嵌渲染（详见 [UNIFIED_STUDIO_ARCHITECTURE.md](UNIFIED_STUDIO_ARCHITECTURE.md)）。
2. **10 平台共享内核原生插件 ZIP**
   - [build-plugin-bundles.mjs](../../scripts/release/build-plugin-bundles.mjs) 编译独立 ESM bundle；
   - [build-platform-plugins.mjs](../../scripts/release/build-platform-plugins.mjs) 依托 [SharedKernel.ts](../../src/plugins/SharedKernel.ts) 与 [AgentPluginManifest.ts](../../src/adapters/AgentPluginManifest.ts) 一键装配 10 个宿主平台离线插件 ZIP 及 `SHA256SUMS.txt`。
3. **伴生 npm 子包与 IDE / Skill 产物**
   - 伴生子包：`packages/dsh-scale/`、`packages/opencode-scale/`、`packages/magpie-scale/`（由 `npm run build:subpackages` 构建，原生 ABI 兼容性由 [check-dsh-plugin-abi.mjs](../../scripts/qa/check-dsh-plugin-abi.mjs) 与 [check-native-abi.mjs](../../scripts/workflow/check-native-abi.mjs) 校核）。
   - IDE 扩展与跨端技能包：`vscode-extension/` 与 `skills-pack/`（由 [build-skill-pack.mjs](../../scripts/workflow/build-skill-pack.mjs) 打包校验）。
4. **跨 OS 脚本双轨兼容**：核心构建与发布逻辑沉淀为跨平台 Node `.mjs`，入口按需要提供 PowerShell `.ps1` 与 Shell `.sh`。
- **相关文档**：[AGENT_ECOSYSTEM.md](../AGENT_ECOSYSTEM.md)、[DSH_PLUGIN_CAPABILITY_MATRIX.md](../DSH_PLUGIN_CAPABILITY_MATRIX.md)、[MCP_COMPLIANCE.md](../MCP_COMPLIANCE.md)

---

## 9. 发版上线标准全流程

完整发版指南见 [RELEASE_DEPLOYMENT.md](RELEASE_DEPLOYMENT.md)、[RELEASE_READINESS.md](../RELEASE_READINESS.md)、[V1.0_READINESS.md](../V1.0_READINESS.md) 与 [.scale/skills/release/SKILL.md](../../.scale/skills/release/SKILL.md)。

1. **全栈质量门禁**：静态检查优先（`typecheck` → 平台 LSP 静态扫描 → `node --check`、`tsc -p dashboard/mcp-app/tsconfig.json --noEmit`、`lint`）、全量单元测试（`npm test`）、4 套 Playwright 真实浏览器 E2E（[knowledgeViewUi.test.ts](../../tests/dashboard/knowledgeViewUi.test.ts)、[studioV2Ui.test.ts](../../tests/dashboard/studioV2Ui.test.ts)、[studioRealE2e.test.ts](../../tests/dashboard/studioRealE2e.test.ts)、[studio100xE2e.test.ts](../../tests/dashboard/studio100xE2e.test.ts)）、Hybrid AI E2E 录制回放与跨 OS 就绪诊断（`scale qa hybrid`、`scale qa os-readiness`、`scale qa audit`）、专项安装/包体烟测（`eval:golden`、`smoke:setup`、`smoke:install` 含 Windows 临时目录句柄容错、`smoke:agent-install`、`smoke:workbuddy`、`smoke:package`、`smoke:tarball`）、伴生子包构建与 `npm audit --omit=dev --audit-level=high`。
2. **四阶段交付硬卡点与桌面打包前四门禁**（跨仓通用细则与自动审计脚手架见伴生库 `maple-skills` 的 `maple-dev-playbook` v2.4 / `computer-use-and-e2e` v1.1）：
   - **开发提交前**：类型检查 + 平台 LSP 扫描 + `node --check` + 关键路径回归（0 错误、控制台零异常）；
   - **多端构建期**：绝不只信 Dev Server 热更新，必跑全部目标端生产构建 + 平台红线（CF 单文件 `<25 MiB` / 小程序主包 / 桌面四门禁：种子库 `wal_checkpoint(TRUNCATE)` + `VACUUM` 清洗 → 符号链接零残留 → 内置 `node`/`sharp`/`ffmpeg` 打包内真烟测 → 黑名单瘦身 + NTFS 冒号/0 字节分片拦截）；
   - **部署发布期**：鉴权校验 + Preview 并发边界验收（`OPTIONS` CORS、缺参 `400`、实时帧字段、SEO/PWA、二进制直链 `HEAD` + `Content-Type`）；桌面端须在剥离 `.env`、极简 `PATH`、临时 `LOCALAPPDATA` 的干净孤立态启动 Release `.exe` 并核验退出后进程树零残留；
   - **发版收尾**：版本三方一致 + Changelog + 附注 Git Tag（`ls-remote` 复核）+ `SHA256SUMS.txt` 可回滚闭环。
3. **版本三方一致与衍生同步**：
   - [check-site-sync.mjs](../../scripts/release/check-site-sync.mjs) 硬校验 `package.json#version === docs/releases.js#current === CHANGELOG.md 最新版本段与日期`；
   - 更新 [catalog/source.json](../../catalog/source.json) 后运行 `npm run marketplace:sync`（[sync-marketplace.mjs](../../scripts/sync-marketplace.mjs)），再运行 `npm run build` 与 [verify-release-manifest.mjs](../../scripts/release/verify-release-manifest.mjs)。
4. **只读预演与一键幂等发布**：

```powershell
# 1. 本地只读预演（工作区干净后执行）
powershell -NoProfile -ExecutionPolicy Bypass -File "scripts/release/local-release.ps1" --dry-run

# 2. 正式全量发版（打包 + npm 发布 + 打 Tag + 推 GitHub + GitHub Release + post-publish smoke；Gitee 同步已解耦，由 Agent 单独执行）
powershell -NoProfile -ExecutionPolicy Bypass -File "scripts/release/local-release.ps1" --full-tests
```

相关发布脚本：[local-release.ps1](../../scripts/release/local-release.ps1)、[local-release.mjs](../../scripts/release/local-release.mjs)、[sync-gitee-releases.mjs](../../scripts/release/sync-gitee-releases.mjs)、[post-publish-smoke.mjs](../../scripts/release/post-publish-smoke.mjs)。

---

## 10. 数据统计、遥测与可观测性

所有数据均坚持**实测驱动、禁止伪造、外网失败优雅降级**：

1. **官网访问统计（站点脉搏）**：[docs/index.html](../index.html) 与 [docs/site.js](../site.js) 接入 Vercount（PV / UV / 总访问），主端点不可用自动回退国内端点，双端失效仅显示中性占位 `—`，不阻塞页面功能。
2. **提示词效果与质量遥测**：[PromptTelemetryStore.ts](../../src/prompts/PromptTelemetryStore.ts) 本地记录模板执行次数与通过率。
3. **研发性能基线趋势**：[performance-trend.csv](../../performance-trend.csv)、[PERFORMANCE_BASELINE.md](../PERFORMANCE_BASELINE.md)、[wave3-benchmark.mjs](../../scripts/performance/wave3-benchmark.mjs)、[measure-gates.sh](../../scripts/performance/measure-gates.sh)。
4. **运行时证据、成本账本与路线图进度**：[RUNTIME_EVIDENCE.md](../RUNTIME_EVIDENCE.md)、[WORKFLOW_EVAL.md](../WORKFLOW_EVAL.md)、[SHADOW_REPLAY_LEDGER.md](../workflow/SHADOW_REPLAY_LEDGER.md)；官网 `#milestoneSync` 通过公开 GitHub REST API 只读展示路线图进度。

---

## 11. 开源与非开源（商业闭源）项目规范

### 开源 / 制品免费+源码商用授权模式规范
1. **清晰许可协议边界**：本仓库采用 [LICENSE](../../LICENSE)（SCALE Engine Community License v2.0）——**已发布制品（npm 包、Release 离线包、`dist/` 产物、文档站）商业使用免费且无需申请；源码二次商用、闭源衍生分发或白标托管需获取书面付费授权**；所有情形均须保留署名与上游链接。
2. **统一作者信息与双官网隔离**：
   - README 顶部固定三行信息块（作者 + 上游仓库 / 许可证 / 作者官网 + 项目官网 + 商业授权），严格区分**作者官网**（`https://scale-os.hongmaple.top/`）与**项目官网**（`https://hongmaple0820.github.io/scale-engine/`），由 [check-site-sync.mjs](../../scripts/release/check-site-sync.mjs) 自动拦截混用。
   - 作者统一署名「鸿枫 / hongmaple」，商业授权邮箱 `2496155694@qq.com`、微信 `mapleCx330`、QQ `2496155694`、QQ 技术交流群 `628043364`（仅限技术交流），搭配 X / B 站 / 微信公众号「鸿枫技术栈」。
   - 开源协作指南见 [CONTRIBUTING.md](../../CONTRIBUTING.md) 与 [COMMUNITY.md](../COMMUNITY.md)。

### 非开源 / 闭源商业项目额外硬规范
1. **敏感边界与默认最小暴露**：`.env*`、`secrets/`、私钥与客户数据严禁入库；本地后台与 Dashboard 默认绑定回环地址 `127.0.0.1`（详见 [DASHBOARD_NETWORK_SECURITY.md](DASHBOARD_NETWORK_SECURITY.md)），开启远程监听必须显式声明并配置鉴权。
2. **依赖与供应链审计**：发版或客户交付前必须跑通高危漏洞审计（`npm audit --omit=dev --audit-level=high`）及许可证审计（[DEPENDENCY_AUDIT.md](../DEPENDENCY_AUDIT.md)），防范未审查 Copyleft 传染风险。
3. **沙箱拦截与内外文档隔离**：高危命令和秘密字面量通过 Shield 预拦截，保留完整审计日志（[SANDBOX_AUDIT.md](../SANDBOX_AUDIT.md)）；对外发布的文档与制品禁止泄露本机路径、内网地址或测试账号。

---

## 12. 产品推广宣传与增长闭环

把推广当成**随版本自动构建、同源校验的工程资产**：

1. **官网即零跳出转化阵地**：静态官网（[docs/index.html](../index.html)、[docs/site.js](../site.js)、[docs/releases.js](../releases.js)）内嵌站内文档阅读器 `#doc/<slug>`、双语深浅主题切换、GitHub Milestones 路线图及聚合 GitHub + Gitee Issues 的真实在线留言板 `#guestbook`。
2. **单一源市场清单与双平台分发**：通过 [catalog/source.json](../../catalog/source.json) + [sync-marketplace.mjs](../../scripts/sync-marketplace.mjs) 自动生成多平台市场元数据与双语展示页（[LISTING.md](../../catalog/LISTING.md)、[LISTING.en.md](../../catalog/LISTING.en.md)，流程见 [MARKETPLACE_CATALOG.md](MARKETPLACE_CATALOG.md)），同步覆盖 GitHub、Gitee、npm、npmmirror 与 `npx` 零门槛体验。
3. **技术内容与实证案例矩阵**：
   - 长文宣传底稿：[promote-article-v2.md](../promote-article-v2.md)、[promote-article-v3.md](../promote-article-v3.md)、[agentmemory-deep-dive.md](../../articles/agentmemory-deep-dive.md)；
   - 案例与演示工程：[monorepo-scale-engine.md](../case-studies/monorepo-scale-engine.md)、[multi-repo-governance.md](../case-studies/multi-repo-governance.md)、[RELEASE_AND_DEMO_SUMMARY.md](../RELEASE_AND_DEMO_SUMMARY.md)、`examples/demo-projects/agent-governance-demo/`；
   - 微信公众号「鸿枫技术栈」二维码源图位于本仓 `image/wechat-public.jpg`（官网静态目录副本放 `docs/assets/`），官网展示时禁用 `loading="lazy"`。
   - 跨项目可复用技能包与 `maple-skills` 插件见 [hongmaple0820/skills](https://github.com/hongmaple0820/skills)，可通过 `scale skill audit --package-dir <path>` 校验质量门禁。

---

## 13. 全流程阶段 × 关键文档 / 脚本速查总表

| 阶段 | 核心产出 / 门禁动作 | 关键路径 |
| :--- | :--- | :--- |
| **1. 调研立项** | 竞品对比、论文转检查、外部引用入账 | [EXTERNAL_REFERENCES.md](../EXTERNAL_REFERENCES.md)、[competitive-comparison.md](../workflow/competitive-comparison.md) |
| **2. 产品对齐** | 歧义采访、场景矩阵、EARS+ 规格 | [PROMPT_OPTIMIZATION.md](../workflow/PROMPT_OPTIMIZATION.md)、[SCENARIO_MATRIX.md](../SCENARIO_MATRIX.md)、[mini-prd.md](../workflow/templates/mini-prd.md) |
| **3. 方案权衡** | Spike 实测、Arena 对照、ADR 留痕 | [01-ARCHITECTURE.md](../01-ARCHITECTURE.md)、[06-DECISIONS.md](../06-DECISIONS.md)、[ArenaWorkflow.ts](../../src/prompts/ArenaWorkflow.ts) |
| **4. 规范与多源** | 分层规则、Token 瘦身、多供应商容错 | [constitution.md](../../standards/constitution.md)、[stack-java-vue-uniapp.md](../../standards/modules/stack-java-vue-uniapp.md)、[provider-rehearsal.mjs](../../scripts/workflow/provider-rehearsal.mjs) |
| **5. 多端与清理** | 共享内核多宿主包、SPA 构建、残留清零 | [UNIFIED_STUDIO_ARCHITECTURE.md](UNIFIED_STUDIO_ARCHITECTURE.md)、[cleanup-dashboard-legacy.mjs](../../scripts/workflow/cleanup-dashboard-legacy.mjs)、[RESOURCE_GOVERNANCE.md](../RESOURCE_GOVERNANCE.md) |
| **6. 发版与统计** | 全栈烟测、三方版本门禁、Vercount / 遥测 | [RELEASE_DEPLOYMENT.md](RELEASE_DEPLOYMENT.md)、[check-site-sync.mjs](../../scripts/release/check-site-sync.mjs)、[local-release.ps1](../../scripts/release/local-release.ps1) |
| **7. 合规与推广** | Community License v2.0、双官网校验、商店清单 | [LICENSE](../../LICENSE)、[catalog/source.json](../../catalog/source.json)、[promote-article-v3.md](../promote-article-v3.md) |

---

## 模块影响

- `docs/guides/END_TO_END_PROJECT_PLAYBOOK.md` — 新增端到端研发、调研、多供应商、多端构建、清理、发版统计与开源/闭源推广标准手册
- `docs/README.md` — 在「仓库维护入口」索引表登记本手册入口
