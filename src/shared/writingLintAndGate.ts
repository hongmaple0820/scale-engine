// SCALE Engine — Pure-TS 3-Layer De-AI Writing Lint, Platform-Aware Publishing Gate & Adaptation Builder
// Synthesized from ai-social-media's writing-lint.ts & gate.ts. Zero Node dependencies (runs in browser & server).

import type { EditorialPlatformId } from './editorialTypes.js'

export interface WritingLintHit {
  type: 'soul' | 'structure' | 'cliche' | 'punct' | 'rhythm' | 'sentence' | 'good'
  message: string
}

export interface RhythmBar {
  length: number
  kind: 'short' | 'mid' | 'long'
}

export interface EndingPieces {
  talk: boolean
  triple: boolean
  past: boolean
  follow: boolean
}

export interface WritingLintResult {
  score: number
  grade: string
  hits: WritingLintHit[]
  rhythm: RhythmBar[]
  ending: EndingPieces
  stats: {
    chars: number
    paragraphs: number
    exclam: number
    dashes: number
    questions: number
    longSentences: number
    readMin: number
    firstPerson: number
    digits: number
  }
}

export interface GateCheckItem {
  level: 'red' | 'yellow'
  rule: string
  detail: string
}

export interface PublishingGateReport {
  pass: boolean
  score: number
  grade: string
  reds: GateCheckItem[]
  yellows: GateCheckItem[]
  greens: string[]
  lint: WritingLintResult
  titleBytes: number
  digestBytes: number
  plainChars: number
  imageCount: number
  limits: PlatformLimits
  checkedAt: string
}

export interface PlatformLimits {
  titleMaxB: number
  digestMaxB: number
  digestRequired: boolean
  bodyMin: number
  bodyMax: number
  imageMax: number
  coverRequired: boolean
}

/** Single-hit trigger-to-rewrite AI cliché list (ported & refined from ai-social-media deai_lint BAN_1). */
const BAN_1: readonly string[] = [
  '我们先来看', '我们来看', '接下来我们', '下面我们', '让我们',
  '划重点', '敲黑板', '拆一拆', '盘一盘', '捋一捋',
  '标志着', '彰显了', '新时代', '里程碑', '翻开了', '见证了',
  '遮羞布', '揭开真面目', '戳穿真相',
  '作为 AI', '希望这能帮助', '希望这对',
  '直接封神', '绝绝子', 'yyds', '拉满', '王炸', '杀器', '格局打开', '降维打击',
  '废话不多说', '废话少说', '总有一款适合你', '一文读懂', '保姆级', '手把手',
  '无痛', '赶紧收藏', '建议收藏', '先码后看', '不看后悔', '干货满满', '满满干货', '纯干货',
  '你想知道的都在这里', '今天我们来聊聊', '今天给大家带来',
  '打开了新世界的大门', '焕然一新', '更上一层楼', '如虎添翼', '画龙点睛', '锦上添花',
  '毋庸置疑', '众所周知',
]

const LIMIT_GROUPS: ReadonlyArray<{ name: string; words: readonly string[]; limit: number }> = [
  { name: '二分对照(不是…而是…)', words: ['不是', '而是', '不再是'], limit: 4 },
  { name: '路标词', words: ['更重要的是', '事实上', '换句话说', '值得单独一提', '更关键的是'], limit: 2 },
  { name: '套话', words: ['值得注意的是', '不难发现', '综上所述', '总而言之'], limit: 1 },
  { name: '高频分析词', words: ['拆解', '梳理', '剖析', '赋能', '打造', '构建', '闭环'], limit: 4 },
  { name: '网感自夸', words: ['天花板', '直接命中', '一眼可见', '痛点', '宝藏', '拿捏'], limit: 2 },
]

const BAN_PATTERNS: ReadonlyArray<{ re: RegExp; label: string }> = [
  { re: /随着[^，。；\n]{2,12}的发展/g, label: '「随着…的发展」式开头' },
  { re: /进行(测试|分析|优化|配置|调整|研究|部署|升级|处理)/g, label: '「进行+动词」改直接动词' },
  { re: /的[^，。；\n]{0,4}的[^，。；\n]{0,4}的/g, label: '三个以上「的」层叠要断句' },
]

export function utf8ByteLength(text: string): number {
  let bytes = 0
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    if (code <= 0x7f) bytes += 1
    else if (code <= 0x7ff) bytes += 2
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4
      i += 1
    } else {
      bytes += 3
    }
  }
  return bytes
}

