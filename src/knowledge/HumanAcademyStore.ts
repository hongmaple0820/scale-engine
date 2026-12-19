// SCALE Engine — Human+AI Co-Learning Academy Store (SM-2 Spaced Repetition + Feynman Coach + Roadmap)
// 持久化至 ~/.scale/academy.json，并自动纳入 CloudSync 多端云同步。

import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import type {
  AcademyCoachPromptResult,
  AcademyDomainTag,
  AcademyLearningPath,
  AcademyMilestone,
  AcademyReviewRating,
  AcademySnapshot,
  AcademyStudyCard,
  MilestoneStatus,
} from '../shared/academyTypes.js'

interface StoredAcademyFile {
  schemaVersion: 1
  updatedAt: string
  streakDays: number
  lastStudyDay?: string
  reviewedTodayDay?: string
  reviewedTodayCount: number
  paths: AcademyLearningPath[]
  cards: AcademyStudyCard[]
}

export interface AcademyStarterTemplate {
  id: string
  title: string
  domain: AcademyDomainTag
  level: 'beginner' | 'intermediate' | 'advanced'
  summary: string
  milestones: Array<{ title: string; goal: string; practiceTask: string }>
  starterCards: Array<{ title: string; question: string; answer: string; tags: string[] }>
}

export const ACADEMY_STARTER_TEMPLATES: readonly AcademyStarterTemplate[] = [
  {
    id: 'tpl-ai-agent',
    title: 'AI Agent 工程化与 MCP 实战',
    domain: 'ai-engineering',
    level: 'intermediate',
    summary: '从工具协议、上下文预算控制、记忆闭环到端到端评测门禁的完整工程路径。',
    milestones: [
      { title: '1. MCP 工具契约与上下文预算', goal: '掌握 Tool Schema 精简与按需加载，避免常驻 Token 膨胀', practiceTask: '审计当前项目 MCP 工具描述字节数并压降 30%' },
      { title: '2. 状态机与副作用门禁', goal: '区分只读探测与高危外发操作，默认 dry-run + 人工确认', practiceTask: '为一条外发接口补齐 dryRun 与幂等键测试' },
      { title: '3. 记忆沉淀与反馈闭环', goal: '建立失败教训提取 → 规则候选 → 影子试跑 → 准入机制', practiceTask: '将最近一次线上/构建故障沉淀为 1 条自动门禁' },
    ],
    starterCards: [
      {
        title: '为什么 Agent 必须严控静态上下文预算？',
        question: '当系统提示词与常驻规则超过 15KB 时，会引发哪三个连锁工程问题？',
        answer: '① 首字延迟（TTFT）与单轮费用线性上升；② 注意力被冗余规则稀释，关键红线遗忘率上升（Lost in the Middle）；③ 长会话更早触发压缩截断，丢失当前任务核心代码上下文。解法：核心宪法 ≤5KB + 领域规则按需延迟加载。',
        tags: ['context-diet', 'agent'],
      },
      {
        title: '副作用门禁与幂等设计',
        question: '为什么 Agent 调用外部 API（发消息/删文件/推草稿）不能直接执行，需要哪两层防线？',
        answer: '① 默认 dryRun=true 先输出结构化预演结果供确认；② 真实执行时携带单周期 Idempotency-Key 与客户端 inFlight 锁，防止网络重试或连点导致重复发布/重复扣费。',
        tags: ['safety', 'idempotency'],
      },
    ],
  },
  {
    id: 'tpl-system-arch',
    title: '高性能系统架构与可靠性工程',
    domain: 'architecture',
    level: 'intermediate',
    summary: '掌握冷启动诊断、多级缓存、原子落盘、并发锁与三方无冲突合并。',
    milestones: [
      { title: '1. 性能剖析与瓶颈定位', goal: '用真实毫秒打点区分 CPU 阻塞、同步子进程与大载荷序列化', practiceTask: '对最慢接口做冷/热/304 三态基准对比' },
      { title: '2. 原子写入与并发互斥', goal: '使用 tmp + rename 原子替换与排他锁防止多进程文件损坏', practiceTask: '为持久化存储补齐并发写互斥单元测试' },
      { title: '3. 端到端加密与多端同步', goal: '理解 scrypt + AES-256-GCM 与 Base-Ancestor 三方合并边界', practiceTask: '画出两台设备离线并发修改同一配置的合并状态图' },
    ],
    starterCards: [
      {
        title: '为什么落盘配置文件必须用「写临时文件 + rename」？',
        question: '直接 writeFileSync 覆盖关键 JSON 配置文件在崩溃或并发时会发生什么？',
        answer: '直接截断写入在进程被杀或断电时会留下半截 JSON 导致配置彻底损坏。同目录写入 `.tmp` 后 `renameSync` 在 POSIX/现代文件系统上具备原子替换语义，读方要么读到旧完整版，要么读到新完整版。',
        tags: ['reliability', 'storage'],
      },
    ],
  },
  {
    id: 'tpl-product-craft',
    title: '克制高端界面与多端交互审美',
    domain: 'frontend-craft',
    level: 'beginner',
    summary: '摆脱廉价 AI 模板味，建立信息层级、触控人体工学与移动端原生交互直觉。',
    milestones: [
      { title: '1. 信息密度与视觉降噪', goal: '用排版层级与留白替代满屏彩色胶囊、表情符号与冗余小字', practiceTask: '把一个高频页面的单卡标签压到 ≤2 个并对比可读性' },
      { title: '2. 移动端 390px 原生体验', goal: '单行 52px 顶栏、底部拇指导航、安全区与 ≥36px 触控热区', practiceTask: '在 390×844 暗/亮双主题下实测全站零溢出与单手可达性' },
    ],
    starterCards: [
      {
        title: '去 AI 模板味的 4 个核心视觉抓手',
        question: '哪些视觉特征会让用户一眼觉得界面充满“廉价 AI 生成味”？如何替换？',
        answer: '典型特征：① 滥用蓝紫霓虹渐变与发光阴影；② 满屏 Emoji 图标与灰色解释小字；③ 每行堆 5–8 个彩色 Pill；④ 移动端把桌面顶栏强行换行挤成三层。替换方案：克制双主题纸面/炭灰底色、单一品牌强调色、单卡 ≤3 态标签、线性矢量图标与原生移动端抽屉+底栏。',
        tags: ['design-system', 'mobile-ux'],
      },
    ],
  },
]

