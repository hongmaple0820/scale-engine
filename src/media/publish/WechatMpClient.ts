// SCALE Engine — WeChat Official Account Inline Formatter & Draft Box Publisher
// 提供微信公众号 4 套内联样式排版器与 `draft/add` 草稿箱推送客户端（默认 dry-run 门禁，支持封面上传）。

import { existsSync, readFileSync, statSync } from 'node:fs'
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { isAssetRef, parseAssetRef } from '../assets/refs.js'
import { resolveEffectiveWechatConfig } from '../config/ContentStudioConfig.js'
import type {
  WechatDraftPushResult,
  WechatFormattedArticle,
  WechatThemeId,
} from '../../shared/contentStudioTypes.js'

interface ThemePalette {
  id: WechatThemeId
  label: string
  bg: string
  text: string
  muted: string
  accent: string
  quoteBg: string
  codeBg: string
  border: string
}

/** 四套公众号排版主题配色与字体风格定义。 */
export const WECHAT_THEMES: Readonly<Record<WechatThemeId, ThemePalette>> = {
  editorial: {
    id: 'editorial',
    label: '深度编辑',
    bg: '#ffffff',
    text: '#222222',
    muted: '#6b7280',
    accent: '#07c160',
    quoteBg: '#f6fbf8',
    codeBg: '#f5f7f9',
    border: '#e5e7eb',
  },
  'tech-minimal': {
    id: 'tech-minimal',
    label: '极客蓝调',
    bg: '#ffffff',
    text: '#1e293b',
    muted: '#64748b',
    accent: '#2563eb',
    quoteBg: '#eff6ff',
    codeBg: '#f1f5f9',
    border: '#dbeafe',
  },
  'warm-magazine': {
    id: 'warm-magazine',
    label: '暖刊杂志',
    bg: '#fffdf9',
    text: '#2c2520',
    muted: '#78716c',
    accent: '#d97706',
    quoteBg: '#fef3c7',
    codeBg: '#faf5ef',
    border: '#fde68a',
  },
  'dark-accent': {
    id: 'dark-accent',
    label: '夜航专栏',
    bg: '#111827',
    text: '#f3f4f6',
    muted: '#9ca3af',
    accent: '#34d399',
    quoteBg: '#1f2937',
    codeBg: '#0b1220',
    border: '#374151',
  },
  'minimal-ink': {
    id: 'minimal-ink',
    label: '留白水墨',
    bg: '#ffffff',
    text: '#18181b',
    muted: '#52525b',
    accent: '#0f766e',
    quoteBg: '#f4f4f5',
    codeBg: '#fafafa',
    border: '#e4e4e7',
  },
  'card-note': {
    id: 'card-note',
    label: '卡片笔记',
    bg: '#f8fafc',
    text: '#0f172a',
    muted: '#64748b',
    accent: '#4f46e5',
    quoteBg: '#eef2ff',
    codeBg: '#f1f5f9',
    border: '#e2e8f0',
  },
}