export function platformLimitsFor(platform: EditorialPlatformId): PlatformLimits {
  if (platform === 'wechat') {
    return { titleMaxB: 64, digestMaxB: 120, digestRequired: true, bodyMin: 200, bodyMax: 20000, imageMax: 10, coverRequired: true }
  }
  if (platform === 'xiaohongshu') {
    return { titleMaxB: 60, digestMaxB: 120, digestRequired: false, bodyMin: 40, bodyMax: 1500, imageMax: 18, coverRequired: false }
  }
  if (platform === 'x') {
    return { titleMaxB: 120, digestMaxB: 280, digestRequired: false, bodyMin: 20, bodyMax: 4000, imageMax: 4, coverRequired: false }
  }
  if (platform === 'video-script') {
    return { titleMaxB: 80, digestMaxB: 160, digestRequired: false, bodyMin: 40, bodyMax: 5000, imageMax: 20, coverRequired: false }
  }
  return { titleMaxB: 100, digestMaxB: 200, digestRequired: false, bodyMin: 80, bodyMax: 20000, imageMax: 30, coverRequired: false }
}

export function detectEndingPieces(body: string): EndingPieces {
  const tail = body.slice(-Math.max(1200, Math.floor(body.length * 0.25)))
  return {
    talk: /留言|评论|聊聊/.test(tail),
    triple: /点赞/.test(tail) && /在看/.test(tail),
    past: /往期/.test(tail),
    follow: /关注/.test(tail),
  }
}

