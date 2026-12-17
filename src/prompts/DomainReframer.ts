export type ReframeDomain =
  | 'frontend-ui'
  | 'frontend-motion'
  | 'database'
  | 'performance'
  | 'distributed-systems'
  | 'security'
  | 'testing'
  | 'cli-architecture'
  | 'ai-workflow'

export interface DomainTermAnchor {
  term: string
  plainExplanation: string
  architecturalImpact: 'high' | 'medium' | 'low'
  whenToUse: string
  tradeoff: string
}

export interface DomainReframeInput {
  rawPrompt: string
  domain?: ReframeDomain
  language?: 'zh' | 'en' | 'auto'
  selectedTerms?: string[]
}

export interface DomainReframeResult {
  originalPrompt: string
  detectedDomain: ReframeDomain
  language: 'zh' | 'en'
  terms: DomainTermAnchor[]
  reframedPrompt: string
}

const DOMAIN_DICTIONARIES: Record<ReframeDomain, { keywords: string[]; terms: DomainTermAnchor[] }> = {
  'frontend-ui': {
    keywords: ['ui', 'ux', 'dashboard', 'theme', 'layout', 'css', 'vue', 'react', '页面', '界面', '主题', '卡片', '排版', '交互', '前端', '组件'],
    terms: [
      { term: 'Semantic Design Tokens', plainExplanation: '用语义变量（如 --bg-surface、--text-primary）替代写死色值，一处切换整站双主题', architecturalImpact: 'high', whenToUse: '任何支持明暗主题或多品牌皮肤的应用', tradeoff: '前期需梳理变量命名规范' },
      { term: 'Route-level Code Splitting', plainExplanation: '按页面动态异步加载组件与重型图表库，让首屏只下载当前视图代码', architecturalImpact: 'high', whenToUse: '首屏 JS > 250 kB 或包含 ECharts/Monaco 等重依赖', tradeoff: '首次切页有极短异步加载态，需配骨架屏' },
      { term: 'Progressive Disclosure', plainExplanation: '主工作区只暴露高频操作，低频配置折叠进抽屉或二级视图', architecturalImpact: 'high', whenToUse: '导航超过 7 项或表单字段过载时', tradeoff: '需谨慎保证高频入口零隐藏' },
      { term: 'Optimistic UI', plainExplanation: '点击操作后立刻更新本地状态并在失败时回滚，消除等待卡顿感', architecturalImpact: 'medium', whenToUse: '审批、切换开关、点赞/收藏等高成功率动作', tradeoff: '必须实现幂等和回滚提示' },
      { term: 'State Machine UI (Empty/Loading/Error/Ready)', plainExplanation: '显式覆盖空态、加载态、错误态与有数据态，杜绝白屏或假成功', architecturalImpact: 'medium', whenToUse: '所有异步数据面板', tradeoff: '每个视图增加少量分支模板' },
      { term: 'Visibility-Aware Polling', plainExplanation: '页面切到后台时自动暂停轮询，回到前台再增量刷新', architecturalImpact: 'medium', whenToUse: '存在定时刷新的监控/任务列表', tradeoff: '切回前台需一次立即同步' },
      { term: 'Command Palette (Cmd/Ctrl+K)', plainExplanation: '全局键盘快捷键直达任意页面与高频命令，无需层层点击菜单', architecturalImpact: 'medium', whenToUse: '多工作区工程控制台', tradeoff: '需维护动作索引与快捷键冲突检查' },
      { term: 'Accessible Contrast & Focus Ring', plainExplanation: '保证文本对比度 >= 4.5:1 且键盘 Tab 焦点清晰可见', architecturalImpact: 'low', whenToUse: '双主题与表单密集型后台', tradeoff: '浅色/深色都要单独校准边线色值' },
    ],
  },
  'frontend-motion': {
    keywords: ['animation', 'motion', 'transition', 'smooth', 'hitstop', 'spring', '60fps', '120fps', '动画', '动效', '流畅', '丝滑', '丝滑动效', '手感', '卡顿'],
    terms: [
      { term: 'Spring Physics (Stiffness / Damping)', plainExplanation: '用物理弹簧而非线性时间曲线驱动位移，中途打断也能自然衔接', architecturalImpact: 'high', whenToUse: '弹窗、抽屉、拖拽排序与手势交互', tradeoff: '需调参避免过度回弹' },
      { term: 'Compositor-Only Properties', plainExplanation: '只动画 transform 和 opacity，跳过浏览器重排（Reflow）与重绘（Repaint）', architecturalImpact: 'high', whenToUse: '所有 60/120fps 高频动效', tradeoff: '宽高变化需改用 scale 或 clip-path 模拟' },
      { term: 'FLIP Technique', plainExplanation: '先算初末位置差再反向 transform，实现列表重排与共享元素平滑过渡', architecturalImpact: 'high', whenToUse: '卡片展开、筛选重排', tradeoff: '首帧需精确读取 DOM 几何框' },
      { term: 'Staggered Choreography', plainExplanation: '列表元素按 20-40ms 错峰入场形成节奏感，避免整块同时闪现', architecturalImpact: 'medium', whenToUse: '仪表盘 KPI 卡片与列表首次渲染', tradeoff: '总延迟需封顶 <= 250ms 以免拖慢感知速度' },
      { term: 'Reduced Motion Media Query', plainExplanation: '尊重系统 prefers-reduced-motion 设置，自动降级为瞬时淡入', architecturalImpact: 'medium', whenToUse: '所有生产级动效组件', tradeoff: '需维护一套降级 CSS 规则' },
      { term: 'Anticipation & Follow-Through', plainExplanation: '按下先微缩再回弹，赋予按钮与开关真实的物理重量感', architecturalImpact: 'low', whenToUse: '核心 CTA 与状态切换控件', tradeoff: '高频工具按钮微缩幅度应 <= 0.97' },
      { term: 'Interruptible Transitions', plainExplanation: '快速连续点击时取消旧动画并从当前帧接管，不闪烁不跳变', architecturalImpact: 'medium', whenToUse: 'Tab 切换与展开收起面板', tradeoff: '建议使用 Web Animations API 或 CSS transition' },
      { term: 'Skeleton Shimmer Continuity', plainExplanation: '加载占位与真实内容保持同构尺寸，消除数据到达时的布局抖动 (CLS)', architecturalImpact: 'medium', whenToUse: '异步面板与异步路由切换', tradeoff: '需同步维护骨架与真实卡片高度' },
    ],
  },
  database: {
    keywords: ['sqlite', 'sql', 'db', 'database', 'search', 'fts', 'index', 'query', 'n+1', '数据库', '检索', '索引', '全表扫描', '慢查询'],
    terms: [
      { term: 'SQLite FTS5 + BM25 Ranking', plainExplanation: '使用数据库内置全文倒排索引与 BM25 相关度排序，取代把全表拉进内存重算', architecturalImpact: 'high', whenToUse: '本地知识库、文档与记忆全文检索', tradeoff: '需通过触发器或事务同步更新虚表' },
      { term: 'CJK Bigram / Trigram Tokenization', plainExplanation: '对中文按双字/三字滑窗切分建索引，解决空格分词器中文召回为零的问题', architecturalImpact: 'high', whenToUse: '包含中英文混合文本的检索场景', tradeoff: '索引体积略增 ~1.5-2x' },
      { term: 'WAL Mode + busy_timeout', plainExplanation: '开启 Write-Ahead Logging 让读写并发不互相阻塞，并设置锁等待超时', architecturalImpact: 'high', whenToUse: 'CLI 与 Dashboard 并发访问同一 SQLite 库', tradeoff: '会生成 -wal/-shm 伴随文件' },
      { term: 'Prepared Statement Caching', plainExplanation: '预编译并复用 SQL 语句对象，消除热点循环中的重复语法解析开销', architecturalImpact: 'medium', whenToUse: '高频查询与批量写入路径', tradeoff: '连接关闭时需清理缓存映射' },
      { term: 'Batched Transactions', plainExplanation: '把多条写入包裹进单一 BEGIN/COMMIT 事务，吞吐量提升 10-100x', architecturalImpact: 'high', whenToUse: '批量导入、记忆提炼与事件落盘', tradeoff: '单批失败会整体回滚' },
      { term: 'Covering Index & N+1 Elimination', plainExplanation: '用单次 JOIN/IN 查询和复合索引替代循环内逐行查库', architecturalImpact: 'high', whenToUse: '列表聚合与关联实体读取', tradeoff: '增加少量写入维护索引成本' },
      { term: 'TTL & Exponential Decay Scoring', plainExplanation: '将时间衰减因子融入排序分数，避免陈旧高频条目永久霸榜', architecturalImpact: 'medium', whenToUse: 'Instinct/记忆召回与推荐排序', tradeoff: '需校准半衰期参数' },
      { term: 'Schema Migration Versioning', plainExplanation: '通过 user_version pragma 幂等升级表结构，平滑兼容存量数据文件', architecturalImpact: 'medium', whenToUse: '本地数据格式演进（如 JSON 迁 SQLite）', tradeoff: '需保留旧数据一次性迁移脚本' },
    ],
  },
  performance: {
    keywords: ['slow', 'fast', 'latency', 'startup', 'bundle', 'memory', 'algorithm', 'o(n)', 'knapsack', '快', '慢', '性能', '冷启动', '打包', '体积', '耗时', '算法'],
    terms: [
      { term: 'Dynamic Lazy Imports', plainExplanation: '把 CLI 子命令或重型模块从顶层静态导入改成触发时再动态 import()', architecturalImpact: 'high', whenToUse: 'CLI 冷启动 > 150ms 或首屏包体过大', tradeoff: '需要显式维护路由到导出名的映射' },
      { term: 'Inverted Index Lookup', plainExplanation: '按实体/关键词建倒排映射表，把 O(N^2) 两两比对降为 O(N)', architecturalImpact: 'high', whenToUse: '矛盾检测、图谱匹配、全文检索', tradeoff: '需额外 O(N) 内存维护桶索引' },
      { term: 'Value-Density 0-1 Knapsack Packing', plainExplanation: '按“相关性/Token 成本”密度贪心装包，取代整桶丢弃导致的重要上下文丢失', architecturalImpact: 'high', whenToUse: '固定 Token 预算下挑选最相关文件与记忆', tradeoff: '极端小件可能留下少量碎片预算' },
      { term: 'Async Streaming & Range I/O', plainExplanation: '用异步流与 HTTP 206 Range 分片取代 readFileSync/execSync 冻结事件循环', architecturalImpact: 'high', whenToUse: '大媒体传输与子进程日志输出', tradeoff: '需处理流中止与背压清理' },
      { term: 'In-Process Memoization + mtime Cache', plainExplanation: '对 CLI 探测与文件 AST 解析按路径+mtime 缓存，避免重复派生子进程', architecturalImpact: 'medium', whenToUse: 'CodeIntelligence 与环境探测', tradeoff: '文件变化需靠 mtime 失效' },
      { term: 'Pre-compiled Pattern Set', plainExplanation: '在模块加载时一次性编译全部正则与 Glob，不在请求热路径循环 new RegExp()', architecturalImpact: 'medium', whenToUse: 'Shield 路径拦截与策略匹配', tradeoff: '策略热更新时需显式重建缓存' },
      { term: 'Kahn Topological Leveling', plainExplanation: '用 O(V+E) 入度递减队列计算 DAG 最长路径层级，修正菱形依赖并发误判', architecturalImpact: 'medium', whenToUse: '多 Agent 与任务依赖调度', tradeoff: '有环图需配合三色 DFS 报错定位' },
      { term: 'CJK-Aware Token Accounting', plainExplanation: '对中文字符按 ~1.5 token 计费而非 len/4，防止预算溢出被上游强行截断', architecturalImpact: 'medium', whenToUse: '中英文混合上下文预算裁剪', tradeoff: '与特定模型真实 BPE 仍有约 10% 误差' },
    ],
  },
  'distributed-systems': {
    keywords: ['agent', 'orchestrator', 'sse', 'stream', 'worktree', 'queue', 'retry', 'lock', 'concurrent', '编排', '流式', '并发', '互斥', '重试', '守护'],
    terms: [
      { term: 'Server-Sent Events (SSE) Streaming', plainExplanation: '服务端单向持续推送子进程实时输出与状态事件，替代前端盲等或轮询风暴', architecturalImpact: 'high', whenToUse: 'Agent 执行日志、验证进度条实时展示', tradeoff: '需管理连接断开与进程生命周期清理' },
      { term: 'Worktree Isolation', plainExplanation: '为每个并行候选方案或任务分配独立 git worktree，互不污染工作区', architecturalImpact: 'high', whenToUse: '/arena 多方案对比与自主修复任务', tradeoff: '任务结束须及时清理临时 worktree' },
      { term: 'Singleton Mutex & Process Registry', plainExplanation: '全局单例持有子进程句柄表，保证同一任务不会被重复拉起击穿互斥锁', architecturalImpact: 'high', whenToUse: 'DashboardServer 管理 Agent CLI 子进程', tradeoff: '服务端停机时必须 dispose 回收子进程' },
      { term: 'Idempotency & Reconciliation Loop', plainExplanation: '周期性核对期望状态与真实进程退出码，异常退出自动退避重试而非永久卡死', architecturalImpact: 'high', whenToUse: 'Orchestrator 长任务守护', tradeoff: '需要明确终态与最大重试上限' },
      { term: 'Graceful Cancellation (SIGTERM -> SIGKILL)', plainExplanation: '先发温和终止信号给进程落盘机会，超时未退再强杀并释放锁', architecturalImpact: 'medium', whenToUse: '前端 Cancel 按钮与任务超时回收', tradeoff: '需设明确宽限定时器（如 3s）' },
      { term: 'Backpressure & Bounded Ring Buffer', plainExplanation: '限制内存中保留的实时日志行数，防止长跑输出撑爆服务端内存', architecturalImpact: 'medium', whenToUse: '高频 stdout/stderr 流转发', tradeoff: '超长历史需落盘查看' },
      { term: 'Circuit Breaker / Exponential Backoff', plainExplanation: '连续失败时按指数拉长重试间隔，避免打爆外部模型配额', architecturalImpact: 'medium', whenToUse: '外部 CLI 与 Provider 调用', tradeoff: '需暴露当前退避倒计时给用户' },
      { term: 'Heartbeat & Liveness Probe', plainExplanation: '定期校验运行中子进程是否存活与产生活跃输出，识别静默挂死', architecturalImpact: 'low', whenToUse: '长时间自主编码任务', tradeoff: '静默计算阶段需适当放宽心跳窗口' },
    ],
  },
  security: {
    keywords: ['auth', 'token', 'security', 'bearer', 'shield', 'path', 'traversal', 'secret', '安全', '鉴权', '权限', '拦截', '密钥', '门禁'],
    terms: [
      { term: 'Hard Gate vs Soft Prompt Rule (Correction Pyramid)', plainExplanation: '把容易被模型忘掉的口头禁忌编译成 PreToolUse Hook/Lint/类型检查，实现 100% 物理拦截', architecturalImpact: 'high', whenToUse: '受保护路径、危险命令、密钥防泄漏', tradeoff: '拦截提示必须清晰告知恢复路径' },
      { term: 'Path Traversal Canonicalization', plainExplanation: '先解码并规范化真实路径再校验前缀边界，阻断 %2e%2e 编码绕过', architecturalImpact: 'high', whenToUse: '静态资源与产物文件下载路由', tradeoff: '注意区分非法编码(400)与越界不存在(404)' },
      { term: 'Static Shell vs Authenticated API Boundary', plainExplanation: 'HTML/JS/CSS 静态壳免鉴权以允许浏览器打开登录页，所有 /api/* 数据接口严格鉴权', architecturalImpact: 'high', whenToUse: '开启 Bearer Token 的本地/内网控制台', tradeoff: 'HTML 壳内不得内嵌敏感业务数据' },
      { term: 'Fail-Closed Gate Semantics', plainExplanation: '禁止仅因日志出现 "skipped" 或 "manual" 就放行强门禁，除非具备带原因的显式豁免', architecturalImpact: 'high', whenToUse: 'SkillGate / Release Gate 准入检查', tradeoff: '需要提供规范的 waiver 登记入口' },
      { term: 'Shadow Replay Zero-False-Positive Verification', plainExplanation: '新规则晋升为硬拦截前先在历史轨迹上空跑回放，确认零误杀后再启用', architecturalImpact: 'medium', whenToUse: 'Cortex Instinct 自动晋升 Shield Policy', tradeoff: '依赖有代表性的历史样本库' },
      { term: 'Secret Redaction Before Persistence', plainExplanation: '日志与记忆落盘前先剥离凭证模式，防止机密进入可检索知识库', architecturalImpact: 'medium', whenToUse: 'Evidence Ledger 与 Cortex 学习提取', tradeoff: '极少数随机长哈希可能需白名单豁免' },
      { term: 'Strict Schema Parsing (No Hand-Rolled YAML)', plainExplanation: '用成熟解析器（如 js-yaml）替代脆弱手写正则解析策略文件', architecturalImpact: 'medium', whenToUse: 'policy.yaml 编译', tradeoff: '需在反序列化后做显式类型校验' },
      { term: 'Least-Privilege Execution Mode', plainExplanation: '默认区分只读预览（plan-only）与写盘执行（agent-cli），避免误触发修改', architecturalImpact: 'medium', whenToUse: 'Dashboard 派发按钮与 CLI 默认参数', tradeoff: '真实执行需用户显式选定模式' },
    ],
  },
  testing: {
    keywords: ['test', 'vitest', 'playwright', 'e2e', 'verify', 'coverage', 'mock', '测试', '验收', '回归', '覆盖率', '截图'],
    terms: [
      { term: 'Empirical Proof Contract', plainExplanation: '在写代码前就锁死“改完必须跑通哪几条真实命令/截图/指标对比”', architecturalImpact: 'high', whenToUse: '所有 M/L 级任务与 Bug 修复', tradeoff: '需提前确认本地运行环境依赖' },
      { term: 'In-Process Test Dispatch vs Subprocess Spawn', plainExplanation: '单元测试直接调用导出函数而非每次 spawn 整条 CLI 进程，测试提速 5-10x', architecturalImpact: 'high', whenToUse: '大量命令逻辑单测', tradeoff: '保留少量端到端 CLI 冒烟覆盖入口胶水层' },
      { term: 'Golden Regression Eval', plainExplanation: '用固定输入输出基线集衡量提示词/检索改动是否真正带来质量提升', architecturalImpact: 'high', whenToUse: '提示词工程、分词器与排序算法改造', tradeoff: '需随产品目标演进同步维护基线' },
      { term: 'Visual Screenshot + Console Zero-Error Gate', plainExplanation: 'UI 改动必须同时检查页面截图排版与浏览器 Console/Network 零报错', architecturalImpact: 'medium', whenToUse: 'Dashboard 与前端视图重构', tradeoff: '无头浏览器二进制缺失时须如实声明未验证' },
      { term: 'Failing-First Reproduction', plainExplanation: '修 Bug 先写一条能稳定复现失败的断言，再改实现直到变绿', architecturalImpact: 'medium', whenToUse: '所有 P0/P1 缺陷修复', tradeoff: '前期多花几分钟写复现用例' },
      { term: 'Before/After Micro-Benchmark', plainExplanation: '对宣称“优化性能”的改动，同条件跑 1,000 节点前后对比出真实耗时与体积', architecturalImpact: 'medium', whenToUse: '存储、算法与打包瘦身任务', tradeoff: '避免在单次冷缓存抖动下误判' },
      { term: 'Contract Boundary Tests', plainExplanation: '只测公共导出契约与边界行为，不耦合内部私有实现，支撑大刀阔斧重构', architecturalImpact: 'medium', whenToUse: 'Tier 2/3 模块合并与架构收敛前', tradeoff: '需识别并清理只测死代码的孤岛测试' },
      { term: 'Deterministic Fixtures', plainExplanation: '用临时目录和固定时钟测试持久化逻辑，彻底消除测试污染当前工作区', architecturalImpact: 'low', whenToUse: 'SQLite、Git Worktree 与文件系统测试', tradeoff: 'afterEach 必须清理临时目录' },
    ],
  },
  'cli-architecture': {
    keywords: ['cli', 'command', 'citty', 'flag', 'subcommand', 'adapter', '命令行', '子命令', '参数', '启动'],
    terms: [
      { term: 'Command Lazy Factory', plainExplanation: '子命令在被实际输入时才动态 import() 对应模块，把 --version/--help 冷启动压到 <100ms', architecturalImpact: 'high', whenToUse: '超过 15 个子命令的 CLI 工具', tradeoff: '要求每个子命令文件尽量独立无重型顶层副作用' },
      { term: 'Compact Machine Mode (--compact --json)', plainExplanation: '为 Agent 消费场景提供 <3k 字符高信号摘要 JSON，避免 77KB 噪声撑爆上下文', architecturalImpact: 'high', whenToUse: 'plan / status / audit 等被 AI 调用的命令', tradeoff: '完整详情保留为默认或 --full 可选参数' },
      { term: 'Unified Adapter Strategy + Declarative Config', plainExplanation: '把 14 个复制粘贴的宿主机适配器收敛为一份配置表 + 统一基类，修一处全平台生效', architecturalImpact: 'high', whenToUse: '多 IDE/CLI 平台集成层', tradeoff: '个别平台特殊字段通过 hooks 钩子扩展' },
      { term: 'Shared Bootstrap & UX Helper', plainExplanation: '统一 --dir/--json 解析、引擎延迟初始化与错误格式化，消除 55 个命令文件重复代码', architecturalImpact: 'medium', whenToUse: '大型 CLI 子命令重构', tradeoff: '避免过度抽象掩盖命令特有参数类型' },
      { term: 'Graceful Exit & Diagnostic Code', plainExplanation: '门禁阻断返回非零退出码并附带结构化原因，方便脚本与 CI 直接判别', architecturalImpact: 'medium', whenToUse: 'define / gate / verify / rules audit', tradeoff: 'JSON 模式下错误应稳定输出到 stdout 或 stderr' },
      { term: 'Interactive Single-Step Prompting', plainExplanation: '交互引导每次只抛 1 个选择题并附默认推荐，不一次性丢出 8 题问卷', architecturalImpact: 'medium', whenToUse: '需求对齐与初始化向导', tradeoff: 'CI 无头环境需支持参数直传跳过交互' },
      { term: 'Dependency Hygiene (prod vs devDependencies)', plainExplanation: '把前端构建器与测试框架移出 dependencies，大幅缩小用户全局安装体积', architecturalImpact: 'medium', whenToUse: 'NPM CLI 包发布前检查', tradeoff: '确保运行时只依赖 dependencies 中声明的包' },
      { term: 'Deprecation Shim Compatibility', plainExplanation: '核心引擎收敛时保留薄兼容导出壳，确保外部调用方零破坏平滑迁移', architecturalImpact: 'low', whenToUse: 'Tier 3 遗留引擎退役阶段', tradeoff: '在下一大版本再彻底移除 shim' },
    ],
  },
  'ai-workflow': {
    keywords: ['prompt', 'pstack', 'grill', 'bro', 'arena', 'cortex', 'instinct', 'rule', 'token', '提示词', '模板', '采访', '总结', '规则', '进化'],
    terms: [
      { term: 'Goal Restatement + Single-Question Grill', plainExplanation: '动手前先用 3 句人话复述目标/矛盾/非目标，再一次 1 题附默认答案澄清歧义', architecturalImpact: 'high', whenToUse: '需求有歧义或跨度较大时', tradeoff: '比直接开工多花 30 秒，但大幅减少返工' },
      { term: 'Correction Pyramid (Hard Gates > Prose Rules)', plainExplanation: '纠错倒金字塔：架构约束 → 类型/Lint/测试 → 实证检查 → 精简规则 → 人工看代码', architecturalImpact: 'high', whenToUse: '治理规则膨胀或同一错误反复发生时', tradeoff: '需定期审计并删掉已被工具覆盖的文字规则' },
      { term: 'Resident Token Floor Budget (<= 1,500 tokens)', plainExplanation: '把常驻上下文压到极简索引，领域规范与长技能全部按需触发加载', architecturalImpact: 'high', whenToUse: 'AGENTS.md / CLAUDE.md / 规则集超标时', tradeoff: '按需索引文件名和触发词必须清晰' },
      { term: 'Cross-Session Executive Brief (/bro)', plainExplanation: '把多窗口 AI 黑话与日志压缩为 30 秒一眼拍板的 A/B 决策卡', architecturalImpact: 'high', whenToUse: '同时推进多个 Agent 或长任务恢复上下文', tradeoff: '摘要必须回链到真实文件/命令证据' },
      { term: 'Empirical Arena Comparison (/arena)', plainExplanation: '关键选型不靠空口辩论，在隔离 worktree 并行跑 2-3 个原型拿实测指标决胜', architecturalImpact: 'medium', whenToUse: '重大 UI 方案或算法数据结构选型', tradeoff: '消耗 2-3x 算力，仅用于高杠杆决策' },
      { term: 'Reflexion-to-Shield Promotion Loop', plainExplanation: '失败教训经复盘提取高置信本能后，验证零误报自动晋升为硬门禁钩子', architecturalImpact: 'high', whenToUse: '重复踩坑或高频拦截场景', tradeoff: '晋升前必须过 Shadow Replay 误杀检测' },
      { term: 'Goal-Driven Depth (/sharpen)', plainExplanation: '反对“最小补丁”和“摊大饼”，把算力集中在唯一核心瓶颈做深做透', architecturalImpact: 'medium', whenToUse: '局部修补无效或产品体验平庸时', tradeoff: '要求主动延后低价值边缘需求' },
      { term: 'Unified Declarative PromptCatalog', plainExplanation: '用单一事实源管理所有提示词合约并自动注入仓库技术栈与验证命令', architecturalImpact: 'medium', whenToUse: '多套模板互盖或与真实项目脱节时', tradeoff: '模板占位符需保持向后兼容' },
    ],
  },
}

