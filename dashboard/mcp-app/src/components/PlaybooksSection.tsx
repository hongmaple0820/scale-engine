import { useState } from 'preact/hooks'
import { Drawer } from './Drawer'
import { Icon, type IconName } from './Icon'
import type { StudioPlaybookItem, WorkspaceDomainId } from '../types'

interface PlaybooksSectionProps {
  playbooks?: StudioPlaybookItem[]
  projectDir: string
  hasSession: boolean
  busy: boolean
  onOpen: (domain: WorkspaceDomainId, subTab: string) => void
  onCopy: (title: string, prompt: string) => void
  onDispatch: (title: string, prompt: string) => void
  onSavePlaybook: (input: { title: string; summary: string; domain: WorkspaceDomainId; subTab: string; steps: string[]; promptTemplate: string }) => Promise<void>
  onDeletePlaybook: (id: string) => Promise<void>
}

const FALLBACK_PLAYBOOKS: readonly StudioPlaybookItem[] = [
  { id: 'delivery', title: '研发交付闭环', summary: '项目分区文档树、Artifact 状态机、AgentOS 队列与 Shield 防线。', icon: 'layers', domain: 'delivery', subTab: 'documents', steps: ['核对文档', '推进任务', '门禁验证'], promptTemplate: '在项目 {{projectDir}} 执行研发交付闭环。', builtin: true },
  { id: 'memory', title: '全局记忆沉淀', summary: '检索多源记忆节点，沉淀踩坑与架构决策。', icon: 'book', domain: 'memory-prompts', subTab: 'memory', steps: ['检索记忆', '提炼决策'], promptTemplate: '梳理项目 {{projectDir}} 近期决策并沉淀。', builtin: true },
  { id: 'prompts', title: 'Prompt 结构化工坊', summary: '将零散需求提炼为带边界约束的工程化 Prompt。', icon: 'sparkles', domain: 'memory-prompts', subTab: 'prompts', steps: ['选定模板', '注入边界'], promptTemplate: '针对 {{projectDir}} 生成结构化 Prompt。', builtin: true },
  { id: 'content', title: '内容与多媒体工坊', summary: '公众号排版推草稿箱、AI 生图灯箱与导演分镜预规划。', icon: 'palette', domain: 'content', subTab: 'wechat', steps: ['配置供应商', '排版或分镜'], promptTemplate: '为项目 {{projectDir}} 规划内容发布物料。', builtin: true },
  { id: 'governance', title: '通道协同与宿主同步', summary: '管理 7 大 IM 通道、L3 进化审核与多宿主同步。', icon: 'sliders', domain: 'channels-governance', subTab: 'agents', steps: ['IM 策略', '全宿主同步'], promptTemplate: '检查 {{projectDir}} 同步覆盖率与通道状态。', builtin: true },
]

function CreatePlaybookDrawer({
  open,
  busy,
  onClose,
  onSave,
}: {
  open: boolean
  busy: boolean
  onClose: () => void
  onSave: PlaybooksSectionProps['onSavePlaybook']
}) {
  const [title, setTitle] = useState('')
  const [summary, setSummary] = useState('')
  const [domain, setDomain] = useState<WorkspaceDomainId>('delivery')
  const [stepsRaw, setStepsRaw] = useState('读需求, 改代码, 跑验证')
  const [promptTemplate, setPromptTemplate] = useState('在项目 {{projectDir}} 中严格执行标准交付流程…')

  const submit = async () => {
    if (!title.trim() || !promptTemplate.trim()) return
    await onSave({
      title: title.trim(),
      summary: summary.trim(),
      domain,
      subTab: domain === 'content' ? 'wechat' : domain === 'channels-governance' ? 'channels' : domain === 'memory-prompts' ? 'memory' : 'documents',
      steps: stepsRaw.split(/[,，]/).map(s => s.trim()).filter(Boolean),
      promptTemplate: promptTemplate.trim(),
    })
    setTitle('')
    setSummary('')
    onClose()
  }

  return (
    <Drawer open={open} title="新建场景工作流剧本 (Playbook)" onClose={onClose}>
      <div class="list" style={{ gap: '10px' }}>
        <div class="field-group">
          <label class="field-label">剧本标题</label>
          <input class="input" data-testid="playbook-title-input" placeholder="例如：发版前完整冒烟" value={title} onInput={e => setTitle((e.target as HTMLInputElement).value)} />
        </div>
        <div class="content-split">
          <div class="field-group">
            <label class="field-label">跳转工作区栏目</label>
            <select class="select" value={domain} onChange={e => setDomain((e.target as HTMLSelectElement).value as WorkspaceDomainId)}>
              <option value="delivery">研发交付</option><option value="memory-prompts">记忆与提示词</option>
              <option value="content">内容工坊</option><option value="channels-governance">通道与治理</option>
            </select>
          </div>
          <div class="field-group">
            <label class="field-label">步骤标签（逗号分隔）</label>
            <input class="input" value={stepsRaw} onInput={e => setStepsRaw((e.target as HTMLInputElement).value)} />
          </div>
        </div>
        <div class="field-group">
          <label class="field-label">一句话说明</label>
          <input class="input" value={summary} onInput={e => setSummary((e.target as HTMLInputElement).value)} />
        </div>
        <div class="field-group">
          <label class="field-label">一键启动提示词模板（支持 {`{{projectDir}}`} 变量）</label>
          <textarea class="textarea" data-testid="playbook-prompt-input" value={promptTemplate} onInput={e => setPromptTemplate((e.target as HTMLTextAreaElement).value)} />
        </div>
        <div class="row-actions" style={{ justifyContent: 'flex-end' }}>
          <button type="button" class="btn btn-ghost btn-sm" onClick={onClose}>取消</button>
          <button type="button" class="btn btn-primary btn-sm" data-testid="playbook-save-btn" disabled={busy || !title.trim() || !promptTemplate.trim()} onClick={() => void submit()}>保存剧本</button>
        </div>
      </div>
    </Drawer>
  )
}

