import type { UnifiedPromptItem } from '../types'

/** Prompt 模板域与自定义作用域过滤分类。 */
export type PromptFilterScope =
  | 'all'
  | 'engineering'
  | 'specialist'
  | 'content'
  | 'pstack'
  | 'global'
  | 'project'
  | 'favorites'

/**
 * 从结构化 Prompt 模板中提取 `{{var}}` 或 `{var}` 占位符变量名（按出现顺序去重）。
 */
export function extractPromptVariables(template: string): string[] {
  const found: string[] = []
  const seen = new Set<string>()
  const regex = /\{\{([a-zA-Z0-9_\u4e00-\u9fa5.-]+)\}\}|\{([a-zA-Z0-9_.-]+)\}/g
  let match: RegExpExecArray | null
  while ((match = regex.exec(String(template || ''))) !== null) {
    const key = (match[1] ?? match[2] ?? '').trim()
    if (!key || seen.has(key)) continue
    seen.add(key)
    found.push(key)
  }
  return found
}

/**
 * 使用变量表单值实时渲染 Prompt 模板，未填写的变量保留原始占位符。
 */
export function interpolatePromptTemplate(
  template: string,
  values: Readonly<Record<string, string>>,
): string {
  return String(template || '').replace(
    /\{\{([a-zA-Z0-9_\u4e00-\u9fa5.-]+)\}\}|\{([a-zA-Z0-9_.-]+)\}/g,
    (full, dblKey, sglKey) => {
      const key = (dblKey ?? sglKey ?? '').trim()
      const val = key ? values[key]?.trim() : ''
      return val ? val : full
    },
  )
}

/**
 * 按域/自定义作用域、关键词与标签过滤统一 Prompt 模板列表。
 */
export function filterUnifiedPrompts(
  items: readonly UnifiedPromptItem[],
  options: { scope: PromptFilterScope; query: string; tag?: string },
): UnifiedPromptItem[] {
  const q = options.query.trim().toLowerCase()
  const tag = options.tag?.trim().toLowerCase() ?? ''
  return items.filter((item) => {
    if (options.scope === 'favorites' && !item.favorite) return false
    if ((options.scope === 'global' || options.scope === 'project') && item.source !== options.scope) return false
    if ((options.scope === 'engineering' || options.scope === 'specialist' || options.scope === 'content' || options.scope === 'pstack') && item.domain !== options.scope) {
      return false
    }
    if (tag && tag !== 'all' && !item.tags.some(t => t.toLowerCase() === tag)) return false
    if (!q) return true
    const haystack = `${item.id} ${item.title} ${item.description} ${item.category} ${item.tags.join(' ')} ${item.template}`.toLowerCase()
    return haystack.includes(q)
  })
}
