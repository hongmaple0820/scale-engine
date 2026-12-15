/**
 * 零依赖 Markdown → HTML 渲染器（只服务本站文档中心）。
 * 刻意不引入 marked / markdown-it：官网与发版链保持零新增依赖，
 * 并且只按本仓库真实文档用到的语法做白名单渲染，避免 XSS 面扩大。
 * 支持：ATX 标题、fenced 代码块、表格、引用、有序/无序列表、分割线、
 * 行内代码、粗体、斜体、删除线、链接、图片、autolink、白名单内联 HTML。
 */
import { posix } from 'node:path'

const ALLOWED_TAGS = new Set([
  'a', 'img', 'br', 'p', 'div', 'span', 'strong', 'em', 'b', 'i',
  'code', 'sub', 'sup', 'details', 'summary', 'picture', 'source',
  'kbd', 'hr', 'small', 'center',
])

const HTML_BLOCK_START = /^\s*<(p|div|details|table|figure|section|center)\b/i
const HTML_BLOCK_END = {
  p: /<\/p>/i,
  div: /<\/div>/i,
  details: /<\/details>/i,
  table: /<\/table>/i,
  figure: /<\/figure>/i,
  section: /<\/section>/i,
  center: /<\/center>/i,
}

export function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function escapeAttr(value) {
  return escapeHtml(value).replace(/'/g, '&#39;')
}

function toPosix(path) {
  return String(path).replace(/\\/g, '/')
}

/** 把 Markdown 里相对当前文档的路径解析成仓库内路径；越界或外链返回 null。 */
function repoPathFor(docPath, rawUrl) {
  const clean = rawUrl.split('#')[0].split('?')[0]
  if (!clean || clean.startsWith('/')) return null
  const resolved = posix.normalize(posix.join(posix.dirname(toPosix(docPath)), clean))
  if (resolved.startsWith('..')) return null
  return resolved
}

/**
 * 重写站内链接与图片：
 * - 图片在 docs/ 下 → 站点相对路径；在仓库根（README 的 image/、assets/）→ raw.githubusercontent，绕开 Pages 只发布 docs/ 的限制。
 * - 链接指向已收录文档 → #doc/<slug>；其余相对链接 → GitHub blob/tree。
 */
function rewriteUrl(rawUrl, ctx, kind) {
  const url = String(rawUrl).trim()
  if (!url || url.startsWith('#') || /^(https?:|mailto:|tel:|data:|\/\/|\/)/i.test(url)) return url
  const repoPath = repoPathFor(ctx.docPath, url)
  if (!repoPath) return url
  const hashIndex = url.indexOf('#')
  const fragment = hashIndex >= 0 ? url.slice(hashIndex) : ''
  if (kind === 'image') {
    if (repoPath.startsWith('docs/')) return `./${repoPath.slice('docs/'.length)}${fragment}`
    return `https://raw.githubusercontent.com/${ctx.repo}/${ctx.branch}/${repoPath}`
  }
  const slug = ctx.slugByPath.get(repoPath)
  if (slug && !fragment) return `#doc/${slug}`
  if (!posix.extname(repoPath)) return `https://github.com/${ctx.repo}/tree/${ctx.branch}/${repoPath}${fragment}`
  return `https://github.com/${ctx.repo}/blob/${ctx.branch}/${repoPath}${fragment}`
}

function isExternal(url) {
  return /^(https?:)?\/\//i.test(url) || /^mailto:/i.test(url)
}

function linkTag(url, innerHtml, ctx, title = '') {
  const href = rewriteUrl(url, ctx, 'link')
  const attrs = [
    `href="${escapeAttr(href)}"`,
    title ? `title="${escapeAttr(title)}"` : '',
    isExternal(href) ? 'target="_blank" rel="noopener"' : '',
  ].filter(Boolean).join(' ')
  return `<a ${attrs}>${innerHtml}</a>`
}

function imageTag(src, alt, ctx, title = '') {
  const finalSrc = rewriteUrl(src, ctx, 'image')
  const attrs = [
    `src="${escapeAttr(finalSrc)}"`,
    `alt="${escapeAttr(alt)}"`,
    title ? `title="${escapeAttr(title)}"` : '',
    'loading="lazy"',
  ].filter(Boolean).join(' ')
  return `<img ${attrs} />`
}

/** 清洗白名单 HTML 标签：去除事件属性与 javascript: 协议，重写 href/src。 */
function sanitizeTag(tag, ctx) {
  const name = /^<\/?\s*([a-zA-Z][a-zA-Z0-9-]*)/.exec(tag)?.[1]?.toLowerCase()
  if (!name || !ALLOWED_TAGS.has(name)) return null
  if (/^<\//.test(tag)) return `</${name}>`
  if (name === 'br' || name === 'hr') return `<${name} />`
  let clean = tag.replace(/\s+on[a-zA-Z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/g, '')
  clean = clean.replace(/javascript:/gi, '')
  const href = /\shref\s*=\s*"([^"]*)"/i.exec(clean) || /\shref\s*=\s*'([^']*)'/i.exec(clean)
  const src = /\ssrc\s*=\s*"([^"]*)"/i.exec(clean) || /\ssrc\s*=\s*'([^']*)'/i.exec(clean)
  if (name === 'img' && src) {
    const finalSrc = rewriteUrl(src[1].replace(/&amp;/g, '&'), ctx, 'image')
    clean = clean.replace(/\ssrc\s*=\s*("[^"]*"|'[^']*')/i, ` src="${escapeAttr(finalSrc)}"`)
    if (!/\salt\s*=/i.test(clean)) clean = clean.replace(/\s*\/?>$/, ' alt="" />')
  }
  if (name === 'a' && href) {
    const finalHref = rewriteUrl(href[1].replace(/&amp;/g, '&'), ctx, 'link')
    clean = clean.replace(/\shref\s*=\s*("[^"]*"|'[^']*')/i, ` href="${escapeAttr(finalHref)}"`)
    if (isExternal(finalHref) && !/\starget\s*=/i.test(clean)) {
      clean = clean.replace(/\s*>\s*$/, ' target="_blank" rel="noopener">')
    }
  }
  return clean
}

/** 对一整段已确认是 HTML 的文本逐个标签清洗；非标签文字原样保留。 */
function sanitizeHtmlBlock(html, ctx) {
  return html.replace(/<\/?[a-zA-Z][^>]*>/g, tag => sanitizeTag(tag, ctx) ?? escapeHtml(tag))
}

function formatEmphasis(text) {
  return text
    .replace(/\*\*\*([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^_]+)__/g, '<strong>$1</strong>')
    .replace(/~~([^~]+)~~/g, '<del>$1</del>')
    .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>')
}

export function renderInline(text, ctx) {
  const stash = []
  const hold = html => {
    stash.push(html)
    return `\u0000${stash.length - 1}\u0000`
  }

  let value = String(text)

  // 1. 行内代码优先占位，避免里面的 * _ < > 被当成语法。
  value = value.replace(/(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/g, (_, _ticks, code) =>
    hold(`<code>${escapeHtml(code.trim())}</code>`))

  // 2. 已有 HTML 标签：白名单内的清洗后占位，其余留给转义。
  value = value.replace(/<\/?[a-zA-Z][^>]*>/g, tag => {
    const sanitized = sanitizeTag(tag, ctx)
    return sanitized ? hold(sanitized) : tag
  })

  // 3. autolink <https://...> / <mailto:...>
  value = value.replace(/<((?:https?:\/\/|mailto:)[^>\s]+)>/g, (_, url) =>
    hold(linkTag(url, escapeHtml(url), ctx)))

  // 4. 图片先于链接：badge 常见 [![alt](img)](link) 嵌套。
  value = value.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+["']([^"']*)["'])?\)/g, (_, alt, url, title) =>
    hold(imageTag(url, alt, ctx, title ?? '')))

  // 5. 链接文本里的粗体等在此先处理，避免被整段占位吞掉。
  value = value.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+["']([^"']*)["'])?\)/g, (_, inner, url, title) =>
    hold(linkTag(url, formatEmphasis(escapeHtml(inner)), ctx, title ?? '')))

  // 6. 剩余文本转义后再跑强调语法。
  value = escapeHtml(value)
  value = formatEmphasis(value)

  // 7. 还原占位符；嵌套占位可能有多层，循环到稳定。
  for (let guard = 0; guard < 8 && value.includes('\u0000'); guard += 1) {
    value = value.replace(/\u0000(\d+)\u0000/g, (_, index) => stash[Number(index)] ?? '')
  }
  return value
}

