type DiffViewerProps =
  | { beforeText: string; afterText: string; text?: undefined }
  | { text: string; beforeText?: undefined; afterText?: undefined }

/** 轻量前后文对比视图，用于 L3 进化规则审核、个人规范修改核对及统一 diff 文件预览。 */
export function DiffViewer(props: DiffViewerProps) {
  if (typeof props.text === 'string') {
    const lines = props.text.split(/\r?\n/)
    return (
      <div class="diff-box">
        {lines.map((line, i) => {
          const kind: 'add' | 'del' | 'ctx' =
            line.startsWith('+') && !line.startsWith('+++')
              ? 'add'
              : line.startsWith('-') && !line.startsWith('---')
                ? 'del'
                : 'ctx'
          return <div key={i} class={`diff-line diff-${kind}`}>{line || ' '}</div>
        })}
      </div>
    )
  }

  const { beforeText, afterText } = props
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
