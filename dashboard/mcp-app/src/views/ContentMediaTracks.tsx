import { useEffect, useMemo, useState } from 'preact/hooks'
import {
  describeImageModel,
  describeVideoModel,
  type CreationPromptTemplate,
} from '../../../../src/shared/contentPresetsData.js'
import { CodeVideoTrackView } from './CodeVideoTrackView'
import { Icon } from '../components/Icon'
import { InlinePosePicker } from '../components/InlinePosePicker'
import { InspirationWall } from '../components/InspirationWall'
import { MediaLightbox } from '../components/MediaLightbox'
import { ModelDropdown } from '../components/ModelDropdown'
import { PaginationBar } from '../components/PaginationBar'
import { PromptTemplateDrawer } from '../components/PromptTemplateDrawer'
import { ReferenceFramesBox } from '../components/ReferenceFramesBox'
import { StudioHistoryRail } from '../components/StudioHistoryRail'
import { StudioParamPills } from '../components/StudioParamPills'
import { Switch } from '../components/Switch'
import { ViewModeToggle } from '../components/ViewModeToggle'
import {
  copyContentText,
  IMAGE_STYLE_PRESETS,
  MUSIC_MOOD_OPTIONS,
  SPEECH_VOICE_OPTIONS,
} from '../utils/contentStudio'
import { paginateItems, readViewPref, saveViewPref, type ViewMode } from '../utils/pagination'
import type {
  AppActionResponse,
  AssetDispatchTarget,
  ContentApprovalRecord,
  ContentStudioJobItem,
  ContentStudioSnapshot,
  CrossModuleAssetPayload,
  DirectorShotItem,
  IdentityAnchorItem,
  StudioAppState,
} from '../types'
import { DirectorPlanSection } from './DirectorPlanSection'

interface TrackProps {
  state: StudioAppState
  cs: ContentStudioSnapshot
  busy: boolean
  pendingAsset?: CrossModuleAssetPayload | null
  onConsumeAsset?: () => void
  onOpenPoseStudio?: () => void
  onDispatchAsset?: (target: AssetDispatchTarget, payload: { path?: string; name: string; dataUri?: string; kind?: string }) => void
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
  onToast: (text: string, tone?: 'ok' | 'error') => void
}

function sizeFromAspectRatio(ratio: string): string {
  if (ratio === '16:9' || ratio === '21:9' || ratio === '3:2' || ratio === '4:3') return '1792x1024'
  if (ratio === '9:16' || ratio === '2:3' || ratio === '3:4') return '1024x1792'
  return '1024x1024'
}

function safeVideoRatio(ratio: string): '16:9' | '9:16' | '1:1' {
  if (ratio === '9:16' || ratio === '3:4') return '9:16'
  if (ratio === '1:1') return '1:1'
  return '16:9'
}

function safeVideoResolution(res: string): '480p' | '720p' | '1080p' {
  const low = res.toLowerCase()
  if (low === '480p') return '480p'
  if (low === '1080p') return '1080p'
  return '720p'
}

function buildStarterShots(idea: string): DirectorShotItem[] {
  const core = idea.trim() || '产品核心价值全景展示'
  return [
    { id: 'shot-1', title: '1. 强钩子开场', shotType: 'establishing', cameraMove: 'zoom-in', durationSec: 4, visualPrompt: `${core}，戏剧光影推镜特写`, narration: '快速交代核心痛点与悬念' },
    { id: 'shot-2', title: '2. 特性细节演练', shotType: 'demo', cameraMove: 'pan-left', durationSec: 5, visualPrompt: `${core}，桌面核心界面流转细节`, narration: '展示关键工作流与自动化省时成果' },
    { id: 'shot-3', title: '3. 价值定格收尾', shotType: 'cta', cameraMove: 'static', durationSec: 3, visualPrompt: `${core}，品牌视觉稳态定格留白`, narration: '立即体验一体化治理工作台' },
  ]
}

function DualPromptBar({
  busy,
  hasSession,
  disabled,
  generateLabel,
  generateTestId,
  agentTestId,
  onGenerate,
  onBuildAgentPrompt,
}: {
  busy: boolean
  hasSession: boolean
  disabled: boolean
  generateLabel: string
  generateTestId: string
  agentTestId: string
  onGenerate: () => void
  onBuildAgentPrompt: (dispatch: boolean) => void
}) {
  return (
    <div class="row-actions">
      <button type="button" class="btn btn-primary btn-sm" data-testid={generateTestId} disabled={busy || disabled} onClick={onGenerate}>
        <Icon name="zap" size={13} /><span>{generateLabel}</span>
      </button>
      <button type="button" class="btn btn-ghost btn-sm" data-testid={agentTestId} disabled={busy || disabled} onClick={() => onBuildAgentPrompt(false)}>
        <Icon name="copy" size={13} /><span>复制 Agent 指令</span>
      </button>
      {hasSession ? (
        <button type="button" class="btn btn-soft btn-sm" disabled={busy || disabled} onClick={() => onBuildAgentPrompt(true)}>
          <Icon name="play" size={12} /><span>派发会话</span>
        </button>
      ) : null}
    </div>
  )
}

function IdentityAnchorStrip({
  anchors,
  onToggle,
  onDelete,
}: {
  anchors: IdentityAnchorItem[]
  onToggle: (id: string, pinned: boolean) => void
  onDelete: (id: string) => void
}) {
  if (anchors.length === 0) return null
  return (
    <div class="anchor-strip" data-testid="identity-anchor-strip">
      <span class="field-label" style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', margin: 0 }}>
        <Icon name="anchor" size={12} /><span>身份锚点</span>
      </span>
      {anchors.map(anc => (
        <div key={anc.id} class={`anchor-chip ${anc.pinned ? 'pinned' : ''}`} title={`${anc.role} · 点击切换是否随本次生成注入`}>
          <button type="button" style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', background: 'transparent', border: 0, color: 'inherit', cursor: 'pointer', padding: 0 }} onClick={() => onToggle(anc.id, !anc.pinned)}>
            {/^(https?:|data:|\/)/i.test(anc.imageRef) ? <img src={anc.imageRef} alt={anc.name} /> : null}
            <span>{`${anc.pinned ? '●' : '○'} ${anc.name}`}</span>
          </button>
          <button type="button" title="删除锚点" style={{ background: 'transparent', border: 0, color: 'inherit', cursor: 'pointer', padding: '0 2px' }} onClick={() => onDelete(anc.id)}>×</button>
        </div>
      ))}
    </div>
  )
}

