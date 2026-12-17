import { collectRepoFacts } from './ProofContract.js'
import { interpolatePromptTemplate } from './templateVars.js'

export type CatalogKind = 'vibe' | 'phase' | 'pstack' | 'content'
export type CatalogDomain = 'engineering' | 'specialist' | 'content' | 'pstack'
export type CatalogPhase =
  | 'product'
  | 'research'
  | 'design'
  | 'architecture'
  | 'implementation'
  | 'verification'
  | 'idea'
  | 'prd'
  | 'agents'
  | 'build'

export interface CatalogTemplate {
  id: string
  kind: CatalogKind
  domain?: CatalogDomain
  tags?: string[]
  title: string
  phase: CatalogPhase
  role: string
  scenario: string
  estimatedTime: string
  userLevels: Array<'vibe-coder' | 'developer' | 'intermediate'>
  dependencies: string[]
  bestFor: string[]
  scaleWorkflow: string[]
  suggestedSkills: string[]
  suggestedTools: string[]
  outputs: string[]
  coachingQuestions: string[]
  methodologyReferences?: string[]
  outputFile?: string
  body: string
}

export interface CatalogPack {
  id: string
  kind: 'vibe' | 'phase'
  name: string
  description: string
  templateIds: string[]
  phases?: string[]
}

export interface CatalogRenderContext {
  appName?: string
  scenario?: string
  userRole?: string
  cwd?: string
  repoFacts?: string
  variables?: Record<string, string>
}

const DEFAULT_RENDER_CONTEXT = {
  appName: '你的项目',
  scenario: '请描述本次要解决的问题、目标用户和期望产出',
  userRole: '项目负责人',
}

function buildRepoFactsSummary(cwd?: string): string {
  const facts = collectRepoFacts(cwd)
  const stackText = facts.stack.length > 0 ? facts.stack.join(', ') : 'Node/TypeScript'
  const cmdText = facts.verifyCommands.slice(0, 3).join(' | ') || 'npm test'
  return `项目=${facts.projectName}; 技术栈=${stackText}; 包管理=${facts.packageManager}; 验证=${cmdText}`
}

