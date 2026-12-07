interface DiffViewerProps {
  beforeText: string
  afterText: string
}

/** 轻量前后文对比视图，用于 L3 进化规则审核与个人规范修改核对。 */
export function DiffViewer({ beforeText, afterText }: DiffViewerProps) {
  const beforeLines = beforeText.split(/\r?\n/)
  const afterLines = afterText.split(/\r?\n/)
  if (beforeText.trim() === afterText.trim()) {
    return (
      <div class="diff-box">
        {beforeLines.map((line, i) => (
          <div key={i} class="diff-line diff-ctx">{`  ${line}`}</div>
        ))}
      </div>
    )
  }

  const maxLen = Math.max(beforeLines.length, afterLines.length)
  const rows: Array<{ kind: 'ctx' | 'del' | 'add'; text: string }> = []
  for (let i = 0; i < maxLen; i += 1) {
    const b = beforeLines[i]
    const a = afterLines[i]
    if (b === a && b !== undefined) {
      rows.push({ kind: 'ctx', text: `  ${b}` })
    } else {
      if (b !== undefined) rows.push({ kind: 'del', text: `- ${b}` })
      if (a !== undefined) rows.push({ kind: 'add', text: `+ ${a}` })
    }
  }
  return (
    <div class="diff-box">
      {rows.map((r, i) => (
        <div key={i} class={`diff-line diff-${r.kind}`}>{r.text}</div>
      ))}
    </div>
  )
}
