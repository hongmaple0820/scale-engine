import { runPublishingGate } from '../../../../src/shared/writingLintAndGate.js'
import type { EditorialPlatformId } from '../types'

function escHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/** 去除常见 AI 套话与废话开场，返回改写后正文与命中替换次数。 */
export function deAiRewriteText(raw: string): { text: string; changes: number } {
  let out = raw
  let changes = 0
  const rules: ReadonlyArray<[RegExp, string]> = [
    [/^(?:废话不多说|话不多说|言归正传|今天我们来聊聊)[，,。！!：:\s]*/gm, ''],
    [/总而言之[，,]/g, '说白了，'],
    [/综上所述[，,]/g, '把结论放前面：'],
    [/毫无疑问[，,]?/g, ''],
    [/值得注意的是[，,]/g, '关键在于，'],
    [/不可否认的是[，,]/g, '实际运行中，'],
    [/与此同时[，,]/g, '另外，'],
    [/具有里程碑意义/g, '带来了明显变化'],
    [/赋能/g, '帮助'],
    [/抓手/g, '切入点'],
    [/闭环生态/g, '完整流程'],
    [/不仅如此[，,]/g, '更关键的是，'],
    [/显而易见[，,]?/g, ''],
    [/综上所述/g, '总结一下'],
  ]
  for (const [re, rep] of rules) {
    const before = out
    out = out.replace(re, rep)
    if (out !== before) changes += 1
  }
  out = out.replace(/\n{3,}/g, '\n\n').trim()
  return { text: out, changes }
}

