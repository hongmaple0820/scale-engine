import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  collectEditorialSnapshot,
  createEditorialItem,
  deleteEditorialItem,
  deleteIdentityAnchor,
  saveIdentityAnchor,
  toggleIdentityAnchor,
  transitionEditorialItem,
  updateEditorialMetrics,
} from '../../src/media/editorial/EditorialStore.js'
import { assertNoEscapedUnicodeLeak, renderWechatArticleHtml } from '../../src/media/publish/WechatMpClient.js'
import {
  buildPlatformAdaptation,
  lintWriting,
  runPublishingGate,
  utf8ByteLength,
} from '../../src/shared/writingLintAndGate.js'
import { safeRmSync } from '../helpers/fs.js'

const tempDirs: string[] = []
function makeTemp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'scale-editorial-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) safeRmSync(tempDirs.pop()!)
})

describe('WritingLint & Platform-Aware Publishing Gate', () => {
  it('detects AI cliché triggers and Chinese structural patterns', () => {
    const res = lintWriting('废话不多说，今天我们来聊聊这个里程碑。随着 AI 的发展，我们进行了优化测试。', 'wechat')
    expect(res.score).toBeLessThan(85)
    expect(res.hits.some(h => h.type === 'cliche')).toBe(true)
  })

  it('passes clean firsthand prose with concrete numbers and ending 4-pieces', () => {
    const body = '上周我花了 3 小时把整条发布脚本改成单文件执行，耗时从 48 秒降到 6 秒。\n\n这次改动只保留了 2 个核心接口，把多余的 5 层封装全删掉了。\n\n你在哪一步最容易卡住？欢迎留言聊聊。觉得有用记得点赞和在看，关注我每周分享实测记录，往期精选在主页置顶。'
    const gate = runPublishingGate({
      title: '我把发布耗时从48秒压到6秒的实测记录',
      digest: '删掉5层封装，只保留2个接口，实测耗时直降87%。',
      body: body.repeat(2),
      platform: 'wechat',
      hasCover: true,
    })
    expect(gate.pass).toBe(true)
    expect(gate.reds).toHaveLength(0)
    expect(gate.lint.ending.talk).toBe(true)
    expect(gate.lint.ending.triple).toBe(true)
    expect(gate.lint.ending.past).toBe(true)
    expect(gate.lint.ending.follow).toBe(true)
  })

  it('applies platform-aware limits (Xiaohongshu does not require digest or cover)', () => {
    const body = '昨天我实测了 3 套自动化工作流方案，这一套最省心，一共只用了 10 分钟就搭完并跑通了 2 个真实案例，效率提升了 4 倍。'
    const wechatGate = runPublishingGate({ title: '工作流实测', digest: '', body, platform: 'wechat', hasCover: false })
    const xhsGate = runPublishingGate({ title: '工作流实测', digest: '', body, platform: 'xiaohongshu', hasCover: false })
    expect(wechatGate.pass).toBe(false)
    expect(wechatGate.reds.some(r => r.rule === '封面图')).toBe(true)
    expect(xhsGate.pass).toBe(true)
  })

  it('generates multi-platform adaptations and computes UTF-8 byte lengths accurately', () => {
    expect(utf8ByteLength('你好')).toBe(6)
    expect(utf8ByteLength('AB')).toBe(2)
    const adaptedXhs = buildPlatformAdaptation({ title: '实测报告', markdown: '第一段内容\n\n第二段内容', targetPlatform: 'xiaohongshu', tags: ['效率'] })
    expect(adaptedXhs.adaptedText).toContain('【图 1】')
    expect(adaptedXhs.adaptedText).toContain('#效率')
    const adaptedX = buildPlatformAdaptation({ title: 'Test Thread', markdown: 'First block\n\nSecond block', targetPlatform: 'x' })
    expect(adaptedX.adaptedText).toContain('1/2')
  })
})

describe('EditorialStore state machine & Identity Anchors', () => {
  it('enforces strict pushed vs published semantics and tracks metrics', () => {
    const proj = makeTemp()
    const created = createEditorialItem({ projectDir: proj, title: '多智能体协作复盘', platform: 'wechat', tags: ['agent'] })
    expect(created.stage).toBe('idea')

    const pushed = transitionEditorialItem({ projectDir: proj, id: created.id, stage: 'pushed', mediaId: 'wx_media_1' })
    expect(pushed.stage).toBe('pushed')
    expect(pushed.publishedAt).toBeUndefined()

    // Cannot mark published without URL or explicit manual confirmation
    expect(() => transitionEditorialItem({ projectDir: proj, id: created.id, stage: 'published' })).toThrow(/线上链接/)

    const published = transitionEditorialItem({
      projectDir: proj,
      id: created.id,
      stage: 'published',
      publishUrl: 'https://mp.weixin.qq.com/s/demo',
    })
    expect(published.stage).toBe('published')
    expect(published.publishedAt).toBeTruthy()

    updateEditorialMetrics({ projectDir: proj, id: created.id, metrics: { views: 1200, likes: 88, followersDelta: 15 } })
    const snap = collectEditorialSnapshot(proj)
    expect(snap.kpis.totalViews).toBe(1200)
    expect(snap.kpis.totalFollowersDelta).toBe(15)
    expect(snap.kpis.byStage.published).toBe(1)

    expect(deleteEditorialItem(proj, created.id)).toBe(true)
    expect(collectEditorialSnapshot(proj).items).toHaveLength(0)
  })

  it('manages Identity Anchors CRUD', () => {
    const proj = makeTemp()
    const saved = saveIdentityAnchor({ projectDir: proj, name: '主讲人', role: 'character', imageRef: 'asset://a1' })
    expect(saved).toHaveLength(1)
    expect(saved[0]!.pinned).toBe(true)
    const toggled = toggleIdentityAnchor(proj, saved[0]!.id, false)
    expect(toggled[0]!.pinned).toBe(false)
    expect(deleteIdentityAnchor(proj, saved[0]!.id)).toHaveLength(0)
  })
})

describe('WeChat formatter themes & ensure_ascii guard', () => {
  it('renders new minimal-ink and card-note themes and blocks escaped unicode leaks', () => {
    const ink = renderWechatArticleHtml({ markdown: '# 标题\n\n正文内容', theme: 'minimal-ink' })
    expect(ink.theme).toBe('minimal-ink')
    expect(ink.html).toContain('#0f766e')

    const note = renderWechatArticleHtml({ markdown: '# 标题\n\n正文内容', theme: 'card-note' })
    expect(note.theme).toBe('card-note')
    expect(note.html).toContain('#4f46e5')

    expect(() => assertNoEscapedUnicodeLeak('\\u4f60\\u597d\\u4e16\\u754c\\u6d4b\\u8bd5')).toThrow(/转义残留/)
  })
})