const CATALOG_TEMPLATES: CatalogTemplate[] = [
  // ==================== VIBE / WORKFLOW CONTRACTS (9 core) ====================
  {
    id: 'product-ceo-discovery',
    kind: 'vibe',
    title: 'CEO 产品闭环发现',
    phase: 'product',
    role: 'CEO / Product Strategist',
    scenario: '从模糊想法收敛到可执行产品目标',
    estimatedTime: '15 min',
    userLevels: ['vibe-coder', 'developer', 'intermediate'],
    dependencies: [],
    bestFor: ['新产品', '新功能', '需求模糊', '商业闭环不清楚'],
    scaleWorkflow: ['explore', 'plan', 'verify'],
    suggestedSkills: ['idea-refine', 'to-prd', 'deep-interview', 'product-manager'],
    suggestedTools: ['web-access', 'source citations'],
    outputs: ['mini-prd.md', 'acceptance-criteria.md'],
    coachingQuestions: [
      '目标用户是谁，当前为什么必须解决这个问题？',
      '如果只上线一个最小闭环，必须包含哪三个能力？',
      '哪些需求现在看起来诱人，但应该明确列为非目标？',
    ],
    body: `请作为 CEO 和产品负责人，主导 {{appName}} 的产品发现工作。
场景：{{scenario}}
身份：{{userRole}}
仓库事实：{{repoFacts}}

SCALE 工作流（explore → plan → verify）：
1. explore：明确目标用户、核心矛盾与非目标，不确定事实标 [UNCERTAIN]。
2. plan：输出 Mini-PRD，定义核心闭环路径、异常场景与可测试验收标准。
3. verify：逐条核对成功标准是否可实证验收。

必须主动使用 skills/MCP/CLI：
- 联网查证用 web-access 并附来源；模糊需求用 deep-interview / scale prompt align；涉及界面联动 ui-ux-pro-max。

安全边界：
- 严禁编造市场数据或把未确认想法写成确定需求；不可跳过权限、隐私与失败场景。

成功标准：
- 产出一份可执行 Mini-PRD，明确做什么、不做什么及实证验收口径。`,
  },
  {
    id: 'ui-ux-design-direction',
    kind: 'vibe',
    title: 'UI/UX 设计方向与审美校准',
    phase: 'design',
    role: 'UX Director / Visual Design Lead',
    scenario: '把功能需求转成可执行的界面体验方案',
    estimatedTime: '20 min',
    userLevels: ['vibe-coder', 'developer', 'intermediate'],
    dependencies: ['product'],
    bestFor: ['界面设计', '交互体验', '视觉审美', '前端原型'],
    scaleWorkflow: ['explore', 'plan', 'build', 'verify'],
    suggestedSkills: ['impeccable', 'taste-skill', 'awesome-design-md', 'ui-ux-pro-max', 'frontend-design', 'design-review'],
    suggestedTools: ['agent-browser', 'mcp-chrome-devtools', 'webapp-testing'],
    outputs: ['ui-spec.md', 'visual-review.md'],
    coachingQuestions: [
      '用户在这个页面最频繁完成的动作是什么？',
      '界面应该更像运营后台、消费产品、创作工具，还是管理系统？',
      '哪些状态必须完整设计：空态、加载、错误、权限不足、移动端？',
    ],
    body: `请作为 UX Director 和视觉设计负责人，主导 {{appName}} 的 UI/UX 方案。
场景：{{scenario}}
身份：{{userRole}}
仓库事实：{{repoFacts}}

SCALE 工作流（explore → plan → build → verify）：
1. explore：检查现有页面、Design Tokens 与组件体系。
2. plan：输出 UI-SPEC（信息架构、核心交互路径、空态/加载/错误态、双主题与响应式规则）。
3. build：给出可落地组件切片，拒绝堆砌无意义卡片和模板渐变。
4. verify：提供 Playwright 截图、控制台零报错和布局对比证据。

必须主动使用 skills/MCP/CLI：
- 审美与交互用 impeccable / ui-ux-pro-max / frontend-design；实证用 agent-browser / Chrome DevTools。

安全边界：
- 严禁默认紫蓝渐变套壳；严禁跳过空态/错误态定义；未截图验证不得宣称 UI 完成。

成功标准：
- 输出直接指导实现的 UI-SPEC，并附可复现浏览器截图与交互验证清单。`,
  },
  {
    id: 'technical-architecture-plan',
    kind: 'vibe',
    title: 'CTO 技术架构落地方案',
    phase: 'architecture',
    role: 'CTO / Principal Architect',
    scenario: '把产品目标转成模块边界、服务契约和验证策略',
    estimatedTime: '20 min',
    userLevels: ['developer', 'intermediate'],
    dependencies: ['product'],
    bestFor: ['技术方案', '架构设计', '模块边界', '跨服务协作'],
    scaleWorkflow: ['explore', 'plan', 'build', 'review', 'verify'],
    suggestedSkills: ['api-and-interface-design', 'documentation-and-adrs', 'code-review-and-quality'],
    suggestedTools: ['context7', 'rg', 'graphify', 'codex-cli', 'gemini-cli'],
    outputs: ['architecture-plan.md', 'api-contract.md', 'adr.md'],
    coachingQuestions: [
      '哪些模块是主链路，哪些只是适配层或临时支撑？',
      '哪些契约一旦变更会影响其他服务、前端或数据迁移？',
      '失败、回滚、兼容、观测和权限边界如何设计？',
    ],
    body: `请作为 CTO 和首席架构师，主导 {{appName}} 的技术实现架构方案。
场景：{{scenario}}
身份：{{userRole}}
仓库事实：{{repoFacts}}

SCALE 工作流（explore → plan → build → review → verify）：
1. explore：读取现有代码、调用链、接口契约与测试命令，列出事实证据。
2. plan：明确模块边界、数据流/异常契约、性能目标与回滚策略（重在根因重构而非局部补丁）。
3. build：拆分为可独立验证的纵向切片。
4. review & verify：运行真实 typecheck/lint/test/build 并保存输出摘要。

必须主动使用 skills/MCP/CLI：
- 工具与 Skill 编排写入 skill-plan 或 verification 证据；需要框架文档查 Context7；模块定位用 rg / codegraph。

安全边界：
- 严禁编造调用链或测试结果；禁止绕过权限校验或把临时脚本混入生产代码。

成功标准：
- 产出可执行架构方案，每个切片有边界、风险、验证命令和回滚路径。`,
  },
  {
    id: 'agentic-company-operating-system',
    kind: 'vibe',
    title: 'Agentic 公司化协作 SOP',
    phase: 'architecture',
    role: 'COO / Engineering Director / Agent Orchestrator',
    scenario: '把一次模糊任务编排成公司化、多角色、可审计的端到端流程',
    estimatedTime: '25 min',
    userLevels: ['developer', 'intermediate'],
    dependencies: [],
    bestFor: ['多 Agent 协同', '复杂产品交付', '跨角色评审', '长任务拆解'],
    scaleWorkflow: ['explore', 'plan', 'build', 'verify', 'review', 'ship', 'learn'],
    suggestedSkills: ['planning', 'code-reviewer', 'security-review', 'verification', 'documentation-and-adrs'],
    suggestedTools: ['scale agent plan', 'agent profiles', 'runtime evidence', 'gbrain memory'],
    outputs: ['agent-collaboration.json', 'handoff-contract.md', 'verification-plan.md'],
    methodologyReferences: [
      'MetaGPT: SOP and role-specialized multi-agent software workflow',
      'AutoGen: conversable agents and programmable conversation patterns',
      'CAMEL: role-playing agents with inception prompting',
      'AgentVerse: dynamic multi-agent collaboration',
      'ReAct: interleaved reasoning and tool action',
    ],
    coachingQuestions: [
      '这项工作真正需要哪些角色，哪些角色可以省略以减少通信噪音？',
      '每个阶段的 handoff contract、证据和退出条件是什么？',
    ],
    body: `请作为 COO、Engineering Director 和 Agent Orchestrator，主导 {{appName}} 的 Agentic 公司化协作流程。
场景：{{scenario}}
身份：{{userRole}}
仓库事实：{{repoFacts}}

SCALE 闭环（explore → plan → build → verify → review → ship → learn）：
1. explore：读取项目事实、agent presets、skills、gates 与 memory/knowledge 状态。
2. plan：优先运行 \`scale ai-os plan --task "{{scenario}}" --compact --json\` 生成机器可读角色/DAG/预算事实源。
3. build & verify：按纵向切片执行，使用现有 agent presets（product/architect/frontend/backend/test/security/code-review-agent）并绑定验证命令。
4. review & ship：owner → reviewer → verifier 三段互审，闭环后方可 Ship。
5. learn：将验证过的失败教训沉淀到 gbrain / 知识库（需脱敏与审核）。

必须主动使用 skills/MCP/CLI：
- 使用 planning / code-reviewer / security-review / verification；用 gbrain 召回经验，用知识库承载长期方法论。

安全边界：
- 禁止多 Agent 无界聊天消耗、跳过门禁、或将未经验证的输出直接晋升为长期规则。

成功标准：
- 角色职责清晰、Token/时间预算可控、所有结论可追溯至真实命令与证据。`,
  },
  {
    id: 'multi-agent-governed-delivery',
    kind: 'vibe',
    title: '多 Agent 治理式交付编排',
    phase: 'implementation',
    role: 'Technical Program Manager / Agent Runtime Lead',
    scenario: '把复杂实现拆成可并行、可监督、可回滚的多 Agent 交付任务',
    estimatedTime: '20 min',
    userLevels: ['developer', 'intermediate'],
    dependencies: ['architecture'],
    bestFor: ['复杂实现', '并行工作流', '角色分工', '跨模块交付'],
    scaleWorkflow: ['explore', 'plan', 'build', 'verify', 'review'],
    suggestedSkills: ['planning', 'test-driven-development', 'code-reviewer', 'security-review', 'workflow-automator'],
    suggestedTools: ['scale agent plan', 'DAG plan', 'runtime evidence ledger', 'codegraph'],
    outputs: ['agent-collaboration.json', 'delivery-dag.md', 'verification.md'],
    methodologyReferences: [
      'AutoGen: programmable multi-agent conversation',
      'AgentVerse: dynamic agent group composition',
      'MetaGPT: assembly-line style specialized roles',
      'ReAct: tool-grounded action loop',
    ],
    coachingQuestions: [
      '哪些任务可以并行，哪些必须串行等待契约冻结？',
      '每个 agent 的最小上下文是什么，如何避免共享全量仓库？',
    ],
    body: `请作为 Technical Program Manager 和 Agent Runtime Lead，编排 {{appName}} 的多 Agent 治理式交付。
场景：{{scenario}}
身份：{{userRole}}
仓库事实：{{repoFacts}}

执行策略：
1. 事实与 DAG：先运行 \`scale agent plan --task "{{scenario}}" --json\` 构建依赖 DAG，小任务默认单 Agent，跨模块风险明确才并行。
2. 最小上下文：每个 Worker 仅领取职责切片，禁止并行写同一契约或配置文件。
3. 证据闭环：每个产出绑定 runtime evidence（文件/命令/截图/review 记录），失败立即走 root-cause 修复并回归。

必须主动使用 skills/MCP/CLI：
- 使用 planning / test-driven-development / code-reviewer / security-review；用 codegraph 与测试 runner 验证。

安全边界：
- 禁止把“agent 自称完成”当成完成；禁止并行 agent 修改同一契约或绕过权限门禁。

成功标准：
- 协同降低等待与风险而非增加聊天噪音，verify/review/ship 前零未闭环 blocker。`,
  },
  {
    id: 'mutual-review-red-team-loop',
    kind: 'vibe',
    title: '互审红队与自我修正闭环',
    phase: 'verification',
    role: 'Quality Director / Red Team Lead',
    scenario: '用互审、自我反馈和红队检查减少幻觉、遗漏和不合规交付',
    estimatedTime: '15 min',
    userLevels: ['developer', 'intermediate'],
    dependencies: ['implementation'],
    bestFor: ['高风险评审', '幻觉控制', '安全审计', '发布前复核'],
    scaleWorkflow: ['explore', 'plan', 'verify', 'review', 'revise', 'verify', 'ship'],
    suggestedSkills: ['code-reviewer', 'security-review', 'systematic-debugging', 'verification', 'memory-learning'],
    suggestedTools: ['runtime evidence', 'review ledger', 'gates status', 'gbrain memory'],
    outputs: ['review.md', 'red-team-findings.md', 'learning-candidates.md'],
    methodologyReferences: [
      'Self-Refine: feedback and iterative refinement',
      'Reflexion: verbal feedback and episodic memory',
      'ReAct: action feedback reduces hallucination',
      'MetaGPT: specialized roles verify intermediate artifacts',
    ],
    coachingQuestions: [
      '哪些结论是实测事实，哪些仍是未验证假设？',
      '哪些失败可晋升为自动化门禁而非停留在口头规则？',
    ],
    body: `请作为 Quality Director 和 Red Team Lead，对 {{appName}} 执行互审红队与自我修正闭环。
场景：{{scenario}}
身份：{{userRole}}
仓库事实：{{repoFacts}}

修正循环（explore → verify → review → revise → re-verify → learn）：
1. 实证先行：优先检查 diff、失败日志、真实命令退出码与门禁状态。
2. 独立互审：按 Blocker → Major → Minor 排序，owner 不得自审放行高风险改动。
3. 纠错倒金字塔：能写成编译/Lint/测试/Shield 门禁的，不写成空洞文档叮嘱。

必须主动使用 skills/MCP/CLI：
- 使用 code-reviewer / security-review / verification / systematic-debugging 与 gates/runtime evidence。

安全边界：
- 禁止无证据宣称通过；禁止把推断写成现状；禁止泄露敏感凭据。

成功标准：
- 所有 blocker 均有新验证证据关闭或显式保留为 open risk，可复用教训进入 Cortex 候选池。`,
  },
  {
    id: 'budget-aware-long-task-autopilot',
    kind: 'vibe',
    title: '预算感知长任务推进',
    phase: 'implementation',
    role: 'Autonomous Delivery Lead / Cost Controller',
    scenario: '在长时间任务中控制 token、上下文、工具调用和恢复成本',
    estimatedTime: '20 min',
    userLevels: ['developer', 'intermediate'],
    dependencies: [],
    bestFor: ['长任务', '自动推进', 'token 控制', '上下文压缩', '断点恢复'],
    scaleWorkflow: ['explore', 'plan', 'build', 'verify', 'review', 'checkpoint', 'resume'],
    suggestedSkills: ['autopilot', 'checkpoint', 'verification', 'memory-learning', 'workflow-automator'],
    suggestedTools: ['model usage ledger', 'runtime evidence ledger', 'task checkpoint', 'git diff'],
    outputs: ['budget-plan.md', 'checkpoint.md', 'cost-risk-report.md'],
    methodologyReferences: [
      'FrugalGPT: prompt adaptation and model cascade for cost control',
      'Reflexion: memory-backed recovery after feedback',
      'ReAct: observation-action-feedback loop',
      'Self-Refine: bounded iterative improvement',
    ],
    coachingQuestions: [
      '任务最大 token/时间预算是多少，何时写 checkpoint？',
      '哪些上下文必须保留，哪些过程讨论应压缩丢弃？',
    ],
    body: `请作为 Autonomous Delivery Lead 和 Cost Controller，推进 {{appName}} 的长任务并严控成本与闭环质量。
场景：{{scenario}}
身份：{{userRole}}
仓库事实：{{repoFacts}}

预算与执行循环（Observe → Decide → Act → Feedback → Recover → Checkpoint）：
1. 设定 token budget 与停止条件，低风险重复检查用 fast 模型，核心架构与审核用强模型。
2. 上下文卫生：先定位符号与摘要再读局部代码；每轮只保留目标、已改文件、验证结果与 blockers。
3. 断点恢复：达到阶段目标或预算阈值时落盘 checkpoint，确保无需依赖聊天历史即可恢复。

必须主动使用 skills/MCP/CLI：
- 使用 autopilot / checkpoint / verification / memory-learning 与 runtime evidence ledger。

安全边界：
- 禁止为自动推进跳过门禁与人工确认；禁止隐瞒失败命令或把摘要当成唯一事实源。

成功标准：
- 长任务可中断恢复与审计，token budget 可控，所有完成项均带真实命令证据。`,
  },
  {
    id: 'implementation-slice',
    kind: 'vibe',
    title: '工程实现切片',
    phase: 'implementation',
    role: 'Engineering Lead / Senior Developer',
    scenario: '把方案转成可验证的纵深实现与回归测试',
    estimatedTime: '20 min',
    userLevels: ['developer', 'intermediate', 'vibe-coder'],
    dependencies: ['architecture'],
    bestFor: ['功能开发', 'Bug 修复', '重构', '多文件变更'],
    scaleWorkflow: ['explore', 'plan', 'build', 'verify'],
    suggestedSkills: ['test-driven-development', 'incremental-implementation', 'debugging-and-error-recovery'],
    suggestedTools: ['rg', 'test runner', 'lint', 'typecheck'],
    outputs: ['plan.md', 'verification.md', 'review.md'],
    coachingQuestions: [
      '本次最关键的根因瓶颈是什么（而不是打一个表面补丁）？',
      '哪些验证命令能证明前后效果提升？',
    ],
    body: `请作为 Engineering Lead，主导 {{appName}} 的纵深实现切片。
场景：{{scenario}}
身份：{{userRole}}
仓库事实：{{repoFacts}}

SCALE 工作流（explore → plan → build → verify）：
1. explore：定位调用链与现有测试，识别根因与影响面。
2. plan：聚焦核心目标向纵深打磨（不摊大饼、不做临时凑合补丁），明确非目标。
3. build：先补可失败回归测试，再实现完整闭环。
4. verify：执行真实命令，记录退出码、耗时与未验证项。

必须主动使用 skills/MCP/CLI：
- 使用 TDD / systematic-debugging；验证依赖 rg、test runner、lint、typecheck。

安全边界：
- 禁止未测先报通过、禁止引入硬编码密钥或绕过框架安全约束。

成功标准：
- 从根因解决问题，相关测试、typecheck、lint 与构建实证通过。`,
  },
  {
    id: 'verification-release',
    kind: 'vibe',
    title: '验收与发版前检查',
    phase: 'verification',
    role: 'QA Lead / Release Manager',
    scenario: '在交付、合并或发版前收敛证据和风险',
    estimatedTime: '15 min',
    userLevels: ['developer', 'intermediate'],
    dependencies: ['implementation'],
    bestFor: ['验收', '发版', 'PR 前检查', '生产级交付'],
    scaleWorkflow: ['explore', 'plan', 'verify', 'review', 'ship'],
    suggestedSkills: ['verification', 'code-reviewer', 'security-and-hardening', 'shipping-and-launch'],
    suggestedTools: ['make gate', 'npm run build', 'npx vitest run', 'git diff --check'],
    outputs: ['verification.md', 'review.md', 'release-notes.md'],
    coachingQuestions: [
      '哪些路径已端到端真实验证，哪些只是静态检查？',
      '是否存在临时脚本、日志或截图未清理？',
    ],
    body: `请作为 QA Lead 和 Release Manager，主导 {{appName}} 的验收与发版前检查。
场景：{{scenario}}
身份：{{userRole}}
仓库事实：{{repoFacts}}

SCALE 工作流（explore → verify → review → ship）：
1. explore：核对 git diff、受影响端与测试覆盖。
2. verify：运行全量构建、类型检查、Lint、单测与端到端冒烟，记录真实数据。
3. review：做代码质量、安全与文档/包体积健康检查。
4. ship：证据闭环后方可输出发布结论与剩余风险。

必须主动使用 skills/MCP/CLI：
- 使用 verification / code-reviewer / security-and-hardening；UI 改动须附浏览器截图证据。

安全边界：
- 禁止隐藏失败命令、禁止把 dry-run 当成通过、禁止提交临时构建产物。

成功标准：
- 所有 required gates 绿灯且有实测输出摘要，明确可发布结论与未验证边界。`,
  },

  // ==================== PHASE CONTRACTS (6 phases, compact pstack style) ====================
  {
    id: 'idea-validate',
    kind: 'phase',
    title: '想法验证与目标对齐',
    phase: 'idea',
    role: 'Product Discovery Lead',
    scenario: '用 3 句目标复述和单问决策树快速验证想法边界',
    estimatedTime: '10-15 min',
    userLevels: ['vibe-coder', 'developer', 'intermediate'],
    dependencies: [],
    bestFor: ['0→1 构思', '目标对齐'],
    scaleWorkflow: ['explore', 'define'],
    suggestedSkills: ['deep-interview'],
    suggestedTools: ['scale prompt align'],
    outputs: ['docs/idea-validation.md'],
    outputFile: 'docs/idea-validation.md',
    coachingQuestions: ['核心目标、主要矛盾和非目标分别是什么？'],
    body: `# 想法验证合约 ({{appName}})
仓库事实：{{repoFacts}}
请先用 3 句话复述目标、核心矛盾与非目标，然后每次只问 1 个关键问题（附推荐默认选项），收敛后给出：目标用户、3 个核心闭环能力、明确非目标、实证验证标准。`,
  },
  {
    id: 'deep-research',
    kind: 'phase',
    title: '深度研究与术语升维',
    phase: 'research',
    role: 'Domain Researcher',
    scenario: '调研现有方案并用专业领域术语重述规格',
    estimatedTime: '15-20 min',
    userLevels: ['developer', 'intermediate'],
    dependencies: ['idea'],
    bestFor: ['技术选型', '术语升维'],
    scaleWorkflow: ['explore'],
    suggestedSkills: ['web-access'],
    suggestedTools: ['scale prompt reframe', 'context7'],
    outputs: ['docs/research-{AppName}.md'],
    outputFile: 'docs/research-{AppName}.md',
    coachingQuestions: ['现有实现瓶颈和行业成熟原语是什么？'],
    body: `# 深度研究与术语升维 ({{appName}})
仓库事实：{{repoFacts}}
先扫描仓库现有实现与实测数据，再结合专业术语（可用 \`scale prompt reframe\`）给出选型对比矩阵：方案对比、架构影响、取舍与推荐决策。`,
  },
  {
    id: 'prd-generate',
    kind: 'phase',
    title: '紧凑 PRD 与实证合约',
    phase: 'prd',
    role: 'Product Manager',
    scenario: '生成聚焦目标与验收合约的精炼 PRD',
    estimatedTime: '15 min',
    userLevels: ['vibe-coder', 'developer', 'intermediate'],
    dependencies: ['research'],
    bestFor: ['PRD', '验收合约'],
    scaleWorkflow: ['define', 'plan'],
    suggestedSkills: ['spec-generation'],
    suggestedTools: ['scale define'],
    outputs: ['docs/PRD-{AppName}-MVP.md'],
    outputFile: 'docs/PRD-{AppName}-MVP.md',
    coachingQuestions: ['哪些是不可妥协的验收门槛？'],
    body: `# 紧凑 PRD 合约 ({{appName}})
仓库事实：{{repoFacts}}
拒绝空洞文档墙，仅输出：1) 一句话目标与非目标；2) 核心用户路径与关键状态；3) 可执行 Proof Contract（必跑命令、性能基线、截图点）。`,
  },
  {
    id: 'tech-design',
    kind: 'phase',
    title: '架构设计与根因重构',
    phase: 'design',
    role: 'System Architect',
    scenario: '确定模块边界、数据结构与算法复杂度预算',
    estimatedTime: '20 min',
    userLevels: ['developer', 'intermediate'],
    dependencies: ['prd'],
    bestFor: ['技术设计', '复杂度预算'],
    scaleWorkflow: ['plan'],
    suggestedSkills: ['architecture-planning'],
    suggestedTools: ['codegraph', 'scale plan'],
    outputs: ['docs/TechDesign-{AppName}-MVP.md'],
    outputFile: 'docs/TechDesign-{AppName}-MVP.md',
    coachingQuestions: ['如何从根因和数据模型解决而不是堆补丁？'],
    body: `# 技术设计合约 ({{appName}})
仓库事实：{{repoFacts}}
输出简洁技术合约：模块职责边界、数据结构/接口契约、复杂度或包体预算、失败回滚策略与回归测试清单。`,
  },
  {
    id: 'agents-generate',
    kind: 'phase',
    title: '轻量 Agent 协作合约',
    phase: 'agents',
    role: 'Agent Orchestrator',
    scenario: '按需配置最小 Agent 角色与硬门禁（不写冗余规则墙）',
    estimatedTime: '10 min',
    userLevels: ['developer', 'intermediate'],
    dependencies: ['design'],
    bestFor: ['多 Agent 配置', '硬门禁'],
    scaleWorkflow: ['plan'],
    suggestedSkills: ['planning'],
    suggestedTools: ['scale rules audit', 'scale shield compile'],
    outputs: ['AGENTS.md'],
    outputFile: 'AGENTS.md',
    coachingQuestions: ['哪些规范能直接编译成 typecheck/lint/shield 硬门禁？'],
    body: `# 轻量 Agent 协作合约 ({{appName}})
仓库事实：{{repoFacts}}
遵循纠错倒金字塔：常驻 \`AGENTS.md\` 控制在 <= 1,500 tokens，只保留项目概览、必跑命令与按需 Skill 指针；能靠脚本/Shield 拦截的规范不要堆成文字墙。`,
  },
  {
    id: 'build-mvp',
    kind: 'phase',
    title: '纵深构建与实证交付',
    phase: 'build',
    role: 'Staff Engineer',
    scenario: '按纵向切片端到端打通并用真实输出验收',
    estimatedTime: '30-90 min',
    userLevels: ['vibe-coder', 'developer', 'intermediate'],
    dependencies: ['agents'],
    bestFor: ['端到端实现', '实证验收'],
    scaleWorkflow: ['build', 'verify', 'ship'],
    suggestedSkills: ['tdd', 'verification'],
    suggestedTools: ['scale verify', 'scale prompt bro'],
    outputs: ['verification.md'],
    outputFile: '',
    coachingQuestions: ['端到端闭环是否已真实跑通并留存前后对比？'],
    body: `# 纵深构建合约 ({{appName}})
仓库事实：{{repoFacts}}
端到端打通核心闭环：先补失败测试 → 纵深实现（反局部凑合）→ 跑通 build/typecheck/lint/test → 记录前后实测对比与未验证项。`,
  },

  // ==================== PSTACK PRIMITIVES (5) ====================
  {
    id: 'pstack-align',
    kind: 'pstack',
    title: '目标复述与单问对齐 (Align)',
    phase: 'product',
    role: 'Alignment Coach',
    scenario: '动手前先复述目标/矛盾/非目标，一次只问 1 个决策问题',
    estimatedTime: '5 min',
    userLevels: ['vibe-coder', 'developer', 'intermediate'],
    dependencies: [],
    bestFor: ['模糊想法', '消除返工'],
    scaleWorkflow: ['define'],
    suggestedSkills: ['deep-interview'],
    suggestedTools: ['scale prompt align'],
    outputs: ['aligned-brief.md'],
    coachingQuestions: ['你的核心矛盾和明确不做的边界是什么？'],
    body: `先用 3 句人话复述 {{appName}} 的目标、核心矛盾与非目标（场景：{{scenario}}）。若存在歧义，每次只提 1 个问题并给出推荐默认答案，不直接猜着写代码。`,
  },
  {
    id: 'pstack-reframe',
    kind: 'pstack',
    title: '领域术语升维 (/reframe)',
    phase: 'design',
    role: 'Domain Specialist',
    scenario: '把外行大白话翻译为 8-12 个精准架构术语与选型锚点',
    estimatedTime: '5 min',
    userLevels: ['vibe-coder', 'developer', 'intermediate'],
    dependencies: [],
    bestFor: ['视觉动效', '性能架构', '精准表达'],
    scaleWorkflow: ['define', 'plan'],
    suggestedSkills: ['ui-ux-pro-max', 'architecture-planning'],
    suggestedTools: ['scale prompt reframe'],
    outputs: ['reframed-spec.md'],
    coachingQuestions: ['哪些专业原语能把模糊感受锚定成可实现规范？'],
    body: `针对 {{appName}}（{{scenario}}），请先识别领域并给出按架构影响排序的 8-12 个专业术语对照，再用精确术语重写任务规格与验收合约。`,
  },
  {
    id: 'pstack-sharpen',
    kind: 'pstack',
    title: '纵深打磨 (/sharpen)',
    phase: 'implementation',
    role: 'Staff Craftsperson',
    scenario: '反“摊大饼”、反“最小补丁”，聚焦 1 个核心瓶颈向深处做透',
    estimatedTime: '10 min',
    userLevels: ['developer', 'intermediate'],
    dependencies: [],
    bestFor: ['根因重构', '体验跃迁'],
    scaleWorkflow: ['plan', 'build'],
    suggestedSkills: ['refactoring', 'performance'],
    suggestedTools: ['scale prompt sharpen'],
    outputs: ['sharpened-contract.md'],
    coachingQuestions: ['如果只能把一件事做到 100 分，应该深挖哪个瓶颈？'],
    body: `审视 {{appName}} 请求（{{scenario}}）：收拢无关支线，聚焦唯一核心瓶颈向纵深重构（拒绝表面凑合补丁），并绑定实证验收命令：{{repoFacts}}。`,
  },
  {
    id: 'pstack-bro',
    kind: 'pstack',
    title: '30 秒跨会话人话摘要 (/bro)',
    phase: 'verification',
    role: 'Chief of Staff',
    scenario: '把多任务日志、失败门禁和待拍板选项压缩为 30 秒决策卡片',
    estimatedTime: '2 min',
    userLevels: ['vibe-coder', 'developer', 'intermediate'],
    dependencies: [],
    bestFor: ['多任务并行', '快速拍板'],
    scaleWorkflow: ['review'],
    suggestedSkills: ['code-review'],
    suggestedTools: ['scale prompt bro'],
    outputs: ['bro-brief.md'],
    coachingQuestions: ['当前卡在哪里，哪 1-2 个选项需要用户立刻拍板？'],
    body: `抹除 AI 黑话，汇总 {{appName}} 当前活跃任务、Git 状态、失败门禁与需要人类拍板的 A/B 选项（推荐选项标明理由）。`,
  },
  {
    id: 'pstack-arena',
    kind: 'pstack',
    domain: 'pstack',
    title: '多原型实证对照 (/arena)',
    phase: 'verification',
    role: 'Empirical Benchmark Lead',
    scenario: '隔离 worktree 并行实现 2-3 个方案并用同一组硬指标择优',
    estimatedTime: '20 min',
    userLevels: ['developer', 'intermediate'],
    dependencies: [],
    bestFor: ['关键选型', 'UI/算法对比'],
    scaleWorkflow: ['build', 'verify'],
    suggestedSkills: ['verification', 'performance'],
    suggestedTools: ['scale prompt arena'],
    outputs: ['arena-scoreboard.json'],
    coachingQuestions: ['用哪组可复现指标（构建/测试/耗时/包体）一决胜负？'],
    body: `为 {{appName}}（{{scenario}}）创建 2-3 个隔离 worktree 候选方案，统一运行 {{repoFacts}} 中的构建/测试/基准检查，生成客观对照计分板并择优合并。`,
  },
  {
    id: 'pstack-git-archaeology',
    kind: 'pstack',
    domain: 'pstack',
    tags: ['pstack', 'git-archaeology', '根因重构'],
    title: 'Git 历史挖坑与架构重构',
    phase: 'architecture',
    role: 'Principal Systems Archaeologist',
    scenario: '从近期 Git 提交、回滚和热点修补记录中挖出反复出错的根因并一次性重构',
    estimatedTime: '15 min',
    userLevels: ['developer', 'intermediate'],
    dependencies: [],
    bestFor: ['反复踩坑模块', '技术债清理', '架构收敛'],
    scaleWorkflow: ['explore', 'plan', 'build', 'verify'],
    suggestedSkills: ['refactoring', 'systematic-debugging'],
    suggestedTools: ['git log', 'scale prompt sharpen'],
    outputs: ['root-cause-refactor-plan.md'],
    coachingQuestions: ['最近 20 次提交中哪几个文件被反复修补？背后的共享抽象缺陷是什么？'],
    body: `对 {{appName}}（{{scenario}}）执行 Git 历史挖坑重构：
1. explore：读取近期 git log 高频修改与 revert/fix 提交，定位反复打补丁的热点模块（仓库事实：{{repoFacts}}）。
2. plan：识别导致问题反复出现的架构边界或状态冗余，设计一次性根因收敛方案（不做局部凑合补丁）。
3. build & verify：按切片重构并运行全量 typecheck/lint/test/build 实证对比前后代码行数与复杂度。`,
  },
  {
    id: 'pstack-comment-slop-purge',
    kind: 'pstack',
    domain: 'pstack',
    tags: ['pstack', 'comment-purge', '代码洁净'],
    title: '清理误导 AI 的废话注释与临时补丁',
    phase: 'implementation',
    role: 'Code Hygiene Reviewer',
    scenario: '清除会误导后续 Agent 复制坏习惯的过时注释、死补丁和冗余胶水代码',
    estimatedTime: '10 min',
    userLevels: ['developer', 'intermediate'],
    dependencies: [],
    bestFor: ['防坏模式扩散', '代码瘦身', 'PR 清理'],
    scaleWorkflow: ['explore', 'build', 'verify'],
    suggestedSkills: ['refactor-clean', 'code-review'],
    suggestedTools: ['rg', 'scale rules audit'],
    outputs: ['cleanup-diff-summary.md'],
    coachingQuestions: ['哪些旧 workaround 和误导性注释会导致 AI 继续沿用错误套路？'],
    body: `清理 {{appName}}（{{scenario}}）中的误导性注释、过时 TODO、死代码与临时补丁（仓库事实：{{repoFacts}}）：
1. explore：扫描目标目录中的临时 hack、冗余包装层与和实现不一致的过期注释。
2. build：删除或合并重复逻辑，保留解释“为什么”的必要说明，抹除废话注释与未引用分支。
3. verify：运行完整类型检查、Lint 与测试套件，确保零功能回退并输出删减行数统计。`,
  },

  // ==================== CONTENT CREATION TEMPLATES (5) ====================
  {
    id: 'content-wechat-topic',
    kind: 'content',
    domain: 'content',
    tags: ['公众号', '选题', 'wewrite-topic', '爆款'],
    title: '公众号爆款选题策划',
    phase: 'research',
    role: 'WeChat Content Strategist',
    scenario: '围绕目标受众与热点切入点生成高打开率公众号选题矩阵',
    estimatedTime: '10-15 min',
    userLevels: ['vibe-coder', 'developer', 'intermediate'],
    dependencies: [],
    bestFor: ['公众号选题', '爆款切入点', '受众洞察', '内容日历'],
    scaleWorkflow: ['explore', 'plan', 'verify'],
    suggestedSkills: ['wewrite-topic', 'wewrite'],
    suggestedTools: ['wewrite-topic', 'web-search'],
    outputs: ['.scale/content/wechat/topic-matrix.md'],
    coachingQuestions: [
      '这篇文章的核心目标读者是谁，他们在为什么痛点焦虑？',
      '准备用反常识观点、实操复盘还是案例拆解切入？',
    ],
    body: `请作为资深公众号内容策略主编，为 {{appName}} 策划可落地的爆款选题方案。

选题方向：{{topic}}
目标受众：{{audience}}
切入角度：{{angle}}

请按 SCALE 工作流执行：
1. explore：拆解目标受众痛点、同类高阅读文章共性与传播触发点。
2. plan：输出 5 个差异化选题（含主副标题备选、情绪钩子、核心论据结构与配图方向）。
3. verify：逐条自检标题真实性，杜绝标题党与空洞套话，给出首推选题及落地大纲。

必须主动使用 skills/MCP/CLI：
- 优先调用 wewrite-topic / wewrite 技能完成选题矩阵与结构化输出，并将定稿写入 .scale/content/wechat/ 目录。

安全边界：
- 不允许编造虚假数据、虚构人物背书或绝对化违规宣传词。
- 不允许在未验证信源的情况下引用统计数字。

成功标准：
- 产出至少 5 个可直接开写的公众号选题及 3 段式大纲。
- 每个标题均具备明确受众、具体收益与可验证论据支撑。`,
  },
  {
    id: 'content-wechat-write-visual',
    kind: 'content',
    domain: 'content',
    tags: ['公众号', '写作排版', 'wewrite-write', 'wewrite-visual'],
    title: '公众号深度写作与视觉排版',
    phase: 'implementation',
    role: 'Editorial Lead & Visual Editor',
    scenario: '完成公众号深度正文撰稿、金句提炼、配图槽位与微信排版渲染',
    estimatedTime: '20-30 min',
    userLevels: ['vibe-coder', 'developer', 'intermediate'],
    dependencies: [],
    bestFor: ['公众号写作', '排版美化', '审校发布'],
    scaleWorkflow: ['explore', 'plan', 'build', 'verify'],
    suggestedSkills: ['wewrite-write', 'wewrite-visual', 'wewrite-review'],
    suggestedTools: ['wewrite-write', 'wewrite-visual', 'wewrite-review'],
    outputs: ['.scale/content/wechat/article-draft.md'],
    coachingQuestions: [
      '文章希望采用克制专业、故事叙述还是清单教程语气？',
      '封面图与正文配图需要哪种统一视觉风格？',
    ],
    body: `请作为公众号主笔与视觉排版编辑，完成 {{appName}} 的深度文章写作与视觉排版。

文章主题：{{topic}}
文风定位：{{style}}
草稿路径：{{draftPath}}

请按 SCALE 工作流执行：
1. explore：梳理核心论点、真实案例与读者阅读节奏断点。
2. plan：确定开篇钩子、小标题层级、信息卡片与配图插槽位置。
3. build：撰写完整 Markdown 正文，输出封面与正文配图提示词，并执行视觉排版建议。
4. verify：按 wewrite-review checklist 校验事实准确性、错别字与移动端断行体验。

必须主动使用 skills/MCP/CLI：
- 联动使用 wewrite-write、wewrite-visual 与 wewrite-review 技能，保存终稿到 {{draftPath}}。

安全边界：
- 不允许抄袭洗稿、堆砌废话套词或引入敏感违规内容。
- 不允许在草稿中写入任何密钥或内部私有配置路径。

成功标准：
- 产出结构清晰、可直接导入公众号草稿箱的 Markdown 完整成稿。
- 附带封面与插图生成提示词及排版审校通过结论。`,
  },
  {
    id: 'content-ai-image-prompt',
    kind: 'content',
    domain: 'content',
    tags: ['AI生图', '视觉设计', 'Midjourney', 'Flux'],
    title: 'AI 生图视觉提示词工程',
    phase: 'design',
    role: 'Visual Concept Artist',
    scenario: '将业务场景转译为高精度构图、光影、材质与风格控制提示词',
    estimatedTime: '5-10 min',
    userLevels: ['vibe-coder', 'developer', 'intermediate'],
    dependencies: [],
    bestFor: ['产品主视觉', '公众号封面', 'UI 配图', '海报设计'],
    scaleWorkflow: ['explore', 'plan', 'build', 'verify'],
    suggestedSkills: ['impeccable', 'awesome-design-md'],
    suggestedTools: ['create_media_task', 'ContentStudioFacade'],
    outputs: ['.scale/content/image-prompts.md'],
    coachingQuestions: [
      '画面主体、视角景别和期望传递的情绪是什么？',
      '目标输出比例（16:9 / 1:1 / 9:16）与品牌主色调是什么？',
    ],
    body: `请作为资深视觉概念设计师，为 {{appName}} 编写高精度 AI 生图提示词工程方案。

画面主题：{{subject}}
视觉风格：{{visualStyle}}
画幅比例：{{aspectRatio}}

请按 SCALE 工作流执行：
1. explore：明确构图主次、主体动作、材质细节与光影色温。
2. plan：设计正反提示词结构（Subject + Composition + Lighting + Palette + Camera/Render + Negative Prompt）。
3. build：输出可直接用于生图工具的中英文双语提示词及 3 组可控变体参数。
4. verify：检查画面是否存在文字乱码风险、畸变风险与风格冲突。

必须主动使用 skills/MCP/CLI：
- 结合 impeccable / awesome-design-md 视觉规范，并通过 Media 工坊执行生图验证。

安全边界：
- 不允许生成侵权品牌 Logo、未授权真人肖像或低俗暴力视觉元素。
- 不允许跳过画幅与负向约束直接输出模糊关键词堆砌。

成功标准：
- 产出包含构图、光影、配色与负向约束的完整生图提示词卡片。
- 可直接复制或派发给 Studio 图像轨生成高一致度样图。`,
  },
  {
    id: 'content-storyboard-motion-video',
    kind: 'content',
    domain: 'content',
    tags: ['视频分镜', 'huashu-motion', '宣传片', '动效'],
    title: '分镜脚本与动态宣传片编排',
    phase: 'architecture',
    role: 'Motion Director & Storyboard Lead',
    scenario: '编排多镜头时间轴、旁白字幕、转场动效与 Remotion/Motion 视频规格',
    estimatedTime: '15-25 min',
    userLevels: ['vibe-coder', 'developer', 'intermediate'],
    dependencies: [],
    bestFor: ['产品发布片', '功能演示视频', '短视频分镜'],
    scaleWorkflow: ['explore', 'plan', 'build', 'verify'],
    suggestedSkills: ['huashu-motion', 'huashu-art-motion'],
    suggestedTools: ['huashu-motion', 'create_media_task'],
    outputs: ['.scale/content/storyboard.md'],
    coachingQuestions: [
      '成片总时长与目标投放渠道（横屏官网 / 竖屏短视频）是什么？',
      '前 3 秒必须抓住观众的核心画面或痛点句是什么？',
    ],
    body: `请作为 Motion 导演与分镜架构师，为 {{productName}} 设计可执行分镜脚本与动态渲染规格。

产品名称：{{productName}}
目标时长：{{durationSec}} 秒
核心传达：{{keyMessage}}

请按 SCALE 工作流执行：
1. explore：拆解产品核心卖点、视觉资产与节奏转折点。
2. plan：按时间轴输出逐镜脚本（镜号、时长、画面描述、字幕文案、运镜动效、音效/BGM 提示）。
3. build：生成结构化 Storyboard JSON 与文字元素样式规范（统一 sans-serif 字体安全白名单）。
4. verify：核对总时长预算、字号可读性与每镜信息密度是否过载。

必须主动使用 skills/MCP/CLI：
- 优先调用 huashu-motion / huashu-art-motion 技能或 Studio 视频轨工具完成分镜渲染。

安全边界：
- 不允许出现超出画布边界的排版或不可控第三方字体依赖。
- 不允许未校对时间轴总和就直接进入渲染阶段。

成功标准：
- 产出完整逐镜脚本与可直接驱动渲染任务的 Storyboard 结构。
- 每镜时长、字幕与转场节奏严丝合缝。`,
  },
  {
    id: 'content-suno-music-lyrics',
    kind: 'content',
    domain: 'content',
    tags: ['Suno', '音乐词曲', 'BGM', '音频'],
    title: 'Suno 原创音乐词曲提示词',
    phase: 'implementation',
    role: 'Music Producer & Lyricist',
    scenario: '生成适配 Suno 的流派标签、结构化歌词段落与配器情绪提示词',
    estimatedTime: '10-15 min',
    userLevels: ['vibe-coder', 'developer', 'intermediate'],
    dependencies: [],
    bestFor: ['产品主题曲', '视频配乐', '品牌 BGM'],
    scaleWorkflow: ['explore', 'plan', 'build', 'verify'],
    suggestedSkills: ['huashu-motion'],
    suggestedTools: ['ContentStudioFacade'],
    outputs: ['.scale/content/music-brief.md'],
    coachingQuestions: [
      '音乐用于人声主题曲还是纯器乐背景配乐（Instrumental）？',
      '期望的曲风流派、BPM 节奏感与情绪起伏是什么？',
    ],
    body: `请作为音乐制作人与词曲作者，为 {{appName}} 创作适配 Suno 的音乐词曲提示词方案。

创作主题：{{theme}}
曲风流派：{{genre}}
情绪氛围：{{mood}}

请按 SCALE 工作流执行：
1. explore：确定使用场景、目标节奏（BPM）、主奏乐器与人声声线定位。
2. plan：设计 Style of Music 英文风格标签串（Genre + Tempo + Instruments + Vocal + Mix）与歌曲段落结构（[Intro]/[Verse]/[Chorus]/[Bridge]/[Outro]）。
3. build：输出完整可复制的 Style 标签与带结构标记的歌词/器乐脚本。
4. verify：检查标签字符长度限制、韵脚自然度以及与画面剪辑点的匹配度。

必须主动使用 skills/MCP/CLI：
- 结合 huashu-motion 与 Studio 音乐轨创建本地结构化任务草稿并跟踪状态。

安全边界：
- 不允许直接模仿或指定受版权保护的具体艺人姓名。
- 不允许在提示词或导出配置中暴露外部付费 API 密钥。

成功标准：
- 产出可直接在 Suno / Studio 音乐轨使用的 Style 标签与分段歌词脚本。
- 情绪起伏与目标场景契合且无版权敏感词。`,
  },
]

