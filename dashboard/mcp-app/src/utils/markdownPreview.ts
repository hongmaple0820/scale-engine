// 零外部 CDN 依赖的富 Markdown + GFM 表格 + 目录提取 + 代码高亮 + 纯 SVG Mermaid 渲染器。

export interface TocHeading {
  id: string
  level: number
  text: string
}

export interface RichMarkdownResult {
  html: string
  headings: TocHeading[]
}

export interface MarkdownPreviewOptions {
  docPath?: string
  inlineImages?: Record<string, string>
  projectDir?: string
}

/** 转义 HTML 特殊字符，防止 XSS 注入。 */
export function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function joinRelativeDocPath(docPath: string, relRef: string): string {
  const cleanRef = relRef.trim().replace(/\\/g, '/')
  if (cleanRef.startsWith('/')) return cleanRef
  const parts = docPath.replace(/\\/g, '/').split('/').slice(0, -1)
  for (const seg of cleanRef.split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') {
      if (parts.length > 0) parts.pop()
    } else {
      parts.push(seg)
    }
  }
  return parts.join('/')
}

function resolveMarkdownImageSrc(rawSrc: string, opts?: MarkdownPreviewOptions): string {
  const cleaned = rawSrc.trim().replace(/&amp;/g, '&')
  if (/^(https?:\/\/|data:image\/|\/)/i.test(cleaned)) return cleaned
  if (opts?.inlineImages?.[cleaned]) return opts.inlineImages[cleaned]
  const stripped = cleaned.replace(/^\.\//, '')
  if (opts?.inlineImages?.[stripped]) return opts.inlineImages[stripped]
  if (opts?.docPath) {
    const resolved = joinRelativeDocPath(opts.docPath, cleaned)
    const qs = new URLSearchParams({ path: resolved })
    if (opts.projectDir) qs.set('projectDir', opts.projectDir)
    return `/api/studio/knowledge/document/raw?${qs.toString()}`
  }
  return ''
}

function sanitizeHref(raw: string): string {
  const trimmed = raw.trim()
  if (/^(https?:\/\/|mailto:|#|\/)/i.test(trimmed)) return trimmed
  return '#'
}

function formatInline(raw: string, opts?: MarkdownPreviewOptions): string {
  const normalized = raw
    .replace(/<\/?p\b[^>]*>/gi, '')
    .replace(/<img\b[^>]*?\bsrc=["']([^"']+)["'][^>]*>/gi, (full, src: string) => {
      const altMatch = /\balt=["']([^"']*)["']/i.exec(full)
      return `![${altMatch?.[1] ?? 'image'}](${src})`
    })
  let out = escapeHtml(normalized)
  out = out.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt: string, src: string) => {
    const safeSrc = escapeHtml(resolveMarkdownImageSrc(src, opts))
    return safeSrc ? `<img class="md-inline-img" src="${safeSrc}" alt="${alt}" loading="lazy" />` : `<span>[${alt}]</span>`
  })
  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, text: string, href: string) => (
    `<a class="md-link" href="${escapeHtml(sanitizeHref(href))}" target="_blank" rel="noreferrer">${text}</a>`
  ))
  out = out
    .replace(/`([^`]+)`/g, '<code class="md-inline-code">$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/~~([^~]+)~~/g, '<del>$1</del>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>')
  return out
}

const CODE_KEYWORDS = /\b(import|from|export|default|const|let|var|function|async|await|return|if|else|for|while|switch|case|break|type|interface|class|extends|implements|try|catch|finally|throw|new|true|false|null|undefined|SELECT|FROM|WHERE|INSERT|UPDATE|CREATE|TABLE)\b/g

/** 对单行代码或 JSON/YAML 进行轻量纯前端关键字高亮。 */
export function highlightCodeLine(line: string): string {
  let html = escapeHtml(line)
  html = html.replace(/(&quot;[^&\n]*&quot;|'[^'\n]*')/g, '<span class="tok-str">$1</span>')
  html = html.replace(/(\/\/.*$|#.*$)/g, '<span class="tok-cmt">$1</span>')
  html = html.replace(CODE_KEYWORDS, '<span class="tok-kw">$1</span>')
  html = html.replace(/\b(\d+(?:\.\d+)?)\b/g, '<span class="tok-num">$1</span>')
  return html
}

function renderFlowchartMermaid(lines: string[]): string | null {
  const header = lines[0]?.trim() ?? ''
  const isLR = /\b(LR|RL)\b/i.test(header)
  const nodes = new Map<string, string>()
  const edges: Array<{ from: string; to: string; label?: string }> = []
  const edgeRe = /^\s*([A-Za-z0-9_-]+)(?:\[(?:"([^"]*)"|([^\]]*))\])?\s*(?:-->|-.->|==>)(?:\|([^|]+)\|)?\s*([A-Za-z0-9_-]+)(?:\[(?:"([^"]*)"|([^\]]*))\])?/
  const standaloneRe = /^\s*([A-Za-z0-9_-]+)\[(?:"([^"]*)"|([^\]]*))\]\s*$/

  for (const raw of lines.slice(1)) {
    const trimmed = raw.trim()
    if (!trimmed || trimmed.startsWith('%%')) continue
    const em = edgeRe.exec(trimmed)
    if (em) {
      const fromId = em[1]
      const toId = em[5]
      nodes.set(fromId, em[2] ?? em[3] ?? nodes.get(fromId) ?? fromId)
      nodes.set(toId, em[6] ?? em[7] ?? nodes.get(toId) ?? toId)
      edges.push({ from: fromId, to: toId, ...(em[4]?.trim() ? { label: em[4].trim() } : {}) })
      continue
    }
    const sm = standaloneRe.exec(trimmed)
    if (sm) nodes.set(sm[1], sm[2] ?? sm[3] ?? sm[1])
  }
  if (nodes.size === 0) return null

  const ids = Array.from(nodes.keys()).slice(0, 16)
  const pos = new Map<string, { x: number; y: number }>()
  const boxW = 132
  const boxH = 38
  ids.forEach((id, idx) => {
    const col = isLR ? idx % 4 : idx % 3
    const row = isLR ? Math.floor(idx / 4) : Math.floor(idx / 3)
    pos.set(id, { x: 24 + col * 170, y: 24 + row * 80 })
  })
  const cols = Math.min(ids.length, isLR ? 4 : 3)
  const rows = Math.max(1, Math.ceil(ids.length / (isLR ? 4 : 3)))
  const width = Math.max(360, cols * 170 + 16)
  const height = Math.max(110, rows * 80 + 16)

  const edgeSvg = edges.map((e) => {
    const a = pos.get(e.from)
    const b = pos.get(e.to)
    if (!a || !b) return ''
    const x1 = a.x + boxW / 2
    const y1 = a.y + boxH / 2
    const x2 = b.x + boxW / 2
    const y2 = b.y + boxH / 2
    const mx = Math.round((x1 + x2) / 2)
    const my = Math.round((y1 + y2) / 2)
    return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" class="mm-edge" marker-end="url(#mm-arrow)" />${
      e.label ? `<rect x="${mx - 28}" y="${my - 10}" width="56" height="16" rx="4" class="mm-edge-bg" /><text x="${mx}" y="${my + 2}" class="mm-edge-lbl">${escapeHtml(e.label)}</text>` : ''
    }`
  }).join('')

  const nodeSvg = ids.map((id) => {
    const p = pos.get(id)!
    const label = nodes.get(id) ?? id
    const short = label.length > 16 ? `${label.slice(0, 15)}…` : label
    return `<g><rect x="${p.x}" y="${p.y}" width="${boxW}" height="${boxH}" rx="8" class="mm-node" /><text x="${p.x + boxW / 2}" y="${p.y + 23}" class="mm-node-lbl">${escapeHtml(short)}</text></g>`
  }).join('')

  return `<div class="mm-card"><div class="mm-head">Mermaid Flowchart (${ids.length} 节点)</div><svg class="mm-svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="Mermaid Flowchart"><defs><marker id="mm-arrow" markerWidth="8" markerHeight="8" refX="7" refY="3" orient="auto"><path d="M0,0 L0,6 L7,3 z" class="mm-arrow-fill"/></marker></defs>${edgeSvg}${nodeSvg}</svg></div>`
}