function resolveHome(homeDir?: string): string {
  return resolve(homeDir?.trim() || process.env.SCALE_HOME?.trim() || homedir())
}

export function academyStorePath(homeDir?: string): string {
  return join(resolveHome(homeDir), '.scale', 'academy.json')
}

function todayKey(now = new Date()): string {
  return now.toISOString().slice(0, 10)
}

function readAcademyFile(homeDir?: string): StoredAcademyFile {
  const fp = academyStorePath(homeDir)
  if (!existsSync(fp)) {
    return { schemaVersion: 1, updatedAt: '', streakDays: 0, reviewedTodayCount: 0, paths: [], cards: [] }
  }
  try {
    const parsed = JSON.parse(readFileSync(fp, 'utf-8')) as Partial<StoredAcademyFile>
    return {
      schemaVersion: 1,
      updatedAt: parsed.updatedAt ?? '',
      streakDays: typeof parsed.streakDays === 'number' ? parsed.streakDays : 0,
      lastStudyDay: parsed.lastStudyDay,
      reviewedTodayDay: parsed.reviewedTodayDay,
      reviewedTodayCount: typeof parsed.reviewedTodayCount === 'number' ? parsed.reviewedTodayCount : 0,
      paths: Array.isArray(parsed.paths) ? parsed.paths : [],
      cards: Array.isArray(parsed.cards) ? parsed.cards : [],
    }
  } catch {
    return { schemaVersion: 1, updatedAt: '', streakDays: 0, reviewedTodayCount: 0, paths: [], cards: [] }
  }
}