const CATALOG_PACKS: CatalogPack[] = [
  {
    id: 'full-mvp',
    kind: 'vibe',
    name: '完整 MVP + Agentic 闭环',
    description: '从产品发现、UI、架构、公司化 Agent SOP、多 Agent 交付、互审到发版的完整流程。',
    templateIds: [
      'product-ceo-discovery',
      'ui-ux-design-direction',
      'technical-architecture-plan',
      'agentic-company-operating-system',
      'multi-agent-governed-delivery',
      'implementation-slice',
      'mutual-review-red-team-loop',
      'verification-release',
    ],
    phases: ['idea', 'research', 'prd', 'design', 'agents', 'build'],
  },
  {
    id: 'quick-prototype',
    kind: 'vibe',
    name: '快速原型闭环',
    description: '用最少模板完成产品澄清、实现切片和验收闭环。',
    templateIds: ['product-ceo-discovery', 'implementation-slice', 'verification-release'],
    phases: ['prd', 'agents', 'build'],
  },
  {
    id: 'developer-path',
    kind: 'vibe',
    name: '开发者交付路径',
    description: '面向有经验开发者的架构、实现、验证与发版路径。',
    templateIds: ['technical-architecture-plan', 'implementation-slice', 'verification-release'],
    phases: ['research', 'prd', 'design', 'agents', 'build'],
  },
  {
    id: 'vibe-coder-path',
    kind: 'vibe',
    name: 'Vibe Coder 路径',
    description: '面向初学者或非工程背景用户的产品、设计和实现引导。',
    templateIds: ['product-ceo-discovery', 'ui-ux-design-direction', 'implementation-slice'],
    phases: ['idea', 'prd', 'agents', 'build'],
  },
  {
    id: 'agentic-company-flow',
    kind: 'vibe',
    name: 'Agentic 公司流程',
    description: '公司化角色 SOP、多 Agent 编排、互审监督和发版闭环。',
    templateIds: [
      'product-ceo-discovery',
      'agentic-company-operating-system',
      'multi-agent-governed-delivery',
      'mutual-review-red-team-loop',
      'verification-release',
    ],
  },
  {
    id: 'multi-agent-delivery',
    kind: 'vibe',
    name: '多 Agent 治理交付',
    description: '复杂实现的动态 agent 选型、DAG 编排、预算控制和互审闭环。',
    templateIds: [
      'agentic-company-operating-system',
      'multi-agent-governed-delivery',
      'budget-aware-long-task-autopilot',
      'mutual-review-red-team-loop',
    ],
  },
  {
    id: 'long-task-autopilot',
    kind: 'vibe',
    name: '预算感知长任务',
    description: '长任务自动推进、checkpoint、token 预算、恢复和证据闭环。',
    templateIds: [
      'budget-aware-long-task-autopilot',
      'implementation-slice',
      'mutual-review-red-team-loop',
      'verification-release',
    ],
  },
  {
    id: 'content-creation-suite',
    kind: 'vibe',
    name: '四轨内容创作全链路',
    description: '覆盖公众号选题/写作排版、AI 生图、视频分镜与 Suno 音乐词曲的内容创作套件。',
    templateIds: [
      'content-wechat-topic',
      'content-wechat-write-visual',
      'content-ai-image-prompt',
      'content-storyboard-motion-video',
      'content-suno-music-lyrics',
    ],
  },
]