function renderSequenceMermaid(lines: string[]): string | null {
  const participants: string[] = []
  const msgs: Array<{ from: string; to: string; label: string }> = []
  const addP = (p: string) => { if (p && !participants.includes(p)) participants.push(p) }
  const msgRe = /^\s*([A-Za-z0-9_.-]+)\s*(?:->>|-->>|->|-->)\s*([A-Za-z0-9_.-]+)\s*:\s*(.+)$/

  for (const raw of lines.slice(1)) {
    const trimmed = raw.trim()
    const pm = /^participant\s+([A-Za-z0-9_.-]+)/i.exec(trimmed)
    if (pm) { addP(pm[1]); continue }
    const mm = msgRe.exec(trimmed)
    if (mm) {
      addP(mm[1]); addP(mm[2])
      msgs.push({ from: mm[1], to: mm[2], label: mm[3].trim() })
    }
  }
  if (participants.length === 0 || msgs.length === 0) return null
  const width = Math.max(420, participants.length * 145)
  const height = 80 + msgs.length * 42
  const pX = new Map<string, number>()
  const pSvg = participants.map((p, i) => {
    const x = 75 + i * 140
    pX.set(p, x)
    return `<line x1="${x}" y1="42" x2="${x}" y2="${height - 16}" class="mm-edge" stroke-dasharray="4 4" /><rect x="${x - 52}" y="12" width="104" height="30" rx="6" class="mm-node" /><text x="${x}" y="31" class="mm-node-lbl">${escapeHtml(p.slice(0, 14))}</text>`
  }).join('')
  const mSvg = msgs.map((m, idx) => {
    const x1 = pX.get(m.from) ?? 75
    const x2 = pX.get(m.to) ?? 215
    const y = 68 + idx * 42
    const mx = Math.round((x1 + x2) / 2)
    return `<line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" class="mm-edge" marker-end="url(#mm-arrow)" /><text x="${mx}" y="${y - 6}" class="mm-edge-lbl">${escapeHtml(m.label.slice(0, 28))}</text>`
  }).join('')
  return `<div class="mm-card"><div class="mm-head">Mermaid Sequence (${participants.length} 角色)</div><svg class="mm-svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="Mermaid Sequence"><defs><marker id="mm-arrow" markerWidth="8" markerHeight="8" refX="7" refY="3" orient="auto"><path d="M0,0 L0,6 L7,3 z" class="mm-arrow-fill"/></marker></defs>${pSvg}${mSvg}</svg></div>`
}