export function detectReframeDomain(rawPrompt: string): ReframeDomain {
  const lower = rawPrompt.toLowerCase()
  let bestDomain: ReframeDomain = 'ai-workflow'
  let bestHits = 0

  for (const [domain, entry] of Object.entries(DOMAIN_DICTIONARIES) as Array<[ReframeDomain, { keywords: string[] }]>) {
    let hits = 0
    for (const kw of entry.keywords) {
      if (lower.includes(kw.toLowerCase())) hits += 1
    }
    if (hits > bestHits) {
      bestHits = hits
      bestDomain = domain
    }
  }
  return bestDomain
}

export function reframePrompt(input: DomainReframeInput): DomainReframeResult {
  const rawPrompt = input.rawPrompt.trim()
  if (!rawPrompt) throw new Error('rawPrompt is required for /reframe')

  const language: 'zh' | 'en' = input.language === 'zh' || input.language === 'en'
    ? input.language
    : (/[\u3400-\u9fff]/u.test(rawPrompt) ? 'zh' : 'en')

  const detectedDomain = input.domain ?? detectReframeDomain(rawPrompt)
  const dict = DOMAIN_DICTIONARIES[detectedDomain]
  const impactRank = { high: 0, medium: 1, low: 2 } as const
  const terms = [...dict.terms].sort((a, b) => impactRank[a.architecturalImpact] - impactRank[b.architecturalImpact])

  const selectedSet = new Set((input.selectedTerms ?? []).map(t => t.toLowerCase()))
  const chosenTerms = selectedSet.size > 0
    ? terms.filter(t => selectedSet.has(t.term.toLowerCase()))
    : terms.filter(t => t.architecturalImpact === 'high').slice(0, 4)

  const anchorLines = chosenTerms.map(t => `- **${t.term}**: ${t.plainExplanation}`)

  const reframedPrompt = language === 'zh'
    ? [
        `## 领域升维规格 (${detectedDomain})`,
        `- 原始意图: ${rawPrompt}`,
        '- 关键架构原语:',
        ...anchorLines,
        '- 交付原则: 基于上述专业原语从根因设计并给出可复现验证证据。',
      ].join('\n')
    : [
        `## Reframed Domain Spec (${detectedDomain})`,
        `- Original intent: ${rawPrompt}`,
        '- Key architectural primitives:',
        ...anchorLines,
        '- Delivery principle: solve from root cause using these primitives and attach empirical verification.',
      ].join('\n')

  return {
    originalPrompt: rawPrompt,
    detectedDomain,
    language,
    terms,
    reframedPrompt,
  }
}