function stripMarkdownToProse(body: string): string {
  return body
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s*\|[\s:|-]+\|\s*$/gm, ' ')
    .replace(/[*#>`~]/g, '')
}

function gradeFromScore(score: number): string {
  if (score >= 92) return 'S'
  if (score >= 82) return 'A'
  if (score >= 70) return 'B'
  if (score >= 55) return 'C'
  return 'D'
}

/** 3-layer De-AI writing lint: soul, structure/rhythm, and lexical clichés. */
export function lintWriting(text: string, platform: EditorialPlatformId = 'wechat'): WritingLintResult {
  const body = (text || '').trim()
  const ending = detectEndingPieces(body)
  const emptyStats = { chars: 0, paragraphs: 0, exclam: 0, dashes: 0, questions: 0, longSentences: 0, readMin: 0, firstPerson: 0, digits: 0 }
  if (!body) {
    return {
      score: 100,
      grade: '待写作',
      hits: [{ type: 'good', message: '输入正文后自动执行三层去 AI 味体检' }],
      rhythm: [],
      ending,
      stats: emptyStats,
    }
  }

  const prose = stripMarkdownToProse(body)
  const paragraphs = body.split(/\n\s*\n/).map(p => p.trim()).filter(Boolean)
  const chars = prose.replace(/\s/g, '').length
  const exclam = (prose.match(/[！!]/g) || []).length
  const dashes = (prose.match(/——/g) || []).length
  const questions = (prose.match(/[？?]/g) || []).length
  const firstPerson = (prose.match(/我/g) || []).length
  const digits = (prose.match(/\d+(\.\d+)?%?|[一二三四五六七八九十]+[天次个条块年月小时分秒]/g) || []).length
  const sentences = prose.split(/[。！？!?；;\n]+/).filter(s => s.trim().length > 0)
  const longSentences = sentences.filter(s => s.trim().length > 70).length
  const readMin = Math.max(1, Math.round(chars / 400))

  const rhythm: RhythmBar[] = paragraphs.slice(0, 28).map(p => {
    const len = stripMarkdownToProse(p).replace(/\s/g, '').length
    return { length: len, kind: len <= 45 ? 'short' : len <= 140 ? 'mid' : 'long' }
  })

  const hits: WritingLintHit[] = []
  let score = 100

  // Lexical layer: BAN_1 + Chinese patterns
  const found = new Map<string, number>()
  for (const w of BAN_1) {
    const n = body.split(w).length - 1
    if (n > 0) found.set(w, n)
  }
  for (const p of BAN_PATTERNS) {
    const m = body.match(p.re)
    if (m?.length) found.set(p.label, m.length)
  }
  if (found.size > 0) {
    const sample = [...found.entries()].slice(0, 6).map(([k, n]) => n > 1 ? `「${k}」×${n}` : `「${k}」`).join('、')
    hits.push({ type: 'cliche', message: `触发即改：${sample}` })
    score -= Math.min(35, found.size * 7)
  }

  for (const g of LIMIT_GROUPS) {
    const total = g.words.reduce((acc, w) => acc + (body.split(w).length - 1), 0)
    if (total > g.limit) {
      hits.push({ type: 'rhythm', message: `${g.name}出现 ${total} 次（建议 ≤ ${g.limit}）` })
      score -= 4
    }
  }

  // Soul layer
  if (chars >= 300 && firstPerson === 0 && platform !== 'video-script') {
    hits.push({ type: 'soul', message: '缺少第一人称「我」的在场感，容易读起来像说明书' })
    score -= 6
  }
  if (chars >= 300 && digits < 2) {
    hits.push({ type: 'soul', message: '一手细节/数字证据偏少（建议补充耗时、对比或实测数字）' })
    score -= 5
  }

  // Structure & punctuation
  if (longSentences > 2) {
    hits.push({ type: 'sentence', message: `发现 ${longSentences} 个超长句（>70 字），建议拆短提升手机端可读性` })
    score -= Math.min(10, longSentences * 2)
  }
  if (exclam > 4 && platform === 'wechat') {
    hits.push({ type: 'punct', message: `感叹号 ${exclam} 个偏多，克制情绪更有高级感` })
    score -= 3
  }
  if (dashes > 4) {
    hits.push({ type: 'punct', message: `破折号 ${dashes} 处偏密，建议改用句号或逗号` })
    score -= 3
  }

  if (hits.length === 0) {
    hits.push({ type: 'good', message: '文风自然克制，无典型 AI 套话命中' })
  }

  const finalScore = Math.max(0, Math.min(100, score))
  return {
    score: finalScore,
    grade: gradeFromScore(finalScore),
    hits,
    rhythm,
    ending,
    stats: { chars, paragraphs: paragraphs.length, exclam, dashes, questions, longSentences, readMin, firstPerson, digits },
  }
}

/** Platform-aware publishing gate returning hard reds, coaching yellows, and passed greens. */
export function runPublishingGate(input: {
  title: string
  digest: string
  body: string
  platform: EditorialPlatformId
  hasCover: boolean
}): PublishingGateReport {
  const limits = platformLimitsFor(input.platform)
  const lint = lintWriting(input.body, input.platform)
  const reds: GateCheckItem[] = []
  const yellows: GateCheckItem[] = []
  const greens: string[] = []

  const titleBytes = utf8ByteLength(input.title.trim())
  const digestBytes = utf8ByteLength(input.digest.trim())
  const plainChars = stripMarkdownToProse(input.body || '').replace(/\s+/g, '').length
  const imageCount = (input.body || '').match(/!\[[^\]]*\]\([^)]*\)/g)?.length ?? 0

  if (!input.title.trim()) {
    reds.push({ level: 'red', rule: '标题', detail: '标题不能为空' })
  } else if (titleBytes > limits.titleMaxB) {
    reds.push({ level: 'red', rule: `标题 ≤${limits.titleMaxB}B`, detail: `当前 ${titleBytes} 字节，超出上限` })
  } else {
    greens.push(`标题 ${titleBytes}/${limits.titleMaxB}B`)
  }

  if (!input.digest.trim()) {
    if (limits.digestRequired) {
      reds.push({ level: 'red', rule: '摘要', detail: '公众号摘要必填（建议 ≤120 字节）' })
    } else {
      greens.push('摘要可选')
    }
  } else if (digestBytes > limits.digestMaxB) {
    reds.push({ level: 'red', rule: `摘要 ≤${limits.digestMaxB}B`, detail: `当前 ${digestBytes} 字节，超出上限` })
  } else {
    greens.push(`摘要 ${digestBytes}/${limits.digestMaxB}B`)
  }

  if (plainChars < limits.bodyMin) {
    reds.push({ level: 'red', rule: `正文 ≥${limits.bodyMin} 字`, detail: `当前纯文字约 ${plainChars} 字` })
  } else if (plainChars > limits.bodyMax) {
    reds.push({ level: 'red', rule: `正文 ≤${limits.bodyMax} 字`, detail: `当前 ${plainChars} 字，超出平台上限` })
  } else {
    greens.push(`正文 ${plainChars} 字（符合 ${limits.bodyMin}–${limits.bodyMax}）`)
  }

  if (imageCount > limits.imageMax) {
    reds.push({ level: 'red', rule: `配图 ≤${limits.imageMax} 张`, detail: `当前 ${imageCount} 张` })
  } else {
    greens.push(`配图 ${imageCount}/${limits.imageMax} 张`)
  }

  if (!input.hasCover) {
    if (limits.coverRequired) {
      reds.push({ level: 'red', rule: '封面图', detail: '公众号草稿必须绑定封面图' })
    } else {
      yellows.push({ level: 'yellow', rule: '封面图', detail: '该平台不强制封面，但配封面打开率更高' })
    }
  } else {
    greens.push('封面图已就绪')
  }

  for (const h of lint.hits) {
    if (h.type === 'cliche') reds.push({ level: 'red', rule: '去 AI 触发词', detail: h.message })
    else if (h.type !== 'good') yellows.push({ level: 'yellow', rule: h.type, detail: h.message })
  }

  if (input.platform === 'wechat') {
    const missing = [
      !lint.ending.talk ? '留言互动' : '',
      !lint.ending.triple ? '点赞在看' : '',
      !lint.ending.past ? '往期精选' : '',
      !lint.ending.follow ? '关注引导' : '',
    ].filter(Boolean)
    if (missing.length > 0) {
      yellows.push({ level: 'yellow', rule: '底部四件套', detail: `建议补充：${missing.join(' / ')}` })
    } else {
      greens.push('底部四件套齐全')
    }
  }

  const score = Math.max(0, Math.min(100, lint.score - reds.length * 10 - yellows.length * 2))
  return {
    pass: reds.length === 0,
    score,
    grade: gradeFromScore(score),
    reds,
    yellows,
    greens,
    lint,
    titleBytes,
    digestBytes,
    plainChars,
    imageCount,
    limits,
    checkedAt: new Date().toISOString(),
  }
}