/** 序列化防腐蚀断言（源自 ai-social-media ensure_ascii 教训）：检测异常连续 \uXXXX 转义泄漏。 */
export function assertNoEscapedUnicodeLeak(html: string): void {
  const matches = html.match(/\\u[0-9a-fA-F]{4}/g)
  if (matches && matches.length >= 5) {
    throw new Error(`检测到 ${matches.length} 处异常 \\uXXXX 转义残留，已拦截以防公众号正文乱码`)
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function sanitizeSrc(raw: string): string {
  const clean = raw.trim()
  if (/^(https?:\/\/|data:image\/|asset:\/\/)/i.test(clean)) return escapeHtml(clean)
  return ''
}

function formatInlineWechat(
  text: string,
  palette: ThemePalette,
  footnotes: Array<{ label: string; url: string }>,
): string {
  let out = escapeHtml(text)
  out = out.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_m, alt: string, src: string) => {
    const safeSrc = sanitizeSrc(src)
    if (!safeSrc) return escapeHtml(alt)
    return `<img src="${safeSrc}" alt="${escapeHtml(alt)}" style="max-width:100%;height:auto;border-radius:8px;margin:12px auto;display:block;" />`
  })
  out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (_m, label: string, url: string) => {
    const idx = footnotes.push({ label, url })
    return `<span style="color:${palette.accent};border-bottom:1px dashed ${palette.accent};">${label}</span><sup style="color:${palette.accent};font-size:11px;">[${idx}]</sup>`
  })
  out = out.replace(/`([^`]+)`/g, `<code style="background:${palette.codeBg};color:${palette.accent};padding:2px 6px;border-radius:4px;font-size:13px;font-family:Menlo,Consolas,monospace;">$1</code>`)
  out = out.replace(/\*\*([^*]+)\*\*/g, `<strong style="color:${palette.text};font-weight:700;">$1</strong>`)
  out = out.replace(/\*([^*]+)\*/g, '<em>$1</em>')
  return out
}

function renderTableBlock(lines: string[], palette: ThemePalette, footnotes: Array<{ label: string; url: string }>): string {
  const splitCells = (row: string) => row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim())
  const headers = splitCells(lines[0] ?? '')
  const rows = lines.slice(2).map(splitCells)
  const thStyle = `padding:8px 10px;border:1px solid ${palette.border};background:${palette.codeBg};text-align:left;font-weight:600;color:${palette.text};`
  const tdStyle = `padding:8px 10px;border:1px solid ${palette.border};color:${palette.text};`
  const thead = `<tr>${headers.map(h => `<th style="${thStyle}">${formatInlineWechat(h, palette, footnotes)}</th>`).join('')}</tr>`
  const tbody = rows.map(r => `<tr>${r.map(c => `<td style="${tdStyle}">${formatInlineWechat(c, palette, footnotes)}</td>`).join('')}</tr>`).join('')
  return `<table style="width:100%;border-collapse:collapse;margin:14px 0;font-size:14px;"><thead>${thead}</thead><tbody>${tbody}</tbody></table>`
}

function extractArticleMetadata(markdown: string, titleArg?: string, authorArg?: string, digestArg?: string): {
  title: string
  author: string
  digest: string
  wordCount: number
  readingMinutes: number
} {
  const lines = markdown.split(/\r?\n/)
  const h1 = lines.find(l => /^#\s+/.test(l.trim()))?.trim().replace(/^#\s+/, '')
  const title = (titleArg?.trim() || h1 || '未命名公众号文章').slice(0, 64)
  const plain = markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/[#>*`|\-[\]()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const digest = (digestArg?.trim() || plain.slice(0, 120)).slice(0, 120)
  const wordCount = plain.replace(/\s+/g, '').length
  return {
    title,
    author: (authorArg?.trim() || '').slice(0, 16),
    digest,
    wordCount,
    readingMinutes: Math.max(1, Math.ceil(wordCount / 380)),
  }
}

/**
 * 将 Markdown 编译为微信公众号原生兼容的内联 CSS HTML（含外链文末脚注转换）。
 */
