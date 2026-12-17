/**
 * Shared prompt template variable extraction & interpolation utilities.
 * Supports `{{var}}` (including CJK/dot/dash identifiers) and `{PascalVar}` placeholders.
 */
const TEMPLATE_VAR_REGEX = /\{\{([a-zA-Z0-9_\u4e00-\u9fa5.-]+)\}\}|\{([A-Z][a-zA-Z0-9_.-]+)\}/g

export function extractPromptVariables(template: string): string[] {
  const vars: string[] = []
  const seen = new Set<string>()
  const text = String(template || '')
  TEMPLATE_VAR_REGEX.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = TEMPLATE_VAR_REGEX.exec(text)) !== null) {
    const key = (match[1] ?? match[2] ?? '').trim()
    if (key && !seen.has(key)) {
      seen.add(key)
      vars.push(key)
    }
  }
  return vars
}

export function interpolatePromptTemplate(
  template: string,
  values: Readonly<Record<string, string | undefined>>,
): string {
  return String(template || '').replace(TEMPLATE_VAR_REGEX, (full, dblKey, sglKey) => {
    const key = String(dblKey ?? sglKey ?? '').trim()
    if (!key) return full
    const raw = values[key]
    const trimmed = typeof raw === 'string' ? raw.trim() : ''
    return trimmed ? trimmed : full
  })
}
