import { useEffect, useState } from 'preact/hooks'
import { Drawer } from '../components/Drawer'
import { Icon } from '../components/Icon'
import { Switch } from '../components/Switch'
import type {
  AppActionResponse,
  ContentStudioJobItem,
  ContentStudioSnapshot,
  WechatDraftPushResult,
  WechatThemeId,
} from '../types'

interface WechatPublishDrawerProps {
  open: boolean
  cs: ContentStudioSnapshot
  markdown: string
  theme: WechatThemeId
  initialTitle?: string
  initialDigest?: string
  initialCoverPath?: string
  editorialId?: string
  busy: boolean
  onClose: () => void
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
}

function WechatPublishFormFields({
  title,
  author,
  digest,
  thumbMediaId,
  coverImagePath,
  needComment,
  imageJobs,
  onTitle,
  onAuthor,
  onDigest,
  onThumbMediaId,
  onCoverImagePath,
  onToggleComment,
}: {
  title: string
  author: string
  digest: string
  thumbMediaId: string
  coverImagePath: string
  needComment: boolean
  imageJobs: ContentStudioJobItem[]
  onTitle: (v: string) => void
  onAuthor: (v: string) => void
  onDigest: (v: string) => void
  onThumbMediaId: (v: string) => void
  onCoverImagePath: (v: string) => void
  onToggleComment: () => void
}) {
  return (
    <>
      <div class="content-split">
        <div class="field-group">
          <label class="field-label">文章标题（留空自动提取 # 一级标题）</label>
          <input class="input" data-testid="wechat-push-title" placeholder="自动从正文提取" value={title} onInput={e => onTitle((e.target as HTMLInputElement).value)} />
        </div>
        <div class="field-group">
          <label class="field-label">作者署名</label>
          <input class="input" data-testid="wechat-push-author" placeholder="可选" value={author} onInput={e => onAuthor((e.target as HTMLInputElement).value)} />
        </div>
      </div>
      <div class="field-group">
        <label class="field-label">文章摘要（最多 120 字，留空自动提取）</label>
        <input class="input" value={digest} onInput={e => onDigest((e.target as HTMLInputElement).value)} />
      </div>
      <div class="content-split">
        <div class="field-group">
          <label class="field-label">永久素材 thumb_media_id（优先）</label>
          <input class="input mono" data-testid="wechat-push-thumb" placeholder="已有 media_id 或右侧选本地封面" value={thumbMediaId} onInput={e => onThumbMediaId((e.target as HTMLInputElement).value)} />
        </div>
        <div class="field-group">
          <label class="field-label">从生图画廊选择封面自动上传</label>
          <select class="select" value={coverImagePath} onChange={e => onCoverImagePath((e.target as HTMLSelectElement).value)}>
            <option value="">不自动上传封面</option>
            {imageJobs.map(j => <option key={j.id} value={j.previews[0]?.assetRef ?? ''}>{j.prompt ?? j.id}</option>)}
          </select>
        </div>
      </div>
      <Switch checked={needComment} label="开启文章评论区" onChange={onToggleComment} />
    </>
  )
}

function WechatPushResultCard({ pushResult }: { pushResult: WechatDraftPushResult | null }) {
  if (!pushResult) return null
  return (
    <div class="card" style={{ padding: '10px' }} data-testid="wechat-push-result">
      <div class="row-actions" style={{ justifyContent: 'space-between' }}>
        <span class={`pill ${pushResult.ok ? 'pill-ok' : 'pill-error'}`}>
          {pushResult.dryRun ? '预演通过 (未外发)' : pushResult.ok ? '推送成功' : '推送受阻'}
        </span>
        <span class="row-sub num">{`${pushResult.preview.wordCount} 字 · 预计 ${pushResult.preview.readingMinutes} 分钟`}</span>
      </div>
      <div class="row-sub" style={{ marginTop: '6px' }}>{pushResult.message}</div>
      {pushResult.preview.missingFields.length > 0 ? (
        <div class="row-sub" style={{ marginTop: '4px', color: 'var(--warn)' }}>{`待补齐项: ${pushResult.preview.missingFields.join('、')}`}</div>
      ) : null}
    </div>
  )
}

