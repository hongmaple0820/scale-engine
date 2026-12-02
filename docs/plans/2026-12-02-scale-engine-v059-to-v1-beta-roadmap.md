# SCALE Engine v0.59 → v1.0 Beta 校准版实施路线图

> **文档定位**：本文档为 SCALE Engine 下一阶段的**规划与执行蓝图（Planning & Execution Blueprint）**，用于收敛阶段目标、安全边界、验收口径与非目标清单；文中列出的待办能力、Benchmarks 与发布门禁均属计划项，**不代表当前代码库已全部完成**。

---

## 一、基线快照（基于本地 `master` 实测）

| 维度 | 当前实测状态 | 说明 |
| --- | --- | --- |
| `master` HEAD | `7e8e451c5fee43e41bd82812586edb95f38a906c` | 本次路线图校准所依据的代码基线 |
| 主包版本 | `@hongmaple0820/scale-engine@0.58.0` | `package.json`、README 徽章与 `CHANGELOG.md` 当前对齐 `0.58.0` |
| 伴生插件 | `packages/dsh-scale` | 已接入 `release:check` 与 `.github/workflows/publish.yml` |
| VS Code 扩展 | `vscode-extension/package.json` (`0.45.0`) | 停留在早期 TreeView 形态，本次显式与主包 `v1.0 Beta` 门禁解耦 |

---

## 二、已锁定决策（5 项 `/grill-me` 拍板结论）

| 编号 | 决策主题 | 锁定结论 |
| --- | --- | --- |
| **D1** | **范围与 UI 优先级** | **严格冻结新 UI / 新面板开发**（Antigravity Sidecar / MCP App 等内嵌面板延后至 `v1.0 Beta` 之后），资源全速投入 P0–P4 核心可靠性与可验证闭环。 |
| **D2** | **阶段 1 改造深度** | **按 `7e8e451c` 实测差量推进**：`1.1` 补齐 `scale verify` 结构化事件强契约与 `0/0` 假通过防绕过；`1.2` 补项目配置级单条规则启用/禁用/严重等级覆盖与回归语料；`1.3` 完整落地 Dashboard 绑定操作者 + 请求指纹 + TTL 防重放的高风险二次确认与审计。 |
| **D3** | **阶段 2 安全边界** | **严格隔离门禁**：仅 Docker Runner 产出且通过 Artifact Manifest / SHA-256 核验的证据才可晋级为 `approved-blocking`；无 Docker 本地环境允许运行协议/契约测试及显式标记为非晋级的 `dry-run`；任何规则晋级生产 Hook **必须经过人工显式批准**并附带完整回滚链。 |
| **D4** | **阶段 3 Benchmark 方案** | **仓库内自包含真实结构 Fixture**：在仓库内固化 3 个自包含代表项目（Node/TS、Python/pytest、轻量全栈 Monorepo，免外部数据库与外网依赖），每项目 3–5 个带真实测试与缺陷陷阱的工程任务 × 每组 3 轮 A/B 对照，自动归档原始证据、分列真实与估算 Token，并计算 `Governance Net Benefit` 报告。 |
| **D5** | **阶段 4 版本节奏与附属包** | **两段式发布**：完成 P0-1 / P0-2 / P0-3 后先发布 `0.59.0`（稳定性与闭环里程碑）；完成真实项目 Benchmark 与完整 Release Gate（含发布后 npm Registry 安装回测与 `dsh-scale` provenance）后再发布 `1.0.0-beta.1`。`vscode-extension`（`0.45.0`）显式标记为独立/暂停维护，不阻塞主包门禁。 |

---

## 三、代码现状校准（`7e8e451c` 已落地 vs 真实剩余缺口）

原路线草案部分描述滞后于最新 `master`。下表基于对 `7e8e451c` 源码的逐文件核查结果，避免重复建设并锁定真正的工程断层：