export function renderWechatArticleHtml(options: {
  markdown: string
  title?: string
  author?: string
  digest?: string
  theme?: WechatThemeId
}): WechatFormattedArticle {
  const theme: WechatThemeId = options.theme && WECHAT_THEMES[options.theme] ? options.theme : 'editorial'
  const palette = WECHAT_THEMES[theme]
  const meta = extractArticleMetadata(options.markdown, options.title, options.author, options.digest)
  const footnotes: Array<{ label: string; url: string }> = []
  const lines = options.markdown.replace(/\r\n/g, '\n').split('\n')
  const blocks: string[] = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i] ?? ''
    const trimmed = line.trim()
    if (!trimmed) { i += 1; continue }

    if (trimmed.startsWith('```')) {
      const codeLines: string[] = []
      i += 1
      while (i < lines.length && !(lines[i] ?? '').trim().startsWith('```')) {
        codeLines.push(escapeHtml(lines[i] ?? ''))
        i += 1
      }
      i += 1
      blocks.push(`<pre style="background:${palette.codeBg};border:1px solid ${palette.border};border-radius:8px;padding:12px 14px;overflow-x:auto;font-size:13px;line-height:1.55;margin:14px 0;"><code style="font-family:Menlo,Consolas,monospace;color:${palette.text};">${codeLines.join('\n')}</code></pre>`)
      continue
    }

    if (trimmed === '---' || trimmed === '***') {
      blocks.push(`<hr style="border:none;border-top:1px solid ${palette.border};margin:20px 0;" />`)
      i += 1
      continue
    }

    const heading = trimmed.match(/^(#{1,4})\s+(.+)$/)
    if (heading) {
      const lvl = heading[1].length
      const size = lvl === 1 ? '21px' : lvl === 2 ? '18px' : '16px'
      const bar = lvl <= 2 ? `border-left:4px solid ${palette.accent};padding-left:10px;` : ''
      blocks.push(`<h${lvl} style="margin:20px 0 10px;font-size:${size};font-weight:700;line-height:1.4;color:${palette.text};${bar}">${formatInlineWechat(heading[2], palette, footnotes)}</h${lvl}>`)
      i += 1
      continue
    }

    if (trimmed.startsWith('>')) {
      const qLines: string[] = []
      while (i < lines.length && (lines[i] ?? '').trim().startsWith('>')) {
        qLines.push(formatInlineWechat((lines[i] ?? '').trim().replace(/^>\s?/, ''), palette, footnotes))
        i += 1
      }
      blocks.push(`<blockquote style="margin:14px 0;padding:10px 14px;background:${palette.quoteBg};border-left:3px solid ${palette.accent};color:${palette.muted};border-radius:0 6px 6px 0;font-size:14px;line-height:1.7;">${qLines.join('<br/>')}</blockquote>`)
      continue
    }

    if (trimmed.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|/.test(lines[i + 1] ?? '')) {
      const tLines: string[] = [lines[i] ?? '', lines[i + 1] ?? '']
      i += 2
      while (i < lines.length && (lines[i] ?? '').includes('|') && (lines[i] ?? '').trim()) {
        tLines.push(lines[i] ?? '')
        i += 1
      }
      blocks.push(renderTableBlock(tLines, palette, footnotes))
      continue
    }

    if (/^[-*+]\s+/.test(trimmed) || /^\d+\.\s+/.test(trimmed)) {
      const ordered = /^\d+\./.test(trimmed)
      const tag = ordered ? 'ol' : 'ul'
      const items: string[] = []
      while (i < lines.length && (/^[-*+]\s+/.test((lines[i] ?? '').trim()) || /^\d+\.\s+/.test((lines[i] ?? '').trim()))) {
        const clean = (lines[i] ?? '').trim().replace(/^([-*+]|\d+\.)\s+/, '')
        items.push(`<li style="margin:5px 0;">${formatInlineWechat(clean, palette, footnotes)}</li>`)
        i += 1
      }
      blocks.push(`<${tag} style="margin:12px 0;padding-left:22px;color:${palette.text};line-height:1.75;font-size:15px;">${items.join('')}</${tag}>`)
      continue
    }

    const pLines: string[] = []
    while (i < lines.length && (lines[i] ?? '').trim() && !/^(#{1,4}\s|>|```|---|\*\*\*|[-*+]\s|\d+\.\s)/.test((lines[i] ?? '').trim())) {
      pLines.push(formatInlineWechat((lines[i] ?? '').trim(), palette, footnotes))
      i += 1
    }
    blocks.push(`<p style="margin:12px 0;font-size:15px;line-height:1.8;color:${palette.text};letter-spacing:0.02em;">${pLines.join(' ')}</p>`)
  }

  if (footnotes.length > 0) {
    const fnRows = footnotes.map((f, idx) => `<li style="margin:3px 0;word-break:break-all;">[${idx + 1}] ${escapeHtml(f.label)}: ${escapeHtml(f.url)}</li>`).join('')
    blocks.push(`<section style="margin-top:24px;padding-top:12px;border-top:1px dashed ${palette.border};font-size:12px;color:${palette.muted};"><p style="margin:0 0 6px;font-weight:600;">参考资料</p><ol style="margin:0;padding-left:18px;">${fnRows}</ol></section>`)
  }

  const html = `<section style="background:${palette.bg};color:${palette.text};padding:20px 18px;font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Helvetica Neue',sans-serif;">${blocks.join('\n')}</section>`
  assertNoEscapedUnicodeLeak(html)
  const missingFields: string[] = []
  if (!options.markdown.trim()) missingFields.push('正文内容')
  if (!meta.title || meta.title === '未命名公众号文章') missingFields.push('文章标题')

  return { ...meta, theme, html, missingFields }
}

function resolveProjectImageBytes(projectDir: string, coverPath: string): { filename: string; buffer: Buffer; mime: string } {
  const absProject = resolve(projectDir)
  let absFile: string
  if (isAssetRef(coverPath)) {
    const ref = parseAssetRef(coverPath)
    absFile = resolve(absProject, 'media', 'projects', 'default', 'tasks', ref.taskId, 'assets', ref.rest)
  } else {
    if (isAbsolute(coverPath) || coverPath.includes('..') || coverPath.includes('\0')) {
      throw new Error(`非法的封面图片路径: ${coverPath}`)
    }
    absFile = resolve(absProject, coverPath)
    const rel = relative(absProject, absFile)
    if (!rel || rel.startsWith('..') || isAbsolute(rel) || !absFile.startsWith(`${absProject}${sep}`)) {
      throw new Error('封面图片路径必须位于当前项目目录内')
    }
  }
  if (!existsSync(absFile) || !statSync(absFile).isFile()) {
    throw new Error(`封面图片文件不存在: ${coverPath}`)
  }
  const ext = extname(absFile).toLowerCase()
  const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : 'image/png'
  return { filename: basename(absFile), buffer: readFileSync(absFile), mime }
}

async function fetchWechatAccessToken(appId: string, appSecret: string, fetchFn: typeof fetch): Promise<string> {
  const res = await fetchFn('https://api.weixin.qq.com/cgi-bin/stable_token', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ grant_type: 'client_credential', appid: appId, secret: appSecret }),
    signal: AbortSignal.timeout(10000),
  })
  const data = (await res.json().catch(() => ({}))) as { access_token?: string; errcode?: number; errmsg?: string }
  if (!res.ok || !data.access_token) {
    const hint = data.errcode === 40164
      ? '当前机器公网 IP 未加入公众号后台白名单（错误码 40164），请在微信公众平台添加 IP 白名单后重试。'
      : `微信获取 access_token 失败 (${data.errcode ?? res.status}): ${data.errmsg ?? '未知错误'}`
    const err = new Error(hint) as Error & { errcode?: number }
    err.errcode = data.errcode
    throw err
  }
  return data.access_token
}

