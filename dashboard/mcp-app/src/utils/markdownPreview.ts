function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function formatInline(raw: string): string {
  return escapeHtml(raw)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>')
}

/**
 * 安全纯前端 Markdown 渲染器（零外部依赖，完整转义 HTML 后输出语义标签）。
 */
export function renderMarkdownSafe(md: string): string {
  const lines = String(md || '').split(/\r?\n/)
  const out: string[] = []
  let inCode = false
  let codeBuf: string[] = []
  let inList = false

  const closeList = () => {
    if (inList) {
      out.push('</ul>')
      inList = false
    }
  }

  for (const line of lines) {
    if (line.trim().startsWith('```')) {
      closeList()
      if (!inCode) {
        inCode = true
        codeBuf = []
      } else {
        out.push(`<pre><code>${escapeHtml(codeBuf.join('\n'))}</code></pre>`)
        inCode = false
      }
      continue
    }
    if (inCode) {
      codeBuf.push(line)
      continue
    }
    const trimmed = line.trim()
    if (!trimmed) {
      closeList()
      continue
    }
    if (trimmed.startsWith('### ')) {
      closeList()
      out.push(`<h3>${formatInline(trimmed.slice(4))}</h3>`)
    } else if (trimmed.startsWith('## ')) {
      closeList()
      out.push(`<h2>${formatInline(trimmed.slice(3))}</h2>`)
    } else if (trimmed.startsWith('# ')) {
      closeList()
      out.push(`<h1>${formatInline(trimmed.slice(2))}</h1>`)
    } else if (/^[-*]\s+/.test(trimmed)) {
      if (!inList) {
        out.push('<ul>')
        inList = true
      }
      out.push(`<li>${formatInline(trimmed.replace(/^[-*]\s+/, ''))}</li>`)
    } else if (trimmed.startsWith('> ')) {
      closeList()
      out.push(`<blockquote>${formatInline(trimmed.slice(2))}</blockquote>`)
    } else if (/^---+$/.test(trimmed)) {
      closeList()
      out.push('<hr />')
    } else {
      closeList()
      out.push(`<p>${formatInline(trimmed)}</p>`)
    }
  }
  closeList()
  if (inCode) out.push(`<pre><code>${escapeHtml(codeBuf.join('\n'))}</code></pre>`)
  return out.join('\n')
}