| 领域 | `7e8e451c` 已落地现状 | 真实剩余缺口（本路线图实际改造点） |
| --- | --- | --- |
| **1.1 `PrematureDoneDetector`** | `src/guardrails/verificationCommands.ts` 与 `src/guardrails/detectors.ts` 已落地 `#36`：优先读取 `.scale/verification.json`、支持 20 个 Shell/PowerShell/cmd 别名，并结合 `RuntimeEvidenceLedger` 与 `verification.recorded` 判定。 | 1. `scale verify` 统一产出强契约 `verification.completed` 事件（含真实命令、退出码、时间戳、摘要）；<br>2. 非 `scale verify` 路径与测试 `0/0` 假通过、时间窗口绕过的强校验；<br>3. `PrematureDoneDetector` 优先消费结构化验证事件。 |
| **1.2 `SecretLeakDetector`** | `src/guardrails/advancedDetectors.ts` 已落地 `#35`：高置信规则（AWS/私钥/OpenAI/GitHub PAT/带键名凭据）保持 `block`，40+ 字符泛化规则去掉 `/` 并降级为 `warn`，支持 `SCALE_SECRET_LEAK_MODE=block\|warn\|off`。 | 1. 缺乏项目配置级（非仅全局环境变量）的单条规则启用/禁用与严重等级覆盖；<br>2. 补齐 Windows 路径、长 URL、长 `import`、lockfile 片段的回归测试语料。 |
| **1.3 Dashboard 二次确认** | `src/dashboard/DashboardSecurity.ts` 已实现 Host/Origin 校验、Admin/Scoped Token、Scope 路由、固定窗口限流与请求级审计日志。 | **100% 真实缺口**：缺少绑定操作者（principal）、绑定具体操作与参数指纹、短 TTL、一次性防重放的高风险操作二次确认协议，以及拒绝/成功操作的全量脱敏审计记录。 |
| **2. Shadow Replay 闭环** | `src/evolution/ShadowReplayOrchestrator.ts` 已实现非符号链接校验、1 MiB 上限、SHA-256 摘要校验、输出与协议一致性核验；`src/evolution/RuleMaturity.ts` 已提供阶段跃迁纯函数；`src/cli/shadowReplayCommands.ts` 提供只读查询。 | **零件齐全、链路断开**：<br>1. `shadowReplayCommands.ts` 只有只读 `list` / `show`，缺乏调度与执行编排入口；<br>2. Replay Ledger 结果未接入 `RuleMaturityStore`（无自动计次、误报率聚合、按 `failureId` 去重防刷）；<br>3. 人工审核、Candidate Hook、Approved Blocking Hook 与 Rollback Manager 尚未串成端到端闭环。 |
| **4. Release Engineering** | `scripts/release/generate-release-manifest.mjs` 已接入 `npm run build`（自动校验 `README.md` / `README.en.md` / `CHANGELOG.md` / `dsh-scale` peer 范围与 Git SHA）；`.github/workflows/publish.yml` 已接入 `npm run release:check`。 | 1. 核验 `scale version --json` 与 Manifest 字段的完整性与契约文档；<br>2. 补齐发布后从 npm Registry 实际拉取安装回测；<br>3. 为 `packages/dsh-scale` 发布补充 `--provenance`；<br>4. 明确 `0.59.0` 与 `1.0.0-beta.1` 的双阶段 tag/门禁规则及 `vscode-extension` 独立说明。 |

---

## 四、五阶段实施路线与验收标准

### 阶段 0（P0-1）：Master 稳定性验收与旧 PR 清理

- **目标**：确认 `master` 最新提交（`7e8e451c5fee43e41bd82812586edb95f38a906c`）合入后的全部远端检查真实可用，而非仅依赖 PR #103 合并前绿灯。
- **执行清单**：
  - **0.1 核查合并后 CI**：Source CI、Coverage、Published Package Gate、Shadow Replay Runner Image、Docker Integration、SBOM / Provenance / 签名验证、Node 22/24 × Ubuntu/macOS/Windows Guardrails。
  - **0.2 核对历史 PR（#94–#99）**：逐一对比代码差异，区分「已被 #103 完整覆盖」「已无独立价值」「测试修复已并入最终代码」「仍含未合入增量」四类，**禁止未核对 diff 直接关闭**。
