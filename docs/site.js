/*
 * SCALE Engine 零构建官网脚本：i18n、主题切换、路线图/更新日志/能力渲染。
 * 数据来自 releases.js（单一数据源），不在此处硬编码版本号。
 */
(function () {
  'use strict'

  var REPO_URL = 'https://github.com/hongmaple0820/scale-engine'
  var RELEASES = (typeof window !== 'undefined' && window.SCALE_RELEASES) || {
    product: 'SCALE Engine', current: '', lastUpdated: '', roadmap: { now: [], next: [], later: [] }, changelog: [],
  }

  /* zh / en 两侧键集合必须完全相等：新增键时两边同时加。 */
  var I18N = {
    en: {
      skipLink: 'Skip to content',
      navOverview: 'Overview', navInstall: 'Install', navCapabilities: 'Capabilities',
      navLearn: 'Tutorials', navRoadmap: 'Roadmap', navChangelog: 'Changelog',
      navFaq: 'FAQ', navGuestbook: 'Guestbook', navSponsor: 'Sponsors', navCommunity: 'Community',
      navToggleLabel: 'Menu', navToggleAria: 'Toggle navigation menu',
      sponsorStripTag: '[ SPONSORED ]', sponsorStripMore: 'Why we recommend ↗',
      sponsorStripCloseAria: 'Dismiss sponsor banner',
      sponsorTitle: '赞助商 / Sponsors',
      sponsorDesc: 'Tools we use ourselves and that complement SCALE Engine. They are sponsors, but the recommendation is based on genuine fit — clicking is entirely up to you.',
      sponsorDisclosure: 'Disclosure: these links carry a referral code. Subscribing through them may earn us a small commission at no extra cost to you, and never changes our features or license terms.',
      sponsorWhyTag: '[ WHY WE RECOMMEND ]', sponsorTagsTag: '[ WHAT IT COVERS ]',
      searchOpenAria: 'Search site', searchOpenLabel: 'Search',
      searchTitle: 'Search', searchPlaceholder: 'Search docs and sections…', searchInputAria: 'Search query',
      searchCloseAria: 'Close search', searchHint: '↑↓ navigate · Enter open · Esc close',
      searchKindDoc: 'DOC', searchKindSection: 'SECTION',
      searchIntro: 'Search guides, commands, gates and site sections',
      searchEmptyTitle: 'No matches',
      searchEmptyBody: 'Try a different keyword, or press Esc to close.',
      searchCount: '{count} results',
      docStamp: 'FIELD MANUAL · REV. 01 · 2026',
      heroTitlePre: 'Governed AI agents,', heroTitleGrad: 'from intent to evidence.',
      heroLead: 'SCALE Engine turns explore, plan, implement, verify, review and release into executable commands, gates and evidence files — so you can see what an AI agent did, what it skipped and why it was allowed to ship.',
      specRuntime: 'RUNTIME', specHosts: 'HOSTS', specLicense: 'LICENSE',
      ctaInstall: 'Install in 30 seconds', ctaRoadmap: 'See the roadmap', ctaKb: 'Open knowledge base ↗',
      metricPlatforms: 'Agent platforms', metricAdapters: 'Adapters', metricTests: 'Verified tests', metricDeps: 'Build deps added',
      installTitle: 'One command, guided install',
      installDesc: 'No global setup required. npx runs the latest CLI, detects your project, walks you through numbered choices with defaults and prints a plan before it writes anything.',
      tabNpx: 'npx (recommended)', tabGlobal: 'Global CLI', copyBtn: 'Copy', copiedBtn: 'Copied ✓',
      flowTitle: 'What the wizard does',
      flow1: 'Shows a branded banner: version, author, author site, project site and license.',
      flow2: 'Detects the project and asks you to pick hosts and a governance profile by number, with a clear default.',
      flow3: 'Prints a plan summary — selected hosts, storage scope, hooks, whether to open Studio — before applying.',
      flow4: 'Prints a result recap with succeeded / skipped / warning items and the exact next commands.',
      installJsonNote: 'CI or scripts: use --json / --yes. stdout is pure JSON with no banner or prompts.',
      capTitle: 'A governance runtime, not a checklist',
      capDesc: 'Three engines make engineering standards executable and observable across 10 agent hosts through a single shared kernel.',
      capFlow: 'Delivery workflow', capFlowDesc: 'define → plan → build → verify → review → ship: a gated state machine with an 8-step ship pipeline, dry-run and rollback.',
      capGates: 'Gates & verification', capGatesDesc: 'build, lint, test, coverage, security, TDD and review gates, plus OWASP/STRIDE audits and spec-conformance traceability checks.',
      capAiOs: 'AI OS runtime', capAiOsDesc: 'scale ai-os plan/run/status for task planning, governed execution and a live governance dashboard.',
      capShield: 'Scale Shield', capShieldDesc: 'Exit-code hook interception engine: compile YAML policy into 40+ dangerous-command blockers.',
      capOrch: 'Scale Orchestrator', capOrchDesc: 'Declarative orchestration daemon with git-worktree isolation and bounded coordination loops.',
      capCortex: 'Scale Cortex', capCortexDesc: 'Evidence-driven continuous evolution: instinct extraction, session injection and governance ROI.',
      capMemory: 'Memory & context', capMemoryDesc: 'Six-signal quality scoring, cross-provider conflict detection, FTS5/BM25 retrieval and budgeted context compilation.',
      capMulti: 'Multi-agent & cross-repo', capMultiDesc: 'Session coordination with file-overlap detection, a cross-repo Git orchestrator and 10 platform adapters.',
      capStudio: 'Unified Studio & plugins', capStudioDesc: 'Single-file Preact workbench, multi-host native plugin bundles and a shared 10-platform kernel.',
      learnTitle: '教程与上手 / Tutorials',
      learnDesc: 'Three commands to a governed project, then go deeper. Every guide is copy-paste ready and works on the published CLI.',
      learnStep1Title: '安装接入 / Install', learnStep1Body: 'One command detects your project, picks hosts and a governance profile, and shows a plan summary before writing anything.',
      learnStep2Title: '打开工作台 / Open Studio', learnStep2Body: 'Configure agents, models and message channels in the browser workbench and watch governance status live.',
      learnStep3Title: '跑通闭环 / Run the loop', learnStep3Body: 'Take a requirement through spec, plan, implementation, verification and release evidence.',
      learnDocQuick: '3-minute quickstart', learnDocQuickDesc: 'The shortest path from install to your first verified run.',
      learnDocNpx: 'Interactive install guide', learnDocNpxDesc: 'npx, fixed versions, China mirror fallback and non-TTY/JSON usage.',
      learnDocWorkflow: 'Full agent workflow', learnDocWorkflowDesc: 'A paste-ready prompt that makes your coding agent self-check the whole toolchain.',
      learnDocGetting: 'Maintainer getting started', learnDocGettingDesc: 'A 15-minute tour of the repository and its gates.',
      learnDocPath: 'Learning path', learnDocPathDesc: 'A guided route through capabilities from basics to advanced engines.',
      learnMore: 'Browse all docs in the site ↗',
      faqTitle: '常见问题 / FAQ',
      faqDesc: 'The questions people ask before installing. Still open? The issue tracker answers faster than email.',
      faq1Q: 'SCALE Engine 到底是什么？ / What is it?', faq1A: '一个可执行的 AI Agent 治理引擎：把探索、规划、实现、验证、评审、发版变成命令、门禁和证据文件，让你看得见 Agent 做了什么、跳过了什么、为什么能交付。它不是又一个 Agent 框架，而是套在 Agent 外面的交付规范与证据层。',
      faq2Q: '需要 API Key 或联网吗？ / Do I need an API key?', faq2A: '不需要。核心工作流、门禁、Shield 拦截与证据链全部本地运行、零密钥。记忆供应商、联网搜索、消息通道都是可选增强，按需接入，不装也能用主流程。',
      faq3Q: '支持哪些 Agent 与平台？ / Which agents are supported?', faq3A: '覆盖 Codex、Claude Code、Cursor、Gemini CLI、OpenCode、DSH、WorkBuddy 等 10 大平台，另有 20+ 适配器与统一共享内核。安装向导会检测你机器上已装的宿主，让你选要接入哪些。',
      faq4Q: '会改我的项目文件吗？ / Will it modify my files?', faq4A: '安装只写入明确生成的 `.scale/` 配置与治理文件，不碰你已有的源码；Git 治理不会自动提交你的改动。卸载默认保留个人记忆数据，摘除段落前先给清单，清除数据要二次确认。全程可 `--dry-run` 预览。',
      faq5Q: '公司能用吗？协议怎么算？ / Can my company use it?', faq5A: '可以，而且免费。发布的制品（npm 包、Release 整包、`dist/`、静态官网）任何用途免费含商业使用，无需申请。只有为商业目的 fork / 改造 / 再分发源码、发布闭源衍生品或提供收费托管白标服务，才需要书面商业源码授权，联系 2496155694@qq.com。',
      faq6Q: '怎么更新和卸载？ / How do I update or uninstall?', faq6A: '运行 `scale update` 会先显示「当前版本 → 最新版本」与将同步的内容，确认后再执行；`npx -y @hongmaple0820/scale-engine@latest uninstall` 先预览清单、默认保留你的记忆数据。CI 里用 `--yes` / `--json` 走纯 JSON 契约。',
      faq7Q: '能离线或内网用吗？ / Offline or air-gapped?', faq7A: '可以。核心工作流与门禁零外部依赖；GitHub Release 提供带校验和的离线整包。记忆、联网工具是可选增强，断网时不影响主流程。',
      faq8Q: '从哪里开始学？ / Where do I start?', faq8A: '按上面「教程」三步走完安装 → 工作台 → 验收闭环，再看快速开始与满血工作流文档。给编码 Agent 发「Agent 满血工作流接入」提示词，它会自检环境并给出安装计划与验证证据。',
      faqNote: '没找到答案？在 GitHub Issues 提问，或通过上述作者渠道联系。',
      roadmapTitle: 'Roadmap',
      roadmapDesc: 'What is shipping now, what comes next and what is further out. A direction, not a contract — shipped work is recorded in the changelog, and statuses use text markers so they never depend on color alone.',
      roadmapCurrent: 'CURRENT', roadmapUpdated: 'UPDATED', roadmapRepoBtn: 'Read ROADMAP.md ↗',
      roadmapNote: 'Source of truth: ROADMAP.md in the repository · Completed items are always written back to CHANGELOG.md.',
      phaseNow: 'NOW · 正在进行', phaseNext: 'NEXT · 下一步', phaseLater: 'LATER · 远期',
      statusActive: '[WIP] In progress', statusReleased: '[DONE] Shipped', statusPlanned: '[PLAN] Planned',
      roadmapFilterLabel: 'Filter roadmap by status',
      roadmapFilterAll: 'All', roadmapFilterActive: 'In progress', roadmapFilterReleased: 'Shipped', roadmapFilterPlanned: 'Planned',
      roadmapFilterEmpty: 'No roadmap items match this status.',
      roadmapFilterCount: 'Showing {shown} of {total} roadmap items',
      roadmapEmpty: 'Roadmap data is not loaded. Open docs/releases.js.',
      milestoneTitle: 'GitHub Milestones · read-only mirror',
      milestoneDesc: 'Read live from the public GitHub REST API on page load — no token, no writes. If the API is rate-limited or unreachable, the local roadmap above stays authoritative and a direct link is shown.',
      milestoneLink: 'All milestones on GitHub ↗',
      milestoneRefresh: 'Refresh',
      milestoneLoading: 'Syncing milestones from GitHub…',
      milestoneSynced: 'Synced {count} milestone(s) from GitHub · {time}',
      milestoneEmpty: 'No public milestones in the repository yet. Create one on GitHub and refresh to mirror it here.',
      milestoneFailed: 'Could not load GitHub Milestones (offline, rate-limited or blocked). Open them directly on GitHub instead.',
      milestoneOpen: 'OPEN', milestoneClosed: 'CLOSED',
      milestoneDue: 'Due {date}', milestoneNoDue: 'No due date',
      milestoneProgress: '{closed} / {total} issues closed',
      milestoneView: 'View on GitHub ↗',
      milestoneNote: 'Read-only mirror: GitHub REST API /repos/hongmaple0820/scale-engine/milestones · never writes to the repository.',
      changelogTitle: 'Changelog',
      changelogDesc: 'Every notable change in reverse chronological order, following Keep a Changelog. Versions align with package.json; full history lives in the repository.',
      changelogRepoBtn: 'Read CHANGELOG.md ↗',
      clAdded: 'Added', clChanged: 'Changed', clFixed: 'Fixed', clViewRelease: 'Release notes ↗',
      clEmpty: 'Changelog data is not loaded. Open docs/releases.js.',
      docNavTag: '[ DOCS · IN-SITE ]', docNavTitle: 'Documentation',
      docGroupStart: 'Start here', docGroupGuides: 'Guides', docGroupProject: 'Project files',
      docSource: 'Source on GitHub ↗', docClose: 'Close reader',
      docLoading: 'Loading document…', docMissing: 'This document is not in the in-site manifest. Open the source on GitHub instead.',
      docCopy: 'Copy code', docCopied: 'Copied ✓',
      gbTitle: 'Guestbook',
      gbDesc: 'Messages are real issues from both the GitHub and Gitee repositories, read live from their public APIs. Write one below and it opens the composer for the repository you pick — after you publish there it appears here.',
      gbRefresh: 'Refresh', gbOpenGithub: 'GitHub issues ↗', gbOpenGitee: 'Gitee issues ↗',
      gbBoardTag: '[ GUESTBOOK · GITHUB + GITEE ISSUES ]',
      gbLoading: 'Loading messages from GitHub and Gitee…',
      gbEmpty: 'No messages yet. Be the first to leave one.',
      gbError: 'Could not load messages from either repository (offline, rate-limited or blocked). Open the guestbook on GitHub or Gitee instead.',
      gbWarnGithub: 'GitHub messages could not be loaded right now (rate-limited or blocked); showing Gitee instead.',
      gbWarnGitee: 'Gitee messages could not be loaded right now; showing GitHub instead.',
      gbCountLabel: 'messages',
      gbFormTag: '[ WRITE A MESSAGE ]', gbFormTitle: 'Leave a message',
      gbTargetLabel: 'Post to',
      gbFormName: 'Name (optional)', gbNamePh: 'How should we call you?',
      gbFormMessage: 'Message', gbMessagePh: 'Share feedback, a use case or what you are building…',
      gbSubmitGithub: 'Continue on GitHub ↗', gbSubmitGitee: 'Copy & open Gitee ↗',
      gbFormNote: 'Posting opens the GitHub issue composer pre-filled with your message; press Submit there to publish. Messages live in repository issues and are not stored on this page.',
      gbGiteeFormNote: 'Gitee requires sign-in to post an issue. Submitting copies your message and opens the Gitee new-issue page; paste it there, publish, then Refresh here to see it.',
      gbRequired: 'Please write a message first.', gbOpened: 'Opened GitHub in a new tab. Press Submit there, then Refresh here to see your message.',
      gbGiteeOpened: 'Copied your message and opened Gitee in a new tab. Sign in there, paste and submit the issue, then Refresh here to see it.',
      gbCopyFailed: 'Could not copy automatically — your message is still in the box; copy it and paste it on the Gitee page.',
      gbViewIssue: 'Open issue ↗',
      communityTitle: '社区 / Community',
      communityDesc: 'License, author, knowledge base, more products, sponsorship and community — every off-code question lives here. Published artifacts are free for any purpose including commercial use.',
      licTag: '[ LICENSE · COMMUNITY v2.0 ]', licTitle: 'SCALE Engine Community License v2.0',
      licFreeTag: 'FREE · NO APPLICATION',
      licFreeBody: 'Use the published artifacts — npm packages, GitHub Release bundles, dist/ output and the static website — for anything, commercially or not. No application, no fee.',
      licPaidTag: 'PAID · SOURCE ONLY',
      licPaidBody: 'Commercial use of the Source Code — forking, modifying or redistributing it, shipping a closed-source derivative, or offering a paid hosted or white-labelled service — needs a written license from the author.',
      licNote: 'Attribution is required either way; you may not sell a product whose main purpose is to replace SCALE Engine.',
      licBtn: 'Read full LICENSE ↗',
      authorTag: '[ AUTHOR ]', contactEmail: 'Email', contactSite: 'Author website', contactGroup: 'QQ group (technical only)',
      authorTitle: '鸿枫 / hongmaple',
      kbTag: '[ KNOWLEDGE BASE · PUBLIC ]', kbTitle: 'Agent engineering, in the open',
      kbDesc: 'Field notes on agent governance, delivery practice, memory and context strategy, evaluation and open-source picks — distilled from this project.',
      kbBtn: 'Open knowledge base ↗',
    proTag: 'PRO',
    proLinkLabel: 'Maple Skills Pro · closed-source lifecycle suite (optional, not bundled) ↗',
      supportTag: '[ VOLUNTARY ]', supportTitle: 'Voluntary sponsorship & community',
      supportDesc: 'If SCALE Engine saved you time, a voluntary sponsorship funds maintenance, tests and community support. Sponsorship is optional and never changes license terms. The WeChat group is for technical exchange only — commercial licensing goes through email or the author\'s channels.',
      qrWechat: 'WeChat Pay', qrAlipay: 'Alipay', qrWxmp: 'WeChat: 鸿枫技术栈',
      footerText: 'Community License v2.0 (artifacts free, commercial use included) · by 鸿枫 (hongmaple)', footerMore: 'More products ↗',
      footerRoadmap: 'Roadmap', footerChangelog: 'Changelog', footerGuestbook: 'Guestbook',
      footerSitesTag: '[ OFFICIAL ENTRIES · DUAL HOST ]', footerSitesAria: 'Official site entries',
      footerPrimary: 'Main site · Cloudflare', footerMirror: 'Mirror · GitHub Pages',
      pulseAria: 'Site traffic statistics', pulseTag: '[ SITE PULSE ]',
      pulsePv: 'PV', pulseUv: 'UV', pulseOnline: 'Online', pulseToday: 'Today',
      pulseSrc: 'First-party aggregate counter · No cookies · No personal data collected', pulseUnavailable: 'Traffic stats are unavailable right now.',
      starAria: 'Star this project on GitHub', starTag: '[ COMMUNITY · GITHUB ]',
      starLabel: 'GitHub stars', starCta: 'Used it? Star on GitHub to help others find it ↗',
      starUnavailable: 'Star count unavailable right now.',
      jumpNav: 'Quick jump', jumpTop: 'Top', jumpBottom: 'Bottom',
      jumpTopAria: 'Quick jump back to top', jumpBottomAria: 'Quick jump to bottom',
    },
    zh: {
      skipLink: '跳到主要内容',
      navOverview: '概览', navInstall: '安装', navCapabilities: '核心能力',
      navLearn: '教程', navRoadmap: '路线图', navChangelog: '更新日志',
      navFaq: '常见问题', navGuestbook: '留言', navSponsor: '赞助商', navCommunity: '社区',
      navToggleLabel: '菜单', navToggleAria: '展开或收起导航菜单',
      sponsorStripTag: '[ SPONSORED · 赞助 ]', sponsorStripMore: '为什么推荐 ↗',
      sponsorStripCloseAria: '关闭赞助横幅',
      sponsorTitle: '赞助商 / Sponsors',
      sponsorDesc: '这些工具我们自己也在用，并且和 SCALE Engine 的使用场景互补。它们是赞助伙伴，但推荐基于真实契合度——点不点完全随你。',
      sponsorDisclosure: '披露：以下链接带推荐参数，通过它订阅可能给我们带来少量佣金，不会增加你的价格，也不影响我们的功能或协议。',
      sponsorWhyTag: '[ 我们为什么推荐 ]', sponsorTagsTag: '[ 它覆盖什么 ]',
      searchOpenAria: '全站搜索', searchOpenLabel: '搜索',
      searchTitle: '全站搜索', searchPlaceholder: '搜索文档、命令与站点章节…', searchInputAria: '搜索关键词',
      searchCloseAria: '关闭搜索', searchHint: '↑↓ 选择 · Enter 打开 · Esc 关闭',
      searchKindDoc: '文档', searchKindSection: '章节',
      searchIntro: '搜索指南、命令、门禁与站点章节',
      searchEmptyTitle: '没有找到匹配',
      searchEmptyBody: '换个关键词试试，或按 Esc 关闭。',
      searchCount: '{count} 条结果',
      docStamp: '工程手册 · 修订 01 · 2026',
      heroTitlePre: '让 AI Agent 守规矩，',
      heroTitleGrad: '从意图到证据。',
      heroLead: 'SCALE Engine 把探索、规划、实现、验证、评审与发版变成可执行的命令、门禁和证据文件，让你看得见 Agent 做了什么、跳过了什么、为什么能交付。',
      specRuntime: '运行时', specHosts: '宿主', specLicense: '协议',
      ctaInstall: '30 秒完成安装', ctaRoadmap: '查看路线图', ctaKb: '打开知识库 ↗',
      metricPlatforms: 'Agent 平台', metricAdapters: '适配器', metricTests: '已验证测试', metricDeps: '新增构建依赖',
      installTitle: '一条命令，引导式安装',
      installDesc: '无需全局安装。npx 运行最新 CLI，检测项目、以编号选项和默认值引导选择，并在写入任何文件前打印计划摘要。',
      tabNpx: 'npx（推荐）', tabGlobal: '全局 CLI', copyBtn: '复制', copiedBtn: '已复制 ✓',
      flowTitle: '向导会做什么',
      flow1: '显示品牌横幅：版本、作者、作者官网、项目官网与开源协议。',
      flow2: '检测项目，让你用编号选择宿主与治理强度，并明确标出默认项。',
      flow3: '执行前打印计划摘要：已选宿主、存储作用域、Hooks、是否打开 Studio。',
      flow4: '执行后打印结果总结：成功 / 跳过 / 警告项，以及下一步命令。',
      installJsonNote: 'CI 或脚本：使用 --json / --yes，stdout 为纯 JSON，无横幅、无提问。',
      capTitle: '治理运行时，不是一张清单',
      capDesc: '三大引擎把工程规范变成可执行、可观测的能力，通过单一共享内核覆盖 10 种 Agent 宿主。',
      capFlow: '交付工作流', capFlowDesc: 'define → plan → build → verify → review → ship 门禁状态机，配 8 步 ship 闭环、dry-run 与回滚。',
      capGates: '门禁与验证', capGatesDesc: 'build / lint / test / coverage / security / TDD / review 门禁，OWASP 与 STRIDE 安全审计，以及 SDD 可追溯性校验。',
      capAiOs: 'AI OS 运行时', capAiOsDesc: 'scale ai-os plan/run/status：任务规划、受控运行与实时治理仪表盘。',
      capShield: 'Scale Shield', capShieldDesc: '退出码钩子拦截引擎：把 YAML 策略编译为 40+ 危险命令阻断规则。',
      capOrch: 'Scale Orchestrator', capOrchDesc: '声明式编排守护进程，支持 git worktree 隔离与有界的协调循环。',
      capCortex: 'Scale Cortex', capCortexDesc: '证据驱动的持续进化：直觉提取、会话注入与治理 ROI 度量。',
      capMemory: '记忆与上下文', capMemoryDesc: '六信号质量评分、跨 provider 冲突检测、FTS5/BM25 检索与预算化上下文编译。',
      capMulti: '多 Agent 与跨仓库', capMultiDesc: '文件重叠检测的会话协调、跨仓库 Git 编排，以及 10 平台适配器。',
      capStudio: 'Unified Studio 与插件', capStudioDesc: '单文件 Preact 工作台、多宿主原生插件包与 10 平台共享内核。',
      learnTitle: '教程与上手 / Tutorials',
      learnDesc: '三条命令搭起受治理的项目，然后逐步深入。每份指南都可以直接复制运行，适用于已发布的 CLI。',
      learnStep1Title: '安装接入 / Install', learnStep1Body: '一条命令检测项目、选择宿主与治理强度，写入前先给你看计划摘要。',
      learnStep2Title: '打开工作台 / Open Studio', learnStep2Body: '在浏览器工作台里配置 Agent、模型与消息通道，实时看治理状态。',
      learnStep3Title: '跑通闭环 / Run the loop', learnStep3Body: '从一个需求走到可交付规格、计划、实现、验证与发版证据。',
      learnDocQuick: '3 分钟快速开始', learnDocQuickDesc: '从安装到首次验证运行的最短路径。',
      learnDocNpx: '交互式安装指南', learnDocNpxDesc: 'npx、固定版本、国内镜像兜底与非 TTY/JSON 用法。',
      learnDocWorkflow: 'Agent 满血工作流', learnDocWorkflowDesc: '一段可直接复制的提示词，让编码 Agent 自检整条工具链。',
      learnDocGetting: '维护者上手', learnDocGettingDesc: '15 分钟逛完仓库与门禁体系。',
      learnDocPath: '学习路径', learnDocPathDesc: '从基础到高级引擎的引导式路线。',
      learnMore: '在文档中心浏览全部文档 ↗',
      faqTitle: '常见问题 / FAQ',
      faqDesc: '安装之前最常被问到的问题。还有疑问？在 issue 里提问通常比邮件更快。',
      faq1Q: 'SCALE Engine 到底是什么？', faq1A: '一个可执行的 AI Agent 治理引擎：把探索、规划、实现、验证、评审、发版变成命令、门禁和证据文件，让你看得见 Agent 做了什么、跳过了什么、为什么能交付。它不是又一个 Agent 框架，而是套在 Agent 外面的交付规范与证据层。',
      faq2Q: '需要 API Key 或联网吗？', faq2A: '不需要。核心工作流、门禁、Shield 拦截与证据链全部本地运行、零密钥。记忆供应商、联网搜索、消息通道都是可选增强，按需接入，不装也能用主流程。',
      faq3Q: '支持哪些 Agent 与平台？', faq3A: '覆盖 Codex、Claude Code、Cursor、Gemini CLI、OpenCode、DSH、WorkBuddy 等 10 大平台，另有 20+ 适配器与统一共享内核。安装向导会检测你机器上已装的宿主，让你选要接入哪些。',
      faq4Q: '会改我的项目文件吗？', faq4A: '安装只写入明确生成的 `.scale/` 配置与治理文件，不碰你已有的源码；Git 治理不会自动提交你的改动。卸载默认保留个人记忆数据，摘除段落前先给清单，清除数据要二次确认。全程可 `--dry-run` 预览。',
      faq5Q: '公司能用吗？协议怎么算？', faq5A: '可以，而且免费。发布的制品（npm 包、Release 整包、`dist/`、静态官网）任何用途免费含商业使用，无需申请。只有为商业目的 fork / 改造 / 再分发源码、发布闭源衍生品或提供收费托管白标服务，才需要书面商业源码授权，联系 2496155694@qq.com。',
      faq6Q: '怎么更新和卸载？', faq6A: '运行 `scale update` 会先显示「当前版本 → 最新版本」与将同步的内容，确认后再执行；`npx -y @hongmaple0820/scale-engine@latest uninstall` 先预览清单、默认保留你的记忆数据。CI 里用 `--yes` / `--json` 走纯 JSON 契约。',
      faq7Q: '能离线或内网用吗？', faq7A: '可以。核心工作流与门禁零外部依赖；GitHub Release 提供带校验和的离线整包。记忆、联网工具是可选增强，断网时不影响主流程。',
      faq8Q: '从哪里开始学？', faq8A: '按上面「教程」三步走完安装 → 工作台 → 验收闭环，再看快速开始与满血工作流文档。给编码 Agent 发「Agent 满血工作流接入」提示词，它会自检环境并给出安装计划与验证证据。',
      faqNote: '没找到答案？在 GitHub Issues 提问，或通过上述作者渠道联系。',
      roadmapTitle: '更新路线图 / Roadmap',
      roadmapDesc: '正在做什么、下一步做什么、更远处规划什么。路线图表达方向而非承诺；已完成的工作都记录在更新日志里，状态用文本符号表达，绝不依赖颜色。',
      roadmapCurrent: '当前版本', roadmapUpdated: '最后更新', roadmapRepoBtn: '站内阅读 ROADMAP.md ↗',
      roadmapNote: '数据来源：仓库中的 ROADMAP.md · 已完成项一律回写 CHANGELOG.md。',
      phaseNow: 'NOW · 正在进行', phaseNext: 'NEXT · 下一步', phaseLater: 'LATER · 远期',
      statusActive: '[WIP] 进行中', statusReleased: '[DONE] 已发布', statusPlanned: '[PLAN] 计划中',
      roadmapFilterLabel: '按状态筛选路线图',
      roadmapFilterAll: '全部', roadmapFilterActive: '进行中', roadmapFilterReleased: '已发布', roadmapFilterPlanned: '计划中',
      roadmapFilterEmpty: '没有符合该状态的路线图条目。',
      roadmapFilterCount: '显示 {shown} / {total} 条路线图',
      roadmapEmpty: '路线图数据未加载，请检查 docs/releases.js。',
      milestoneTitle: 'GitHub Milestones · 只读同步',
      milestoneDesc: '页面打开时从 GitHub 公开 REST API 实时只读拉取——不需要 token、不写回仓库。API 限流或不可达时，以上方本地路线图为准，并保留 GitHub 直达链接。',
      milestoneLink: '在 GitHub 查看全部里程碑 ↗',
      milestoneRefresh: '刷新',
      milestoneLoading: '正在从 GitHub 只读同步 Milestones…',
      milestoneSynced: '已从 GitHub 同步 {count} 个里程碑 · {time}',
      milestoneEmpty: '仓库暂未创建公开 Milestone；在 GitHub 创建后点击刷新即可只读同步显示。',
      milestoneFailed: '无法读取 GitHub Milestones（离线、限流或被拦截），请直接到 GitHub 查看。',
      milestoneOpen: '进行中', milestoneClosed: '已关闭',
      milestoneDue: '截止 {date}', milestoneNoDue: '未设置截止日期',
      milestoneProgress: '已关闭 {closed} / {total} 个 issue',
      milestoneView: '在 GitHub 查看 ↗',
      milestoneNote: '只读同步：GitHub REST API /repos/hongmaple0820/scale-engine/milestones · 不写入仓库。',
      changelogTitle: '更新日志 / Changelog',
      changelogDesc: '按时间倒序记录每次重要变更，遵循 Keep a Changelog。版本号与 package.json 对齐，完整历史见仓库。',
      changelogRepoBtn: 'Read CHANGELOG.md ↗',
      clAdded: '新增', clChanged: '变更', clFixed: '修复', clViewRelease: '发行说明 ↗',
      clEmpty: '更新日志数据未加载，请检查 docs/releases.js。',
      docNavTag: '[ 文档中心 · 站内 ]', docNavTitle: '文档中心',
      docGroupStart: '入门', docGroupGuides: '指南', docGroupProject: '项目文件',
      docSource: 'GitHub 原文 ↗', docClose: '关闭阅读器',
      docLoading: '正在加载文档…', docMissing: '该文档不在站内清单中，请打开 GitHub 原文。',
      docCopy: '复制代码', docCopied: '已复制 ✓',
      gbTitle: '在线留言 / Guestbook',
      gbDesc: '这里的留言是 GitHub 与 Gitee 两个仓库里真实的 Issues，通过各自的公开 API 实时读取。在下方写下留言并选择发布仓库，提交后就会出现在这里。',
      gbRefresh: '刷新', gbOpenGithub: 'GitHub 留言板 ↗', gbOpenGitee: 'Gitee 留言板 ↗',
      gbBoardTag: '[ 留言板 · GITHUB + GITEE ISSUES ]',
      gbLoading: '正在从 GitHub 与 Gitee 加载留言…',
      gbEmpty: '还没有留言，来写第一条吧。',
      gbError: '两个仓库的留言都加载失败（离线、限流或被拦截）。可以直接到 GitHub 或 Gitee 查看留言板。',
      gbWarnGithub: 'GitHub 留言暂时加载失败（可能被限流或拦截），当前只显示 Gitee 的留言。',
      gbWarnGitee: 'Gitee 留言暂时加载失败，当前只显示 GitHub 的留言。',
      gbCountLabel: '条留言',
      gbFormTag: '[ 写留言 ]', gbFormTitle: '写一条留言',
      gbTargetLabel: '发布到',
      gbFormName: '昵称（可选）', gbNamePh: '怎么称呼你？',
      gbFormMessage: '留言内容', gbMessagePh: '说说你的使用感受、建议或正在做的事…',
      gbSubmitGithub: '去 GitHub 发布 ↗', gbSubmitGitee: '复制并前往 Gitee ↗',
      gbFormNote: '提交会打开预填内容的 GitHub 新建 issue 页面，在 GitHub 点提交后才会公开；留言保存在仓库 issues，不存本页。',
      gbGiteeFormNote: 'Gitee 新建 issue 需要登录。提交时会复制你的留言并打开 Gitee 新建 issue 页面，登录后粘贴发布，再回来点刷新即可看到。',
      gbRequired: '请先填写留言内容。',
      gbOpened: '已在新标签页打开 GitHub，在那边点提交后回来点刷新即可看到你的留言。',
      gbGiteeOpened: '已复制留言内容并打开 Gitee 新标签页。登录后粘贴提交 issue，再回来点刷新即可看到。',
      gbCopyFailed: '自动复制失败——留言仍在输入框里，请手动复制并粘贴到 Gitee 页面。',
      gbViewIssue: '查看 issue ↗',
      communityTitle: '社区 / Community',
      communityDesc: '协议、作者、知识库、更多产品、赞赏与社群——所有代码之外的问题都在这里。发布的制品任何用途免费，含商业使用。',
      licTag: '[ 协议 · 社区版 v2.0 ]', licTitle: 'SCALE Engine 社区许可协议 v2.0',
      licFreeTag: '免费 · 无需申请',
      licFreeBody: '使用发布的制品——npm 包、GitHub Release 离线整包、dist/ 输出与静态官网——做任何事都免费，含商业使用，无需申请、无需付费。',
      licPaidTag: '付费 · 仅限源码',
      licPaidBody: '源码的商业使用——为商业目的 fork、改造或再分发，发布闭源衍生品，或提供收费托管 / 白标服务——须取得作者书面授权。',
      licNote: '两种情形都须署名；不得售卖以替代 SCALE Engine 为主要目的的竞品。',
      licBtn: '阅读完整协议 ↗',
      authorTag: '[ 作者 ]', contactEmail: '邮箱', contactSite: '作者官网', contactGroup: 'QQ 群（仅限技术交流）',
      authorTitle: '鸿枫 / hongmaple',
      kbTag: '[ 公开知识库 ]', kbTitle: '开放分享的 Agent 工程实践',
      kbDesc: '关于 Agent 治理、交付实践、记忆与上下文策略、评测与开源精选的实战笔记，提炼自本项目。',
      kbBtn: '打开知识库 ↗',
    proTag: 'PRO',
    proLinkLabel: 'Maple Skills Pro · 闭源商业全生命周期套件（独立可选，不内置） ↗',
      supportTag: '[ 自愿 ]', supportTitle: '自愿赞赏与社群',
      supportDesc: '如果 SCALE Engine 帮你节省了时间，自愿赞赏会用于持续维护、测试与社区支持。赞赏完全自愿，不改变任何协议条款。微信交流群仅限技术交流——商业授权请走邮箱或作者渠道。',
      qrWechat: '微信赞赏', qrAlipay: '支付宝赞赏', qrWxmp: '公众号：鸿枫技术栈',
      footerText: '社区协议 v2.0（制品免费，含商业使用）· 作者 鸿枫 (hongmaple)', footerMore: '更多产品 ↗',
      footerRoadmap: '路线图', footerChangelog: '更新日志', footerGuestbook: '留言板',
      footerSitesTag: '[ 官方入口 · 双托管 ]', footerSitesAria: '官网入口',
      footerPrimary: '主站 · Cloudflare', footerMirror: '镜像 · GitHub Pages',
      pulseAria: '站点访问统计', pulseTag: '[ 站点脉搏 ]',
      pulsePv: 'PV', pulseUv: 'UV', pulseOnline: '在线', pulseToday: '今日',
      pulseSrc: '自建聚合计数 · 无 Cookie · 不采集个人信息', pulseUnavailable: '访问统计暂不可用。',
      starAria: '在 GitHub 上为项目点亮 Star', starTag: '[ 社区 · GITHUB ]',
      starLabel: 'GitHub Star 数', starCta: '用过就点个 Star，让更多人看到 ↗',
      starUnavailable: 'Star 数暂不可用。',
      jumpNav: '快速跳转', jumpTop: '顶部', jumpBottom: '底部',
      jumpTopAria: '快速回到页面顶部', jumpBottomAria: '快速直达页面底部',
    },
  }

  var lang = document.documentElement.lang === 'zh-CN' ? 'zh' : 'en'
  var t = I18N[lang]

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
  }

  function applyI18n() {
    document.querySelectorAll('[data-i18n]').forEach(function (el) {
      var key = el.getAttribute('data-i18n')
      if (t[key] !== undefined) el.textContent = t[key]
    })
    document.querySelectorAll('[data-i18n-placeholder]').forEach(function (el) {
      var key = el.getAttribute('data-i18n-placeholder')
      if (t[key] !== undefined) el.setAttribute('placeholder', t[key])
    })
    document.querySelectorAll('[data-i18n-aria-label]').forEach(function (el) {
      var key = el.getAttribute('data-i18n-aria-label')
      if (t[key] !== undefined) el.setAttribute('aria-label', t[key])
    })
    document.querySelectorAll('[data-i18n-title]').forEach(function (el) {
      var key = el.getAttribute('data-i18n-title')
      if (t[key] !== undefined) el.setAttribute('title', t[key])
    })
  }

  function bindVersion() {
    document.querySelectorAll('[data-version]').forEach(function (el) {
      el.textContent = RELEASES.current ? 'v' + RELEASES.current : ''
    })
    document.querySelectorAll('[data-release-date]').forEach(function (el) {
      el.textContent = RELEASES.lastUpdated || ''
    })
  }

  var roadmapFilter = 'all'

  function statusText(status) {
    if (status === 'released') return t.statusReleased
    if (status === 'active') return t.statusActive
    return t.statusPlanned
  }

  function normalizeRoadmapStatus(status) {
    if (status === 'released' || status === 'active' || status === 'planned') return status
    return 'planned'
  }

  function syncRoadmapFilterControls() {
    var wrap = document.getElementById('roadmapFilters')
    if (wrap) {
      wrap.querySelectorAll('[data-rm-filter]').forEach(function (btn) {
        var active = (btn.getAttribute('data-rm-filter') || 'all') === roadmapFilter
        btn.classList.toggle('is-active', active)
        btn.setAttribute('aria-pressed', active ? 'true' : 'false')
      })
    }
    var statusEl = document.getElementById('roadmapFilterStatus')
    if (!statusEl) return
    var phases = (RELEASES.roadmap && typeof RELEASES.roadmap === 'object') ? RELEASES.roadmap : {}
    var total = 0
    var shown = 0
    ;['now', 'next', 'later'].forEach(function (phase) {
      var items = Array.isArray(phases[phase]) ? phases[phase] : []
      total += items.length
      items.forEach(function (item) {
        if (roadmapFilter === 'all' || normalizeRoadmapStatus(item.status) === roadmapFilter) shown += 1
      })
    })
    statusEl.textContent = total > 0
      ? t.roadmapFilterCount.replace('{shown}', String(shown)).replace('{total}', String(total))
      : ''
  }

  function bindRoadmapFilter() {
    var wrap = document.getElementById('roadmapFilters')
    if (!wrap) return
    wrap.querySelectorAll('[data-rm-filter]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        roadmapFilter = btn.getAttribute('data-rm-filter') || 'all'
        renderRoadmap()
      })
    })
  }

  function renderRoadmap() {
    var root = document.getElementById('roadmapList')
    if (!root) return
    var groups = [
      { key: 'now', label: t.phaseNow },
      { key: 'next', label: t.phaseNext },
      { key: 'later', label: t.phaseLater },
    ]
    var phases = (RELEASES.roadmap && typeof RELEASES.roadmap === 'object') ? RELEASES.roadmap : {}
    var hasAny = groups.some(function (g) { return Array.isArray(phases[g.key]) && phases[g.key].length })
    if (!hasAny) {
      root.innerHTML = '<p class="release-empty">' + esc(t.roadmapEmpty) + '</p>'
      syncRoadmapFilterControls()
      return
    }
    var visible = groups.map(function (group) {
      var items = Array.isArray(phases[group.key]) ? phases[group.key] : []
      return {
        group: group,
        items: items.filter(function (item) {
          return roadmapFilter === 'all' || normalizeRoadmapStatus(item.status) === roadmapFilter
        }),
      }
    })
    var shown = visible.reduce(function (count, entry) { return count + entry.items.length }, 0)
    syncRoadmapFilterControls()
    if (!shown) {
      root.innerHTML = '<p class="release-empty">' + esc(t.roadmapFilterEmpty) + '</p>'
      return
    }
    root.innerHTML = visible.map(function (entry) {
      if (!entry.items.length) return ''
      var cards = entry.items.map(function (item) {
        var copy = item[lang] || item.en || {}
        return '<article class="rm-card">'
          + '<div class="rm-card-top"><span class="rm-status mono">' + esc(statusText(item.status)) + '</span>'
          + '<span class="rm-id mono">' + esc(item.id || '') + '</span></div>'
          + '<h4>' + esc(copy.title || '') + '</h4>'
          + '<p>' + esc(copy.desc || '') + '</p>'
          + '</article>'
      }).join('')
      return '<div class="rm-phase"><h3 class="rm-phase-title">' + esc(entry.group.label) + '</h3>'
        + '<div class="rm-phase-grid">' + cards + '</div></div>'
    }).join('')
  }

  /* ===================== GitHub Milestones 只读同步 =====================
     只读镜像：只 GET GitHub 公开 REST API，不带 token、不写回仓库、不伪造数据；
     失败 / 空 / 加载三态独立于本地路线图，API 不可达时不影响 #roadmapList 的本地数据。 */
  var MS_GITHUB_API = 'https://api.github.com/repos/hongmaple0820/scale-engine/milestones?state=all&per_page=100&sort=due_on&direction=asc'
  var MS_GITHUB_URL = 'https://github.com/hongmaple0820/scale-engine/milestones'

  var milestoneState = { loading: false, failed: false, items: null, syncedAt: '' }

  function normalizeMilestone(raw) {
    if (!raw || typeof raw !== 'object') return null
    var number = Number(raw.number)
    if (!isFinite(number)) return null
    var open = Number(raw.open_issues)
    var closed = Number(raw.closed_issues)
    return {
      number: number,
      title: typeof raw.title === 'string' ? raw.title : '',
      state: raw.state === 'closed' ? 'closed' : 'open',
      description: typeof raw.description === 'string' ? raw.description : '',
      dueOn: typeof raw.due_on === 'string' && raw.due_on ? raw.due_on.slice(0, 10) : '',
      openIssues: isFinite(open) && open > 0 ? Math.floor(open) : 0,
      closedIssues: isFinite(closed) && closed > 0 ? Math.floor(closed) : 0,
      htmlUrl: typeof raw.html_url === 'string' && raw.html_url.indexOf('https://github.com/') === 0
        ? raw.html_url
        : MS_GITHUB_URL + '/' + number,
    }
  }

  function sortMilestones(items) {
    return items.slice().sort(function (a, b) {
      if (a.state !== b.state) return a.state === 'open' ? -1 : 1
      if (a.dueOn !== b.dueOn) {
        if (!a.dueOn) return 1
        if (!b.dueOn) return -1
        return a.dueOn < b.dueOn ? -1 : 1
      }
      return a.number - b.number
    })
  }

  function renderMilestones() {
    var statusEl = document.getElementById('milestoneStatus')
    var list = document.getElementById('milestoneList')
    if (!statusEl || !list) return
    if (milestoneState.loading) {
      statusEl.textContent = t.milestoneLoading
      list.innerHTML = ''
      return
    }
    if (milestoneState.failed) {
      statusEl.textContent = t.milestoneFailed
      list.innerHTML = '<p class="release-empty"><a class="ms-fallback-link" href="' + esc(MS_GITHUB_URL)
        + '" target="_blank" rel="noopener">' + esc(t.milestoneLink) + '</a></p>'
      return
    }
    if (!Array.isArray(milestoneState.items)) {
      statusEl.textContent = ''
      list.innerHTML = ''
      return
    }
    if (!milestoneState.items.length) {
      statusEl.textContent = t.milestoneSynced.replace('{count}', '0').replace('{time}', milestoneState.syncedAt)
      list.innerHTML = '<p class="release-empty">' + esc(t.milestoneEmpty) + '</p>'
      return
    }
    statusEl.textContent = t.milestoneSynced
      .replace('{count}', String(milestoneState.items.length))
      .replace('{time}', milestoneState.syncedAt)
    list.innerHTML = milestoneState.items.map(function (item) {
      var total = item.openIssues + item.closedIssues
      var pct = total > 0 ? Math.round((item.closedIssues / total) * 100) : 0
      var stateLabel = '[' + (item.state === 'closed' ? t.milestoneClosed : t.milestoneOpen) + ']'
      var progressLabel = t.milestoneProgress
        .replace('{closed}', String(item.closedIssues))
        .replace('{total}', String(total))
      var due = item.dueOn ? t.milestoneDue.replace('{date}', item.dueOn) : t.milestoneNoDue
      return '<article class="ms-card" data-ms-state="' + esc(item.state) + '">'
        + '<div class="ms-card-top"><span class="ms-state mono">' + esc(stateLabel) + '</span>'
        + '<span class="ms-number mono">#' + esc(item.number) + '</span></div>'
        + '<h4><a href="' + esc(item.htmlUrl) + '" target="_blank" rel="noopener">' + esc(item.title) + '</a></h4>'
        + (item.description ? '<p class="ms-desc">' + esc(item.description) + '</p>' : '')
        + '<div class="ms-meta mono"><span>' + esc(due) + '</span><span>' + esc(progressLabel) + '</span></div>'
        + '<div class="ms-bar" role="progressbar" aria-valuemin="0" aria-valuemax="' + esc(total)
        + '" aria-valuenow="' + esc(item.closedIssues) + '" aria-label="' + esc(progressLabel) + '">'
        + '<span style="width:' + pct + '%"></span></div>'
        + '<a class="ms-link mono" href="' + esc(item.htmlUrl) + '" target="_blank" rel="noopener">'
        + esc(t.milestoneView) + '</a>'
        + '</article>'
    }).join('')
  }

  function loadMilestones() {
    if (milestoneState.loading) return
    milestoneState.loading = true
    milestoneState.failed = false
    renderMilestones()
    fetchJson(MS_GITHUB_API, { Accept: 'application/vnd.github+json' })
      .then(function (data) {
        if (!Array.isArray(data)) throw new Error('unexpected milestones payload')
        milestoneState.items = sortMilestones(data.map(normalizeMilestone).filter(Boolean))
        milestoneState.syncedAt = new Date().toISOString().slice(11, 19) + ' UTC'
        milestoneState.loading = false
        milestoneState.failed = false
        renderMilestones()
      })
      .catch(function () {
        milestoneState.loading = false
        milestoneState.failed = true
        renderMilestones()
      })
  }

  function bindMilestones() {
    var btn = document.getElementById('milestoneRefresh')
    if (btn) btn.addEventListener('click', function () { loadMilestones() })
  }

  function renderChangelog() {
    var root = document.getElementById('changelogList')
    if (!root) return
    var entries = Array.isArray(RELEASES.changelog) ? RELEASES.changelog : []
    if (!entries.length) {
      root.innerHTML = '<p class="release-empty">' + esc(t.clEmpty) + '</p>'
      return
    }
    root.innerHTML = entries.map(function (entry) {
      var copy = entry[lang] || entry.en || {}
      var sections = [
        { key: 'added', label: t.clAdded },
        { key: 'changed', label: t.clChanged },
        { key: 'fixed', label: t.clFixed },
      ].map(function (sec) {
        var lines = Array.isArray(copy[sec.key]) ? copy[sec.key] : []
        if (!lines.length) return ''
        return '<div class="cl-section"><h5>' + esc(sec.label) + '</h5><ul>'
          + lines.map(function (line) { return '<li>' + esc(line) + '</li>' }).join('')
          + '</ul></div>'
      }).join('')
      var releaseUrl = REPO_URL + '/releases'
      var version = esc(entry.version || '')
      var head = '<div class="cl-head"><span class="cl-version mono">' + version + '</span>'
        + '<span class="cl-date mono">' + esc(entry.date || '') + '</span>'
        + (copy.tag ? '<span class="cl-tag mono">' + esc(copy.tag) + '</span>' : '')
        + (entry.version === RELEASES.current ? '<span class="cl-badge mono">' + esc(t.roadmapCurrent) + '</span>' : '')
        + '<a class="cl-link mono" href="' + releaseUrl + '" target="_blank" rel="noopener">' + esc(t.clViewRelease) + '</a></div>'
      return '<article class="cl-entry">' + head + sections + '</article>'
    }).join('')
  }

  var CAPS = [
    { icon: '01', key: 'capFlow', desc: 'capFlowDesc' },
    { icon: '02', key: 'capGates', desc: 'capGatesDesc' },
    { icon: '03', key: 'capAiOs', desc: 'capAiOsDesc' },
    { icon: '04', key: 'capShield', desc: 'capShieldDesc' },
    { icon: '05', key: 'capOrch', desc: 'capOrchDesc' },
    { icon: '06', key: 'capCortex', desc: 'capCortexDesc' },
    { icon: '07', key: 'capMemory', desc: 'capMemoryDesc' },
    { icon: '08', key: 'capMulti', desc: 'capMultiDesc' },
    { icon: '09', key: 'capStudio', desc: 'capStudioDesc' },
  ]

  function renderCapabilities() {
    var root = document.getElementById('capGrid')
    if (!root) return
    root.innerHTML = CAPS.map(function (cap) {
      return '<article class="cap-card"><div class="cap-icon mono" aria-hidden="true">' + cap.icon + '</div>'
        + '<h3>' + esc(t[cap.key]) + '</h3><p>' + esc(t[cap.desc]) + '</p></article>'
    }).join('')
  }

  // slug 必须与 scripts/docs/build-pages.mjs 的 DOC_SOURCES 一致（发版校验会比对清单）。
  var LEARN_DOCS = [
    { slug: 'quickstart', file: 'docs/start/quickstart.md', title: 'learnDocQuick', desc: 'learnDocQuickDesc' },
    { slug: 'npx-install', file: 'docs/start/npx-interactive-install.md', title: 'learnDocNpx', desc: 'learnDocNpxDesc' },
    { slug: 'agent-workflow', file: 'docs/start/agent-full-workflow.md', title: 'learnDocWorkflow', desc: 'learnDocWorkflowDesc' },
    { slug: 'getting-started', file: 'docs/guides/GETTING_STARTED.md', title: 'learnDocGetting', desc: 'learnDocGettingDesc' },
    { slug: 'learning-path', file: 'docs/guides/LEARNING_PATH.md', title: 'learnDocPath', desc: 'learnDocPathDesc' },
  ]

  function renderLearnDocs() {
    var root = document.getElementById('learnDocs')
    if (!root) return
    var cards = LEARN_DOCS.map(function (doc) {
      return '<a class="learn-doc" href="#doc/' + esc(doc.slug) + '" data-open-doc="' + esc(doc.slug) + '">'
        + '<span class="learn-doc-title">' + esc(t[doc.title]) + ' ↗</span>'
        + '<span class="learn-doc-desc">' + esc(t[doc.desc]) + '</span>'
        + '<span class="learn-doc-path mono">' + esc(doc.file) + '</span></a>'
    }).join('')
    // 全部文档：打开站内阅读器（侧栏列出全部 9 篇，含 README / ROADMAP / CHANGELOG / LICENSE）。
    root.innerHTML = cards + '<a class="learn-doc learn-doc-all" href="#doc/quickstart" data-open-doc="quickstart">' + esc(t.learnMore) + '</a>'
  }

  var INSTALL_COMMANDS = {
    npx: 'npx -y @hongmaple0820/scale-engine@latest install --dir .',
    global: 'npm install -g @hongmaple0820/scale-engine\nscale install --dir .',
  }

  function renderInstall() {
    var code = document.getElementById('installCode')
    if (!code) return
    var active = 'npx'
    function draw() {
      code.textContent = INSTALL_COMMANDS[active]
      document.querySelectorAll('[data-install-tab]').forEach(function (btn) {
        var on = btn.getAttribute('data-install-tab') === active
        btn.classList.toggle('is-active', on)
        btn.setAttribute('aria-selected', on ? 'true' : 'false')
      })
    }
    document.querySelectorAll('[data-install-tab]').forEach(function (btn) {
      btn.addEventListener('click', function () { active = btn.getAttribute('data-install-tab'); draw() })
    })
    draw()
    var copyBtn = document.getElementById('copyInstallBtn')
    if (copyBtn) {
      copyBtn.addEventListener('click', function () {
        var text = INSTALL_COMMANDS[active]
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(function () {
            copyBtn.textContent = t.copiedBtn
            setTimeout(function () { copyBtn.textContent = t.copyBtn }, 1500)
          })
        }
      })
    }
  }

  /* 双托管入口：页脚静态 URL 是兜底；有 site-links.js 时以单一数据源覆盖 href 与可读 URL。 */
  function bindSiteLinks() {
    var data = typeof window !== 'undefined' ? window.SCALE_SITE_LINKS : null
    if (!data) return
    var anchors = document.querySelectorAll('[data-site-link]')
    for (var i = 0; i < anchors.length; i += 1) {
      var key = anchors[i].getAttribute('data-site-link')
      var entry = data[key]
      if (!entry || !entry.url) continue
      anchors[i].setAttribute('href', entry.url)
      var urlNode = anchors[i].querySelector('.site-link-url')
      if (urlNode) urlNode.textContent = entry.url
    }
  }

  /* 窄屏导航折叠：按钮展开/收起，点菜单项或外部区域自动收起，Esc 关闭，宽屏复位。 */
  /* 内容驱动导航折叠：不依赖固定 px 断点（英文导航自然宽约 670px，中文约 460px，
     同一 1440px 视口中文放得下、英文却会压到右侧按钮）。测量 header 内容真实宽度，
     只有 inline 放不下时才折叠；语言切换、resize、字体加载后都会重新测量。 */
  var NAV_COMPACT_BREAKPOINT = 1120
  var syncNavMode = function () {}

  function bindNavToggle() {
    var toggle = document.getElementById('navToggle')
    var nav = document.getElementById('primaryNav')
    var header = document.querySelector('.header-inner')
    if (!toggle || !nav || !header) return
    function setNavOpen(open) {
      nav.classList.toggle('is-open', open)
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false')
    }
    function inlineOverflows() {
      var wasCompact = header.classList.contains('nav-compact')
      header.classList.remove('nav-compact')
      /* 导航项 white-space:nowrap，被压缩时 nav.scrollWidth > nav.clientWidth；
         溢出的文字会盖到右侧按钮却仍在 header 宽度内，故不能只测 header.scrollWidth。 */
      var overflow = nav.scrollWidth > nav.clientWidth + 1
      if (wasCompact) header.classList.add('nav-compact')
      return overflow
    }
    syncNavMode = function () {
      var compact = window.innerWidth <= NAV_COMPACT_BREAKPOINT || inlineOverflows()
      header.classList.toggle('nav-compact', compact)
      if (!compact && nav.classList.contains('is-open')) setNavOpen(false)
    }
    toggle.addEventListener('click', function (e) {
      e.stopPropagation()
      setNavOpen(!nav.classList.contains('is-open'))
    })
    nav.addEventListener('click', function (e) {
      if (e.target && e.target.closest && e.target.closest('a')) setNavOpen(false)
    })
    document.addEventListener('click', function (e) {
      if (!nav.classList.contains('is-open')) return
      if (nav.contains(e.target) || toggle.contains(e.target)) return
      setNavOpen(false)
    })
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && nav.classList.contains('is-open')) setNavOpen(false)
    })
    window.addEventListener('resize', syncNavMode)
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(syncNavMode).catch(function () {})
    }
    syncNavMode()
  }

  /* 快速上到顶 / 快速下到底：固定悬浮按钮；到达边界弱化，尊重减动效偏好。 */
  function bindQuickJump() {
    var jumpTopBtn = document.getElementById('jumpTop')
    var jumpBottomBtn = document.getElementById('jumpBottom')
    if (!jumpTopBtn || !jumpBottomBtn) return
    function prefersReducedMotion() {
      return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    }
    function pageBottom() {
      return Math.max(
        0,
        Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0) - window.innerHeight
      )
    }
    function syncQuickJump() {
      var y = window.scrollY || document.documentElement.scrollTop || 0
      jumpTopBtn.classList.toggle('is-at-edge', y <= 2)
      jumpBottomBtn.classList.toggle('is-at-edge', pageBottom() - y <= 2)
    }
    function scrollToEdge(edge) {
      var top = edge === 'top' ? 0 : pageBottom()
      window.scrollTo({ top: top, behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
      syncQuickJump()
    }
    jumpTopBtn.addEventListener('click', function () { scrollToEdge('top') })
    jumpBottomBtn.addEventListener('click', function () { scrollToEdge('bottom') })
    var ticking = false
    window.addEventListener('scroll', function () {
      if (ticking) return
      ticking = true
      var run = function () { ticking = false; syncQuickJump() }
      if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(run)
      else window.setTimeout(run, 80)
    }, { passive: true })
    window.addEventListener('resize', syncQuickJump)
    syncQuickJump()
  }

  function bindToggles() {
    var langBtn = document.getElementById('langToggle')
    var themeBtn = document.getElementById('themeToggle')
    if (langBtn) {
      langBtn.addEventListener('click', function () {
        lang = lang === 'zh' ? 'en' : 'zh'
        t = I18N[lang]
        document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en'
        try { localStorage.setItem('scale.site.lang', lang) } catch (e) { /* ignore */ }
        langBtn.textContent = lang === 'zh' ? 'EN' : '中文'
        renderAll()
        syncNavMode()
        if (searchState.open) searchRenderResults()
      })
      langBtn.textContent = lang === 'zh' ? 'EN' : '中文'
    }
    if (themeBtn) {
      themeBtn.addEventListener('click', function () {
        var next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark'
        document.documentElement.setAttribute('data-theme', next)
        try { localStorage.setItem('scale.site.theme', next) } catch (e) { /* ignore */ }
        themeBtn.textContent = next === 'dark' ? '☀ Light' : '☾ Dark'
      })
      themeBtn.textContent = document.documentElement.getAttribute('data-theme') === 'dark' ? '☀ Light' : '☾ Dark'
    }
  }

  var SPONSORS = (typeof window !== 'undefined' && window.SCALE_SPONSORS) || []
  var sponsorIndex = 0
  var sponsorTimer = null

  function sponsorLocale(item) {
    return (item && item[lang]) || item && item.en || {}
  }

  function sponsorHref(item) {
    return item && typeof item.url === 'string' ? item.url : '#sponsor'
  }

  function renderSponsorStrip() {
    var strip = document.getElementById('sponsorStrip')
    var track = document.getElementById('sponsorStripTrack')
    if (!strip || !track) return
    if (!SPONSORS.length) {
      strip.hidden = true
      return
    }
    var item = SPONSORS[sponsorIndex % SPONSORS.length]
    var copy = sponsorLocale(item)
    track.innerHTML = '<a class="sponsor-strip-item" href="' + esc(sponsorHref(item)) + '" target="_blank" rel="noopener noreferrer sponsored">' +
      '<span class="sponsor-strip-mark mono" aria-hidden="true">' + esc(item.mark || '★') + '</span>' +
      '<span class="sponsor-strip-name">' + esc(item.name || 'Sponsor') + '</span>' +
      '<span class="sponsor-strip-pitch">' + esc(copy.pitch || '') + '</span>' +
      '<span class="sponsor-strip-arrow" aria-hidden="true">↗</span>' +
      '</a>'
  }

  function renderSponsorList() {
    var list = document.getElementById('sponsorList')
    if (!list) return
    if (!SPONSORS.length) {
      list.innerHTML = '<p class="sponsor-empty">' + esc(t.sponsorDesc) + '</p>'
      return
    }
    list.innerHTML = SPONSORS.map(function (item) {
      var copy = sponsorLocale(item)
      var category = (item.category && item.category[lang]) || (item.category && item.category.en) || ''
      var tags = Array.isArray(copy.tags) ? copy.tags : []
      return '<article class="sponsor-card">' +
        '<div class="sponsor-card-head">' +
          '<span class="sponsor-card-mark mono" aria-hidden="true">' + esc(item.mark || '★') + '</span>' +
          '<div><p class="res-tag mono">' + esc(t.sponsorStripTag) + ' · ' + esc(category) + '</p>' +
          '<h3>' + esc(item.name || 'Sponsor') + '</h3></div>' +
        '</div>' +
        '<p class="sponsor-pitch">' + esc(copy.pitch || '') + '</p>' +
        '<p class="sponsor-detail">' + esc(copy.detail || '') + '</p>' +
        '<div class="sponsor-why"><span class="sponsor-why-tag mono">' + esc(t.sponsorWhyTag) + '</span>' +
          '<p>' + esc(copy.why || '') + '</p></div>' +
        (tags.length ? '<div class="sponsor-why"><span class="sponsor-why-tag mono">' + esc(t.sponsorTagsTag) + '</span>' +
          '<ul class="sponsor-tags">' + tags.map(function (tag) { return '<li>' + esc(tag) + '</li>' }).join('') + '</ul></div>' : '') +
        '<a class="btn btn-primary btn-sm sponsor-cta" href="' + esc(sponsorHref(item)) + '" target="_blank" rel="noopener noreferrer sponsored">' +
          esc(copy.cta || t.sponsorStripMore) + '</a>' +
        '</article>'
    }).join('')
  }

  function stopSponsorCarousel() {
    if (sponsorTimer) {
      clearInterval(sponsorTimer)
      sponsorTimer = null
    }
  }

  function startSponsorCarousel() {
    stopSponsorCarousel()
    if (SPONSORS.length < 2) return
    var reduceMotion = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduceMotion) return
    sponsorTimer = setInterval(function () {
      sponsorIndex = (sponsorIndex + 1) % SPONSORS.length
      renderSponsorStrip()
    }, 6000)
  }

  function bindSponsorStrip() {
    var strip = document.getElementById('sponsorStrip')
    var close = document.getElementById('sponsorStripClose')
    if (!strip) return
    var dismissed = false
    try { dismissed = localStorage.getItem('scale.site.sponsorDismissed') === '1' } catch (e) { /* ignore */ }
    if (dismissed) strip.hidden = true
    if (close) {
      close.addEventListener('click', function () {
        strip.hidden = true
        stopSponsorCarousel()
        try { localStorage.setItem('scale.site.sponsorDismissed', '1') } catch (e) { /* ignore */ }
      })
    }
    strip.addEventListener('mouseenter', stopSponsorCarousel)
    strip.addEventListener('mouseleave', startSponsorCarousel)
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) stopSponsorCarousel()
      else startSponsorCarousel()
    })
  }

  function renderSponsors() {
    renderSponsorStrip()
    renderSponsorList()
    var strip = document.getElementById('sponsorStrip')
    if (strip && !strip.hidden) startSponsorCarousel()
  }

  function renderAll() {
    applyI18n()
    bindVersion()
    renderSponsors()
    renderRoadmap()
    renderChangelog()
    renderCapabilities()
    renderLearnDocs()
    if (openDocSlug && window.SCALE_DOC_MANIFEST) renderDocNav(window.SCALE_DOC_MANIFEST, openDocSlug)
    if (guestbookState.loading || Array.isArray(guestbookState.items)) renderGuestbook()
    if (milestoneState.loading || milestoneState.failed || Array.isArray(milestoneState.items)) renderMilestones()
    syncGuestbookTarget(true)
  }

  function openLightbox(imgEl) {
    var lb = document.getElementById('qrLightbox')
    var lbImg = document.getElementById('lightboxImg')
    var lbCap = document.getElementById('lightboxCaption')
    if (!lb || !lbImg || !imgEl) return
    lbImg.src = imgEl.currentSrc || imgEl.src
    lbImg.alt = imgEl.alt || ''
    if (lbCap) {
      var box = imgEl.closest('.qr-box')
      var cap = box ? box.querySelector('.qr-caption') : null
      lbCap.textContent = cap ? cap.textContent : (imgEl.alt || '')
    }
    lb.classList.add('is-open')
    lb.setAttribute('aria-hidden', 'false')
  }

  function closeLightbox() {
    var lb = document.getElementById('qrLightbox')
    if (lb) {
      lb.classList.remove('is-open')
      lb.setAttribute('aria-hidden', 'true')
    }
  }

  function bindLightbox() {
    /* 图片在本地 / Pages 路径下偶发加载失败时回退到 raw.githubusercontent。 */
    document.querySelectorAll('img[data-fallback-src]').forEach(function (img) {
      img.addEventListener('error', function () {
        var fb = img.getAttribute('data-fallback-src')
        if (fb && !img.dataset.fallbackApplied) {
          img.dataset.fallbackApplied = '1'
          img.src = fb
        }
      })
    })
    document.querySelectorAll('.qr-box').forEach(function (card) {
      var img = card.querySelector('.qr-zoomable')
      if (!img) return
      card.setAttribute('role', 'button')
      card.setAttribute('tabindex', '0')
      card.addEventListener('click', function () { openLightbox(img) })
      card.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openLightbox(img) }
      })
    })
    var lbClose = document.getElementById('lightboxClose')
    if (lbClose) lbClose.addEventListener('click', closeLightbox)
    var lb = document.getElementById('qrLightbox')
    if (lb) lb.addEventListener('click', function (e) { if (e.target === lb) closeLightbox() })
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeLightbox() })
  }

  /* ===================== 站内文档阅读器（#doc/<slug>） ===================== */
  var openDocSlug = ''
  var lastNonDocHash = '#learn'
  var lastFocused = null
  var scriptPromises = {}

  function cacheVersion() {
    return encodeURIComponent(RELEASES.current || '1')
  }

  function loadScriptOnce(src, isReady) {
    if (isReady()) return Promise.resolve()
    if (scriptPromises[src]) return scriptPromises[src]
    var promise = new Promise(function (resolve, reject) {
      var script = document.createElement('script')
      script.src = src
      script.async = true
      script.onload = function () { resolve() }
      script.onerror = function () {
        delete scriptPromises[src]
        reject(new Error('failed to load ' + src))
      }
      document.head.appendChild(script)
    })
    scriptPromises[src] = promise
    return promise
  }

  function ensureManifest() {
    if (window.SCALE_DOC_MANIFEST && Array.isArray(window.SCALE_DOC_MANIFEST.docs)) {
      return Promise.resolve(window.SCALE_DOC_MANIFEST)
    }
    return loadScriptOnce('./docs-manifest.js?v=' + cacheVersion(), function () {
      return Boolean(window.SCALE_DOC_MANIFEST && Array.isArray(window.SCALE_DOC_MANIFEST.docs))
    }).then(function () { return window.SCALE_DOC_MANIFEST })
  }

  function loadDocPage(slug) {
    return ensureManifest().then(function (manifest) {
      var exists = manifest.docs.some(function (doc) { return doc.slug === slug })
      if (!exists) throw new Error('document not in manifest: ' + slug)
      return loadScriptOnce('./pages/' + slug + '.js?v=' + cacheVersion(), function () {
        return Boolean(window.SCALE_DOCS && window.SCALE_DOCS[slug])
      }).then(function () { return window.SCALE_DOCS[slug] })
    })
  }

  function docSlugFromHash() {
    var match = /^#doc\/([a-z0-9-]+)$/i.exec(location.hash || '')
    return match ? match[1].toLowerCase() : ''
  }

  function renderDocNav(manifest, activeSlug) {
    var root = document.getElementById('docNav')
    if (!root) return
    var groups = [
      { key: 'start', label: t.docGroupStart },
      { key: 'guides', label: t.docGroupGuides },
      { key: 'project', label: t.docGroupProject },
    ]
    var docs = (manifest && Array.isArray(manifest.docs)) ? manifest.docs : []
    root.innerHTML = groups.map(function (group) {
      var items = docs.filter(function (doc) { return doc.group === group.key })
      if (!items.length) return ''
      return '<div class="doc-nav-group"><span class="doc-nav-label mono">' + esc(group.label) + '</span>'
        + items.map(function (doc) {
          var active = doc.slug === activeSlug
          return '<a class="doc-nav-link' + (active ? ' is-active' : '') + '" href="#doc/' + esc(doc.slug) + '" data-open-doc="' + esc(doc.slug) + '"'
            + (active ? ' aria-current="page"' : '') + '>' + esc(doc.title || doc.slug) + '</a>'
        }).join('') + '</div>'
    }).join('')
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text)
    return new Promise(function (resolve, reject) {
      try {
        var area = document.createElement('textarea')
        area.value = text
        area.setAttribute('readonly', '')
        area.style.position = 'fixed'
        area.style.opacity = '0'
        document.body.appendChild(area)
        area.select()
        var ok = document.execCommand('copy')
        document.body.removeChild(area)
        if (ok) resolve(); else reject(new Error('copy failed'))
      } catch (error) { reject(error) }
    })
  }

  function enhanceDocBody(root) {
    if (!root) return
    root.querySelectorAll('pre.doc-pre').forEach(function (pre) {
      if (pre.querySelector('.doc-copy')) return
      var button = document.createElement('button')
      button.type = 'button'
      button.className = 'doc-copy mono'
      button.textContent = t.docCopy
      button.addEventListener('click', function () {
        var code = pre.querySelector('code')
        copyText(code ? code.textContent : pre.textContent).then(function () {
          button.textContent = t.docCopied
          setTimeout(function () { button.textContent = t.docCopy }, 1500)
        }).catch(function () { /* 剪贴板不可用时保持原样 */ })
      })
      pre.appendChild(button)
    })
    root.querySelectorAll('img').forEach(function (img) {
      img.classList.add('doc-zoomable')
      img.addEventListener('click', function () { openLightbox(img) })
    })
  }

  /** 在指定容器内高亮关键词（跳过 code/pre，避免破坏命令文本）；返回命中数。 */
  function highlightTerms(root, terms) {
    if (!root || !Array.isArray(terms) || !terms.length) return 0
    var lower = terms.map(function (term) { return term.toLowerCase() }).filter(Boolean)
    if (!lower.length) return 0
    var count = 0
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: function (node) {
        if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT
        var parent = node.parentElement
        if (parent && /^(CODE|PRE|MARK|SCRIPT|STYLE)$/i.test(parent.tagName)) return NodeFilter.FILTER_REJECT
        return NodeFilter.FILTER_ACCEPT
      }
    })
    var nodes = []
    while (walker.nextNode()) nodes.push(walker.currentNode)
    nodes.forEach(function (node) {
      var text = node.nodeValue
      var low = text.toLowerCase()
      var hit = lower.some(function (term) { return low.indexOf(term) >= 0 })
      if (!hit) return
      var ranges = []
      lower.forEach(function (term) {
        var from = 0
        var at
        while ((at = low.indexOf(term, from)) >= 0) {
          ranges.push([at, at + term.length])
          from = at + term.length
        }
      })
      if (!ranges.length) return
      ranges.sort(function (a, b) { return a[0] - b[0] })
      var merged = []
      ranges.forEach(function (range) {
        var last = merged[merged.length - 1]
        if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1])
        else merged.push([range[0], range[1]])
      })
      var frag = document.createDocumentFragment()
      var cursor = 0
      merged.forEach(function (range) {
        if (range[0] > cursor) frag.appendChild(document.createTextNode(text.slice(cursor, range[0])))
        var mark = document.createElement('mark')
        mark.textContent = text.slice(range[0], range[1])
        frag.appendChild(mark)
        cursor = range[1]
        count += 1
      })
      if (cursor < text.length) frag.appendChild(document.createTextNode(text.slice(cursor)))
      node.parentNode.replaceChild(frag, node)
    })
    return count
  }

  var pendingHighlight = []

  function openDocBySlug(slug) {
    var viewer = document.getElementById('docViewer')
    var titleEl = document.getElementById('docTitle')
    var fileEl = document.getElementById('docFile')
    var body = document.getElementById('docBody')
    var source = document.getElementById('docSource')
    if (!viewer || !titleEl || !fileEl || !body) return
    if (!openDocSlug) lastFocused = document.activeElement
    openDocSlug = slug
    viewer.classList.add('is-open')
    viewer.setAttribute('aria-hidden', 'false')
    document.body.classList.add('doc-open')
    titleEl.textContent = t.docLoading
    fileEl.textContent = ''
    source.href = 'https://github.com/hongmaple0820/scale-engine'
    body.innerHTML = '<p class="doc-state mono">' + esc(t.docLoading) + '</p>'
    body.scrollTop = 0
    var closeBtn = document.getElementById('docViewerClose')
    if (closeBtn) closeBtn.focus({ preventScroll: true })

    loadDocPage(slug).then(function (doc) {
      if (openDocSlug !== slug) return
      var manifest = window.SCALE_DOC_MANIFEST || {}
      var entry = (manifest.docs || []).filter(function (item) { return item.slug === slug })[0] || {}
      renderDocNav(manifest, slug)
      titleEl.textContent = doc.title || entry.title || slug
      fileEl.textContent = doc.file || entry.file || ''
      source.href = 'https://github.com/' + (manifest.repo || 'hongmaple0820/scale-engine')
        + '/blob/' + (manifest.branch || 'master') + '/' + (doc.file || entry.file || '')
      body.innerHTML = doc.html || ''
      enhanceDocBody(body)
      if (pendingHighlight.length) {
        var hits = highlightTerms(body, pendingHighlight)
        pendingHighlight = []
        var firstMark = body.querySelector('mark')
        if (firstMark) firstMark.scrollIntoView({ block: 'center' })
        if (hits) {
          var notice = document.createElement('p')
          notice.className = 'doc-search-note mono'
          notice.textContent = lang === 'zh' ? '已高亮 ' + hits + ' 处匹配' : hits + ' match' + (hits === 1 ? '' : 'es') + ' highlighted'
          body.insertBefore(notice, body.firstChild)
        }
      }
      body.scrollTop = 0
    }).catch(function () {
      if (openDocSlug !== slug) return
      ensureManifest().then(function (manifest) {
        if (openDocSlug !== slug) return
        renderDocNav(manifest, slug)
      }).catch(function () { /* 清单也不可用时保留提示 */ })
      titleEl.textContent = slug
      fileEl.textContent = ''
      body.innerHTML = '<p class="doc-state mono">' + esc(t.docMissing) + '</p>'
    })
  }

  function hideDocViewer() {
    var viewer = document.getElementById('docViewer')
    if (!viewer) return
    viewer.classList.remove('is-open')
    viewer.setAttribute('aria-hidden', 'true')
    document.body.classList.remove('doc-open')
    openDocSlug = ''
  }

  function closeDocViewer() {
    var wasOpen = openDocSlug
    if (!wasOpen) return
    hideDocViewer()
    var target = lastNonDocHash || '#learn'
    if (/^#doc\//.test(location.hash || '')) {
      try {
        history.replaceState(null, '', location.pathname + location.search + target)
      } catch (error) {
        location.hash = target
      }
    }
    if (lastFocused && typeof lastFocused.focus === 'function') {
      try { lastFocused.focus({ preventScroll: true }) } catch (error) { /* ignore */ }
    }
    lastFocused = null
  }

  function bindDocViewer() {
    var viewer = document.getElementById('docViewer')
    if (!viewer) return
    var closeBtn = document.getElementById('docViewerClose')
    if (closeBtn) closeBtn.addEventListener('click', closeDocViewer)
    viewer.addEventListener('click', function (e) { if (e.target === viewer) closeDocViewer() })
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return
      var lightbox = document.getElementById('qrLightbox')
      if (lightbox && lightbox.classList.contains('is-open')) return
      var searchOverlay = document.getElementById('searchOverlay')
      if (searchOverlay && searchOverlay.classList.contains('is-open')) return
      closeDocViewer()
    })
    window.addEventListener('hashchange', function () {
      var slug = docSlugFromHash()
      if (slug) {
        openDocBySlug(slug)
      } else {
        if (location.hash) lastNonDocHash = location.hash
        hideDocViewer()
      }
    })
    syncDocRoute()
  }

  function syncDocRoute() {
    var slug = docSlugFromHash()
    if (slug) openDocBySlug(slug)
  }

  /* ===================== 全局搜索（文档全文 + 站点章节，索引来自 search-index.js） ===================== */
  var SEARCH = (typeof window !== 'undefined' && window.SCALE_SEARCH_INDEX) || { docChunks: [], sections: [] }
  var searchState = { open: false, results: [], active: -1, lastFocused: null }
  var searchMaxResults = 12

  function searchTokenize(query) {
    var raw = String(query || '').toLowerCase().trim()
    // 中文按连续汉字整体保留，英文/数字按空白切；空格分隔支持多词。
    return raw.split(/\s+/).filter(function (term) { return term.length >= 1 }).slice(0, 8)
  }

  function searchScore(haystack, terms) {
    var text = String(haystack || '').toLowerCase()
    if (!text || !terms.length) return 0
    var score = 0
    for (var i = 0; i < terms.length; i++) {
      var term = terms[i]
      var at = text.indexOf(term)
      if (at < 0) return 0 // 所有词都必须命中（AND）
      score += 3
      if (at === 0 || /[\s，。、：:·\-\/>]/.test(text.charAt(at - 1))) score += 2 // 词首加权
      score += Math.min(2, (text.split(term).length - 1)) // 多次出现加权
    }
    return score
  }

  function searchBuildResults(query) {
    var terms = searchTokenize(query)
    if (!terms.length) return []
    var found = []
    SEARCH.docChunks.forEach(function (chunk) {
      var titleScore = searchScore(chunk.docTitle + ' ' + chunk.heading, terms) * 3
      var bodyScore = searchScore(chunk.text, terms)
      var score = titleScore + bodyScore
      if (!score) return
      found.push({
        kind: 'doc', score: score, slug: chunk.slug,
        title: chunk.docTitle, heading: chunk.heading, text: chunk.text,
        terms: terms,
      })
    })
    SEARCH.sections.forEach(function (section) {
      var label = lang === 'zh' ? section.zh : section.en
      var score = searchScore(label, terms) * 2
      if (!score) return
      found.push({
        kind: 'section', score: score, id: section.id,
        title: label, text: label, terms: terms,
      })
    })
    found.sort(function (a, b) { return b.score - a.score })
    // 同一文档最多 3 块，避免单篇刷屏
    var perDoc = {}
    var result = []
    for (var i = 0; i < found.length && result.length < searchMaxResults; i++) {
      var item = found[i]
      if (item.kind === 'doc') {
        perDoc[item.slug] = (perDoc[item.slug] || 0) + 1
        if (perDoc[item.slug] > 3) continue
      }
      result.push(item)
    }
    return result
  }

  function searchHighlightText(text, terms) {
    var safe = esc(text)
    if (!terms.length) return safe
    // 在已转义文本上按词高亮：词本身先转义再做不区分大小写替换。
    terms.forEach(function (term) {
      var escaped = esc(term).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      try {
        safe = safe.replace(new RegExp('(' + escaped + ')', 'gi'), '<mark>$1</mark>')
      } catch (e) { /* 非法正则跳过该词 */ }
    })
    return safe
  }

  function searchRenderResults() {
    var box = document.getElementById('searchResults')
    var count = document.getElementById('searchCount')
    if (!box) return
    var query = (document.getElementById('searchInput') || {}).value || ''
    if (!String(query).trim()) {
      box.innerHTML = '<p class="search-empty">' + esc(t.searchIntro) + '</p>'
      if (count) count.textContent = ''
      searchState.results = []
      searchState.active = -1
      return
    }
    var results = searchBuildResults(query)
    searchState.results = results
    searchState.active = results.length ? 0 : -1
    if (count) count.textContent = t.searchCount.replace('{count}', results.length)
    if (!results.length) {
      box.innerHTML = '<div class="search-empty"><strong>' + esc(t.searchEmptyTitle) + '</strong><br />' + esc(t.searchEmptyBody) + '</div>'
      return
    }
    box.innerHTML = results.map(function (item, index) {
      var kind = item.kind === 'doc' ? t.searchKindDoc : t.searchKindSection
      var title = item.kind === 'doc' ? (item.heading !== item.title ? item.title + ' · ' + item.heading : item.title) : item.title
      return '<button class="search-result' + (index === 0 ? ' is-active' : '') + '" type="button" role="option" aria-selected="' + (index === 0) + '" data-search-index="' + index + '">' +
        '<span class="search-result-head"><span class="search-result-kind mono">' + esc(kind) + '</span>' +
        '<span class="search-result-title">' + searchHighlightText(title, item.terms) + '</span></span>' +
        '<span class="search-result-snippet">' + searchHighlightText(item.text, item.terms) + '</span>' +
        '</button>'
    }).join('')
  }

  function searchSetActive(index) {
    var results = document.querySelectorAll('#searchResults .search-result')
    if (!results.length) return
    var next = (index + results.length) % results.length
    searchState.active = next
    results.forEach(function (el, i) {
      el.classList.toggle('is-active', i === next)
      el.setAttribute('aria-selected', i === next ? 'true' : 'false')
    })
    results[next].scrollIntoView({ block: 'nearest' })
  }

  function searchActivate(index) {
    var item = searchState.results[index]
    if (!item) return
    searchClose()
    if (item.kind === 'doc') {
      pendingHighlight = item.terms.slice()
      var target = '#doc/' + item.slug
      if (location.hash === target) {
        openDocBySlug(item.slug)
      } else {
        location.hash = target // hashchange 触发 openDocBySlug，读取 pendingHighlight
      }
    } else {
      var section = document.getElementById(item.id)
      if (section) section.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }

  function searchOpen() {
    var overlay = document.getElementById('searchOverlay')
    var input = document.getElementById('searchInput')
    if (!overlay || !input) return
    searchState.open = true
    searchState.lastFocused = document.activeElement
    overlay.classList.add('is-open')
    overlay.setAttribute('aria-hidden', 'false')
    document.body.classList.add('search-open')
    input.value = ''
    searchRenderResults()
    input.focus({ preventScroll: true })
  }

  function searchClose() {
    var overlay = document.getElementById('searchOverlay')
    if (!overlay || !searchState.open) return
    searchState.open = false
    overlay.classList.remove('is-open')
    overlay.setAttribute('aria-hidden', 'true')
    document.body.classList.remove('search-open')
    if (searchState.lastFocused && typeof searchState.lastFocused.focus === 'function') {
      try { searchState.lastFocused.focus({ preventScroll: true }) } catch (error) { /* ignore */ }
    }
    searchState.lastFocused = null
  }

  function bindSearch() {
    var openBtn = document.getElementById('searchOpen')
    var overlay = document.getElementById('searchOverlay')
    var input = document.getElementById('searchInput')
    var closeBtn = document.getElementById('searchClose')
    if (!openBtn || !overlay || !input) return
    openBtn.addEventListener('click', searchOpen)
    if (closeBtn) closeBtn.addEventListener('click', searchClose)
    overlay.addEventListener('click', function (e) { if (e.target === overlay) searchClose() })
    input.addEventListener('input', searchRenderResults)
    input.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); searchSetActive(searchState.active + 1) }
      else if (e.key === 'ArrowUp') { e.preventDefault(); searchSetActive(searchState.active - 1) }
      else if (e.key === 'Enter') { e.preventDefault(); searchActivate(searchState.active) }
    })
    var results = document.getElementById('searchResults')
    if (results) {
      results.addEventListener('click', function (e) {
        var btn = e.target.closest ? e.target.closest('.search-result') : null
        if (btn) searchActivate(Number(btn.getAttribute('data-search-index')))
      })
      results.addEventListener('mousemove', function (e) {
        var btn = e.target.closest ? e.target.closest('.search-result') : null
        if (btn) {
          var idx = Number(btn.getAttribute('data-search-index'))
          if (idx !== searchState.active) searchSetActive(idx)
        }
      })
    }
    document.addEventListener('keydown', function (e) {
      // Ctrl/Cmd+K 唤起（在 docViewer/lightbox 之上也可唤起）
      if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault()
        if (searchState.open) searchClose()
        else searchOpen()
        return
      }
      if (e.key === 'Escape' && searchState.open) {
        e.preventDefault()
        searchClose()
      }
    })
  }

  /* ===================== 在线留言板（GitHub + Gitee 多仓库 Issues 真实数据） ===================== */
  var GB_PREFIX = '[Guestbook]'
  var GB_GITHUB_API = 'https://api.github.com/repos/hongmaple0820/scale-engine/issues?state=all&per_page=100&sort=created&direction=desc'
  /* GitHub Issues 列表接口未认证限额极低（403 限流常见），回退到独立配额的 Search API。 */
  var GB_GITHUB_SEARCH_API = 'https://api.github.com/search/issues?q=repo%3Ahongmaple0820%2Fscale-engine+is%3Aissue+in%3Atitle+%22%5BGuestbook%5D%22&per_page=100&sort=created&order=desc'
  var GB_GITEE_API = 'https://gitee.com/api/v5/repos/hongmaple/scale-engine/issues?state=all&per_page=100&sort=created&direction=desc'
  var GB_GITHUB_NEW = 'https://github.com/hongmaple0820/scale-engine/issues/new'
  var GB_GITEE_NEW = 'https://gitee.com/hongmaple/scale-engine/issues/new'

  var GB_SOURCES = [
    {
      id: 'github',
      label: 'GitHub',
      repo: 'hongmaple0820/scale-engine',
      load: loadGithubMessages,
    },
    {
      id: 'gitee',
      label: 'Gitee',
      repo: 'hongmaple/scale-engine',
      load: loadGiteeMessages,
    },
  ]

  var guestbookState = { loading: false, items: null, failures: [] }

  function fetchJson(url, headers) {
    return new Promise(function (resolve, reject) {
      if (typeof fetch !== 'function') { reject(new Error('fetch unavailable')); return }
      var controller = typeof AbortController !== 'undefined' ? new AbortController() : null
      var timer = controller ? setTimeout(function () { controller.abort() }, 7000) : null
      fetch(url, { headers: headers || {}, signal: controller ? controller.signal : undefined })
        .then(function (response) {
          if (!response.ok) {
            var error = new Error('HTTP ' + response.status)
            error.status = response.status
            throw error
          }
          return response.json()
        })
        .then(function (data) {
          if (timer) clearTimeout(timer)
          resolve(data)
        })
        .catch(function (error) {
          if (timer) clearTimeout(timer)
          reject(error)
        })
    })
  }

  function withGithubSource(issue) {
    if (!issue || typeof issue !== 'object') return issue
    return {
      title: issue.title,
      body: issue.body,
      created_at: issue.created_at,
      html_url: issue.html_url,
      user: issue.user,
      pull_request: issue.pull_request,
      source: 'github',
    }
  }

  function loadGithubMessages() {
    return fetchJson(GB_GITHUB_API, { Accept: 'application/vnd.github+json' })
      .then(function (data) {
        return (Array.isArray(data) ? data : []).map(withGithubSource)
      })
      .catch(function (primaryError) {
        return fetchJson(GB_GITHUB_SEARCH_API, { Accept: 'application/vnd.github+json' })
          .then(function (data) {
            var items = data && Array.isArray(data.items) ? data.items : []
            return items.map(withGithubSource)
          })
          .catch(function () { throw primaryError })
      })
  }

  function loadGiteeMessages() {
    return fetchJson(GB_GITEE_API, { Accept: 'application/json' })
      .then(function (data) {
        return (Array.isArray(data) ? data : []).map(function (issue) {
          if (!issue || typeof issue !== 'object') return null
          return {
            title: issue.title,
            body: issue.body,
            created_at: issue.created_at,
            html_url: issue.html_url || (issue.number ? 'https://gitee.com/hongmaple/scale-engine/issues/' + issue.number : ''),
            user: { login: (issue.user && (issue.user.login || issue.user.name)) || '' },
            source: 'gitee',
          }
        }).filter(Boolean)
      })
  }

  function isGuestbookIssue(issue) {
    return Boolean(issue) && !issue.pull_request && typeof issue.title === 'string'
      && issue.title.trim().indexOf(GB_PREFIX) === 0
  }

  function guestbookSourceMeta(id) {
    for (var i = 0; i < GB_SOURCES.length; i += 1) {
      if (GB_SOURCES[i].id === id) return GB_SOURCES[i]
    }
    return GB_SOURCES[0]
  }

  function guestbookEntries() {
    return (guestbookState.items || []).map(function (issue) {
      var raw = String(issue.body || '').replace(/<!--[\s\S]*?-->/g, '').trim()
      var lines = raw ? raw.split(/\r?\n/) : []
      var author = ''
      while (lines.length && !lines[lines.length - 1].trim()) lines.pop()
      if (lines.length && /^—\s+/.test(lines[lines.length - 1].trim())) {
        author = lines.pop().trim().replace(/^—\s+/, '')
      }
      var text = lines.join('\n').trim() || String(issue.title || '').slice(GB_PREFIX.length).trim()
      var login = (issue.user && issue.user.login) || 'ghost'
      var source = guestbookSourceMeta(issue.source)
      return {
        text: text,
        author: author || ('@' + login),
        login: login,
        date: issue.created_at || '',
        url: issue.html_url || '',
        source: source.id,
        sourceLabel: source.label,
        sourceRepo: source.repo,
      }
    })
  }

  function renderGuestbook() {
    var list = document.getElementById('guestbookList')
    var count = document.getElementById('guestbookCount')
    if (!list) return
    if (guestbookState.loading) {
      if (count) count.textContent = ''
      list.innerHTML = '<p class="gb-state mono">' + esc(t.gbLoading) + '</p>'
      return
    }
    var failures = Array.isArray(guestbookState.failures) ? guestbookState.failures : []
    if (!Array.isArray(guestbookState.items) || failures.length >= GB_SOURCES.length) {
      if (count) count.textContent = ''
      list.innerHTML = '<p class="gb-state mono">' + esc(t.gbError) + '</p>'
      return
    }
    var entries = guestbookEntries()
    if (count) count.textContent = entries.length + ' ' + t.gbCountLabel
    var html = ''
    failures.forEach(function (id) {
      html += '<p class="gb-warn mono">' + esc(id === 'github' ? t.gbWarnGithub : t.gbWarnGitee) + '</p>'
    })
    if (!entries.length) {
      html += '<p class="gb-state mono">' + esc(t.gbEmpty) + '</p>'
    }
    html += entries.map(function (entry) {
      var date = ''
      try {
        var parsed = new Date(entry.date)
        if (!isNaN(parsed.getTime())) {
          date = parsed.toLocaleDateString(lang === 'zh' ? 'zh-CN' : 'en-US', {
            year: 'numeric', month: 'short', day: 'numeric',
          })
        }
      } catch (error) { date = entry.date }
      return '<article class="gb-item"><p class="gb-item-msg">' + esc(entry.text) + '</p>'
        + '<div class="gb-item-meta mono">'
        + '<span class="gb-source gb-source-' + esc(entry.source) + '" title="' + esc(entry.sourceRepo) + '">' + esc(entry.sourceLabel) + '</span>'
        + '<span>' + esc(entry.author) + '</span>'
        + (date ? '<span>' + esc(date) + '</span>' : '')
        + (entry.url ? '<a href="' + esc(entry.url) + '" target="_blank" rel="noopener">' + esc(t.gbViewIssue) + '</a>' : '')
        + '</div></article>'
    }).join('')
    list.innerHTML = html
  }

  function loadGuestbook() {
    if (guestbookState.loading) return
    guestbookState.loading = true
    renderGuestbook()
    if (typeof fetch !== 'function') {
      guestbookState.loading = false
      guestbookState.items = []
      guestbookState.failures = GB_SOURCES.map(function (source) { return source.id })
      renderGuestbook()
      return
    }
    Promise.all(GB_SOURCES.map(function (source) {
      return source.load().then(function (items) {
        return { source: source, ok: true, items: items }
      }, function () {
        return { source: source, ok: false, items: [] }
      })
    })).then(function (results) {
      var merged = []
      var failures = []
      results.forEach(function (result) {
        if (!result.ok) {
          failures.push(result.source.id)
          return
        }
        result.items.forEach(function (issue) {
          if (isGuestbookIssue(issue)) merged.push(issue)
        })
      })
      merged.sort(function (a, b) {
        return String(b.created_at || '').localeCompare(String(a.created_at || ''))
      })
      guestbookState.items = merged
      guestbookState.failures = failures
      guestbookState.loading = false
      renderGuestbook()
    })
  }

  function guestbookTarget(form) {
    var pick = form.querySelector('input[name="gbTarget"]:checked')
    return pick && pick.value === 'gitee' ? 'gitee' : 'github'
  }

  function legacyCopy(text) {
    try {
      var area = document.createElement('textarea')
      area.value = text
      area.setAttribute('readonly', '')
      area.style.position = 'fixed'
      area.style.opacity = '0'
      document.body.appendChild(area)
      area.select()
      var ok = typeof document.execCommand === 'function' && document.execCommand('copy')
      area.remove()
      return Boolean(ok)
    } catch (error) {
      return false
    }
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { return true }, function () { return legacyCopy(text) })
    }
    return Promise.resolve(legacyCopy(text))
  }

  function syncGuestbookTarget(updateHint) {
    var form = document.getElementById('guestbookForm')
    if (!form) return
    var target = guestbookTarget(form)
    form.querySelectorAll('.gb-target-opt').forEach(function (label) {
      var input = label.querySelector('input[name="gbTarget"]')
      label.classList.toggle('is-active', Boolean(input && input.checked))
    })
    var submit = document.getElementById('guestbookSubmit')
    if (submit) submit.textContent = target === 'gitee' ? t.gbSubmitGitee : t.gbSubmitGithub
    if (updateHint) {
      var hint = document.getElementById('guestbookHint')
      if (hint) {
        hint.classList.remove('is-error')
        hint.textContent = target === 'gitee' ? t.gbGiteeFormNote : t.gbFormNote
      }
    }
  }

  function bindGuestbook() {
    var refresh = document.getElementById('guestbookRefresh')
    if (refresh) refresh.addEventListener('click', function () { loadGuestbook() })
    var form = document.getElementById('guestbookForm')
    if (!form) return
    form.querySelectorAll('input[name="gbTarget"]').forEach(function (input) {
      input.addEventListener('change', function () { syncGuestbookTarget(true) })
    })
    syncGuestbookTarget(true)
    form.addEventListener('submit', function (e) {
      e.preventDefault()
      var nameEl = document.getElementById('gbName')
      var msgEl = document.getElementById('gbMessage')
      var hint = document.getElementById('guestbookHint')
      var message = String((msgEl && msgEl.value) || '').trim()
      var name = String((nameEl && nameEl.value) || '').trim()
      if (!message) {
        if (hint) { hint.textContent = t.gbRequired; hint.classList.add('is-error') }
        if (msgEl) { msgEl.setAttribute('aria-invalid', 'true'); msgEl.focus() }
        return
      }
      if (msgEl) msgEl.removeAttribute('aria-invalid')
      if (hint) hint.classList.remove('is-error')
      var target = guestbookTarget(form)
      var excerpt = message.replace(/\s+/g, ' ').slice(0, 60)
      var author = name || (lang === 'zh' ? '匿名访客' : 'Anonymous')
      var title = GB_PREFIX + ' ' + excerpt
      var body = message + '\n\n— ' + author + '\n\n<!-- scale-engine-guestbook -->'
      var base = target === 'gitee' ? GB_GITEE_NEW : GB_GITHUB_NEW
      var url = base + '?title=' + encodeURIComponent(title) + '&body=' + encodeURIComponent(body)
      if (target === 'gitee') {
        /* Gitee 新建 issue 必须登录，且预填参数未公开保证：先复制正文，再打开新建页由用户粘贴提交。 */
        var copying = copyText(message + '\n\n— ' + author)
        window.open(url, '_blank', 'noopener')
        copying.then(function (ok) {
          if (hint) {
            hint.textContent = ok ? t.gbGiteeOpened : t.gbCopyFailed
            hint.classList.remove('is-error')
          }
        })
        return
      }
      window.open(url, '_blank', 'noopener')
      if (hint) { hint.textContent = t.gbOpened; hint.classList.remove('is-error') }
    })
  }

  /* 第一方多站点计数 Worker（stats.hongmaple.top，共用同一 Worker + KV，site=scale-engine 独立账本）。
     GET /api/stats 纯读不计数，POST /api/hit 才计数；四项防污染闸（本地只读 / prerendering /
     webdriver / 会话只 hit 一次）+ 60s 缓存；POST 失败退化纯 GET；都失败显示「—」，绝不编数字。 */
  var TELEMETRY_API = 'https://stats.hongmaple.top'
  var TELEMETRY_SITE = 'scale-engine'
  var TELEMETRY_CACHE_KEY = 'scale.site.telemetry:v1'
  var TELEMETRY_HIT_KEY = 'scale.site.telemetry:hit'
  var TELEMETRY_VID_KEY = 'scale.site.vid'
  var TELEMETRY_CACHE_TTL = 60 * 1000
  function telemetryVisitorId() {
    try {
      var vid = localStorage.getItem(TELEMETRY_VID_KEY)
      if (!vid || !/^[A-Za-z0-9-]{8,64}$/.test(vid)) {
        vid = (typeof crypto !== 'undefined' && crypto.randomUUID)
          ? crypto.randomUUID()
          : 'v' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10)
        localStorage.setItem(TELEMETRY_VID_KEY, vid)
      }
      return vid
    } catch (e) { return '' }
  }
  function telemetryLocalPreview() {
    if (!/^https?:$/.test(location.protocol)) return true
    return /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])$/i.test(location.hostname)
  }
  function telemetryCanHit() {
    if (telemetryLocalPreview()) return false
    if (document.prerendering) return false
    if (navigator.webdriver) return false
    return true
  }
  function fetchWithTimeout(url, opts, ms) {
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null
    var timer = ctrl ? setTimeout(function () { ctrl.abort() }, ms) : 0
    return fetch(url, Object.assign({}, opts || {}, ctrl ? { signal: ctrl.signal } : {}))
      .then(function (r) { if (timer) clearTimeout(timer); return r },
            function (e) { if (timer) clearTimeout(timer); throw e })
  }
  function fetchTelemetry(hit) {
    var base = TELEMETRY_API + (hit ? '/api/hit' : '/api/stats') + '?site=' + encodeURIComponent(TELEMETRY_SITE)
    var opts = hit
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ vid: telemetryVisitorId() }) }
      : { method: 'GET' }
    return fetchWithTimeout(base, opts, 12000).then(function (r) {
      if (!r || !r.ok) return null
      return r.json()
    }).then(function (j) {
      if (!j || j.ok !== true) return null
      if (j.site !== TELEMETRY_SITE) return null
      return j
    }).catch(function () { return null })
  }
  function paintTelemetry(v) {
    var pulse = document.getElementById('sitePulse')
    var set = function (id, val) { var el = document.getElementById(id); if (el) el.textContent = val }
    set('hud-telemetry-pv', v.pv)
    set('hud-telemetry-uv', v.uv)
    set('hud-telemetry-online', v.online)
    set('hud-telemetry-today', v.today)
    if (!pulse) return
    pulse.setAttribute('data-state', v.state)
    pulse.setAttribute('data-online', v.live ? 'live' : 'idle')
    if (v.state === 'offline') {
      pulse.setAttribute('data-i18n-title', 'pulseUnavailable')
      pulse.setAttribute('title', t.pulseUnavailable)
    } else {
      pulse.removeAttribute('data-i18n-title')
      pulse.removeAttribute('title')
    }
  }
  function bindSitePulse() {
    var pulse = document.getElementById('sitePulse')
    if (!pulse) return
    var num = function (n) { return typeof n === 'number' && isFinite(n) && n >= 0 ? String(n) : '—' }
    function paintStats(j, state) {
      paintTelemetry({
        pv: num(j && j.pv), uv: num(j && j.uv), online: num(j && j.online),
        today: num(j && j.todayUv), live: !!(j && typeof j.online === 'number' && j.online > 0),
        state: state
      })
    }
    paintStats(null, 'loading')
    try {
      var cached = JSON.parse(sessionStorage.getItem(TELEMETRY_CACHE_KEY) || 'null')
      if (cached && Date.now() - cached.at < TELEMETRY_CACHE_TTL && cached.data) {
        paintStats(cached.data, 'ready')
        return
      }
    } catch (e) { /* sessionStorage 不可用时忽略 */ }
    var hit = telemetryCanHit()
    if (hit) {
      try { if (sessionStorage.getItem(TELEMETRY_HIT_KEY)) hit = false } catch (e) { /* ignore */ }
    }
    fetchTelemetry(hit).then(function (j) {
      if (hit && j) { try { sessionStorage.setItem(TELEMETRY_HIT_KEY, '1') } catch (e) { /* ignore */ } }
      if (!j && hit) return fetchTelemetry(false)
      return j
    }).then(function (j) {
      if (!j) { paintStats(null, 'offline'); return }
      paintStats(j, 'ready')
      try { sessionStorage.setItem(TELEMETRY_CACHE_KEY, JSON.stringify({ at: Date.now(), data: j })) } catch (e) { /* ignore */ }
    })
  }

  /* GitHub Star：主用 shields.io 服务端缓存 JSON（不占访客 IP 的 GitHub 匿名配额），失败回落公开 API，两端都不可达保留中性占位。 */
  var STAR_REPO = 'hongmaple0820/scale-engine'
  var STAR_CACHE_KEY = 'scale.site.githubStars'
  function parseStarCount(raw) {
    if (typeof raw === 'number') return isFinite(raw) && raw >= 0 ? raw : null
    if (typeof raw !== 'string') return null
    var s = raw.trim().replace(/,/g, '')
    if (/^\d+$/.test(s)) return Number(s)
    var k = /^(\d+(?:\.\d+)?)\s*k$/i.exec(s)
    if (k) return Math.round(Number(k[1]) * 1000)
    return null
  }
  function bindStarCount() {
    var card = document.getElementById('starPulse')
    var el = document.getElementById('ghStars')
    if (!card || !el) return
    function setValue(value, ok) {
      el.textContent = typeof value === 'number' && isFinite(value) && value >= 0 ? String(value) : '—'
      card.classList.toggle('is-unavailable', !ok)
      if (ok) {
        card.removeAttribute('data-i18n-title')
        card.removeAttribute('title')
      } else {
        card.setAttribute('data-i18n-title', 'starUnavailable')
        card.setAttribute('title', t.starUnavailable)
      }
    }
    try {
      var cached = JSON.parse(sessionStorage.getItem(STAR_CACHE_KEY) || 'null')
      if (cached && typeof cached.value === 'number' && Date.now() - cached.at < 30 * 60 * 1000) {
        setValue(cached.value, true)
        return
      }
    } catch (e) { /* file:// 或隐私模式下忽略 */ }
    if (typeof fetch !== 'function') { setValue(null, false); return }
    // 主端点：shields.io 服务端缓存 JSON，不占用访客 IP 的 GitHub 匿名配额（60 次/小时）；
    // 失败回落 GitHub 公开 API；两端都不可达时保留中性占位 —，不写死或伪造数字。
    var sources = [
      {
        url: 'https://img.shields.io/github/stars/' + STAR_REPO + '.json',
        pick: function (data) { return parseStarCount(data && (data.value != null ? data.value : data.message)) }
      },
      {
        url: 'https://api.github.com/repos/' + STAR_REPO,
        headers: { 'Accept': 'application/vnd.github+json' },
        pick: function (data) { return parseStarCount(data && data.stargazers_count) }
      }
    ]
    function trySource(i) {
      if (i >= sources.length) { setValue(null, false); return }
      var src = sources[i]
      fetch(src.url, { headers: src.headers, cache: 'no-store' }).then(function (response) {
        if (!response.ok) throw new Error('HTTP ' + response.status)
        return response.json()
      }).then(function (data) {
        var value = src.pick(data)
        if (value == null) throw new Error('invalid star count')
        setValue(value, true)
        try { sessionStorage.setItem(STAR_CACHE_KEY, JSON.stringify({ value: value, at: Date.now() })) } catch (e) { /* ignore */ }
      }).catch(function () { trySource(i + 1) })
    }
    trySource(0)
  }

  bindSiteLinks()
  bindNavToggle()
  bindQuickJump()
  bindToggles()
  bindSponsorStrip()
  bindSearch()
  bindRoadmapFilter()
  bindMilestones()
  bindLightbox()
  bindDocViewer()
  bindGuestbook()
  bindSitePulse()
  bindStarCount()
  renderInstall()
  renderAll()
  syncNavMode()
  loadGuestbook()
  loadMilestones()
})()