/** 零外部 CDN 的轻量 Mermaid SVG 渲染器（支持 flowchart/graph 与 sequenceDiagram，其余语法回退为代码块）。 */
export function renderMermaidToSvg(code: string): string | null {
  const lines = code.split(/\r?\n/)
  const first = lines.find(l => l.trim() && !l.trim().startsWith('%%'))?.trim().toLowerCase() ?? ''
  if (first.startsWith('flowchart') || first.startsWith('graph')) return renderFlowchartMermaid(lines)
  if (first.startsWith('sequencediagram')) return renderSequenceMermaid(lines)
  return null
}

function renderCodeBlock(lang: string, codeLines: string[]): string {
  const code = codeLines.join('\n')
  if (lang.toLowerCase() === 'mermaid') {
    const svgHtml = renderMermaidToSvg(code)
    if (svgHtml) return svgHtml
  }
  const highlighted = codeLines.map((l, idx) => (
    `<div class="md-code-line"><span class="md-ln">${idx + 1}</span><span>${highlightCodeLine(l)}</span></div>`
  )).join('')
  const label = escapeHtml(lang || 'text')
  return `<div class="md-code-wrap"><div class="md-code-head"><span class="mono">${label}</span><button type="button" class="md-copy-btn" data-copy-code="${escapeHtml(code)}">复制代码</button></div><pre class="md-code-pre"><code>${highlighted}</code></pre></div>`
}

function splitTableRow(line: string): string[] {
  const cleaned = line.trim().replace(/^\|/, '').replace(/\|$/, '')
  return cleaned.split('|').map(cell => cell.trim())
}

function isTableSeparator(line: string): boolean {
  const cells = splitTableRow(line)
  return cells.length > 0 && cells.every(c => /^:?-{2,}:?$/.test(c))
}