/** 微信公众号草稿箱推送抽屉：预演校验 + 封面选择 + 人工二次确认推送 (`draft/add`)。 */
export function WechatPublishDrawer({
  open,
  cs,
  markdown,
  theme,
  initialTitle,
  initialDigest,
  initialCoverPath,
  editorialId,
  busy,
  onClose,
  onRunAction,
}: WechatPublishDrawerProps) {
  const [title, setTitle] = useState(initialTitle ?? '')
  const [author, setAuthor] = useState(cs.settings?.wechat.defaultAuthor ?? '')
  const [digest, setDigest] = useState(initialDigest ?? '')
  const [thumbMediaId, setThumbMediaId] = useState('')
  const [coverImagePath, setCoverImagePath] = useState(initialCoverPath ?? '')
  const [needComment, setNeedComment] = useState(false)
  const [pushResult, setPushResult] = useState<WechatDraftPushResult | null>(null)

  const imageJobs = cs.jobs.filter(j => j.track === 'image' && j.previews[0]?.assetRef)

  useEffect(() => {
    if (!open) return
    setPushResult(null)
    if (initialTitle !== undefined) setTitle(initialTitle)
    if (initialDigest !== undefined) setDigest(initialDigest)
    if (initialCoverPath !== undefined) setCoverImagePath(initialCoverPath)
    if (!author && cs.settings?.wechat.defaultAuthor) setAuthor(cs.settings.wechat.defaultAuthor)
  }, [open, initialTitle, initialDigest, initialCoverPath, cs.settings?.wechat.defaultAuthor])

  const submitPush = async (confirmPush: boolean) => {
    const res = await onRunAction('push_wechat_draft', {
      markdown,
      theme,
      ...(editorialId ? { editorialId } : {}),
      ...(title.trim() ? { title: title.trim() } : {}),
      ...(author.trim() ? { author: author.trim() } : {}),
      ...(digest.trim() ? { digest: digest.trim() } : {}),
      ...(thumbMediaId.trim() ? { thumbMediaId: thumbMediaId.trim() } : {}),
      ...(coverImagePath.trim() ? { coverImagePath: coverImagePath.trim() } : {}),
      needOpenComment: needComment,
      dryRun: !confirmPush,
      confirmPush,
    }, confirmPush ? '已推送至微信公众号草稿箱（状态已更新为已入草稿箱）' : '排版校验预演完成')
    if (res.wechatPush) setPushResult(res.wechatPush)
  }

  return (
    <Drawer open={open} title="推送到微信公众号草稿箱" onClose={onClose}>
      <div class="list" style={{ gap: '10px' }}>
        <WechatPublishFormFields
          title={title} author={author} digest={digest} thumbMediaId={thumbMediaId} coverImagePath={coverImagePath}
          needComment={needComment} imageJobs={imageJobs} onTitle={setTitle} onAuthor={setAuthor} onDigest={setDigest}
          onThumbMediaId={setThumbMediaId} onCoverImagePath={setCoverImagePath} onToggleComment={() => setNeedComment(v => !v)}
        />
        <WechatPushResultCard pushResult={pushResult} />
        <div class="row-actions" style={{ justifyContent: 'flex-end', marginTop: '6px' }}>
          <button type="button" class="btn btn-soft btn-sm" data-testid="wechat-push-dryrun-btn" disabled={busy} onClick={() => void submitPush(false)}>
            <Icon name="check" size={12} /><span>预演排版校验</span>
          </button>
          <button type="button" class="btn btn-primary btn-sm" data-testid="wechat-push-confirm-btn" disabled={busy} onClick={() => void submitPush(true)}>
            <Icon name="externalLink" size={12} /><span>确认推送到微信草稿箱</span>
          </button>
        </div>
      </div>
    </Drawer>
  )
}