function writeAcademyFile(homeDir: string | undefined, data: StoredAcademyFile): void {
  const fp = academyStorePath(homeDir)
  mkdirSync(dirname(fp), { recursive: true })
  const tmp = `${fp}.${randomUUID().slice(0, 6)}.tmp`
  writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf-8')
  renameSync(tmp, fp)
}

/** 标准 SM-2 间隔重复算法（映射到 1=忘记 2=困难 3=良好 4=精通 4 档打分）。 */
export function computeSm2Schedule(
  prev: { easeFactor: number; intervalDays: number; repetitions: number; masteryScore: number },
  rating: AcademyReviewRating,
  nowMs = Date.now(),
): { easeFactor: number; intervalDays: number; repetitions: number; dueAt: string; masteryScore: number } {
  const q = rating === 1 ? 1 : rating === 2 ? 3 : rating === 3 ? 4 : 5
  let ef = prev.easeFactor + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02))
  ef = Math.max(1.3, Number(ef.toFixed(2)))

  let repetitions: number
  let intervalDays: number
  let masteryScore: number

  if (rating === 1) {
    repetitions = 0
    intervalDays = 1
    masteryScore = Math.max(10, prev.masteryScore - 25)
  } else {
    repetitions = prev.repetitions + 1
    if (repetitions === 1) intervalDays = rating === 4 ? 3 : 1
    else if (repetitions === 2) intervalDays = rating === 2 ? 3 : rating === 4 ? 7 : 5
    else {
      const mult = rating === 2 ? 0.8 : rating === 4 ? 1.3 : 1.0
      intervalDays = Math.max(2, Math.round(prev.intervalDays * ef * mult))
    }
    const delta = rating === 2 ? 8 : rating === 3 ? 16 : 24
    masteryScore = Math.min(100, prev.masteryScore + delta)
  }

  const dueAt = new Date(nowMs + intervalDays * 86_400_000).toISOString()
  return { easeFactor: ef, intervalDays, repetitions, dueAt, masteryScore }
}

/** 读取学习与认知成长台完整快照。 */
export function getAcademySnapshot(homeDir?: string, nowMs = Date.now()): AcademySnapshot {
  const file = readAcademyFile(homeDir)
  const today = todayKey(new Date(nowMs))
  const reviewedToday = file.reviewedTodayDay === today ? file.reviewedTodayCount : 0
  const dueCount = file.cards.filter(c => Date.parse(c.dueAt) <= nowMs).length
  const masteredCount = file.cards.filter(c => c.masteryScore >= 80).length
  const avgMastery = file.cards.length > 0
    ? Math.round(file.cards.reduce((sum, c) => sum + c.masteryScore, 0) / file.cards.length)
    : 0

  return {
    storePath: academyStorePath(homeDir),
    paths: file.paths,
    cards: file.cards,
    dueCount,
    masteredCount,
    reviewedToday,
    streakDays: file.streakDays,
    avgMastery,
  }
}