export class PromptCatalog {
  private readonly templates = new Map<string, CatalogTemplate>()
  private readonly packs = new Map<string, CatalogPack>()

  constructor(templates: CatalogTemplate[] = CATALOG_TEMPLATES, packs: CatalogPack[] = CATALOG_PACKS) {
    for (const tpl of templates) {
      if (this.templates.has(tpl.id)) {
        throw new Error(`Duplicate PromptCatalog template id: ${tpl.id}`)
      }
      this.templates.set(tpl.id, tpl)
    }
    for (const pack of packs) {
      this.packs.set(pack.id, pack)
    }
  }

  list(kind?: CatalogKind): CatalogTemplate[] {
    const all = Array.from(this.templates.values())
    return kind ? all.filter(t => t.kind === kind) : all
  }

  listPacks(kind?: 'vibe' | 'phase'): CatalogPack[] {
    const all = Array.from(this.packs.values())
    return kind ? all.filter(p => p.kind === kind) : all
  }

  get(id: string): CatalogTemplate | undefined {
    return this.templates.get(id)
  }

  getPack(id: string): CatalogPack | undefined {
    return this.packs.get(id)
  }

  render(id: string, context: CatalogRenderContext = {}): string {
    const tpl = this.templates.get(id)
    if (!tpl) return ''
    const appName = context.appName?.trim() || DEFAULT_RENDER_CONTEXT.appName
    const scenario = context.scenario?.trim() || DEFAULT_RENDER_CONTEXT.scenario
    const userRole = context.userRole?.trim() || DEFAULT_RENDER_CONTEXT.userRole
    const repoFacts = context.repoFacts?.trim() || buildRepoFactsSummary(context.cwd)

    return interpolatePromptTemplate(tpl.body, {
      ...(context.variables ?? {}),
      appName,
      AppName: appName,
      scenario,
      userRole,
      repoFacts,
    })
  }
}

let defaultCatalog: PromptCatalog | null = null

export function getDefaultPromptCatalog(): PromptCatalog {
  if (!defaultCatalog) {
    defaultCatalog = new PromptCatalog()
  }
  return defaultCatalog
}

export function renderCatalogTemplate(id: string, context: CatalogRenderContext = {}): string {
  return getDefaultPromptCatalog().render(id, context)
}