/** 高频工作流剧本墙（Playbooks）：内置闭环场景 + 自定义多步编排一键启动。 */
export function PlaybooksSection(props: PlaybooksSectionProps) {
  const [drawerOpen, setDrawerOpen] = useState(false)
  const items = props.playbooks?.length ? props.playbooks : FALLBACK_PLAYBOOKS
  const resolvePrompt = (tpl: string) => tpl.replace(/\{\{projectDir\}\}/g, props.projectDir || '当前项目')

  return (
    <div class="card">
      <div class="card-head">
        <div class="row-actions">
          <h3 class="card-title">{`工作流剧本启动台 (${items.length})`}</h3>
          <span class="mono">{props.projectDir || '未绑定工作区'}</span>
        </div>
        <button type="button" class="btn btn-soft btn-sm" data-testid="playbook-create-btn" onClick={() => setDrawerOpen(true)}>
          <Icon name="plus" size={12} /><span>新建剧本</span>
        </button>
      </div>
      <div class="launch-grid">
        {items.map(pb => (
          <div key={pb.id} class="launch-card" data-testid={`launch-card-${pb.id}`}>
            <div>
              <div class="launch-head">
                <div class="launch-title-wrap">
                  <span class="launch-ico"><Icon name={pb.icon as IconName} size={15} /></span>
                  <span>{pb.title}</span>
                </div>
                {!pb.builtin ? (
                  <button type="button" class="btn btn-ghost btn-sm" title="删除自定义剧本" onClick={() => void props.onDeletePlaybook(pb.id)}>
                    <Icon name="trash" size={12} />
                  </button>
                ) : null}
              </div>
              <div class="launch-desc" style={{ marginTop: '6px' }}>{pb.summary}</div>
              {pb.steps.length > 0 ? (
                <div class="playbook-steps">{pb.steps.map(st => <span key={st} class="pill pill-neutral">{st}</span>)}</div>
              ) : null}
            </div>
            <div class="launch-foot">
              <button type="button" class="btn btn-primary btn-sm" data-testid={`launch-open-${pb.id}`} onClick={() => props.onOpen(pb.domain, pb.subTab)}>
                <Icon name="arrowRight" size={13} /><span>打开</span>
              </button>
              <div class="row-actions">
                <button type="button" class="btn btn-ghost btn-sm" data-testid={`launch-copy-${pb.id}`} onClick={() => props.onCopy(pb.title, resolvePrompt(pb.promptTemplate))}>
                  <Icon name="copy" size={13} /><span>复制</span>
                </button>
                {props.hasSession ? (
                  <button type="button" class="btn btn-soft btn-sm" disabled={props.busy} data-testid={`launch-dispatch-${pb.id}`} onClick={() => props.onDispatch(pb.title, resolvePrompt(pb.promptTemplate))}>
                    <Icon name="play" size={12} /><span>下发</span>
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        ))}
      </div>
      <CreatePlaybookDrawer open={drawerOpen} busy={props.busy} onClose={() => setDrawerOpen(false)} onSave={props.onSavePlaybook} />
    </div>
  )
}