function splitTableRow(line) {
  let row = line.trim()
  if (row.startsWith('|')) row = row.slice(1)
  if (row.endsWith('|')) row = row.slice(0, -1)
  return row.split('|').map(cell => cell.trim())
}

function parseTableAlign(separatorLine) {
  return splitTableRow(separatorLine).map(cell => {
    const left = cell.startsWith(':')
    const right = cell.endsWith(':')
    if (left && right) return 'center'
    if (right) return 'right'
    if (left) return 'left'
    return ''
  })
}

function isHr(line) {
  return /^\s*((\*|-|_)\s*){3,}$/.test(line)
}

function isListItem(line) {
  return /^\s*([-*+]|\d+[.)])\s+/.test(line)
}

function isTableStart(lines, index) {
  const line = lines[index] ?? ''
  const next = lines[index + 1] ?? ''
  return line.includes('|') && /^\s*\|?\s*:?-{2,}/.test(next)
}

function isBlockStart(lines, index) {
  const line = lines[index] ?? ''
  return (
    /^\s*$/.test(line) ||
    /^\s*(```|~~~)/.test(line) ||
    /^#{1,6}\s+/.test(line) ||
    /^\s*>/.test(line) ||
    isHr(line) ||
    isListItem(line) ||
    HTML_BLOCK_START.test(line) ||
    /^\s*<!--/.test(line) ||
    isTableStart(lines, index)
  )
}

/** 中文段落换行不应凭空插入空格，英文换行才需要按 CommonMark 以空格连接。 */
function smartJoin(lines) {
  let output = ''
  for (const raw of lines) {
    const line = raw.trim()
    if (!line) continue
    if (!output) {
      output = line
      continue
    }
    const last = output[output.length - 1]
    const first = line[0]
    const cjkBoundary = /[\u2e80-\u9fff\uff00-\uffef]/.test(last) || /[\u2e80-\u9fff\uff00-\uffef]/.test(first)
    output += cjkBoundary ? line : ` ${line}`
  }
  return output
}

function renderBlocks(lines, ctx) {
  let html = ''
  let i = 0
  const n = lines.length

  while (i < n) {
    const line = lines[i]

    if (/^\s*$/.test(line)) {
      i += 1
      continue
    }

    // fenced code
    const fence = /^\s*(```+|~~~+)(.*)$/.exec(line)
    if (fence) {
      const marker = fence[1][0]
      const fenceLength = fence[1].length
      const lang = fence[2].trim().split(/\s+/)[0] ?? ''
      const codeLines = []
      i += 1
      while (i < n) {
        const closing = new RegExp(`^\\s*${marker}{${fenceLength},}\\s*$`)
        if (closing.test(lines[i])) { i += 1; break }
        codeLines.push(lines[i])
        i += 1
      }
      html += `<pre class="doc-pre"><code${lang ? ` class="language-${escapeAttr(lang)}"` : ''}>${escapeHtml(codeLines.join('\n'))}</code></pre>`
      continue
    }

    // 原始 HTML 块（README 顶部居中 badge）
    const htmlStart = HTML_BLOCK_START.exec(line)
    if (htmlStart) {
      const tag = htmlStart[1].toLowerCase()
      const endPattern = HTML_BLOCK_END[tag] ?? new RegExp(`</${tag}>`, 'i')
      const block = []
      while (i < n) {
        block.push(lines[i])
        if (endPattern.test(lines[i])) { i += 1; break }
        i += 1
      }
      html += sanitizeHtmlBlock(block.join('\n'), ctx)
      continue
    }

    if (/^\s*<!--/.test(line)) {
      while (i < n && !/-->/.test(lines[i])) i += 1
      i += 1
      continue
    }

    // 标题
    const heading = /^(#{1,6})\s+(.*)$/.exec(line)
    if (heading) {
      const level = heading[1].length
      html += `<h${level}>${renderInline(heading[2].trim(), ctx)}</h${level}>`
      i += 1
      continue
    }

    // 分割线
    if (isHr(line)) {
      html += '<hr />'
      i += 1
      continue
    }

    // 引用：剥离前缀后递归渲染
    if (/^\s*>/.test(line)) {
      const quoteLines = []
      while (i < n && /^\s*>/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ''))
        i += 1
      }
      html += `<blockquote>${renderBlocks(quoteLines, ctx)}</blockquote>`
      continue
    }

    // 表格
    if (isTableStart(lines, i)) {
      const header = splitTableRow(lines[i])
      const align = parseTableAlign(lines[i + 1])
      i += 2
      const rows = []
      while (i < n && lines[i].includes('|') && !/^\s*$/.test(lines[i])) {
        rows.push(splitTableRow(lines[i]))
        i += 1
      }
      const cell = (text, index, tag) => {
        const style = align[index] ? ` style="text-align:${align[index]}"` : ''
        return `<${tag}${style}>${renderInline(text, ctx)}</${tag}>`
      }
      html += '<div class="doc-table-wrap"><table class="doc-table"><thead><tr>'
        + header.map((text, index) => cell(text, index, 'th')).join('')
        + '</tr></thead><tbody>'
        + rows.map(row => `<tr>${header.map((_, index) => cell(row[index] ?? '', index, 'td')).join('')}</tr>`).join('')
        + '</tbody></table></div>'
      continue
    }

    // 列表（扁平化渲染；本仓库教程没有多层嵌套需求）
    if (isListItem(line)) {
      const ordered = /^\s*\d+[.)]\s+/.test(line)
      const items = []
      while (i < n) {
        const current = lines[i]
        const match = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(current)
        if (!match) {
          // 缩进续行并入上一条
          if (items.length && /^\s{2,}\S/.test(current)) {
            items[items.length - 1] += ` ${current.trim()}`
            i += 1
            continue
          }
          break
        }
        let text = match[3]
        const checkbox = /^\[([ xX])\]\s+(.*)$/.exec(text)
        if (checkbox) text = `${checkbox[1].toLowerCase() === 'x' ? '☑' : '☐'} ${checkbox[2]}`
        items.push(text)
        i += 1
        // 收集该条目的缩进续行
        while (i < n && /^\s{2,}\S/.test(lines[i]) && !isListItem(lines[i])) {
          items[items.length - 1] += ` ${lines[i].trim()}`
          i += 1
        }
      }
      const tag = ordered ? 'ol' : 'ul'
      html += `<${tag} class="doc-list">${items.map(item => `<li>${renderInline(item, ctx)}</li>`).join('')}</${tag}>`
      continue
    }

    // 段落
    const paragraph = []
    while (i < n && !isBlockStart(lines, i)) {
      paragraph.push(lines[i])
      i += 1
    }
    if (paragraph.length) {
      // 以 **标签：** 开头的连续行是元信息块（LICENSE 头部 / README 许可证信息）；
      // 普通 Markdown 会并成一行，阅读器里按行断开更易读。
      const labelLines = paragraph.length > 1 && paragraph.every(item => /^\s*\*\*[^*]+\*\*/.test(item))
      const body = labelLines
        ? paragraph.map(item => renderInline(item.trim(), ctx)).join('<br />')
        : renderInline(smartJoin(paragraph), ctx)
      html += `<p>${body}</p>`
    } else {
      // 兜底：避免某行既不匹配块也不进段落导致死循环
      html += `<p>${renderInline(line.trim(), ctx)}</p>`
      i += 1
    }
  }

  return html
}

function extractTitle(source) {
  for (const line of source.split(/\r?\n/)) {
    const match = /^#\s+(.+?)\s*$/.exec(line)
    if (match) {
      return match[1]
        .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
        .replace(/[`*_~]/g, '')
        .trim()
    }
  }
  return ''
}

export function renderMarkdown(source, ctx) {
  const normalized = String(source).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  return {
    title: extractTitle(normalized),
    html: renderBlocks(normalized.split('\n'), ctx),
  }
}