/** 从内置模板一键创建学习路线及配套主动回忆闪卡。 */
export function seedAcademyTemplate(templateId: string, homeDir?: string): AcademyLearningPath {
  const tpl = ACADEMY_STARTER_TEMPLATES.find(t => t.id === templateId)
  if (!tpl) throw new Error(`未找到学习模板: ${templateId}`)
  const file = readAcademyFile(homeDir)
  const now = new Date().toISOString()
  const pathId = `path_${randomUUID().slice(0, 8)}`
  const milestones: AcademyMilestone[] = tpl.milestones.map((m, idx) => ({
    id: `ms_${pathId}_${idx + 1}`,
    title: m.title,
    goal: m.goal,
    practiceTask: m.practiceTask,
    status: idx === 0 ? 'learning' : 'todo',
    updatedAt: now,
  }))
  const newPath: AcademyLearningPath = {
    id: pathId,
    title: tpl.title,
    domain: tpl.domain,
    level: tpl.level,
    summary: tpl.summary,
    milestones,
    createdAt: now,
    updatedAt: now,
  }
  const newCards: AcademyStudyCard[] = tpl.starterCards.map(sc => ({
    id: `card_${randomUUID().slice(0, 8)}`,
    pathId,
    domain: tpl.domain,
    title: sc.title,
    question: sc.question,
    answer: sc.answer,
    tags: sc.tags,
    easeFactor: 2.5,
    intervalDays: 0,
    repetitions: 0,
    dueAt: now,
    masteryScore: 20,
    createdAt: now,
    updatedAt: now,
  }))

  file.paths = [newPath, ...file.paths]
  file.cards = [...newCards, ...file.cards]
  file.updatedAt = now
  writeAcademyFile(homeDir, file)
  return newPath
}

/** 新建或更新自定义学习路线。 */
export function saveAcademyPath(
  input: {
    id?: string
    title: string
    domain: AcademyDomainTag
    level?: 'beginner' | 'intermediate' | 'advanced'
    summary?: string
    milestones?: Array<{ id?: string; title: string; goal?: string; practiceTask?: string; status?: MilestoneStatus; note?: string }>
  },
  homeDir?: string,
): AcademyLearningPath {
  const title = input.title?.trim()
  if (!title) throw new Error('学习路线标题不能为空')
  const file = readAcademyFile(homeDir)
  const now = new Date().toISOString()
  const id = input.id?.trim() || `path_${randomUUID().slice(0, 8)}`
  const existing = file.paths.find(p => p.id === id)
  const defaultMilestones: Array<{ id?: string; title: string; goal?: string; practiceTask?: string; status?: MilestoneStatus; note?: string }> = [
    { id: `ms_${id}_1`, title: '1. 核心概念与边界理解', goal: '建立清晰心智模型与术语边界', status: 'learning' },
    { id: `ms_${id}_2`, title: '2. 源码/原理拆解与实战练习', goal: '亲手跑通一个最小可验证闭环', status: 'todo' },
    { id: `ms_${id}_3`, title: '3. 费曼复述与复盘输出', goal: '用自己的话讲清权衡并沉淀为长期资产', status: 'todo' },
  ]
  const rawMilestones = input.milestones ?? existing?.milestones ?? defaultMilestones
  const milestones: AcademyMilestone[] = rawMilestones.map((m, idx) => ({
    id: m.id?.trim() || `ms_${id}_${idx + 1}`,
    title: m.title.trim(),
    goal: m.goal?.trim() ?? '',
    ...(m.practiceTask?.trim() ? { practiceTask: m.practiceTask.trim() } : {}),
    ...(m.note?.trim() ? { note: m.note.trim() } : {}),
    status: m.status ?? 'todo',
    updatedAt: now,
  }))

  const next: AcademyLearningPath = {
    id,
    title,
    domain: input.domain,
    level: input.level ?? existing?.level ?? 'intermediate',
    summary: input.summary?.trim() ?? existing?.summary ?? '',
    milestones,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  }
  file.paths = existing ? file.paths.map(p => (p.id === id ? next : p)) : [next, ...file.paths]
  file.updatedAt = now
  writeAcademyFile(homeDir, file)
  return next
}

/** 更新单个学习里程碑的状态或学习笔记。 */
export function updateAcademyMilestone(
  pathId: string,
  milestoneId: string,
  patch: { status?: MilestoneStatus; note?: string },
  homeDir?: string,
): AcademyLearningPath {
  const file = readAcademyFile(homeDir)
  const target = file.paths.find(p => p.id === pathId)
  if (!target) throw new Error(`未找到学习路线: ${pathId}`)
  const now = new Date().toISOString()
  target.milestones = target.milestones.map(m =>
    m.id === milestoneId
      ? {
          ...m,
          ...(patch.status ? { status: patch.status } : {}),
          ...(patch.note !== undefined ? { note: patch.note } : {}),
          updatedAt: now,
        }
      : m,
  )
  target.updatedAt = now
  file.updatedAt = now
  writeAcademyFile(homeDir, file)
  return target
}

