import { useMemo, useState } from 'preact/hooks'
import { CONTENT_PROVIDER_PRESETS } from '../../../../src/shared/contentPresetsData.js'
import type { ContentStudioSnapshot } from '../types'

interface ModelDropdownProps {
  track: 'image' | 'video'
  cs?: ContentStudioSnapshot
  providerId?: string
  value: string
  onChange: (model: string) => void
  testId?: string
}

const CUSTOM_SENTINEL = '__custom_model__'

const FALLBACK_IMAGE_MODELS = [
  'gpt-image-1',
  'dall-e-3',
  'imagen-3.0-generate-002',
  'gemini-2.5-flash-image-preview',
  'black-forest-labs/FLUX.1-dev',
  'black-forest-labs/FLUX.1.1-pro',
  'wan2.2-t2i-plus',
  'qwen-image-plus',
  'doubao-seedream-3-0-t2i',
  'cogview-4',
]

const FALLBACK_VIDEO_MODELS = [
  'sora-2',
  'veo-2.0-generate-001',
  'wan2.2-kf2v-plus',
  'Wan-AI/Wan2.1-T2V-14B',
  'doubao-seedance-1-0-pro',
  'cogvideox-2',
  'fal-ai/kling-video/v1.6/pro',
  'step-video-t2v',
]

function isVideoModelName(name: string): boolean {
  return /(sora|veo|video|t2v|i2v|kf2v|kling|seedance|cogvideo|wan2\.[12]-(?:t2v|i2v|kf2v))/i.test(name)
}

/**
 * 供应商 → 模型二级联动下拉选择器（借鉴 dsh-imagegen-video ModelPicker）：
 * 自动汇聚当前通道映射模型、/models 已发现模型与内置预设模型，并支持随时切入自定义模型 ID。
 */
export function ModelDropdown({
  track,
  cs,
  providerId,
  value,
  onChange,
  testId = 'model-dropdown',
}: ModelDropdownProps) {
  const { channelModels, presetModels, allModels } = useMemo(() => {
    const chList = cs?.settings?.channels ?? []
    const activeCh = chList.find(c => c.id === providerId || c.presetId === providerId)
      ?? chList.find(c => c.id === (track === 'video' ? cs?.settings?.activeVideoChannelId : cs?.settings?.activeImageChannelId))
      ?? chList[0]

    const chSet = new Set<string>()
    if (activeCh) {
      if (track === 'image') {
        if (activeCh.model) chSet.add(activeCh.model)
        for (const m of activeCh.models ?? []) {
          if (m.alias) chSet.add(m.alias)
          if (m.upstream) chSet.add(m.upstream)
        }
      } else {
        if (activeCh.videoModel) chSet.add(activeCh.videoModel)
        for (const m of activeCh.videoModels ?? []) {
          if (m.alias) chSet.add(m.alias)
          if (m.upstream) chSet.add(m.upstream)
        }
      }
      for (const d of activeCh.discoveredModels ?? []) {
        if (track === 'video' ? isVideoModelName(d) : !isVideoModelName(d)) chSet.add(d)
      }
    }

    const presetSet = new Set<string>()
    const matchedPreset = CONTENT_PROVIDER_PRESETS.find(p => p.id === providerId || p.id === activeCh?.presetId)
    const presetPool = matchedPreset ? [matchedPreset, ...CONTENT_PROVIDER_PRESETS] : CONTENT_PROVIDER_PRESETS
    for (const p of presetPool) {
      if (track === 'image') {
        if (p.defaultImageModel && !chSet.has(p.defaultImageModel)) presetSet.add(p.defaultImageModel)
        for (const m of p.suggestedModels) {
          if (!isVideoModelName(m) && !chSet.has(m)) presetSet.add(m)
        }
      } else {
        if (p.defaultVideoModel && !chSet.has(p.defaultVideoModel)) presetSet.add(p.defaultVideoModel)
        for (const m of p.suggestedModels) {
          if (isVideoModelName(m) && !chSet.has(m)) presetSet.add(m)
        }
      }
    }
    for (const fb of (track === 'video' ? FALLBACK_VIDEO_MODELS : FALLBACK_IMAGE_MODELS)) {
      if (!chSet.has(fb)) presetSet.add(fb)
    }

    const chArr = [...chSet]
    const prArr = [...presetSet]
    return { channelModels: chArr, presetModels: prArr, allModels: [...chArr, ...prArr] }
  }, [track, cs?.settings?.channels, cs?.settings?.activeImageChannelId, cs?.settings?.activeVideoChannelId, providerId])

  const [customMode, setCustomMode] = useState(false)
  const known = value ? allModels.includes(value) : true

  if (customMode) {
    return (
      <div class="row-actions" style={{ gap: '6px' }}>
        <input
          class="input mono"
          style={{ flex: 1 }}
          data-testid={`${testId}-custom-input`}
          placeholder={track === 'video' ? '输入自定义视频模型 ID…' : '输入自定义生图模型 ID…'}
          value={value}
          onInput={e => onChange((e.target as HTMLInputElement).value)}
        />
        <button type="button" class="btn btn-ghost btn-sm" onClick={() => setCustomMode(false)}>列表</button>
      </div>
    )
  }

  return (
    <select
      class="select mono"
      data-testid={testId}
      value={known ? value : (value || allModels[0] || '')}
      onChange={e => {
        const next = (e.target as HTMLSelectElement).value
        if (next === CUSTOM_SENTINEL) {
          setCustomMode(true)
          return
        }
        onChange(next)
      }}
    >
      {!known && value ? (
        <option value={value}>{`${value} (当前自定义)`}</option>
      ) : null}
      {channelModels.length > 0 ? (
        <optgroup label="当前通道可用模型">
          {channelModels.map(m => <option key={`ch-${m}`} value={m}>{m}</option>)}
        </optgroup>
      ) : null}
      <optgroup label={track === 'video' ? '主流视频模型预设' : '主流生图模型预设'}>
        {presetModels.map(m => <option key={`pr-${m}`} value={m}>{m}</option>)}
      </optgroup>
      <option value={CUSTOM_SENTINEL}>+ 自定义输入模型 ID…</option>
    </select>
  )
}
