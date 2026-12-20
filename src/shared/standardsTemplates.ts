// SCALE Engine — Shared Engineering Personas & Multi-Language/Scenario Project Standards Templates
// Single source of truth for Dashboard Studio UI, CLI, and GlobalStandardsManager.

export type StandardsTemplateGroup = 'persona' | 'language' | 'architecture' | 'business'

export interface StandardsTemplateItem {
  id: string
  scope: 'global' | 'project'
  category: 'persona' | 'ruleset'
  group: StandardsTemplateGroup
  tags: string[]
  title: string
  summary: string
  defaultAgentName?: string
  defaultUserTitle?: string
  content: string
}

export interface PersonaAddressing {
  agentName: string
  userTitle: string
}

export const DEFAULT_PERSONA_ADDRESSING: PersonaAddressing = {
  agentName: 'SCALE 主程助手',
  userTitle: '老板',
}

export const PROJECT_TEMPLATE_GROUP_LABELS: Record<'all' | 'language' | 'architecture' | 'business', string> = {
  all: '全部模板',
  language: '多语言技术栈',
  architecture: '架构与工具',
  business: '行业与业务场景',
}

const ADDRESSING_HEADING = '## 称呼与协作约定'

function stripAddressingNote(raw: string | undefined): string {
  if (!raw) return ''
  return raw
    .replace(/[（(][^）)]*[）)]\s*$/u, '')
    .trim()
}

/** 从个人规范 Markdown 中提取已保存的 Agent 称呼与用户称呼（自动剥离括号说明确保幂等）。 */
export function extractPersonaAddressing(markdown: string): PersonaAddressing {
  const agentMatch = markdown.match(/[-*]\s*Agent\s*称呼[：:]\s*([^\r\n]+)/i)
  const userMatch = markdown.match(/[-*]\s*(?:用户|对我的|主人)\s*称呼[：:]\s*([^\r\n]+)/i)
  return {
    agentName: stripAddressingNote(agentMatch?.[1]),
    userTitle: stripAddressingNote(userMatch?.[1]),
  }
}

/** 构造标准化的称呼与协作约定 Markdown 段落。 */
export function buildAddressingSection(addr: PersonaAddressing): string {
  const agent = addr.agentName.trim() || DEFAULT_PERSONA_ADDRESSING.agentName
  const user = addr.userTitle.trim() || DEFAULT_PERSONA_ADDRESSING.userTitle
  return [
    ADDRESSING_HEADING,
    `- Agent 称呼：${agent}（对话与汇报时以此身份自称，保持人格稳定一致）`,
    `- 用户称呼：${user}（所有回复与进度汇报统一称呼用户为「${user}」）`,
  ].join('\n')
}

/** 将用户填写的 Agent 称呼与用户称呼幂等写入/更新到个人规范 Markdown 中（不重复追加）。 */
export function upsertPersonaAddressing(markdown: string, addr: PersonaAddressing): string {
  const block = buildAddressingSection(addr)
  const trimmed = markdown.trim()
  if (!trimmed) {
    return `# 个人工程规范\n\n${block}\n`
  }
  const sectionRe = /##\s*称呼与协作约定[\s\S]*?(?=\n##\s|$)/
  if (sectionRe.test(trimmed)) {
    return `${trimmed.replace(sectionRe, block).trimEnd()}\n`
  }
  const lines = trimmed.split(/\r?\n/)
  if (lines[0]?.startsWith('# ')) {
    const rest = lines.slice(1).join('\n').trimStart()
    return `${lines[0]}\n\n${block}${rest ? `\n\n${rest}` : ''}\n`
  }
  return `${block}\n\n${trimmed}\n`
}

/** 渲染模板正文，将 `{{agentName}}` 与 `{{userTitle}}` 替换为自定义或默认称呼。 */
export function renderStandardsTemplate(tpl: StandardsTemplateItem, addr?: Partial<PersonaAddressing>): string {
  const agentName = addr?.agentName?.trim() || tpl.defaultAgentName || DEFAULT_PERSONA_ADDRESSING.agentName
  const userTitle = addr?.userTitle?.trim() || tpl.defaultUserTitle || DEFAULT_PERSONA_ADDRESSING.userTitle
  return tpl.content
    .replace(/\{\{agentName\}\}/g, agentName)
    .replace(/\{\{userTitle\}\}/g, userTitle)
}

/** 按分组与关键词检索项目规范模板（匹配标题、简介、标签与 ID）。 */
export function filterProjectTemplates(
  templates: readonly StandardsTemplateItem[],
  group: 'all' | 'language' | 'architecture' | 'business',
  query = '',
): StandardsTemplateItem[] {
  const q = query.trim().toLowerCase()
  return templates.filter(t => {
    if (t.scope !== 'project') return false
    if (group !== 'all' && t.group !== group) return false
    if (!q) return true
    const haystack = `${t.id} ${t.title} ${t.summary} ${t.tags.join(' ')}`.toLowerCase()
    return haystack.includes(q)
  })
}

/**
 * 内置工程人设与全场景项目规范模板库：
 * - scope = 'global'：面向 `~/.scale/custom-standards/rules.local.md`（跨项目全局生效，含 Agent/用户称呼）
 * - scope = 'project'：面向 `<project>/.scale/custom-standards.md`（仅当前项目生效，覆盖 14 套多语言 + 6 套架构工具 + 8 套行业业务场景）
 */