/** Deterministic instant multi-platform adaptation baseline (no LLM latency). */
export function buildPlatformAdaptation(input: {
  title: string
  markdown: string
  targetPlatform: EditorialPlatformId
  tags?: string[]
}): { adaptedText: string; lint: WritingLintResult } {
  const cleanTitle = input.title.trim() || '未命名内容'
  const blocks = stripMarkdownToProse(input.markdown)
    .split(/\n\s*\n/)
    .map(b => b.trim())
    .filter(Boolean)
  const tagLine = (input.tags && input.tags.length > 0 ? input.tags : ['AI工作流', '效率工具', '开发者'])
    .map(t => `#${t.replace(/^#/, '')}`)
    .join(' ')

  let adaptedText = ''
  if (input.targetPlatform === 'xiaohongshu') {
    const cards = blocks.slice(0, 6).map((b, i) => `【图 ${i + 1}】${b.slice(0, 140)}`)
    adaptedText = `${cleanTitle}\n\n${cards.join('\n\n')}\n\n你怎么看？评论区聊聊你的做法。\n\n${tagLine}`
  } else if (input.targetPlatform === 'x') {
    const tweets = blocks.slice(0, 5).map((b, i) => `${i + 1}/${Math.min(5, blocks.length)} ${b.slice(0, 220)}`)
    adaptedText = [cleanTitle, ...tweets].join('\n\n---\n\n')
  } else if (input.targetPlatform === 'video-script') {
    const hook = blocks[0]?.slice(0, 90) ?? cleanTitle
    const body = blocks.slice(1, 5).map((b, i) => `[镜头 ${i + 2} · 5s]\n画面：演示对应步骤或关键对比\n口播：${b.slice(0, 110)}`).join('\n\n')
    adaptedText = `# ${cleanTitle}（口播分镜脚本）\n\n[镜头 1 · 3s · 钩子]\n画面：核心结果特写\n口播：${hook}\n\n${body}\n\n[镜头 结尾 · 3s]\n画面：总结定格 + 引导互动\n口播：觉得有用点个赞，评论区告诉我你想看哪一步。`
  } else if (input.targetPlatform === 'wechat') {
    adaptedText = `${input.markdown.trim()}\n\n---\n\n> 如果这篇实测对你有帮助，欢迎**点赞、在看、关注**。你平时卡在哪一步？**留言**聊聊，我挑高频问题接着拆。\n>\n> **往期精选**：打开主页查看更多 AI 工程与自动化实战笔记。`
  } else {
    adaptedText = `# ${cleanTitle}\n\n${input.markdown.trim()}\n\n---\n标签：${tagLine}`
  }

  return { adaptedText, lint: lintWriting(adaptedText, input.targetPlatform) }
}