export function deleteAcademyPath(pathId: string, homeDir?: string): { removed: boolean } {
  const file = readAcademyFile(homeDir)
  const before = file.paths.length
  file.paths = file.paths.filter(p => p.id !== pathId)
  if (file.paths.length === before) return { removed: false }
  file.updatedAt = new Date().toISOString()
  writeAcademyFile(homeDir, file)
  return { removed: true }
}

/** 新建或更新主动回忆知识卡（含费曼学习笔记）。 */
export function saveAcademyCard(
  input: {
    id?: string
    pathId?: string
    domain: AcademyDomainTag
    title: string
    question: string
    answer: string
    feynmanNote?: string
    sourceRef?: string
    tags?: string[]
  },
  homeDir?: string,
): AcademyStudyCard {
  const title = input.title?.trim()
  const question = input.question?.trim()
  const answer = input.answer?.trim()
  if (!title || !question || !answer) throw new Error('知识卡标题、回忆问题与核心解析均为必填')
  const file = readAcademyFile(homeDir)
  const now = new Date().toISOString()
  const id = input.id?.trim() || `card_${randomUUID().slice(0, 8)}`
  const existing = file.cards.find(c => c.id === id)
  const next: AcademyStudyCard = {
    id,
    ...(input.pathId?.trim() || existing?.pathId ? { pathId: input.pathId?.trim() || existing?.pathId } : {}),
    domain: input.domain,
    title,
    question,
    answer,
    ...(input.feynmanNote !== undefined ? { feynmanNote: input.feynmanNote } : existing?.feynmanNote ? { feynmanNote: existing.feynmanNote } : {}),
    ...(input.sourceRef?.trim() || existing?.sourceRef ? { sourceRef: input.sourceRef?.trim() || existing?.sourceRef } : {}),
    tags: [...new Set((input.tags ?? existing?.tags ?? []).map(t => t.trim()).filter(Boolean))].slice(0, 8),
    easeFactor: existing?.easeFactor ?? 2.5,
    intervalDays: existing?.intervalDays ?? 0,
    repetitions: existing?.repetitions ?? 0,
    dueAt: existing?.dueAt ?? now,
    ...(existing?.lastReviewedAt ? { lastReviewedAt: existing.lastReviewedAt } : {}),
    masteryScore: existing?.masteryScore ?? 20,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  }
  file.cards = existing ? file.cards.map(c => (c.id === id ? next : c)) : [next, ...file.cards]
  file.updatedAt = now
  writeAcademyFile(homeDir, file)
  return next
}

/** 提交一次主动回忆复习打分，自动按 SM-2 更新下次复习日期与连续学习天数。 */
export function reviewAcademyCard(
  cardId: string,
  rating: AcademyReviewRating,
  options: { feynmanNote?: string; homeDir?: string; nowMs?: number } = {},
): AcademyStudyCard {
  const file = readAcademyFile(options.homeDir)
  const idx = file.cards.findIndex(c => c.id === cardId)
  if (idx < 0) throw new Error(`未找到知识卡: ${cardId}`)
  const nowMs = options.nowMs ?? Date.now()
  const nowIso = new Date(nowMs).toISOString()
  const card = file.cards[idx]!
  const nextSched = computeSm2Schedule(card, rating, nowMs)
  const updated: AcademyStudyCard = {
    ...card,
    ...nextSched,
    ...(options.feynmanNote !== undefined ? { feynmanNote: options.feynmanNote } : {}),
    lastReviewedAt: nowIso,
    updatedAt: nowIso,
  }
  file.cards[idx] = updated

  const today = todayKey(new Date(nowMs))
  const yesterday = todayKey(new Date(nowMs - 86_400_000))
  if (file.lastStudyDay !== today) {
    file.streakDays = file.lastStudyDay === yesterday ? file.streakDays + 1 : 1
    file.lastStudyDay = today
  }
  file.reviewedTodayCount = file.reviewedTodayDay === today ? file.reviewedTodayCount + 1 : 1
  file.reviewedTodayDay = today
  file.updatedAt = nowIso

  writeAcademyFile(options.homeDir, file)
  return updated
}