/** 从正文实事求是提炼 3 组候选标题与 1 条精炼摘要（严格控字节）。 */
export function suggestTitlesAndDigest(title: string, body: string): { titles: string[]; digest: string } {
  const cleanLines = body
    .replace(/^#+\s*/gm, '')
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(l => l.length >= 8 && !l.startsWith('```') && !l.startsWith('>'))
  const nums = body.match(/\d+(?:\.\d+)?(?:\s*(?:ms|s|%|倍|x|KB|MB|个|条|项|步|天))/gi)?.slice(0, 3) ?? []
  const core = (title.trim() && title.trim() !== '未命名草稿')
    ? title.trim().replace(/^#+\s*/, '')
    : (cleanLines[0]?.slice(0, 20) || '自动化工程实战复盘')

  const titles = [
    nums.length > 0 ? `${core}：实测 ${nums.slice(0, 2).join(' 到 ')} 的落地复盘` : `${core}：我踩过的坑与可复用解法`,
    `别再硬扛了：用 3 步把「${core.slice(0, 14)}」做成稳定闭环`,
    `${core.slice(0, 18)} 实战笔记：附完整检查清单`,
  ]

  const firstFact = cleanLines.find(l => l.length >= 16) ?? cleanLines[0] ?? core
  const secondFact = cleanLines[1] ?? ''
  const rawDigest = `${firstFact}${secondFact ? ` ${secondFact}` : ''}`.replace(/\s+/g, ' ').trim()
  const digest = rawDigest.slice(0, 48)
  return { titles, digest }
}

/** 补齐公众号底部四件套（留言 / 点赞在看 / 往期精选 / 关注）。 */
export function appendWechatEndingFourPieces(body: string): string {
  const { lint } = runPublishingGate({ title: 'draft', digest: '', body, platform: 'wechat', hasCover: true })
  const parts: string[] = []
  if (!lint.ending.talk) parts.push('你在实际落地中遇到过哪些卡点？欢迎在评论区留言交流。')
  if (!lint.ending.triple) parts.push('如果这篇实战复盘对你有帮助，欢迎点赞、在看支持一下。')
  if (!lint.ending.past) parts.push('往期精选：点击主页查看更多工程化与效率工具实战拆解。')
  if (!lint.ending.follow) parts.push('点击上方关注，不错过后续一线实战更新。')
  if (parts.length === 0) return body
  return `${body.trimEnd()}\n\n---\n\n${parts.join('\n')}\n`
}

/** 生成发给 Agent 的深度改稿指令（携带选中段落、当前质检红线与平台规范）。 */
export function buildEditorialAgentAssistPrompt(options: {
  platform: EditorialPlatformId
  platformLabel: string
  title: string
  digest: string
  selectedText?: string
  fullBody: string
  goal: 'de-ai' | 'polish' | 'expand' | 'full-review'
}): string {
  const gate = runPublishingGate({
    title: options.title,
    digest: options.digest,
    body: options.fullBody,
    platform: options.platform,
    hasCover: true,
  })
  const goalMap = {
    'de-ai': '彻底去除 AI 套话与模板腔，改为第一人称真实经历、具体数字与克制短句',
    polish: '优化句式节奏、增强开头钩子与段落转场，不编造任何未给出的事实',
    expand: '基于现有论点补充具体操作步骤、边界条件与对比表格',
    'full-review': '按 wewrite-review 规范做全篇质检并直接输出可直接发布的修订稿',
  } as const
  const issues = [
    ...gate.reds.map(r => `[红线] ${r.rule}: ${r.detail}`),
    ...gate.yellows.slice(0, 4).map(y => `[建议] ${y.detail}`),
  ]
  const excerpt = options.selectedText?.trim()
    ? `【待改写选中段落】\n${options.selectedText.trim()}`
    : `【当前全文节选】\n${options.fullBody.slice(0, 1400)}`

  return [
    `请使用 wewrite 写作与审稿技能，针对「${options.platformLabel}」平台协助打磨稿件。`,
    `- 标题：${options.title}`,
    options.digest ? `- 摘要：${options.digest}` : '',
    `- 本次目标：${goalMap[options.goal]}`,
    `- 当前体检分：${gate.score} 分（${gate.grade}）`,
    issues.length > 0 ? `- 必须优先修复的体检项：\n  ${issues.join('\n  ')}` : '- 当前无硬红线，重点提升可读性与克制感',
    '',
    excerpt,
    '',
    '输出要求：直接给出改写后的 Markdown 正文，不附加客套开场白，不编造虚假数据。',
  ].filter(Boolean).join('\n')
}

/** 为非公众号平台生成贴近真实端内观感的专属预览 HTML。 */
export function renderPlatformNativePreviewHtml(
  platform: Exclude<EditorialPlatformId, 'wechat'>,
  title: string,
  markdown: string,
): string {
  const plainLines = markdown
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean)
  const paragraphs = plainLines
    .filter(l => !l.startsWith('```'))
    .map(l => l.replace(/^#{1,4}\s+/, ''))

  if (platform === 'xiaohongshu') {
    const tags = Array.from(new Set((markdown.match(/#[\p{L}\p{N}_-]+/gu) ?? ['#干货分享', '#效率工具', '#实战复盘']))).slice(0, 6)
    const bodyHtml = paragraphs.slice(0, 10).map(p => `<p style="margin:0 0 10px;font-size:13.5px;line-height:1.72;color:#27272a;">${escHtml(p)}</p>`).join('')
    return `<div style="background:#fff;border:1px solid #f0e6e6;border-radius:14px;overflow:hidden;font-family:-apple-system,PingFang SC,sans-serif;">
      <div style="background:linear-gradient(135deg,#fff1f2 0%,#ffe4e6 100%);padding:20px 16px;border-bottom:1px solid #fecdd3;">
        <div style="font-size:11px;font-weight:700;color:#e11d48;letter-spacing:.08em;margin-bottom:6px;">小红书图文笔记预览 · 3:4 首图卡</div>
        <div style="font-size:18px;font-weight:750;line-height:1.35;color:#18181b;">${escHtml(title || '未命名笔记')}</div>
      </div>
      <div style="padding:14px 16px;">
        ${bodyHtml || '<p style="color:#71717a;font-size:13px;">正文为空</p>'}
        <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:12px;">
          ${tags.map(t => `<span style="font-size:12px;color:#2563eb;background:#eff6ff;padding:2px 8px;border-radius:999px;">${escHtml(t)}</span>`).join('')}
        </div>
      </div>
    </div>`
  }

  if (platform === 'x') {
    const chunks: string[] = []
    let buf = `${title}\n\n`
    for (const p of paragraphs) {
      if ((buf + p).length > 240 && buf.trim()) {
        chunks.push(buf.trim())
        buf = `${p}\n`
      } else {
        buf += `${p}\n\n`
      }
    }
    if (buf.trim()) chunks.push(buf.trim())
    const total = Math.max(1, chunks.length)
    return `<div style="display:flex;flex-direction:column;gap:10px;font-family:-apple-system,sans-serif;">
      ${chunks.slice(0, 8).map((c, idx) => `
        <div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;padding:12px 14px;">
          <div style="display:flex;justify-content:space-between;font-size:11px;color:#64748b;margin-bottom:6px;">
            <strong style="color:#0f172a;">Thread ${idx + 1}/${total}</strong>
            <span>${c.length}/280 字符</span>
          </div>
          <div style="font-size:13.5px;line-height:1.6;color:#0f172a;white-space:pre-wrap;">${escHtml(c)}</div>
        </div>
      `).join('')}
    </div>`
  }

  if (platform === 'zhihu') {
    const bodyHtml = paragraphs.map((p, i) => (
      i === 0
        ? `<blockquote style="margin:0 0 12px;padding:10px 12px;background:#f8fafc;border-left:3px solid #0066ff;color:#334155;font-size:13.5px;">${escHtml(p)}</blockquote>`
        : `<p style="margin:0 0 12px;font-size:14.5px;line-height:1.8;color:#121212;">${escHtml(p)}</p>`
    )).join('')
    return `<div style="background:#ffffff;padding:16px;border-radius:10px;border:1px solid #e5e7eb;font-family:-apple-system,PingFang SC,sans-serif;">
      <div style="font-size:11px;color:#0066ff;font-weight:650;margin-bottom:4px;">知乎专栏 / 深度回答版式</div>
      <h2 style="margin:0 0 12px;font-size:19px;font-weight:700;color:#121212;line-height:1.4;">${escHtml(title || '知乎专栏标题')}</h2>
      ${bodyHtml}
    </div>`
  }

  if (platform === 'juejin') {
    const bodyHtml = paragraphs.map(p => `<p style="margin:0 0 10px;font-size:14px;line-height:1.78;color:#252933;">${escHtml(p)}</p>`).join('')
    return `<div style="background:#ffffff;padding:16px;border-radius:10px;border:1px solid #e4e6eb;font-family:-apple-system,PingFang SC,sans-serif;">
      <div style="display:inline-block;font-size:11px;color:#1e80ff;background:#eaf2ff;padding:2px 8px;border-radius:4px;margin-bottom:8px;">掘金 / 技术社区版式</div>
      <h2 style="margin:0 0 14px;font-size:20px;font-weight:700;color:#252933;border-bottom:1px solid #e4e6eb;padding-bottom:10px;">${escHtml(title || '技术文章标题')}</h2>
      ${bodyHtml}
    </div>`
  }

  // video-script storyboard cues
  return `<div style="display:flex;flex-direction:column;gap:8px;font-family:-apple-system,PingFang SC,sans-serif;">
    <div style="font-size:12px;font-weight:700;color:#0f766e;">短视频口播分镜台本（按段自动估算语速）</div>
    ${paragraphs.slice(0, 8).map((p, idx) => {
      const sec = Math.max(3, Math.round(p.length / 4.2))
      return `<div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:8px;padding:10px 12px;">
        <div style="display:flex;justify-content:space-between;font-size:11px;color:#64748b;margin-bottom:4px;">
          <strong style="color:#0f172a;">镜号 #${idx + 1}</strong>
          <span>约 ${sec} 秒</span>
        </div>
        <div style="font-size:13px;line-height:1.65;color:#1e293b;">${escHtml(p)}</div>
      </div>`
    }).join('')}
  </div>`
}