- **工具链说明**：若执行环境无本机 `git` / `gh` CLI，采用只读 GitHub API 核查远端 Check Runs 与 PR Diff，关闭操作整理清单后交由维护者确认执行。
- **验收标准**：
  - `master` 全部必需检查通过，不存在未解释失败；
  - PR #94–#99 与 `master` 代码关系清晰；
  - 产出 `MASTER_INTEGRATION_REPORT.md` 与可安全关闭 PR 清单。

---

### 阶段 1（P0-2）：治理拦截准确性（实测差量版）

- **1.1 验证证据链与 `PrematureDoneDetector` 加固**
  - 为 `scale verify` 统一定义并写入 `verification.completed` 结构化事件（记录真实命令、Profile、退出码、耗时、时间戳与证据摘要）。
  - 强化 `PrematureDoneDetector`：优先消费 `verification.completed` 与 `.scale/verification.json` 矩阵命令，封堵“无用例运行（`0/0`）或编辑后未重跑的假通过”。
- **1.2 `SecretLeakDetector` 项目级规则治理**
  - 在项目配置中支持单条规则的启用、禁用与严重等级覆写（覆盖默认 `block` / `warn` 行为），避免只能靠全局环境变量一刀切。
  - 补充 Windows 路径、长 URL、长 `import` 语句、lockfile 哈希片段的回归测试套件。
- **1.3 Dashboard 高风险操作二次确认协议**
  - 为高风险变更端点（服务重启/重载、策略与治理配置变更、规则晋级/回滚、外联集成与桥接管理等）引入短期一次性的 Confirmation Challenge：
    - 绑定操作者身份（principal）与具体操作指纹（method + path + canonical payload hash），禁止将 A 操作的确认复用至 B 操作；
    - 强制短 TTL 过期、一次性消费（防重放与并发重复提交）；
    - 所有拒绝与成功事件落审计日志，严禁凭据、Bearer Token 或 Challenge 原文明文落盘。
- **阶段 1 验收表**：

| 指标 | 验收要求 |
| --- | --- |
| 普通文件路径 / URL / lockfile | 零高置信规则误阻断，回归语料全通过 |
| PowerShell 与自定义 Profile 验证 | 正确识别并匹配 `.scale/verification.json` |
| 虚假验证 / `0/0` 假通过 | 无有效成功证据一律阻断完成 |
| Dashboard 未授权 / 越权请求 | 全部返回拒绝并留存脱敏审计记录 |
| 高风险二次确认 | 严格绑定操作者与请求指纹；过期、跨操作复用、重放均被拒绝 |

---

### 阶段 2（P0-3）：Shadow Replay 端到端闭环

- **端到端链路**：
  `Failure Capture` → `Candidate Generation` → `Human Review (Accept/Reject)` → `Docker Shadow Replay` → `Evidence Attestation` → `False Positive Evaluation` → `Rule Promotion Gate` → `Approved Blocking Hook` / `Rollback Manager`
- **重点模块与职责**：

| 模块 | 核心任务 |
| --- | --- |
| `Replay Scheduler` | 任务队列、并发限制、单任务超时、可控重试与 `failureId` 去重 |
| `Replay Executor` | 封装隔离执行（生产晋级路径强制走 Docker Runner；无 Docker 本地仅支持显式标记为非晋级的 `dry-run`） |
| `Replay Comparator` | 对比失败基线与注入候选规则后的拦截/放行及测试结果差异 |
| `Evidence Verifier` | 校验输入摘要、Artifact Manifest、SHA-256、Runner 协议输出与防篡改证明 |
| `False Positive Evaluator` | 统计命中数、误报率、漏报及对正常用例的回归影响 |
| `Rule Promotion Gate` | 校验成熟度门槛 + Docker 来源证据 + 人工批准签字，控制 `shadow → candidate-hook → approved-blocking` 跃迁 |
| `Rollback Manager` | 一键/自动回滚生产 Hook 并恢复策略快照，记录完整执行与回滚审计 |

