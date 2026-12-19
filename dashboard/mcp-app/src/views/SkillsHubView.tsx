import { useMemo, useState } from 'preact/hooks'
import { Drawer } from '../components/Drawer'
import { SkillComposerPanel } from '../components/SkillComposerPanel'
import { SkillMarketPanel } from '../components/SkillMarketPanel'
import { Switch } from '../components/Switch'
import type {
  AppActionResponse,
  SkillHubSummarySnapshot,
  SkillUninstallPreviewResult,
  StudioAppState,
  UnifiedInstalledSkill,
} from '../types'

interface SkillsHubViewProps {
  state: StudioAppState
  busy: boolean
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
  onToast: (text: string, tone?: 'ok' | 'error') => void
}

type HubSection = 'installed' | 'market' | 'composer'

export function SkillsHubView({ state, busy, onRunAction, onToast }: SkillsHubViewProps) {
  const [section, setSection] = useState<HubSection>('installed')
  const [platformFilter, setPlatformFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState<'all' | 'enabled' | 'disabled' | 'duplicate'>('all')
  const [search, setSearch] = useState('')
  const [editingSkill, setEditingSkill] = useState<{ skill: UnifiedInstalledSkill; content: string; editable: boolean } | null>(null)
  const [syncTargetSkill, setSyncTargetSkill] = useState<UnifiedInstalledSkill | null>(null)
  const [syncPlatforms, setSyncPlatforms] = useState<string[]>([])
  const [syncOverwrite, setSyncOverwrite] = useState(false)
  const [uninstallPreview, setUninstallPreview] = useState<{ skill: UnifiedInstalledSkill; preview: SkillUninstallPreviewResult } | null>(null)
  const [uninstallPermanent, setUninstallPermanent] = useState(false)

  const hub: SkillHubSummarySnapshot = state.skillHub ?? {
    generatedAt: '',
    totalSkills: 0,
    uniqueSlugs: 0,
    enabledCount: 0,
    disabledCount: 0,
    overloadedRootCount: 0,
    duplicateCount: 0,
    conflictCount: 0,
    roots: [],
    skills: [],
    duplicates: [],
    marketSources: [],
    outcomeTopSkills: [],
  }

  const activeRoots = useMemo(() => hub.roots.filter(r => r.exists), [hub.roots])
  const writableRoots = useMemo(() => hub.roots.filter(r => r.writable), [hub.roots])

  const filteredSkills = useMemo(() => {
    const q = search.trim().toLowerCase()
    return hub.skills.filter(skill => {
      if (platformFilter !== 'all' && skill.platformId !== platformFilter) return false
      if (statusFilter === 'enabled' && !skill.enabled) return false
      if (statusFilter === 'disabled' && skill.enabled) return false
      if (statusFilter === 'duplicate' && !skill.duplicatePlatforms?.length) return false
      if (!q) return true
      return `${skill.slug} ${skill.name} ${skill.description} ${skill.tags.join(' ')} ${skill.platformLabel}`.toLowerCase().includes(q)
    })
  }, [hub.skills, platformFilter, statusFilter, search])

  const openEditor = async (skill: UnifiedInstalledSkill) => {
    const res = await onRunAction('skill_hub_read', { skillMdPath: skill.skillMdPath })
    if (res.skillDetail?.content !== undefined) {
      setEditingSkill({
        skill,
        content: res.skillDetail.content,
        editable: Boolean(res.skillDetail.skill?.editable ?? skill.editable),
      })
    }
  }

  const handleSaveEditor = async () => {
    if (!editingSkill) return
    const res = await onRunAction(
      'skill_hub_save',
      { skillMdPath: editingSkill.skill.skillMdPath, content: editingSkill.content },
      `已保存 ${editingSkill.skill.slug}/SKILL.md`,
    )
    if (res.ok) setEditingSkill(null)
  }

  const openSync = (skill: UnifiedInstalledSkill) => {
    setSyncTargetSkill(skill)
    setSyncOverwrite(false)
    setSyncPlatforms(writableRoots.filter(r => r.platformId !== skill.platformId).slice(0, 2).map(r => r.platformId))
  }

  const handleSync = async () => {
    if (!syncTargetSkill || syncPlatforms.length === 0) return
    const res = await onRunAction(
      'skill_hub_sync',
      {
        sourceSkillDir: syncTargetSkill.skillDir,
        slug: syncTargetSkill.slug,
        targetPlatformIds: syncPlatforms,
        overwrite: syncOverwrite,
      },
      `已完成 ${syncTargetSkill.slug} 跨平台同步`,
    )
    if (res.ok) setSyncTargetSkill(null)
  }

  const openUninstall = async (skill: UnifiedInstalledSkill) => {
    setUninstallPermanent(false)
    const res = await onRunAction('skill_hub_uninstall_preview', { rootDir: skill.rootDir, slug: skill.slug })
    if (res.uninstallPreview) {
      setUninstallPreview({ skill, preview: res.uninstallPreview })
    }
  }

  const confirmUninstall = async () => {
    if (!uninstallPreview) return
    const { skill } = uninstallPreview
    const res = await onRunAction(
      'skill_hub_uninstall_apply',
      { rootDir: skill.rootDir, slug: skill.slug, permanent: uninstallPermanent },
      uninstallPermanent ? `已永久删除 ${skill.slug}` : `已移入回收站 ${skill.slug}`,
    )
    if (res.ok) setUninstallPreview(null)
  }

  return (
    <div data-testid="skills-hub-view" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      <div class="card">
        <div class="toolbar" style={{ flexWrap: 'wrap', gap: '10px', justifyContent: 'space-between' }}>
          <div class="seg">
            {([
              ['installed', `多平台已装技能 (${hub.totalSkills})`],
              ['market', '开放云市场'],
              ['composer', '动态工作流编排'],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                class="seg-btn"
                data-testid={`skills-tab-${id}`}
                data-active={section === id ? 'true' : 'false'}
                onClick={() => setSection(id)}
              >
                {label}
              </button>
            ))}
          </div>
          <div class="row-actions">
            <span class="pill pill-neutral num">{`唯一 ${hub.uniqueSlugs}`}</span>
            <span class="pill pill-ok num">{`启用 ${hub.enabledCount}`}</span>
            <span class={`pill pill-${hub.conflictCount > 0 ? 'warn' : 'neutral'} num`}>{`重复 ${hub.duplicateCount} / 漂移 ${hub.conflictCount}`}</span>
            {hub.overloadedRootCount > 0 ? (
              <span class="pill pill-warn num">{`超载目录 ${hub.overloadedRootCount}`}</span>
            ) : null}
            <button type="button" class="btn btn-ghost btn-sm" disabled={busy} onClick={() => void onRunAction('skill_hub_refresh', {}, '已重新扫描全部平台技能目录')}>
              重扫
            </button>
          </div>
        </div>
      </div>

      {section === 'installed' ? (
        <div class="card">
          <div class="toolbar" style={{ flexWrap: 'wrap', gap: '8px', marginBottom: '10px' }}>
            <input
              class="input"
              style={{ flex: '1 1 220px' }}
              placeholder="搜索已装技能名称、描述、标签或宿主…"
              value={search}
              onInput={e => setSearch((e.target as HTMLInputElement).value)}
            />
            <select class="select" style={{ width: '190px' }} value={platformFilter} onChange={e => setPlatformFilter((e.target as HTMLSelectElement).value)}>
              <option value="all">{`全部平台 (${activeRoots.length} 个目录)`}</option>
              {activeRoots.map(r => (
                <option key={r.id} value={r.platformId}>
                  {`${r.label} (${r.skillCount}${r.overloaded ? '!' : ''})`}
                </option>
              ))}
            </select>
            <div class="seg">
              {([
                ['all', '全部'],
                ['enabled', '已启用'],
                ['disabled', '已停用'],
                ['duplicate', '重复'],
              ] as const).map(([id, label]) => (
                <button key={id} type="button" class="seg-btn" data-active={statusFilter === id ? 'true' : 'false'} onClick={() => setStatusFilter(id)}>
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div class="list">
            {filteredSkills.length === 0 ? (
              <div class="row-sub">未匹配到任何已安装技能。你可以切换到「开放云市场」一键安装官方或生态技能。</div>
            ) : (
              filteredSkills.slice(0, 120).map(skill => (
                <div key={skill.id} class="row-card" data-testid={`skill-row-${skill.slug}`}>
                  <div class="row-main">
                    <div class="row-title">
                      <span>{skill.name}</span>
                      <span class="pill pill-neutral mono">{skill.slug}</span>
                      <span class="pill pill-accent">{skill.platformLabel}</span>
                      {skill.conflict ? <span class="pill pill-warn">内容漂移</span> : null}
                      {!skill.enabled ? <span class="pill pill-neutral">已停用</span> : null}
                      {skill.isSymlink ? <span class="pill pill-neutral">Symlink</span> : null}
                    </div>
                    <div class="row-sub">{skill.description || '暂无描述'}</div>
                    <div class="row-sub mono">{`${skill.lineCount} 行 · ${skill.sha256.slice(0, 10)}…${skill.duplicatePlatforms?.length ? ` · 副本: ${skill.duplicatePlatforms.join(', ')}` : ''}`}</div>
                  </div>
                  <div class="row-actions">
                    {skill.editable ? (
                      <Switch
                        checked={skill.enabled}
                        label={skill.enabled ? '启' : '停'}
                        onChange={() => void onRunAction('skill_hub_toggle', { rootDir: skill.rootDir, slug: skill.slug, enabled: !skill.enabled }, `${skill.slug} 已${skill.enabled ? '停用' : '启用'}`)}
                      />
                    ) : null}
                    <button type="button" class="btn btn-ghost btn-sm" disabled={busy} onClick={() => void openEditor(skill)}>
                      {skill.editable ? '查看/编辑' : '查看'}
                    </button>
                    <button type="button" class="btn btn-soft btn-sm" disabled={busy} onClick={() => openSync(skill)}>
                      同步
                    </button>
                    {skill.editable ? (
                      <button type="button" class="btn btn-danger btn-sm" disabled={busy} onClick={() => void openUninstall(skill)}>
                        卸载
                      </button>
                    ) : null}
                  </div>
                </div>
              ))
            )}
            {filteredSkills.length > 120 ? (
              <div class="row-sub">{`已展示前 120 项（共 ${filteredSkills.length} 项），请使用搜索框或平台筛选缩小范围。`}</div>
            ) : null}
          </div>
        </div>
      ) : null}

      {section === 'market' ? (
        <SkillMarketPanel
          sources={hub.marketSources}
          roots={hub.roots}
          busy={busy}
          onRunAction={onRunAction}
          onToast={onToast}
        />
      ) : null}

      {section === 'composer' ? (
        <SkillComposerPanel
          outcomeTopSkills={hub.outcomeTopSkills}
          busy={busy}
          onRunAction={onRunAction}
          onToast={onToast}
          onJumpToMarket={() => setSection('market')}
        />
      ) : null}

      <Drawer
        open={Boolean(editingSkill)}
        title={`SKILL.md · ${editingSkill?.skill.slug ?? ''}`}
        onClose={() => setEditingSkill(null)}
        footer={editingSkill ? (
          <>
            <button type="button" class="btn btn-ghost" onClick={() => setEditingSkill(null)}>关闭</button>
            {editingSkill.editable ? (
              <button type="button" class="btn btn-primary" disabled={busy} onClick={() => void handleSaveEditor()}>
                保存修改
              </button>
            ) : null}
          </>
        ) : undefined}
      >
        {editingSkill ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <div class="row-sub mono">{editingSkill.skill.skillMdPath}</div>
            <textarea
              class="textarea mono"
              style={{ minHeight: '360px' }}
              readOnly={!editingSkill.editable}
              value={editingSkill.content}
              onInput={e => setEditingSkill({ ...editingSkill, content: (e.target as HTMLTextAreaElement).value })}
            />
          </div>
        ) : null}
      </Drawer>

      <Drawer
        open={Boolean(syncTargetSkill)}
        title={`跨平台同步 · ${syncTargetSkill?.slug ?? ''}`}
        onClose={() => setSyncTargetSkill(null)}
        footer={(
          <>
            <button type="button" class="btn btn-ghost" onClick={() => setSyncTargetSkill(null)}>取消</button>
            <button type="button" class="btn btn-primary" disabled={busy || syncPlatforms.length === 0} onClick={() => void handleSync()}>
              {`同步到 (${syncPlatforms.length}) 个平台`}
            </button>
          </>
        )}
      >
        {syncTargetSkill ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div class="row-sub mono">{`来源: ${syncTargetSkill.skillDir}`}</div>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              {writableRoots
                .filter(r => r.platformId !== syncTargetSkill.platformId)
                .map(root => (
                  <label key={root.id} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '12px' }}>
                    <input
                      type="checkbox"
                      checked={syncPlatforms.includes(root.platformId)}
                      onChange={() => setSyncPlatforms(prev => prev.includes(root.platformId) ? prev.filter(x => x !== root.platformId) : [...prev, root.platformId])}
                    />
                    <span>{root.label}</span>
                  </label>
                ))}
            </div>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px' }}>
              <input type="checkbox" checked={syncOverwrite} onChange={e => setSyncOverwrite((e.target as HTMLInputElement).checked)} />
              <span>覆盖目标平台已存在的同名技能</span>
            </label>
          </div>
        ) : null}
      </Drawer>

      <Drawer
        open={Boolean(uninstallPreview)}
        title={`卸载预览 · ${uninstallPreview?.skill.slug ?? ''}`}
        onClose={() => setUninstallPreview(null)}
        footer={(
          <>
            <button type="button" class="btn btn-ghost" onClick={() => setUninstallPreview(null)}>取消</button>
            <button type="button" class="btn btn-danger" disabled={busy} onClick={() => void confirmUninstall()}>
              {uninstallPermanent ? '永久删除' : '移入回收站'}
            </button>
          </>
        )}
      >
        {uninstallPreview ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <div class="row-sub mono">{`目录: ${uninstallPreview.preview.skillDir}`}</div>
            <div class="row-sub">{`包含文件数: ${uninstallPreview.preview.fileCount}`}</div>
            <div class="row-sub">{uninstallPreview.preview.preservedNotice}</div>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px' }}>
              <input type="checkbox" checked={uninstallPermanent} onChange={e => setUninstallPermanent((e.target as HTMLInputElement).checked)} />
              <span>永久删除（跳过可恢复回收站）</span>
            </label>
          </div>
        ) : null}
      </Drawer>
    </div>
  )
}
