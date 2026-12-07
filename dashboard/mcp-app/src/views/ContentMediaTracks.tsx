import { useState } from 'preact/hooks'
import { Icon } from '../components/Icon'
import { Switch } from '../components/Switch'
import {
  copyContentText,
  IMAGE_STYLE_PRESETS,
  MUSIC_MOOD_OPTIONS,
  SPEECH_VOICE_OPTIONS,
  VIDEO_ASPECT_OPTIONS,
  VIDEO_RESOLUTION_OPTIONS,
} from '../utils/contentStudio'
import type { AppActionResponse, ContentStudioJobItem, ContentStudioSnapshot, StudioAppState } from '../types'

interface TrackProps {
  state: StudioAppState
  cs: ContentStudioSnapshot
  busy: boolean
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
  onToast: (text: string, tone?: 'ok' | 'error') => void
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

function JobAssetCard({
  job,
  busy,
  onCopyRef,
  onExport,
}: {
  job: ContentStudioJobItem
  busy: boolean
  onCopyRef: (ref: string) => void
  onExport?: (taskId: string) => void
}) {
  const preview = job.previews[0]
  const refText = preview?.assetRef ?? `asset://${job.id}`
  return (
    <div class="media-asset-card" data-testid="media-asset-card">
      <div class="row-actions" style={{ justifyContent: 'space-between' }}>
        <span class="pill pill-accent">{job.track}</span>
        <span class={`pill pill-${job.status === 'succeeded' ? 'ok' : job.status === 'failed' ? 'error' : 'warn'}`}>{job.status}</span>
      </div>
      {preview?.kind === 'image' && preview.previewUrl ? <img class="media-preview-img" src={preview.previewUrl} alt={job.prompt ?? job.id} /> : null}
      {preview?.kind === 'video' && preview.previewUrl ? <video class="media-preview-video" controls src={preview.previewUrl} /> : null}
      {preview?.kind === 'audio' && preview.previewUrl ? <audio class="media-preview-audio" controls src={preview.previewUrl} /> : null}
      <div class="row-title">{job.prompt ?? job.id}</div>
      {job.musicMeta ? <div class="row-sub">{job.musicMeta.message}</div> : null}
      <div class="row-actions">
        <button type="button" class="btn btn-ghost btn-sm" data-testid="copy-asset-ref-btn" onClick={() => onCopyRef(refText)}>
          <Icon name="copy" size={12} /><span>{`复制 ${refText}`}</span>
        </button>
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

/** Track 2 AI 生图工坊：风格预设、成本估算、直接生成/Agent 指令与画廊预览。 */
export function ContentImageTrack({ state, cs, busy, onRunAction, onToast }: TrackProps) {
  const [styleId, setStyleId] = useState<string>(IMAGE_STYLE_PRESETS[0].id)
  const [size, setSize] = useState('1024x1024')
  const [providerId, setProviderId] = useState(() => cs.providers.find(p => p.enabled)?.id ?? 'mock')
  const [prompt, setPrompt] = useState('')
  const [estimateText, setEstimateText] = useState<string | null>(null)
  const imageJobs = cs.jobs.filter(j => j.track === 'image')
  const presetSuffix = IMAGE_STYLE_PRESETS.find(s => s.id === styleId)?.suffix ?? ''

  const runEstimate = async () => {
    const res = await onRunAction('estimate_content_cost', { track: 'image', prompt: prompt.trim(), size, providerId })
    if (res.estimate) setEstimateText(res.estimate.estimatedCny !== null ? `预估 ¥${res.estimate.estimatedCny.toFixed(2)}` : '本地/免费预估')
  }

  return (
    <>
      <div class="card">
        <div class="card-head">
          <h3 class="card-title">Track 2 · AI 生图与画廊</h3>
          <div class="row-actions">
            {estimateText ? <span class="pill pill-accent num" data-testid="image-estimate-pill">{estimateText}</span> : null}
            <button type="button" class="btn btn-ghost btn-sm" data-testid="image-estimate-btn" disabled={busy || !prompt.trim()} onClick={() => void runEstimate()}>估算成本</button>
          </div>
        </div>
        <div class="cat-pills" style={{ marginBottom: '10px' }}>
          {IMAGE_STYLE_PRESETS.map(s => (
            <button key={s.id} type="button" class={`cat-pill ${styleId === s.id ? 'active' : ''}`} onClick={() => setStyleId(s.id)}>{s.label}</button>
          ))}
        </div>
        <div class="content-split" style={{ marginBottom: '10px' }}>
          <select class="select" value={size} onChange={e => setSize((e.target as HTMLSelectElement).value)}>
            <option value="1024x1024">1024x1024 (方图)</option><option value="1792x1024">1792x1024 (横版封面)</option><option value="1024x1792">1024x1792 (竖版海报)</option>
          </select>
          <select class="select" value={providerId} onChange={e => setProviderId((e.target as HTMLSelectElement).value)}>
            {cs.providers.map(p => <option key={p.id} value={p.id}>{`${p.name ?? p.id}${p.enabled ? '' : ' (未启用)'}`}</option>)}
          </select>
        </div>
        <textarea class="textarea" data-testid="image-prompt-input" placeholder="输入生图画面描述…" value={prompt} onInput={e => setPrompt((e.target as HTMLTextAreaElement).value)} />
        <div style={{ marginTop: '10px' }}>
          <DualPromptBar
            busy={busy} hasSession={Boolean(state.integrations.sessions[0])} disabled={!prompt.trim()}
            generateLabel="直接生成图像" generateTestId="image-create-btn" agentTestId="image-agent-btn"
            onGenerate={() => void onRunAction('create_content_job', { track: 'image', prompt: `${prompt.trim()}, ${presetSuffix}`, size, providerId, autoRun: true }, '图像任务已创建')}
            onBuildAgentPrompt={d => void handleDualPrompt({ track: 'image', prompt: prompt.trim(), style: styleId }, d, state, onRunAction, onToast)}
          />
        </div>
      </div>
      <div class="card">
        <div class="card-head"><h3 class="card-title">{`图像输出画廊 (${imageJobs.length})`}</h3></div>
        {imageJobs.length === 0 ? <div class="row-sub">暂无图像任务，输入描述并点击「直接生成图像」</div> : (
          <div class="media-gallery">
            {imageJobs.map(j => <JobAssetCard key={j.id} job={j} busy={busy} onCopyRef={r => void copyContentText(r).then(ok => onToast(ok ? `已复制 ${r}` : r, 'ok'))} />)}
          </div>
        )}
      </div>
    </>
  )
}

/** Track 3 视频与分镜工坊：模板选择、预算审批与多规格发布包导出。 */
export function ContentVideoTrack({ state, cs, busy, onRunAction, onToast }: TrackProps) {
  const [templateId, setTemplateId] = useState(cs.templates[0]?.id ?? '')
  const [aspectRatio, setAspectRatio] = useState<'16:9' | '9:16' | '1:1'>('16:9')
  const [resolution, setResolution] = useState<'480p' | '720p' | '1080p'>('720p')
  const [durationSeconds, setDurationSeconds] = useState(15)
  const [prompt, setPrompt] = useState('')
  const videoJobs = cs.jobs.filter(j => j.track === 'video' || j.track === 'storyboard' || j.track === 'export')
  const pendingApprovals = cs.approvals.filter(a => a.status === 'pending')

  return (
    <>
      <div class="card">
        <div class="card-head">
          <h3 class="card-title">Track 3 · 视频分镜与预算审批</h3>
          <span class="pill pill-neutral num">{`日预算剩余 ¥${cs.budget.remainingCny.toFixed(2)} / ¥${cs.budget.budgetCny.toFixed(2)}`}</span>
        </div>
        <div class="content-split" style={{ marginBottom: '10px' }}>
          <select class="select" data-testid="video-template-select" value={templateId} onChange={e => setTemplateId((e.target as HTMLSelectElement).value)}>
            <option value="">自由分镜脚本</option>
            {cs.templates.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
          <div class="row-actions">
            <select class="select" style={{ flex: 1 }} value={aspectRatio} onChange={e => setAspectRatio((e.target as HTMLSelectElement).value as '16:9' | '9:16' | '1:1')}>
              {VIDEO_ASPECT_OPTIONS.map(a => <option key={a} value={a}>{a}</option>)}
            </select>
            <select class="select" style={{ flex: 1 }} value={resolution} onChange={e => setResolution((e.target as HTMLSelectElement).value as '480p' | '720p' | '1080p')}>
              {VIDEO_RESOLUTION_OPTIONS.map(r => <option key={r} value={r}>{r}</option>)}
            </select>
            <input class="input" style={{ width: '80px' }} type="number" min={5} max={120} value={String(durationSeconds)} onInput={e => setDurationSeconds(Number((e.target as HTMLInputElement).value) || 15)} />
          </div>
        </div>
        <textarea class="textarea" data-testid="video-prompt-input" placeholder="输入分镜剧情、镜头节奏与旁白说明…" value={prompt} onInput={e => setPrompt((e.target as HTMLTextAreaElement).value)} />
        <div style={{ marginTop: '10px' }}>
          <DualPromptBar
            busy={busy} hasSession={Boolean(state.integrations.sessions[0])} disabled={!prompt.trim()}
            generateLabel="创建视频/分镜任务" generateTestId="video-create-btn" agentTestId="video-agent-btn"
            onGenerate={() => void onRunAction('create_content_job', { track: 'storyboard', prompt: prompt.trim(), aspectRatio, resolution, durationSeconds, ...(templateId ? { templateId } : {}) }, '分镜/视频任务已创建')}
            onBuildAgentPrompt={d => void handleDualPrompt({ track: 'storyboard', prompt: prompt.trim(), aspectRatio, durationSeconds, ...(templateId ? { templateId } : {}) }, d, state, onRunAction, onToast)}
          />
        </div>
      </div>
      {pendingApprovals.length > 0 ? (
        <div class="card" data-testid="video-approvals-card">
          <div class="card-head"><h3 class="card-title">{`待预算审批 (${pendingApprovals.length})`}</h3></div>
          <div class="list">
            {pendingApprovals.map(ap => (
              <div key={ap.id} class="row-card">
                <div class="row-main"><div class="row-title"><span class="mono">{ap.taskId}</span><span class="pill pill-warn">{ap.status}</span></div></div>
                <div class="row-actions">
                  <button type="button" class="btn btn-primary btn-sm" data-testid="approval-approve-btn" disabled={busy} onClick={() => void onRunAction('decide_content_approval', { approvalId: ap.id, approve: true }, '已批准执行')}>批准</button>
                  <button type="button" class="btn btn-danger btn-sm" data-testid="approval-reject-btn" disabled={busy} onClick={() => void onRunAction('decide_content_approval', { approvalId: ap.id, approve: false }, '已驳回任务')}>驳回</button>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}
      <div class="card">
        <div class="card-head"><h3 class="card-title">{`视频与分镜任务 (${videoJobs.length})`}</h3></div>
        {videoJobs.length === 0 ? <div class="row-sub">暂无视频或分镜任务</div> : (
          <div class="media-gallery">
            {videoJobs.map(j => (
              <JobAssetCard
                key={j.id} job={j} busy={busy}
                onCopyRef={r => void copyContentText(r).then(ok => onToast(ok ? `已复制 ${r}` : r, 'ok'))}
                onExport={taskId => void onRunAction('export_content_package', { sourceTaskId: taskId }, '已创建多规格导出任务')}
              />
            ))}
          </div>
        )}
      </div>
    </>
  )
}

/** Track 4 音乐与配音工坊：Suno 词曲创作与 TTS 语音合成 + 内联音频播放。 */
export function ContentAudioTrack({ state, cs, busy, onRunAction, onToast }: TrackProps) {
  const [subMode, setSubMode] = useState<'music' | 'speech'>('music')
  const [mood, setMood] = useState<string>(MUSIC_MOOD_OPTIONS[0])
  const [title, setTitle] = useState('')
  const [lyrics, setLyrics] = useState('')
  const [instrumental, setInstrumental] = useState(false)
  const [voice, setVoice] = useState<string>(SPEECH_VOICE_OPTIONS[0])
  const [format, setFormat] = useState<'mp3' | 'wav'>('mp3')
  const [prompt, setPrompt] = useState('')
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
      <div class="card">
        <div class="card-head"><h3 class="card-title">{`音乐与音频作品 (${audioJobs.length})`}</h3></div>
        {audioJobs.length === 0 ? <div class="row-sub">暂无音频创作记录</div> : (
          <div class="media-gallery">
            {audioJobs.map(j => <JobAssetCard key={j.id} job={j} busy={busy} onCopyRef={r => void copyContentText(r).then(ok => onToast(ok ? `已复制 ${r}` : r, 'ok'))} />)}
          </div>
        )}
      </div>
    </>
  )
}