- **必测安全红线**：
  1. Runner 不可访问宿主机未授权路径；
  2. 输入路径禁止通过符号链接（symlink）绕过隔离限制；
  3. 输出证明必须可追溯至经 SHA-256 锁定且实际执行的输入；
  4. 伪造或非 Docker 来源的 Artifact 不得通过 Rule Promotion Gate；
  5. Replay 失败或超时绝对不可污染生产策略或现行 Hooks；
  6. 同一 `failureId` 重复 Replay 不可重复累加晋级命中证据；
  7. 触发回滚后，生产策略与 Hook 状态必须精确恢复至晋级前基线。
- **阶段 2 核心验收**：
  - 跑通 1 个完整真实案例闭环（Agent 报错 → Failure Capture → 候选规则 → 人工接受 → Docker Shadow Replay → 有效性与误报验证 → 人工批准 → Hook 生效 → 验证可回滚）。

---

### 阶段 3（P0）：真实项目 A/B Benchmark

- **3.1 三类自包含代表性测试夹具（仓库内固化）**
  - **Fixture A（Node.js / TypeScript）**：覆盖 npm 构建、单元测试、依赖治理与小步修改验证；
  - **Fixture B（Python / pytest）**：覆盖跨语言支持、虚拟环境识别、自定义 `.scale/verification.json` 验证命令；
  - **Fixture C（轻量全栈 Monorepo）**：覆盖多模块依赖、Context Budget、CodeGraph 与跨包变更治理。
  - 每个 Fixture 设计 3–5 个含明确缺陷陷阱与真实单测门禁的工程任务，不依赖外部数据库或外网服务。
- **3.2 A/B 对照实验设计**
  - **A 组（Baseline）**：Agent 原生工作流（不启用 SCALE 治理）；
  - **B 组（SCALE Enabled）**：相同模型、相同任务、相同初始 Git 快照与一致的上下文/执行预算下启用 SCALE；
  - 每个任务重复 3 轮以控制随机性；**严格分列 API 返回的真实 Token 与本地估算 Token**，禁止混用。
- **3.3 核心度量指标**
  - `pass@1`、`pass@3`、`Fake Completion Rate`（虚假宣称完成率）、`Human Correction Rate`、`Tool Calls`、`Token Consumption`（真实 / 估算分列）、`Rework Rate`、`Verification Coverage`、`False Positive Rate`、`Task Completion Time`。
  - **核心综合指标**：
    `Governance Net Benefit = 治理减少的返工、错误与人工纠偏成本 − 治理本身的 Token、耗时与操作成本`
- **3.4 自动化 Benchmark 归档目录（计划结构）**：
  - `.scale/benchmarks/` 下按 `baseline/`、`scale-enabled/`、`comparisons/`、`raw-evidence/` 与 `reports/`（`benchmark-summary.md`、`token-analysis.md`、`failure-analysis.md`、`governance-roi.md`）组织产物。

---

### 阶段 4（Release Engineering）：`0.59.0` 与 `1.0.0-beta.1` 两段式发布

- **里程碑切分**：
  1. **`v0.59.0`（可信内核与闭环里程碑）**：在 P0-1（Master 验收）、P0-2（治理精度与二次确认）、P0-3（Shadow Replay 闭环）全部完成后发布，验证全套发布链运转正常。
  2. **`v1.0.0-beta.1`（公开 Beta 里程碑）**：在阶段 3 三类项目 A/B Benchmark 与完整 Release Gate 通过后发布。