function renderTableBlock(rows: string[][], opts?: MarkdownPreviewOptions): string {
  if (rows.length === 0) return ''
  const [head, ...body] = rows
  const thead = `<thead><tr>${head.map(c => `<th>${formatInline(c, opts)}</th>`).join('')}</tr></thead>`
  const tbody = body.length > 0
    ? `<tbody>${body.map(r => `<tr>${head.map((_, idx) => `<td>${formatInline(r[idx] ?? '', opts)}</td>`).join('')}</tr>`).join('')}</tbody>`
    : ''
  return `<div class="md-table-wrap"><table class="md-table">${thead}${tbody}</table></div>`
}

/**
 * 安全纯前端富 Markdown 解析器：支持 GFM 表格、相对路径图片解析、任务列表、有序/无序列表、代码行号与复制、Mermaid SVG 与 TOC 抽取。
 */
export function parseRichMarkdown(md: string, opts?: MarkdownPreviewOptions): RichMarkdownResult {
  const lines = String(md || '').split(/\r?\n/)
  const out: string[] = []
  const headings: TocHeading[] = []
  let listType: 'ul' | 'ol' | null = null
  let i = 0

  const closeList = () => {
    if (listType) {
      out.push(`</${listType}>`)
      listType = null
    }
  }

  while (i < lines.length) {
    const raw = lines[i]
    const trimmed = raw.trim()

    if (trimmed.startsWith('```')) {
      closeList()
      const lang = trimmed.slice(3).trim()
      const buf: string[] = []
      i += 1
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        buf.push(lines[i])
        i += 1
      }
      out.push(renderCodeBlock(lang, buf))
      i += 1
      continue
    }

    if (!trimmed) {
      closeList()
      i += 1
      continue
    }

    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      closeList()
      const tableRows: string[][] = [splitTableRow(trimmed)]
      i += 2
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
        tableRows.push(splitTableRow(lines[i]))
        i += 1
      }
      out.push(renderTableBlock(tableRows, opts))
      continue
    }

    const hm = /^(#{1,6})\s+(.+)$/.exec(trimmed)
    if (hm) {
      closeList()
      const level = hm[1].length
      const text = hm[2].trim()
      const id = `sec-${headings.length + 1}`
      headings.push({ id, level, text })
      out.push(`<h${level} id="${id}">${formatInline(text, opts)}</h${level}>`)
      i += 1
      continue
    }

    const taskMatch = /^[-*]\s+\[([ xX])\]\s+(.+)$/.exec(trimmed)
    if (taskMatch) {
      if (listType !== 'ul') { closeList(); out.push('<ul class="md-task-list">'); listType = 'ul' }
      const checked = taskMatch[1].toLowerCase() === 'x'
      out.push(`<li class="md-task-item"><input type="checkbox" disabled ${checked ? 'checked' : ''} /><span>${formatInline(taskMatch[2], opts)}</span></li>`)
      i += 1
      continue
    }

    if (/^[-*]\s+/.test(trimmed)) {
      if (listType !== 'ul') { closeList(); out.push('<ul>'); listType = 'ul' }
      out.push(`<li>${formatInline(trimmed.replace(/^[-*]\s+/, ''), opts)}</li>`)
      i += 1
      continue
    }

    const om = /^\d+\.\s+(.+)$/.exec(trimmed)
    if (om) {
      if (listType !== 'ol') { closeList(); out.push('<ol>'); listType = 'ol' }
      out.push(`<li>${formatInline(om[1], opts)}</li>`)
      i += 1
      continue
    }

    if (trimmed.startsWith('> ')) {
      closeList()
      out.push(`<blockquote>${formatInline(trimmed.slice(2), opts)}</blockquote>`)
      i += 1
      continue
    }

    if (/^---+$/.test(trimmed)) {
      closeList()
      out.push('<hr />')
      i += 1
      continue
    }

    closeList()
    out.push(`<p>${formatInline(trimmed, opts)}</p>`)
    i += 1
  }
  closeList()
  return { html: out.join('\n'), headings }
}

/** 渲染安全 HTML 字符串（供草稿预览与富文本展示使用）。 */
export function renderMarkdownSafe(md: string): string {
  return parseRichMarkdown(md).html
}