async function uploadWechatCoverMaterial(
  accessToken: string,
  cover: { filename: string; buffer: Buffer; mime: string },
  fetchFn: typeof fetch,
): Promise<string> {
  const form = new FormData()
  form.append('media', new Blob([new Uint8Array(cover.buffer)], { type: cover.mime }), cover.filename)
  const url = `https://api.weixin.qq.com/cgi-bin/material/add_material?access_token=${encodeURIComponent(accessToken)}&type=image`
  const res = await fetchFn(url, { method: 'POST', body: form, signal: AbortSignal.timeout(20000) })
  const data = (await res.json().catch(() => ({}))) as { media_id?: string; errcode?: number; errmsg?: string }
  if (!res.ok || !data.media_id) {
    throw new Error(`上传公众号封面素材失败 (${data.errcode ?? res.status}): ${data.errmsg ?? '未知错误'}`)
  }
  return data.media_id
}

/**
 * 格式化并推送微信公众号草稿到微信官方草稿箱（`draft/add`）；默认仅返回排版预演 (`dryRun: true`)，
 * 实发推送需显式传入 `dryRun: false` 与 `confirmPush: true`。
 */
export async function pushWechatDraftToMpBox(options: {
  projectDir: string
  markdown: string
  title?: string
  author?: string
  digest?: string
  theme?: WechatThemeId
  thumbMediaId?: string
  coverImagePath?: string
  contentSourceUrl?: string
  needOpenComment?: boolean
  dryRun?: boolean
  confirmPush?: boolean
  homeDir?: string
  env?: NodeJS.ProcessEnv
  fetchImpl?: typeof fetch
}): Promise<WechatDraftPushResult> {
  const cfg = resolveEffectiveWechatConfig(options.homeDir, options.env)
  const preview = renderWechatArticleHtml({
    markdown: options.markdown,
    title: options.title,
    author: options.author ?? cfg.defaultAuthor,
    digest: options.digest,
    theme: options.theme ?? cfg.defaultTheme,
  })
  const thumbMissing = !options.thumbMediaId?.trim() && !options.coverImagePath?.trim()
  if (thumbMissing) {
    preview.missingFields = [...preview.missingFields, '封面 media_id 或本地封面图']
  }

  if (options.dryRun !== false || options.confirmPush !== true) {
    return {
      ok: true,
      dryRun: true,
      preview,
      message: '已完成公众号排版与字段预演校验（未调用微信草稿箱实发接口）',
    }
  }

  if (!cfg.appId || !cfg.appSecret) {
    return { ok: false, dryRun: false, preview, message: '尚未配置微信公众号 AppID 与 AppSecret，请先在「供应商与预算配置 → 公众号凭据」保存' }
  }
  if (thumbMissing) {
    return { ok: false, dryRun: false, preview, message: '请先填写永久素材 thumb_media_id 或选择一张本地/画廊封面图' }
  }

  const fetchFn = options.fetchImpl ?? fetch
  try {
    const token = await fetchWechatAccessToken(cfg.appId, cfg.appSecret, fetchFn)
    let thumbMediaId = options.thumbMediaId?.trim()
    if (!thumbMediaId && options.coverImagePath?.trim()) {
      const cover = resolveProjectImageBytes(options.projectDir, options.coverImagePath.trim())
      thumbMediaId = await uploadWechatCoverMaterial(token, cover, fetchFn)
    }
    const res = await fetchFn(`https://api.weixin.qq.com/cgi-bin/draft/add?access_token=${encodeURIComponent(token)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        articles: [{
          title: preview.title,
          author: preview.author || undefined,
          digest: preview.digest,
          content: preview.html,
          content_source_url: options.contentSourceUrl?.trim() || undefined,
          thumb_media_id: thumbMediaId,
          need_open_comment: options.needOpenComment ? 1 : 0,
        }],
      }),
      signal: AbortSignal.timeout(15000),
    })
    const data = (await res.json().catch(() => ({}))) as { media_id?: string; errcode?: number; errmsg?: string }
    if (!res.ok || !data.media_id) {
      return {
        ok: false,
        dryRun: false,
        preview,
        errorCode: data.errcode,
        message: `推送草稿箱失败 (${data.errcode ?? res.status}): ${data.errmsg ?? '未知错误'}`,
      }
    }
    return {
      ok: true,
      dryRun: false,
      mediaId: data.media_id,
      preview,
      message: `已成功推送到公众号草稿箱 (media_id: ${data.media_id})`,
    }
  } catch (error) {
    const errWithCode = error as Error & { errcode?: number }
    return {
      ok: false,
      dryRun: false,
      preview,
      ...(errWithCode.errcode ? { errorCode: errWithCode.errcode } : {}),
      message: error instanceof Error ? error.message : String(error),
    }
  }
}