export function deleteAcademyCard(cardId: string, homeDir?: string): { removed: boolean } {
  const file = readAcademyFile(homeDir)
  const before = file.cards.length
  file.cards = file.cards.filter(c => c.id !== cardId)
  if (file.cards.length === before) return { removed: false }
  file.updatedAt = new Date().toISOString()
  writeAcademyFile(homeDir, file)
  return { removed: true }
}

/** 构建 AI 引导人类学习的提示词（费曼苏格拉底追问 / 权威资料调研 / 动手实战出题）。 */
export function buildAcademyCoachPrompt(options: {
  mode: 'feynman' | 'research' | 'practice'
  topic: string
  question?: string
  answer?: string
  feynmanNote?: string
  level?: string
}): AcademyCoachPromptResult {
  const topic = options.topic.trim()
  if (!topic) throw new Error('学习主题不能为空')

  if (options.mode === 'feynman') {
    const prompt = [
      `请你担任我的「费曼学习法 & 苏格拉底导师」，评估我对「${topic}」的理解深度。`,
      options.question ? `- 核心问题：${options.question}` : '',
      options.answer ? `- 参考标准要点：${options.answer}` : '',
      `- 我用自己的话复述的理解：\n${options.feynmanNote?.trim() || '（我尚未写复述，请先用通俗类比引导我思考第一个关键问题）'}`,
      '',
      '引导规则（严禁直接灌输长篇大论）：',
      '1. 先指出我复述中准确的部分，再精准点出 1–2 个隐含误区或遗漏的边界条件；',
      '2. 抛出 2 个尖锐的苏格拉底式追问，逼迫我自己在实践中推导答案；',
      '3. 最后给出 1 个 15 分钟内能亲手验证的最小实验任务。',
    ].filter(Boolean).join('\n')
    return { mode: 'feynman', title: `费曼苏格拉底追问 · ${topic}`, prompt }
  }

  if (options.mode === 'practice') {
    const prompt = [
      `请围绕「${topic}」（当前水平：${options.level ?? '中级工程师'}）为我设计一场「刻意练习实战演练」。`,
      '请按以下结构输出：',
      '1. 一个贴近真实生产环境的故障或架构设计场景（不直接给标准答案）；',
      '2. 3 个渐进式排查/决策问题，让我逐题作答；',
      '3. 等我回复后再做评分、源码级拆解，并帮我提炼 2 张主动回忆复习卡（问题 + 核心边界）。',
    ].join('\n')
    return { mode: 'practice', title: `刻意练习实战 · ${topic}`, prompt }
  }

  const prompt = [
    `请帮我系统调研「${topic}」（目标水平：${options.level ?? '资深实践者'}），作为我的学习研究助手。`,
    '调研与输出要求：',
    '1. 优先检索官方文档、经典论文、高星开源仓库实现与一线工程复盘，标注来源与年份；',
    '2. 拆解成 4 个阶段的学习路线（概念边界 → 底层原理 → 动手实战 → 架构权衡）；',
    '3. 提炼 5 张高质量主动回忆闪卡（每张包含：尖锐问题 + 简洁本质解析 + 常见反例/误区），方便我直接导入 SCALE 认知成长台按 SM-2 曲线复习。',
  ].join('\n')
  return { mode: 'research', title: `AI 深度调研与知识提炼 · ${topic}`, prompt }
}
