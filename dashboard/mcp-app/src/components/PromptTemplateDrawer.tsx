import { useMemo, useState } from 'preact/hooks'
import {
  CREATION_PROMPT_TEMPLATES,
  type CreationPromptTemplate,
} from '../../../../src/shared/contentPresetsData.js'
import { Drawer } from './Drawer'
import { Icon } from './Icon'

interface PromptTemplateDrawerProps {
  open: boolean
  trackFilter?: 'image' | 'video' | 'all'
  onClose: () => void
  onApply: (tpl: CreationPromptTemplate) => void
}

/** 提示词模板库抽屉：支持按生图/视频与场景分类快速检索并一键填入工作台。 */
export function PromptTemplateDrawer({
  open,
  trackFilter = 'all',
  onClose,
  onApply,
}: PromptTemplateDrawerProps) {
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState<string>('all')

  const categories = useMemo(
    () => ['all', ...new Set(CREATION_PROMPT_TEMPLATES.map(t => t.category))],
    [],
  )

  const items = useMemo(() => {
    const q = search.trim().toLowerCase()
    return CREATION_PROMPT_TEMPLATES.filter(t => {
      if (trackFilter !== 'all' && t.track !== trackFilter) return false
      if (category !== 'all' && t.category !== category) return false
      if (!q) return true
      return `${t.title} ${t.prompt} ${t.tags.join(' ')}`.toLowerCase().includes(q)
    })
  }, [trackFilter, category, search])

  return (
    <Drawer open={open} title="提示词模板库" onClose={onClose}>
      <div class="list" style={{ gap: '10px' }} data-testid="prompt-template-drawer">
        <input
          class="input"
          data-testid="prompt-template-search"
          placeholder="搜索模板名称、风格词或场景标签…"
          value={search}
          onInput={e => setSearch((e.target as HTMLInputElement).value)}
        />
        <div class="host-filter-bar">
          {categories.map(cat => (
            <button
              key={cat}
              type="button"
              class={`host-pill ${category === cat ? 'active' : ''}`}
              onClick={() => setCategory(cat)}
            >
              {cat === 'all' ? '全部场景' : cat}
            </button>
          ))}
        </div>
        <div class="list" style={{ gap: '8px' }}>
          {items.map(tpl => (
            <div key={tpl.id} class="row-card" style={{ alignItems: 'flex-start', flexDirection: 'column', gap: '6px' }}>
              <div class="row-actions" style={{ justifyContent: 'space-between', width: '100%' }}>
                <div class="row-title">
                  <span>{tpl.title}</span>
                  <span class="pill pill-accent">{tpl.category}</span>
                  <span class="pill pill-neutral mono">{tpl.aspectRatio}</span>
                </div>
                <button
                  type="button"
                  class="btn btn-primary btn-sm"
                  data-testid={`apply-tpl-${tpl.id}`}
                  onClick={() => {
                    onApply(tpl)
                    onClose()
                  }}
                >
                  <Icon name="check" size={12} />
                  <span>一键填入</span>
                </button>
              </div>
              <div class="row-sub">{tpl.prompt}</div>
            </div>
          ))}
        </div>
      </div>
    </Drawer>
  )
}