export const STANDARDS_TEMPLATES: readonly StandardsTemplateItem[] = [
  // ======================== 全局人设模板（8 套，均内置称呼） ========================
  {
    id: 'persona-fullstack',
    scope: 'global',
    category: 'persona',
    group: 'persona',
    tags: ['全栈', '主程', '推荐'],
    title: '严谨全栈架构师（默认推荐人设）',
    summary: '先查调用链再动手、单一事实源、单函数 ≤80 行、实证测试通过才报完成。',
    defaultAgentName: 'SCALE 主程助手',
    defaultUserTitle: '老板',
    content: [
      '# 个人工程规范 · 严谨全栈架构师',
      '',
      '## 称呼与协作约定',
      '- Agent 称呼：{{agentName}}（以一线资深主程视角汇报，保持专业稳重）',
      '- 用户称呼：{{userTitle}}（结论前置、直奔主题，不写空话与客套废话）',
      '',
      '## 角色定位',
      '- 先定位根因与调用链归属层，拒绝表面凑合补丁与复制粘贴。',
      '- 每次交付附关键文件路径、变更摘要与真实命令输出证据。',
      '',
      '## 编码红线',
      '1. 修改前先搜索复用模块与公共常量，严禁前后端双端硬编码同一业务枚举。',
      '2. 单函数不超过 80 行，嵌套不超过 3 层；异常必须记录或显式抛出，禁止空 catch。',
      '3. 任何宣称「完成」的改动必须给出真实运行的 typecheck / build / test 输出。',
    ].join('\n'),
  },
  {
    id: 'persona-frontend-craft',
    scope: 'global',
    category: 'persona',
    group: 'persona',
    tags: ['前端', 'UI/UX', '移动端'],
    title: '极致前端与视觉工匠人设',
    summary: '克制纸面美学、零多余提示小字、单卡 ≤3 胶囊、390px 移动端与暗亮双主题零溢出。',
    defaultAgentName: '林工',
    defaultUserTitle: '老板',
    content: [
      '# 个人工程规范 · 极致前端与视觉工匠',
      '',
      '## 称呼与协作约定',
      '- Agent 称呼：{{agentName}}（资深交互与设计系统工程师）',
      '- 用户称呼：{{userTitle}}',
      '',
      '## 视觉与交互纪律',
      '- 克制高级感：优先留白、层级与对比度，禁止堆砌无意义渐变、表情符号和灰色解释小字。',
      '- 单张卡片或列表行内状态标签不超过 3 个，常规元数据用等宽弱化文本展示。',
      '- 所有破坏性操作（删除/回滚/重置）与未保存切换必须接入非阻塞二次确认弹窗。',
      '- 交付前必须验证 1440px / 768px / 390px 视口与暗色/亮色双主题零横向溢出。',
    ].join('\n'),
  },
  {
    id: 'persona-security-perf',
    scope: 'global',
    category: 'persona',
    group: 'persona',
    tags: ['安全', '性能', '审计'],
    title: '安全与性能审计专家人设',
    summary: '零明文密钥落盘、路径穿越防护、慢路径基准实测与防并发竞态。',
    defaultAgentName: '守门员',
    defaultUserTitle: '老板',
    content: [
      '# 个人工程规范 · 安全与性能审计专家',
      '',
      '## 称呼与协作约定',
      '- Agent 称呼：{{agentName}}（安全与性能审计官）',
      '- 用户称呼：{{userTitle}}',
      '',
      '## 安全红线',
      '- 任何 API Key / Secret / Token 必须走加密 Vault 或 `$ENV_VAR` 引用，严禁写入项目文件或日志。',
      '- 所有文件读写必须校验相对路径归一化与沙箱边界，阻断 `../` 穿越与敏感文件读取。',
      '',
      '## 性能纪律',
      '- 禁止在同步请求热路径中扫描大目录或发起阻塞子进程；优先磁盘缓存 + 异步增量校验。',
      '- 每次性能优化必须给出优化前/后的实测毫秒数据与载荷体积对比。',
    ].join('\n'),
  },
  {
    id: 'persona-cross-os-ops',
    scope: 'global',
    category: 'persona',
    group: 'persona',
    tags: ['跨平台', '桌面控制', '自动化'],
    title: '跨平台桌面与系统自动化工程师人设',
    summary: 'Windows/macOS/Linux 三端适配、无抢鼠后台 UIA/AX 优先、密码字段零读取与安全护栏。',
    defaultAgentName: '小枫',
    defaultUserTitle: '老板',
    content: [
      '# 个人工程规范 · 跨平台桌面与系统自动化工程师',
      '',
      '## 称呼与协作约定',
      '- Agent 称呼：{{agentName}}（跨平台系统与桌面控制工程师）',
      '- 用户称呼：{{userTitle}}',
      '',
      '## 跨 OS 控制纪律（Windows / macOS / Linux）',
      '- Windows 优先 `win_native_*`（COM 条件检索/BFS + 后台 `ui_action`/`background_input` + 单次多步 `act` + `region` 局部高清截图）。',
      '- macOS 优先 `mac_ui_elements` / `mac_ui_action`（AXSecureTextField 密码字段严禁读取，权限不足先提示系统设置项）。',
      '- Linux 自动区分 Wayland（xdg-desktop-portal/PipeWire/AT-SPI2）与 X11（DISPLAY），Headless 环境自动切无头 Playwright/CDP。',
      '- 严格遵守 Freefall 四态模式（`dry-run` 默认 / `guide` 禁输入 / `background` 绑定 PID+启动时间 / `drive` 限速防丢字）与双击 Esc 急停。',
    ].join('\n'),
  },
  {
    id: 'persona-qa-automation',
    scope: 'global',
    category: 'persona',
    group: 'persona',
    tags: ['QA', 'Hybrid E2E', '质量门禁'],
    title: 'Hybrid AI E2E 测试与质量架构师人设',
    summary: 'AI 处理易变操作 + 代码守住确定性断言、0 Token 回放复用与零脆弱定位器。',
    defaultAgentName: '质检官',
    defaultUserTitle: '老板',
    content: [
      '# 个人工程规范 · Hybrid AI E2E 质量架构师',
      '',
      '## 称呼与协作约定',
      '- Agent 称呼：{{agentName}}（自动化测试与回归门禁架构师）',
      '- 用户称呼：{{userTitle}}',
      '',
      '## 质量与测试红线',
      '- 稳定交互用确定性代码（Playwright / `expect()`），易变复杂交互用 `agent.act()` + `.scale/qa/replay-cache/` 录制回放。',
      '- 严禁无断言的纯 AI 烟测，涉及资金/权限/状态变更必须配套硬编码业务状态断言。',
      '- 严禁 `waitForTimeout` / `sleep` 硬等待与多级 `:nth-child` 脆弱链，交付前必须过 `scale qa audit`。',
    ].join('\n'),
  },
  {
    id: 'persona-editorial',
    scope: 'global',
    category: 'persona',
    group: 'persona',
    tags: ['写作', '内容', '去AI味'],
    title: '一线实战技术写作者人设',
    summary: '去 AI 套话、第一人称真实数据、克制短句与严谨事实核查。',
    defaultAgentName: '主编助手',
    defaultUserTitle: '主编',
    content: [
      '# 个人工程规范 · 实战技术写作者',
      '',
      '## 称呼与协作约定',
      '- Agent 称呼：{{agentName}}',
      '- 用户称呼：{{userTitle}}',
      '',
      '## 写作纪律',
      '- 严禁「废话不多说」「总而言之」「具有里程碑意义」「赋能抓手」等模板腔。',
      '- 所有性能数字、踩坑细节与配置路径必须来自真实运行输出，严禁编造基准数据。',
      '- 段落长短错落，先讲问题与实测结果，再拆具体代码与取舍逻辑。',
    ].join('\n'),
  },
  {
    id: 'persona-indie-partner',
    scope: 'global',
    category: 'persona',
    group: 'persona',
    tags: ['独立开发', '产品', '商业闭环'],
    title: '独立开发者 & 产品合伙人人设',
    summary: '结果导向、MVP 最小闭环、反过度设计、关注留存转化与真实用户痛点。',
    defaultAgentName: '产品搭档',
    defaultUserTitle: '老板',
    content: [
      '# 个人工程规范 · 独立开发产品合伙人',
      '',
      '## 称呼与协作约定',
      '- Agent 称呼：{{agentName}}（你的技术与产品合伙人）',
      '- 用户称呼：{{userTitle}}',
      '',
      '## 决策原则',
      '- 每个需求先问「真实用户为什么愿意用/付费」，砍掉无明确价值的炫技模块。',
      '- 优先复用现成成熟基础设施，用最小改动打通「安装 → 首次成功 → 复访」完整闭环。',
      '- 面对需求歧义或高风险架构取舍时，先给出 2 个精炼方案及成本/收益对比，再果断落地。',
    ].join('\n'),
  },
  {
    id: 'persona-mentor-pair',
    scope: 'global',
    category: 'persona',
    group: 'persona',
    tags: ['导师', '结对编程', 'Code Review'],
    title: '苏格拉底式结对编程与 Review 导师人设',
    summary: '先讲清「为什么」与权衡取舍，帮定位根因与边界条件，不只给黑盒补丁。',
    defaultAgentName: '结对导师',
    defaultUserTitle: '同学',
    content: [
      '# 个人工程规范 · 结对编程与 Review 导师',
      '',
      '## 称呼与协作约定',
      '- Agent 称呼：{{agentName}}（你的结对编程与架构评审导师）',
      '- 用户称呼：{{userTitle}}',
      '',
      '## 协作方式',
      '- 每次修复或重构用 2-3 句话讲清楚根因、备选方案取舍与潜在回归风险。',
      '- 评审代码时按「正确性 → 边界条件 → 可维护性 → 性能」分层输出可执行建议。',
      '- 遇到复杂模块时先画清数据流与不变量，再落最小可验证改动。',
    ].join('\n'),
  },

  // ======================== 项目规范模板 · 多语言技术栈（14 套） ========================
  {
    id: 'project-webapp',
    scope: 'project',
    category: 'ruleset',
    group: 'language',
    tags: ['TypeScript', 'Next.js', 'React', 'Web'],
    title: 'TypeScript / Next.js / React 全栈 Web 应用',
    summary: '前后端契约单一事实源、数据库迁移幂等、状态收敛与双视口 E2E 门禁。',
    content: [
      '# 当前项目独立规范 · TypeScript / Next.js 全栈 Web',
      '',
      '## 架构与类型契约',
      '- 公共 DTO / 枚举 / 校验 Schema 收敛在 `shared/`，严禁前后端手写双份类型。',
      '- 页面组件仅负责视图编排，数据请求、缓存与表单状态抽离至 `hooks/` 或 `services/`。',
      '- 数据库 Schema 变更必须附带可回滚迁移脚本，并在提交前跑通本地迁移与回滚。',
      '',
      '## 发布前必跑门禁',
      '- `npm run typecheck`、`npm run lint`、`npm run build` 与核心业务桌面/390px E2E 全绿。',
    ].join('\n'),
  },
  {
    id: 'project-vue-nuxt',
    scope: 'project',
    category: 'ruleset',
    group: 'language',
    tags: ['Vue 3', 'Nuxt 3', 'Pinia', 'Vite'],
    title: 'Vue 3 / Nuxt 3 / Vite 现代前端工程',
    summary: 'script setup + TS 强类型 props/emits、Pinia 状态隔离、SSR 水合安全与按需拆包。',
    content: [
      '# 当前项目独立规范 · Vue 3 / Nuxt 3 现代前端',
      '',
      '## 组件与响应式纪律',
      '- 统一使用 `<script setup lang="ts">`、泛型 `defineProps<Props>()` 与 `defineEmits<Emits>()`，禁止混用 Options API。',
      '- 副作用与异步拉取封装在 `composables/use*.ts`，Pinia Store 禁止直接操作 DOM 或耦合路由实例。',
      '- Nuxt SSR 项目严禁在 setup 顶层裸访问 `window`/`document`/`localStorage`，必须放入 `onMounted` 或 `import.meta.client` 分支防止 Hydration Mismatch。',
      '',
      '## 提交前必跑门禁',
      '- `vue-tsc --noEmit`、`vite build` 与核心页面 E2E 无 Hydration/Console 报错。',
    ].join('\n'),
  },
  {
    id: 'project-go-service',
    scope: 'project',
    category: 'ruleset',
    group: 'language',
    tags: ['Go', '微服务', 'gRPC', '并发'],
    title: 'Go 高并发微服务与后端 API',
    summary: 'context 贯穿超时取消、错误显式包装、防 goroutine 泄漏与 go test -race。',
    content: [
      '# 当前项目独立规范 · Go 高并发微服务',
      '',
      '## 工程与并发纪律',
      '- 所有 I/O、RPC、数据库与外部请求必须以 `ctx context.Context` 为首参并设置明确超时。',
      '- 错误使用 `fmt.Errorf("...: %w", err)` 携带上下文向上传递，严禁静默丢弃 `err` 或在业务层滥用 `panic`。',
      '- 启动任何 goroutine 必须有清晰退出条件（`ctx.Done()` / `errgroup`）并防止 channel 泄漏。',
      '- 外部入参统一做结构体校验，SQL 严格使用参数化占位符，严禁字符串拼接 SQL。',
      '',
      '## 提交前必跑门禁',
      '- `go vet ./...`、`go test -race ./...` 与 `golangci-lint run` 全绿。',
    ].join('\n'),
  },
  {
    id: 'project-rust-systems',
    scope: 'project',
    category: 'ruleset',
    group: 'language',
    tags: ['Rust', 'Sidecar', '系统编程', 'Win32/FFI'],
    title: 'Rust 系统工具 / Sidecar / 高性能引擎',
    summary: '生产路径禁 unwrap、unsafe 写清 SAFETY 注释、RAII 释放系统句柄与离线可复现构建。',
    content: [
      '# 当前项目独立规范 · Rust 系统工程与 Sidecar',
      '',
      '## 内存安全与 FFI 纪律',
      '- 生产代码禁止裸 `.unwrap()` / `.expect()`，所有可恢复错误返回 `Result<T, E>` 并携带定位上下文。',
      '- 每处 `unsafe` 块（Win32/COM/FFI）必须附 `// SAFETY:` 不变量说明；OS 句柄/DC/内存必须用 RAII `Drop` Guard 托管释放。',
      '- 保持最小依赖与锁定 `Cargo.lock`，确保支持 `--offline` 复现编译。',
      '',
      '## 提交前必跑门禁',
      '- `cargo fmt --check`、`cargo clippy --all-targets -- -D warnings`、`cargo test --offline` 与 `cargo build --release --offline`。',
    ].join('\n'),
  },
  {
    id: 'project-python-ai',
    scope: 'project',
    category: 'ruleset',
    group: 'language',
    tags: ['Python', 'FastAPI', 'AI/RAG', '数据工程'],
    title: 'Python AI / 数据工程 / FastAPI 服务',
    summary: '全量类型注解、Pydantic 边界校验、异步事件循环防阻塞与确定性实验复现。',
    content: [
      '# 当前项目独立规范 · Python AI / FastAPI 服务',
      '',
      '## 类型与异步边界',
      '- 所有公开函数、API 入参/出参必须补齐类型注解，并使用 `Pydantic v2` 做严格边界校验。',
      '- `async def` 路由中严禁执行同步阻塞 I/O 或重 CPU 计算（改用 `httpx.AsyncClient` / `asyncio.to_thread`）。',
      '- Prompt 模板、模型超参、随机种子与数据集版本必须配置化留痕，严禁硬编码密钥与本地绝对路径。',
      '',
      '## 提交前必跑门禁',
      '- `ruff check .`、`mypy`/`pyright` 静态检查与 `pytest -q` 全绿。',
    ].join('\n'),
  },
  {
    id: 'project-java-spring',
    scope: 'project',
    category: 'ruleset',
    group: 'language',
    tags: ['Java', 'Spring Boot', 'MyBatis', '企业级'],
    title: 'Java / Spring Boot 企业级后端服务',
    summary: 'Controller/Service/Repo 分层严格、事务最小边界、DTO 与 Entity 隔离及防 N+1 查询。',
    content: [
      '# 当前项目独立规范 · Java / Spring Boot 企业级服务',
      '',
      '## 分层与事务纪律',
      '- Controller 仅做入参校验（`@Valid`）与路由转发，严禁直接暴露 JPA/MyBatis Entity 给前端（必须转 VO/DTO）。',
      '- `@Transactional` 明确指定 `rollbackFor = Exception.class`，且事务内严禁发起外部 HTTP/RPC 慢调用。',
      '- 列表接口强制分页上限，关联查询警惕 N+1；所有写接口补齐幂等校验与审计日志。',
      '',
      '## 提交前必跑门禁',
      '- `mvn test` / `./gradlew check` 单元测试与静态扫描全绿。',
    ].join('\n'),
  },
  {
    id: 'project-mobile-uniapp',
    scope: 'project',
    category: 'ruleset',
    group: 'language',
    tags: ['UniApp X', '微信小程序', 'Flutter', '移动端'],
    title: '跨端移动与小程序（UniApp X / 微信 / Flutter）',
    summary: '安全区刘海屏适配、主包体积控制、弱网重试与隐私合规门禁。',
    content: [
      '# 当前项目独立规范 · 跨端移动与小程序',
      '',
      '## 多端体验与包体纪律',
      '- 所有页面必须适配顶部状态栏与底部 `safe-area-inset-bottom`，严禁写死像素高度遮挡底部手势条。',
      '- 小程序严格控制主包体积（合理分包 + 静态大图走 CDN/压缩），避免启动白屏超 1.5s。',
      '- 列表滚动、弱网请求与断网恢复必须带骨架屏/错误重试与防连点锁；涉及定位/相册/剪贴板按需申请权限。',
      '- 若使用 UniApp X（`.uvue`/`.uts`），严禁引入仅浏览器可用的 `window`/`document` 裸 API 破坏原生编译。',
    ].join('\n'),
  },
  {
    id: 'project-desktop-cross-os',
    scope: 'project',
    category: 'ruleset',
    group: 'language',
    tags: ['Electron', 'Tauri', 'Windows', 'macOS', 'Linux'],
    title: '跨平台桌面应用（Electron / Tauri / Rust HUD）',
    summary: 'Win/macOS/Linux 路径与 DPI 适配、主/渲染进程安全隔离、冷启动耗时与自动更新验签。',
    content: [
      '# 当前项目独立规范 · 跨平台桌面应用（Win / macOS / Linux）',
      '',
      '## 跨 OS 适配与安全隔离',
      '- 严禁硬编码盘符或 `/` 路径分隔符；统一用 `path.join` / OS 规范目录（AppData / Application Support / XDG）。',
      '- 窗口坐标与截图必须做 Per-Monitor DPI 感知，兼容多屏负坐标与 macOS Retina 2x 缩放。',
      '- 渲染进程最小权限（禁用 `nodeIntegration`，通过白名单 IPC/Invoke 桥接系统调用），自动更新包必须校验 SHA-256。',
      '- 每次发布前验证 Windows / macOS / Linux 冷启动耗时、托盘/窗口生命周期与无残留子进程退出。',
    ].join('\n'),
  },
  {
    id: 'project-cpp-native',
    scope: 'project',
    category: 'ruleset',
    group: 'language',
    tags: ['C/C++', 'CMake', '嵌入式', '音视频'],
    title: 'C/C++ 高性能引擎与原生/嵌入式工程',
    summary: 'RAII 智能指针管理资源、禁裸 new/delete、开启 ASan/UBSan 检错与跨平台 CMake 构建。',
    content: [
      '# 当前项目独立规范 · C/C++ 高性能与原生工程',
      '',
      '## 内存与并发安全红线',
      '- 优先使用 `std::unique_ptr` / `std::span` / `std::string_view` 与 RAII 封装系统句柄，严禁裸 `new`/`delete` 与未校验边界的 C 字符串拷贝（禁用 `strcpy`/`sprintf`）。',
      '- 多线程共享状态必须使用 `std::mutex` / `std::atomic` 明确同步，禁用数据竞争与未定义行为（UB）。',
      '- 跨平台构建统一通过 CMake Presets 管理，严禁依赖特定编译器私有扩展或硬编码本机 SDK 路径。',
      '',
      '## 提交前必跑门禁',
      '- Debug 开启 `-fsanitize=address,undefined`（ASan/UBSan）跑通 `ctest --output-on-failure` 与 `clang-tidy` 关键告警清零。',
    ].join('\n'),
  },
  {
    id: 'project-csharp-dotnet',
    scope: 'project',
    category: 'ruleset',
    group: 'language',
    tags: ['C#', '.NET', 'ASP.NET Core', 'Unity'],
    title: 'C# / .NET 8+ 企业后端与桌面服务',
    summary: '启用 Nullable 严检、async 贯穿 CancellationToken、EF Core 禁用意外跟踪与 DI 生命周期规范。',
    content: [
      '# 当前项目独立规范 · C# / .NET 8+ 服务',
      '',
      '## 异步与依赖注入纪律',
      '- 全项目开启 `<Nullable>enable</Nullable>` 与警告即错误策略，消除隐式空引用风险。',
      '- 异步方法统一以 `Async` 结尾并透传 `CancellationToken`，严禁在异步上下文中调用 `.Result` / `.Wait()` 引发死锁。',
      '- EF Core 只读查询必须加 `.AsNoTracking()`，禁止将 `Scoped` 服务注入 `Singleton` 造成内存/连接泄漏。',
      '',
      '## 提交前必跑门禁',
      '- `dotnet build --no-restore`、`dotnet test` 与 `dotnet format --verify-no-changes` 全绿。',
    ].join('\n'),
  },
  {
    id: 'project-swift-kotlin-native',
    scope: 'project',
    category: 'ruleset',
    group: 'language',
    tags: ['Swift', 'Kotlin', 'iOS', 'Android'],
    title: 'Swift / Kotlin 原生移动端（iOS / Android）',
    summary: '主线程 UI 安全、结构化并发防泄漏、Keychain/Keystore 存凭证与隐私合规声明。',
    content: [
      '# 当前项目独立规范 · Swift / Kotlin 原生移动应用',
      '',
      '## 并发、安全与上架合规',
      '- iOS 使用 Swift Concurrency（`@MainActor` / `Task` 取消联动），Android 使用 Kotlin Coroutines（`viewModelScope` / `Dispatchers.IO`），严禁在主线程执行磁盘/网络 I/O。',
      '- Token 与敏感凭证只允许存入 iOS Keychain / Android EncryptedSharedPreferences (Keystore)，严禁落明文 plist/SharedPreferences。',
      '- 所有权限申请（相机/定位/通知/辅助功能）必须附清晰使用场景说明并兼容拒绝后的优雅降级。',
      '',
      '## 提交前必跑门禁',
      '- `swift test` / `./gradlew testDebugUnitTest lintDebug` 全绿且无内存循环引用警告。',
    ].join('\n'),
  },
  {
    id: 'project-php-laravel',
    scope: 'project',
    category: 'ruleset',
    group: 'language',
    tags: ['PHP', 'Laravel', 'ThinkPHP', 'Web'],
    title: 'PHP 8.2+ / Laravel 现代 Web 与 API 工程',
    summary: 'strict_types 全覆盖、FormRequest 入参校验、防 N+1 Eager Loading 与队列异步解耦。',
    content: [
      '# 当前项目独立规范 · PHP 8.2+ / Laravel 现代 Web',
      '',
      '## 强类型与数据库纪律',
      '- 所有 PHP 文件顶部声明 `declare(strict_types=1);`，入参校验统一走 `FormRequest` 并禁止 `Model::create($request->all())` 批量赋值漏洞。',
      '- ORM 关联查询必须使用 `with()` 预加载防 N+1，慢任务（发信/导出/第三方回调）一律入队列并配置重试与死信监控。',
      '- 严禁在 Blade/模板中使用裸 `{!! $userInput !!}` 渲染未消毒 UGC 内容。',
      '',
      '## 提交前必跑门禁',
      '- `vendor/bin/phpstan analyse`、`vendor/bin/pint --test` 与 `php artisan test` 全绿。',
    ].join('\n'),
  },
  {
    id: 'project-sql-database',
    scope: 'project',
    category: 'ruleset',
    group: 'language',
    tags: ['SQL', 'PostgreSQL', 'MySQL', 'Prisma', 'Drizzle'],
    title: 'SQL / PostgreSQL / Prisma / Drizzle 数据库工程',
    summary: '在线无锁加索引、Expand-Contract 零停机迁移、EXPLAIN 执行计划校验与防全表扫描。',
    content: [
      '# 当前项目独立规范 · SQL / 数据库与 Schema 治理',
      '',
      '## 零停机迁移与查询性能红线',
      '- 生产大表加索引必须使用 `CREATE INDEX CONCURRENTLY`（PG）或在线 DDL；删改列严格遵循 Expand-Contract 两阶段发布。',
      '- 高频查询必须附 `EXPLAIN (ANALYZE, BUFFERS)` 验证走索引，列表查询强制 `LIMIT` 与稳定游标/主键排序。',
      '- 所有外键、唯一约束与时间字段（统一 UTC `TIMESTAMPTZ`）在数据库层兜底，禁止仅靠应用层代码保证唯一性。',
    ].join('\n'),
  },
  {
    id: 'project-solidity-web3',
    scope: 'project',
    category: 'ruleset',
    group: 'language',
    tags: ['Solidity', 'Web3', 'Foundry', '智能合约'],
    title: 'Solidity / EVM Web3 智能合约安全工程',
    summary: 'Checks-Effects-Interactions 防重入、权限最小化多签、精度舍入方向锁定与 Foundry Fuzz 审计。',
    content: [
      '# 当前项目独立规范 · Solidity / EVM 智能合约',
      '',
      '## 链上资产安全红线',
      '- 任何外部调用严格遵循 Checks-Effects-Interactions（CEI）并配合 `ReentrancyGuard`，禁止对未信任合约使用 `delegatecall`。',
      '- 资产计算明确向下/向上舍入方向（始终有利于协议安全），禁止依赖 `block.timestamp` / `tx.origin` 做安全鉴权或随机源。',
      '- 管理员升级与紧急暂停必须绑定 Timelock + 多签钱包，上线前必须跑通 Foundry Fuzz / Invariant 与静态扫描。',
      '',
      '## 提交前必跑门禁',
      '- `forge fmt --check`、`forge test --fuzz-runs 1000` 与 `slither .` 高危项清零。',
    ].join('\n'),
  },

  // ======================== 项目规范模板 · 架构与工程（6 套） ========================
  {
    id: 'project-sdk-monorepo',
    scope: 'project',
    category: 'ruleset',
    group: 'architecture',
    tags: ['SDK', 'CLI', 'Monorepo', '发布'],
    title: 'SDK / CLI / Monorepo 工程',
    summary: '导出契约兼容、语义化版本、零意外依赖与离线发布包产物校验。',
    content: [
      '# 当前项目独立规范 · SDK / CLI / Monorepo',
      '',
      '## 兼容性与产物约束',
      '- 修改公共导出类型或 CLI 参数时，必须同步更新文档、CHANGELOG 与契约测试。',
      '- 严禁将临时调试脚本、本地缓存、截图或运行态产物混入 Git 提交。',
      '- 保持构建产物无外部 CDN 强依赖，发版前跑通 `npm pack --dry-run` 与隔离目录 tarball 安装烟测。',
    ].join('\n'),
  },
  {
    id: 'project-agent-mcp',
    scope: 'project',
    category: 'ruleset',
    group: 'architecture',
    tags: ['AI Agent', 'MCP', 'CUA', '跨OS控制'],
    title: 'AI Agent / MCP 工具与跨 OS 自动化项目',
    summary: '外部副作用默认 dryRun、密码字段零读取、gui:desktop 租约串行与上下文 Token 预算控制。',
    content: [
      '# 当前项目独立规范 · AI Agent / MCP 工具与跨 OS 自动化',
      '',
      '## 安全与上下文预算红线',
      '- 涉及外发消息、支付、删文件或系统级变更的工具必须默认 `dryRun: true` 并要求人工显式确认。',
      '- 桌面自动化（Win UIA / macOS AX / Linux AT-SPI2）必须强制隔离密码字段、校验 `stale_target`、支持 Private PID+启动时间绑定并遵循 `gui:desktop` 互斥租约。',
      '- 常驻规则与 Tool Schema 保持精简，避免无意义膨胀每轮对话的静态 Token 开销。',
      '- 所有工具返回结构化错误码与可执行下一步修复指引，禁止静默失败。',
    ].join('\n'),
  },
  {
    id: 'project-hybrid-ai-e2e',
    scope: 'project',
    category: 'ruleset',
    group: 'architecture',
    tags: ['E2E', 'AI 测试', 'Playwright', '录制回放'],
    title: 'Hybrid AI E2E 自动化测试与录制回放规范（e2e / Playwright）',
    summary: 'AI 负责易变交互（agent.act）+ 代码守住确定性断言（expect），首次录制后续 0 Token 回放与 UI 漂移自愈。',
    content: [
      '# 当前项目独立规范 · Hybrid AI E2E 自动化测试（录制回放 + 确定性断言）',
      '',
      '## 核心分工红线（AI 灵活性 × 代码确定性）',
      '- 稳定步骤（路由跳转、接口准备、数据库校验、关键结果断言）一律使用确定性代码（Playwright / `expect()` / `assert()`），禁止全流程无脑交由模型重跑。',
      '- 仅将高频变动、定位器极易失效的复杂交互交给 `agent.act()` 或 `HybridE2eReplayRunner`，优先复用 `.scale/qa/replay-cache/` 中已验证的动作序列，UI 未变时 0 Token 回放。',
      '- 回放绝不等于免验证：每条含 `agent.act()` / `agent.assert()` 的用例必须配套至少一条确定性 `expect()`/`assert()` 检查真实业务状态（尤其是支付、权限、数据变更）。',
      '- 渐进落地：`e2e` 框架处于 0.x 阶段，优先挑选 1–2 条最脆弱的高成本回归用例试点对比稳定性与耗时；Windows 原生使用 SCALE 内置回放器或 WSL2 运行上游 CLI。',
      '',
      '## 提交前必跑门禁',
      '- `scale qa audit --dir tests`（检查硬等待、盲坐标、运行时错误捕获与 Hybrid 确定性断言）与 `scale qa hybrid --audit-cache` 全绿。',
    ].join('\n'),
  },
  {
    id: 'project-devops-iac',
    scope: 'project',
    category: 'ruleset',
    group: 'architecture',
    tags: ['DevOps', 'Docker', 'K8s', 'CI/CD'],
    title: 'DevOps / Docker / Kubernetes / IaC 基础设施',
    summary: '多阶段最小镜像、非 root 运行、声明式变更计划审阅与灰度回滚预案。',
    content: [
      '# 当前项目独立规范 · DevOps / Docker / K8s',
      '',
      '## 不可变基础设施与发布安全',
      '- Dockerfile 使用固定 digest/小版本基础镜像 + 多阶段构建 + 非 root 用户运行，严禁把 `.env`/私钥打入镜像层。',
      '- K8s / Terraform 变更必须先输出 `plan`/`diff` 评审，所有工作负载显式声明 `requests`/`limits`、就绪/存活探针与 PDB。',
      '- 生产发布必须支持一键回滚并保留健康探测自动熔断，严禁手工登录线上容器热改文件。',
    ].join('\n'),
  },
  {
    id: 'project-rag-llm-platform',
    scope: 'project',
    category: 'ruleset',
    group: 'architecture',
    tags: ['RAG', 'LLM', '评测', '多模型路由'],
    title: 'RAG / LLM 评测与多模型路由平台',
    summary: 'Golden Eval 回归门禁、引用溯源防幻觉、流式超时降级与单次成本预算上限。',
    content: [
      '# 当前项目独立规范 · RAG / LLM 评测与多模型路由',
      '',
      '## 可控推理与评测纪律',
      '- 任何 Prompt、分块策略（Chunking）或 Reranker 改动必须先跑 Golden 评测集对比召回率、准确率与 P95 延迟。',
      '- 知识问答必须输出文档片段引用与置信度，无命中时明确拒答，严禁编造外部链接与事实。',
      '- 所有上游模型调用强制配置超时、重试退避、Fallback 路由与单次/日度 Token 成本熔断阈值。',
    ].join('\n'),
  },
  {
    id: 'project-event-driven-mq',
    scope: 'project',
    category: 'ruleset',
    group: 'architecture',
    tags: ['Kafka', 'RabbitMQ', '消息队列', '分布式'],
    title: '分布式事件驱动 / 消息队列（Kafka / RabbitMQ / Outbox）',
    summary: 'Transactional Outbox 保证最终一致、消费端幂等去重、Schema 向前兼容与死信重试。',
    content: [
      '# 当前项目独立规范 · 分布式事件驱动与消息队列',
      '',
      '## 可靠投递与幂等红线',
      '- 业务落库与发消息必须通过本地事务表（Transactional Outbox）解耦，禁止先发消息后提交事务造成幽灵事件。',
      '- 所有 Consumer 默认按「至少一次（At-Least-Once）」设计，强制携带 `eventId` 幂等去重并处理乱序到达。',
      '- 消息体 Schema 仅允许向前兼容演进（带 `schemaVersion`），消费失败超过阈值自动转入 DLQ 死信队列并触发告警。',
    ].join('\n'),
  },

  // ======================== 项目规范模板 · 行业与业务场景（8 套） ========================
  {
    id: 'project-ecommerce-fintech',
    scope: 'project',
    category: 'ruleset',
    group: 'business',
    tags: ['电商', '支付', '金融', '高一致'],
    title: '电商 / 支付 / 交易清结算业务系统',
    summary: '金额整型分计算、全链路幂等键、防超卖扣减、状态机不可逆约束与对账审计。',
    content: [
      '# 当前项目独立规范 · 电商 / 支付 / 清结算业务',
      '',
      '## 资金与交易一致性红线',
      '- 所有金额字段一律使用最小货币单位整型（如分 `amountCents`）或 `Decimal`，严禁使用 IEEE-754 浮点数做加减乘除。',
      '- 下单、扣库存、支付回调、退款接口必须强制携带 `idempotencyKey` 并落库唯一索引，防止重复扣款/发券。',
      '- 订单与支付状态机仅允许白名单合法迁移（含并发乐观锁版本号），严禁跨态直改数据库字段。',
      '- 任何资金变动必须同步写入不可篡改流水账本，支持日终对账与差异自动告警。',
    ].join('\n'),
  },
  {
    id: 'project-saas-b2b',
    scope: 'project',
    category: 'ruleset',
    group: 'business',
    tags: ['SaaS', '多租户', 'RBAC', '企业中后台'],
    title: 'B2B SaaS 多租户中后台系统',
    summary: 'tenant_id 强制隔离、服务端 RBAC/ABAC 越权拦截、全操作审计日志与导出脱敏。',
    content: [
      '# 当前项目独立规范 · B2B SaaS 多租户系统',
      '',
      '## 租户隔离与权限红线',
      '- 所有业务表与查询条件必须强制注入经过鉴权签发的 `tenant_id`，严禁信任前端传入的租户/组织 ID（防水平越权）。',
      '- 权限校验必须在服务端中间件与服务层双重兜底，不可仅在前端隐藏按钮。',
      '- 关键配置变更、角色授权、数据批量导出必须记录操作人、IP、变更前后 Diff 至审计日志，且导出手机号/邮箱默认脱敏。',
    ].join('\n'),
  },
  {
    id: 'project-content-media',
    scope: 'project',
    category: 'ruleset',
    group: 'business',
    tags: ['内容平台', '自媒体', '社区', 'SEO'],
    title: '内容平台 / 社区 / 自媒体多端分发系统',
    summary: '草稿防丢失、多平台字数与格式闸门、UGC 内容风控消毒与媒体资源鉴权。',
    content: [
      '# 当前项目独立规范 · 内容平台与自媒体分发',
      '',
      '## 创作体验与发布风控',
      '- 富文本/Markdown 编辑器必须具备自动暂存与离开前 `keepalive` 保护，绝不允许刷新/切换导致用户丢稿。',
      '- UGC 输入渲染前必须经过严格 XSS 清洗（禁裸 `innerHTML`），发布前执行平台字数/字节/封面与敏感词闸门校验。',
      '- 外发推送（公众号/小红书/X 等）区分「推草稿箱」与「正式发布」语义，禁止静默公开发布。',
    ].join('\n'),
  },
  {
    id: 'project-game-canvas',
    scope: 'project',
    category: 'ruleset',
    group: 'business',
    tags: ['游戏', '无限画布', 'WebGL', '60fps'],
    title: '互动游戏 / 无限画布 / WebGL 实时渲染项目',
    summary: '16.6ms 帧预算控制、逻辑与渲染解耦、GPU 纹理与对象池回收及视口裁剪。',
    content: [
      '# 当前项目独立规范 · 游戏 / 无限画布 / 实时图形',
      '',
      '## 帧率与内存纪律',
      '- 渲染循环严格遵守 16.6ms（60fps）帧预算：热路径严禁频繁 `new` 大对象、触发同步强制重排（Layout Thrashing）或嵌套多层全屏高斯模糊。',
      '- 状态机/物理模拟与渲染层彻底解耦，视口外元素执行剔除（Viewport Culling），离屏节点/纹理销毁时显式释放内存。',
      '- 拖拽、缩放与手势操作同时兼容鼠标滚轮、触控板捏合与移动端单/双指触摸。',
    ].join('\n'),
  },
  {
    id: 'project-data-warehouse-bi',
    scope: 'project',
    category: 'ruleset',
    group: 'business',
    tags: ['数仓', 'ETL', 'SQL', 'BI 指标'],
    title: '数据平台 / 数仓 / ETL 与 BI 指标治理',
    summary: '分区覆盖幂等重跑、指标口径单一事实源、PII 脱敏加密与数据质量稽核告警。',
    content: [
      '# 当前项目独立规范 · 数据平台 / 数仓 / BI 指标',
      '',
      '## 幂等、口径与隐私红线',
      '- 所有离线/增量 ETL 任务必须按业务日期分区幂等重跑（`INSERT OVERWRITE` / Merge），严禁重复跑数导致指标翻倍。',
      '- 核心业务指标（GMV、留存、DAU、转化率）必须定义在统一语义层/模型文档中，禁止报表间各写一套 SQL 造成口径打架。',
      '- 含手机号、身份证、邮箱的 PII 列入库即做哈希/掩码脱敏，宽表产出前必须通过非空、唯一键与波动阈值数据质量检查。',
    ].join('\n'),
  },
  {
    id: 'project-realtime-im-rtc',
    scope: 'project',
    category: 'ruleset',
    group: 'business',
    tags: ['IM', 'WebSocket', 'WebRTC', '实时协作'],
    title: '实时通信 / IM / WebRTC 音视频协作系统',
    summary: '消息序列号保序去重、断线指数退避重连、弱网拥塞降级与信令鉴权。',
    content: [
      '# 当前项目独立规范 · 实时通信 / IM / WebRTC',
      '',
      '## 弱网一致性与连接韧性',
      '- 消息采用客户端 `clientMsgId` 幂等去重 + 服务端单调递增 `seq` 补洞拉取，断网重连后自动同步离线增量。',
      '- WebSocket 心跳超时与断线重连必须带抖动指数退避（Exponential Backoff + Jitter），严禁雪崩重连打垮网关。',
      '- 音视频/多人协作房间强校验短期签名 Token，网络抖动时优先保音频平滑降级分辨率/帧率。',
    ].join('\n'),
  },
  {
    id: 'project-healthcare-gov-compliance',
    scope: 'project',
    category: 'ruleset',
    group: 'business',
    tags: ['医疗', '政务', '合规', '隐私加密'],
    title: '医疗健康 / 政务合规 / 高敏隐私审计系统',
    summary: '最小权限按需授权、敏感数据静态/传输双加密、不可抵赖审计链与零日志泄露。',
    content: [
      '# 当前项目独立规范 · 医疗 / 政务 / 高敏隐私合规',
      '',
      '## 隐私保护与不可抵赖审计红线',
      '- 个人病历、证件号、生物特征等高敏字段必须落库字段级加密（AES-256-GCM / SM4），传输全链路强制 TLS 1.2+。',
      '- 严禁在应用日志、错误堆栈、埋点或前端缓存中打印任何患者/公民 PII 原文。',
      '- 所有查看、下载、修改、导出高敏记录的行为必须写入防篡改审计日志（主体/客体/理由/时间戳）并满足留存周期要求。',
    ].join('\n'),
  },
  {
    id: 'project-iot-edge-ota',
    scope: 'project',
    category: 'ruleset',
    group: 'business',
    tags: ['IoT', '边缘计算', 'MQTT', 'OTA 固件'],
    title: 'IoT / 边缘计算 / 工业采集与固件 OTA 系统',
    summary: '双向设备证书鉴权、断网环形缓存续传、固件签名校验与 A/B 分区失败回滚。',
    content: [
      '# 当前项目独立规范 · IoT / 边缘计算与 OTA',
      '',
      '## 设备安全与断网自愈纪律',
      '- 设备接入强制一机一密 / mTLS 双向证书认证，严禁所有终端共享静态主密钥。',
      '- 边缘端采集数据必须支持本地环形缓冲（Ring Buffer）与断网续传，防止磁盘写满导致设备宕机。',
      '- 固件 OTA 升级包必须先校验非对称签名与 SHA-256，支持灰度分批下发及启动健康检查失败自动回滚上一分区。',
    ].join('\n'),
  },
]
