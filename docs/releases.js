/*
 * 官网版本 / 路线图 / 更新日志的单一数据源。
 * 与 ROADMAP.md、CHANGELOG.md、package.json 保持一致：
 *  - current 必须等于根 package.json 的 version（官网用 [data-version] 绑定展示）。
 *  - 每条路线图与日志都同时提供 zh / en 文案，两侧键集合完全相等。
 *  - 每条 changelog 必须带 version；其中一条必须等于 current，供发版硬校验比对。
 *  - 状态用文本符号表达，不依赖颜色（released / active / planned）。
 */
window.SCALE_RELEASES = {
  product: 'SCALE Engine',
  current: '0.64.0',
  lastUpdated: '2026-12-31',
  roadmap: {
    now: [
      {
        id: 'install-first-mile',
        status: 'active',
        zh: {
          title: '交互式安装 / 更新 / 卸载体验升级',
          desc: '无参数入口与 install / update / uninstall 统一品牌横幅（版本、一句话价值、作者、作者官网、项目官网、协议）、编号步骤、默认项标记、执行前计划摘要与结果总结；非 TTY / --yes / --json 保持纯 JSON 契约。',
        },
        en: {
          title: 'Interactive install / update / uninstall upgrade',
          desc: 'The no-arg entry plus install / update / uninstall share one branded banner (version, one-line value, author, author site, project site, license), numbered steps, default markers, a plan summary and a result recap; non-TTY / --yes / --json stay pure JSON.',
        },
      },
      {
        id: 'site-roadmap',
        status: 'active',
        zh: {
          title: '官网路线图与更新日志',
          desc: '官网新增 #roadmap 与 #changelog 章节并进入顶部导航，版本、路线图与日志数据集中在 docs/releases.js，当前版本通过 [data-version] 与 package.json 绑定，中英双语与深浅主题一致。',
        },
        en: {
          title: 'Website roadmap & changelog',
          desc: 'New #roadmap and #changelog sections linked from the top navigation; versions, roadmap and log data live in docs/releases.js, the current version binds to package.json via [data-version], with matching zh/en copy and light/dark themes.',
        },
      },
      {
        id: 'studio-v6',
        status: 'released',
        zh: {
          title: 'Unified Studio v6 与三引擎闭环',
          desc: '单文件 Preact Studio v6、多宿主原生插件包、Shield 拦截 / Orchestrator 编排 / Cortex 进化三引擎，以及可验证、可复盘的交付门禁已随 v0.59.0 发布。',
        },
        en: {
          title: 'Unified Studio v6 & the three-engine loop',
          desc: 'Single-file Preact Studio v6, multi-host native plugin bundles, the Shield / Orchestrator / Cortex engines and verifiable, replayable delivery gates shipped in v0.59.0.',
        },
      },
    ],
    next: [
      {
        id: 'install-observability',
        status: 'planned',
        zh: {
          title: '安装第一公里可观测性',
          desc: 'doctor 覆盖 Node 版本、原生绑定 ABI、宿主配置备份与更新源连通性，给出可操作的修复建议，让首次安装失败一眼可见原因。',
        },
        en: {
          title: 'First-mile install observability',
          desc: 'doctor covers Node version, native binding ABI, host config backups and update-source reachability with actionable fixes, so a failed first install explains itself.',
        },
      },
      {
        id: 'verification-depth',
        status: 'planned',
        zh: {
          title: '验证深度自动化',
          desc: '把 EARS+ 验收条款编译为可执行检查，持续检测 spec 与代码漂移，并把金数据集评测纳入 CI。',
        },
        en: {
          title: 'Verification depth automation',
          desc: 'Compile EARS+ acceptance clauses into executable checks, continuously detect spec/code drift and bring golden-dataset evals into CI.',
        },
      },
      {
        id: 'changelog-automation',
        status: 'planned',
        zh: {
          title: '更新日志自动化',
          desc: '发版脚本从提交记录生成 CHANGELOG 草稿，并在发布前校验版本号与 package.json 及官网 releases.js 三方一致。',
        },
        en: {
          title: 'Changelog automation',
          desc: 'The release script drafts CHANGELOG entries from commits and verifies version parity across package.json and the website releases.js before publishing.',
        },
      },
    ],
    later: [
      {
        id: 'platform-plugins',
        status: 'planned',
        zh: {
          title: '更多 Agent 宿主与渠道适配',
          desc: '跟随主流 AI 编程宿主的插件规范变化，持续收敛 10+ 平台的共享内核与离线 ZIP 发布链路。',
        },
        en: {
          title: 'More agent hosts & channels',
          desc: 'Track plugin-spec changes across major AI coding hosts while converging the shared kernel and offline ZIP release pipeline for 10+ platforms.',
        },
      },
      {
        id: 'governance-roi',
        status: 'planned',
        zh: {
          title: '治理 ROI 度量',
          desc: '用运行时证据量化门禁、审查与进化引擎拦截的问题与节省的时间，让治理投入可被看见。',
        },
        en: {
          title: 'Governance ROI metrics',
          desc: 'Quantify the issues gates, reviews and evolution engines catch and the time they save from runtime evidence, so governance value becomes visible.',
        },
      },
    ],
  },
  changelog: [
    {
      version: '0.64.0',
      date: '2026-12-31',
      zh: {
        tag: '当前版本',
        added: [
          '新增 Workflow IR v1、Capability Manifest v1 与 WorkflowFacade 编译门面（ADR-0007 / WORKFLOW_IR_V1_SPEC.md），支持 P0–P3 权限校验、12 套跨行业 Outcome Profile × 3 档合规天花板、确定性互斥裁决与 .scale/workflow.lock.json。',
          '新增 Affected Test Graph v3 增量受影响测试运行器（npm run test:affected 与 G5-verify.sh --affected），全局配置变更时自动安全回退全量测试。',
          '接入 openai/plugins 原生 Codex Marketplace（.agents/plugins/marketplace.json + .codex-plugin/plugin.json），并在 GitGuardian 新增 .git/info/exclude 零污染托管段（scale uninstall 自动无痕回收，绝不篡改团队 .gitignore）。',
          'Unified Studio 落地 150ms 自适应瞬开、零依赖可打断 usePresence 原语（Drawer / ConfirmDialog / CommandPalette / ToastCard）与统一 CSS linear() 弹簧动效体系。',
        ],
        changed: [
          '全局宿主插件默认切换为 SharedKernel 共享内核模式，消除多宿主重复拷贝（保留 portable 离线选项）。',
          '16 个轻量 Agent Adapter 声明式收敛至 DeclarativeAdapters.ts；构建前置清零 84 个 dist/ 孤儿产物并彻底退役遗留 Vue SPA 与 vue/@vitejs/plugin-vue/echarts 依赖。',
          '移除 BootSplash 5.4s 人工强制等待（保留 ?boot=1 / Ctrl+K 1.8s 重播）并清零 styles.css 全部 transition: all。',
        ],
        fixed: [
          '消除 DashboardServer SSE 长连接与 Playwright 浏览器进程树句柄泄漏，补齐 ExternalCommand、ToolCapabilityRegistry、SkillHubManager 与 MemoryProviders/MemoryFabric 多级探测缓存。',
          'GitGuardian 放行 macOS 固定系统别名 /tmp -> /private/tmp（与 /var -> /private/var 并列），继续严格拦截任意项目内符号链接。',
        ],
      },
      en: {
        tag: 'Current',
        added: [
          'Added Workflow IR v1, Capability Manifest v1, and WorkflowFacade (ADR-0007 / WORKFLOW_IR_V1_SPEC.md) with P0–P3 permission validation, 12 cross-industry Outcome Profiles × 3 compliance ceilings, deterministic mutex arbitration, and .scale/workflow.lock.json.',
          'Added Affected Test Graph v3 incremental runner (npm run test:affected and G5-verify.sh --affected) with automatic full-suite fallback on global config changes.',
          'Added native openai/plugins Codex Marketplace manifests (.agents/plugins/marketplace.json and .codex-plugin/plugin.json) and GitGuardian .git/info/exclude zero-pollution managed blocks (cleaned automatically by scale uninstall without touching shared .gitignore).',
          'Delivered 150ms adaptive boot, zero-dependency interruptible usePresence transitions (Drawer / ConfirmDialog / CommandPalette / ToastCard), and unified CSS linear() spring motion tokens in Unified Studio.',
        ],
        changed: [
          'Defaulted global host plugin installs to SharedKernel mode to avoid duplicate per-host copies while keeping portable mode optional.',
          'Consolidated 16 lightweight shell adapters into DeclarativeAdapters.ts; purged 84 orphan dist/ artifacts before tsc and retired legacy Vue SPA files plus unused vue/@vitejs/plugin-vue/echarts devDependencies.',
          'Removed the 5.4s artificial BootSplash floor (keeping 1.8s ?boot=1 / Ctrl+K replay) and replaced all transition: all declarations in styles.css.',
        ],
        fixed: [
          'Eliminated DashboardServer SSE stream and browser process-tree handle leaks and added multi-layer probe caches across ExternalCommand, ToolCapabilityRegistry, SkillHubManager, and MemoryProviders/MemoryFabric.',
          'Allowed the fixed macOS /tmp -> /private/tmp system symlink alias alongside /var -> /private/var in GitGuardian while continuing to block arbitrary project symlinks.',
        ],
      },
    },
    {
      version: '0.63.0',
      date: '2026-12-29',
      zh: {
        tag: '稳定版',
        added: [
          '新增 Cortex Baseline-vs-Candidate 非退步晋升回测门禁（SkillPromotionBacktest.ts）、MemloomBridge 增强与 skills.lock.json 确定性刷新，并收紧工程规范基线。',
          'EngineeringStandards 新增 Ratchet 棘轮阻塞门禁，新增 WorkflowProfileResolver 与 .scale/workflow.profile.json 动态工作流画像解析。',
          '新增企业级 AGENTS/profile 脚手架（GovernanceTemplates）、三项静态质量门禁（verify-adr-upgrade / verify-copy-slop / verify-test-antipatterns）及 decision-adr-and-postmortem 技能。',
        ],
        changed: [
          'planning、code-review、tdd 三个内置技能升级至 v2.0.0 企业标准。',
          'local-release.mjs 精简为本地 git push 同步 gitee 分支与 Tag，移除已废弃的 sync-gitee-releases 脚本。',
        ],
        fixed: [
          '加固 post-publish-smoke.mjs 的 CDN 传播等待与重试逻辑，并修正 studio100xE2e 的 BootSplash 分离边界。',
          'studioV2Ui.test.ts 改为轮询异步 recordedActions，消除 CI 下的异步竞态失败。',
        ],
      },
      en: {
        tag: 'Stable',
        added: [
          'Added Cortex Baseline-vs-Candidate non-regression promotion backtest gate (SkillPromotionBacktest.ts), enhanced MemloomBridge, deterministic skills.lock.json refresh, and tightened engineering standards baseline.',
          'Added Ratchet blocking gate to EngineeringStandards plus WorkflowProfileResolver and dynamic .scale/workflow.profile.json resolution.',
          'Added enterprise AGENTS/profile scaffolding (GovernanceTemplates), three static quality gates (verify-adr-upgrade, verify-copy-slop, verify-test-antipatterns), and the decision-adr-and-postmortem skill.',
        ],
        changed: [
          'Upgraded built-in planning, code-review, and tdd skills to v2.0.0 enterprise standards.',
          'Simplified local-release.mjs to sync branches and tags to gitee via local git push and removed obsolete sync-gitee-releases script.',
        ],
        fixed: [
          'Hardened post-publish-smoke.mjs CDN propagation wait/retry logic and adjusted BootSplash detach margins in studio100xE2e.',
          'Updated studioV2Ui.test.ts to poll async recordedActions, eliminating CI race conditions.',
        ],
      },
    },
    {
      version: '0.62.0',
      date: '2026-12-25',
      zh: {
        tag: '稳定版',
        added: [
          '新增零依赖 Raw-mode TUI 终端交互提示、全局安装默认流程与完整生命周期 UX 测试，同步补齐安装-发版生命周期规范文档。',
          'Unified Studio 新增启动/分页骨架屏、界面视觉降噪、宿主插件一键修复 CTA 与 HTTP 安全响应头。',
          '官网新增全站跨文档搜索、窄屏折叠与内容驱动 i18n 防溢出导航、第一方 Worker 遥测 HUD 与 Shields.io Star 计数。',
          'local-release.mjs 接入单 Tag Gitee 同步（含前置远端 Tag 校验）并支持 --plan-only --json 纯 JSON 输出。',
        ],
        changed: [
          '全仓 189 个无保护裸 rmSync 测试清理点统一迁移至 tests/helpers/fs.ts#safeRmSync，消除 Windows 并行测试 EPERM/EBUSY 抖动。',
        ],
        fixed: [
          '修复 deepseek-tui 到 dsh 的宿主映射并注册 orca；修复 CI 下 verifySkillsLock 全局根误报、无头 Linux 干跑桥初始化失败与站点减动效校验作用域问题。',
          '修复 CloudSyncView 未保存草稿被父组件重渲染冲掉，以及 SkillMarketPanel 400ms 轮询/SWR 晚到回包锁死「重装覆盖」按钮或回退安装态的异步竞态。',
          'worktreeHygiene 测试夹具关闭 gc.auto / maintenance.auto 并改用精确对象集合比对，根治 Git 后台维护锁文件导致的计数漂移。',
        ],
      },
      en: {
        tag: 'Stable',
        added: [
          'Added zero-dependency raw-mode TUI prompts, global-install default flow, full lifecycle UX tests, and install-release lifecycle standard docs.',
          'Added boot/pagination skeletons, UI denoising, one-click plugin repair CTA, and HTTP security headers to Unified Studio.',
          'Added global search across docs and site sections, responsive narrow-screen & content-driven i18n nav overflow guards, first-party Worker telemetry HUD, and Shields.io star count.',
          'Wired single-tag Gitee release sync with preflight remote tag checks and pure JSON output for local-release --plan-only --json.',
        ],
        changed: [
          'Migrated all 189 remaining unprotected bare rmSync test cleanups across tests/ to tests/helpers/fs.ts#safeRmSync to eliminate Windows EPERM/EBUSY flakes.',
        ],
        fixed: [
          'Mapped deepseek-tui to dsh and registered orca in global install; fixed CI-safe verifySkillsLock global-root handling, headless Linux dry-run bridge init, and site quick-jump reduced-motion check scope.',
          'Guarded CloudSyncView dirty edits against parent re-renders and fixed SkillMarketPanel 400ms stage-polling / SWR race conditions that could lock or revert the reinstall button.',
          'Isolated worktreeHygiene object snapshots from Git background maintenance (gc.auto=0, maintenance.auto=false) using exact loose-object and pack set comparison.',
        ],
      },
    },
    {
      version: '0.61.1',
      date: '2026-12-19',
      zh: {
        tag: '稳定版',
        added: [
          '新增 scripts/release/build-companion-docs.mjs 单一来源生成器，为 dsh-scale / opencode-scale / magpie-scale 同步生成 R11 双语 README、结构示意图 SVG、二维码与 LICENSE。',
          'docs:health 新增 companion-plugin-hygiene 门禁，校验子包文档新鲜度、离线运行时完备性与产物零本机路径泄漏。',
          'interactiveHub 新增「安装/同步 10 平台原生插件」与「打开 Unified Studio」入口，README 置顶 30 秒按宿主速查表，CliBrand 页脚补齐社群出口。',
        ],
        changed: [
          '同步升版伴生包：@hongmaple0820/dsh-scale@0.1.4、@hongmaple0820/opencode-scale@0.1.1、@hongmaple0820/magpie-scale@0.1.1。',
        ],
        fixed: [
          '修复 @hongmaple0820/magpie-scale 独立安装缺失 offline/scale-mcp.mjs 导致的启动失败（切换 portable 模式），并清除 magpie-scale / opencode-scale 产物中的本机路径硬编码。',
          '修复 Shield Stop hook 在 Windows 并行测试下因冗余 git --version 探测引发的 ETIMEDOUT。',
        ],
      },
      en: {
        tag: 'Stable',
        added: [
          'Added scripts/release/build-companion-docs.mjs SSOT generator producing R11 bilingual READMEs, schematic SVGs, WeChat QR assets, and synced LICENSE files for dsh-scale, opencode-scale, and magpie-scale.',
          'Added companion-plugin-hygiene gate to docs:health checking companion doc freshness, standalone offline runtimes, and zero hardcoded local paths.',
          'Added native plugin sync and Studio launch actions to interactiveHub, a 30-second host selector table in READMEs, and community links in CliBrand footer.',
        ],
        changed: [
          'Bumped companion packages together: @hongmaple0820/dsh-scale@0.1.4, @hongmaple0820/opencode-scale@0.1.1, and @hongmaple0820/magpie-scale@0.1.1.',
        ],
        fixed: [
          'Fixed standalone @hongmaple0820/magpie-scale missing offline/scale-mcp.mjs (switched to portable mode) and stripped hardcoded local paths from magpie-scale and opencode-scale artifacts.',
          'Fixed Shield Stop hook git ETIMEDOUT flake on Windows by removing redundant git --version probing.',
        ],
      },
    },
    {
      version: '0.61.0',
      date: '2026-12-18',
      zh: {
        tag: '稳定版',
        added: [
          '下一代工作流门禁与验证并网：新增 scale orch audit（反 MAST 协作契约与常驻规则预算门禁）、scale qa audit / scale qa evidence（OSWorld/ACI E2E 反模式审计与脱敏失败取证包）、scale skill audit --package-dir / scale skill lock（.scale/skills.lock.json SHA-256 锁定与过载预警），并通过 NextGenVerifyGates 接入 scale verify。',
          '三层记忆-进化与编译型提示词闭环：新增 scale cortex promote --to-skill、scale cortex memloom-sync（Memloom file#Symbol 双向同步与晋升）及 scale prompt eval（双语触发 + 行为 Rubric + A/B 对比）。',
          '新增 NEXT_GEN_WORKFLOW_ARCHITECTURE.md，对接 hongmaple0820/skills（maple-skills 插件）并清除 END_TO_END_PROJECT_PLAYBOOK.md 冗余与本机路径硬编码。',
        ],
        changed: [
          'VerificationProfile 扩展 orchContractGate、e2eAciGate、skillsLockGate 可配置门禁策略（off / warn / block）。',
        ],
        fixed: [
          '清零 tests/dashboard 中 studioRealE2e.test.ts 与 studioV2Ui.test.ts 全部 11 处 page.waitForTimeout 硬编码等待，达成 scale qa audit --strict 0 错误 0 警告；顺带消除 src/cli/qaCommands.ts 预存 any 与告警。',
        ],
      },
      en: {
        tag: 'Stable',
        added: [
          'Next-gen workflow gates & verify integration: added scale orch audit (Anti-MAST collaboration contract & resident token budget gate), scale qa audit / scale qa evidence (OSWorld/ACI E2E static audit & redacted failure evidence bundles), scale skill audit --package-dir / scale skill lock (.scale/skills.lock.json SHA-256 locking & root overload warnings), wired into scale verify via NextGenVerifyGates.',
          'Three-tier memory-evolution & compiled prompt loop: added scale cortex promote --to-skill, scale cortex memloom-sync (bidirectional Memloom file#Symbol bridge), and scale prompt eval (bilingual trigger + behavior rubric + A/B comparator).',
          'Added NEXT_GEN_WORKFLOW_ARCHITECTURE.md, registered hongmaple0820/skills (maple-skills plugin), and deduplicated END_TO_END_PROJECT_PLAYBOOK.md without hardcoded local paths.',
        ],
        changed: [
          'Extended VerificationProfile with configurable orchContractGate, e2eAciGate, and skillsLockGate policies (off / warn / block).',
        ],
        fixed: [
          'Eliminated all 11 hardcoded page.waitForTimeout calls across studioRealE2e.test.ts and studioV2Ui.test.ts with API/state waits (passing scale qa audit --strict with 0 errors and 0 warnings), and removed pre-existing any warnings in src/cli/qaCommands.ts.',
        ],
      },
    },
    {
      version: '0.60.0',
      date: '2026-12-17',
      zh: {
        tag: '稳定版',
        added: [
          '统一 PromptCatalog 至 27 条模板（含 5 条内容创作与 2 条代码库清理模板），新增共享变量引擎 templateVars.ts 与提示词通过率遥测 PromptTelemetryStore.ts。',
          'pstack 2.0 升级与 Studio v6 交互工作台上线：新增 4 轴单问采访（align）、动效术语升维（reframe）、会话级 /bro 摘要与 evaluateArenaCandidates，暴露 scale_prompt_workbench MCP 工具与 PstackWorkbench.tsx。',
          'RulesAuditor 纳入 GEMINI.md 常驻预算审计并新增 --emit-shield（实测 1,428 / 1,500 tokens，stackMismatches: 0）。',
        ],
        changed: [
          '删除重复的 src/orchestration/ 与 src/workflows/ 目录并收敛至 src/orchestrator/ 与 src/workflow/dag/；抽离 dashboardServerHelpers.ts、/api/agent-control/* 路由模块与 cliUtils.ts，清理遗留 SPA 构建资产与死私有函数。',
        ],
        fixed: [
          '修复 dashboard/mcp-app 全部 16 处预存 TypeScript 类型错误、/assets/* 路径穿越校验顺序与 PromptOptimizer 紧凑输出章节契约。',
          '修复 Playwright 真实浏览器 Windows 关闭超时与 4 域导航/静默引导漂移，补全 EXTERNAL_REFERENCES（stablyai/orca）与 Memloom 空间隔离测试。',
        ],
      },
      en: {
        tag: 'Stable',
        added: [
          'Unified PromptCatalog to 27 templates (including 5 content creation and 2 codebase-hygiene prompts), backed by shared templateVars.ts interpolation and PromptTelemetryStore.ts pass-rate tracking.',
          'Shipped pstack 2.0 and the Studio v6 interactive PstackWorkbench UI: 4-axis single-question align interview, motion-domain reframe dictionary, session-aware /bro catchup, evaluateArenaCandidates, and the scale_prompt_workbench MCP tool.',
          'Extended RulesAuditor to audit GEMINI.md within resident token budgets and emit Shield promotion snippets (--emit-shield), bringing resident rules to 1,428 / 1,500 tokens with 0 stack mismatches.',
        ],
        changed: [
          'Removed duplicate src/orchestration/ and src/workflows/ directories into src/orchestrator/ and src/workflow/dag/; extracted dashboardServerHelpers.ts, modular /api/agent-control/* routes, and cliUtils.ts while purging legacy SPA bundle assets and dead private helpers.',
        ],
        fixed: [
          'Resolved all 16 pre-existing TypeScript errors in dashboard/mcp-app, fixed /assets/* path-traversal check ordering, and preserved acceptance-criteria / execution-rule headings in compact PromptOptimizer output.',
          'Fixed bounded Windows browser teardown and Studio navigation/onboarding selectors in Playwright E2E tests, recorded stablyai/orca in EXTERNAL_REFERENCES.md, and aligned Memloom global vs isolated space assertions.',
        ],
      },
    },
    {
      version: '0.59.0',
      date: '2026-12-16',
      zh: {
        tag: '稳定版',
        added: [
          '交付 Unified SCALE Studio v6 与 SEP-1865 MCP App：单文件 Preact Studio、多宿主原生插件包、6 步引导与多 IM 扫码接入、多工作区隔离、Command Center 自愈接口与无 Mock E2E。',
          '新增 pstack Prompt Engine 与 CLI 原语（align / reframe / sharpen / bro / arena、rules audit），压缩常驻上下文 Token。',
          '新增 10 平台共享内核插件架构、跨平台一键发版脚本，以及确定性的 Token、差量审查、取证诊断与 Git 卫生引擎套件。',
          'README 顶部按 magpie-plugin-pack 样板重写为三行：作者 + 上游仓库 / 许可证 / 作者官网 + 项目官网 + 商业授权，作者官网与项目官网分别标注、联系表也补齐项目官网；site-release-sync 与负向测试守护。',
          '官网新增站内文档中心（#doc/<slug>）：教程、指南、README、ROADMAP、CHANGELOG 与 LICENSE 由零依赖渲染器预渲染为静态页，支持侧栏目录、代码复制、图片放大与深链直达，不再跳转 GitHub 阅读。',
          '官网新增真实在线留言板（#guestbook）：同时聚合 GitHub 与 Gitee 两个仓库的 [Guestbook] Issues，合并倒序并标注来源与查看 issue 链接；GitHub 列表接口 403 限流时自动回退 Search API，单源失败时另一源照常展示并单独提示；表单可选发布到 GitHub（预填 new-issue）或 Gitee（说明需登录并先复制正文再打开新建页）。',
          '官网顶部 logo 与 favicon 改用官方品牌图标 assets/brand/scale-engine-icon.svg（盾牌 + S 路径 + 轨道点），不再用占位三横线；site-release-sync 校验 docs 副本与品牌源一致且页面引用官方图标。',
          '官网页脚新增「站点脉搏」浏览量条（本页浏览 / 全站访问 / 访客数）：由 Vercount（兼容不蒜子 span id）真实计数，异步加载并在主端点失败时回退国内端点，两端均不可达则保留「—」并标注不可用。',
          '官网新增「更新路线图（#roadmap）」与「更新日志（#changelog）」章节并进入顶部导航；版本、路线图与日志数据集中在 docs/releases.js，当前版本通过 [data-version] 与 package.json 绑定。',
          '交互式 CLI 新增统一品牌横幅（版本、作者「鸿枫 / hongmaple」、作者官网、项目官网、协议）与编号步骤：无参数入口、install / update / uninstall 共享同一版式。',
          '新增交互式安装计划摘要与结果总结、更新前「当前版本 → 最新版本」预览、卸载预览（默认保留个人记忆数据，清除需二次确认）。',
          '官网路线图新增按状态筛选（全部 / 进行中 / 已发布 / 计划中）：按钮组使用 aria-pressed 与 aria-live 计数，按 releases.js 的 status 过滤并隐藏空阶段；doctor 的 Node 版本检查改读 package.json 的 engines.node，原生绑定 ABI 不匹配时给出 npm rebuild better-sqlite3 修复建议。',
          '官网路线图新增 GitHub Milestones 只读同步（#milestoneSync）：页面打开时 GET GitHub 公开 REST API 拉取仓库里程碑，展示文本状态标记、截止日期、issue 关闭进度与直达链接；加载 / 空 / 失败三态齐全，失败时不影响上方本地路线图并提供 GitHub 直达入口，不携带 token、不写回仓库。',
        ],
        changed: [
          '模块化 Dashboard 后端路由，拆分 src/dashboard/routes/*；SQLite FTS5/BM25 与 CJK 双字索引提升检索质量。',
          '采用 SCALE Engine Community License v2.0（发布制品免费含商用，源码商业使用须书面授权），主包、@hongmaple0820/dsh-scale（0.1.3）、opencode-scale、magpie-scale 与 10 平台离线插件 ZIP 统一对齐为 SEE LICENSE IN LICENSE。',
          'docs:health 的 site-release-sync 扩展校验站内文档清单与页面是否过期、#doc/<slug> 与 data-open-doc 是否指向合法 slug、留言板章节与 DOM / i18n 契约、浏览量计数节点与 Vercount 主备端点、GitHub / Gitee 留言端点与仓库选择器；新增 docs:pages 并接入 build 链。',
          'site-release-sync 新增强校验：package.json、docs/releases.js current 与 CHANGELOG.md 最新版本段（含日期）三方一致；路线图 zh/en 键树一致、状态枚举合法、ID 唯一且中英标题同步出现在 ROADMAP.md；官网筛选控件与 GitHub Milestones 只读镜像的端点、DOM、i18n 键与加载函数缺失即失败。',
          '非 TTY / --yes / --json 下 stdout 保持可直接 JSON.parse 的纯 JSON，交互提示只走 TTY 分支；支持 NO_COLOR 与文本状态符号，Ctrl+C 取消返回可判断退出码。',
        ],
        fixed: [
          '统一 14 个 Agent Adapter 并修复合并钩子丢弃次要条目的问题；移除废弃的 legacy dashboard 视图与重复根锁文件。',
          '修复官网缺少路线图 / 更新日志入口、CHANGELOG.md 指向的 ROADMAP.md 不存在的问题。',
        ],
      },
      en: {
        tag: 'Stable',
        added: [
          'Delivered Unified SCALE Studio v6 and the SEP-1865 MCP App: single-file Preact Studio, multi-host native plugin bundles, six-step onboarding, multi-IM QR enrollment, workspace isolation, a self-healing Command Center and mock-free E2E.',
          'Added the pstack Prompt Engine and CLI primitives (align / reframe / sharpen / bro / arena, rules audit) to shrink always-on context tokens.',
          'Added a 10-platform shared-kernel plugin architecture, cross-platform one-click release scripts, and deterministic token, delta-review, forensic-diagnosis and Git-hygiene engines.',
          'Rewrote both README headers in the magpie-plugin-pack three-line style: author + upstream / license / author website + project website + commercial licensing, with the two websites explicitly separated and a project website row in the contact table; guarded by site-release-sync and negative tests.',
          'Added an in-site documentation center (#doc/<slug>): tutorials, guides, README, ROADMAP, CHANGELOG and LICENSE are pre-rendered by a zero-dependency renderer into static pages with a sidebar, code copy, image zoom and deep links — no more bouncing out to GitHub to read.',
          'Added a real guestbook (#guestbook) that aggregates [Guestbook] issues from both GitHub and Gitee, merges them newest-first with a source badge and issue link; GitHub list rate limits fall back to the Search API, and a single failing source shows the other with its own notice; the form targets GitHub (pre-filled composer) or Gitee (explains sign-in, copies the body and opens the new-issue page).',
          'The website header logo and favicon now use the official brand icon assets/brand/scale-engine-icon.svg (shield + S path + orbit dot) instead of a placeholder three-line mark; site-release-sync checks the docs copy matches the brand source and is actually referenced.',
          'Added a “Site Pulse” traffic strip in the website footer (page views / total visits / visitors): real counts from Vercount (busuanzi-compatible span ids), loaded asynchronously with a China-endpoint fallback and a neutral dash plus unavailable note when both fail.',
          'The website gains Roadmap (#roadmap) and Changelog (#changelog) sections linked from the top navigation; versions, roadmap and log data live in docs/releases.js and the current version binds to package.json via [data-version].',
          'The interactive CLI gains one unified branded banner (version, author 鸿枫 / hongmaple, author site, project site, license) and numbered steps: the no-arg entry and install / update / uninstall share the same layout.',
          'Added an install plan summary and result recap, a current → latest preview before updating, and an uninstall preview that keeps personal memory data by default with double confirmation to purge.',
          'Added roadmap status filters (All / In progress / Shipped / Planned) on the website with aria-pressed controls and an aria-live count, filtering by releases.js status and hiding empty phases; doctor now reads package.json engines.node for the Node check and prints current Node ABI plus npm rebuild better-sqlite3 guidance on native binding mismatches.',
          'Added a read-only GitHub Milestones mirror (#milestoneSync) to the website roadmap: on page load it GETs the public GitHub REST API and shows text state markers, due dates, issue progress and direct links; loading, empty and failure states are all handled, failures never affect the local roadmap above and keep a direct GitHub link, with no token and no writes back to the repository.',
        ],
        changed: [
          'Modularized the Dashboard backend into src/dashboard/routes/*; SQLite FTS5/BM25 with CJK bigram indexing improves retrieval quality.',
          'Adopted SCALE Engine Community License v2.0 (distributed artifacts free including commercial use; written authorization required for commercial source use), and aligned the root package, @hongmaple0820/dsh-scale (0.1.3), opencode-scale, magpie-scale, and the 10-platform offline plugin ZIPs to SEE LICENSE IN LICENSE.',
          'docs:health site-release-sync now also blocks stale in-site doc manifests/pages, unknown #doc/<slug> and data-open-doc slugs, missing guestbook anchors or DOM/i18n contracts, missing traffic counter ids and Vercount primary/fallback endpoints, missing GitHub / Gitee guestbook endpoints or the repository selector, and a website logo that is not the official brand icon or has drifted from assets/brand; docs:pages is wired into the build chain.',
          'site-release-sync now requires package.json version, docs/releases.js current and the latest CHANGELOG.md version section (including date) to agree, rejects roadmap zh/en key-tree, status-enum, duplicate-ID or ROADMAP.md bilingual title drift, and fails when website roadmap filter controls or the read-only GitHub Milestones mirror (endpoints, DOM, i18n keys, load functions) are missing.',
          'On non-TTY / --yes / --json, stdout stays pure parseable JSON with prompts only on the TTY branch; NO_COLOR and text status markers are respected and Ctrl+C returns a distinguishable exit code.',
        ],
        fixed: [
          'Unified 14 agent adapters and fixed secondary-hook loss during merge; removed the retired legacy dashboard views and duplicate root lockfiles.',
          'Fixed the missing roadmap / changelog entry points on the website and the dangling ROADMAP.md link in CHANGELOG.md.',
        ],
      },
    },
    {
      version: '0.58.0',
      date: '2026-11-03',
      zh: {
        tag: '稳定版',
        added: [
          '受治理动作平台 v2：以媒体为首个域，落地动作目录、异步 create → run → wait、审批与预算、成本账本、多规格导出与 DSH 卡片。',
          '新增构建生成的发版清单（版本、提交、运行时、DSH 兼容性），通过 scale version --json 暴露。',
        ],
        changed: [
          'Dashboard 默认只绑定回环地址；远程绑定需要显式 host 设置。标签发布改为匹配 package.json 并运行完整 release:check。',
        ],
        fixed: [
          '修正 FALLBACK_SCALE_ENGINE_VERSION 与 package.json 的漂移；生产依赖审计漏洞从 18 清零。',
        ],
      },
      en: {
        tag: 'Stable',
        added: [
          'Governed actions platform v2 with media as the first domain: action catalog, async create → run → wait, approvals and budgets, a cost ledger, multi-format export and DSH cards.',
          'Added a build-generated release manifest (version, commit, runtime, DSH compatibility) exposed via scale version --json.',
        ],
        changed: [
          'The Dashboard now binds to loopback by default; remote binding requires an explicit host setting. Tag publishing validates package.json and runs the full release:check.',
        ],
        fixed: [
          'Corrected FALLBACK_SCALE_ENGINE_VERSION drift from package.json and cleared production-dependency audit findings from 18 to zero.',
        ],
      },
    },
  ],
}