- **Release Engineering 补齐项**：
  - **Release Manifest 校验强化**：核验 `scale version --json` 输出、npm tarball 内置 `dist/release-manifest.json` 的精确 Commit SHA 与 `dsh-scale` peer 兼容性；README / CHANGELOG / `package.json` 不一致时 CI 阻断。
  - **完整 Release Gate**：涵盖 Lint、Typecheck、Unit/Integration Tests、Coverage、Windows Guardrails、Security Audit、Install Smoke、Provider Contract Tests、Golden Eval、Dashboard Smoke、`packages/dsh-scale` Build/Test/Pack（含 `--provenance`）、npm Tarball Install Test、**发布后 npm Registry 实际拉取安装回测**。
  - **`vscode-extension` 定位**：明确标注 `vscode-extension`（`0.45.0`）当前处于独立暂停维护状态，不纳入主包 v1.0 Beta 发布门禁。
- **v1.0 Beta 准入清单**：
  1. 三类自包含代表性项目具备可复现的完整 A/B 验收报告；
  2. 安装、升级、迁移、CLI 与 Dashboard 核心流程（含二次确认）验证通过；
  3. Failure Learning 人工审核流程完整；
  4. Shadow Replay 具备真实 Docker 执行与 SHA-256 可校验晋级/回滚证据；
  5. 高风险治理门禁通过安全回归测试；
  6. `README.md` 与 `README.en.md` 版本及能力口径一致；
  7. 所有对外质量与效率结论均对应可溯源的 Benchmark 原始报告。

---

## 五、明确非目标（暂不做的事情）与风险登记

### 明确非目标（v1.0 Beta 前严格冻结）
- 暂不新增更多 Agent 平台适配器；
- 暂不批量新增 Skills；
- 暂不扩大 Dashboard UI 页面，暂不开发 Antigravity Sidecar / MCP App / IDE 嵌入式可视化面板；
- 暂不新增未经过 Benchmark 证明价值的治理模块；
- 不将“Shadow Replay 组件存在”宣传为“自主规则进化闭环已完成”；
- 在三类项目真实 A/B Benchmark 完成前，不对外宣传任何具体百分比的 Token 节省或幻觉降低数据。

### 关键风险与缓解
- **阶段 3 排期与 API 成本风险**：三类项目 × 多任务 × 3 轮 A/B 对照的执行与复核成本高，不可按理想化“20 天全包”倒排；采用仓库内免外网/免数据库的自包含 Fixture，先把单任务耗时与开销控制住再扩任务数。
- **本地工具链缺口风险**：当前 Windows 开发环境默认 `PATH` 中缺少 `git`、`gh`、`docker`；本地聚焦单元测试、类型检查、协议/契约测试与非晋级 `dry-run`，远端检查与 Docker Runner 实测依赖 CI 或配置好容器环境的节点。

---

## 六、附录：多 Agent 插件化与可视化面板备忘（供 Beta 后评估）

- **为何 Antigravity 中可见 `SCALE Engine Standards` 插件面板**：`src/standards/GlobalStandardsManager.ts` 在同步全局规范时会按 Antigravity 原生插件目录结构生成 `~/.gemini/config/plugins/scale-engine/`（含 `plugin.json`、`rules/AGENTS.md`、`hooks.json`、`scripts/antigravity-gate.mjs` 与核心 `skills/`），Antigravity 的插件管理页自动读取 `plugin.json` 并展示可视化开关卡片；目前未包含 `sidecars/` 或 MCP App 交互视图。
- **Beta 后多宿主内嵌面板收敛路线**：待 `v1.0 Beta` 完成后，若需为多个 Agent 宿主提供统一的内嵌可视化交互面板，优先采用 **MCP Apps（SEP-1865）** 复用现有 `src/dashboard` 后端接口，辅以 VS Code Extension Webview（覆盖 VS Code 系 IDE），避免为每个 Agent 单独维护前端实现。