function JobGallerySection({
  title,
  jobs,
  busy,
  prefKey,
  onInspect,
  onCopyRef,
  onDispatchAsset,
  onExport,
  onPinAnchor,
  emptyText,
}: {
  title: string
  jobs: ContentStudioJobItem[]
  busy: boolean
  prefKey: string
  onInspect: (job: ContentStudioJobItem) => void
  onCopyRef: (ref: string) => void
  onDispatchAsset?: TrackProps['onDispatchAsset']
  onExport?: (taskId: string) => void
  onPinAnchor?: (job: ContentStudioJobItem) => void
  emptyText: string
}) {
  const [viewMode, setViewMode] = useState<ViewMode>(() => readViewPref(prefKey, ['grid', 'list', 'table'] as const, 'grid'))
  const [statusFilter, setStatusFilter] = useState<'all' | 'succeeded' | 'running' | 'failed'>('all')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(12)

  const filtered = useMemo(() => jobs.filter(j => {
    if (statusFilter === 'all') return true
    if (statusFilter === 'running') return j.status === 'queued' || j.status === 'running' || j.status === 'pending'
    return j.status === statusFilter
  }), [jobs, statusFilter])
  const paged = useMemo(() => paginateItems(filtered, page, pageSize), [filtered, page, pageSize])

  return (
    <div class="card" style={{ paddingBottom: '6px' }}>
      <div class="card-head" style={{ flexWrap: 'wrap', gap: '8px' }}>
        <h3 class="card-title">{`${title} (${filtered.length})`}</h3>
        <div class="row-actions" style={{ flexWrap: 'wrap' }}>
          <div class="seg">
            {([['all', '全部'], ['succeeded', '成功'], ['running', '进行中'], ['failed', '失败']] as const).map(([id, label]) => (
              <button key={id} type="button" class="seg-btn" data-active={statusFilter === id ? 'true' : 'false'} onClick={() => { setStatusFilter(id); setPage(1) }}>{label}</button>
            ))}
          </div>
          <ViewModeToggle value={viewMode} onChange={m => { setViewMode(m); saveViewPref(prefKey, m) }} testId={`${prefKey}-toggle`} />
        </div>
      </div>

      {paged.items.length === 0 ? (
        <div class="row-sub" style={{ padding: '10px 0' }}>{emptyText}</div>
      ) : viewMode === 'grid' ? (
        <div class="media-gallery">
          {paged.items.map(j => (
            <JobAssetCard key={j.id} job={j} busy={busy} onInspect={onInspect} onCopyRef={onCopyRef} onDispatchAsset={onDispatchAsset} onExport={onExport} onPinAnchor={onPinAnchor} />
          ))}
        </div>
      ) : viewMode === 'table' ? (
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>类型</th>
                <th>状态</th>
                <th>提示词 / 任务</th>
                <th>供应商</th>
                <th style={{ textAlign: 'right' }}>操作</th>
              </tr>
            </thead>
            <tbody>
              {paged.items.map(j => (
                <tr key={j.id}>
                  <td><span class="pill pill-accent">{j.track}</span></td>
                  <td><span class={`pill pill-${j.status === 'succeeded' ? 'ok' : j.status === 'failed' ? 'error' : 'warn'}`}>{j.status}</span></td>
                  <td class="cell-desc" title={j.prompt ?? j.id}>{j.prompt ?? j.id}</td>
                  <td class="mono">{j.providerId ?? '—'}</td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    <div class="row-actions" style={{ justifyContent: 'flex-end' }}>
                      <button type="button" class="btn btn-ghost btn-sm" onClick={() => onInspect(j)}>预览</button>
                      {onPinAnchor && j.previews[0]?.previewUrl ? <button type="button" class="btn btn-soft btn-sm" onClick={() => onPinAnchor(j)}>钉锚点</button> : null}
                      {onDispatchAsset && j.previews[0]?.previewUrl ? (
                        <button type="button" class="btn btn-soft btn-sm" onClick={() => onDispatchAsset('video-first-frame', { path: j.previews[0]?.path, name: j.id, dataUri: j.previews[0]?.previewUrl, kind: j.previews[0]?.kind })}>取尾帧续拍</button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div class="list">
          {paged.items.map(j => (
            <div key={j.id} class="row-card">
              <div class="row-main">
                <div class="row-title">
                  <span class="pill pill-accent">{j.track}</span>
                  <span class={`pill pill-${j.status === 'succeeded' ? 'ok' : j.status === 'failed' ? 'error' : 'warn'}`}>{j.status}</span>
                  <span>{j.prompt ?? j.id}</span>
                </div>
                <div class="row-sub mono">{`${j.id} · ${j.updatedAt.slice(0, 19).replace('T', ' ')}`}</div>
              </div>
              <div class="row-actions">
                <button type="button" class="btn btn-ghost btn-sm" onClick={() => onInspect(j)}>灯箱</button>
                {onPinAnchor && j.previews[0]?.previewUrl ? <button type="button" class="btn btn-soft btn-sm" onClick={() => onPinAnchor(j)}>钉为锚点</button> : null}
                {onExport && (j.track === 'video' || j.track === 'storyboard') ? <button type="button" class="btn btn-soft btn-sm" disabled={busy} onClick={() => onExport(j.id)}>导出发布包</button> : null}
              </div>
            </div>
          ))}
        </div>
      )}

      <PaginationBar page={paged.page} pageSize={paged.pageSize} total={paged.total} onPageChange={setPage} onPageSizeChange={n => { setPageSize(n); setPage(1) }} testId={`${prefKey}-pagination`} unitLabel="项作品" />
    </div>
  )
}

function JobAssetCard({
  job,
  busy,
  onInspect,
  onCopyRef,
  onDispatchAsset,
  onExport,
  onPinAnchor,
}: {
  job: ContentStudioJobItem
  busy: boolean
  onInspect: (job: ContentStudioJobItem) => void
  onCopyRef: (ref: string) => void
  onDispatchAsset?: TrackProps['onDispatchAsset']
  onExport?: (taskId: string) => void
  onPinAnchor?: (job: ContentStudioJobItem) => void
}) {
  const preview = job.previews[0]
  const refText = preview?.assetRef ?? `asset://${job.id}`
  return (
    <div class="media-asset-card" data-testid="media-asset-card">
      <div class="row-actions" style={{ justifyContent: 'space-between' }}>
        <span class="pill pill-accent">{job.track}</span>
        <span class={`pill pill-${job.status === 'succeeded' ? 'ok' : job.status === 'failed' ? 'error' : 'warn'}`}>{job.status}</span>
      </div>
      {preview?.kind === 'image' && preview.previewUrl ? (
        <img class="media-preview-img" style={{ cursor: 'zoom-in' }} src={preview.previewUrl} alt={job.prompt ?? job.id} onClick={() => onInspect(job)} />
      ) : null}
      {preview?.kind === 'video' && preview.previewUrl ? <video class="media-preview-video" controls src={preview.previewUrl} /> : null}
      {preview?.kind === 'audio' && preview.previewUrl ? <audio class="media-preview-audio" controls src={preview.previewUrl} /> : null}
      <div class="row-title">{job.prompt ?? job.id}</div>
      {job.musicMeta ? <div class="row-sub">{job.musicMeta.message}</div> : null}
      <div class="row-actions" style={{ flexWrap: 'wrap' }}>
        <button type="button" class="btn btn-ghost btn-sm" data-testid="media-lightbox-open" onClick={() => onInspect(job)}>
          <Icon name="search" size={12} /><span>灯箱</span>
        </button>
        <button type="button" class="btn btn-ghost btn-sm" data-testid="copy-asset-ref-btn" onClick={() => onCopyRef(refText)}>
          <Icon name="copy" size={12} /><span>复制引用</span>
        </button>
        {onPinAnchor && preview?.kind === 'image' && preview.previewUrl ? (
          <button type="button" class="btn btn-ghost btn-sm" onClick={() => onPinAnchor(job)}>
            <Icon name="anchor" size={12} /><span>钉锚点</span>
          </button>
        ) : null}
        {onDispatchAsset && preview?.kind === 'image' && preview.previewUrl ? (
          <>
            <button type="button" class="btn btn-soft btn-sm" onClick={() => onDispatchAsset('canvas', { path: preview.path, name: job.prompt?.slice(0, 20) || job.id, dataUri: preview.previewUrl, kind: 'image' })}>入画布</button>
            <button type="button" class="btn btn-soft btn-sm" onClick={() => onDispatchAsset('wechat-cover', { path: preview.path, name: job.prompt?.slice(0, 20) || job.id, dataUri: preview.previewUrl, kind: 'image' })}>设封面</button>
            <button type="button" class="btn btn-soft btn-sm" onClick={() => onDispatchAsset('video-first-frame', { path: preview.path, name: job.prompt?.slice(0, 20) || job.id, dataUri: preview.previewUrl, kind: 'image' })}>续拍视频</button>
          </>
        ) : null}
        {onExport && (job.track === 'video' || job.track === 'storyboard') ? (
          <button type="button" class="btn btn-soft btn-sm" data-testid="video-export-btn" disabled={busy} onClick={() => onExport(job.id)}>
            <Icon name="download" size={12} /><span>导出发布包</span>
          </button>
        ) : null}
      </div>
    </div>
  )
}

async function handleDualPrompt(
  params: Record<string, unknown>,
  dispatch: boolean,
  state: StudioAppState,
  onRunAction: TrackProps['onRunAction'],
  onToast: TrackProps['onToast'],
) {
  const res = await onRunAction('build_media_prompt', params)
  const text = res.promptResult?.prompt
  if (!text) return
  if (dispatch && state.integrations.sessions[0]) {
    const s = state.integrations.sessions[0]
    await onRunAction('send_control_message', { sessionId: s.sessionId, text, dryRun: s.mode === 'dry-run' }, `已派发至会话 ${s.name}`)
    return
  }
  const ok = await copyContentText(text)
  onToast(ok ? '已复制媒体 Agent 指令' : 'Agent 指令已生成', 'ok')
}

function shotToScene(s: DirectorShotItem, idx: number, dims: { width: number; height: number }) {
  const headline = (s.title || `镜头 ${idx + 1}`).slice(0, 200)
  const desc = (s.visualPrompt || s.title || '').slice(0, 200)
  return {
    id: `shot-${idx + 1}`,
    durationMs: Math.max(1000, Math.min(30000, (s.durationSec || 4) * 1000)),
    narrationText: (s.narration || s.visualPrompt || 'Scene').slice(0, 500),
    elements: [
      { type: 'text', x: 'center', y: Math.round(dims.height * 0.4), content: headline, fontFamily: 'sans-serif', fontSize: 38, color: '#f8fafc' },
      { type: 'text', x: 'center', y: Math.round(dims.height * 0.56), content: desc, fontFamily: 'sans-serif', fontSize: 22, color: '#cbd5e1' },
    ],
  }
}

function shotsToStoryboardPayload(shots: DirectorShotItem[], title: string, aspectRatio: '16:9' | '9:16' | '1:1') {
  const dims = aspectRatio === '9:16' ? { width: 720, height: 1280 } : aspectRatio === '1:1' ? { width: 1080, height: 1080 } : { width: 1280, height: 720 }
  return {
    schemaVersion: '0.4',
    title: (title || shots[0]?.title || 'Director Plan').slice(0, 80),
    canvas: { ...dims, fps: 24, background: '#0f172a' },
    scenes: shots.map((s, idx) => shotToScene(s, idx, dims)),
  }
}

function ImageWorkbenchSidebar({
  cs, busy, providerId, modelOverride, spec, aspectRatio, resolution, styleId, refImages, compareMode, compareModelsText,
  onProvider, onModel, onAspect, onResolution, onStyle, onRefImages, onAttachPose, onOpenPoseStudio, onRunAction, onToggleCompare, onCompareText,
}: {
  cs: ContentStudioSnapshot
  busy: boolean
  providerId: string
  modelOverride: string
  spec: ReturnType<typeof describeImageModel>
  aspectRatio: string
  resolution: string
  styleId: string
  refImages: string[]
  compareMode: boolean
  compareModelsText: string
  onProvider: (v: string) => void
  onModel: (v: string) => void
  onAspect: (v: string) => void
  onResolution: (v: string) => void
  onStyle: (v: string) => void
  onRefImages: (imgs: string[]) => void
  onAttachPose: (dataUrl: string, poseName: string) => void
  onOpenPoseStudio?: () => void
  onRunAction: TrackProps['onRunAction']
  onToggleCompare: () => void
  onCompareText: (v: string) => void
}) {
  return (
    <div class="card studio-rail-left">
      <div class="card-head">
        <h3 class="card-title">生图引擎与参数</h3>
        <span class="pill pill-accent">{spec.family}</span>
      </div>
      <div class="field-group">
        <label class="field-label">供应商通道</label>
        <select class="select" data-testid="image-provider-select" value={providerId} onChange={e => onProvider((e.target as HTMLSelectElement).value)}>
          {cs.providers.map(p => <option key={p.id} value={p.id}>{`${p.name ?? p.id}${p.enabled ? '' : ' (未启用)'}`}</option>)}
        </select>
      </div>
      <div class="field-group">
        <label class="field-label">生图模型（按通道联动）</label>
        <ModelDropdown track="image" cs={cs} providerId={providerId} value={modelOverride} onChange={onModel} testId="image-model-dropdown" />
      </div>
      <StudioParamPills spec={spec} aspectRatio={aspectRatio} resolution={resolution} onAspectChange={onAspect} onResolutionChange={onResolution} />
      <div class="field-group">
        <label class="field-label">视觉风格预设</label>
        <div class="cat-pills">
          {IMAGE_STYLE_PRESETS.map(s => <button key={s.id} type="button" class={`cat-pill ${styleId === s.id ? 'active' : ''}`} onClick={() => onStyle(s.id)}>{s.label}</button>)}
        </div>
      </div>
      <InlinePosePicker
        busy={busy}
        onRunAction={onRunAction}
        onAttachPose={onAttachPose}
        onOpenFullPoseStudio={onOpenPoseStudio}
      />
      <ReferenceFramesBox mode="image" maxImages={spec.maxRefImages} images={refImages} onImagesChange={onRefImages} />
      <Switch checked={compareMode} label="开启多模型并行对比" onChange={onToggleCompare} />
      {compareMode ? <input class="input mono" data-testid="compare-models-input" placeholder="模型A, 模型B" value={compareModelsText} onInput={e => onCompareText((e.target as HTMLInputElement).value)} /> : null}
    </div>
  )
}

function ImageStageCenter({
  state, busy, prompt, maxChars, estimateText, compareMode, imageJobs, anchors,
  onPrompt, onOpenTpl, onEnhance, onEstimate, onGenerate, onBuildAgentPrompt, onInspect, onDispatchAsset, onPinAnchor, onToggleAnchor, onDeleteAnchor, onApplyInspiration, onCopyRef,
}: {
  state: StudioAppState
  busy: boolean
  prompt: string
  maxChars: number
  estimateText: string | null
  compareMode: boolean
  imageJobs: ContentStudioJobItem[]
  anchors: IdentityAnchorItem[]
  onPrompt: (v: string) => void
  onOpenTpl: () => void
  onEnhance: () => void
  onEstimate: () => void
  onGenerate: () => void
  onBuildAgentPrompt: (d: boolean) => void
  onInspect: (j: ContentStudioJobItem) => void
  onDispatchAsset?: TrackProps['onDispatchAsset']
  onPinAnchor: (j: ContentStudioJobItem) => void
  onToggleAnchor: (id: string, pinned: boolean) => void
  onDeleteAnchor: (id: string) => void
  onApplyInspiration: (p: string, r: string) => void
  onCopyRef: (r: string) => void
}) {
  return (
    <div class="studio-stage-center">
      <IdentityAnchorStrip anchors={anchors} onToggle={onToggleAnchor} onDelete={onDeleteAnchor} />
      <div class="card">
        <div class="card-head">
          <h3 class="card-title">Track 2 · AI 生图创作舞台</h3>
          <div class="row-actions">
            <button type="button" class="btn btn-ghost btn-sm" data-testid="image-tpl-open-btn" onClick={onOpenTpl}><Icon name="book" size={12} /><span>模板库</span></button>
            <button type="button" class="btn btn-ghost btn-sm" data-testid="image-enhance-btn" disabled={busy || !prompt.trim()} onClick={onEnhance}><Icon name="sparkles" size={12} /><span>AI 润色</span></button>
            {estimateText ? <span class="pill pill-accent num" data-testid="image-estimate-pill">{estimateText}</span> : null}
            <button type="button" class="btn btn-ghost btn-sm" data-testid="image-estimate-btn" disabled={busy || !prompt.trim()} onClick={onEstimate}>估算成本</button>
          </div>
        </div>
        <textarea class="textarea" data-testid="image-prompt-input" placeholder="输入生图画面描述，或从模板库/下方灵感墙一键复用…" value={prompt} onInput={e => onPrompt((e.target as HTMLTextAreaElement).value)} />
        <div class="row-actions" style={{ justifyContent: 'space-between', marginTop: '10px' }}>
          <DualPromptBar
            busy={busy} hasSession={Boolean(state.integrations.sessions[0])} disabled={!prompt.trim()}
            generateLabel={compareMode ? '多模型对比生成' : '直接生成图像'} generateTestId="image-create-btn" agentTestId="image-agent-btn"
            onGenerate={onGenerate} onBuildAgentPrompt={onBuildAgentPrompt}
          />
          <span class="row-sub num">{`${prompt.length}/${maxChars}`}</span>
        </div>
      </div>
      <JobGallerySection
        title="图像输出画廊"
        jobs={imageJobs}
        busy={busy}
        prefKey="scale.view.media-image"
        onInspect={onInspect}
        onCopyRef={onCopyRef}
        onDispatchAsset={onDispatchAsset}
        onPinAnchor={onPinAnchor}
        emptyText="暂未生成成片；点击下方「精选灵感示例」可一键体验创作流程"
      />
      <InspirationWall track="image" onApply={item => onApplyInspiration(item.prompt, item.aspectRatio)} />
    </div>
  )
}

/** Track 2 AI 生图三栏工作台：左侧模型/参数/参考图栏、中间舞台与灵感画廊、右侧历史成片栏。 */
export function ContentImageTrack({ state, cs, busy, pendingAsset, onConsumeAsset, onOpenPoseStudio, onDispatchAsset, onRunAction, onToast }: TrackProps) {
  const [styleId, setStyleId] = useState<string>(IMAGE_STYLE_PRESETS[0].id)
  const [providerId, setProviderId] = useState(() => cs.providers.find(p => p.enabled)?.id ?? 'mock')
  const [modelOverride, setModelOverride] = useState(() => cs.settings?.image.model || 'gpt-image-1')
  const [aspectRatio, setAspectRatio] = useState('16:9')
  const [resolution, setResolution] = useState('2K')
  const [refImages, setRefImages] = useState<string[]>([])
  const [compareMode, setCompareMode] = useState(false)
  const [compareModelsText, setCompareModelsText] = useState('gpt-image-1, dall-e-3')
  const [prompt, setPrompt] = useState('')
  const [estimateText, setEstimateText] = useState<string | null>(null)
  const [tplOpen, setTplOpen] = useState(false)
  const [lightboxJob, setLightboxJob] = useState<ContentStudioJobItem | null>(null)

  const imageJobs = cs.jobs.filter(j => j.track === 'image')
  const spec = describeImageModel(modelOverride || 'gpt-image-1')
  const size = sizeFromAspectRatio(aspectRatio)
  const presetSuffix = IMAGE_STYLE_PRESETS.find(s => s.id === styleId)?.suffix ?? ''

  useEffect(() => {
    if (!pendingAsset || pendingAsset.target !== 'image-ref') return
    const refVal = pendingAsset.dataUri || pendingAsset.path
    if (refVal) setRefImages(prev => [...prev, refVal].slice(0, spec.maxRefImages))
    onConsumeAsset?.()
    onToast(`已将「${pendingAsset.name}」添加为生图参考图`, 'ok')
  }, [pendingAsset?.id])

  const handleGenerate = () => {
    const compareModels = compareMode ? compareModelsText.split(',').map(s => s.trim()).filter(Boolean) : undefined
    void onRunAction('create_content_job', {
      track: 'image', prompt: `${prompt.trim()}, ${presetSuffix}`, size, providerId,
      ...(modelOverride.trim() ? { model: modelOverride.trim() } : {}),
      ...(refImages.length > 0 ? { referenceImages: refImages } : {}),
      ...(compareModels && compareModels.length >= 2 ? { compareModels } : {}),
      autoRun: true,
    }, compareModels && compareModels.length >= 2 ? `已并发创建 ${compareModels.length} 组对比生图任务` : '图像任务已创建')
  }

  return (
    <>
      <div class="studio-workbench-grid" data-testid="image-workbench-grid">
        <ImageWorkbenchSidebar
          cs={cs} busy={busy} providerId={providerId} modelOverride={modelOverride} spec={spec} aspectRatio={aspectRatio} resolution={resolution}
          styleId={styleId} refImages={refImages} compareMode={compareMode} compareModelsText={compareModelsText}
          onProvider={nextProv => {
            setProviderId(nextProv)
            const matchedCh = cs.settings?.channels?.find(c => c.id === nextProv || c.presetId === nextProv)
            if (matchedCh?.model) setModelOverride(matchedCh.model)
          }}
          onModel={setModelOverride} onAspect={setAspectRatio} onResolution={setResolution} onStyle={setStyleId}
          onRefImages={setRefImages}
          onAttachPose={(dataUrl, poseName) => {
            setRefImages(prev => [...prev, dataUrl].slice(0, spec.maxRefImages))
            onToast(`已将「${poseName}」骨架姿势注入参考图`, 'ok')
          }}
          onOpenPoseStudio={onOpenPoseStudio}
          onRunAction={onRunAction}
          onToggleCompare={() => setCompareMode(v => !v)} onCompareText={setCompareModelsText}
        />
        <ImageStageCenter
          state={state} busy={busy} prompt={prompt} maxChars={spec.promptCharLimit} estimateText={estimateText} compareMode={compareMode} imageJobs={imageJobs}
          anchors={cs.editorial?.anchors ?? []}
          onPrompt={setPrompt} onOpenTpl={() => setTplOpen(true)}
          onEnhance={() => void onRunAction('enhance_content_prompt', { prompt: prompt.trim(), track: 'image', aspectRatio, style: presetSuffix }).then(r => { if (r.enhancedPrompt?.enhancedPrompt) { setPrompt(r.enhancedPrompt.enhancedPrompt); onToast('已 AI 润色提示词', 'ok') } })}
          onEstimate={() => void onRunAction('estimate_content_cost', { track: 'image', prompt: prompt.trim(), size, providerId }).then(r => { if (r.estimate) setEstimateText(r.estimate.estimatedCny !== null ? `预估 ¥${r.estimate.estimatedCny.toFixed(2)}` : '本地/免费预估') })}
          onGenerate={handleGenerate}
          onBuildAgentPrompt={d => void handleDualPrompt({ track: 'image', prompt: prompt.trim(), style: styleId }, d, state, onRunAction, onToast)}
          onInspect={setLightboxJob} onDispatchAsset={onDispatchAsset}
          onPinAnchor={j => {
            const p = j.previews[0]
            if (!p?.previewUrl) return
            void onRunAction('anchor_save', { name: (j.prompt || j.id).slice(0, 14), role: 'character', imageRef: p.previewUrl }, '已钉为身份参考锚点')
          }}
          onToggleAnchor={(id, pinned) => void onRunAction('anchor_toggle', { id, pinned })}
          onDeleteAnchor={id => void onRunAction('anchor_delete', { id }, '已移除身份锚点')}
          onApplyInspiration={(p, r) => { setPrompt(p); setAspectRatio(r) }}
          onCopyRef={r => void copyContentText(r).then(ok => onToast(ok ? `已复制 ${r}` : r, 'ok'))}
        />
        <StudioHistoryRail title="生图历史" jobs={imageJobs} onInspect={setLightboxJob} onReusePrompt={setPrompt} />
      </div>
      <PromptTemplateDrawer open={tplOpen} trackFilter="image" onClose={() => setTplOpen(false)} onApply={(t: CreationPromptTemplate) => { setPrompt(t.prompt); setAspectRatio(t.aspectRatio) }} />
      <MediaLightbox job={lightboxJob} onClose={() => setLightboxJob(null)} onCopyRef={r => void copyContentText(r).then(ok => onToast(ok ? `已复制 ${r}` : r, 'ok'))} />
    </>
  )
}

function VideoWorkbenchSidebar({
  cs, videoModel, spec, templateId, aspectRatio, resolution, durationSeconds, firstFrame, lastFrame, directorEnabled,
  onModel, onTemplate, onAspect, onResolution, onDuration, onFirstFrame, onLastFrame, onToggleDirector,
}: {
  cs: ContentStudioSnapshot
  videoModel: string
  spec: ReturnType<typeof describeVideoModel>
  templateId: string
  aspectRatio: string
  resolution: string
  durationSeconds: number
  firstFrame?: string
  lastFrame?: string
  directorEnabled: boolean
  onModel: (v: string) => void
  onTemplate: (v: string) => void
  onAspect: (v: string) => void
  onResolution: (v: string) => void
  onDuration: (v: number) => void
  onFirstFrame: (v?: string) => void
  onLastFrame: (v?: string) => void
  onToggleDirector: () => void
}) {
  return (
    <div class="card studio-rail-left">
      <div class="card-head">
        <h3 class="card-title">视频规格与首尾帧</h3>
        <span class="pill pill-accent">{spec.family}</span>
      </div>
      <div class="field-group">
        <label class="field-label">视频引擎模型</label>
        <ModelDropdown track="video" cs={cs} value={videoModel} onChange={onModel} testId="video-model-dropdown" />
      </div>
      <div class="field-group">
        <label class="field-label">分镜脚本模板</label>
        <select class="select" data-testid="video-template-select" value={templateId} onChange={e => onTemplate((e.target as HTMLSelectElement).value)}>
          <option value="">自由分镜脚本</option>
          {cs.templates.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </div>
      <StudioParamPills spec={spec} aspectRatio={aspectRatio} resolution={resolution} durationSec={durationSeconds} onAspectChange={onAspect} onResolutionChange={onResolution} onDurationChange={onDuration} />
      <ReferenceFramesBox mode="video" images={[]} firstFrame={firstFrame} lastFrame={lastFrame} onFirstFrameChange={onFirstFrame} onLastFrameChange={onLastFrame} />
      <Switch checked={directorEnabled} label="导演分镜预规划 (默认开启)" onChange={onToggleDirector} />
    </div>
  )
}

function VideoApprovalsCard({ approvals, busy, onDecide }: { approvals: ContentApprovalRecord[]; busy: boolean; onDecide: (id: string, approve: boolean) => void }) {
  if (approvals.length === 0) return null
  return (
    <div class="card" data-testid="video-approvals-card">
      <div class="card-head"><h3 class="card-title">{`待预算审批 (${approvals.length})`}</h3></div>
      <div class="list">
        {approvals.map(ap => (
          <div key={ap.id} class="row-card">
            <div class="row-main"><div class="row-title"><span class="mono">{ap.taskId}</span><span class="pill pill-warn">{ap.status}</span></div></div>
            <div class="row-actions">
              <button type="button" class="btn btn-primary btn-sm" data-testid="approval-approve-btn" disabled={busy} onClick={() => onDecide(ap.id, true)}>批准</button>
              <button type="button" class="btn btn-danger btn-sm" data-testid="approval-reject-btn" disabled={busy} onClick={() => onDecide(ap.id, false)}>驳回</button>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

function VideoStageCenter({
  state, cs, busy, prompt, directorEnabled, shots, pendingApprovals, videoJobs,
  onPrompt, onShots, onOpenTpl, onEnhance, onPlanShots, onGenerate, onBuildAgentPrompt, onDecide, onInspect, onExport, onApplyInspiration, onCopyRef,
}: {
  state: StudioAppState
  cs: ContentStudioSnapshot
  busy: boolean
  prompt: string
  directorEnabled: boolean
  shots: DirectorShotItem[]
  pendingApprovals: ContentApprovalRecord[]
  videoJobs: ContentStudioJobItem[]
  onPrompt: (v: string) => void
  onShots: (updater: (prev: DirectorShotItem[]) => DirectorShotItem[]) => void
  onOpenTpl: () => void
  onEnhance: () => void
  onPlanShots: () => void
  onGenerate: () => void
  onBuildAgentPrompt: (d: boolean) => void
  onDecide: (id: string, approve: boolean) => void
  onInspect: (j: ContentStudioJobItem) => void
  onExport: (taskId: string) => void
  onApplyInspiration: (p: string, r: string) => void
  onCopyRef: (r: string) => void
}) {
  return (
    <div class="studio-stage-center">
      <div class="card">
        <div class="card-head">
          <h3 class="card-title">Track 3 · 视频分镜与导演预规划</h3>
          <div class="row-actions">
            <button type="button" class="btn btn-ghost btn-sm" onClick={onOpenTpl}><Icon name="book" size={12} /><span>模板库</span></button>
            <button type="button" class="btn btn-ghost btn-sm" disabled={busy || !prompt.trim()} onClick={onEnhance}><Icon name="sparkles" size={12} /><span>AI 润色</span></button>
            <span class="pill pill-neutral num">{`日预算余 ¥${cs.budget.remainingCny.toFixed(2)}`}</span>
          </div>
        </div>
        <textarea class="textarea" data-testid="video-prompt-input" placeholder="输入核心创意或剧情说明，导演工作台将协助拆镜、润色与首尾帧生片…" value={prompt} onInput={e => onPrompt((e.target as HTMLTextAreaElement).value)} />
        {directorEnabled ? (
          <DirectorPlanSection
            shots={shots} busy={busy} disabled={!prompt.trim()} onPlan={onPlanShots}
            onChangeShot={(i, patch) => onShots(prev => prev.map((s, idx) => (idx === i ? { ...s, ...patch } : s)))}
            onMoveShot={(from, to) => onShots(prev => {
              const copy = [...prev]
              const [moved] = copy.splice(from, 1)
              if (moved) copy.splice(to, 0, moved)
              return copy
            })}
            onAddShot={() => onShots(prev => [...prev, { id: `shot-${Date.now()}`, title: `${prev.length + 1}. 新增镜头`, shotType: 'medium', cameraMove: 'static', durationSec: 4, visualPrompt: prompt.trim() || '补充画面', narration: '' }])}
            onRemoveShot={i => onShots(prev => prev.filter((_, idx) => idx !== i))}
            onClear={() => onShots(() => [])}
          />
        ) : null}
        <div style={{ marginTop: '10px' }}>
          <DualPromptBar
            busy={busy} hasSession={Boolean(state.integrations.sessions[0])} disabled={!prompt.trim() && shots.length === 0}
            generateLabel={directorEnabled && shots.length > 0 ? '按分镜表创建渲染任务' : '创建视频/分镜任务'} generateTestId="video-create-btn" agentTestId="video-agent-btn"
            onGenerate={onGenerate} onBuildAgentPrompt={onBuildAgentPrompt}
          />
        </div>
      </div>
      <VideoApprovalsCard approvals={pendingApprovals} busy={busy} onDecide={onDecide} />
      <JobGallerySection
        title="视频与分镜成片"
        jobs={videoJobs}
        busy={busy}
        prefKey="scale.view.media-video"
        onInspect={onInspect}
        onCopyRef={onCopyRef}
        onExport={onExport}
        emptyText="暂无视频或分镜任务"
      />
      <InspirationWall track="video" onApply={item => onApplyInspiration(item.prompt, item.aspectRatio)} />
    </div>
  )
}

/** Track 3 视频与分镜 + 代码生视频双轨工坊：支持 AI 导演分镜与 huashu-motion / huashu-art-motion。 */
export function ContentVideoTrack({ state, cs, busy, pendingAsset, onConsumeAsset, onRunAction, onToast }: TrackProps) {
  const [videoViewMode, setVideoViewMode] = useState<'ai' | 'code'>('ai')
  const [templateId, setTemplateId] = useState(cs.templates[0]?.id ?? '')
  const [aspectRatio, setAspectRatio] = useState('16:9')
  const [resolution, setResolution] = useState('720P')
  const [durationSeconds, setDurationSeconds] = useState(12)
  const [videoModel, setVideoModel] = useState(() => cs.settings?.channels?.[0]?.videoModel || 'sora-2')
  const [directorEnabled, setDirectorEnabled] = useState(true)
  const [firstFrame, setFirstFrame] = useState<string | undefined>()
  const [lastFrame, setLastFrame] = useState<string | undefined>()
  const [prompt, setPrompt] = useState('')
  const [shots, setShots] = useState<DirectorShotItem[]>(() => buildStarterShots(''))
  const [tplOpen, setTplOpen] = useState(false)
  const [lightboxJob, setLightboxJob] = useState<ContentStudioJobItem | null>(null)

  useEffect(() => {
    if (!pendingAsset || pendingAsset.target !== 'video-first-frame' || videoViewMode !== 'ai') return
    const nextRef = pendingAsset.dataUri || pendingAsset.path
    if (nextRef) setFirstFrame(nextRef)
    onConsumeAsset?.()
    onToast(`已将「${pendingAsset.name}」设为视频首帧`, 'ok')
  }, [pendingAsset?.id, videoViewMode])

  const spec = describeVideoModel(videoModel)
  const videoJobs = cs.jobs.filter(j => j.track === 'video' || j.track === 'storyboard' || j.track === 'export')
  const pendingApprovals = cs.approvals.filter(a => a.status === 'pending')
  const normalizedRatio = safeVideoRatio(aspectRatio)
  const normalizedRes = safeVideoResolution(resolution)

  return (
    <>
      <div class="row-actions" style={{ justifyContent: 'space-between', marginBottom: '10px' }}>
        <div class="seg" data-testid="video-track-mode-seg">
          <button type="button" class="seg-btn" data-testid="video-mode-ai" data-active={videoViewMode === 'ai' ? 'true' : 'false'} onClick={() => setVideoViewMode('ai')}>AI 视频与分镜</button>
          <button type="button" class="seg-btn" data-testid="video-mode-code" data-active={videoViewMode === 'code' ? 'true' : 'false'} onClick={() => setVideoViewMode('code')}>代码生视频 (huashu)</button>
        </div>
        <span class="row-sub">支持 AI 首尾帧生成与 huashu-motion / huashu-art-motion 双轨程序化动效</span>
      </div>
      {videoViewMode === 'code' ? (
        <CodeVideoTrackView state={state} cs={cs} busy={busy} pendingAsset={pendingAsset} onConsumeAsset={onConsumeAsset} onRunAction={onRunAction} onToast={onToast} />
      ) : (
        <div class="studio-workbench-grid" data-testid="video-workbench-grid">
          <VideoWorkbenchSidebar
            cs={cs} videoModel={videoModel} spec={spec} templateId={templateId} aspectRatio={aspectRatio} resolution={resolution}
            durationSeconds={durationSeconds} firstFrame={firstFrame} lastFrame={lastFrame} directorEnabled={directorEnabled}
            onModel={setVideoModel} onTemplate={setTemplateId} onAspect={setAspectRatio} onResolution={setResolution} onDuration={setDurationSeconds}
            onFirstFrame={setFirstFrame} onLastFrame={setLastFrame} onToggleDirector={() => setDirectorEnabled(v => !v)}
          />
          <VideoStageCenter
            state={state} cs={cs} busy={busy} prompt={prompt} directorEnabled={directorEnabled} shots={shots}
            pendingApprovals={pendingApprovals} videoJobs={videoJobs} onPrompt={setPrompt} onShots={setShots} onOpenTpl={() => setTplOpen(true)}
            onEnhance={() => void onRunAction('enhance_content_prompt', { prompt: prompt.trim(), track: 'video', aspectRatio }).then(r => { if (r.enhancedPrompt?.enhancedPrompt) { setPrompt(r.enhancedPrompt.enhancedPrompt); onToast('已优化视频镜头提示词', 'ok') } })}
            onPlanShots={() => void onRunAction('plan_director_storyboard', { idea: prompt.trim(), aspectRatio: normalizedRatio, durationSeconds }, '已生成 4 镜导演预规划').then(r => { if (r.directorShots) setShots(r.directorShots) })}
            onGenerate={() => void onRunAction('create_content_job', {
              track: 'storyboard', prompt: prompt.trim() || shots[0]?.visualPrompt || 'Storyboard',
              aspectRatio: normalizedRatio, resolution: normalizedRes, durationSeconds,
              ...(firstFrame ? { firstFrameImage: firstFrame } : {}), ...(lastFrame ? { lastFrameImage: lastFrame } : {}),
              ...(directorEnabled && shots.length > 0 ? { storyboard: shotsToStoryboardPayload(shots, prompt.trim(), normalizedRatio) } : templateId ? { templateId } : {}),
            }, '分镜/视频任务已创建')}
            onBuildAgentPrompt={d => void handleDualPrompt({ track: 'storyboard', prompt: prompt.trim(), aspectRatio: normalizedRatio, durationSeconds, ...(templateId ? { templateId } : {}) }, d, state, onRunAction, onToast)}
            onDecide={(id, approve) => void onRunAction('decide_content_approval', { approvalId: id, approve }, approve ? '已批准执行' : '已驳回任务')}
            onInspect={setLightboxJob} onExport={taskId => void onRunAction('export_content_package', { sourceTaskId: taskId }, '已创建多规格导出任务')}
            onApplyInspiration={(p, r) => { setPrompt(p); setAspectRatio(r) }}
            onCopyRef={r => void copyContentText(r).then(ok => onToast(ok ? `已复制 ${r}` : r, 'ok'))}
          />
          <StudioHistoryRail title="视频历史" jobs={videoJobs} onInspect={setLightboxJob} onReusePrompt={setPrompt} />
        </div>
      )}
      <PromptTemplateDrawer open={tplOpen} trackFilter="video" onClose={() => setTplOpen(false)} onApply={tpl => { setPrompt(tpl.prompt); setAspectRatio(tpl.aspectRatio) }} />
      <MediaLightbox job={lightboxJob} onClose={() => setLightboxJob(null)} onCopyRef={r => void copyContentText(r).then(ok => onToast(ok ? `已复制 ${r}` : r, 'ok'))} />
    </>
  )
}

/** Track 4 音乐与配音工坊：Suno 词曲创作与 TTS 语音合成 + 内联音频播放与灯箱。 */
export function ContentAudioTrack({ state, cs, busy, onRunAction, onToast }: TrackProps) {
  const [subMode, setSubMode] = useState<'music' | 'speech'>('music')
  const [mood, setMood] = useState<string>(MUSIC_MOOD_OPTIONS[0])
  const [title, setTitle] = useState('')
  const [lyrics, setLyrics] = useState('')
  const [instrumental, setInstrumental] = useState(false)
  const [voice, setVoice] = useState<string>(() => cs.settings?.speech.voice || SPEECH_VOICE_OPTIONS[0])
  const [format, setFormat] = useState<'mp3' | 'wav'>('mp3')
  const [prompt, setPrompt] = useState('')
  const [lightboxJob, setLightboxJob] = useState<ContentStudioJobItem | null>(null)
  const audioJobs = cs.jobs.filter(j => j.track === 'music' || j.track === 'speech')

  return (
    <>
      <div class="card">
        <div class="card-head">
          <h3 class="card-title">Track 4 · Suno 音乐与 TTS 配音</h3>
          <div class="seg">
            <button type="button" class="seg-btn" data-active={subMode === 'music' ? 'true' : 'false'} onClick={() => setSubMode('music')}>Suno 音乐</button>
            <button type="button" class="seg-btn" data-active={subMode === 'speech' ? 'true' : 'false'} onClick={() => setSubMode('speech')}>TTS 配音</button>
          </div>
        </div>
        {subMode === 'music' ? (
          <>
            <div class="cat-pills" style={{ marginBottom: '10px' }}>
              {MUSIC_MOOD_OPTIONS.map(m => <button key={m} type="button" class={`cat-pill ${mood === m ? 'active' : ''}`} onClick={() => setMood(m)}>{m}</button>)}
            </div>
            <div class="row-actions" style={{ marginBottom: '10px' }}>
              <input class="input" style={{ flex: 1 }} placeholder="曲目标题（可选）" value={title} onInput={e => setTitle((e.target as HTMLInputElement).value)} />
              <Switch checked={instrumental} label="纯伴奏" onChange={() => setInstrumental(v => !v)} />
            </div>
            <textarea class="textarea" data-testid="audio-prompt-input" placeholder="描述曲风、节奏与情绪，或粘贴歌词…" value={lyrics || prompt} onInput={e => { const v = (e.target as HTMLTextAreaElement).value; setPrompt(v); setLyrics(v) }} />
          </>
        ) : (
          <>
            <div class="content-split" style={{ marginBottom: '10px' }}>
              <select class="select" value={voice} onChange={e => setVoice((e.target as HTMLSelectElement).value)}>
                {SPEECH_VOICE_OPTIONS.map(v => <option key={v} value={v}>{v}</option>)}
              </select>
              <select class="select" value={format} onChange={e => setFormat((e.target as HTMLSelectElement).value as 'mp3' | 'wav')}>
                <option value="mp3">mp3</option><option value="wav">wav</option>
              </select>
            </div>
            <textarea class="textarea" data-testid="audio-prompt-input" placeholder="输入配音旁白文本…" value={prompt} onInput={e => setPrompt((e.target as HTMLTextAreaElement).value)} />
          </>
        )}
        <div style={{ marginTop: '10px' }}>
          <DualPromptBar
            busy={busy} hasSession={Boolean(state.integrations.sessions[0])} disabled={!prompt.trim()}
            generateLabel={subMode === 'music' ? '生成音乐任务' : '生成语音配音'}
            generateTestId={subMode === 'music' ? 'music-create-btn' : 'speech-create-btn'}
            agentTestId="audio-agent-btn"
            onGenerate={() => void onRunAction('create_content_job', subMode === 'music'
              ? { track: 'music', prompt: `${mood}: ${prompt.trim()}`, title: title.trim() || undefined, lyrics: lyrics.trim() || undefined, instrumental }
              : { track: 'speech', prompt: prompt.trim(), voice, format }, '音频任务已创建')}
            onBuildAgentPrompt={d => void handleDualPrompt({ track: subMode, prompt: prompt.trim(), voice, lyrics: lyrics.trim() || undefined }, d, state, onRunAction, onToast)}
          />
        </div>
      </div>
      <JobGallerySection
        title="音乐与音频作品"
        jobs={audioJobs}
        busy={busy}
        prefKey="scale.view.media-audio"
        onInspect={setLightboxJob}
        onCopyRef={r => void copyContentText(r).then(ok => onToast(ok ? `已复制 ${r}` : r, 'ok'))}
        emptyText="暂无音频创作记录"
      />
      <MediaLightbox job={lightboxJob} onClose={() => setLightboxJob(null)} onCopyRef={r => void copyContentText(r).then(ok => onToast(ok ? `已复制 ${r}` : r, 'ok'))} />
    </>
  )
}
